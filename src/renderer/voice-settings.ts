import type { VoiceSetupStatus } from "../shared/voice.js";

export interface VoiceSettingsElements {
  status: HTMLElement;
  engine: HTMLElement;
  model: HTMLElement;
  verification: HTMLElement;
  policy: HTMLElement;
  destination: HTMLElement;
  disk: HTMLElement;
  licenseNotes: HTMLElement;
  openGates: HTMLElement;
  downloadButton: HTMLButtonElement;
}

export function renderVoiceSetupStatus(
  status: VoiceSetupStatus,
  elements: VoiceSettingsElements
): void {
  elements.status.textContent = status.ready && status.executionEnabled
    ? "Ready."
    : "Not ready. Voice input is unavailable.";
  const { engine, model } = status.candidate;
  elements.engine.textContent = `${engine.name} ${engine.version} (release ${engine.release}; source commit ${engine.sourceCommit}). Download: ${engine.archiveUrl} (${engine.archiveBytes.toLocaleString("en-US")} bytes; SHA-256 ${engine.archiveSha256}; declared license ${engine.license}).`;
  elements.model.textContent = `${model.name} (${model.language}), revision ${model.revision}. Download: ${model.downloadUrl} (${model.bytes.toLocaleString("en-US")} bytes; SHA-256 ${model.sha256}; declared license ${model.license}).`;
  elements.verification.textContent = status.verificationNotice;
  elements.policy.textContent = `${status.policy.language} Automatic Send is off. Runtime limits: ${status.policy.inferenceThreads} inference threads, a ${status.policy.maxModelBytes.toLocaleString("en-US")}-byte model limit, and a ${status.policy.committedMemoryBytes.toLocaleString("en-US")}-byte committed-memory cap.`;
  elements.destination.textContent = `Destination: ${status.policy.destination}`;
  elements.disk.textContent = status.policy.diskDisclosure;
  elements.licenseNotes.replaceChildren(...status.licenseNotes.map(listItem));
  elements.openGates.replaceChildren(...status.openGates.map(listItem));
  elements.downloadButton.disabled = true;
}

export function renderVoiceSetupLoadError(elements: VoiceSettingsElements): void {
  elements.status.textContent = "Voice input status could not be loaded.";
  elements.downloadButton.disabled = true;
  for (const element of [elements.engine, elements.model, elements.verification, elements.policy, elements.destination, elements.disk]) {
    element.textContent = "";
  }
  elements.licenseNotes.replaceChildren();
  elements.openGates.replaceChildren();
}

function listItem(value: string): HTMLLIElement {
  const item = document.createElement("li");
  item.textContent = value;
  return item;
}
