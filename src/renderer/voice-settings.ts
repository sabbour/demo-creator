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

export function formatVoiceSetupDisclosure(status: VoiceSetupStatus): {
  engine: string;
  model: string;
  policy: string;
  destination: string;
  disk: string;
} {
  return {
    engine:
      `${status.candidate.engine.name} ${status.candidate.engine.version} ` +
      `(release ${status.candidate.engine.release}; source commit ${status.candidate.engine.sourceCommit}). ` +
      `Download: ${status.candidate.engine.archiveUrl} ` +
      `(${status.candidate.engine.archiveBytes.toLocaleString("en-US")} bytes; ` +
      `SHA-256 ${status.candidate.engine.archiveSha256}; declared license ${status.candidate.engine.license}).`,
    model:
      `${status.candidate.model.name} (${status.candidate.model.language}), ` +
      `revision ${status.candidate.model.revision}. Download: ${status.candidate.model.downloadUrl} ` +
      `(${status.candidate.model.bytes.toLocaleString("en-US")} bytes; ` +
      `SHA-256 ${status.candidate.model.sha256}; declared license ${status.candidate.model.license}).`,
    policy:
      `${status.policy.language} Automatic Send is off. Runtime limits: ` +
      `${status.policy.inferenceThreads} inference threads, a ` +
      `${status.policy.maxModelBytes.toLocaleString("en-US")}-byte model limit, and a ` +
      `${status.policy.committedMemoryBytes.toLocaleString("en-US")}-byte committed-memory cap.`,
    destination: `Destination: ${status.policy.destination}`,
    disk: status.policy.diskDisclosure
  };
}

export function renderVoiceSetupStatus(
  status: VoiceSetupStatus,
  elements: VoiceSettingsElements
): void {
  const disclosure = formatVoiceSetupDisclosure(status);
  elements.status.textContent = status.ready
    ? "Local voice input is ready."
    : "Local voice input is not ready. Download and execution are disabled.";
  elements.engine.textContent = disclosure.engine;
  elements.model.textContent = disclosure.model;
  elements.verification.textContent = status.verificationNotice;
  elements.policy.textContent = disclosure.policy;
  elements.destination.textContent = disclosure.destination;
  elements.disk.textContent = disclosure.disk;
  elements.licenseNotes.replaceChildren(...status.licenseNotes.map((note) => listItem(note)));
  elements.openGates.replaceChildren(...status.openGates.map((gate) => listItem(gate)));
  elements.downloadButton.disabled = !status.downloadEnabled;
  elements.downloadButton.textContent = status.downloadEnabled
    ? "Download voice files"
    : "Download unavailable";
  elements.downloadButton.title = status.downloadEnabled
    ? "Download the disclosed local voice files"
    : "Download is unavailable until all required checks are complete";
}

export function renderVoiceSetupLoadError(elements: VoiceSettingsElements): void {
  elements.status.textContent = "Local voice setup details could not be loaded.";
  elements.downloadButton.disabled = true;
  elements.downloadButton.textContent = "Download unavailable";
  elements.downloadButton.title = "Local voice setup details could not be loaded";
}

function listItem(text: string): HTMLLIElement {
  const item = document.createElement("li");
  item.textContent = text;
  return item;
}
