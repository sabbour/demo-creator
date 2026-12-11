const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { tmpdir } = require("node:os");
const { promisify } = require("node:util");
require("tsx/cjs");
const { app, BrowserWindow, screen } = require("electron");
const { ReferenceBrowserController } = require("../../src/main/reference-browser.ts");

const exec = promisify(execFile);
const root = path.resolve(__dirname, "../..");
const runtime = fs.mkdtempSync(path.join(tmpdir(), "demo-creator-composition-"));
fs.mkdirSync(path.join(runtime, "electron"), { recursive: true });
app.setPath("userData", path.join(runtime, "electron"));
app.commandLine.appendSwitch("disable-background-networking");
const fixture = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>html,body{margin:0;height:100%;background:#ff00ff}</style>`;
const delay = () => new Promise((resolve) => setTimeout(resolve, 1200));

async function probe(window, points, lowerHost = false) {
  const scale = screen.getDisplayMatching(window.getBounds()).scaleFactor;
  const bounds = window.getBounds();
  const content = window.getContentBounds();
  const coords = points.map(([x, y]) =>
    `${Math.round((content.x - bounds.x + x) * scale)},${Math.round((content.y - bounds.y + y) * scale)}`
  ).join(";");
  const { stdout } = await exec("powershell.exe", [
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
    path.join(__dirname, "reference-browser-composition-probe.ps1"),
    "-Hwnd", window.getNativeWindowHandle().readBigUInt64LE().toString(),
    "-Points", coords, ...(lowerHost ? ["-LowerHost"] : [])
  ], { timeout: 30000, windowsHide: true });
  return JSON.parse(stdout);
}

async function run() {
  await app.whenReady();
  let window;
  let controller;
  let browserId;
  let nativeHost;
  try {
    window = new BrowserWindow({
      width: 800, height: 600, show: true, titleBarStyle: "hidden",
      backgroundColor: "#f4f6f8",
      webPreferences: { contextIsolation: true, sandbox: true }
    });
    await window.loadURL("data:text/html,<body style='background:%2300ff00'></body>");
    controller = new ReferenceBrowserController({
      tempDirectory: runtime,
      fixtures: new Map([["synthetic-reference", fixture]]),
      getContext: () => ({
        projectFilePath: path.join(runtime, "synthetic", "demo.yaml"),
        projectVersion: "fixture-v1", requestId: "composition"
      }),
      getScaleFactor: (owner) => screen.getDisplayMatching(owner.getBounds()).scaleFactor,
      loadNativeAddon: () => {
        const addon = require(process.env.REFERENCE_BROWSER_NATIVE_ADDON ||
          path.join(root, "native", "webview2-host", "build", "Release", "webview2_host.node"));
        return {
          ...addon,
          WebView2Host: class {
            constructor(...args) {
              nativeHost = new addon.WebView2Host(...args);
              return nativeHost;
            }
          }
        };
      }
    });
    const opened = await controller.open(window, "synthetic-reference");
    assert.equal(opened.kind, "ready");
    browserId = opened.browserId;
    const points = [[150, 140], [400, 140]];
    const initial = { x: 80, y: 80, width: 200, height: 160, sequence: 1, overlayEpoch: 0 };
    const before = await probe(window, points);
    await controller.layout(window, browserId, initial);
    await delay();
    const shown = await probe(window, points);
    assert.equal(shown.visible, true);
    assert.ok(shown.children.includes("Intermediate D3D Window"), JSON.stringify(shown));
    assert.equal(shown.hostAboveD3D, true, JSON.stringify(shown));
    assert.equal(shown.colors[0], "#FF00FF");
    assert.notEqual(shown.colors[1], "#FF00FF");
    assert.equal(shown.foreground, before.foreground, "show must not activate a window");
    assert.equal(shown.focus, before.focus, "show must not change focus");

    const lowered = await probe(window, points, true);
    assert.equal(lowered.hostAboveD3D, false, JSON.stringify(lowered));
    const scale = screen.getDisplayMatching(window.getBounds()).scaleFactor;
    assert.equal(nativeHost.setBounds(
      ...[initial.x, initial.y, initial.width, initial.height].map((value) => Math.round(value * scale))
    ), true);
    await delay();
    const raisedByResize = await probe(window, points);
    assert.equal(raisedByResize.hostAboveD3D, true, JSON.stringify(raisedByResize));
    assert.equal(raisedByResize.colors[0], "#FF00FF");
    assert.equal(raisedByResize.foreground, lowered.foreground);
    assert.equal(raisedByResize.focus, lowered.focus);
    await controller.layout(window, browserId, {
      x: 320, y: 80, width: 240, height: 160, sequence: 2, overlayEpoch: 0
    });
    await delay();
    const resized = await probe(window, points);
    assert.equal(resized.visible, true);
    assert.equal(resized.hostAboveD3D, true, JSON.stringify(resized));
    assert.notEqual(resized.colors[0], "#FF00FF");
    assert.equal(resized.colors[1], "#FF00FF");
    assert.equal(resized.foreground, shown.foreground, "resize must not activate a window");
    assert.equal(resized.focus, shown.focus, "resize must not change focus");

    const hidden = await controller.hideForOverlay(window, browserId, 0);
    assert.equal(hidden.visible, false);
    await assert.rejects(controller.focus(window, browserId), /cannot receive focus/);
    await controller.layout(window, browserId, {
      ...initial, sequence: 3, overlayEpoch: 1
    });
    await delay();
    const occluded = await probe(window, points);
    assert.equal(occluded.visible, false);
    assert.notEqual(occluded.colors[0], "#FF00FF");
    assert.notEqual(occluded.colors[1], "#FF00FF");
    await controller.releaseOverlay(window, browserId, 1);
    await controller.layout(window, browserId, {
      ...initial, sequence: 4, overlayEpoch: 2
    });
    await delay();
    const restored = await probe(window, points);
    assert.equal(restored.visible, true);
    assert.equal(restored.hostAboveD3D, true, JSON.stringify(restored));
    assert.equal(restored.colors[0], "#FF00FF");
    console.log("PASS: PrintWindow composition, resize, overlay hiding, and non-activation");
  } finally {
    if (browserId) assert.equal((await controller.close(window, browserId)).kind, "closed");
    if (window && !window.isDestroyed()) window.destroy();
    fs.rmSync(runtime, { recursive: true, force: true, maxRetries: 5 });
    app.quit();
  }
}

run().catch((error) => {
  console.error(error);
  app.exit(1);
});
