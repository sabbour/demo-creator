const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { pathToFileURL, fileURLToPath } = require("node:url");
require("tsx/cjs");
const { app, BrowserWindow, screen, session } = require("electron");

const repoRoot = path.resolve(__dirname, "..", "..");
const fixturePath = path.join(repoRoot, "test", "fixtures", "reference-browser", "index.html");
const preloadSource = path.join(repoRoot, "test", "fixtures", "reference-browser", "preload.ts");
const rendererEntry = path.join(repoRoot, "test", "fixtures", "reference-browser", "renderer.ts");
const rendererHtmlSource = path.join(repoRoot, "test", "fixtures", "reference-browser", "renderer.html");
const rendererStylesSource = path.join(repoRoot, "src", "renderer", "styles.css");
const addonPath = path.join(repoRoot, "native", "webview2-host", "build", "Release", "webview2_host.node");
const { isTrustedAppWindow } = require(path.join(repoRoot, "src", "main", "trusted-app-window.ts"));
const { ReferenceBrowserController } = require(path.join(repoRoot, "src", "main", "reference-browser.ts"));
const { registerReferenceBrowserIpc } = require(path.join(repoRoot, "src", "main", "reference-browser-ipc.ts"));
const { connectFixtureObservationDriver } = require("./reference-browser-playwright-driver.cjs");

function writeJson(stream, value) {
  fs.writeSync(stream.fd, `${JSON.stringify(value)}\n`, null, "utf8");
}

async function allocateLoopbackPort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("A fixture port is unavailable.");
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return address.port;
}

async function buildRendererHarnessFiles() {
  const artifactRoot = path.join(repoRoot, "test", "artifacts");
  fs.mkdirSync(artifactRoot, { recursive: true });
  const runDirectory = path.join(
    artifactRoot,
    `reference-browser-renderer-${new Date().toISOString().replace(/[-:.TZ]/g, "")}-${process.pid}`
  );
  fs.mkdirSync(runDirectory, { recursive: false });
  const preloadPath = path.join(runDirectory, "preload.cjs");
  const rendererPath = path.join(runDirectory, "renderer.js");
  const htmlPath = path.join(runDirectory, "renderer.html");
  const esbuild = require("esbuild");
  await esbuild.build({
    entryPoints: [preloadSource],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    external: ["electron"],
    outfile: preloadPath
  });
  await esbuild.build({
    entryPoints: [rendererEntry],
    bundle: true,
    platform: "browser",
    format: "iife",
    target: "chrome132",
    outfile: rendererPath
  });
  fs.copyFileSync(rendererHtmlSource, htmlPath);
  fs.copyFileSync(rendererStylesSource, path.join(runDirectory, "styles.css"));
  return { htmlPath, preloadPath };
}

