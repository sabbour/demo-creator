import type { PackWorkspaceSnapshotV1 } from "../shared/pack-creator.js";
import type { PackPreviewStateV1 } from "../shared/pack-runtime.js";
import type { PackPreviewSettingsStatusV1 } from "../shared/pack-preview-settings.js";
import type { DesktopApi } from "../shared/ipc.js";
import { rendererErrorText } from "./renderer-error-text.js";
import { fluentButton, fluentCheckbox, fluentWarningCallout } from "./fluent.js";
import { settingsRow, settingsSection } from "./settings-layout.js";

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
    : preview.effectiveMode === "split-sandboxed"
      ? "Execution mode: MXC build worker; Chromium-sandboxed renderer outside MXC."
      : "Execution mode: sandboxed.";
}

export interface PackPreviewSettingsControl {
  host: HTMLElement;
  dispose(): void;
}

export interface PackPreviewGallerySelection {
  componentId: string;
  profileId: string;
  busy: boolean;
  lastSuccessful: { componentName: string; profileName: string } | null;
  onComponentChange(componentId: string): void;
  onProfileChange(profileId: string): void;
  onOpen(): void;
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
  let restoreFocus = false;

  function receive(next: PackPreviewSettingsStatusV1): void {
    if (disposed || (settings && next.revision < settings.revision)) return;
    settings = next;
    render();
  }

  function render(): void {
    host.replaceChildren();
    const section = settingsSection(
      "Preview isolation",
      "Applies to this app session. The checkbox takes effect immediately and resets when the app closes."
    );
    const checkbox = fluentCheckbox("Run Pack previews without isolation", settings?.mode === "non-isolated");
    const input = checkbox.querySelector<HTMLInputElement>("input");
    if (!input) throw new Error("Fluent UI did not render the Pack preview checkbox.");
    input.type = "checkbox";
    input.id = "settings-pack-preview-toggle";
    input.disabled = busy || !settings;
    input.addEventListener("change", () => {
      restoreFocus = true;
      void changeMode(input.checked);
    });
    const row = settingsRow("Preview mode");
    const warningCallouts: HTMLElement[] = [];

    if (settings) {
      const isolationUnavailable = settings.mode === "isolated" && settings.effectiveMode !== "split-sandboxed";
      const currentMode = settings.mode === "non-isolated"
        ? "Pack previews bypass MXC runtime acceptance for this app session. The renderer remains sandboxed."
        : settings.effectiveMode === "split-sandboxed"
          ? `Pack builds run in MXC. Generated browser code runs in a separate Chromium-sandboxed renderer outside MXC. ${settings.capability.reason}`
          : `Isolated preview is selected, but isolation is unavailable. Preview is blocked. ${settings.capability.reason}`;
      if (isolationUnavailable) {
        warningCallouts.push(fluentWarningCallout(currentMode));
      } else {
        const status = document.createElement("p");
        status.textContent = currentMode;
        status.className = "settings-status";
        status.setAttribute("role", "status");
        status.setAttribute("aria-live", "polite");
        row.copy.append(status);
      }

      if (settings.mode === "non-isolated") {
        warningCallouts.push(fluentWarningCallout("Pack preview does not count toward MXC runtime acceptance."));
      }
    } else {
      const status = document.createElement("p");
      status.textContent = "Loading Pack preview settings…";
      status.className = "settings-status";
      status.setAttribute("role", "status");
      status.setAttribute("aria-live", "polite");
      row.copy.append(status);
    }
    row.controls.append(checkbox);
    section.append(row.element, ...warningCallouts);

    if (error) {
      const message = document.createElement("p");
      message.textContent = error;
      message.className = "settings-status settings-status-error";
      message.setAttribute("role", "alert");
      const actions = document.createElement("div");
      actions.className = "section-actions";
      actions.append(fluentButton("Retry", {
        id: "pack-preview-settings-retry",
        disabled: busy,
        onClick: () => { void refresh(); }
      }));
      section.append(message, actions);
    }
    host.append(section);

    if (restoreFocus && !busy) {
      host.querySelector<HTMLElement>("#settings-pack-preview-toggle")?.focus();
      restoreFocus = false;
    }
  }

  async function refresh(): Promise<void> {
    busy = true;
    error = "";
    render();
    try {
      receive(await api.getPackPreviewSettings());
    } catch (failure) {
      error = rendererErrorText(failure, "Pack preview settings could not be loaded.");
    } finally {
      busy = false;
      if (!disposed) render();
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
      error = rendererErrorText(failure, "Pack preview settings could not be changed.");
      try { receive(await api.getPackPreviewSettings()); } catch { /* Keep the last known setting. */ }
    } finally {
      busy = false;
      if (!disposed) render();
    }
  }

