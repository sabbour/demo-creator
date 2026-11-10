import { fluentButton, fluentField, fluentInput, fluentText } from "./fluent.js";
import type { DesktopApi } from "../shared/ipc.js";
import type { VideoToolsStatus } from "../shared/video-tools.js";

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
    catch (error) {
      state = { ...state, state: "failed", reason: error instanceof Error ? error.message : String(error) };
    } finally { busy = false; render(); actionFocusId = null; }
  }
  function render(): void {
    const focusedId = actionFocusId ?? (host.contains(document.activeElement) ? document.activeElement?.id : null);
    host.replaceChildren();
    host.setAttribute("aria-busy", String(busy));
    host.append(text("h3", "Video tools"));
    const statusMessage = busy || state.state === "checking" ? "Checking…"
      : state.state === "ready" ? "Ready."
      : state.state === "failed" ? "Could not verify video tools. Choose another file."
      : state.state === "choice-needed" ? "Choose a video tools folder."
      : state.state === "incomplete-discovery" ? "Search incomplete. Browse for FFmpeg."
      : "Not set up.";
    const status = text("p", statusMessage);
    status.id = "video-tools-status"; status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
    host.append(status);
    const wrapper = fluentInput({ value: draft, readOnly: true, disabled: busy, id: "video-tools-path",
      "aria-describedby": "video-tools-path-help", autoComplete: "off", spellCheck: false });
    host.append(fluentField("FFmpeg executable path", wrapper));
    const actions = document.createElement("div"); actions.className = "section-actions";
    actions.style.flexWrap = "wrap";
    actions.append(
      action("Browse…", async () => {
        const selected = await api.browseVideoTools();
        if (!selected) return;
        draft = selected;
        state = await api.selectVideoTools(selected);
        if (state.configuredPath) draft = state.configuredPath;
      }, "video-tools-browse", "primary"),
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
    host.append(actions);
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
    host.append(help);
    const candidateGeneration = state.generation;
    for (const candidate of state.candidates) {
      const row = document.createElement("div"); row.className = "panel-section";
      const location = text("p", candidate.discoveredPath === candidate.configuredPath
        ? candidate.configuredPath : `${candidate.discoveredPath} → ${candidate.configuredPath}`);
      location.style.overflowWrap = "anywhere";
      const replace = Boolean(state.configuredPath);
      row.append(location, action(replace ? "Replace selection and verify" : "Choose and verify", async () => {
        state = await api.useAutomaticVideoTools({
          candidateId: candidate.candidateId, generation: candidateGeneration, ...(replace ? { replace: true } : {})
        });
        if (state.configuredPath) draft = state.configuredPath;
      }, `video-tools-candidate-${state.candidates.indexOf(candidate)}`));
      host.append(row);
    }
    const layout = document.createElement("div");
    layout.style.display = "grid";
    layout.style.gap = "var(--size120)";
    layout.append(...Array.from(host.childNodes));
    host.append(layout);
    if (focusedId && !busy) document.getElementById(focusedId)?.focus();
  }
  const refresh = async () => {
    try {
      state = await api.getVideoToolsStatus();
      draft = state.configuredPath ?? "";
      render();
    } catch (error) {
      state = { ...state, state: "failed", reason: error instanceof Error ? error.message : String(error) };
      render();
    }
  };
  render();
  return { host, refresh };
}
