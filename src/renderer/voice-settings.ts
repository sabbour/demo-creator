import {
  foundryDictationModel,
  type LocalVoiceStatus,
  type VoiceShortcut
} from "../shared/voice.js";
import { fluentButton } from "./fluent.js";
import { settingsRow, settingsSection } from "./settings-layout.js";

export interface VoiceSettingsElements {
  status: HTMLElement;
  engine: HTMLElement;
  model: HTMLElement;
  verification: HTMLElement;
  policy: HTMLElement;
  destination: HTMLElement;
  licenseNotes: HTMLElement;
}

export interface VoiceSettingsLayoutElements extends VoiceSettingsElements {
  installStatus: HTMLElement;
  actions: HTMLElement;
  details: HTMLElement;
}

export interface VoiceSettingsControls {
  element: HTMLElement;
  deviceSelect: HTMLSelectElement;
  deviceNote: HTMLElement;
  openPreferencesButton: HTMLButtonElement;
  testButton: HTMLButtonElement;
  testMeter: HTMLElement;
  testStatus: HTMLElement;
  shortcutButton: HTMLButtonElement;
  shortcutStatus: HTMLElement;
  pushToTalkSwitch: HTMLInputElement;
  modelRadio: HTMLInputElement;
  modelStatus: HTMLElement;
  downloadButton: HTMLButtonElement;
  cancelDownloadButton: HTMLButtonElement;
  installSourceButton: HTMLButtonElement;
  installOptions: HTMLElement;
  installZipButton: HTMLButtonElement;
  installFolderButton: HTMLButtonElement;
  installCancelButton: HTMLButtonElement;
  retryButton: HTMLButtonElement;
  installStatus: HTMLElement;
}

export type VoiceShortcutAction = "start" | "stop" | "cancel" | "none";

const button = (label: string, id: string, className = "button button-quiet"): HTMLButtonElement => {
  const control = document.createElement("button");
  control.id = id;
  control.type = "button";
  control.className = className;
  control.textContent = label;
  return control;
};

function row(label: string, description: string, control: HTMLElement): HTMLElement {
  const item = settingsRow(label, description);
  item.controls.append(control);
  return item.element;
}

