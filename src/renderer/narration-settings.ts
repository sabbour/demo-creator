import {
  sameSpeechIdentity, type SavedSpeechConfiguration, type SpeechIdentity, type SpeechSelection,
  type SpeechSettingsState,
} from "../shared/narration.js";
import { settingsRow, settingsSection } from "./settings-layout.js";
import { settingsErrorText } from "./renderer-error-text.js";

export interface NarrationSettingsPane {
  element: HTMLElement;
  refresh(): Promise<void>;
  hide(): void;
}

export function createNarrationSettingsPane(): NarrationSettingsPane {
  const section = settingsSection(
    "Narration",
    "Choose an existing Azure Speech voice for exported demos. This is separate from local Voice input.",
  );
  const resourceId = input("Full Azure resource ID", "settings-narration-resource");
  const region = input("Azure region", "settings-narration-region");
  const voice = input("Voice short name", "settings-narration-voice");
  section.append(
    row("Azure Speech resource", resourceId, "Use the full ID of a Microsoft.CognitiveServices/accounts resource."),
    row("Region", region, "Use the region configured for the resource."),
    row("Voice", voice, "Use an Azure Speech voice short name."),
  );
  const fields = new Map<HTMLInputElement, HTMLElement>();
  for (const [control, message] of [
    [resourceId, "Enter the full Azure Speech resource ID."],
    [region, "Enter the Azure region."],
    [voice, "Enter the voice short name."],
  ] as const) {
    const error = document.createElement("p");
    error.id = `${control.id}-error`;
    error.className = "field-error-text";
    error.textContent = message;
    error.hidden = true;
    control.parentElement?.append(error);
    fields.set(control, error);
  }

  const account = document.createElement("p");
  account.className = "settings-row-description";
  account.setAttribute("aria-live", "polite");
  const checkAccountButton = button("Check account", "settings-narration-check-account");
  section.append(row(
    "Azure account",
    checkAccountButton,
    "Use az login to sign in to the Azure command-line interface (CLI). Use az account set to switch subscriptions.",
  ), account);

  const sample = document.createElement("p");
  sample.textContent = "Demo Creator keeps every spoken word aligned with the story.";
  const testButton = button("Test voice", "settings-narration-test");
  const cancelButton = button("Cancel", "settings-narration-cancel");
  cancelButton.hidden = true;
  const saveButton = button("Save", "settings-narration-save", "button button-primary");
  const playButton = button("Play sample", "settings-narration-play");
  playButton.hidden = true;
  const actions = document.createElement("div");
  actions.className = "section-actions";
  actions.append(testButton, cancelButton, playButton, saveButton);
  const status = document.createElement("p");
  status.className = "settings-status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  section.append(
    row(
      "Test and save",
      sample,
      "Test voice sends this fixed sample to Azure Speech. The request can incur charges.",
    ),
    actions,
    status,
  );

  let checked: SpeechIdentity | null = null;
  let requestId: string | null = null;
  let tested: { requestId: string; testRevision: string; configuration: SavedSpeechConfiguration } | null = null;
  let sampleUrl: string | null = null;
  let sampleAudio: HTMLAudioElement | null = null;
  let saving = false;
  let draftDirty = false;
  let generation = 0;
  function clearField(control: HTMLInputElement): void {
    control.removeAttribute("aria-invalid");
    control.removeAttribute("aria-describedby");
    fields.get(control)!.hidden = true;
  }

  function validate(): boolean {
    let first: HTMLInputElement | undefined;
    for (const control of [resourceId, region, voice]) {
      clearField(control);
      if (control.value.trim()) continue;
      control.setAttribute("aria-invalid", "true");
      control.setAttribute("aria-describedby", fields.get(control)!.id);
      fields.get(control)!.hidden = false;
      first ??= control;
    }
    if (first) {
      first.focus();
      return false;
    }
    return true;
  }

  function updateControls(): void {
    checkAccountButton.disabled = saving || !!requestId;
    testButton.disabled = saving || !!requestId || !checked;
    cancelButton.hidden = !requestId;
    saveButton.disabled = saving || !tested || !selectionMatches(tested.configuration);
  }
  updateControls();

  function stopSample(): void {
    sampleAudio?.pause();
    sampleAudio = null;
    sampleUrl = null;
    playButton.hidden = true;
  }

  function invalidate(): void {
    const current = ++generation;
    const cancelled = requestId ?? tested?.requestId;
    requestId = null;
    tested = null;
    stopSample();
    updateControls();
    if (cancelled) {
      void window.demoCreator.cancelNarrationTest(cancelled).catch((error: unknown) => {
        if (generation !== current) return;
        status.textContent = error instanceof Error
          ? error.message
          : "The Narration request could not be cancelled.";
      });
    }
  }
  for (const control of [resourceId, region, voice]) {
    control.addEventListener("input", () => {
      draftDirty = true;
      clearField(control);
      invalidate();
      status.textContent = checked
        ? "Selection changed. Test this selection before saving."
        : "Select Check account before testing the voice.";
    });
  }

  checkAccountButton.addEventListener("click", () => void runRequest("account"));
  testButton.addEventListener("click", () => void runRequest("voice"));

  async function runRequest(action: "account" | "voice"): Promise<void> {
    if (requestId || saving) return;
    const checkAccount = action === "account";
    if (!checkAccount && (!checked || !validate())) return;
    generation++;
    tested = null;
    stopSample();
    const activeRequest = requestId = crypto.randomUUID();
    if (checkAccount) renderAccount(null);
    updateControls();
    status.textContent = checkAccount ? "Checking the Azure account…" : "Testing Narration voice…";
    try {
      if (checkAccount) {
        const state = await window.demoCreator.checkNarrationAccount(activeRequest);
        if (requestId !== activeRequest) return;
        renderAccount(state.checkedIdentity);
        status.textContent = state.checkedIdentity
          ? "Review the account, then select Test voice."
          : "Azure account check failed. Sign in with az login, then select Check account again.";
        return;
      }
      const identity = checked;
      if (!identity) return;
      const result = await window.demoCreator.testNarration({
        requestId: activeRequest,
        checkedIdentity: identity,
        resourceId: resourceId.value,
        region: region.value,
        voice: voice.value,
      });
      if (requestId !== activeRequest) return;
      if (!selectionMatches(result.tested) || !sameSpeechIdentity(identity, result.tested)) {
        status.textContent = "Selection changed. Check the account and test the current selection again.";
        invalidate();
        return;
      }
      if (result.requiresSave) {
        tested = { requestId: activeRequest, testRevision: result.testRevision, configuration: result.tested };
      } else {
        draftDirty = false;
      }
      sampleUrl = `data:audio/wav;base64,${result.wavBase64}`;
      playButton.hidden = false;
      status.textContent = result.requiresSave
        ? "The voice test passed. Play the sample, then Save."
        : "The saved Narration voice is ready.";
    } catch (error) {
      if (requestId !== activeRequest) return;
      status.textContent = settingsErrorText(error, checkAccount
        ? "Azure account check failed. Sign in with az login, then select Check account again."
        : "The Narration voice could not be tested. Check the resource, region, and voice, then try again.");
      if (!checkAccount) await syncAfterError();
    } finally {
      if (requestId === activeRequest) {
        requestId = null;
        updateControls();
      }
    }
  }
  cancelButton.addEventListener("click", () => {
    invalidate();
    status.textContent = "Narration request cancelled.";
  });
  playButton.addEventListener("click", async () => {
    if (!sampleUrl) return;
    sampleAudio?.pause();
    const audio = sampleAudio = new Audio(sampleUrl);
    try {
      await audio.play();
    } catch {
      if (sampleAudio === audio) status.textContent = "The Narration sample could not play.";
    }
  });
  saveButton.addEventListener("click", async () => {
    if (saving || !tested || !selectionMatches(tested.configuration)) return;
    generation++;
    saving = true;
    updateControls();
    for (const control of [resourceId, region, voice]) control.disabled = true;
    try {
      const state = await window.demoCreator.saveNarration(tested.testRevision);
      tested = null;
      draftDirty = false;
      renderAccount(state.checkedIdentity);
      status.textContent = state.ready ? "Narration voice saved." : state.reason;
    } catch (error) {
      status.textContent = settingsErrorText(error, "The Narration settings could not be saved.");
      await syncAfterError();
    } finally {
      saving = false;
      updateControls();
      for (const control of [resourceId, region, voice]) control.disabled = false;
    }
  });

  function syncAuthorization(state: SpeechSettingsState): void {
    renderAccount(state.checkedIdentity);
    if (tested && (!state.checkedIdentity || state.tested?.revision !== tested.configuration.revision ||
        !sameSpeechIdentity(tested.configuration, state.checkedIdentity) || !selectionMatches(tested.configuration))) {
      invalidate();
    }
    updateControls();
  }

  async function syncAfterError(): Promise<void> {
    const current = generation;
    try {
      const state = await window.demoCreator.getNarrationSettings();
      if (generation === current) syncAuthorization(state);
    } catch {
      if (generation !== current) return;
      renderAccount(null);
      tested = null;
      stopSample();
      status.textContent = "Narration settings could not be read. Check the account and test the voice again.";
    }
  }

  async function refresh(): Promise<void> {
    if (requestId || saving) return;
    const current = ++generation;
    try {
      const state = await window.demoCreator.getNarrationSettings();
      if (generation !== current) return;
      if (state.saved && !draftDirty && !tested) {
        resourceId.value = state.saved.resourceId;
        region.value = state.saved.region;
        voice.value = state.saved.voice;
      }
      syncAuthorization(state);
      status.textContent = !checked ? "Select Check account before testing the voice."
        : tested ? "The voice test passed. Select Save to use this voice."
        : draftDirty ? "Selection changed. Test this selection before saving."
        : state.ready ? "Narration voice is ready." : state.reason;
    } catch {
      if (generation !== current) return;
      renderAccount(null);
      invalidate();
      status.textContent = "Narration settings could not be read.";
    }
  }

  function selectionMatches(value: SpeechSelection): boolean {
    return value.resourceId.trim() === resourceId.value.trim() &&
      value.region.trim() === region.value.trim() &&
      value.voice.trim() === voice.value.trim();
  }

  function renderAccount(value: SpeechIdentity | null): void {
    checked = value;
    account.textContent = value
      ? `Account: ${value.account} · Tenant: ${value.tenantId} · Principal: ${value.principalId} · Subscription: ${value.subscriptionId}`
      : "";
  }

  return { element: section, refresh, hide: () => {
    if (requestId) invalidate();
    else {
      if (!saving) generation++;
      stopSample();
    }
  } };
}

function input(label: string, id: string): HTMLInputElement {
  const element = document.createElement("input");
  element.id = id;
  element.type = "text";
  element.autocomplete = "off";
  element.setAttribute("aria-label", label);
  return element;
}

function button(label: string, id: string, className = "button button-quiet"): HTMLButtonElement {
  const element = document.createElement("button");
  element.id = id;
  element.type = "button";
  element.className = className;
  element.textContent = label;
  return element;
}

function row(label: string, control: HTMLElement, description: string): HTMLElement {
  const item = settingsRow(label, description);
  item.controls.append(control);
  return item.element;
}
