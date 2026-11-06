import { fluentButton, fluentField, fluentInput, fluentText } from "./fluent.js";
import type { DesktopApi } from "../shared/ipc.js";
import type { VideoToolsCandidate, VideoToolsStatus } from "../shared/video-tools.js";

export function videoToolsSettings(api: DesktopApi): { host: HTMLElement; refresh: () => Promise<void> } {
  const host = document.createElement("section");
  host.id = "video-tools-settings";
  host.className = "settings-results";
  host.setAttribute("aria-label", "Video tools settings");
  let state: VideoToolsStatus = {
    state: "not-set-up", mode: null, configuredPath: null, discoveredPath: null, generation: 0,
    reason: "Not checked.", files: [], candidates: [], issues: [], attemptPath: null
  };
  let draft = "", busy = false, manualCandidates: VideoToolsCandidate[] = [];
  let actionFocusId: string | null = null;
  const names: Record<VideoToolsStatus["state"], string> = {
    "not-set-up": "Not set up", downloading: "Download setup", checking: "Checking",
    "needs-check": "Needs check", ready: "Ready", failed: "Failed", "not-found": "Not found",
    "incomplete-discovery": "Incomplete discovery", "choice-needed": "Choose a pair"
  };
  const text = (tag: "p" | "h3", value: string) => fluentText(tag, value);
  const action = (label: string, handler: () => Promise<void>, id: string) => {
    return fluentButton(label, { id, disabled: busy, onClick: () => { actionFocusId = id; void run(handler); } });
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
    host.append(text("h3", "Local video tools"),
      text("p", "Choose ffmpeg.exe on this PC. Keep ffprobe.exe in the same folder."));
    const statusMessage = busy || state.state === "checking" ? "Checking…"
      : state.state === "not-set-up"
        ? state.reason === "Not checked." ? "Not checked."
          : `Not set up — ${state.reason}`
      : state.state === "downloading"
        ? `${names[state.state]} — Instructions opened in your browser.`
      : `${names[state.state]} — ${state.reason}`;
    const status = text("p", statusMessage);
    status.id = "video-tools-status"; status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
    host.append(status);
    const wrapper = fluentInput({ value: draft, disabled: busy, id: "video-tools-path",
      "aria-describedby": "video-tools-path-help", autoComplete: "off", spellCheck: false });
    const input = wrapper.querySelector("input")!;
    input.addEventListener("input", () => { draft = input.value; });
    host.append(fluentField("FFmpeg executable path", wrapper));
    const hint = text("p", "Use a trusted Windows build. See setup and safety details.");
    hint.id = "video-tools-path-help"; host.append(hint);
    const actions = document.createElement("div"); actions.className = "section-actions";
    actions.style.flexWrap = "wrap";
    actions.append(
      action("Browse…", async () => { const selected = await api.browseVideoTools(); if (selected) draft = selected; }, "video-tools-browse"),
      action("Verify and save", async () => {
        state = await api.selectVideoTools(draft);
        if (state.configuredPath) draft = state.configuredPath;
        manualCandidates = [];
      }, "video-tools-save"),
      action("Detect existing", async () => {
        const discovery = await api.detectVideoTools();
        manualCandidates = discovery.candidates;
        state = await api.getVideoToolsStatus();
        state = { ...state, candidates: discovery.candidates, generation: discovery.generation, issues: discovery.issues };
        if (!discovery.complete) state = { ...state, reason: "Discovery was incomplete. Review its issues before choosing a path." };
      }, "video-tools-detect"),
      action("Use automatic detection", async () => {
        state = await api.useAutomaticVideoTools({});
        if (state.configuredPath) draft = state.configuredPath;
        manualCandidates = [];
      }, "video-tools-automatic"),
      action("Check again", async () => {
        state = await api.recheckVideoTools();
        if (state.configuredPath) draft = state.configuredPath;
        manualCandidates = [];
      }, "video-tools-check"),
      action("Clear selection", async () => { state = await api.selectVideoTools(""); draft = ""; manualCandidates = []; }, "video-tools-clear"),
      action("Open download instructions", async () => { state = await api.openVideoToolsDownloadGuide(); }, "video-tools-guide")
    );
    host.append(actions);
    if (state.configuredPath) {
      const selected = text("p", `Selected FFmpeg: ${state.configuredPath}`);
      selected.style.overflowWrap = "anywhere"; host.append(selected);
      if (state.discoveredPath && state.discoveredPath !== state.configuredPath) {
        const discovered = text("p", `Discovered through: ${state.discoveredPath}`);
        discovered.style.overflowWrap = "anywhere"; host.append(discovered);
      }
    }
    if (state.attemptPath) {
      const attempt = text("p", `Failed attempt: ${state.attemptPath}`);
      attempt.style.overflowWrap = "anywhere"; host.append(attempt);
    }
    if (state.issues.length) {
      host.append(text("p", `Discovery checks: ${state.issues.map((issue) => `${issue.source}: ${issue.code}`).join("; ")}`));
    }
    for (const candidate of manualCandidates) {
      const row = document.createElement("div"); row.className = "panel-section";
      const location = text("p", candidate.discoveredPath);
      location.style.overflowWrap = "anywhere";
      row.append(location, action("Use detected", async () => {
        state = await api.selectVideoTools(candidate.configuredPath); draft = candidate.configuredPath;
        manualCandidates = [];
      }, "video-tools-use-" + manualCandidates.indexOf(candidate)));
      host.append(row);
    }
    if (manualCandidates.length) {
      host.append(text("p", "Detection lists regular paths only. A binary does not run until you choose Use detected or Verify and save."));
    }
    if (!manualCandidates.length) {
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
    }
    const setupDetails = document.createElement("details");
    const setupSummary = document.createElement("summary");
    setupSummary.textContent = "Setup, trust, and license details";
    setupDetails.append(setupSummary,
      text("p", "Demo Creator does not bundle, download, or install these binaries."),
      text("p", "Choose a trusted Windows build. Verification runs both files and records their versions and SHA-256 hashes. A hash is not a publisher signature."),
      text("p", "After you install Gyan.FFmpeg with WinGet, choose Use automatic detection or Check again. For a downloaded build, extract it and browse for bin\\ffmpeg.exe."),
      text("p", "Downloads run in your browser, not in Demo Creator. Download setup is guided; it does not show progress."),
      text("p", "The selected FFmpeg build determines its license and linked libraries. Some builds include GPL components. Review the supplier’s license and source notices. Demo Creator does not distribute GPL decoder binaries."),
      text("p", "Ready means only the local decoder prerequisite is met. Audio transcription, cloud analysis, and video story Send remain separately gated."));
    host.append(setupDetails);
    if (state.files.length) {
      const details = document.createElement("details");
      details.append(Object.assign(document.createElement("summary"), { textContent: "Saved versions and hashes" }));
      for (const file of state.files) {
        const line = text("p", `${file.name}: ${file.version}\nSHA-256: ${file.sha256}\n${file.byteLength.toLocaleString()} bytes`);
        line.style.overflowWrap = "anywhere"; details.append(line);
      }
      host.append(details);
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
      draft = state.configuredPath ?? draft;
      render();
    } catch (error) {
      state = { ...state, state: "failed", reason: error instanceof Error ? error.message : String(error) };
      render();
    }
  };
  render();
  return { host, refresh };
}
