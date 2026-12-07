const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
require("tsx/cjs");
const popupOnly = process.argv.includes("--popup-only");
const { app, BrowserWindow, dialog, ipcMain, nativeImage } = require("electron");
const { ProjectStore } = require("../../src/main/project-store.ts");
const { sampleProject } = require("../helpers.ts");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "demo-creator-ipc-project-check-"));
app.once("quit", () => {
  const cleanup = spawn(process.execPath, [
    "-e",
    `const fs = require("node:fs");
const root = process.argv[1];
const parentPid = Number(process.argv[2]);
const remove = () => {
  try {
    process.kill(parentPid, 0);
    setTimeout(remove, 50);
    return;
  }
  catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
};
remove();`,
    root,
    String(process.pid),
  ], {
    detached: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    stdio: "ignore",
    windowsHide: true,
  });
  cleanup.unref();
});
fs.mkdirSync(path.join(root, "user-data"));
fs.mkdirSync(path.join(root, "session-data"));
app.setPath("userData", path.join(root, "user-data"));
app.setPath("sessionData", path.join(root, "session-data"));
app.setPath("temp", root);

let acquired = 0;
let closed = false;
let closeResult;
const browserCalls = [];
const overlayStates = [];
let deferNextBrowserHide = false;
let deferredBrowserHideRequested = false;
let releaseDeferredBrowserHide = null;
const register = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, handler) => {
  if (channel === "copilot:check" || channel === "copilot:check-retry") {
    return register(channel, () => ({ state: "signed-out", ready: false, message: "Offline fixture", models: [] }));
  }
  if (channel === "copilot:usage") return register(channel, () => { throw new Error("Offline fixture"); });
  if (channel === "resource:acquire") {
    return register(channel, async (event, ...args) => {
      const result = await handler(event, ...args);
      if (args[2] === "browser") acquired++;
      return result;
    });
  }
  if (channel.startsWith("reference-browser:")) {
    return register(channel, async (event, ...args) => {
      browserCalls.push(channel);
      try {
        if (channel === "reference-browser:hide-for-overlay" && deferNextBrowserHide) {
          deferNextBrowserHide = false;
          deferredBrowserHideRequested = true;
          await new Promise(resolve => { releaseDeferredBrowserHide = resolve; });
          deferredBrowserHideRequested = false;
        }
        const result = await handler(event, ...args);
        if (channel === "reference-browser:hide-for-overlay" ||
            channel === "reference-browser:release-overlay") overlayStates.push({ channel, result });
        if (channel === "reference-browser:close") { closed = true; closeResult = result; }
        return result;
      }
      catch (error) { console.error(`Browser IPC ${channel}:`, error); throw error; }
    });
  }
  if (channel.startsWith("copilot:")) {
    return register(channel, () => { throw new Error("Model calls are disabled in this fixture."); });
  }
  return register(channel, handler);
};

const profile = path.join(root, "browser-profile");
global.screenshotFixtureProfile = async () => {
  fs.mkdirSync(profile, { recursive: true });
  return profile;
};
let releaseExit;
const exitGate = new Promise(resolve => { releaseExit = resolve; });
let exitWaitStarted = false;
let nativeCloseResult;
global.screenshotFixtureAddon = () => {
  const addon = require("../../dist/native/webview2_host.node");
  return {
    runtimeVersion: addon.runtimeVersion,
    WebView2Host: class {
      constructor(...args) {
        const host = new addon.WebView2Host(...args);
        return new Proxy(host, {
          get(target, key) {
            if (key === "close") {
              return () => { nativeCloseResult = target.close(); return nativeCloseResult; };
            }
            if (key === "waitForProcessExit") {
              return async timeout => {
                const result = target.waitForProcessExit(timeout);
                exitWaitStarted = true;
                await exitGate;
                return result;
              };
            }
            const value = target[key];
            return typeof value === "function" ? value.bind(target) : value;
          }
        });
      }
    }
  };
};
let releaseCleanup;
const cleanupGate = new Promise(resolve => { releaseCleanup = resolve; });
let cleanupStarted = false;
global.screenshotFixtureKeepProfile = async () => {
  cleanupStarted = true;
  await cleanupGate;
  throw new Error("Fixture profile is locked.");
};

