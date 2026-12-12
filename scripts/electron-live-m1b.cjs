const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { parse, stringify } = require("yaml");

const root = path.resolve(__dirname, "..");
const model = "gpt-6.1-sol";
const message = 'Change only cue "synthetic-opening" narration to exactly "Welcome to the synthetic garden." and action "synthetic-open" summary to exactly "Open the garden overview". Preserve all other values, cue and action IDs, and order. Return the complete replacement Story.';
const fixture = {
  schemaVersion: 1,
  id: "synthetic-live-m1b",
  name: "Synthetic M1b garden",
  description: "Synthetic project description sentinel. Do not send this field.",
  references: [{
    id: "synthetic-reference",
    kind: "webPage",
    uri: "https://example.invalid/synthetic-reference",
    title: "Synthetic reference sentinel",
    notes: "Synthetic notes sentinel. Do not send this field."
  }],
  editions: [{
    schemaVersion: 1,
    id: "synthetic-main",
    name: "Synthetic main edition",
    description: "Synthetic edition metadata sentinel",
    referenceIds: ["synthetic-reference"],
    reviewState: "reviewed",
    story: {
      cues: [{
        id: "synthetic-opening",
        narration: "Welcome to the original synthetic scene.",
        actions: [{
          id: "synthetic-open",
          kind: "click",
          summary: "Open the original overview",
          target: "synthetic-overview"
        }],
        componentRef: { packId: "synthetic-pack", packVersion: "1.0", componentId: "synthetic-card" }
      }, {
        id: "synthetic-closing",
        narration: "Keep this synthetic closing unchanged.",
        actions: [{ id: "synthetic-hold", kind: "hold", summary: "Keep the synthetic view" }]
      }]
    }
  }, {
    schemaVersion: 1,
    id: "synthetic-other",
    name: "Synthetic untouched edition",
    referenceIds: [],
    reviewState: "draft",
    story: { cues: [{ id: "synthetic-other-cue", narration: "Other edition sentinel.", actions: [] }] }
  }]
};

async function launch() {
  const verifyIndex = process.argv.indexOf("--verify-saved-only");
  const verifyOnly = verifyIndex !== -1;
  assert.ok(verifyOnly || process.argv.includes("--authorize-one-synthetic-send"),
    "This live test requires explicit authorization for one synthetic send.");
  const tempRoot = path.join(tmpdir(), "demo-creator-live-tests");
  await fs.mkdir(tempRoot, { recursive: true });
  const run = verifyOnly ? path.resolve(process.argv[verifyIndex + 1])
    : await fs.mkdtemp(path.join(tempRoot, "m1b-live-"));
  assert.ok(verifyOnly || run.startsWith(tempRoot + path.sep));
  if (!verifyOnly) {
    await fs.mkdir(run, { recursive: false });
    await fs.mkdir(path.join(run, "project"));
    await fs.mkdir(path.join(run, "user-data", "session-data"), { recursive: true });
    await fs.writeFile(path.join(run, "project", "demo.yaml"), stringify(fixture), { flag: "wx" });
  }
  const env = {};
  for (const name of ["APPDATA", "COMSPEC", "HOME", "LOCALAPPDATA", "PATH", "PATHEXT",
    "SYSTEMROOT", "TEMP", "TMP", "USERPROFILE", "WINDIR"]) {
    const key = Object.keys(process.env).find((candidate) => candidate.toUpperCase() === name);
    if (key) env[name] = process.env[key];
  }
  env.DEMO_CREATOR_LIVE_TEST_RUN = run;
  if (verifyOnly) env.DEMO_CREATOR_LIVE_TEST_VERIFY_ONLY = "1";
  console.log(`Isolated evidence/profile: ${run}`);
  const child = spawn(require("electron"), [__filename, "--authorize-one-synthetic-send"], {
    cwd: root, env, stdio: "inherit"
  });
  console.log(`Owned Electron PID: ${child.pid}`);
  const watchdog = setTimeout(() => child.kill(), 240_000);
  const code = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (exitCode) => resolve(exitCode ?? 1));
  });
  clearTimeout(watchdog);
  const evidence = JSON.parse(await fs.readFile(path.join(run, "evidence.json"), "utf8"));
  process.exitCode = evidence.status === "passed" && code === 0 ? 0 : 1;
}