  const unsubscribe = api.onPackPreviewSettingsChanged(receive);
  void api.getPackPreviewSettings().then(receive).catch((failure: unknown) => {
    if (!disposed) {
      error = rendererErrorText(failure, "Pack preview settings could not be loaded.");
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
  selection: PackPreviewGallerySelection,
): HTMLElement {
  const section = document.createElement("section");
  section.className = "pack-panel pack-preview";
  section.setAttribute("aria-labelledby", "pack-preview-title");

  const heading = document.createElement("h2");
  heading.id = "pack-preview-title";
  heading.textContent = "Component preview";
  section.append(heading);

  const candidate = snapshot.candidate;
  const components = candidate?.output.components ?? [];
  const profiles = candidate?.output.compatibility.renderProfiles ?? [];
  const component = components.find((item) => item.componentId === selection.componentId);
  const profile = profiles.find((item) => item.profileId === selection.profileId);
  const selectors = document.createElement("div");
  selectors.className = "pack-preview-selectors";
  const addSelect = (
    labelText: string,
    value: string,
    options: Array<{ value: string; label: string }>,
    onChange: (value: string) => void,
  ) => {
    const label = document.createElement("label");
    label.className = "pack-field";
    const title = document.createElement("span");
    title.textContent = labelText;
    const select = document.createElement("select");
    select.dataset.packFocus = labelText.toLowerCase().replaceAll(" ", "-");
    select.disabled = selection.busy || options.length === 0;
    for (const option of options) {
      const entry = document.createElement("option");
      entry.value = option.value;
      entry.textContent = option.label;
      entry.selected = option.value === value;
      select.append(entry);
    }
    select.addEventListener("change", () => onChange(select.value));
    label.append(title, select);
    selectors.append(label);
  };
  addSelect("Component", selection.componentId, components.map((item) => ({
    value: item.componentId,
    label: item.name,
  })), selection.onComponentChange);
  addSelect("Render profile", selection.profileId, profiles.map((item) => ({
    value: item.profileId,
    label: `${item.width} × ${item.height} · ${item.theme} · ${item.uiScale}%`,
  })), selection.onProfileChange);
  section.append(selectors);
  const openButton = fluentButton("Preview selected component", {
    type: "button",
    appearance: "primary",
    disabled: selection.busy || !component || !profile,
  });
  openButton.dataset.packFocus = "open-component-preview";
  openButton.addEventListener("click", selection.onOpen);
  section.append(openButton);

  const view = document.createElement("div");
  view.className = "pack-preview-view";
  const status = document.createElement("p");
  status.className = "pack-preview-status";
  status.setAttribute("role", "status");
  status.textContent = packPreviewStatusText(snapshot.preview.status);
  view.append(status);
  const currentLabel = document.createElement("p");
  currentLabel.className = "pack-panel-hint";
  currentLabel.textContent = component && profile
    ? `Selected: ${component.name} · ${profile.width} × ${profile.height} · ${profile.theme} · ${profile.uiScale}%`
    : "Create a candidate to select a component and render profile.";
  view.append(currentLabel);
  if (selection.lastSuccessful) {
    const lastSuccess = document.createElement("p");
    lastSuccess.className = "pack-panel-hint";
    lastSuccess.textContent = `Last successful preview: ${selection.lastSuccessful.componentName} · ${selection.lastSuccessful.profileName}`;
    view.append(lastSuccess);
  }
  const helperMessage = document.createElement("p");
  helperMessage.className = "pack-panel-hint";
  helperMessage.textContent = snapshot.preview.status === "ready"
    ? "The component runs in the sandboxed Pack workspace view."
    : "Component source runs only while the preview is open.";
  view.append(helperMessage);
  const viewport = document.createElement("div");
  viewport.className = "pack-preview-viewport";
  viewport.setAttribute("role", "region");
  viewport.setAttribute("aria-label", "Sandboxed Pack component preview");
  view.append(viewport);
  section.append(view);

  section.append(settingsControl);

  const mode = document.createElement("p");
  mode.className = "pack-preview-mode";
  mode.textContent = packPreviewExecutionModeText(snapshot.preview);
  if ("preferenceRevision" in snapshot.preview && snapshot.preview.preferenceRevision !== undefined) {
    mode.dataset.preferenceRevision = String(snapshot.preview.preferenceRevision);
  }
  section.append(mode);

  const explanation = document.createElement("p");
  explanation.textContent = "Pack source runs in a sandboxed renderer inside the Pack workspace. This panel reports main-process status.";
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
