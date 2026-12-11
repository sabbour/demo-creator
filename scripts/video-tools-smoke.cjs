const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const root = path.resolve(__dirname, "..");

async function launch() {
  const run = await fs.mkdtemp(path.join(tmpdir(), "video-tools-settings-smoke-"));
  const env = { ...process.env, VIDEO_TOOLS_SMOKE: run };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(require("electron"), [__filename], { cwd: root, env, stdio: "inherit" });
  const deadline = setTimeout(() => child.kill(), 90000);
  try { process.exitCode = await new Promise((resolve, reject) => {
    child.once("error", reject); child.once("exit", (code) => resolve(code ?? 1));
  }); } finally {
    clearTimeout(deadline);
    await fs.rm(run, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

async function verify() {
  require("tsx/cjs");
  const { app, BrowserWindow, ipcMain } = require("electron");
  const { VideoToolsStore } = require("../src/main/video-tools-store.ts");
  const { registerVideoToolsIpc } = require("../src/main/video-tools-ipc.ts");
  const { isTrustedAppWindow } = require("../src/main/trusted-app-window.ts");
  const run = process.env.VIDEO_TOOLS_SMOKE;
  assert.ok(run.startsWith(tmpdir() + path.sep));
  app.setPath("userData", path.join(run, "profile"));
  const binaries = path.join(run, "author tools"); await fs.mkdir(binaries);
  for (const name of ["ffmpeg.exe", "ffprobe.exe"]) await fs.writeFile(path.join(binaries, name), `synthetic ${name}`);
  let probes = 0, guide = "";
  const store = new VideoToolsStore(path.join(run, "profile"), async (exe) => {
    probes++; return Buffer.from(`${path.basename(exe, ".exe")} version smoke-fixture\n`);
  });
  const detect = store.detect.bind(store);
  store.detect = () => detect({ PATH: binaries });
  await app.whenReady();
  const window = new BrowserWindow({ width: 1400, height: 1000, show: true, frame: false,
    webPreferences: { preload: path.join(root, "dist", "preload", "index.cjs"),
      contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  const errors = [];
  window.webContents.on("console-message", (event) => { if (event.level === "error") errors.push(event.message); });
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: /^https?:/.test(details.url) });
  });
  registerVideoToolsIpc((channel, handler) => ipcMain.handle(channel, handler), (event) => {
    if (!isTrustedAppWindow(event, window)) throw new Error("Untrusted window");
  }, store, async () => path.join(binaries, "ffmpeg.exe"), async (url) => { guide = url; });
  ipcMain.handle("window:get-state", () => ({ maximized: false }));
  ipcMain.handle("recent:list", () => ({ entries: [], error: null }));
  ipcMain.handle("copilot:check", () => ({ ready: false, models: [], message: "Isolated fixture. No network request." }));
  const evaluate = (source) => window.webContents.executeJavaScript(source, true);
  const wait = async (condition) => {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (await evaluate(condition)) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("Timed out: " + condition);
  };
  const click = async (selector) => evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    element.scrollIntoView({block:"nearest"}); element.click();
  })()`);
  const capture = async (name) => {
    await evaluate('document.querySelector(".settings-content").scrollTop = 0');
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    await new Promise((resolve) => setTimeout(resolve, 180));
    await fs.writeFile(path.join(run, name + ".png"), (await window.webContents.capturePage()).toPNG());
  };
  try {
    await window.loadFile(path.join(root, "dist", "renderer", "index.html"));
    await wait('!!document.querySelector("#settings-button")');
    await click("#settings-button"); await click("#settings-category-video");
    await wait('document.querySelector("#settings-dialog")?.open === true');
    await wait('document.querySelector("#video-tools-status")?.textContent.startsWith("Not set up")');
    await capture("settings-video-tools-not-set-up");
    assert.equal(probes, 0);
    await click("#video-tools-detect");
    await wait('!!document.querySelector("#video-tools-use-0")');
    assert.equal(probes, 0, "Detection must not execute a discovered binary");
    await click("#video-tools-use-0");
    await wait('document.querySelector("#video-tools-status")?.textContent.startsWith("Ready")');
    assert.equal(probes, 2);
    await click("#video-tools-clear");
    await wait('document.querySelector("#video-tools-status")?.textContent.startsWith("Not set up")');
    await click("#video-tools-browse");
    await wait(`document.querySelector("#video-tools-path")?.value === ${JSON.stringify(path.join(binaries, "ffmpeg.exe"))}`);
    await click("#video-tools-save");
    await wait('document.querySelector("#video-tools-status")?.textContent.startsWith("Ready")');
    assert.equal(probes, 4);
    assert.equal(await evaluate('document.activeElement.id'), "video-tools-save");
    await capture("settings-video-tools-ready");
    await click("#video-tools-settings summary");
    await capture("settings-video-tools-ready-details");
    assert.match(await evaluate('document.querySelector("#video-tools-settings").textContent'), /does not distribute GPL decoder binaries/);
    await fs.writeFile(path.join(binaries, "ffmpeg.exe"), "changed decoder");
    await click("#video-tools-check");
    await wait('document.querySelector("#video-tools-status")?.textContent.startsWith("Failed")');
    assert.equal(probes, 4, "Changed decoder must fail before execution");
    await capture("settings-video-tools-failed");
    await click("#video-tools-guide");
    await wait('document.querySelector("#video-tools-status")?.textContent.startsWith("Downloading")');
    assert.equal(guide, "https://ffmpeg.org/download.html#build-windows");
    await capture("settings-video-tools-download-guidance");
    await click("#video-tools-clear");
    await wait('document.querySelector("#video-tools-status")?.textContent.startsWith("Not set up")');
    window.setSize(980, 800);
    await capture("settings-video-tools-compact");
    assert.equal(await evaluate('document.documentElement.scrollWidth > innerWidth'), false);
    assert.equal(await evaluate('document.querySelector(".settings-content").scrollWidth > document.querySelector(".settings-content").clientWidth'), false);
    assert.deepEqual(errors, []);
    const result = { passed: true, probes, downloads: 0, fixtureBinaryVersionProbe: true,
      realRendererPreloadIpcStore: true, userAppRestarted: false,
      cases: ["not-set-up", "detect-no-execution", "explicit-use-detected", "browse", "verify-save", "keyboard-focus-restored",
        "ready", "changed-hash-blocked", "failed", "guided-download-fake", "clear", "compact"],
      screenshots: (await fs.readdir(run)).filter((name) => name.endsWith(".png")) };
    await fs.writeFile(path.join(run, "result.json"), JSON.stringify(result, null, 2));
    console.log(JSON.stringify({ run, ...result }, null, 2));
  } finally { window.destroy(); app.quit(); }
}
(process.versions.electron ? verify() : launch()).catch((error) => { console.error(error); process.exitCode = 1;
  if (process.versions.electron) require("electron").app.exit(1); });
