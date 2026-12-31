import { settingsRow, settingsSection } from "./settings-layout.js";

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

  const account = document.createElement("p");
  account.className = "settings-row-description";
  section.append(row(
    "Azure account",
    account,
    "Sign in with the Azure CLI. Use az account show to view the active account, and az login or az account set to change it.",
  ));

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
  saveButton.disabled = true;
  section.append(
    row(
      "Test and save",
      sample,
      "Test voice sends this fixed sample to Azure Speech. The request can incur charges.",
    ),
    actions,
    status,
  );

  let requestId: string | null = null;
  let testedRevision: string | null = null;
  let sampleUrl: string | null = null;
  let sampleAudio: HTMLAudioElement | null = null;
  let busy = false;

  function stopSample(): void {
    sampleAudio?.pause();
    sampleAudio = null;
    sampleUrl = null;
    playButton.hidden = true;
  }

  const invalidate = async () => {
    testedRevision = null;
    saveButton.disabled = true;
    stopSample();
    if (requestId) {
      const cancelled = requestId;
      requestId = null;
      try {
        await window.demoCreator.cancelNarrationTest(cancelled);
      } catch (error) {
        status.textContent = error instanceof Error
          ? error.message
          : "The Narration test could not be cancelled.";
      }
    }
  };
  for (const control of [resourceId, region, voice]) {
    control.addEventListener("input", () => {
      void invalidate();
      status.textContent = "Selection changed. Test this selection before saving.";
    });
  }

  testButton.addEventListener("click", async () => {
    if (busy) return;
    await invalidate();
    busy = true;
    const activeRequest = requestId = crypto.randomUUID();
    testButton.disabled = true;
    cancelButton.hidden = false;
    status.textContent = "Testing Narration voice…";
    try {
      const result = await window.demoCreator.testNarration({
        requestId: activeRequest,
        resourceId: resourceId.value,
        region: region.value,
        voice: voice.value,
      });
      if (requestId !== activeRequest) return;
      testedRevision = result.testRevision;
      sampleUrl = `data:audio/wav;base64,${result.wavBase64}`;
      renderAccount(result.tested);
      playButton.hidden = false;
      saveButton.disabled = !result.requiresSave;
      status.textContent = result.requiresSave
        ? "The voice test passed. Play the sample, then Save."
        : "The saved Narration voice is ready.";
    } catch (error) {
      if (requestId !== activeRequest) return;
      status.textContent = error instanceof Error ? error.message : "The Narration test failed.";
      account.textContent = "";
    } finally {
      if (requestId === activeRequest || requestId === null) {
        busy = false;
        requestId = null;
        testButton.disabled = false;
        cancelButton.hidden = true;
      }
    }
  });
  cancelButton.addEventListener("click", async () => {
    const current = requestId;
    if (!current) return;
    try {
      await window.demoCreator.cancelNarrationTest(current);
    } catch (error) {
      status.textContent = error instanceof Error
        ? error.message
        : "The Narration test could not be cancelled.";
      return;
    }
    requestId = null;
    busy = false;
    testButton.disabled = false;
    cancelButton.hidden = true;
    status.textContent = "Narration test cancelled.";
  });
  playButton.addEventListener("click", async () => {
    if (!sampleUrl) return;
    sampleAudio?.pause();
    sampleAudio = new Audio(sampleUrl);
    try {
      await sampleAudio.play();
    } catch {
      status.textContent = "The Narration sample could not play.";
    }
  });
  saveButton.addEventListener("click", async () => {
    if (!testedRevision) return;
    saveButton.disabled = true;
    testButton.disabled = true;
    for (const control of [resourceId, region, voice]) control.disabled = true;
    try {
      const state = await window.demoCreator.saveNarration(testedRevision);
      testedRevision = null;
      renderState(state);
      status.textContent = "Narration voice saved.";
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "The Narration settings could not be saved.";
      saveButton.disabled = false;
    } finally {
      testButton.disabled = false;
      for (const control of [resourceId, region, voice]) control.disabled = false;
    }
  });

  async function refresh(): Promise<void> {
    status.textContent = "Checking saved Narration settings…";
    try {
      const state = await window.demoCreator.getNarrationSettings();
      const current = state.tested ?? state.saved;
      if (current) {
        resourceId.value = current.resourceId;
        region.value = current.region;
        voice.value = current.voice;
        renderAccount(current);
      }
      renderState(state);
    } catch {
      status.textContent = "Narration settings could not be read.";
    }
  }

  function renderState(state: Awaited<ReturnType<typeof window.demoCreator.getNarrationSettings>>): void {
    if (!testedRevision) saveButton.disabled = true;
    status.textContent = state.ready
      ? "Narration voice is ready."
      : state.reason ?? "Narration voice is not ready.";
  }

  function renderAccount(value: {
    account: string;
    tenantId: string;
    subscriptionId: string;
  }): void {
    account.textContent = `Account: ${value.account}\nTenant: ${value.tenantId}\nSubscription: ${value.subscriptionId}`;
  }

  return { element: section, refresh, hide: () => {
    stopSample();
    if (requestId) {
      const current = requestId;
      requestId = null;
      busy = false;
      testButton.disabled = false;
      cancelButton.hidden = true;
      void window.demoCreator.cancelNarrationTest(current).catch((error: unknown) => {
        status.textContent = error instanceof Error
          ? error.message
          : "The Narration test could not be cancelled.";
      });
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