export function createVoiceSettingsLayout(elements: VoiceSettingsLayoutElements): VoiceSettingsControls {
  const section = settingsSection("Voice dictation");
  const deviceSelect = document.createElement("select");
  deviceSelect.id = "settings-voice-device";
  deviceSelect.className = "voice-device-select";
  deviceSelect.setAttribute("aria-label", "Input device");
  const deviceNote = document.createElement("p");
  deviceNote.className = "settings-row-description voice-device-note";
  deviceNote.setAttribute("role", "status");
  deviceNote.setAttribute("aria-live", "polite");
  deviceNote.hidden = true;
  const deviceControls = document.createElement("div");
  deviceControls.append(deviceSelect, deviceNote);
  section.append(row(
    "Input device",
    "Choose which microphone Voice dictation should use when recording.",
    deviceControls
  ));

  const openPreferencesButton = button("Open preferences", "settings-voice-open-preferences");
  section.append(row(
    "Microphone permissions",
    "Allow desktop apps to access your microphone in Settings.",
    openPreferencesButton
  ));

  const testButton = button("Test mic", "settings-voice-test-mic");
  const testMeter = document.createElement("div");
  testMeter.className = "voice-mic-meter";
  testMeter.setAttribute("role", "meter");
  testMeter.setAttribute("aria-label", "Microphone input level");
  testMeter.setAttribute("aria-valuemin", "0");
  testMeter.setAttribute("aria-valuemax", "1");
  testMeter.setAttribute("aria-valuenow", "0");
  const testMeterFill = document.createElement("span");
  testMeter.append(testMeterFill);
  const testStatus = document.createElement("p");
  testStatus.className = "settings-row-description";
  testStatus.setAttribute("role", "status");
  testStatus.setAttribute("aria-live", "polite");
  testStatus.hidden = true;
  const testControls = document.createElement("div");
  testControls.className = "voice-test-controls";
  testControls.append(testButton, testMeter, testStatus);
  section.append(row(
    "Test microphone",
    "Record a short local sample to check whether Voice dictation can hear the selected input.",
    testControls
  ));

  const shortcutButton = button("Ctrl + Shift + Space", "settings-voice-shortcut");
  shortcutButton.classList.add("voice-shortcut-button");
  shortcutButton.setAttribute("aria-label", "Keyboard shortcut");
  const shortcutStatus = document.createElement("p");
  shortcutStatus.className = "settings-row-description";
  shortcutStatus.setAttribute("role", "status");
  shortcutStatus.setAttribute("aria-live", "polite");
  shortcutStatus.hidden = true;
  const shortcutControls = document.createElement("div");
  shortcutControls.append(shortcutButton, shortcutStatus);
  section.append(row(
    "Shortcut",
    "Keyboard shortcut to activate voice transcription.",
    shortcutControls
  ));

  const pushToTalkSwitch = document.createElement("input");
  pushToTalkSwitch.id = "settings-voice-push-to-talk";
  pushToTalkSwitch.type = "checkbox";
  pushToTalkSwitch.className = "voice-push-to-talk-switch";
  pushToTalkSwitch.setAttribute("role", "switch");
  pushToTalkSwitch.setAttribute("aria-label", "Push to talk");
  section.append(row(
    "Push to talk",
    "Hold the shortcut to record. Release to stop and transcribe.",
    pushToTalkSwitch
  ));

  const models = settingsSection(
    "Transcription models",
    "Choose an English-only or multilingual model for private, on-device transcription."
  );
  const modelList = document.createElement("div");
  modelList.className = "voice-model-list";
  modelList.setAttribute("role", "radiogroup");
  modelList.setAttribute("aria-label", "Transcription models");
  const modelRow = document.createElement("div");
  modelRow.className = "voice-model-row";
  const modelRadio = document.createElement("input");
  modelRadio.type = "radio";
  modelRadio.name = "voice-model";
  modelRadio.value = foundryDictationModel;
  modelRadio.setAttribute("aria-label", "Nemotron 3.5 (Multilingual)");
  const modelName = document.createElement("label");
  modelName.htmlFor = modelRadio.id = "settings-voice-model-nemotron";
  modelName.className = "voice-model-name";
  modelName.textContent = "Nemotron 3.5 (Multilingual)";
  const modelStatus = document.createElement("span");
  modelStatus.className = "voice-model-status";
  modelStatus.setAttribute("role", "status");
  modelStatus.setAttribute("aria-live", "polite");
  const downloadButton = fluentButton("Download", {
    appearance: "outline",
    type: "button",
    title: "Download Nemotron 3.5 (Multilingual)"
  }, "download");
  downloadButton.id = "settings-local-voice-download";
  downloadButton.className = "button button-quiet";
  downloadButton.setAttribute("aria-label", "Download Nemotron 3.5 (Multilingual)");
  modelRow.append(modelRadio, modelName, modelStatus, downloadButton);
  modelList.append(modelRow);

  const cancelDownloadButton = button("Cancel download", "settings-local-voice-download-cancel");
  cancelDownloadButton.hidden = true;
  const installSourceButton = button("Install from ZIP or folder", "settings-local-voice-install-source");
  const installOptions = document.createElement("div");
  installOptions.className = "section-actions voice-install-options";
  installOptions.id = "settings-local-voice-install-options";
  installOptions.setAttribute("aria-label", "Install a speech model from local files");
  installOptions.hidden = true;
  installSourceButton.setAttribute("aria-expanded", "false");
  installSourceButton.setAttribute("aria-controls", installOptions.id);
  const installZipButton = elements.actions.querySelector<HTMLButtonElement>("#settings-local-voice-install-zip")!;
  const installFolderButton = elements.actions.querySelector<HTMLButtonElement>("#settings-local-voice-install-folder")!;
  const installCancelButton = elements.actions.querySelector<HTMLButtonElement>("#settings-local-voice-install-cancel")!;
  const retryButton = elements.actions.querySelector<HTMLButtonElement>("#settings-local-voice-retry")!;
  installZipButton.textContent = "Choose ZIP";
  installFolderButton.textContent = "Choose folder";
  installOptions.append(installZipButton, installFolderButton);

  const localInstall = document.createElement("div");
  localInstall.className = "voice-install-controls";
  localInstall.append(installSourceButton, installOptions, installCancelButton);
  models.append(
    modelList,
    cancelDownloadButton,
    localInstall,
    elements.installStatus,
    elements.status,
    elements.actions.contains(retryButton) ? retryButton : document.createDocumentFragment()
  );
  section.append(models, elements.details);
  elements.details.classList.add("voice-setup-details");
  return {
    element: section,
    deviceSelect,
    deviceNote,
    openPreferencesButton,
    testButton,
    testMeter,
    testStatus,
    shortcutButton,
    shortcutStatus,
    pushToTalkSwitch,
    modelRadio,
    modelStatus,
    downloadButton,
    cancelDownloadButton,
    installSourceButton,
    installOptions,
    installZipButton,
    installFolderButton,
    installCancelButton,
    retryButton,
    installStatus: elements.installStatus
  };
}