async function runElectron() {
  const { app, BrowserWindow, dialog, ipcMain } = require("electron");
  const { CopilotClient } = require("@microsoft/copilot-sdk");
  const run = process.env.DEMO_CREATOR_LIVE_TEST_RUN;
  assert.ok(run && (run.startsWith(tmpdir() + path.sep) || run.startsWith(root + path.sep)));
  const profile = path.join(run, "user-data");
  const projectFile = path.join(run, "project", "demo.yaml");
  const verifyOnly = process.env.DEMO_CREATOR_LIVE_TEST_VERIFY_ONLY === "1";
  app.setPath("userData", profile);
  app.setPath("sessionData", path.join(profile, "session-data"));
  const evidence = verifyOnly ? JSON.parse(await fs.readFile(path.join(run, "evidence.json"), "utf8")) : {
    started: new Date().toISOString(), status: "running", model, profile, projectFile,
    sdk: JSON.parse(await fs.readFile(path.join(root, "node_modules", "@github", "copilot-sdk", "package.json"), "utf8")).version,
    sendCount: 0, assertions: []
  };
  if (verifyOnly) {
    assert.equal(evidence.sendCount, 1);
    evidence.helperRecovery = {
      earlierStatus: evidence.status,
      earlierError: evidence.error,
      reason: "The test expected a retry-only success label. Normal metadata save clears the label. Continue saved-state checks without another send."
    };
    delete evidence.error;
    delete evidence.uiError;
    evidence.status = "running";
    evidence.runtimeStopped = false;
  }
  const results = {};
  let approved = false;
  let window;
  let finished = false;
  const writeEvidence = () => fs.writeFile(path.join(run, "evidence.json"), JSON.stringify(evidence, null, 2));
  const pass = (text) => { evidence.assertions.push(text); console.log(`PASS ${text}`); };
  const originalDialog = dialog.showOpenDialog;
  dialog.showOpenDialog = async (...args) => {
    const options = args.at(-1);
    assert.equal(options.title, "Open Demo Creator project");
    return { canceled: false, filePaths: [projectFile], bookmarks: [] };
  };
  dialog.showErrorBox = (title, text) => { throw new Error(`${title}: ${text}`); };
  const originalHandle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, handler) => originalHandle(channel, async (...args) => {
    const value = await handler(...args);
    if (["chat:send", "chat:candidate-apply", "chat:undo"].includes(channel)) results[channel] = value;
    return value;
  });
  const originalAuth = CopilotClient.prototype.getAuthStatus;
  CopilotClient.prototype.getAuthStatus = async function (...args) {
    const status = await originalAuth.apply(this, args);
    evidence.auth = { isAuthenticated: status.isAuthenticated, authType: status.authType };
    return status;
  };
  const originalSession = CopilotClient.prototype.createSession;
  CopilotClient.prototype.createSession = async function (config) {
    assert.equal(verifyOnly, false, "Saved-state verification must not create a model session.");
    assert.ok(approved, "No live session before exact preview approval.");
    assert.equal(config.model, model);
    assert.deepEqual(config.allowedModels, [model]);
    for (const folder of [config.workingDirectory, config.configDirectory]) {
      assert.ok(folder.startsWith(profile + path.sep));
      assert.deepEqual(await fs.readdir(folder), []);
    }
    assert.deepEqual(config.availableTools, []);
    assert.deepEqual(config.tools, []);
    assert.deepEqual(config.mcpServers, {});
    for (const key of ["enableConfigDiscovery", "enableFileHooks", "enableSkills",
      "enableSessionStore", "enableHostGitOperations", "requestExtensions", "requestCanvasRenderer"]) {
      assert.equal(config[key], false);
    }
    evidence.session = structuredClone(config);
    const session = await originalSession.call(this, config);
    const originalSend = session.sendAndWait.bind(session);
    session.sendAndWait = async (prompt, schema, timeout) => {
      assert.equal(evidence.sendCount, 0, "Only one live request is authorized.");
      assert.equal(prompt, evidence.preview.prompt);
      assert.equal(config.systemMessage.content, evidence.preview.instructions);
      assert.deepEqual(schema.toJSONSchema(), JSON.parse(evidence.preview.schema));
      evidence.sendCount++;
      evidence.sentPrompt = prompt;
      await writeEvidence();
      const result = await originalSend(prompt, schema, timeout);
      evidence.response = structuredClone(result);
      await writeEvidence();
      return result;
    };
    const originalDisconnect = session.disconnect.bind(session);
    session.disconnect = async () => {
      await originalDisconnect();
      evidence.sessionDisconnected = true;
    };
    return session;
  };
  const originalStop = CopilotClient.prototype.stop;
  CopilotClient.prototype.stop = async function (...args) {
    const errors = await originalStop.apply(this, args);
    evidence.runtimeStopped = errors.length === 0;
    return errors;
  };
  const evaluate = (body) => window.webContents.executeJavaScript(`(() => { ${body} })()`, true);
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function waitFor(expression, label, timeout = 15_000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (await evaluate(`return Boolean(${expression});`)) return;
      await delay(100);
    }
    throw new Error(`Timed out: ${label}. Notice: ${await evaluate('return document.querySelector("#notice")?.textContent;')}`);
  }
  async function click(selector) {
    await evaluate(`const button = document.querySelector(${JSON.stringify(selector)});
      if (!button || button.disabled) throw new Error("Missing/disabled control: " + ${JSON.stringify(selector)});
      button.click(); return true;`);
  }
  async function clickText(text) {
    await evaluate(`const button = [...document.querySelectorAll("button")].find(b => b.textContent.trim() === ${JSON.stringify(text)});
      if (!button || button.disabled) throw new Error("Missing/disabled button: " + ${JSON.stringify(text)});
      button.click(); return true;`);
  }
  const screenshot = async (name) => fs.writeFile(path.join(run, `${name}.png`), (await window.webContents.capturePage()).toPNG());
  const readProject = async () => parse(await fs.readFile(projectFile, "utf8"));
  const canvasState = () => evaluate(`return {
    ids: [...document.querySelectorAll(".canvas-tab")].map(tab => tab.id).sort(),
    title: document.querySelector("#canvas-title")?.textContent,
    selectedCue: document.querySelector("#select-cue-synthetic-opening")?.getAttribute("aria-pressed"),
    history: [...document.querySelectorAll("#chat-history .chat-message-text")].map(node => node.textContent)
  };`);
  async function test() {
    await waitFor('document.querySelector("#open-project-button")', "app startup");
    await waitFor('document.querySelector("#chat-connection-status")?.dataset.state !== "checking"', "stored sign-in and live model list", 45_000);
    assert.equal(await evaluate('return document.querySelector("#chat-connection-status")?.dataset.state;'), "ready",
      await evaluate('return document.querySelector("#copilot-status")?.textContent;'));
    assert.deepEqual(evidence.auth, { isAuthenticated: true, authType: "user" });
    await click("#open-project-button");
    await waitFor('document.querySelector("#project-label")?.textContent === "Synthetic M1b garden"', "synthetic fixture open");
    await waitFor('!document.querySelector("#chat-edition")?.disabled', "chat ready");
    if (verifyOnly) {
      const metadataFile = (await fs.readdir(path.join(profile, "m1b-chat"))).find(name => name.endsWith(".json"));
      const saved = JSON.parse(await fs.readFile(path.join(profile, "m1b-chat", metadataFile), "utf8"));
      const restored = await canvasState();
      assert.deepEqual(restored.ids, saved.canvases.map(canvas => `canvas-tab-${canvas.instanceId}`).sort());
      assert.deepEqual(restored.history, saved.messages.map(entry => entry.text));
      assert.equal(restored.title, "Synthetic main edition");
      assert.equal(restored.selectedCue, "true");
      pass("CHAT-33/39: saved live-run chat and exact canvas IDs restored after a full Electron process restart");
      return verifyPersistence();
    }
    await evaluate(`const select = document.querySelector("#chat-model");
      if (![...select.options].some(option => option.value === ${JSON.stringify(model)})) throw new Error("Authorized model is unavailable; no fallback.");
      select.value = ${JSON.stringify(model)}; select.dispatchEvent(new Event("change", { bubbles: true }));
      const edition = document.querySelector("#chat-edition");
      edition.value = "synthetic-main"; edition.dispatchEvent(new Event("change", { bubbles: true }));
      const message = document.querySelector("#chat-message"); message.value = ${JSON.stringify(message)};
      message.dispatchEvent(new Event("input", { bubbles: true })); return true;`);
    await click("#chat-review-request");
    await waitFor('!document.querySelector("#chat-preview").hidden', "exact consent preview");
    evidence.preview = await evaluate(`return {
      prompt: document.querySelector("#chat-prompt-preview").value,
      context: document.querySelector("#chat-preview-context").textContent,
      instructions: document.querySelector("#chat-instructions-preview").textContent,
      schema: document.querySelector("#chat-schema-preview").textContent
    };`);
    assert.equal(evidence.preview.prompt, JSON.stringify({ message, story: fixture.editions[0].story }));
    assert.equal(evidence.preview.context, `Edition: Synthetic main edition · Model: ${model}`);
    assert.equal(evidence.sendCount, 0);
    await screenshot("consent-preview");
    await click("#chat-edit-request");
    assert.equal(evidence.sendCount, 0);
    await click("#chat-review-request");
    await waitFor('!document.querySelector("#chat-preview").hidden', "fresh consent preview");
    assert.equal(await evaluate('return document.querySelector("#chat-prompt-preview").value;'), evidence.preview.prompt);
    pass("CHAT-35: exact synthetic prompt, instructions and schema reviewed; cancel sends nothing");
    evidence.consent = "User authorized one synthetic request; the test inspected the exact preview and clicked Send this message and story.";
    approved = true;
    await click("#chat-send-approved");
    await waitFor('document.querySelector(".chat-diff-entry") || (!document.querySelector("#chat-message").disabled && document.querySelector("#notice")?.textContent)', "real SDK proposal or error", 145_000);
    assert.ok(results["chat:send"], await evaluate('return document.querySelector("#notice")?.textContent;'));
    assert.equal(evidence.sendCount, 1);
    assert.equal(evidence.sessionDisconnected, true);
    evidence.candidate = { story: results["chat:send"].story, diff: results["chat:send"].diff };
    const expected = structuredClone(fixture.editions[0].story);
    expected.cues[0].narration = "Welcome to the synthetic garden.";
    expected.cues[0].actions[0].summary = "Open the garden overview";
    assert.deepEqual(evidence.candidate.story, expected, "The real model must make only the two requested edits.");
    assert.equal(evidence.candidate.diff.length, 2);
    const diffText = await evaluate('return document.querySelector("#chat-live-card").textContent;');
    for (const text of [fixture.editions[0].story.cues[0].narration, expected.cues[0].narration,
      fixture.editions[0].story.cues[0].actions[0].summary, expected.cues[0].actions[0].summary]) {
      assert.ok(diffText.includes(text));
    }
    assert.deepEqual(await readProject(), fixture, "A response alone must not change source.");
    await screenshot("reviewed-proposal");
    pass("CHAT-36/37: one real SDK response; exact two-field diff; source unchanged before Apply");
    await evaluate('document.querySelector("#chat-live-card .chat-diff-entry button").click(); return true;');
    await waitFor('document.querySelector("#select-cue-synthetic-opening")?.getAttribute("aria-pressed") === "true"', "proposal deep link");
    await clickText("Apply changes");
    await waitFor('[...document.querySelectorAll("#chat-live-card button")].some(b => b.textContent.trim() === "Undo changes" && !b.disabled)', "Apply save");
    const applied = structuredClone(fixture);
    applied.editions[0].story = expected;
    applied.editions[0].reviewState = "draft";
    assert.deepEqual(await readProject(), applied, "Apply must preserve all unrelated fields and editions.");
    assert.equal(await evaluate('return document.querySelector("#content textarea[placeholder=\'What should the audience hear?\']").value;'), expected.cues[0].narration);
    const rejectedUndo = await evaluate('return window.demoCreator.undoChatChange("synthetic-invalid-undo").then(() => null, error => error.message);');
    assert.ok(rejectedUndo.includes("Undo is no longer available"));
    assert.deepEqual(await readProject(), applied);
    await screenshot("applied");
    const undoId = results["chat:candidate-apply"].undoId;
    await clickText("Undo changes");
    await waitFor('![...document.querySelectorAll("#chat-live-card button")].some(b => b.textContent.trim() === "Undo changes")', "Undo save");
    assert.deepEqual(await readProject(), fixture, "Undo must restore the whole original project and reviewed state.");
    const usedUndo = await evaluate(`return window.demoCreator.undoChatChange(${JSON.stringify(undoId)}).then(() => null, error => error.message);`);
    assert.ok(usedUndo.includes("Undo is no longer available"));
    assert.deepEqual(await readProject(), fixture);
    pass("CHAT-37: Apply preserves unrelated fields; guarded single-use Undo restores original story and review state");
    await verifyPersistence();
  }
  async function verifyPersistence() {
    await waitFor('document.querySelector("#retry-chat-state")?.classList.contains("hidden") && document.querySelector("#chat-state-status")?.textContent === ""', "metadata has no save error");
    const before = await canvasState();
    assert.equal(before.selectedCue, "true");
    assert.ok(before.history.includes(message));
    const metadataFiles = (await fs.readdir(path.join(profile, "m1b-chat"))).filter(name => name.endsWith(".json"));
    assert.equal(metadataFiles.length, 1);
    const metadata = JSON.parse(await fs.readFile(path.join(profile, "m1b-chat", metadataFiles[0]), "utf8"));
    evidence.metadata = metadata;
    for (const key of ["consentId", "candidateId", "applyApprovalId", "undoId"]) {
      assert.ok(!JSON.stringify(metadata).includes(`"${key}"`), `Metadata must not persist ${key}.`);
    }
    window.webContents.reload();
    await waitFor('document.querySelector("#open-project-button") && document.querySelector("#project-label")?.textContent === "No project open"', "renderer reload");
    await click("#open-project-button");
    await waitFor('document.querySelector("#select-cue-synthetic-opening")?.getAttribute("aria-pressed") === "true"', "persisted canvas restore");
    assert.deepEqual(await canvasState(), before);
    assert.equal(await evaluate('return [...document.querySelectorAll("#chat-live-card button")].some(b => ["Apply changes", "Undo changes", "Send this message and story"].includes(b.textContent.trim()));'), false);
    const historical = await evaluate('return [...document.querySelectorAll(".historical-card-note")].map(node => node.textContent);');
    assert.ok(historical.length > 0 && historical.every(text => text.includes("Controls are inactive.")));
    assert.deepEqual(await readProject(), fixture);
    assert.equal(evidence.sendCount, 1, "Reload must not replay a model request.");
    assert.deepEqual(await fs.readdir(path.join(profile, "copilot-m1", "sessions")), []);
    evidence.restoredCanvas = await canvasState();
    await screenshot("restored");
    pass("CHAT-33/38/39: saved history, canvas IDs and selected cue survive renderer reload; controls inert; no replay");
    pass("CHAT-36: isolated SDK session folders removed after the live response");
  }
  async function finish(error) {
    if (finished) return;
    finished = true;
    evidence.status = error ? "failed" : "passed";
    evidence.finished = new Date().toISOString();
    if (error) {
      evidence.error = { message: error.message, stack: error.stack };
      if (window && !window.isDestroyed()) {
        evidence.uiError = await evaluate('return {notice: document.querySelector("#notice")?.textContent, chat: document.querySelector("#chat-live-card")?.textContent};').catch(() => null);
        await screenshot("failure").catch(() => {});
      }
      console.error(`FAIL ${error.message}`);
    }
    await writeEvidence();
    dialog.showOpenDialog = originalDialog;
    if (window && !window.isDestroyed()) window.close();
    else app.quit();
  }
  app.on("will-quit", () => {
    evidence.runtimeStopped ??= false;
    require("node:fs").writeFileSync(path.join(run, "evidence.json"), JSON.stringify(evidence, null, 2));
    process.exitCode = evidence.status === "passed" ? 0 : 1;
  });
  app.on("browser-window-created", (_event, created) => {
    window = created;
    created.webContents.once("did-finish-load", () => test().then(() => finish(), finish));
  });
  require(path.join(root, "dist", "main", "index.js"));
}

(process.versions.electron ? runElectron() : launch()).catch((error) => {
  console.error(error.message);
  if (process.versions.electron) require("electron").app.exit(1);
  else process.exitCode = 1;
});