async function run() {
  await app.whenReady();
  let phase = "harness-build";
  let window;
  let controller;
  let disposeIpc = () => undefined;
  let closing = false;
  let exitCode = 0;
  let externalRequestCount = 0;
  let loopbackDebugOperations = 0;
  let taskActive = true;
  let lastCloseResult = { kind: "closed" };
  const startedAt = Date.now();
  const debuggingPort = await allocateLoopbackPort();

  try {
    const { htmlPath, preloadPath } = await buildRendererHarnessFiles();
    const trustedUrl = pathToFileURL(htmlPath).href;
    window = new BrowserWindow({
      width: 900,
      height: 620,
      show: true,
      autoHideMenuBar: true,
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        devTools: false
      }
    });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event, url) => {
      if (url !== trustedUrl) event.preventDefault();
    });
    window.webContents.on("will-redirect", (event, url) => {
      if (url !== trustedUrl) event.preventDefault();
    });
    session.defaultSession.webRequest.onBeforeRequest(
      { urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] },
      (details, callback) => {
        externalRequestCount++;
        callback({ cancel: true });
      }
    );

    const fixtureContext = {
      projectFilePath: path.join(app.getPath("temp"), "demo-creator-synthetic-project", "demo.yaml"),
      projectVersion: "fixture-version-1",
      requestId: "fixture-request-1"
    };
    const fixtureTask = {
      taskId: crypto.randomUUID(),
      taskGeneration: 1,
      sessionId: crypto.randomUUID(),
      sessionGeneration: 1,
      isCurrent: () => taskActive,
      reevaluateCurrentViewport: async (png) => {
        if (!taskActive || !isPngViewport(png)) return "no-longer-valid";
        return "ready";
      }
    };
    controller = new ReferenceBrowserController({
      tempDirectory: app.getPath("temp"),
      fixtures: new Map([["synthetic-reference", fs.readFileSync(fixturePath, "utf8")]]),
      getContext: () => fixtureContext,
      getScaleFactor: (owner) => screen.getDisplayMatching(owner.getBounds()).scaleFactor,
      fixtureDebugging: { port: debuggingPort },
      fixtureTask,
      createFixtureObservationDriver: (binding) =>
        connectFixtureObservationDriver(binding, {
          onInvalid: binding.onInvalid,
          onLoopbackOperation: () => { loopbackDebugOperations++; }
        }),
      loadNativeAddon: () => require(addonPath),
      onCloseResult: (result) => {
        lastCloseResult = result;
        writeJson(process.stdout, {
          kind: "reference-browser-close",
          result: result.kind
        });
      }
    });
    disposeIpc = registerReferenceBrowserIpc({
      ipcMain: require("electron").ipcMain,
      controller,
      requireTrustedWindow: (event) => {
        if (closing || !window || window.isDestroyed() || !isTrustedAppWindow(event, window)) {
          throw new Error("This operation is only available to the fixture window.");
        }
        const currentUrl = window.webContents.getURL();
        const currentPath = path.resolve(fileURLToPath(currentUrl));
        const trustedPath = path.resolve(htmlPath);
        if (process.platform === "win32"
          ? currentPath.toLowerCase() !== trustedPath.toLowerCase()
          : currentPath !== trustedPath) {
          throw new Error("The fixture window is not available.");
        }
        return window;
      }
    });

    window.on("close", (event) => {
      event.preventDefault();
      if (closing) return;
      closing = true;
      phase = "close";
      void finish();
    });
    await window.loadURL(trustedUrl);
    phase = "renderer-ready";
    writeJson(process.stdout, {
      status: "fixture-harness-ready",
      loopbackDebugOperations,
      externalRequestCount,
      modelCalls: 0,
      sdkCalls: 0,
      artifactDirectory: path.dirname(preloadPath),
      elapsedMs: Date.now() - startedAt
    });
  } catch {
    writeJson(process.stderr, {
      status: "harness-failed",
      phase,
      loopbackDebugOperations,
      externalRequestCount,
      modelCalls: 0,
      sdkCalls: 0
    });
    exitCode = 1;
    if (controller) {
      const close = window ? controller.invalidate(window) : null;
      taskActive = false;
      try { await close; } catch { /* Keep the harness failure result. */ }
    }
    if (window && !window.isDestroyed()) window.destroy();
    disposeIpc();
    app.exit(exitCode);
  }

  async function finish() {
    const close = controller ? controller.invalidate(window) : null;
    taskActive = false;
    let closeResult = lastCloseResult;
    try {
      if (close) closeResult = await close;
    } catch {
      closeResult = { kind: "cleanup-pending" };
    }
    if (closeResult.kind !== "closed") exitCode = 3;
    disposeIpc();
    if (window && !window.isDestroyed()) {
      window.removeAllListeners("close");
      window.destroy();
    }
    writeJson(process.stdout, {
      status: closeResult.kind === "closed" ? "harness-closed" : "cleanup-pending",
      closeResult: closeResult.kind,
      loopbackDebugOperations,
      externalRequestCount,
      modelCalls: 0,
      sdkCalls: 0,
      elapsedMs: Date.now() - startedAt
    });
    app.exit(exitCode);
  }
}

function isPngViewport(bytes) {
  return bytes instanceof Uint8Array &&
    bytes.byteLength >= 24 &&
    bytes.byteLength <= 8 * 1024 * 1024 &&
    bytes[0] === 137 &&
    bytes[1] === 80 &&
    bytes[2] === 78 &&
    bytes[3] === 71 &&
    String.fromCharCode(...bytes.slice(12, 16)) === "IHDR" &&
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(16) > 0 &&
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(20) > 0;
}

run().catch(() => {
  writeJson(process.stderr, {
    status: "harness-start-failed",
    modelCalls: 0,
    sdkCalls: 0
  });
  app.exit(1);
});
