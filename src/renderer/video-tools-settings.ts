import { fluentButton, fluentField, fluentInput, fluentText } from "./fluent.js";
import type { DesktopApi } from "../shared/ipc.js";
import type { VideoToolsStatus } from "../shared/video-tools.js";

export function videoToolsSettings(api: DesktopApi): { host: HTMLElement; refresh: () => Promise<void> } {
  const host = document.createElement("section");
  host.id = "video-tools-settings";
  host.className = "settings-results";
  host.setAttribute("aria-label", "Video tools settings");
  let state: VideoToolsStatus = { state: "not-set-up", configuredPath: null, reason: "Not checked.", files: [] };
  let draft = "", busy = false, candidates: string[] = [];
  let actionFocusId: string | null = null;
  const names = { "not-set-up": "Not set up", downloading: "Downloading", ready: "Ready", failed: "Failed" };
  const text = (tag: "p" | "h3", value: string) => fluentText(tag, value);
  const action = (label: string, handler: () => Promise<void>, id: string) => {
    return fluentButton(label, { id, disabled: busy, onClick: () => { actionFocusId = id; void run(handler); } });
  };
  async function run(handler: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true; render();
    try { await handler(); }
    catch (error) {
      state = { ...state, state: "failed", reason: error instanceof Error ? error.message : String(error), files: [] };
    } finally { busy = false; render(); actionFocusId = null; }
  }
  function render(): void {
    const focusedId = actionFocusId ?? (host.contains(document.activeElement) ? document.activeElement?.id : null);
    host.replaceChildren();
    host.setAttribute("aria-busy", String(busy));
    host.append(text("h3", "Local video tools"),
      text("p", "Choose FFmpeg and FFprobe on this PC. Demo Creator does not bundle, download, or install these binaries."));
    const status = text("p", `${busy ? "Checking…" : names[state.state]} — ${state.reason}`);
    status.id = "video-tools-status"; status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
    host.append(status);
    const wrapper = fluentInput({ value: draft, disabled: busy, id: "video-tools-path",
      "aria-describedby": "video-tools-path-help", autoComplete: "off", spellCheck: false });
    const input = wrapper.querySelector("input")!;
    input.addEventListener("input", () => { draft = input.value; });
    host.append(fluentField("FFmpeg executable path", wrapper));
    const hint = text("p", "Use a trusted Windows build. Keep ffprobe.exe beside ffmpeg.exe. Verification runs both files and records their versions and SHA-256 hashes; a hash is not a publisher signature.");
    hint.id = "video-tools-path-help"; host.append(hint);
    const actions = document.createElement("div"); actions.className = "section-actions";
    actions.style.flexWrap = "wrap";
    actions.append(
      action("Browse…", async () => { const selected = await api.browseVideoTools(); if (selected) draft = selected; }, "video-tools-browse"),
      action("Verify and save", async () => {
        state = await api.selectVideoTools(draft);
        if (state.configuredPath) draft = state.configuredPath;
      }, "video-tools-save"),
      action("Detect existing", async () => { candidates = await api.detectVideoTools();
        if (!candidates.length) state = { ...state, reason: "No existing FFmpeg found. Choose a file or follow the download instructions." };
      }, "video-tools-detect"),
      action("Check again", async () => { state = await api.getVideoToolsStatus(); }, "video-tools-check"),
      action("Clear selection", async () => { state = await api.selectVideoTools(""); draft = ""; candidates = []; }, "video-tools-clear")
    );
    host.append(actions);
    for (const candidate of candidates) {
      const row = document.createElement("div"); row.className = "panel-section";
      const location = text("p", candidate); location.style.overflowWrap = "anywhere";
      row.append(location, action("Use detected", async () => {
        state = await api.selectVideoTools(candidate); draft = candidate;
      }, "video-tools-use-" + candidates.indexOf(candidate)));
      host.append(row);
    }
    if (candidates.length) host.append(text("p", "Detection lists paths only. A binary does not run until you choose Use detected or Verify and save."));
    const guide = document.createElement("section"); guide.className = "panel-section";
    guide.append(text("h3", "Get FFmpeg"),
      text("p", "In Terminal or PowerShell, run winget install Gyan.FFmpeg, then select Detect existing. Or open the official Windows build links, download a trusted build, extract it, and browse for bin\\ffmpeg.exe."),
      action("Open download instructions", async () => { state = await api.openVideoToolsDownloadGuide(); }, "video-tools-guide"),
      text("p", "Downloads run in your browser, not in Demo Creator. Downloading is a guided setup state, not measured progress. After extraction, choose and verify the files."),
      text("p", "FFmpeg is a separate, user-installed tool. Its license and linked libraries depend on the selected build; builds can include GPL components. Review the supplier’s license and source notices. Demo Creator does not distribute GPL decoder binaries."));
    host.append(guide);
    if (state.files.length) {
      const details = document.createElement("details");
      details.append(Object.assign(document.createElement("summary"), { textContent: "Verified versions and hashes" }));
      for (const file of state.files) {
        const line = text("p", `${file.name}: ${file.version}\nSHA-256: ${file.sha256}\n${file.byteLength.toLocaleString()} bytes`);
        line.style.overflowWrap = "anywhere"; details.append(line);
      }
      host.append(details);
    }
    host.append(text("p", "Ready enables only the local decoder prerequisite. Audio transcription, cloud analysis, and video story Send remain separately gated."));
    const layout = document.createElement("div");
    layout.style.display = "grid";
    layout.style.gap = "var(--size120)";
    layout.append(...Array.from(host.childNodes));
    host.append(layout);
    guide.style.display = "grid";
    guide.style.gap = "var(--size80)";
    if (focusedId && !busy) document.getElementById(focusedId)?.focus();
  }
  const refresh = async () => { await run(async () => {
    state = await api.getVideoToolsStatus(); draft = state.configuredPath ?? draft;
  }); };
  render();
  return { host, refresh };
}
