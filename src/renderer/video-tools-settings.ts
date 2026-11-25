import { fluentButton, fluentField, fluentInput, fluentText } from "./fluent.js";
import { settingsRow, settingsSection } from "./settings-layout.js";
import type { DesktopApi } from "../shared/ipc.js";
import type { VideoToolsStatus } from "../shared/video-tools.js";
import { rendererErrorText } from "./renderer-error-text.js";

export function videoToolsSettings(api: DesktopApi): { host: HTMLElement; refresh: () => Promise<void> } {
  const host = document.createElement("section");
  host.id = "video-tools-settings";
  host.className = "settings-results";
  host.setAttribute("aria-label", "Video tools settings");
  let state: VideoToolsStatus = {
    state: "not-set-up", mode: null, configuredPath: null, discoveredPath: null, generation: 0,
    reason: "Not checked.", files: [], candidates: [], issues: [], attemptPath: null
  };
  let draft = "", busy = false;
  let actionFocusId: string | null = null;
  const text = (tag: "p" | "h3", value: string) => fluentText(tag, value);
  const action = (label: string, handler: () => Promise<void>, id: string, appearance: "primary" | "secondary" = "secondary") => {
    return fluentButton(label, { id, appearance, disabled: busy, onClick: () => { actionFocusId = id; void run(handler); } });
  };
  async function run(handler: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true; render();
    try { await handler(); }
    catch {
      state = { ...state, state: "failed", reason: "Video tools could not be checked. Try again or browse for a file." };
    } finally { busy = false; render(); actionFocusId = null; }
  }
  function render(): void {
    const focusedId = actionFocusId ?? (host.contains(document.activeElement) ? document.activeElement?.id : null);
    host.replaceChildren();
    host.setAttribute("aria-busy", String(busy));
    const section = settingsSection(
      "FFmpeg setup",
      "App-wide. The selected FFmpeg path saves automatically and is checked when this section opens."
    );
    const statusMessage = busy || state.state === "checking" ? "Checking…"
      : state.state === "ready" ? "Ready."
      : state.state === "failed" ? "Could not verify video tools."
      : state.state === "choice-needed" ? "Choose a video tools folder."
      : state.state === "incomplete-discovery" ? "Search incomplete. Browse for FFmpeg."
      : "Not set up.";
    const status = text("p", statusMessage);
    status.id = "video-tools-status";
    status.className = `settings-status${state.state === "failed" ? " settings-status-error" : ""}`;
    status.setAttribute("role", state.state === "failed" ? "alert" : "status");
    status.setAttribute("aria-live", state.state === "failed" ? "assertive" : "polite");
    const pathRow = settingsRow("FFmpeg executable");
    pathRow.copy.append(status);
    const wrapper = fluentInput({ value: draft, readOnly: true, disabled: busy, id: "video-tools-path",
      "aria-describedby": "video-tools-path-help", autoComplete: "off", spellCheck: false });
    pathRow.controls.append(fluentField("FFmpeg executable path", wrapper));
    if (state.state === "failed" && state.reason) {
      const reason = text("p", state.reason);
      reason.id = "video-tools-reason";
      reason.className = "settings-status settings-status-error";
      reason.setAttribute("role", "alert");
      reason.setAttribute("aria-live", "assertive");
      pathRow.copy.append(reason);
    }
    section.append(pathRow.element);
    const actions = document.createElement("div"); actions.className = "section-actions";
    actions.style.flexWrap = "wrap";
    const currentFile = draft || state.attemptPath || state.configuredPath;
    if (state.state === "failed" && currentFile) {
      actions.append(action("Retry", async () => {
        state = await api.selectVideoTools(currentFile);
        if (state.configuredPath) draft = state.configuredPath;
      }, "video-tools-retry", "primary"));
    }
    actions.append(
      action("Browse…", async () => {
        const selected = await api.browseVideoTools();
        if (!selected) return;
        draft = selected;
        state = await api.selectVideoTools(selected);
        if (state.configuredPath) draft = state.configuredPath;
      }, "video-tools-browse", state.state === "failed" && currentFile ? "secondary" : "primary"),
      action("Find automatically", async () => {
        state = await api.useAutomaticVideoTools({});
        if (state.configuredPath) draft = state.configuredPath;
      }, "video-tools-automatic")
    );
    if (state.configuredPath) {
      actions.append(action("Clear", async () => {
        state = await api.selectVideoTools(""); draft = "";
      }, "video-tools-clear"));
    }
    const actionRow = settingsRow("Setup actions", "Choose a folder or search for FFmpeg.");
    actionRow.controls.append(actions);
    section.append(actionRow.element);
    const hint = text("p", "Needs ffmpeg.exe and ffprobe.exe in the same folder.");
    hint.id = "video-tools-path-help";
    const guide = document.createElement("a");
    guide.id = "video-tools-guide";
    guide.href = "#";
    guide.setAttribute("aria-disabled", String(busy));
    guide.textContent = "How to get FFmpeg";
    guide.addEventListener("click", (event) => {
      event.preventDefault();
      if (busy) return;
      actionFocusId = guide.id;
      void run(async () => { state = await api.openVideoToolsDownloadGuide(); });
    });
    const help = document.createElement("div");
    help.className = "video-tools-help";
    help.append(hint, guide);
    pathRow.copy.append(help);
    const candidateGeneration = state.generation;
    for (const candidate of state.candidates) {
      const location = text("p", candidate.discoveredPath === candidate.configuredPath
        ? candidate.configuredPath : `${candidate.discoveredPath} → ${candidate.configuredPath}`);
      location.style.overflowWrap = "anywhere";
      const replace = Boolean(state.configuredPath);
      const row = settingsRow("Detected FFmpeg", location.textContent ?? "");
      row.controls.append(action(replace ? "Replace selection and verify" : "Choose and verify", async () => {
        state = await api.useAutomaticVideoTools({
          candidateId: candidate.candidateId, generation: candidateGeneration, ...(replace ? { replace: true } : {})
        });
        if (state.configuredPath) draft = state.configuredPath;
      }, `video-tools-candidate-${state.candidates.indexOf(candidate)}`));
      section.append(row.element);
    }
    host.append(section);
    if (focusedId && !busy) document.getElementById(focusedId)?.focus();
  }
  const refresh = async () => {
    try {
      state = await api.getVideoToolsStatus();
      draft = state.attemptPath ?? state.configuredPath ?? "";
      render();
    } catch (error) {
      state = { ...state, state: "failed", reason: rendererErrorText(error) };
      render();
    }
  };
  render();
  return { host, refresh };
}
