import type { PackWorkspaceSnapshotV1 } from "../shared/pack-creator.js";
import type { PackPreviewStateV1 } from "../shared/pack-runtime.js";
import type { PackPreviewSettingsStatusV1 } from "../shared/pack-preview-settings.js";
import type { DesktopApi } from "../shared/ipc.js";

export function packPreviewStatusText(status: PackPreviewStateV1["status"]): string {
  switch (status) {
    case "not-run": return "Preview has not run.";
    case "initializing": return "Preview is initializing.";
    case "ready": return "The workspace reports that preview is ready.";
    case "blocked": return "Preview is blocked.";
    case "closed": return "Preview is closed.";
    case "failed": return "Preview failed.";
  }
}

export function packPreviewExecutionModeText(preview: PackPreviewStateV1): string {
  if (!("effectiveMode" in preview) || !preview.effectiveMode) return "Execution mode: not assigned.";
  return preview.effectiveMode === "non-sandboxed"
    ? "Execution mode: non-isolated."
    : "MXC requested; capability checked.";
}

export interface PackPreviewSettingsControl {
  host: HTMLElement;
  dispose(): void;
}

export function createPackPreviewSettingsControl(
  api: Pick<DesktopApi, "getPackPreviewSettings" | "setPackPreviewSandbox" | "onPackPreviewSettingsChanged">,
): PackPreviewSettingsControl {
  const host = document.createElement("div");
  host.className = "pack-preview-settings-control";
  let settings: PackPreviewSettingsStatusV1 | undefined;
  let busy = false;
  let disposed = false;
  let error = "";

  function receive(next: PackPreviewSettingsStatusV1): void {
    if (disposed || (settings && next.revision < settings.revision)) return;
    settings = next;
    render();
  }

  function render(): void {
    host.replaceChildren();
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = settings?.mode === "non-isolated";
    input.disabled = busy || !settings;
    input.addEventListener("change", () => { void changeMode(input.checked); });
    const copy = document.createElement("span");
    copy.textContent = "Run Pack previews without isolation";
    label.append(input, copy);
    host.append(label);

    if (settings) {
      const currentMode = settings.mode === "non-isolated"
        ? "Pack previews run without isolation for this app session."
        : settings.effectiveMode === "sandboxed"
          ? "Pack previews use isolation for this app session."
          : `Isolated preview is selected, but isolation is unavailable. Preview is blocked. ${settings.capability.reason}`;
      const status = document.createElement("p");
      status.textContent = currentMode;
      status.setAttribute("role", settings.mode === "isolated" && settings.effectiveMode !== "sandboxed" ? "alert" : "status");
      host.append(status);

      if (settings.mode === "non-isolated") {
        const warning = document.createElement("p");
        warning.className = "pack-preview-warning";
        warning.setAttribute("role", "alert");
        warning.textContent = "Warning: Pack preview runs without isolation as an ordinary Windows process.";
        host.append(warning);
      }
    } else {
      const status = document.createElement("p");
      status.textContent = "Loading Pack preview settings…";
      status.setAttribute("role", "status");
      host.append(status);
    }

    if (error) {
      const message = document.createElement("p");
      message.textContent = error;
      message.setAttribute("role", "alert");
      host.append(message);
    }
  }

  async function changeMode(nonIsolated: boolean): Promise<void> {
    if (busy || !settings) return;
    busy = true;
    error = "";
    render();
    try {
      receive(await api.setPackPreviewSandbox(!nonIsolated, settings.revision));
    } catch (failure) {
      error = failure instanceof Error ? failure.message : "Pack preview settings could not be changed.";
      try { receive(await api.getPackPreviewSettings()); } catch { /* Keep the last known setting. */ }
    } finally {
      busy = false;
      if (!disposed) render();
    }
  }

  const unsubscribe = api.onPackPreviewSettingsChanged(receive);
  void api.getPackPreviewSettings().then(receive).catch((failure: unknown) => {
    if (!disposed) {
      error = failure instanceof Error ? failure.message : "Pack preview settings could not be loaded.";
      render();
    }
  });
  render();
  return {
    host,
    dispose() {
      disposed = true;
      unsubscribe();
    },
  };
}

export function renderPackPreview(
  snapshot: PackWorkspaceSnapshotV1,
  settingsControl: HTMLElement,
): HTMLElement {
  const section = document.createElement("section");
  section.className = "pack-panel pack-preview";
  section.setAttribute("aria-labelledby", "pack-preview-title");

  const heading = document.createElement("h2");
  heading.id = "pack-preview-title";
  heading.textContent = "Preview status";
  section.append(heading);

  const status = document.createElement("p");
  status.className = "pack-preview-status";
  status.textContent = packPreviewStatusText(snapshot.preview.status);
  section.append(status);

  section.append(settingsControl);

  const mode = document.createElement("p");
  mode.className = "pack-preview-mode";
  mode.textContent = packPreviewExecutionModeText(snapshot.preview);
  if ("preferenceRevision" in snapshot.preview && snapshot.preview.preferenceRevision !== undefined) {
    mode.dataset.preferenceRevision = String(snapshot.preview.preferenceRevision);
  }
  section.append(mode);

  const explanation = document.createElement("p");
  explanation.textContent = "Pack source runs in the selected helper process. This panel reports its main-process status.";
  section.append(explanation);

  if (snapshot.preview.status !== "not-run" && snapshot.preview.findings.length > 0) {
    const findings = document.createElement("ul");
    findings.className = "pack-finding-list";
    for (const finding of snapshot.preview.findings) {
      const item = document.createElement("li");
      item.dataset.severity = finding.severity;
      item.textContent = `${finding.severity}: ${finding.message}`;
      findings.append(item);
    }
    section.append(findings);
  }

  return section;
}
