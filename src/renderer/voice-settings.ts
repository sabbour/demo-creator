import type { VoiceSetupStatus } from "../shared/voice.js";

export interface VoiceSettingsElements {
  status: HTMLElement;
}

export function renderVoiceSetupStatus(
  status: VoiceSetupStatus,
  elements: VoiceSettingsElements
): void {
  elements.status.textContent = status.ready ? "Ready." : "Not available yet.";
}

export function renderVoiceSetupLoadError(elements: VoiceSettingsElements): void {
  elements.status.textContent = "Voice input status could not be loaded.";
}
