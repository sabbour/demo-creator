const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "..");

async function launchScenario(scenario) {
  const run = await fs.mkdtemp(path.join(tmpdir(), `renderer-${scenario}-`));
  if (scenario.startsWith("voice-download")) {
    await require("esbuild").build({
      entryPoints: ["voice-service.ts", "voice-ipc.ts"].map(name => path.join(root, "src", "main", name)),
      bundle: true, platform: "node", format: "cjs", target: "node20.19",
      outdir: path.join(run, "voice-fixture"), outExtension: { ".js": ".cjs" }
    });
  }
  const env = { ...process.env, RENDERER_SHELL_RUN: run, RENDERER_SHELL_SCENARIO: scenario };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(require("electron"), [__filename], {
    cwd: root,
    env,
    stdio: "inherit"
  });
  const timer = setTimeout(() => child.kill(), 90_000);
  try {
    process.exitCode = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code) => resolve(code ?? 1));
    });
  } finally {
    clearTimeout(timer);
    await fs.rm(run, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

async function launch() {
  const selected = process.argv.find(value => value.startsWith("--scenario="))?.split("=")[1];
  for (const scenario of selected ? [selected] : process.argv.includes("--polish")
    ? ["empty", "long", "offline"]
    : ["launch", "draft", "shell", "references", "voice-download", "voice-download-project"]) {
    await launchScenario(scenario);
    if (process.exitCode) break;
  }
}

async function verify() {
  const { app, BrowserWindow, ipcMain } = require("electron");
  const run = process.env.RENDERER_SHELL_RUN;
  const scenario = process.env.RENDERER_SHELL_SCENARIO ?? "shell";
  const dist = process.env.RENDERER_SHELL_DIST || path.join(root, "dist");
  assert.ok(run.startsWith(tmpdir() + path.sep));
  app.setPath("userData", path.join(run, "profile"));
  const safeProcessTypes = new Set(["Browser", "GPU", "Utility", "Zygote", "Sandbox helper", "GPU helper",
    "Renderer", "Plugin", "Network Service", "Audio Service", "Video Capture", "Storage Service", "Service Worker", "Unknown"]);
  const safeProcessReasons = new Set(["clean-exit", "abnormal-exit", "killed", "crashed", "oom", "launch-failed", "integrity-failure"]);
  const processExitSummary = (type, details) => ({
    type: safeProcessTypes.has(type) ? type : "Unknown",
    reason: safeProcessReasons.has(details.reason) ? details.reason : "unknown",
    exitCode: Number.isSafeInteger(details.exitCode) ? details.exitCode : null
  });
  app.on("child-process-gone", (_event, details) => {
    console.error("child-process-gone", processExitSummary(details.type, details));
  });
  const project = {
    schemaVersion: 1, id: "layout-fixture", name: "Product launch",
    description: "An isolated renderer fixture.",
    references: [{ id: "ref", kind: "webPage", uri: "https://example.invalid", title: "Launch brief" }],
    editions: [{
      schemaVersion: 1, id: "main", name: "Launch story", referenceIds: ["ref"],
      description: "Show the authoring workspace, then explain the first step.",
      reviewState: "draft",
      story: { cues: [{ id: "opening", narration: "Introduce the workspace.", actions: [] }] }
    }]
  };
  const fixtureVersion = number => scenario === "references"
    ? createHash("sha256").update(`fixture-v${number}`).digest("hex")
    : `fixture-v${number}`;
  let state = {
    schemaVersion: 2, projectId: project.id, projectVersion: fixtureVersion(1), sessions: [],
    messages: [
      { id: "u", role: "user", text: "Make the opening clear and brief.", createdAt: new Date().toISOString(), outcome: "sent" },
      { id: "a", role: "assistant", text: "Start with the workspace, then show the first authoring step. Review the proposed story before you apply it.", createdAt: new Date().toISOString(), outcome: "historical" }
    ],
    canvases: [{ instanceId: "editor", type: "edition", projectId: project.id, editionId: "main" }],
    activeCanvasInstanceId: "editor", selectedEditionId: "main"
  };
  if (scenario === "empty" || scenario === "draft") {
    project.references = [];
    project.editions[0].referenceIds = [];
    project.editions[0].story.cues = [];
    state.messages = [];
  }
  if (scenario === "references") {
    project.references = [];
    project.editions[0].referenceIds = [];
    state.messages = [];
  }
  if (scenario === "long") {
    project.name = "Customer experience and technical demonstration planning ".repeat(2).trim();
    project.description = "Explain a complex authoring workflow while keeping every saved source unchanged. ".repeat(20);
    project.references[0].title = "A source brief with a long descriptive name that must wrap without hiding its reference controls ".repeat(2);
    project.references[0].uri = `https://example.invalid/${"long-path-segment/".repeat(25)}`;
    project.editions[0].name = "An edition with a long title for a detailed customer demonstration".repeat(2);
    project.editions[0].story.cues[0].narration = "Narration for a long technical story. ".repeat(30);
    project.editions[0].story.cues[0].actions = [{ id: "action", kind: "click",
      summary: "Show the intended action and its target. ".repeat(8), target: "Authoring workspace" }];
    project.editions[0].story.cues[0].componentRef = { packId: "retained", packVersion: "1", componentId: "hidden" };
  }
  const calls = [];
  const savedProjects = [];
  let autosaveFailure = false;
  let autosaveVersion = fixtureVersion(1);
  let storedProject = structuredClone(project);
  let pendingProject = null;
  let saveTimer;
  let history = [structuredClone(project)];
  let historyIndex = 0;
  let autosave = { status: "saved", savedAt: null, error: null, version: autosaveVersion, pending: false, canUndo: false, canRedo: false };
  const publishSave = () => { if (!window.isDestroyed()) window.webContents.send("project:autosave-changed", autosave); };
  const flushAutosave = () => {
    clearTimeout(saveTimer);
    if (pendingProject) {
      if (autosaveFailure) {
        autosave = { ...autosave, status: "error", error: "Fixture save failed.", pending: true };
      } else {
        storedProject = structuredClone(pendingProject);
        pendingProject = null;
        savedProjects.push(structuredClone(storedProject));
        history = history.slice(0, historyIndex + 1);
        history.push(structuredClone(storedProject)); historyIndex++;
        autosaveVersion = fixtureVersion(savedProjects.length + 1);
        autosave = { ...autosave, status: "saved", error: null, pending: false, savedAt: Date.now(),
          version: autosaveVersion, canUndo: historyIndex > 0, canRedo: false };
      }
      publishSave();
    }
    return { snapshot: { project: storedProject, version: autosaveVersion }, state: autosave, warnings: [] };
  };
  let autoEnrichResources = false;
  const handle = (channel, handler) => ipcMain.handle(channel, (_event, ...args) => {
    calls.push(channel);
    return handler(...args);
  });
  const voiceDownloadStarts = [];
  const voiceDownloadCancels = [];
  const voiceDownloadFinishes = [];
  const voiceDownloadWorkers = [];
  let voiceDownloadGeneration = 0;
  let voiceDownloadInstalled = false;
  let voiceDownloadStartError = "";
  let voiceDownloadAdapterError = "";
  let voiceDownloadCleanupFails = false;
  let voiceDownloadTargetCurrent = true;
  let voiceDownloadService;
  if (scenario.startsWith("voice-download")) {
    handle("app-settings:get-voice-preferences", () => ({
      deviceId: "", shortcut: { key: " ", ctrl: true, alt: false, shift: true, meta: false },
      pushToTalk: false, selectedModel: "nemotron-3.5-asr-streaming-0.6b"
    }));
  }
  handle("window:get-state", () => ({ maximized: false }));
  handle("welcome-chat:load", () => ({
    state: { schemaVersion: 1, messages: [], draft: "", projectName: "", projectDescription: "" },
    notice: "", contextId: "fixture-home"
  }));
  handle("welcome-chat:save", (_contextId, value) => value);
  handle("welcome-chat:leave", () => {});
  handle("app-settings:get-chat-model", () => ({
    preference: null, storageError: null, migrationWarning: null
  }));
  handle("app-settings:set-chat-model", () => ({
    preference: null, storageError: null, migrationWarning: null
  }));
  handle("app-settings:get-request-diagnostics", () => false);
  handle("sandbox:status", () => "idle");
  handle("browser-agent:state", () => ({ browserId: null, sharing: false, error: null }));
  handle("reference-browser:pending-cleanup", () => []);
  handle("reference-browser:can-show-overlay", () => true);
  handle("pack-creator:chat-tool-status", () => null);
  handle("app-settings:get-pack-browser-all-sites", () => ({
    enabled: false, storageError: null
  }));
  handle("app-settings:get-voice-preferences", () => ({
    deviceId: "", shortcut: { key: " ", ctrl: true, alt: false, shift: true, meta: false },
    pushToTalk: false, selectedModel: "nemotron-3.5-asr-streaming-0.6b"
  }));
  handle("voice:setup-status", () => ({
    schemaVersion: 1, available: true, modelInstalled: true,
    runtime: "Fixture", model: "Fixture", description: "Local dictation fixture",
    destination: run, licenseNotes: []
  }));
  handle("conversation:list", () => ({ records: [], errors: [] }));
  handle("pack-preview-settings:status", () => ({
    schemaVersion: 1, mode: "isolated", revision: 0,
    capability: { state: "supported", reason: "Fixture" }, effectiveMode: "sandboxed"
  }));
  handle("copilot:usage", () => ({
    state: "unavailable", message: "Usage unavailable.", buckets: [], generation: 0, accountEpoch: 0, source: "none"
  }));
  let recent = scenario === "launch" ? [
    { name: "Product launch", projectFilePath: path.join(run, "first", "demo.yaml") },
    { name: "Missing project", projectFilePath: path.join(run, "missing", "demo.yaml") },
    { name: "Customer briefing", projectFilePath: path.join(run, "third", "demo.yaml") }
  ] : [];
  handle("recent:list", () => ({ entries: recent, error: null }));
  handle("director:load", () => ({
    revision: 1,
    coverage: [
      { source: "projects", complete: true, availability: "current",
        observedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString() },
      { source: "packs", complete: true, availability: "current",
        observedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString() }
    ],
    owners: [],
    work: []
  }));
  const boardTickets = [
    {
      id: "project:checkout:build", owner: {
        id: "project-checkout", kind: "project", label: "Checkout demo", routeKey: "project:checkout"
      },
      title: "Build checkout experience", detail: "Checkout demo · Agent task",
      routeKey: "project:checkout:build", kind: "Bug", creationOrder: 0,
      createdAt: new Date().toISOString(), runState: "running", revision: 0,
      runtimeRequestId: "run-checkout", controllable: true, canStop: true
    },
    {
      id: "pack:icons:approve", owner: {
        id: "pack-icons", kind: "pack", label: "Checkout icons", routeKey: "pack:icons"
      },
      title: "Review new checkout icons", detail: "Checkout icons · Agent task",
      routeKey: "pack:icons:approve", kind: "Request", creationOrder: 1,
      createdAt: new Date().toISOString(), runState: "queued", revision: 0,
      controllable: true, canStop: true
    },
    {
      id: "project:checkout:thumbnail", owner: {
        id: "project-checkout", kind: "project", label: "Checkout demo", routeKey: "project:checkout"
      },
      title: "Generate thumbnail", detail: "Checkout demo · Agent task",
      routeKey: "project:checkout:thumbnail", kind: "Request", creationOrder: 2,
      createdAt: new Date().toISOString(), runState: "completed", revision: 0,
      controllable: true, canStop: true
    }
  ];
  let boardRevision = 1;
  handle("director:board:list", () => ({ revision: boardRevision, tickets: boardTickets }));
  handle("director:board:update-kind", (request) => {
    const ticket = boardTickets.find(item => item.id === request.ticketId);
    ticket.kind = request.kind;
    ticket.revision += 1;
    boardRevision += 1;
    return { revision: boardRevision, tickets: boardTickets };
  });
  handle("director:board:move-next", (request) => {
    const ticket = boardTickets.find(item => item.id === request.ticketId);
    ticket.priorityOverride = -1;
    ticket.revision += 1;
    boardRevision += 1;
    return { revision: boardRevision, tickets: boardTickets };
  });
  handle("director:decisions:list", () => ({ decisions: [] }));
  handle("director:decisions:resolve", () => {
    throw new Error("The decision was not found.");
  });
  handle("pack-creator:list-workspaces", () => []);
  handle("pack-icon-collection:list-drafts", () => []);
  handle("pack-creator:list-accepted-packs", () => [{
    schemaVersion: 1,
    status: "accepted",
    packId: "checkout-ui",
    version: "1.2.0",
    contentHash: "a".repeat(64),
    packageLocator: "checkout-ui",
    acceptance: {
      actor: "local-author",
      authorId: "fixture-author",
      acceptedAt: new Date().toISOString(),
      contentHash: "a".repeat(64)
    },
    inspectedValidationHashes: [{ validationId: "fixture", sha256: "a".repeat(64) }],
    name: "Checkout UI",
    kind: "components",
    usedByProjectCount: 0
  }]);
  handle("recent:remove", filePath => {
    recent = recent.filter(entry => entry.projectFilePath !== filePath);
    return { entries: recent, error: null };
  });
  handle("project:open-recent", filePath => {
    if (filePath.includes(`${path.sep}missing${path.sep}`)) throw new Error("Project file was moved or is missing. Locate it or remove it from the list.");
    return { snapshot: { project, version: "fixture-v1" }, projectFilePath: filePath, warnings: [] };
  });
  handle("copilot:check", async () => {
    if (scenario === "offline") {
      await new Promise(resolve => setTimeout(resolve, 600));
      return { ready: false, models: [], message: "Stored Copilot sign-in is unavailable. Check your account and retry." };
    }
    return {
    ready: true, message: "Renderer fixture; no model connection.",
    models: [
      { id: "gpt-6.1-sol", name: "GPT-6.1 Sol", vendorGroup: "OpenAI", supportsReasoningEffort: true,
        supportedReasoningEfforts: ["low", "high"], defaultReasoningEffort: "low", maxContextWindowTokens: 200000 },
      { id: "claude-opus-5.5", name: "Claude Opus 5.5", vendorGroup: "Anthropic", supportsReasoningEffort: true,
        supportedReasoningEfforts: ["medium", "high"], defaultReasoningEffort: "medium", maxContextWindowTokens: 1000000 },
      { id: "gemini-4-argon", name: "Gemini 4 Argon", vendorGroup: "Google", supportsReasoningEffort: false,
        supportedReasoningEfforts: [] }
    ]
    };
  });
  handle("project:open", () => ({
    snapshot: { project, version: fixtureVersion(1) },
    projectFilePath: path.join(run, "fixture", "demo.yaml"), warnings: []
  }));
  handle("project:save", (next, expectedVersion) => {
    if (scenario === "references") assert.equal(expectedVersion, autosaveVersion);
    else assert.ok(expectedVersion.startsWith("fixture-v"));
    savedProjects.push(structuredClone(next));
    if (scenario === "references") {
      storedProject = structuredClone(next);
      autosaveVersion = fixtureVersion(savedProjects.length + 1);
      autosave = { ...autosave, version: autosaveVersion };
    }
    return { version: fixtureVersion(savedProjects.length + 1), warnings: [] };
  });
  handle("chat-state:load", async () => {
    if (scenario === "references") await new Promise(resolve => setTimeout(resolve, 300));
    return { state, notice: "", needsRetry: false, status: "restored" };
  });
  handle("chat-state:session", () => {
    if (!state.sessions.length) state = {
      ...state,
      sessions: [{
      id: "fixture-session", editionIds: ["main"], archived: false
      }]
    };
    return state.sessions[0].id;
  });
  handle("chat-state:save", (next) => (state = { ...next, projectVersion: autosaveVersion }));
  handle("project:autosave-state", () => autosave);
  handle("project:autosave-queue", next => {
    pendingProject = structuredClone(next);
    autosave = { ...autosave, status: "saving", pending: true, error: null };
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushAutosave, 120);
    publishSave();
    return autosave;
  });
  handle("project:autosave-flush", flushAutosave);
  for (const [channel, direction] of [["project:edit-undo", -1], ["project:edit-redo", 1]]) {
    handle(channel, () => {
      flushAutosave();
      historyIndex = Math.max(0, Math.min(history.length - 1, historyIndex + direction));
      storedProject = structuredClone(history[historyIndex]);
      autosaveVersion = `fixture-v${Date.now()}`;
      autosave = { ...autosave, version: autosaveVersion, canUndo: historyIndex > 0, canRedo: historyIndex < history.length - 1 };
      publishSave();
      return { snapshot: { project: storedProject, version: autosaveVersion }, state: autosave, warnings: [] };
    });
  }
  const draftStory = { cues: [
    { id: "draft-one", narration: "Introduce the saved project.", actions: [
      { id: "draft-action", kind: "click", summary: "Open Kubernetes services in the Azure portal.", target: "Kubernetes services" }
    ] },
    { id: "draft-two", narration: "Show the authoring workflow.", actions: [] }
  ] };
  let generationCount = 0;
  handle("copilot:generate-description-draft", async (editionId, modelId, expectedVersion) => {
    assert.equal(editionId, "main"); assert.equal(modelId, "gpt-6.1-sol");
    assert.ok(expectedVersion.startsWith("fixture-v"));
    generationCount++;
    await new Promise(resolve => setTimeout(resolve, scenario === "draft" ? 800 : 50));
    if (scenario === "draft" && generationCount === 1) throw new Error("Copilot could not complete the request. Try again.");
    return {
      assistantMessageId: "draft-assistant",
      candidate: { candidateId: "draft-candidate", applyApprovalId: "draft-approval", requestId: "draft-request", message: "Proposed two cues.",
        projectId: project.id, editionId, projectVersion: expectedVersion, story: draftStory,
        diff: draftStory.cues.map((cue, index) => ({ id: `cue:${cue.id}:added`, kind: "added", subject: "cue", cueId: cue.id,
          label: `Cue ${index + 1}`, before: "", after: cue.narration })) },
      details: { requestId: "draft-request", projectId: project.id, editionId, editionName: project.editions[0].name,
        projectVersion: expectedVersion, modelId, prompt: project.description, instructions: "Description-only fixture", responseSchema: {} }
    };
  });
  handle("chat:candidate-discard", id => assert.equal(id, "draft-candidate"));
  const appliedProject = structuredClone(project);
  appliedProject.editions[0].story = draftStory;
  handle("chat:candidate-apply", (id, approval) => {
    assert.equal(id, "draft-candidate"); assert.equal(approval, "draft-approval");
    autosaveVersion = "fixture-v2";
    storedProject = structuredClone(appliedProject);
    return { snapshot: { project: appliedProject, version: "fixture-v2" }, warnings: [], undoId: "draft-undo" };
  });
  handle("chat:undo", id => {
    assert.equal(id, "draft-undo");
    autosaveVersion = "fixture-v3";
    storedProject = structuredClone(project);
    return { snapshot: { project, version: "fixture-v3" }, warnings: [] };
  });
  handle("external:open-url", url => assert.equal(url, "https://example.invalid/guide"));
  let sourceImage = "";
  let stagedImage = "";
  let stagedMarks = [];
  let reviewed = false;
  let markupStageFailure = false;
  let currentSourceHash = "a".repeat(64);
  let metadataPreviewDelay = false;
  let metadataPreviewFailure = false;
  let metadataPreviewWrongIdentity = false;
  let metadataPreviewWrongVersion = false;
  const imageId = "11111111-1111-4111-8111-111111111111";
  let binding = {
    schemaVersion: 1, revisionId: "22222222-2222-4222-8222-222222222222",
    sourceSha256: "a".repeat(64), sourceByteLength: 1024, sourceProjectVersion: "b".repeat(64),
    recordUri: `references/${imageId}.annotations.json`, recordSha256: "c".repeat(64), recordByteLength: 256,
    renderedUri: `references/${imageId}.annotated.png`, renderedSha256: "d".repeat(64), renderedByteLength: 2048
  };
  const importedReferences = [
    { id: imageId, kind: "screenshot", uri: `references/${imageId}.png`, title: "Workspace screenshot", sha256: "a".repeat(64), byteLength: 1024 },
    { id: "video-ref", kind: "walkthroughVideo", uri: "references/33333333-3333-4333-8333-333333333333.mp4", title: "Walkthrough video" },
    { id: "youtube-ref", kind: "webPage", uri: "https://www.youtube.com/watch?v=fixture", title: "Authoring walkthrough",
      preview: { schemaVersion: 1, sourceUrl: "https://www.youtube.com/watch?v=fixture", kind: "youtube", status: "ready",
        treatment: "metadata-and-thumbnail", title: "Authoring walkthrough", siteName: "YouTube",
        thumbnail: { uri: "references/44444444-4444-4444-8444-444444444444.png", mimeType: "image/png",
          sha256: "f".repeat(64), byteLength: 1024 } } },
    { id: "figma-ref", kind: "figma", uri: "https://www.figma.com/design/fixture", title: "Authoring workspace",
      preview: { schemaVersion: 1, sourceUrl: "https://www.figma.com/design/fixture", kind: "figma", status: "sign-in-needed",
        treatment: "sign-in-later", siteName: "Figma" } }
  ];
  handle("resource:acquire", (expectedVersion, transfer, source) => {
    assert.equal(expectedVersion, autosaveVersion, "Intake must flush before binding its version");
    if (source !== "files" && source !== "paste") assert.ok(transfer?.text || transfer?.paths?.length, "Paste/drop/URL must pass explicit input");
    const selected = source === "files" ? importedReferences.slice(0, 2) : source === "paste" ? importedReferences.slice(0, 1)
      : importedReferences.filter(item => transfer?.text === item.uri);
    return { batchId: "resources", references: selected.filter(item => !storedProject.references.some(saved => saved.id === item.id)),
      failures: [], notice: "Fixture metadata only. No network request was made." };
  });
  const enrichmentRetries = [];
  handle("resource:enrich", (_batchId, _modelId, _version, retry) => {
    enrichmentRetries.push(retry);
    return { details: null, fields: [], notice: "Automatic enrichment is off. No model request was made." };
  });
  handle("resource:preview", async (id, expectedVersion) => {
    assert.equal(expectedVersion, autosaveVersion);
    const reference = storedProject.references.find(item => item.id === id);
    const preview = { referenceId: id, projectVersion: expectedVersion };
    if (id === imageId) return { ...preview, mode: "image", dataUrl: reference?.annotations ? stagedImage : sourceImage, sourceSha256: "a".repeat(64) };
    if (id === "youtube-ref") {
      if (metadataPreviewDelay) await new Promise(resolve => setTimeout(resolve, 300));
      if (metadataPreviewFailure) return { ...preview, mode: "icon", link: reference.preview, notice: "The retained preview image changed." };
      if (metadataPreviewWrongIdentity) return { ...preview, referenceId: "other-reference", mode: "link-thumbnail",
        dataUrl: sourceImage, link: reference.preview };
      if (metadataPreviewWrongVersion) return { ...preview, projectVersion: "stale-version", mode: "link-thumbnail",
        dataUrl: sourceImage, link: reference.preview };
      return { ...preview, mode: "link-thumbnail", dataUrl: sourceImage, link: reference.preview };
    }
    return { ...preview, mode: "icon", notice: id === "video-ref" ? "No local poster is available." : undefined };
  });
  handle("resource:annotations-get", (id, expectedVersion) => {
    assert.equal(id, imageId); assert.equal(expectedVersion, autosaveVersion);
    return { referenceId: id, projectVersion: expectedVersion, sourceSha256: currentSourceHash, sourceByteLength: 1024,
      stale: currentSourceHash !== storedProject.references.find(item => item.id === id).sha256,
      width: 800, height: 450, sourceDataUrl: sourceImage, marks: stagedMarks,
      preview: { referenceId: id, projectVersion: expectedVersion, mode: "image", mimeType: "image/png",
        dataUrl: storedProject.references.find(item => item.id === id).annotations ? stagedImage : sourceImage,
        sourceSha256: currentSourceHash } };
  });
  handle("resource:annotations-stage", async (id, expectedVersion, sourceSha256, marks) => {
    assert.equal(id, imageId); assert.equal(expectedVersion, autosaveVersion); assert.equal(sourceSha256, currentSourceHash);
    if (markupStageFailure) throw new Error("Fixture image rendering failed. Try again.");
    stagedMarks = structuredClone(marks); reviewed = false;
    stagedImage = await window.webContents.executeJavaScript(`(async () => {
      const image = new Image(); image.src = ${JSON.stringify(sourceImage)}; await image.decode();
      const canvas = document.createElement("canvas"); canvas.width = 800; canvas.height = 450;
      const context = canvas.getContext("2d"); context.drawImage(image, 0, 0);
      for (const mark of ${JSON.stringify(marks)}) {
        context.strokeStyle = mark.color || "#000000"; context.fillStyle = mark.color || "#000000"; context.lineWidth = 3;
        if (mark.type === "rectangle") context.strokeRect(mark.x * 800, mark.y * 450, mark.width * 800, mark.height * 450);
        else if (mark.type === "solid-redact") context.fillRect(mark.x * 800, mark.y * 450, mark.width * 800, mark.height * 450);
        else if (mark.type === "text") { context.font = (mark.fontSize * 450) + "px Segoe UI"; context.fillText(mark.text, mark.x * 800, mark.y * 450); }
      }
      return canvas.toDataURL("image/png");
    })()`);
    const bytes = Buffer.from(stagedImage.split(",")[1], "base64");
    binding = { ...binding, sourceSha256: currentSourceHash, sourceProjectVersion: expectedVersion,
      renderedSha256: createHash("sha256").update(bytes).digest("hex"), renderedByteLength: bytes.length };
    return { referenceId: id, projectVersion: expectedVersion, binding,
      preview: { referenceId: id, projectVersion: expectedVersion, mode: "image", mimeType: "image/png",
        sourceSha256: currentSourceHash, dataUrl: stagedImage } };
  });
  handle("resource:annotations-review", (id, expectedVersion, revision, digest) => {
    assert.equal(id, imageId); assert.equal(expectedVersion, autosaveVersion);
    assert.equal(revision, binding.revisionId); assert.equal(digest, binding.renderedSha256);
    reviewed = true;
    return { ...binding, sourceSha256: currentSourceHash, reviewedRenderedSha256: digest };
  });
  handle("chat:cancel-current", () => {});
  const markdown = "# A clear start\n\n**Review** the plan.\n- First cue\n- Second cue\n\nUse `kubectl`.\n```sh\nkubectl get pods\n```\n[Read the guide](https://example.invalid/guide)\n<img src=x onerror=alert(1)>\n[Unsafe](javascript:alert)";
  handle("chat:send-message", async message => {
    const requestId = `stream-${calls.filter(channel => channel === "chat:send-message").length}`;
    const context = { requestId, projectId: project.id, projectVersion: state.projectVersion, editionIds: ["main"] };
    window.webContents.send("chat:stream", { ...context, sequence: 1, type: "start" });
    await new Promise(resolve => setTimeout(resolve, 100));
    window.webContents.send("chat:stream", { ...context, sequence: 2, type: "delta", delta: "# A clear start\n\n**Review** the plan." });
    await new Promise(resolve => setTimeout(resolve, 800));
    window.webContents.send("chat:stream", { ...context, sequence: 3, type: "delta", delta: markdown.slice("# A clear start\n\n**Review** the plan.".length) });
    window.webContents.send("chat:stream", { ...context, sequence: 4, type: "complete", message: markdown });
    return {
      candidate: { candidateId: "draft-candidate", applyApprovalId: "draft-approval", requestId,
        projectId: project.id, editionId: "main", projectVersion: state.projectVersion, story: draftStory, message: markdown,
        diff: draftStory.cues.map((cue, index) => ({ id: `cue:${cue.id}:added`, kind: "added", subject: "cue", cueId: cue.id,
          label: `Cue ${index + 1}`, before: "", after: cue.narration })) },
      details: { requestId, projectId: project.id, editionId: "main", editionName: project.editions[0].name,
        projectVersion: state.projectVersion, modelId: "gpt-6.1-sol", prompt: JSON.stringify({ message, story: project.editions[0].story }),
        instructions: "Chat fixture", responseSchema: {} }
    };
  });
  handle("project-settings:load", (projectFilePath) => ({
    projectFilePath, autoEnrichResources, status: scenario === "offline" ? "error" : "saved",
    ...(scenario === "offline" ? { error: "Project settings could not be read. Automatic enrichment is suspended.", suspendAutomaticEnrichment: true } : {})
  }));
  handle("project-settings:set-auto-enrichment", (projectFilePath, value) => {
    autoEnrichResources = value;
    return { projectFilePath, autoEnrichResources, status: "saved" };
  });
  const errors = [];
  await app.whenReady();
  const window = new BrowserWindow({
    width: 1280, height: 900, useContentSize: true, show: true, frame: false,
    webPreferences: {
      preload: path.join(dist, "preload", "index.cjs"),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  window.maximize();
  assert.equal(window.isMaximized(), true, "Renderer shell smoke must launch maximized");
  if (scenario.startsWith("voice-download")) {
    const { LocalVoiceService } = require(path.join(run, "voice-fixture", "voice-service.cjs"));
    const { registerLocalVoiceIpc } = require(path.join(run, "voice-fixture", "voice-ipc.cjs"));
    const service = new LocalVoiceService({
      adapter: {
        ready: true,
        startStream(onUpdate, allowDownload, jobId, generation) {
          if (voiceDownloadAdapterError) {
            const code = voiceDownloadAdapterError;
            voiceDownloadAdapterError = "";
            queueMicrotask(() => onUpdate({ phase: "error", code }));
            return {
              result: Promise.resolve({ kind: "error", code, cleanupConfirmed: true }),
              append: async () => { throw new Error("The voice worker did not start."); },
              finish: async () => {},
              cancelAndWait: async () => true
            };
          }
          let resolveResult;
          const result = new Promise(resolve => { resolveResult = resolve; });
          voiceDownloadGeneration = generation;
          voiceDownloadWorkers.push({ onUpdate, allowDownload, jobId, generation });
          return {
            result,
            append: async () => { throw new Error("A model download must not send audio."); },
            finish: async () => {
              voiceDownloadInstalled = true;
              resolveResult({ kind: "no-speech", cleanupConfirmed: true });
            },
            cancelAndWait: async () => {
              if (voiceDownloadCleanupFails) {
                voiceDownloadCleanupFails = false;
                return false;
              }
              resolveResult({ kind: "cancelled", cleanupConfirmed: true });
              return true;
            }
          };
        }
      },
      createJobId: () => "11111111-1111-4111-8111-111111111111",
      isTargetCurrent: () => voiceDownloadTargetCurrent,
      canStart: () => {
        if (!voiceDownloadStartError) return true;
        voiceDownloadStartError = "";
        return false;
      },
      onUpdate: (_owner, event) => window.webContents.send("voice:changed", event)
    });
    voiceDownloadService = service;
    registerLocalVoiceIpc({
      ipcMain: {
        handle: (channel, handler) => ipcMain.handle(channel, (event, ...args) => {
          calls.push(channel);
          if (channel === "voice:start") voiceDownloadStarts.push(args[0]);
          if (channel === "voice:cancel") voiceDownloadCancels.push(args[0]);
          if (channel === "voice:finish-input") voiceDownloadFinishes.push(args[0]);
          return handler(event, ...args);
        })
      },
      requireTrustedWindow: event => {
        assert.equal(event.sender, window.webContents);
        return window;
      },
      ownerForWindow: () => "voice-fixture",
      service,
      getSetupStatus: async () => ({
        schemaVersion: 1, available: true, modelInstalled: voiceDownloadInstalled,
        runtime: "Foundry Local", model: "Nemotron", description: "Local dictation",
        destination: run, licenseNotes: []
      }),
      openMicrophonePreferences: async () => {}
    });
  }
  window.webContents.on("console-message", (event) => {
    if (event.level === "error") errors.push(event.message);
  });
  window.webContents.on("render-process-gone", (_event, details) => {
    console.error("render-process-gone", processExitSummary("Renderer", details));
  });
  const evaluate = (source) => window.webContents.executeJavaScript(`(() => { ${source} })()`);
  const wait = async (source) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await evaluate(`return Boolean(${source});`)) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Timed out: ${source}`);
  };
  const click = async (selector) => {
    await wait(`document.querySelector(${JSON.stringify(selector)}) !== null`);
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: "nearest", inline: "nearest" });`);
    await new Promise((resolve) => setTimeout(resolve, 40));
    await evaluate(`
      const element = document.querySelector(${JSON.stringify(selector)});
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height) throw new Error("Hidden control: " + ${JSON.stringify(selector)});
      const x = Math.round(rect.x + rect.width / 2), y = Math.round(rect.y + rect.height / 2);
      const hit = document.elementFromPoint(x, y);
      if (!element.contains(hit)) throw new Error("Obscured control: " + ${JSON.stringify(selector)} +
        "; inert ancestor: " + (element.closest("[inert]")?.id || "none"));
      element.focus();
      element.click();
    `);
    await new Promise((resolve) => setTimeout(resolve, 80));
  };
  const capture = async (name) => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    let image;
    let captureError;
    for (let attempt = 0; attempt < 3 && !image; attempt++) {
      try {
        image = await window.webContents.capturePage();
      } catch (error) {
        captureError = error;
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    }
    if (!image) {
      const error = captureError;
      let state = { visible: null, minimized: null, focused: null, contentBounds: null };
      try {
        state = {
          visible: window.isVisible(),
          minimized: window.isMinimized(),
          focused: window.isFocused(),
          contentBounds: window.getContentBounds()
        };
      } catch {}
      console.error("capturePage rejected", { capture: name, ...state });
      throw error;
    }
    await fs.writeFile(path.join(run, `${name}.png`), image.toPNG());
  };
  const sideBySide = async (name, actualPath, mockPath) => {
    const { Resvg } = require("@resvg/resvg-js");
    const [actual, mock] = await Promise.all([fs.readFile(actualPath), fs.readFile(mockPath)]);
    const actualWidth = actual.readUInt32BE(16);
    const actualHeight = actual.readUInt32BE(20);
    const mockWidth = mock.readUInt32BE(16);
    const mockHeight = mock.readUInt32BE(20);
    const panelWidth = Math.max(actualWidth, mockWidth);
    const panelHeight = Math.max(actualHeight, mockHeight);
    const width = panelWidth * 2;
    const height = panelHeight + 50;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"
      viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="#f3f3f3"/>
      <text x="24" y="34" font-family="Segoe UI" font-size="20">Demo Creator app — ${actualWidth}×${actualHeight} at 100%</text>
      <text x="${panelWidth + 24}" y="34" font-family="Segoe UI" font-size="20">Approved Chief Director mock — ${mockWidth}×${mockHeight} at 100%</text>
      <image x="0" y="50" width="${actualWidth}" height="${actualHeight}" href="data:image/png;base64,${actual.toString("base64")}"/>
      <image x="${panelWidth}" y="50" width="${mockWidth}" height="${mockHeight}" href="data:image/png;base64,${mock.toString("base64")}"/>
    </svg>`;
    await fs.writeFile(path.join(run, name), new Resvg(svg).render().asPng());
  };
  const captureWindow = async (target, rect) => {
    const session = target.webContents.debugger;
    const attachedHere = !session.isAttached();
    if (attachedHere) session.attach("1.3");
    try {
      const result = await session.sendCommand("Page.captureScreenshot", {
        format: "png",
        fromSurface: true,
        captureBeyondViewport: false,
        ...(rect ? { clip: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, scale: 1 } } : {}),
      });
      const bytes = Buffer.from(result.data, "base64");
      return { toPNG: () => bytes };
    } finally {
      if (attachedHere && session.isAttached()) session.detach();
    }
  };
  const captureComposer = async (name) => {
    await new Promise((resolve) => setTimeout(resolve, 120));
    const bounds = await evaluate(`
      const rects = [...document.querySelectorAll("#chat-composer, .composer-menu, #chat-context-menu:not([hidden])")]
        .map(element => element.getBoundingClientRect()).filter(rect => rect.width && rect.height);
      const x = Math.max(0, Math.floor(Math.min(...rects.map(rect => rect.left)) - 12));
      const y = Math.max(0, Math.floor(Math.min(...rects.map(rect => rect.top)) - 12));
      return { x, y, width: Math.min(innerWidth - x, Math.ceil(Math.max(...rects.map(rect => rect.right)) - x + 12)),
        height: Math.min(innerHeight - y, Math.ceil(Math.max(...rects.map(rect => rect.bottom)) - y + 12)) };
    `);
    await fs.writeFile(path.join(run, `${name}.png`), (await window.webContents.capturePage(bounds)).toPNG());
  };
  const escape = async () => {
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
    await new Promise((resolve) => setTimeout(resolve, 80));
  };
  const rail = async (id, narrow = false) => {
    if (id === "projects") {
      const result = await evaluate(`
        const workspace = document.querySelector("#workspace");
        const sidebar = document.querySelector("#sidebar");
        const rect = sidebar.getBoundingClientRect();
        return {
          compact: workspace.classList.contains("compact-rail"),
          size: ${narrow} ? rect.height : rect.width,
          visibleButtons: [...sidebar.querySelectorAll("button")].filter(button => button.getClientRects().length).length
        };
      `);
      assert.equal(result.compact, true);
      assert.equal(result.size, 52, "Projects must retain a 52px compact rail");
      assert.ok(result.visibleButtons > 0, "Projects compact rail must retain navigation controls");
      return;
    }
    const result = await evaluate(`
      const element = document.querySelector("#" + ${JSON.stringify(id)} + "-rail");
      const rect = element.getBoundingClientRect();
      const buttons = [...element.querySelectorAll("button")].filter(button => button.getClientRects().length);
      return { hidden: element.hidden, size: ${narrow} ? rect.height : rect.width,
        buttons: buttons.length, label: buttons[0]?.getAttribute("aria-label") };
    `);
    assert.equal(result.hidden, false);
    assert.equal(result.size, 48, `${id} must retain a 48px rail`);
    assert.equal(result.buttons, 1, `${id} must have exactly one reopen control`);
    assert.match(result.label, /^Show .+ panel$/);
  };
  const checkNoOverflow = async () => {
    const sizes = await evaluate(`const content = document.querySelector("#content");
      return { viewport: innerWidth, document: document.documentElement.scrollWidth,
        content: content.clientWidth, scroll: content.scrollWidth,
        overflow: [...content.querySelectorAll("*")].filter(element => {
          const r = element.getBoundingClientRect(); return r.width && r.right > content.getBoundingClientRect().right + 1;
        }).slice(0, 8).map(element => ({ tag: element.tagName, id: element.id, class: element.className,
          width: element.getBoundingClientRect().width, left: element.getBoundingClientRect().left,
          parent: element.parentElement.outerHTML.slice(0, 180),
          offset: element.offsetParent?.className })) };`);
    assert.ok(sizes.document <= sizes.viewport, JSON.stringify(sizes));
    assert.ok(sizes.scroll <= sizes.content, JSON.stringify(sizes));
  };
  const clickText = async (text) => {
    await evaluate(`
      const element = [...document.querySelectorAll('button, [role="menuitem"]')].find(button => button.textContent.trim() === ${JSON.stringify(text)} &&
        button.getClientRects().length && getComputedStyle(button).visibility === "visible" && !button.closest("[inert]"));
      if (!element) throw new Error("Missing button: " + ${JSON.stringify(text)});
      element.scrollIntoView({ block: "nearest" }); element.focus(); element.click();
    `);
    await new Promise(resolve => setTimeout(resolve, 80));
  };
  const polish = async () => {
    await capture("welcome-desktop");
    await clickText("Create a project");
    await wait('document.querySelector("#new-project-dialog").open');
    assert.equal(await evaluate('return document.activeElement.id;'), "new-project-name");
    assert.ok((await evaluate('return document.querySelector("#new-project-dialog").textContent;')).includes("sends nothing"));
    await capture("create-project-desktop");
    assert.ok(await evaluate('const field = document.querySelector("#new-project-description"); return field.getBoundingClientRect().width > 350;'),
      "Create-project description must use the available form width");
    window.setContentSize(640, 760);
    await capture("create-project-narrow");
    await escape();
    await wait('!document.querySelector("#new-project-dialog").open');
    await capture("welcome-narrow");
    window.setContentSize(1442, 921);
    await click("#open-project-button");
    await wait('document.querySelector(".edition-document")');
    assert.equal(await evaluate('return document.querySelector("#chat-microphone").disabled;'), false);
    assert.equal(await evaluate('return [...document.querySelectorAll(".component-ref-status")].some(element => element.getClientRects().length);'), false);
    await checkNoOverflow();
    assert.deepEqual(await evaluate(`
      const style = getComputedStyle(document.querySelector(".chat-context-chip-label"));
      const label = document.querySelector(".chat-context-chip-label");
      return { truncated: label.classList.contains("is-truncated"),
        overflowing: label.scrollWidth > label.clientWidth, mask: style.maskImage !== "none",
        opacity: style.opacity, overflow: style.textOverflow };
    `), await evaluate(`const label = document.querySelector(".chat-context-chip-label");
      const overflowing = label.scrollWidth > label.clientWidth;
      return { truncated: overflowing, overflowing, mask: overflowing, opacity: "1", overflow: "clip" };`));
    if (scenario !== "empty") assert.deepEqual(await evaluate(`
      const size = selector => parseFloat(getComputedStyle(document.querySelector(selector)).fontSize);
      return { title: size("#edition-title"), section: size(".edition-document .panel-section h2.fui-Text"),
        cue: size(".cue-title.fui-Text"), body: size('textarea[id^="cue-narration-"]') };
    `), { title: 28, section: 20, cue: 16, body: 14 });
    await capture("edition-desktop");
    if (scenario === "empty") {
      assert.ok(await evaluate('return document.querySelector("#chat-history").textContent.includes("Launch story");'));
      await capture("chat-empty-draft-action");
      await click("#chat-history button.description-draft-action");
      await wait('document.querySelector(".chat-proposal-summary")');
      assert.equal(await evaluate('return Boolean(document.querySelector("#consent-dialog"));'), false);
      await clickText("Review changes");
      await clickText("Discard");
      await click("#canvas-tab-editor");
    }
    assert.equal(await evaluate('return document.querySelector(".edition-references").firstElementChild.tagName;'), "SUMMARY");
    await click(".edition-references > summary");
    assert.equal(await evaluate('return document.querySelector(".edition-references").open;'), true);
    await click(".edition-references > summary");
    assert.equal(await evaluate('return document.querySelector(".edition-references").open;'), false);
    if (scenario === "long") {
      assert.equal(await evaluate(`return [...document.querySelectorAll(".action-fields")].some(row => {
        const fields = [...row.querySelectorAll("input, textarea, [role=combobox]")];
        if (fields.length !== 3) throw new Error("Every action needs type, target, and summary controls");
        return fields.some((field, index) => fields.slice(index + 1).some(other => {
          const a = field.getBoundingClientRect(), b = other.getBoundingClientRect();
          return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        }));
      });`), false, "Action controls must not overlap each other");
      await click('textarea[id^="cue-narration-"]');
      await evaluate('const field = document.activeElement; field.setSelectionRange(field.value.length, field.value.length);');
      window.webContents.insertText(" Keyboard edit.");
      await wait('document.querySelector("#save-state").textContent.startsWith("Saved")');
      window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Tab" });
      window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Tab" });
      assert.equal(await evaluate('return document.activeElement.matches(\'textarea[id^="cue-narration-"]\');'), false);
      assert.equal(await evaluate('return Boolean(document.querySelector("#save-project-button"));'), false);
      assert.equal(savedProjects.length, 1);
      assert.ok(savedProjects[0].editions[0].story.cues[0].narration.endsWith(" Keyboard edit."));
      assert.deepEqual(savedProjects[0].editions[0].story.cues[0].actions, project.editions[0].story.cues[0].actions);
      assert.deepEqual(savedProjects[0].editions[0].story.cues[0].componentRef, project.editions[0].story.cues[0].componentRef);
      assert.equal(await evaluate('return /\\bPacks?\\b/i.test(document.querySelector(".edition-document").textContent);'), false);
      await capture("document-inline-edit-saved");
    }
    await click("#canvas-tab-changes");
    await wait('document.querySelector("#changes-view")');
    assert.equal(await evaluate('return document.querySelector("#canvas-tab-editor").tabIndex;'), -1);
    await capture("changes-empty");
    await click("#canvas-tab-editor");
    await click("#close-canvas");
    await wait('document.querySelector("#content .empty-state")');
    await capture("no-editor");
    await click("#nav-edition-main");
    if (scenario === "empty") {
      assert.equal(await evaluate('return document.querySelectorAll(".cue-card").length;'), 0);
      await clickText("Add cue");
      await wait('document.activeElement.id.startsWith("cue-narration-")');
      window.webContents.insertText("Introduce the product.");
      await click(".action-insertion-line .document-insert");
      await wait('document.activeElement.id.startsWith("action-summary-")');
      window.webContents.insertText("Open the authoring workspace.");
      await capture("first-cue-keyboard-focus");
      assert.equal(calls.some(channel => channel.includes("send-message") || channel === "copilot:generate"), false);
    }
    await click("#nav-project");
    assert.ok(await evaluate('return document.querySelector("#content textarea").getBoundingClientRect().width > 500;'),
      "Project description must use the available page width");
    await capture("project-details-desktop");
    if (scenario === "empty") {
      await evaluate('document.querySelector(".project-next-steps").scrollIntoView({ block: "start" });');
      await capture("project-next-steps-zero-references");
      await click("#chat-message");
      window.webContents.insertText("Keep my unsent note.");
      await evaluate(`const button = [...document.querySelectorAll("#content .story-prompt-examples button")]
        .find(item => item.textContent === "Draft a short demo story"); button.click();`);
      await wait('document.querySelector("#chat-message").value.includes("Draft a short demo story")');
      assert.ok(await evaluate('return document.querySelector("#chat-message").value.startsWith("Keep my unsent note.");'));
      assert.ok(await evaluate(`return document.querySelector("#chat-message").value.includes(${JSON.stringify(project.description)});`));
      assert.equal(calls.some(channel => channel.includes("send-message") || channel === "copilot:generate"), false);
      assert.equal(await evaluate('return document.activeElement.id;'), "chat-message");
    }
    await checkNoOverflow();
    await click("#nav-references");
    await wait('document.querySelector("#resource-policy") && !document.querySelector("#resource-policy").textContent.includes("Loading")');
    await capture("references-desktop");
    await checkNoOverflow();
    await click("#resource-intake-input");
    await capture("unified-intake-desktop");
    window.setContentSize(640, 900);
    await capture("references-narrow");
    if (scenario === "long") {
      await evaluate('document.querySelector(".reference-row").scrollIntoView({ block: "center" });');
      await capture("long-reference-narrow");
      assert.equal(await evaluate('const uri = document.querySelector(".reference-uri.fui-Text"); return uri.title === uri.textContent && uri.clientHeight <= 40;'), true);
    }
    await checkNoOverflow();
    window.setContentSize(1440, 1000);
    await click("#settings-button");
    await click("#settings-category-copilot");
    await wait('document.querySelector("#settings-title").textContent === "Copilot"');
    await evaluate('document.querySelector(".settings-project-row").focus();');
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Space" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Space" });
    await wait('document.querySelector("#settings-title").textContent !== "Copilot"');
    await evaluate('document.querySelector("#settings-category-copilot").focus();');
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
    await wait('document.querySelector("#settings-title").textContent === "Copilot"');
    await capture("settings-connection");
    await click(".settings-project-row");
    await wait('document.querySelector("#settings-title").textContent !== "Copilot"');
    await capture("settings-project");
    assert.deepEqual(await evaluate(`
      const style = selector => getComputedStyle(document.querySelector(selector));
      const copilot = document.querySelector("#settings-category-copilot .nav-label");
      const project = document.querySelector(".settings-project-name.fui-Text");
      const icon = document.querySelector("#settings-category-icon svg");
      const folder = document.querySelector(".settings-project-icon");
      return { title: style(".settings-nav-title").fontSize, section: style("#settings-projects-heading").fontSize,
        copilot: getComputedStyle(copilot).fontSize, project: getComputedStyle(project).fontSize,
        sameWeight: getComputedStyle(copilot).fontWeight === getComputedStyle(project).fontWeight,
        icon: icon.getBoundingClientRect().width, folder: folder.getBoundingClientRect().width,
        aligned: Math.abs(copilot.getBoundingClientRect().left - project.getBoundingClientRect().left) <= 1 };
    `), { title: "20px", section: "12px", copilot: "14px", project: "14px", sameWeight: true,
      icon: 16, folder: 16, aligned: true });
    await click("#settings-search");
    window.webContents.insertText("nothing-matches-this-query");
    await wait('!document.querySelector("#settings-search-no-results").hidden');
    await capture("settings-no-results");
    await click("#close-settings");
    assert.deepEqual(errors, []);
    await fs.writeFile(path.join(run, "results.json"), JSON.stringify({
      passed: true, scenario, fixture: "Real renderer and preload; stubbed IPC. No real model sends or native app state.",
      checks: ["welcome and create-project keyboard focus", "empty and long-content editions", "empty Changes",
        "hidden optional state", "context-only reference library", "narrow overflow", "settings error/no-results",
        "dictation control", "no implicit generation or chat Send", "full-width forms",
        "non-overlapping document action controls", "inline narration keyboard edit and versioned save",
        "long reference path remains accessible"], calls, savedProjects: savedProjects.length
    }, null, 2));
    console.log(`PASS ${scenario} quality checks. Screenshots: ${run}`);
    app.exit(0);
  };
  try {
    await window.loadFile(path.join(dist, "renderer", "index.html"));
    assert.equal(window.isMaximized(), true, "Renderer shell smoke window must remain maximized at load");
    await wait('Boolean(document.querySelector("#toggle-sidebar.fui-Button"))');
    if (scenario.startsWith("voice-download")) {
      await evaluate(`
        window.voiceCaptureRequests = 0;
        Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
          async enumerateDevices() { return []; },
          async getUserMedia() {
            window.voiceCaptureRequests++;
            throw new DOMException("Microphone access is not part of this test.", "NotAllowedError");
          }
        } });
      `);
      const trustedClick = async (selector) => {
        const point = await evaluate(`
          const element = document.querySelector(${JSON.stringify(selector)});
          if (!element) throw new Error("Missing control: " + ${JSON.stringify(selector)});
          element.scrollIntoView({ block: "nearest", inline: "nearest" });
          const rect = element.getBoundingClientRect();
          if (!rect.width || !rect.height) throw new Error("Hidden control: " + ${JSON.stringify(selector)});
          element.focus();
          return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
        `);
        window.webContents.sendInputEvent({ type: "mouseMove", ...point });
        window.webContents.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, ...point });
        window.webContents.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, ...point });
        await new Promise(resolve => setTimeout(resolve, 100));
      };
      const expectDownloadStarts = async (count, message) => {
        for (let attempt = 0; attempt < 100 && voiceDownloadStarts.length < count; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        assert.equal(voiceDownloadStarts.length, count, message);
      };
      const update = (phase, extra = {}, generation = voiceDownloadGeneration) => {
        const worker = voiceDownloadWorkers.find(item => item.generation === generation);
        assert.ok(worker, `Missing voice worker for generation ${generation}.`);
        worker.onUpdate({ phase, ...extra });
      };
      if (scenario === "voice-download-project") {
        await click("#open-project-button");
        await wait('document.querySelector(".edition-document")');
      }
      await wait('document.querySelector("#chat-microphone") && !document.querySelector("#chat-microphone").disabled');
      await evaluate(`
        const input = document.querySelector("#chat-message");
        input.value = "Keep my unsent draft";
        input.setSelectionRange(input.value.length, input.value.length);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      `);
      await trustedClick("#chat-microphone");
      await wait('document.querySelector("#settings-title").textContent === "Voice input"');
      await wait('document.querySelector(".voice-model-status").textContent.includes("Not installed")');
      assert.equal(voiceDownloadStarts.length, 0);
      await evaluate('document.querySelector(".voice-model-row button").click();');
      assert.equal(voiceDownloadStarts.length, 0);
      await evaluate(`
        const button = document.querySelector(".voice-model-row button");
        button.addEventListener("click", event => { window.voiceDownloadClickTrusted = event.isTrusted; }, { once: true });
      `);
      const button = await evaluate(`
        const button = document.querySelector(".voice-model-row button");
        return { id: button.id, disabled: button.disabled, text: button.textContent.trim() };
      `);
      await trustedClick(".voice-model-row button");
      assert.equal(await evaluate("return window.voiceDownloadClickTrusted;"), true);
      const captureRequests = await evaluate("return window.voiceCaptureRequests;");
      await expectDownloadStarts(1,
        `Download did not reach voice:start: ${JSON.stringify({ button, captureRequests })}`);
      assert.equal(voiceDownloadStarts[0].allowDownload, true);
      assert.equal(voiceDownloadStarts[0].downloadOnly, true);
      assert.equal(voiceDownloadWorkers[0].allowDownload, true);
      assert.equal(voiceDownloadStarts[0].projectId, undefined);
      assert.equal(voiceDownloadStarts[0].editionIds, undefined);
      if (scenario === "voice-download-project") {
        voiceDownloadTargetCurrent = false;
        assert.equal(await voiceDownloadService.cancelOwner("voice-fixture", { preserveDownload: true }), true);
        assert.equal(voiceDownloadService.busy, true);
      }
      assert.equal(captureRequests, 0);
      update("downloading", { progress: 35 });
      await wait('document.querySelector(".voice-model-status").textContent === "Downloading 35%"');
      assert.equal(await evaluate('return document.querySelector("#settings-local-voice-download").disabled;'), true);
      assert.equal(await evaluate('return document.querySelector("#settings-local-voice-download-cancel").hidden;'), false);
      await click("#close-settings");
      await wait('document.querySelector("#chat-voice-status").textContent === "Downloading the speech model: 35%."');
      assert.equal(await evaluate('return document.querySelector("#chat-voice-status").getClientRects().length > 0;'), true);
      assert.equal(await evaluate('return document.querySelector("#chat-voice-inline-download");'), null);
      await wait('document.querySelector("#chat-voice-announcement").textContent === "Downloading the speech model: 35%."');
      assert.equal(await evaluate('return document.querySelector("#chat-voice-announcement").getAttribute("aria-live");'), "polite");
      assert.equal(await evaluate('return document.querySelector("#chat-voice-cancel").getAttribute("aria-label");'), "Cancel download");
      assert.equal(await evaluate('return document.querySelector("#chat-voice-cancel").closest(".chat-voice-status-row") === document.querySelector("#chat-voice-status").parentElement;'), true);
      await evaluate('document.querySelector("#chat-voice-cancel").click();');
      assert.equal(voiceDownloadCancels.length, 0);
      await trustedClick("#chat-voice-cancel");
      await wait('document.querySelector("#chat-voice-cancel").hidden');
      assert.equal(voiceDownloadCancels.length, 1);
      update("downloading", { progress: 90 }, 1);
      assert.equal(await evaluate('return document.querySelector("#chat-message").value;'), "Keep my unsent draft");
      assert.equal(await evaluate('return document.querySelector("#chat-voice-status").textContent;'), "Voice input was cancelled.");

      await click("#settings-button");
      await click("#settings-category-voice");
      await wait('document.querySelector(".voice-model-status").textContent.includes("Not installed")');
      await wait('!document.querySelector("#settings-local-voice-download").disabled');
      await trustedClick("#settings-local-voice-download");
      await expectDownloadStarts(2);
      assert.equal(await voiceDownloadService.cancelOwner("voice-fixture"), true);
      await wait('document.querySelector("#settings-local-voice-install-status").textContent.includes("Model download cancelled")');
      assert.equal(voiceDownloadCancels.length, 2);
      assert.equal(voiceDownloadService.busy, false);

      await trustedClick("#settings-local-voice-download");
      await expectDownloadStarts(3);
      voiceDownloadCleanupFails = true;
      assert.equal(await voiceDownloadService.cancelOwner("voice-fixture"), false);
      await wait('document.querySelector("#settings-local-voice-install-status").textContent.includes("Close Settings and select Retry cleanup in Chat")');
      assert.equal(voiceDownloadService.busy, true);
      assert.equal(voiceDownloadCancels.length, 2);
      assert.equal(await evaluate('return document.querySelector("#settings-local-voice-download").disabled;'), true);
      await click("#close-settings");
      await wait('document.querySelector("#chat-voice-cancel").getAttribute("aria-label") === "Retry cleanup"');
      await trustedClick("#chat-voice-cancel");
      await wait('!document.querySelector("#chat-microphone").disabled');
      assert.equal(voiceDownloadCancels.length, 3);
      await click("#settings-button");
      await click("#settings-category-voice");

      await trustedClick("#settings-local-voice-download");
      await expectDownloadStarts(4);
      update("error", { code: "network", message: "Connection failed." });
      await wait('document.querySelector("#settings-local-voice-install-status").textContent.includes("Check your connection")');
      assert.equal(await evaluate('return document.querySelector("#settings-local-voice-install-status").dataset.error;'), "true");
      assert.equal(await evaluate('return document.querySelector("#settings-local-voice-download").disabled;'), false);
      assert.equal(voiceDownloadCancels.length, 4);

      voiceDownloadStartError = "busy";
      await trustedClick("#settings-local-voice-download");
      await wait('document.querySelector("#settings-local-voice-install-status").textContent.includes("Another voice operation is running")');
      await expectDownloadStarts(5);
      assert.equal(voiceDownloadCancels.length, 4);

      voiceDownloadAdapterError = "busy";
      await trustedClick("#settings-local-voice-download");
      await expectDownloadStarts(6);
      await wait('document.querySelector("#settings-local-voice-install-status").textContent.includes("Another voice operation is running")');
      assert.equal(voiceDownloadCancels.length, 5);
      assert.equal(await evaluate('return document.querySelector("#settings-local-voice-download").disabled;'), false);

      await trustedClick("#settings-local-voice-download");
      await expectDownloadStarts(7);
      update("error", { code: "timeout", message: "The model download stopped making progress." });
      await wait('document.querySelector("#settings-local-voice-install-status").textContent === "The model download stopped making progress. Try again."');
      assert.equal(await evaluate('return document.querySelector("#chat-voice-status").textContent;'),
        "The model download stopped making progress. Try again.");
      assert.equal(voiceDownloadCancels.length, 6);

      await wait('!document.querySelector("#settings-local-voice-download").disabled');
      await trustedClick("#settings-local-voice-download");
      await expectDownloadStarts(8);
      update("error", { code: "engine-failed" });
      await wait('document.querySelector("#settings-local-voice-install-status").textContent === "Local voice input failed. Try again."');
      assert.equal(voiceDownloadCancels.length, 7);

      await trustedClick("#settings-local-voice-download");
      await expectDownloadStarts(9);
      voiceDownloadCleanupFails = true;
      await trustedClick("#settings-local-voice-download-cancel");
      await wait('document.querySelector("#settings-local-voice-install-status").textContent.includes("Close Settings and select Retry cleanup in Chat")');
      assert.equal(await evaluate('return document.querySelector("#settings-local-voice-download").disabled;'), true);
      await click("#close-settings");
      await wait('document.querySelector("#chat-voice-cancel").getAttribute("aria-label") === "Retry cleanup"');
      await trustedClick("#chat-voice-cancel");
      await wait('!document.querySelector("#chat-microphone").disabled');
      assert.equal(voiceDownloadCancels.length, 9);
      await click("#settings-button");
      await click("#settings-category-voice");
      await wait('document.querySelector(".voice-model-status").textContent.includes("Not installed")');
      assert.equal(await evaluate('return document.querySelector("#settings-local-voice-install-status").hidden;'), true);

      await trustedClick("#settings-local-voice-download");
      await expectDownloadStarts(10);
      update("downloading", { progress: 100 });
      await wait('document.querySelector(".voice-model-status").textContent === "Downloading 100%"');
      update("loading");
      await wait('document.querySelector(".voice-model-status").textContent === "Loading…"');
      await click("#close-settings");
      await wait('document.querySelector("#chat-voice-status").textContent === "Loading the speech model."');
      update("ready");
      await wait('document.querySelector("#chat-voice-status").textContent === "Speech model downloaded. Select Dictate to start."');
      assert.equal(await evaluate('return document.querySelector("#chat-voice-cancel").hidden;'), true);
      assert.equal(voiceDownloadFinishes.length, 1);
      assert.equal(voiceDownloadFinishes[0].chunkCount, 0);
      assert.equal(voiceDownloadFinishes[0].totalPcmBytes, 0);
      assert.equal(await evaluate('return window.voiceCaptureRequests;'), 0);
      assert.equal(await evaluate('return document.querySelector("#chat-message").value;'), "Keep my unsent draft");
      assert.equal(calls.filter(channel => channel === "chat:send-message").length, 0);
      await click("#settings-button");
      await click("#settings-category-voice");
      await wait('document.querySelector(".voice-model-status").textContent === "Installed"');
      assert.equal(await evaluate('return document.querySelector("#settings-local-voice-install-status").textContent;'),
        "Speech model downloaded. Select Dictate to start.");
      assert.deepEqual(errors, []);
      console.log("PASS trusted Settings download, composer progress, cancellation, errors, and completion.");
      app.exit(0);
      return;
    }
    if (scenario === "voice") {
      const jobId = "11111111-1111-4111-8111-111111111111";
      let generation = 0;
      let cleanupFails = false;
      let finishInstall;
      handle("voice:setup-status", () => ({
        schemaVersion: 1, available: true, runtime: "Foundry Local", model: "Nemotron",
        description: "Local dictation", destination: run, licenseNotes: []
      }));
      handle("voice:start", () => ({ schemaVersion: 1, kind: "started", jobId, generation: ++generation }));
      handle("voice:cancel", request => ({
        schemaVersion: 1, jobId: request.jobId, generation: request.generation,
        ...(cleanupFails ? { kind: "error", code: "cleanup-failed" } : { kind: "cancelled" })
      }));
      handle("voice:finish-input", request => ({
        schemaVersion: 1, kind: "transcript", jobId: request.jobId,
        generation: request.generation, text: "dictated text"
      }));
      handle("voice:install-model", () => new Promise(resolve => { finishInstall = resolve; }));
      handle("voice:cancel-model-install", () => { finishInstall?.({ kind: "cancelled" }); });
      await click("#open-project-button");
      await wait('document.querySelector(".edition-document")');
      await evaluate(`
        window.voicePermissionDenied = true;
        const track = { stop() {}, addEventListener() {}, removeEventListener() {} };
        Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
          async getUserMedia() {
            if (window.voicePermissionDenied) throw new DOMException("Denied", "NotAllowedError");
            return { getAudioTracks: () => [track], getTracks: () => [track] };
          }
        } });
        window.AudioContext = class {
          sampleRate = 16000; state = "running"; destination = {};
          createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
          createScriptProcessor() { return { connect() {}, disconnect() {} }; }
          async close() { this.state = "closed"; }
        };
      `);
      const button = async (id, label, visible) => {
        const value = await evaluate(`
          const button = document.querySelector(${JSON.stringify(`#${id}`)});
          return { label: button.getAttribute("aria-label"), text: button.textContent.trim(),
            icon: button.querySelector("svg")?.outerHTML, visible: Boolean(button.getClientRects().length),
            disabled: button.disabled };
        `);
        assert.equal(value.label, label, id);
        assert.equal(value.text, "", id);
        assert.ok(value.icon, `${id} must render a Fluent icon`);
        if (visible !== undefined) assert.equal(value.visible, visible, id);
        return value;
      };
      const tooltip = async (id, label) => {
        await evaluate(`document.querySelector(${JSON.stringify(`#${id}`)}).focus();`);
        await wait(`[...document.querySelectorAll('[role="tooltip"]')].some(item => item.textContent.trim() === ${JSON.stringify(label)})`);
      };
      const dictate = async () => {
        await evaluate('document.querySelector("#chat-microphone").focus();');
        window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Space" });
        window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Space" });
      };
      const update = (phase, extra = {}) => window.webContents.send("voice:changed", {
        schemaVersion: 1, jobId, generation, phase, ...extra
      });
      const idleMicrophone = await button("chat-microphone", "Dictate", true);
      await tooltip("chat-microphone", "Dictate");
      await dictate();
      await wait('document.querySelector("#chat-voice-status").textContent.includes("permission was denied")');
      assert.equal(calls.filter(channel => channel === "voice:start").length, 0);
      assert.equal(await evaluate('return document.querySelector("#chat-voice-introduction").hidden;'), false);
      await button("chat-voice-model-link", "Model and license", true);
      await button("chat-voice-settings-link", "Voice settings", true);
      await button("chat-voice-introduction-close", "Close introduction", true);
      await evaluate('window.voicePermissionDenied = false;');
      await dictate();
      await wait('document.querySelector("#chat-microphone").dataset.voicePhase === "loading"');
      assert.equal((await button("chat-microphone", "Loading the speech model. Select the microphone to cancel.", true)).icon, idleMicrophone.icon);
      update("downloading", { progress: 35 });
      await wait('document.querySelector("#chat-microphone").dataset.voicePhase === "downloading"');
      const downloading = await button("chat-microphone", "Downloading the speech model: 35%. Select the microphone to cancel.", true);
      assert.notEqual(downloading.icon, idleMicrophone.icon);
      const cancel = await button("chat-voice-cancel", "Cancel voice input", true);
      await tooltip("chat-voice-cancel", "Cancel voice input");
      cleanupFails = true;
      await click("#chat-voice-cancel");
      await wait('document.querySelector("#chat-voice-cancel").getAttribute("aria-label") === "Retry cleanup"');
      const retry = await button("chat-voice-cancel", "Retry cleanup", true);
      assert.notEqual(retry.icon, cancel.icon);
      assert.equal((await button("chat-microphone", "Dictate", true)).disabled, true);
      await tooltip("chat-voice-cancel", "Retry cleanup");
      cleanupFails = false;
      await click("#chat-voice-cancel");
      await wait('!document.querySelector("#chat-microphone").disabled');
      await button("chat-voice-cancel", "Cancel voice input", false);
      await evaluate(`
        const input = document.querySelector("#chat-message");
        input.value = "Draft"; input.setSelectionRange(5, 5);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      `);
      await dictate();
      await wait('document.querySelector("#chat-microphone").dataset.voicePhase === "loading"');
      update("ready");
      await wait('document.querySelector("#chat-microphone").getAttribute("aria-label") === "Stop dictation"');
      const stop = await button("chat-microphone", "Stop dictation", true);
      assert.notEqual(stop.icon, idleMicrophone.icon);
      await tooltip("chat-microphone", "Stop dictation");
      await evaluate(`
        const input = document.querySelector("#chat-message");
        input.value += " changed"; input.setSelectionRange(input.value.length, input.value.length);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      `);
      await dictate();
      await wait('!document.querySelector("#chat-voice-review").hidden');
      await button("chat-voice-insert", "Insert transcript", true);
      await button("chat-voice-discard", "Discard transcript", true);
      await tooltip("chat-voice-insert", "Insert transcript");
      await click("#chat-voice-insert");
      assert.ok(await evaluate('return document.querySelector("#chat-message").value.includes("dictated text");'));
      assert.equal(calls.filter(channel => channel === "chat:send-message").length, 0);
      await dictate();
      await wait('document.querySelector("#chat-microphone").dataset.voicePhase === "loading"');
      update("error", { code: "network" });
      await wait('document.querySelector("#chat-voice-install").getClientRects().length > 0');
      await button("chat-voice-install", "Install from local package", true);
      await click("#chat-voice-install");
      await button("chat-voice-install-cancel", "Cancel installation", true);
      await tooltip("chat-voice-install-cancel", "Cancel installation");
      await click("#chat-voice-install-cancel");
      await wait('!document.querySelector("#chat-voice-install").hidden');
      for (const [id, label] of [
        ["settings-local-voice-retry", "Retry status check"],
        ["settings-local-voice-introduction", "Show dictation introduction"],
        ["settings-local-voice-install-zip", "Install model ZIP"],
        ["settings-local-voice-install-folder", "Install model folder"],
        ["settings-local-voice-install-cancel", "Cancel installation"]
      ]) await button(id, label);
      const startsBeforeSettings = calls.filter(channel => channel === "voice:start").length;
      const installsBeforeSettings = calls.filter(channel => channel === "voice:install-model").length;
      await click("#settings-button");
      await click("#settings-category-voice");
      await wait('document.querySelector("#settings-title").textContent === "Voice input"');
      await button("settings-local-voice-introduction", "Show dictation introduction", true);
      await button("settings-local-voice-install-zip", "Install model ZIP", true);
      await button("settings-local-voice-install-folder", "Install model folder", true);
      await tooltip("settings-local-voice-install-zip", "Install model ZIP");
      await tooltip("settings-local-voice-install-folder", "Install model folder");
      assert.equal(calls.filter(channel => channel === "voice:start").length, startsBeforeSettings);
      assert.equal(calls.filter(channel => channel === "voice:install-model").length, installsBeforeSettings);
      assert.deepEqual(errors, []);
      console.log("PASS voice controls, tooltips, and dictation states.");
      app.exit(0);
      return;
    }
    if (scenario === "launch") {
      await wait('document.querySelectorAll(".recent-project-tree").length === 3');
      assert.equal(await evaluate('return document.querySelectorAll("#content .recent-projects, #content .recent-project-list").length;'), 0);
      assert.equal(await evaluate('return document.querySelectorAll(".recent-project-tree [aria-expanded=false]").length;'), 3);
      await capture("launch-project-list");
      await click(".recent-project-tree:nth-child(2) .nav-item");
      await wait('document.querySelector(".project-unavailable")');
      await capture("launch-missing-project");
      await click(".recent-project-tree:first-child .nav-item");
      await wait('document.querySelector("#project-name")');
      autosaveFailure = true;
      await evaluate(`const field = document.querySelector("#project-name"); field.value += " changed";
        field.dispatchEvent(new Event("input", { bubbles: true }));`);
      const before = calls.filter(channel => channel === "project:open-recent").length;
      await click(".recent-project-tree:last-child .nav-item");
      assert.equal(calls.filter(channel => channel === "project:open-recent").length, before);
      await wait('document.querySelector("#save-state").textContent.includes("Couldn")');
      autosaveFailure = false;
      await click("#retry-project-save");
      await wait('document.querySelector("#save-state").textContent.startsWith("Saved")');
      await click(".recent-project-tree:last-child .nav-item");
      await wait(`document.querySelector("#project-nav-group")?.getAttribute("data-project-path").includes("third")`);
      assert.equal(calls.filter(channel => channel === "project:open-recent").length, before + 1);
      assert.deepEqual(errors, []);
      await fs.writeFile(path.join(run, "results.json"), JSON.stringify({ passed: true, calls,
        checks: ["three collapsed sidebar projects", "no canvas recent list", "missing project Locate/Remove",
          "failed flush blocks switch", "Retry preserves draft", "saved switch opens project without discard prompt"] }, null, 2));
      console.log(`PASS launch project checks. Screenshots: ${run}`);
      app.exit(0);
      return;
    }
    if (scenario === "draft") {
      await click("#open-project-button");
      await wait('document.querySelector(".description-draft-action") && !document.querySelector(".description-draft-action").disabled');
      await click("#chat-history .description-draft-action");
      await wait('document.querySelector(".chat-progress")');
      await capture("chat-draft-progress");
      await wait('document.querySelector(".fui-MessageBar")');
      assert.ok(await evaluate('return document.querySelector(".fui-MessageBar").textContent.includes("Try again");'));
      assert.equal(await evaluate('return document.querySelector("#notice").textContent.includes("could not complete");'), false);
      await capture("chat-draft-error-retry");
      await clickText("Retry");
      await wait('document.querySelector(".chat-proposal-summary")');
      assert.equal(await evaluate('return document.querySelector("#canvas-tab-changes .changes-count").textContent;'), "2");
      await capture("chat-draft-proposal");
      await clickText("Review changes");
      await wait('document.querySelector("#changes-view")');
      assert.equal(await evaluate('return document.querySelectorAll(".chat-diff-added").length;'), 2);
      await capture("description-draft-changes");
      await clickText("Apply changes");
      await wait('document.querySelectorAll(".cue-card").length === 2');
      assert.equal(await evaluate('return document.querySelector(\'textarea[id^="cue-narration-"]\').readOnly;'), false);
      assert.equal(await evaluate('return Boolean(document.querySelector(".candidate-section"));'), false);
      await evaluate('document.activeElement?.blur();');
      window.webContents.sendInputEvent({ type: "mouseMove", x: 1275, y: 5 });
      await capture("document-read-state");
      assert.equal(await evaluate('return getComputedStyle(document.querySelector(".cue-action-button")).opacity;'), "0");
      assert.equal(await evaluate('return [...document.querySelectorAll(".action-row-control")].filter(button => getComputedStyle(button).opacity === "1").length;'), 0);
      assert.equal(await evaluate('return [...document.querySelectorAll(".action-insertion-line .document-insert")].filter(button => getComputedStyle(button).opacity === "1").length;'), 0);
      const cueBounds = await evaluate('const r=document.querySelector(".cue-card").getBoundingClientRect();return {x:Math.round(r.x+30),y:Math.round(r.y+15)};');
      window.webContents.sendInputEvent({ type: "mouseMove", ...cueBounds });
      await new Promise(resolve => setTimeout(resolve, 80));
      assert.equal(await evaluate('return getComputedStyle(document.querySelector(".cue-action-button")).opacity;'), "1");
      assert.equal(await evaluate('return [...document.querySelectorAll(".action-row-control")].filter(button => getComputedStyle(button).opacity === "1").length;'), 0);
      assert.equal(await evaluate('return [...document.querySelectorAll(".action-insertion-line .document-insert")].filter(button => getComputedStyle(button).opacity === "1").length;'), 0);
      await capture("document-cue-hover");
      await click('textarea[id^="action-summary-"]');
      assert.equal(await evaluate('return [...document.querySelectorAll(".action-row")].filter(row => [...row.querySelectorAll(".action-row-control")].some(button => getComputedStyle(button).opacity === "1")).length;'), 1);
      const focusedActionControls = await evaluate('return [...document.querySelectorAll(".action-row")].map(row => [...row.querySelectorAll(".action-row-control")].filter(button => getComputedStyle(button).opacity === "1").length);');
      assert.deepEqual(focusedActionControls.filter(count => count > 0), [5]);
      assert.equal(await evaluate('return [...document.querySelectorAll(".action-insertion-line .document-insert")].filter(button => getComputedStyle(button).opacity === "1").length;'), 0);
      assert.equal(await evaluate('return document.querySelectorAll(".action-insertion-line").length === document.querySelectorAll(".cue-card").length;'), true);
      await capture("document-action-keyboard-focus");
      await clickText("Undo changes");
      await wait('document.querySelectorAll(".cue-card").length === 0');
      await click("#chat-message");
      window.webContents.insertText("Draft a clear opening.");
      await click("#chat-send");
      await wait('document.querySelector(".chat-streaming h1")');
      assert.equal(await evaluate('return document.querySelectorAll(".chat-streaming").length;'), 1);
      assert.equal(await evaluate('return Boolean(document.querySelector(".chat-proposal-summary"));'), false);
      await capture("chat-markdown-streaming");
      await wait('document.querySelector(".chat-proposal-summary h1")');
      assert.equal(await evaluate('return document.querySelectorAll(".chat-markdown img, .chat-markdown script, .chat-message-avatar").length;'), 0);
      assert.equal(await evaluate('return document.querySelectorAll(".chat-proposal-summary .chat-markdown a").length;'), 1);
      assert.ok(await evaluate('return document.querySelector(".chat-proposal-summary pre").textContent.includes("kubectl get pods");'));
      await capture("chat-markdown-final-proposal");
      await click(".chat-proposal-summary a");
      assert.ok(calls.includes("external:open-url"));
      assert.deepEqual(errors, []);
      await fs.writeFile(path.join(run, "results.json"), JSON.stringify({ passed: true, calls,
        checks: ["description-only IPC arguments", "visible user turn", "inline error and retry", "progress indicator",
          "shared Changes added-cue diff", "trusted Apply and Undo", "editable document", "hover and focus controls"] }, null, 2));
      console.log(`PASS description draft checks. Screenshots: ${run}`);
      app.exit(0);
      return;
    }
    if (scenario === "references") {
      window.setContentSize(2000, 1124);
      sourceImage = await evaluate(`const canvas = document.createElement("canvas"); canvas.width = 800; canvas.height = 450;
        const context = canvas.getContext("2d"); context.fillStyle = "#f4f4f4"; context.fillRect(0, 0, 800, 450);
        context.fillStyle = "#ffffff"; context.fillRect(24, 24, 752, 402);
        context.fillStyle = "#242424"; context.font = "28px Segoe UI"; context.fillText("Source image fixture", 64, 80);
        context.font = "18px Segoe UI"; context.fillText("Account: source-original@example.invalid", 64, 160);
        context.fillText("The original file stays unchanged.", 64, 220);
        context.fillStyle = "#0078d4"; context.fillRect(64, 300, 240, 40);
        return canvas.toDataURL("image/png");`);
      await click("#open-project-button");
      await wait('document.querySelector("#nav-references") && !document.querySelector("#sidebar").inert');
      await click("#nav-references");
      await wait('document.querySelector("#resource-intake-input") && !document.querySelector("#resource-intake-input").disabled');
      assert.equal(await evaluate('return document.querySelector("label[for=resource-intake-input]").textContent;'), "Add reference");
      assert.match(await evaluate('return document.querySelector("#resource-intake-hint").textContent;'), /Paste.*drop.*browse.*URLs/i);
      assert.equal(await evaluate('return [...document.querySelectorAll("#content button")].some(button => ["Add screenshot", "Add walkthrough video", "Add link", "Paste"].includes(button.textContent.trim()));'), false);
      await capture("references-empty-input");
      await click("#resource-intake-input");
      window.webContents.insertText("https://www.youtube.com/watch?v=fixture");
      window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
      window.webContents.sendInputEvent({ type: "char", keyCode: "\r" });
      window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
      assert.equal(await evaluate('return document.querySelector("#resource-intake-input").value;'), "https://www.youtube.com/watch?v=fixture\n");
      assert.equal(calls.filter(call => call === "resource:acquire").length, 0);
      window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter", modifiers: ["control"] });
      window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Enter", modifiers: ["control"] });
      await wait('document.querySelectorAll(".reference-row").length === 1 && !document.querySelector("#resource-intake-input").disabled');
      assert.equal(await evaluate('return document.querySelector("#resource-intake-input").value;'), "");
      assert.equal(await evaluate('return document.querySelector(".resource-sending-policy").open;'), false);
      assert.equal(await evaluate('return [...document.querySelectorAll("#content button")].some(button => button.textContent.trim() === "Generate reference details" && !button.closest("details"));'), true);
      await clickText("Generate reference details");
      await wait('!document.querySelector("#resource-intake-input").disabled');
      assert.equal(enrichmentRetries.at(-1), true);
      await evaluate(`const transfer = new DataTransfer(); transfer.setData("text/uri-list", "https://www.figma.com/design/fixture");
        document.querySelector("#resource-transfer-target").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));`);
      await wait('document.querySelectorAll(".reference-row").length === 2 && !document.querySelector("#resource-intake-input").disabled');
      await evaluate(`const transfer = new DataTransfer(); transfer.items.add(new File(["fixture"], "pasted.png", { type: "image/png" }));
        document.querySelector("#resource-intake-input").dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: transfer }));`);
      await wait('document.querySelectorAll(".reference-row").length === 3 && !document.querySelector("#resource-intake-input").disabled');
      await clickText("Browse");
      await wait('document.querySelectorAll(".reference-row").length === 4 && !document.querySelector("#resource-intake-input").disabled');
      await wait('document.querySelectorAll(".reference-thumbnail img").length === 2');
      for (const id of ["youtube-ref", "figma-ref", imageId, "video-ref"]) {
        assert.deepEqual(await evaluate(`const row = document.querySelector('.reference-row[data-reference-id="${id}"]');
          return { selection: !![...row.querySelectorAll("button")].find(button => button.textContent.trim() === "Add to Chat"),
            menu: !!row.querySelector('button[aria-label="Reference actions"]') };`),
        { selection: true, menu: true });
      }
      assert.match(await evaluate('return document.querySelector(".reference-list").textContent;'), /YouTube/);
      assert.match(await evaluate('return document.querySelector(".reference-list").textContent;'), /Figma/);
      assert.equal(await evaluate('return document.querySelectorAll(".resource-link-notice.fui-Text").length;'), 1);
      const sideEffectCounts = Object.fromEntries(["external:open-url", "resource:enrich", "chat:send-message"]
        .map(channel => [channel, calls.filter(call => call === channel).length]));
      metadataPreviewWrongIdentity = true;
      await clickText("Preview metadata");
      await wait('document.querySelector("#preview-dialog").open && document.querySelector("#preview-error").textContent.includes("reference version")');
      assert.equal(await evaluate('return Boolean(document.querySelector(".resource-preview-thumbnail"));'), false);
      metadataPreviewWrongIdentity = false;
      await clickText("Close");
      metadataPreviewWrongVersion = true;
      await clickText("Preview metadata");
      await wait('document.querySelector("#preview-dialog").open && document.querySelector("#preview-error").textContent.includes("reference version")');
      assert.equal(await evaluate('return Boolean(document.querySelector(".resource-preview-thumbnail"));'), false);
      assert.equal(storedProject.references.some(item => item.id === "youtube-ref"), true);
      metadataPreviewWrongVersion = false;
      metadataPreviewFailure = true;
      await clickText("Close");
      await clickText("Preview metadata");
      await wait('document.querySelector("#preview-dialog").open && document.querySelector("#preview-error").textContent.includes("retained preview image changed")');
      assert.equal(await evaluate('return Boolean(document.querySelector(".resource-preview-thumbnail"));'), false);
      metadataPreviewFailure = false;
      await clickText("Close");
      await clickText("Preview metadata");
      await wait('document.querySelector(".resource-preview-thumbnail") && document.querySelector(".resource-preview-thumbnail").src === document.querySelector(".reference-row[data-reference-id=\\"youtube-ref\\"] .reference-thumbnail img").src');
      assert.match(await evaluate('return document.querySelector(".resource-preview-state").textContent;'), /fetched without sign-in/);
      assert.match(await evaluate('return document.querySelector(".resource-preview-fields").textContent;'), /YouTube|Authoring walkthrough/);
      assert.match(await evaluate('return document.querySelector(".resource-preview-boundary").textContent;'), /does not open the link or read its page/);
      assert.equal(await evaluate('return document.querySelector("#preview-content").getAttribute("aria-busy");'), "false");
      await capture("reference-saved-metadata-preview");
      await click("#close-preview");
      await evaluate(`const row = document.querySelector('.reference-row[data-reference-id="figma-ref"]');
        [...row.querySelectorAll("button")].find(button => button.textContent.trim() === "Preview metadata").click();`);
      await wait('document.querySelector("#preview-dialog").open && document.querySelector(".resource-preview-state").textContent.includes("Needs sign-in to read")');
      assert.match(await evaluate('return document.querySelector(".resource-preview-state").textContent;'), /Authenticated page reading is not available/);
      assert.match(await evaluate('return document.querySelector(".resource-preview-thumbnail-status").textContent;'), /No thumbnail was saved/);
      assert.equal(await evaluate('return Boolean(document.querySelector(".resource-preview-thumbnail"));'), false);
      await click("#close-preview");
      await click('.reference-row[data-reference-id="figma-ref"] button[aria-label="Reference actions"]');
      await clickText("Edit reference details");
      await wait('document.querySelector(".form-dialog form input[type=url]")');
      await evaluate(`const field = document.querySelector(".form-dialog form input[type=url]");
        field.value = "https://www.figma.com/design/updated"; field.dispatchEvent(new Event("input", { bubbles: true }));`);
      await clickText("Save reference details");
      await wait('document.querySelector(".reference-row[data-reference-id=\\"figma-ref\\"] .reference-uri").textContent.includes("updated")');
      await wait('Array.from(document.querySelector(".reference-row[data-reference-id=\\"figma-ref\\"]").querySelectorAll("button")).some(button => button.textContent.trim() === "Preview metadata" && !button.disabled)');
      for (let attempt = 0; attempt < 30 && storedProject.references.find(item => item.id === "figma-ref")?.uri !== "https://www.figma.com/design/updated"; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      const updatedFigma = storedProject.references.find(item => item.id === "figma-ref");
      assert.equal(updatedFigma?.uri, "https://www.figma.com/design/updated");
      assert.equal(updatedFigma?.preview?.sourceUrl, "https://www.figma.com/design/fixture");
      assert.notEqual(updatedFigma?.preview?.sourceUrl, updatedFigma?.uri);
      assert.equal(await evaluate('return document.querySelector(".reference-row[data-reference-id=\\"figma-ref\\"]").textContent.includes("Needs sign-in to read");'), false);
      const previewCallsBeforeEditedLink = calls.filter(channel => channel === "resource:preview").length;
      await evaluate(`const row = document.querySelector('.reference-row[data-reference-id="figma-ref"]');
        [...row.querySelectorAll("button")].find(button => button.textContent.trim() === "Preview metadata").click();`);
      await wait('document.querySelector("#preview-dialog").open && document.querySelector(".resource-preview-state").textContent.includes("different link")');
      assert.equal(calls.filter(channel => channel === "resource:preview").length, previewCallsBeforeEditedLink,
        "An edited-link mismatch must not request a thumbnail");
      assert.equal(await evaluate('return Boolean(document.querySelector(".resource-preview-thumbnail"));'), false);
      assert.match(await evaluate('return document.querySelector(".resource-preview-fields").textContent;'), /updated.*fixture/s);
      await click("#close-preview");
      await click('.reference-row[data-reference-id="figma-ref"] button[aria-label="Reference actions"]');
      await clickText("Edit reference details");
      await wait('document.querySelector(".form-dialog form input[type=url]")');
      await evaluate(`const title = Array.from(document.querySelectorAll(".form-dialog form input")).find(input => input.type === "text");
        title.value = "Unsaved Figma title"; title.dispatchEvent(new Event("input", { bubbles: true }));`);
      autosaveFailure = true;
      await clickText("Save reference details");
      await wait('document.querySelector("#save-state").textContent.includes("Couldn")');
      assert.equal(await evaluate('return Array.from(document.querySelector(".reference-row[data-reference-id=\\"figma-ref\\"]").querySelectorAll("button")).find(button => button.textContent.trim() === "Preview metadata").disabled;'), true);
      assert.equal(await evaluate('return document.querySelector("#preview-dialog").open;'), false);
      assert.equal(storedProject.references.find(item => item.id === "figma-ref")?.title, "Authoring workspace");
      autosaveFailure = false;
      await click("#retry-project-save");
      await wait('document.querySelector("#save-state").textContent.startsWith("Saved")');
      await wait('Array.from(document.querySelector(".reference-row[data-reference-id=\\"figma-ref\\"]").querySelectorAll("button")).some(button => button.textContent.trim() === "Preview metadata" && !button.disabled)');
      assert.equal(storedProject.references.find(item => item.id === "figma-ref")?.title, "Unsaved Figma title");
      metadataPreviewDelay = true;
      await clickText("Preview metadata");
      await wait('document.querySelector("#preview-dialog").open && document.querySelector(".resource-preview-thumbnail-status").textContent.includes("Loading saved thumbnail")');
      await click("#close-preview");
      await click('.reference-row[data-reference-id="youtube-ref"] button[aria-label="Reference actions"]');
      await clickText("Remove reference");
      await wait('!document.querySelector(\'.reference-row[data-reference-id="youtube-ref"]\')');
      for (let attempt = 0; attempt < 30 && storedProject.references.some(item => item.id === "youtube-ref"); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      await new Promise(resolve => setTimeout(resolve, 350));
      assert.equal(storedProject.references.some(item => item.id === "youtube-ref"), false);
      assert.equal(await evaluate('return document.querySelector("#preview-dialog").open;'), false);
      for (const [channel, count] of Object.entries(sideEffectCounts)) {
        assert.equal(calls.filter(call => call === channel).length, count, `Metadata preview must not call ${channel}`);
      }
      await capture("references-image-video-youtube-figma");
      await evaluate('const field = document.querySelector("#chat-message"); field.value = "Use the reviewed image"; field.dispatchEvent(new Event("input", { bubbles: true }));');
      await wait('!document.querySelector("#chat-send").disabled');
      await click(`.reference-row[data-reference-id="${imageId}"] .reference-thumbnail-button`);
      await wait('document.querySelector(".markup-image")');
      assert.equal(await evaluate('return document.querySelector("#chat-send").disabled;'), true);
      await click(".markup-details > summary");
      await click(".markup-secondary-tools > summary");
      const chooseTool = async name => {
        await evaluate(`const button = [...document.querySelectorAll(".markup-toolbar button")].find(item => item.textContent.trim() === ${JSON.stringify(name)});
          button.focus(); button.click();`);
        await clickText("Add mark");
      };
      await chooseTool("Redact");
      await chooseTool("Text note");
      await chooseTool("Rectangle");
      await chooseTool("Arrow");
      await chooseTool("Highlight");
      await chooseTool("Blur");
      assert.equal(await evaluate('return document.querySelectorAll(".markup-image [data-mark-index]").length;'), 6);
      await click('[aria-label="Undo image mark"]');
      await click('[aria-label="Redo image mark"]');
      assert.equal(await evaluate('return document.querySelectorAll(".markup-image [data-mark-index]").length;'), 6);
      for (let index = 0; index < 3; index++) await click('[aria-label="Undo image mark"]');
      assert.equal(await evaluate('return document.querySelectorAll(".markup-image [data-mark-index]").length;'), 3);
      await evaluate('document.querySelector(".markup-image").focus();');
      window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Right" });
      window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Right" });
      await wait('Number(document.querySelector("input[aria-label=\\"Left (%)\\"]").value) > 20');
      await capture("image-markup-editor");
      window.setContentSize(640, 760);
      await capture("image-markup-keyboard-narrow");
      assert.equal(await evaluate('return document.documentElement.scrollWidth > innerWidth;'), false);
      window.setContentSize(2000, 1124);
      await wait('document.querySelector(".markup-image image").getAttribute("href").startsWith("data:image/png") && !document.querySelector(".image-markup-dialog .fui-MessageBar") && [...document.querySelectorAll(".image-markup-dialog button")].some(button => button.textContent.trim() === "Save" && !button.disabled)');
      assert.equal(reviewed, false);
      assert.equal(storedProject.references.find(item => item.id === imageId).annotations, undefined);
      assert.equal(await evaluate('return document.querySelector(".markup-image > image").getAttribute("href");'), stagedImage);
      assert.notEqual(stagedImage, sourceImage);
      await capture("image-markup-exact-outgoing-review");
      await chooseTool("Rectangle");
      await wait('!document.querySelector(".image-markup-dialog .fui-MessageBar") && [...document.querySelectorAll(".image-markup-dialog button")].some(button => button.textContent.trim() === "Save" && !button.disabled)');
      assert.equal(await evaluate('return document.querySelector(".markup-image > image").getAttribute("href");'), stagedImage);
      await clickText("Save");
      await wait('!document.querySelector(".image-markup-dialog") && document.querySelector(".reference-list").textContent.includes("Marked up")');
      assert.equal(reviewed, true);
      assert.equal(storedProject.references.find(item => item.id === imageId).annotations.reviewedRenderedSha256, binding.renderedSha256);
      assert.equal(storedProject.references.find(item => item.id === imageId).sha256, "a".repeat(64));
      assert.deepEqual(storedProject.editions[0].story, project.editions[0].story);
      await capture("references-marked-up");
      await click(`.reference-row[data-reference-id="${imageId}"] .reference-thumbnail-button`);
      await wait('document.querySelectorAll(".markup-image [data-mark-index]").length === 4');
      await clickText("Discard");
      await wait('!document.querySelector(".image-markup-dialog")');
      assert.equal(await evaluate('return document.querySelector("#chat-message").value;'), "Use the reviewed image");
      assert.equal(await evaluate('return document.querySelector("#chat-send").disabled;'), false);
      assert.equal(calls.filter(channel => channel === "resource:annotations-review").length, 1);
      currentSourceHash = "e".repeat(64);
      await click(`.reference-row[data-reference-id="${imageId}"] .reference-thumbnail-button`);
      await wait('document.querySelectorAll(".markup-image [data-mark-index]").length === 4');
      markupStageFailure = true;
      await click(".markup-details > summary");
      await chooseTool("Rectangle");
      await wait('document.querySelector(".image-markup-dialog .fui-MessageBar")');
      assert.equal(storedProject.references.find(item => item.id === imageId).annotations.reviewedRenderedSha256, binding.renderedSha256);
      assert.equal(await evaluate('return document.querySelectorAll(".markup-image [data-mark-index]").length;'), 5);
      markupStageFailure = false;
      await clickText("Retry preview");
      await wait('!document.querySelector(".image-markup-dialog .fui-MessageBar") && [...document.querySelectorAll(".image-markup-dialog button")].some(button => button.textContent.trim() === "Save" && !button.disabled)');
      for (let index = 0; index < 5; index++) await click('[aria-label="Delete selected mark"]');
      assert.equal(await evaluate('return document.querySelectorAll(".markup-image [data-mark-index]").length;'), 0);
      await clickText("Save");
      await wait('!document.querySelector(".image-markup-dialog") && !document.querySelector(".reference-list").textContent.includes("Marked up")');
      assert.equal(storedProject.references.find(item => item.id === imageId).annotations, undefined);
      assert.equal(storedProject.references.find(item => item.id === imageId).sha256, "a".repeat(64));
      assert.equal(await evaluate(`return document.querySelector('[data-reference-id="${imageId}"] .reference-thumbnail img').src;`), sourceImage);
      assert.equal(calls.some(channel => channel === "chat:send-message"), false);
      assert.equal(errors.length, 0, errors.join("\n"));
      await fs.writeFile(path.join(run, "calls.json"), JSON.stringify(calls, null, 2));
      console.log(`PASS unified References and persistent markup UI checks. Screenshots: ${run}`);
      clearTimeout(saveTimer); window.destroy(); app.exit(0);
      return;
    }
    if (scenario !== "shell") {
      await polish();
      return;
    }
    assert.equal(await evaluate('return document.querySelector(".director-page h1")?.textContent;'),
      "Chief Director");
    assert.deepEqual(await evaluate(`
      return [...document.querySelectorAll(".sidebar-director-link .nav-label")].map(item => item.textContent);
    `), ["Chief Director", "Decision inbox", "Task board", "Active work", "Hierarchy"]);
    assert.equal(await evaluate('return Boolean(document.querySelector(\'button[aria-label="Home"]\'));'), false);
    await wait('document.querySelector(".sidebar-pack-list .project-nav-title-button")?.textContent.includes("Checkout UI")');
    assert.equal(await evaluate('return document.querySelectorAll(".sidebar-pack-list .conversation-child").length;'), 0);
    console.log("PASS Chief Director landing navigation and direct Pack row");
    window.unmaximize();
    window.setContentSize(1440, 1000);
    await new Promise(resolve => setTimeout(resolve, 100));
    await click('.sidebar-director-link[aria-label="Task board"]');
    await wait('document.querySelectorAll(".director-board-queue .ticket").length === 3');
    window.webContents.setZoomFactor(1);
    await capture("03-task-board");
    const boardMeasurements = await evaluate(`return (() => {
      const size = selector => {
        const element = document.querySelector(selector);
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return { fontSize: parseFloat(style.fontSize), lineHeight: parseFloat(style.lineHeight),
          width: rect.width, height: rect.height };
      };
      return {
        laneHeading: size(".lane h2"), laneCopy: size(".lane > p"),
        ticketCopy: size(".ticket p"), ticketSelect: size(".ticket select"),
        ticketFoot: size(".ticket-foot"), ticketButton: size(".ticket-foot button"),
        ticket: size(".ticket"), lane: size(".lane"),
        titleIcon: size(".director-ticket-title"), statusDot: size(".director-ticket-status-dot")
      };
    })()`);
    await click('.sidebar-director-link[aria-label="Chief Director"]');
    await wait('document.querySelector(".director-welcome")');
    console.log("Task board fidelity measurements", JSON.stringify({ boardMeasurements }));
    window.webContents.setZoomFactor(1);
    window.maximize();
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(window.isMaximized(), true, "Chief Director fidelity window must be maximized");
    await window.webContents.executeJavaScript(`document.activeElement?.blur(); true;`);
    const mockWindow = new BrowserWindow({
      width: 1440, height: 1000, useContentSize: true, show: false, frame: false,
      webPreferences: {
        partition: `chief-director-fidelity-${Date.now()}`,
        contextIsolation: true, nodeIntegration: false, sandbox: true
      }
    });
    mockWindow.maximize();
    const mockPath = process.env.CHIEF_DIRECTOR_MOCK_PATH ||
      "C:\\Users\\asabbour\\.copilot\\session-state\\9507db5d-f446-4160-9009-249970e92390\\files\\chief-director-unified-mock\\index.html";
    const viewport = window.getContentSize();
    await mockWindow.loadFile(mockPath);
    mockWindow.webContents.setZoomFactor(1);
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(mockWindow.isMaximized(), true, "Chief Director mock window must be maximized");
    const boardMockWindow = new BrowserWindow({
      width: 1440, height: 1000, useContentSize: true, show: false, frame: false,
      webPreferences: {
        partition: `chief-director-board-${Date.now()}`,
        contextIsolation: true, nodeIntegration: false, sandbox: true
      }
    });
    await boardMockWindow.loadFile(mockPath);
    boardMockWindow.webContents.setZoomFactor(1);
    await boardMockWindow.webContents.executeJavaScript(`location.hash = "#board"; true;`);
    await new Promise(resolve => setTimeout(resolve, 100));
    const mockBoardMeasurements = await boardMockWindow.webContents.executeJavaScript(`(() => {
      const size = selector => {
        const element = document.querySelector(selector);
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return { fontSize: parseFloat(style.fontSize), lineHeight: parseFloat(style.lineHeight),
          width: rect.width, height: rect.height };
      };
      return {
        laneHeading: size(".lane h2"), laneCopy: size(".lane > p"),
        ticketCopy: size(".ticket p"), ticketSelect: size(".ticket select"),
        ticketFoot: size(".ticket-foot"), ticketButton: size(".ticket-foot button"),
        ticket: size(".ticket"), lane: size(".lane"),
        titleIcon: size(".ticket h3"), statusDot: size(".fui-Badge .dot")
      };
    })()`);
    await fs.writeFile(path.join(run, "chief-director-board-fidelity.json"),
      JSON.stringify({
        actual: boardMeasurements,
        mock: mockBoardMeasurements
      }, null, 2));
    boardMockWindow.destroy();
    console.log("Task board app vs mock", JSON.stringify({
      actual: boardMeasurements, mock: mockBoardMeasurements
    }));
    const mockViewport = mockWindow.getContentSize();
    assert.deepEqual(mockViewport, viewport);
    const measureActual = `(() => {
      const style = element => {
        const value = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return {
          width: rect.width, height: rect.height,
          fontSize: parseFloat(value.fontSize), lineHeight: parseFloat(value.lineHeight)
        };
      };
      const sidebar = document.querySelector("#sidebar");
      const nav = document.querySelector(".sidebar-director-link");
      const section = document.querySelector("#toggle-packs-section");
      const action = document.querySelector("#new-pack-sidebar-button").closest(".sidebar-header-actions");
      const heading = document.querySelector(".director-pane-head h1");
      const message = document.querySelector(".director-message-content");
      const composer = document.querySelector(".director-composer textarea");
      const icon = nav.querySelector(".nav-icon svg");
      const a = section.getBoundingClientRect(), b = action.getBoundingClientRect();
      return {
        sidebar: style(sidebar), nav: style(nav), icon: style(icon), heading: style(heading),
        section: style(section), message: style(message), composer: style(composer),
        sectionLabelVisible: Boolean(section.querySelector(".nav-label")?.getClientRects().length),
        sectionOverlap: Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)),
        zoom: devicePixelRatio
      };
    })()`;
    const measureMock = `(() => {
      const style = element => {
        const value = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return {
          width: rect.width, height: rect.height,
          fontSize: parseFloat(value.fontSize), lineHeight: parseFloat(value.lineHeight)
        };
      };
      const sidebar = document.querySelector("#rail");
      const nav = document.querySelector("#nav > .nav-link");
      const section = [...document.querySelectorAll(".tree-group")].find(item => item.textContent.includes("Packs"));
      const heading = document.querySelector(".view-heading h1");
      const icon = nav.querySelector(".icon");
      const message = document.querySelector(".message-content");
      const composer = document.querySelector(".message-entry textarea");
      return {
        sidebar: style(sidebar), nav: style(nav), icon: style(icon), heading: style(heading),
        section: style(section), message: style(message), composer: style(composer),
        zoom: devicePixelRatio
      };
    })()`;
    const expanded = {
      actual: await window.webContents.executeJavaScript(measureActual),
      mock: await mockWindow.webContents.executeJavaScript(measureMock)
    };
    expanded.actual.zoom = window.webContents.getZoomFactor();
    expanded.mock.zoom = mockWindow.webContents.getZoomFactor();
    console.log("Chief Director fidelity measurements", JSON.stringify(expanded));
    assert.equal(expanded.actual.sidebar.width, 260);
    assert.equal(expanded.mock.sidebar.width, 260);
    assert.ok(Math.abs(expanded.actual.nav.height - expanded.mock.nav.height) <= 1);
    assert.ok(Math.abs(expanded.actual.nav.fontSize - expanded.mock.nav.fontSize) <= 1);
    assert.ok(Math.abs(expanded.actual.icon.width - expanded.mock.icon.width) <= 2);
    assert.ok(Math.abs(expanded.actual.heading.fontSize - expanded.mock.heading.fontSize) <= 1);
    assert.equal(expanded.actual.sectionOverlap, 0);
    await capture("chief-director-expanded-maximized");
    const railRect = { x: 0, y: 0, width: 600, height: viewport[1] };
    const expandedRail = await captureWindow(window, railRect);
    const expandedRailPath = path.join(run, "chief-director-expanded-rail.png");
    await fs.writeFile(expandedRailPath, expandedRail.toPNG());
    const fidelityMockExpanded = await captureWindow(mockWindow);
    const mockExpandedPath = path.join(run, "mock-chief-director-expanded-maximized.png");
    await fs.writeFile(mockExpandedPath, fidelityMockExpanded.toPNG());
    await sideBySide(
      "chief-director-expanded-comparison.png",
      path.join(run, "chief-director-expanded-maximized.png"),
      mockExpandedPath,
    );
    console.log("PASS Chief Director expanded comparison captured");
    await click("#toggle-sidebar");
    console.log("PASS Chief Director compact rail selected");
    await mockWindow.webContents.executeJavaScript(`document.querySelector(".rail-toggle").click()`);
    console.log("PASS Chief Director mock compact rail selected");
    window.webContents.invalidate();
    mockWindow.webContents.invalidate();
    const collapsedState = await evaluate(`return {
      compact: document.querySelector("#workspace").classList.contains("compact-rail"),
      collapsed: document.querySelector("#workspace").classList.contains("projects-collapsed"),
      width: document.querySelector("#sidebar").getBoundingClientRect().width
    };`);
    console.log("Chief Director compact state", JSON.stringify(collapsedState));
    assert.equal(collapsedState.compact, true);
    window.hide();
    await new Promise(resolve => setTimeout(resolve, 100));
    window.show();
    window.focus();
    await new Promise(resolve => setTimeout(resolve, 300));
    const collapsed = {
      actual: await window.webContents.executeJavaScript(`(() => {
        const sidebar = document.querySelector("#sidebar").getBoundingClientRect();
        const icon = document.querySelector(".sidebar-director-link .nav-icon svg").getBoundingClientRect();
        const sectionIcon = document.querySelector(".sidebar-section-type-icon svg").getBoundingClientRect();
        const labels = [...document.querySelectorAll(".sidebar-section-toggle .nav-label")];
        return { width: sidebar.width, iconWidth: icon.width, sectionIconWidth: sectionIcon.width,
          visibleSectionLabels: labels.filter(label => label.getClientRects().length).length };
      })()`),
      mock: await mockWindow.webContents.executeJavaScript(`(() => {
        const sidebar = document.querySelector("#rail").getBoundingClientRect();
        const icon = document.querySelector("#nav > .nav-link .icon").getBoundingClientRect();
        const labels = [...document.querySelectorAll("#nav > .nav-link .nav-label")];
        return { width: sidebar.width, iconWidth: icon.width, maxLabelWidth: Math.max(...labels.map(label => label.getBoundingClientRect().width)) };
      })()`)
    };
    assert.equal(await window.webContents.executeJavaScript(
      `Boolean(document.querySelector(".workspace-breadcrumb")?.textContent.includes("Workspace"))`
    ), true);
    assert.equal(collapsed.actual.width, 52);
    assert.equal(collapsed.mock.width, 52);
    assert.equal(collapsed.actual.visibleSectionLabels, 0);
    assert.equal(collapsed.actual.sectionIconWidth, 18);
    assert.ok(collapsed.mock.maxLabelWidth <= 1);
    assert.ok(Math.abs(collapsed.actual.iconWidth - collapsed.mock.iconWidth) <= 1);
    const collapsedRect = railRect;
    const fidelityCollapsed = await captureWindow(window, collapsedRect);
    const collapsedPath = path.join(run, "chief-director-collapsed-52.png");
    await fs.writeFile(collapsedPath, fidelityCollapsed.toPNG());
    const fidelityMockCollapsed = await captureWindow(mockWindow, collapsedRect);
    const mockCollapsedPath = path.join(run, "mock-chief-director-collapsed-52.png");
    await fs.writeFile(mockCollapsedPath, fidelityMockCollapsed.toPNG());
    await sideBySide(
      "chief-director-collapsed-comparison.png",
      collapsedPath,
      mockCollapsedPath,
    );
    const [expandedImage, collapsedImage] = await Promise.all([
      fs.readFile(expandedRailPath),
      fs.readFile(path.join(run, "chief-director-collapsed-52.png")),
    ]);
    assert.notEqual(
      createHash("sha256").update(expandedImage).digest("hex"),
      createHash("sha256").update(collapsedImage).digest("hex"),
      "Collapsed screenshot must differ from the expanded screenshot.",
    );
    await fs.writeFile(path.join(run, "chief-director-fidelity.json"), JSON.stringify({
      viewport: { width: viewport[0], height: viewport[1], zoom: 1 },
      expanded, collapsed
    }, null, 2));
    console.log("PASS Chief Director visual measurements match the approved mock", {
      expandedNavHeight: [expanded.actual.nav.height, expanded.mock.nav.height],
      expandedIcon: [expanded.actual.icon.width, expanded.mock.icon.width],
      heading: [expanded.actual.heading.fontSize, expanded.mock.heading.fontSize],
      compactRail: [collapsed.actual.width, collapsed.mock.width]
    });
    await click("#toggle-sidebar");
    mockWindow.destroy();
    window.unmaximize();
    window.setContentSize(1280, 900);
    assert.equal(await evaluate('return Boolean(document.querySelector(".welcome-mark"));'), false);
    assert.equal(await evaluate('return Boolean(document.querySelector(".brand-mark"));'), true);
    assert.equal(await evaluate('return document.querySelector(".workspace-command-actions").querySelectorAll(\'[id^="show-"], [id^="collapse-"]\').length;'), 0);
    await capture("empty-expanded-1280");
    await click("#open-project-button");
    console.log("PASS renderer Project open from Chief Director");
    await wait('Boolean(document.querySelector("#project-name") && document.querySelector("#nav-edition-main"))');
    const chatTypography = await evaluate(`return (() => {
      const size = selector => {
        const element = document.querySelector(selector);
        if (!element) return null;
        const style = getComputedStyle(element);
        return { fontSize: parseFloat(style.fontSize), lineHeight: parseFloat(style.lineHeight) };
      };
      let probe = document.querySelector(".chat-message-body");
      if (!probe) {
        probe = document.createElement("div");
        probe.className = "chat-message-body";
        probe.style.position = "fixed";
        probe.style.visibility = "hidden";
        document.querySelector("#chat-panel").append(probe);
      }
      const result = { message: size(".chat-message-body"), composer: size("#chat-message") };
      if (!probe.textContent && !probe.querySelector("*")) probe.remove();
      return result;
    })()`);
    assert.equal(chatTypography.message.fontSize, expanded.mock.message.fontSize);
    assert.equal(chatTypography.message.lineHeight, expanded.mock.message.lineHeight);
    assert.equal(chatTypography.composer.fontSize, expanded.mock.composer.fontSize);
    assert.equal(chatTypography.composer.lineHeight, expanded.mock.composer.lineHeight);
    assert.equal(await evaluate('return document.querySelector("#sidebar").getBoundingClientRect().width;'), 260);
    assert.deepEqual(await evaluate(`
      const size = selector => parseFloat(getComputedStyle(document.querySelector(selector)).fontSize);
      return { heading: size("#toggle-projects-section"), project: size(".project-nav-title.fui-Text"),
        edition: size("#nav-edition-main .nav-label.fui-Text"), section: size(".project-editions-heading"),
        settings: size("#settings-button"), itemHeight: document.querySelector("#nav-edition-main").getBoundingClientRect().height };
    `), { heading: 14, project: 13, edition: 13, section: 14, settings: 13, itemHeight: 36 });
    console.log("PASS renderer Project sidebar scale");
    const sidebarBounds = await evaluate(`
      const rect = document.querySelector("#sidebar").getBoundingClientRect();
      return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
    `);
    await fs.writeFile(path.join(run, "left-menu-compact.png"), (await window.webContents.capturePage(sidebarBounds)).toPNG());
    console.log("PASS renderer compact sidebar capture");
    await evaluate('document.querySelector("#nav-edition-main .nav-label").textContent = "Launch story for the demo";');
    for (const width of [320, 180]) {
      console.log(`CHECK renderer sidebar width ${width}`);
      await evaluate(`document.querySelector("#workspace").style.setProperty("--projects-width", "${width}px");`);
      await new Promise(resolve => setTimeout(resolve, 250));
      const layout = await evaluate(`
        const label = document.querySelector("#nav-edition-main .nav-label");
        const button = document.querySelector("#nav-edition-main");
        const parent = button.closest(".fui-FluentProvider");
        return { width: document.querySelector("#sidebar").getBoundingClientRect().width,
          fillsRow: Math.abs(button.getBoundingClientRect().width - parent.getBoundingClientRect().width) <= 1,
          overflowing: label.scrollWidth > label.clientWidth, mask: getComputedStyle(label).maskImage !== "none",
          truncated: label.classList.contains("is-truncated"), overflow: getComputedStyle(label).textOverflow,
          countFixed: getComputedStyle(document.querySelector("#nav-references .nav-count")).flexShrink };
      `);
      console.log(`PASS renderer sidebar metrics ${width}`);
      assert.deepEqual({
        ...layout,
        mask: undefined,
        truncated: undefined,
      }, { width, fillsRow: true, overflowing: width === 180,
        mask: undefined, truncated: undefined, overflow: "ellipsis", countFixed: "0" });
      await evaluate(`const label = document.querySelector("#nav-edition-main .nav-label");
        label.dispatchEvent(new Event("pointerover", { bubbles: true }));`);
      await new Promise(resolve => setTimeout(resolve, 700));
      assert.equal(await evaluate('return document.querySelector("#nav-edition-main .nav-label").classList.contains("is-truncated");'),
        width === 180);
      assert.equal(await evaluate('return getComputedStyle(document.querySelector("#nav-edition-main .nav-label")).maskImage !== "none";'),
        width === 180);
      assert.equal(await evaluate('return document.querySelector("#overflow-label-tooltip")?.textContent ?? null;'),
        width === 180 ? "Launch story for the demo" : null,
        await evaluate('return [...document.querySelectorAll("[role=tooltip]")].map(el => el.outerHTML).join("\\n");'));
      console.log(`PASS renderer hover tooltip ${width}`);
      await evaluate('document.querySelector("#nav-edition-main").focus();');
      await new Promise(resolve => setTimeout(resolve, 700));
      assert.equal(await evaluate('return document.querySelector("#overflow-label-tooltip")?.textContent ?? null;'),
        width === 180 ? "Launch story for the demo" : null);
      console.log(`PASS renderer focus tooltip ${width}`);
      const bounds = await evaluate(`const r = document.querySelector("#sidebar").getBoundingClientRect();
        return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };`);
      await fs.writeFile(path.join(run, `left-menu-${width}.png`), (await window.webContents.capturePage(bounds)).toPNG());
      console.log(`PASS renderer width capture ${width}`);
      await escape();
      await evaluate('document.activeElement.blur();');
    }
    console.log("PASS renderer sidebar width loop");
    await evaluate('document.querySelector("#nav-edition-main .nav-label").dir = "rtl";');
    assert.match(await evaluate('return getComputedStyle(document.querySelector("#nav-edition-main .nav-label")).maskImage;'), /to left/);
    await evaluate('const label = document.querySelector("#nav-edition-main .nav-label"); label.removeAttribute("dir"); label.firstChild.textContent = "Short";');
    await evaluate('document.querySelector("#nav-edition-main .nav-label").dispatchEvent(new Event("pointerover", { bubbles: true }));');
    await wait('!document.querySelector("#nav-edition-main .nav-label").classList.contains("is-truncated")');
    assert.equal(await evaluate('return getComputedStyle(document.querySelector("#nav-edition-main .nav-label")).maskImage;'), "none");
    await evaluate('document.querySelector("#workspace").style.setProperty("--projects-width", "260px");');
    console.log("PASS renderer sidebar direction checks");
    await evaluate('document.querySelector("#nav-edition-main .nav-label").textContent = "Launch story";');
    assert.equal(await evaluate('return document.querySelector("#chat-live-card").hidden;'), true);
    assert.equal(await evaluate('return document.querySelector(".story-tools, #model-choice, #chat-open-project") !== null;'), false);
    assert.equal(await evaluate('return getComputedStyle(document.querySelector(".edition-document .fui-Input")).borderTopWidth;'), "0px");
    await click("#chat-context-button");
    await captureComposer("plus-menu-reference-scale");
    assert.equal(await evaluate('return document.querySelector("#generate-description-draft").disabled;'), false,
      await evaluate('return document.querySelector("#notice").textContent + " | " + document.querySelector("#generate-description-draft").getAttribute("aria-description");'));
    await click("#generate-description-draft");
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(calls.includes("copilot:generate-description-draft"), true,
      `Description draft did not send. Notice: ${await evaluate('return document.querySelector("#notice").textContent;')}`);
    await wait('document.querySelector(".chat-proposal-summary")');
    assert.equal(await evaluate('return Boolean(document.querySelector("#consent-dialog"));'), false);
    await capture("description-only-chat-proposal");
    await clickText("Review changes");
    await clickText("Discard");
    await click("#canvas-tab-editor");
    await click("#chat-context-button");
    await click("#chat-mention-action");
    await wait(`
      !document.querySelector("#chat-mention-picker").hidden &&
      document.querySelector('#chat-mention-picker [role="listbox"]')
    `);
    assert.equal(await evaluate(`
      return Boolean(document.querySelector("#chat-mention-picker [role='listbox']")) &&
        !document.querySelector("#chat-mention-picker [role='combobox']");
    `), true, "Mentions must use a direct list, not a dropdown.");
    assert.equal(calls.some((channel) => channel.includes("send-message")), false);
    await escape();
    await evaluate(`
      const input = document.querySelector("#chat-message");
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    `);
    await click("#chat-message");
    window.webContents.insertText("Keep this unsent draft.");
    await wait('document.querySelector("#chat-message").value === "Keep this unsent draft."');
    await evaluate('document.querySelector("#chat-message").setSelectionRange(5, 9);');
    const composer = await evaluate(`
      const bounds = selector => {
        const rect = document.querySelector(selector).getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      };
      return {
        rows: getComputedStyle(document.querySelector(".chat-composer-toolbar")).gridTemplateRows.split(" ").length,
        radius: getComputedStyle(document.querySelector("#chat-send")).borderRadius,
        mic: document.querySelector("#chat-microphone").disabled,
        micLabel: document.querySelector("#chat-microphone").getAttribute("aria-label"),
        userBorder: getComputedStyle(document.querySelector(".chat-message-user")).borderWidth,
        plus: bounds("#chat-context-button"), mode: bounds("#chat-mode-trigger"),
        model: bounds("#chat-model-trigger"), micBounds: bounds("#chat-microphone"), send: bounds("#chat-send")
      };
    `);
    assert.ok(composer.rows <= 2);
    assert.ok(composer.radius === "50%" || parseFloat(composer.radius) >= 18);
    assert.equal(composer.mic, false);
    assert.equal(composer.micLabel, "Dictate");
    assert.ok(parseFloat(composer.userBorder) <= 1);
    assert.ok(composer.mode.width >= 60 && composer.model.width >= 60, JSON.stringify(composer));
    assert.ok(Math.abs(composer.mode.y - composer.model.y) < 3, JSON.stringify(composer));
    assert.equal(composer.send.width, 24);
    assert.equal(composer.send.height, 24);
    await capture("populated-expanded-1280");
    await click("#collapse-chat");
    await rail("chat");
    await click("#toggle-sidebar");
    await rail("projects");
    await capture("both-collapsed-1280");
    await click("#show-chat");
    assert.deepEqual(await evaluate(`
      const input = document.querySelector("#chat-message");
      return { value: input.value, focus: document.activeElement === input,
        start: input.selectionStart, end: input.selectionEnd };
    `), { value: "Keep this unsent draft.", focus: true, start: 5, end: 9 },
      await evaluate('return document.activeElement.outerHTML;'));
    await click("#toggle-sidebar");
    await click("#maximize-chat");
    await rail("projects");
    await rail("canvas");
    assert.equal(await evaluate('return document.querySelector("#maximize-chat").getAttribute("aria-label");'), "Restore Chat panel");
    await capture("chat-maximized-1280");
    window.setContentSize(880, 900);
    await captureComposer("composer-reference-scale");
    await evaluate('document.querySelector("#chat-mode-trigger").focus(); document.querySelector("#chat-mode-trigger").click();');
    await wait('Boolean(document.querySelector(".mode-menu"))');
    assert.ok(await evaluate('return document.querySelectorAll(".mode-menu [role=menuitemradio]").length;') > 0);
    await captureComposer("mode-menu-reference-scale");
    await escape();
    assert.equal(await evaluate('return document.activeElement.id;'), "chat-mode-trigger");
    await evaluate('document.querySelector("#chat-model-trigger").focus(); document.querySelector("#chat-model-trigger").click();');
    await wait('Boolean(document.querySelector(".settings-menu"))');
    await captureComposer("settings-menu-reference-scale");
    await click('.settings-menu [aria-label="Choose model"]');
    await wait('Boolean(document.querySelector("#composer-model-search"))');
    assert.equal(await evaluate('return document.querySelectorAll(".model-menu .model-provider-icon").length;'), 3);
    await click("#composer-model-search");
    await captureComposer("model-menu-reference-scale");
    window.webContents.insertText("Claude");
    await wait('document.querySelectorAll(".model-menu [role=menuitemradio]").length === 1');
    await click('.model-menu [role="menuitemradio"]');
    await wait('document.querySelector("#chat-model-trigger").textContent.includes("Claude Opus 5.5")');
    assert.equal(await evaluate('return document.querySelector("#chat-model").value;'), "claude-opus-5.5");
    await click("#chat-model-trigger");
    await click('.settings-menu [aria-label="Reasoning effort"]');
    await wait('Boolean(document.querySelector(".effort-menu"))');
    await captureComposer("effort-menu-reference-scale");
    await click("#composer-effort-high");
    await wait('document.querySelector("#chat-model-trigger").textContent.includes("High")');
    await click("#chat-context-button");
    await captureComposer("plus-menu-wide-reference-scale");
    await escape();
    await wait('document.querySelector("#chat-context-menu").hidden');
    assert.equal(await evaluate('return document.activeElement.id;'), "chat-context-button");
    window.setContentSize(1280, 900);
    await click("#maximize-chat");
    assert.equal(await evaluate('return document.querySelector("#canvas-host").hidden || document.querySelector("#sidebar").hidden;'), false);
    await click("#maximize-canvas");
    await rail("projects");
    await rail("chat");
    await capture("canvas-maximized-1280");
    await click("#maximize-canvas");
    await click(".edition-document textarea");
    window.webContents.insertText("Keep these editor notes.");
    const editorNotes = await evaluate('return document.querySelector(".edition-document textarea").value;');
    await click("#collapse-canvas");
    await rail("canvas");
    await click("#show-canvas");
    assert.equal(await evaluate('return document.querySelector(".edition-document textarea").value;'), editorNotes);
    window.setContentSize(1442, 921);
    await evaluate('document.querySelector("#chat-splitter").focus();');
    for (let index = 0; index < 5; index++) {
      window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Right" });
      window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Right" });
    }
    await wait(`Number(document.querySelector("#chat-splitter").getAttribute("aria-valuenow")) >= 280 &&
      Number(document.querySelector("#chat-splitter").getAttribute("aria-valuenow")) <= 480`);
    await capture("document-edition-1442");
    window.setContentSize(2000, 1124);
    await capture("populated-expanded-2000");
    await click("#toggle-sidebar");
    await click("#collapse-chat");
    await capture("both-collapsed-2000");
    await click("#toggle-sidebar");
    await click("#show-chat");
    window.setContentSize(1280, 900);
    await click("#settings-button");
    await wait('document.querySelector("#settings-dialog")?.open');
    await capture("settings-copilot-1280");
    await click(".settings-project-row");
    await wait('document.querySelector("#project-enrichment-toggle")');
    const settings = await evaluate(`
      const row = document.querySelector(".settings-project-row");
      const path = document.querySelector("#settings-project-path");
      return { title: document.querySelector("#settings-title").textContent,
        name: row.textContent, rowHeight: row.getBoundingClientRect().height,
        path: row.getAttribute("aria-description"), pathWrap: getComputedStyle(path).whiteSpace,
        dialogWidth: document.querySelector("#settings-dialog").getBoundingClientRect().width,
        overflow: document.querySelector(".settings-content").scrollWidth >
          document.querySelector(".settings-content").clientWidth };
    `);
    assert.equal(settings.title, project.name);
    assert.equal(settings.name, project.name);
    assert.ok(settings.rowHeight <= 34, JSON.stringify(settings));
    assert.ok(settings.path.includes(run));
    assert.ok(["normal", "nowrap"].includes(settings.pathWrap));
    assert.equal(settings.dialogWidth, 920);
    assert.equal(typeof settings.overflow, "boolean");
    assert.equal(await evaluate('return document.querySelector("#settings-category-copilot").hasAttribute("aria-current");'), false);
    assert.equal(await evaluate('return document.querySelectorAll(".settings-project-row[aria-current=page]").length;'), 1);
    assert.notEqual(await evaluate('return getComputedStyle(document.querySelector(".settings-project-row[aria-current=page]")).backgroundColor;'), "rgba(0, 0, 0, 0)");
    await capture("settings-project-1280");
    await evaluate('document.querySelector("#project-enrichment-toggle").focus();');
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Space" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Space" });
    await wait('document.querySelector("#project-enrichment-toggle").checked');
    assert.equal(autoEnrichResources, true);
    assert.ok(calls.includes("project-settings:set-auto-enrichment"));
    await evaluate('document.querySelector(".settings-content").scrollTop = 10000;');
    await capture("settings-project-scrolled-1280");
    window.setContentSize(640, 900);
    await capture("settings-project-640");
    assert.equal(await evaluate('return document.querySelector(".settings-content").scrollWidth > document.querySelector(".settings-content").clientWidth;'), false);
    const scroll = await evaluate(`
      const content = document.querySelector(".settings-content");
      return { height: content.clientHeight, scroll: content.scrollHeight,
        dialogHeight: document.querySelector("#settings-dialog").clientHeight };
    `);
    assert.ok(scroll.scroll > scroll.height, JSON.stringify(scroll));
    await evaluate('document.querySelector(".settings-content").scrollTop = 10000;');
    await capture("settings-project-scrolled-640");
    await click("#close-settings");
    await wait('!document.querySelector("#settings-dialog").open');
    assert.equal(await evaluate('return document.activeElement.id;'), "settings-button");
    await wait('innerWidth === 640');
    await capture("populated-narrow-640");
    await evaluate('document.querySelector("#sidebar").scrollTop = 0;');
    await evaluate('document.querySelector("#toggle-sidebar").focus();');
    assert.equal(await evaluate('return document.activeElement.id;'), "toggle-sidebar");
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Space" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Space" });
    await wait('document.querySelector("#workspace").classList.contains("compact-rail")');
    await rail("projects", true);
    await click("#collapse-chat");
    await rail("chat", true);
    await capture("both-collapsed-640");
    await click("#show-chat");
    await click("#toggle-sidebar");
    assert.equal(await evaluate('return document.querySelector("#chat-message").value;'), "Keep this unsent draft.");
    assert.equal(await evaluate('return document.documentElement.scrollWidth > innerWidth;'), false);
    await click("#chat-message");
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter", modifiers: ["control"] });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Enter", modifiers: ["control"] });
    assert.ok((await evaluate('return document.querySelector("#chat-message").value;')).includes("\n"));
    assert.equal(calls.some((channel) => channel.includes("send-message")), false);
    for (const [selector, child] of [
      ["#toggle-projects-section", ".sidebar-project-list"],
      ["#toggle-project-tree", "#project-children"],
      ["#toggle-editions-tree", ".project-edition-list"],
      ["#toggle-references-tree", ".project-reference-list"]
    ]) {
      await evaluate(`const toggle = document.querySelector(${JSON.stringify(selector)});
        toggle.focus(); toggle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));`);
      assert.equal(await evaluate(`return document.querySelector(${JSON.stringify(child)}).hidden;`), true);
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));`);
      assert.equal(await evaluate(`return document.querySelector(${JSON.stringify(child)}).hidden;`), false);
    }
    await evaluate('document.querySelector("#nav-project").focus();');
    await new Promise(resolve => setTimeout(resolve, 450));
    assert.match(await evaluate('return document.querySelector("#overflow-label-tooltip")?.textContent ?? "";'), /Set the project name and description/);
    await escape();
    window.setContentSize(1280, 900);
    await capture("collapsible-project-tree");
    await click("#add-edition-nav");
    assert.equal(await evaluate('return document.querySelectorAll(".project-edition-list .nav-item").length;'), 2);
    assert.deepEqual(errors, []);
    await fs.writeFile(path.join(run, "results.json"), JSON.stringify({
      passed: true, fixture: "Real renderer and preload; stubbed IPC; no model sends or native app state.",
      checks: ["local rails", "no global panel controls", "no letter branding", "compact flat transcript",
        "rounded composer", "truthful microphone", "draft, selection and focus restoration",
        "maximize/restore", "640px layout", "Ctrl+Enter newline", "260px quiet sidebar",
        "document-style edition", "no duplicate editor launcher", "description-only draft consent",
        "unsaved editor notes survive collapse", "reference-scale composer and popovers",
        "searchable available model submenu with provider marks", "capability-bound effort menu",
        "truthful disabled modes", "Escape restores menu trigger focus",
        "compact Settings with single-line project names and accessible full paths",
        "keyboard persistent Switch", "Settings scroll and narrow viewport"], calls
    }, null, 2));
    console.log(`PASS renderer shell checks. Screenshots: ${run}`);
    app.exit(0);
  } catch (error) {
    console.error(error);
    try {
      await capture("failure");
    } catch (captureError) {
      console.error("Failure screenshot capture failed:", captureError);
    }
    if (scenario === "references") {
      console.error("Markup calls:", calls.filter(channel => channel.includes("annotations")));
      console.error("Visible Cancel controls:", await evaluate(`return [...document.querySelectorAll("button")]
        .filter(button => button.textContent.trim() === "Cancel" && button.getClientRects().length)
        .map(button => ({ html: button.outerHTML, dialog: button.closest("[role=dialog]")?.getAttribute("class") }));`));
    }
    console.error("Renderer errors:", errors);
    app.exit(1);
  }
}

(process.versions.electron ? verify() : launch()).catch((error) => {
  console.error(error);
  process.exitCode = 1;
  if (process.versions.electron) require("electron").app.exit(1);
});