export function formatVoiceShortcut(shortcut: VoiceShortcut): string {
  return [
    ...(shortcut.ctrl ? ["Ctrl"] : []),
    ...(shortcut.alt ? ["Alt"] : []),
    ...(shortcut.shift ? ["Shift"] : []),
    ...(shortcut.meta ? ["Meta"] : []),
    shortcut.key === " " ? "Space" : shortcut.key.toUpperCase()
  ].join(" + ");
}

export function voiceShortcutAction(
  pushToTalk: boolean,
  keyDown: boolean,
  phase: string
): VoiceShortcutAction {
  if (pushToTalk) {
    if (keyDown) return phase === "idle" || phase === "error" || phase === "cancelled" ? "start" : "none";
    if (phase === "recording") return "stop";
    return phase === "requesting-permission" || phase === "preparing" ? "cancel" : "none";
  }
  if (!keyDown) return "none";
  if (phase === "recording") return "stop";
  if (phase === "requesting-permission" || phase === "preparing") return "cancel";
  return phase === "idle" || phase === "error" || phase === "cancelled" ? "start" : "none";
}

export async function testMicrophoneInput(
  deviceId: string,
  onLevel: (level: number) => void,
  durationMs = 3_000
): Promise<{ detectedSound: boolean; deviceFallback: boolean }> {
  let stream: MediaStream | null = null;
  let context: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let analyser: AnalyserNode | null = null;
  let deviceFallback = false;
  try {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId ? { deviceId: { exact: deviceId } } : true
      });
    } catch (error) {
      if (!deviceId || !isMissingDevice(error)) throw error;
      deviceFallback = true;
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    }
    if (!stream.getAudioTracks().length) throw new Error("No microphone input is available.");
    context = new AudioContext();
    await context.resume();
    source = context.createMediaStreamSource(stream);
    analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    let detectedSound = false;
    await new Promise<void>((resolve) => {
      const startedAt = performance.now();
      let frame = 0;
      let timeout = 0;
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timeout);
        cancelAnimationFrame(frame);
        resolve();
      };
      const sample = () => {
        if (finished) return;
        analyser!.getByteTimeDomainData(samples);
        let total = 0;
        for (const sampleValue of samples) {
          const value = (sampleValue - 128) / 128;
          total += value * value;
        }
        const level = Math.min(1, Math.sqrt(total / samples.length));
        if (level >= 0.02) detectedSound = true;
        onLevel(level);
        if (performance.now() - startedAt >= durationMs) finish();
        else frame = requestAnimationFrame(sample);
      };
      timeout = window.setTimeout(finish, durationMs);
      frame = requestAnimationFrame(sample);
    });
    return { detectedSound, deviceFallback };
  } finally {
    source?.disconnect();
    analyser?.disconnect();
    stream?.getTracks().forEach((track) => track.stop());
    if (context && context.state !== "closed") await context.close().catch(() => undefined);
  }
}

function isMissingDevice(error: unknown): boolean {
  return error instanceof DOMException &&
    (error.name === "NotFoundError" || error.name === "OverconstrainedError");
}

export function renderVoiceSetupStatus(status: LocalVoiceStatus, elements: VoiceSettingsElements): void {
  elements.status.textContent = status.available
    ? "Local dictation is available."
    : "Local dictation is not available on this device.";
  elements.status.hidden = status.available;
  elements.engine.textContent = `Runtime: ${status.runtime}.`;
  elements.model.textContent = `Speech model: ${status.model}.`;
  elements.verification.textContent = status.description;
  elements.policy.textContent = "Speech is transcribed locally. Dictation does not send the message.";
  elements.destination.textContent = `Voice files: ${status.destination}`;
  elements.licenseNotes.replaceChildren(...status.licenseNotes.map((value) => {
    const item = document.createElement("li");
    item.textContent = value;
    return item;
  }));
}

export function renderVoiceSetupLoadError(elements: VoiceSettingsElements): void {
  elements.status.textContent = "Could not check local dictation.";
  elements.status.hidden = false;
  for (const element of [elements.engine, elements.model, elements.verification, elements.policy, elements.destination]) {
    element.textContent = "";
  }
  elements.licenseNotes.replaceChildren();
}