const mainPath = path.resolve("dist/main/app.js");
const fixtureMain = path.resolve("dist/main/screenshot-ipc-fixture.cjs");
const mainSource = fs.readFileSync(mainPath, "utf8");
const marker = 'var referenceBrowser = new ReferenceBrowserController({\n' +
  '  tempDirectory: import_electron2.app.getPath("temp"),';
assert.equal(mainSource.split(marker).length, 2, "Expected one production browser configuration.");
fs.writeFileSync(
  fixtureMain,
  mainSource.replace(
    marker,
    `${marker}\n  createProfile: global.screenshotFixtureProfile,\n` +
      "  removeProfile: global.screenshotFixtureKeepProfile,\n" +
      "  loadNativeAddon: global.screenshotFixtureAddon,"
  )
);
require(fixtureMain);

async function waitFor(check, label) {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out: ${label}`);
}

async function main() {
  const projectDirectory = path.join(root, "project");
  fs.mkdirSync(projectDirectory);
  const pages = [];
  const server = http.createServer((request, response) => {
    pages.push(request.url);
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<!doctype html><title>Local fixture</title><p>Screenshot fixture</p>");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const project = sampleProject();
  project.references.push({ id: "site", kind: "webPage", uri: url, title: "Local site" });
  const store = new ProjectStore();
  await store.create(projectDirectory, project);
  const projectPath = path.join(projectDirectory, "demo.yaml");
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [projectPath], bookmarks: [] });

  await waitFor(() => BrowserWindow.getAllWindows().length > 0, "app window");
  const window = BrowserWindow.getAllWindows()[0];
  await waitFor(() => !window.webContents.isLoading() && window.isVisible(), "app load");
  const evaluate = expression => window.webContents.executeJavaScript(expression);
  const click = async label => evaluate(`(() => {
    const b = [...document.querySelectorAll("button")].find(x => x.textContent.trim() === ${JSON.stringify(label)} && !x.disabled);
    if (!b) return false;
    b.click();
    return true;
  })()`);

  await waitFor(() => evaluate('Boolean(document.querySelector("#open-project-button"))'), "open project control");
  await evaluate('document.querySelector("#open-project-button").click()');
  await waitFor(() => evaluate('document.body.textContent.includes("Sample project")'), "project open");
  await waitFor(async () => {
    await evaluate(`(() => {
      const navigation = [...document.querySelectorAll("#sidebar button")]
        .find(button => button.textContent.trim().startsWith("References"));
      if (!navigation) return false;
      navigation.click();
      return true;
    })()`);
    return evaluate('Boolean(document.querySelector(".reference-row"))');
  }, "references navigation").catch(async error => {
    console.error("Reference navigation:", await evaluate(`JSON.stringify({
      buttons: [...document.querySelectorAll("button")].map(button => ({
        text: button.textContent.trim(),
        ariaLabel: button.getAttribute("aria-label"),
        disabled: button.disabled
      })),
      rows: [...document.querySelectorAll(".reference-row")].map(row => row.textContent.trim()),
      body: document.body.innerText.slice(0, 4000)
    })`));
    throw error;
  });
  await waitFor(() => click("Open in app browser"), "open browser");
  await waitFor(() => evaluate('Boolean(document.querySelector("#m1d-reference-browser-viewport"))'), "browser viewport");
  await evaluate('document.querySelector("#m1d-reference-browser-viewport").scrollIntoView({ block: "center" })');
  if (!popupOnly) {
    await waitFor(() => evaluate(`Boolean([...document.querySelectorAll("button")]
      .find(x => x.textContent.trim() === "Capture screenshot" && !x.disabled))`), "capture control")
      .catch(async error => {
      console.error(await evaluate(`JSON.stringify({
        status: document.querySelector("#m1d-reference-browser-status")?.textContent,
        notice: document.querySelector('[role="status"]')?.textContent,
        page: document.body.innerText.slice(0, 4000),
        buttons: [...document.querySelectorAll("button")]
          .filter(x => ["Capture screenshot", "Open in app browser", "Close browser"].includes(x.textContent.trim()))
          .map(x => ({ text: x.textContent.trim(), disabled: x.disabled }))
      })`));
      console.error("Browser calls:", browserCalls);
      throw error;
      });
  }
  await waitFor(() => pages.includes("/"), "local page load");
  const openModeMenu = async () => {
    const before = overlayStates.length;
    deferNextBrowserHide = true;
    await evaluate('document.querySelector("#chat-mode-trigger").click()');
    await waitFor(() => deferredBrowserHideRequested, "chat mode browser hide request");
    assert.equal(
      await evaluate('Boolean(document.querySelector(".mode-menu"))'),
      false,
      "The chat mode menu must wait for the native Browser hide acknowledgement."
    );
    assert.equal(overlayStates.length, before);
    releaseDeferredBrowserHide();
    await waitFor(() => overlayStates.length === before + 1, "chat mode browser hide");
    await waitFor(() => evaluate('Boolean(document.querySelector(".mode-menu"))'), "chat mode menu");
    assert.equal(overlayStates.at(-1)?.channel, "reference-browser:hide-for-overlay");
    assert.equal(overlayStates.at(-1)?.result.overlayHidden, true);
  };
  const waitForModeMenuRestore = async () => {
    await waitFor(
      async () => !await evaluate('Boolean(document.querySelector(".mode-menu"))'),
      "chat mode menu close"
    );
    await waitFor(
      () => overlayStates.at(-1)?.channel === "reference-browser:release-overlay",
      "restore Browser after chat mode menu"
    );
    assert.equal(overlayStates.at(-1)?.result.overlayHidden, false);
  };
  await openModeMenu();
  await evaluate(`(() => {
    const menu = document.querySelector(".mode-menu");
    menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  })()`);
  await waitForModeMenuRestore();
  await openModeMenu();
  await evaluate('document.querySelector("#chat-mode-trigger").click()');
  await waitForModeMenuRestore();
  if (popupOnly) {
    console.log(JSON.stringify({
      status: "passed",
      menuWaitedForNativeHide: true,
      escapeRestoredBrowser: true,
      triggerCloseRestoredBrowser: true
    }));
    return new Promise(resolve => server.close(resolve));
  }
  assert.equal(await click("Capture screenshot"), true);
  await waitFor(() => acquired === 1, "production resource IPC");
  await waitFor(() => evaluate('Boolean(document.querySelector(".reference-thumbnail-button"))'), "saved screenshot");
  assert.equal(fs.statSync(profile).isDirectory(), true);
  const pngFile = fs.readdirSync(path.join(projectDirectory, "references")).find(name => name.endsWith(".png"));
  assert.ok(pngFile);
  const original = fs.readFileSync(path.join(projectDirectory, "references", pngFile));
  assert.equal(nativeImage.createFromBuffer(original).isEmpty(), false);
  const removedControls = await evaluate(`(() => {
    const panel = document.querySelector(".reference-browser-panel");
    return {
      select: !!panel.querySelector('select[aria-label="Page content to read"]'),
      labels: [...panel.querySelectorAll("button")].map(x => x.textContent.trim())
    };
  })()`);
  assert.equal(removedControls.select, false);
  for (const label of ["Read visible page", "Review", "Update redactions", "Cancel page request", "Send with reviewed page"]) {
    assert.equal(removedControls.labels.includes(label), false, label);
  }
  await evaluate('document.querySelector("#m1d-reference-browser-viewport").scrollIntoView({ block: "center" })');
  await waitFor(() => evaluate(`Boolean([...document.querySelectorAll("button")]
    .find(x => x.textContent.trim() === "Capture screenshot" && !x.disabled))`), "browser visible before editor");
  window.focus();
  await waitFor(() => evaluate(`(() => {
    const button = document.querySelector(".reference-thumbnail-button");
    if (!button || button.disabled) return false;
    button.focus();
    button.click();
    return true;
  })()`), "open screenshot editor with browser visible");
  await waitFor(() => overlayStates.some(item => item.channel === "reference-browser:hide-for-overlay"), "browser hide")
    .catch(async error => {
      console.error("Browser calls:", browserCalls);
      console.error("Editor state:", await evaluate(`JSON.stringify({
        editor: !!document.querySelector(".image-markup-dialog"),
        status: document.querySelector("#m1d-reference-browser-status")?.textContent,
        notice: document.querySelector('[role="status"]')?.textContent
      })`));
      throw error;
    });
  await waitFor(() => evaluate('Boolean(document.querySelector(".image-markup-dialog"))'), "image editor");
  assert.equal(overlayStates.at(-1)?.channel, "reference-browser:hide-for-overlay", JSON.stringify(browserCalls));
  assert.equal(overlayStates.at(-1)?.result.overlayHidden, true);
  await evaluate('document.querySelector(".markup-secondary-tools").open = true');
  await waitFor(() => click("Redact"), "manual Redact control");
  assert.equal(await evaluate(`document.querySelector(".markup-secondary-tools button[aria-pressed='true']")?.textContent.trim()`), "Redact");
  assert.equal(await click("Discard"), true);
  await waitFor(() => overlayStates.at(-1)?.channel === "reference-browser:release-overlay", "restore browser");
  assert.equal(overlayStates.at(-1)?.result.overlayHidden, false);
  await evaluate('document.querySelector("#m1d-reference-browser-viewport").scrollIntoView({ block: "center" })');
  await waitFor(() => evaluate(`Boolean([...document.querySelectorAll("button")]
    .find(x => x.textContent.trim() === "Capture screenshot" && !x.disabled))`), "browser visible after editor");
  const changedAddress = await evaluate(`(() => {
    const input = document.querySelector('input[aria-label="Website address"]');
    if (!input) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(`${url}next`)});
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
  assert.equal(changedAddress, true);
  await waitFor(() => click("Go"), "navigate after capture");
  await waitFor(() => pages.includes("/next"), "navigation after capture");
  assert.deepEqual(fs.readFileSync(path.join(projectDirectory, "references", pngFile)), original);
  await waitFor(() => click("Capture screenshot"), "capture again");
  await waitFor(() => acquired === 2, "second production resource IPC");
  await waitFor(() => click("Close browser"), "close browser");
  await waitFor(() => exitWaitStarted, "native process exit wait started");
  assert.equal(nativeCloseResult, true, "The native host must confirm close.");
  assert.equal(closed, false, "Process exit must still be pending.");
  assert.equal(cleanupStarted, false, "Profile cleanup must not start before process exit.");
  await waitFor(() => evaluate('Boolean(document.querySelector("#retry-browser-cleanup:not([hidden])"))'), "pending cleanup control");
  await waitFor(() => evaluate(`(() => {
    const button = document.querySelector(".reference-thumbnail-button");
    if (!button || button.disabled) return false;
    button.click();
    return true;
  })()`), "open saved screenshot with cleanup pending");
  await waitFor(() => evaluate('Boolean(document.querySelector(".image-markup-dialog .markup-image"))'), "saved screenshot editor");
  assert.equal(closed, false, "The editor must open before process exit is confirmed.");
  releaseExit();
  await waitFor(() => cleanupStarted, "browser profile cleanup started");
  await evaluate('document.querySelector(".markup-secondary-tools").open = true');
  await waitFor(() => click("Redact"), "redact saved screenshot");
  const bounds = await evaluate(`(() => {
    const r = document.querySelector(".markup-image").getBoundingClientRect();
    return { x: Math.round(r.x + r.width * 0.2), y: Math.round(r.y + r.height * 0.2),
      endX: Math.round(r.x + r.width * 0.5), endY: Math.round(r.y + r.height * 0.5) };
  })()`);
  await evaluate(`(() => {
    const svg = document.querySelector(".markup-image");
    svg.setPointerCapture = () => {};
    svg.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1,
      clientX: ${bounds.x}, clientY: ${bounds.y} }));
  })()`);
  await new Promise(resolve => setTimeout(resolve, 100));
  await evaluate(`document.querySelector(".markup-image").dispatchEvent(new PointerEvent("pointermove", {
    bubbles: true, pointerId: 1, clientX: ${bounds.endX}, clientY: ${bounds.endY} }))`);
  await new Promise(resolve => setTimeout(resolve, 100));
  await evaluate(`document.querySelector(".markup-image").dispatchEvent(new PointerEvent("pointerup", {
    bubbles: true, pointerId: 1, clientX: ${bounds.endX}, clientY: ${bounds.endY} }))`);
  await waitFor(() => evaluate(`Boolean(document.querySelector(".image-markup-dialog button:not([disabled])") &&
    [...document.querySelectorAll(".image-markup-dialog button")].find(x => x.textContent.trim() === "Save" && !x.disabled))`), "save edited screenshot")
    .catch(async error => {
      console.error("Editor:", await evaluate(`JSON.stringify({
        text: document.querySelector(".image-markup-dialog")?.innerText,
        bounds: document.querySelector(".markup-image")?.getBoundingClientRect().toJSON(),
        marks: document.querySelector(".markup-image")?.querySelectorAll("rect").length
      })`));
      throw error;
    });
  assert.equal(await click("Save"), true);
  await waitFor(() => evaluate('!document.querySelector(".image-markup-dialog")'), "saved editor closed");
  const files = fs.readdirSync(path.join(projectDirectory, "references"));
  const recordFile = files.find(name => name.endsWith(".annotations.json"));
  const renderedFile = files.find(name => name.endsWith(".annotated.png"));
  assert.ok(recordFile, JSON.stringify(files));
  assert.ok(renderedFile, JSON.stringify(files));
  const record = JSON.parse(fs.readFileSync(path.join(projectDirectory, "references", recordFile), "utf8"));
  const rendered = fs.readFileSync(path.join(projectDirectory, "references", renderedFile));
  const renderedHash = createHash("sha256").update(rendered).digest("hex");
  assert.equal(record.marks.length, 1);
  assert.equal(record.marks[0].type, "solid-redact");
  assert.equal(record.renderedSha256, renderedHash);
  assert.equal(record.reviewedRenderedSha256, renderedHash);
  assert.equal(nativeImage.createFromBuffer(rendered).isEmpty(), false);
  assert.equal(await evaluate('Boolean(document.querySelector("#retry-browser-cleanup:not([hidden])"))'), true);
  assert.deepEqual(fs.readFileSync(path.join(projectDirectory, "references", pngFile)), original);
  releaseCleanup();
  await waitFor(() => closed, "browser cleanup result");
  assert.equal(closeResult.kind, "cleanup-pending");
  console.log(JSON.stringify({ status: "passed", productionResourceCalls: acquired,
    editorHiddenAndRestored: true, manualRedactAvailable: true,
    navigatedAfterSave: true, editorOpenedBeforeProcessExit: true,
    editedWithCleanupPending: true, imageBytes: original.length }));
  await new Promise(resolve => server.close(resolve));
}

app.whenReady().then(main).then(() => app.exit(0), error => {
  console.error(error);
  app.exit(1);
});
