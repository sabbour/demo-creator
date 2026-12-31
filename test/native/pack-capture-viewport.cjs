const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
require("tsx/cjs");
const { app, BrowserWindow, nativeImage, screen } = require("electron");

const root = path.resolve(__dirname, "..", "..");
const addon = require(path.join(root, "native", "webview2-host", "build", "Release", "webview2_host.node"));
const { BrowserAgentControl } = require(path.join(root, "src", "main", "browser-agent-control.ts"));
const { ReferenceBrowserController } = require(path.join(root, "src", "main", "reference-browser.ts"));
const { PackCreatorBrowserOwnerRegistry } = require(path.join(root, "src", "main", "pack-creator-owner.ts"));
const { browserPageArea, fitBrowserViewport } = require(path.join(root, "src", "renderer", "reference-browser-layout.ts"));

function port() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const value = server.address().port;
      server.close(() => resolve(value));
    });
  });
}

function browserPage(control) {
  return control.currentPage(control.generation, control.browserId, control.activeTabId).page;
}

async function size(control) {
  return browserPage(control).evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
}

async function waitFor(check, label) {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`${label} did not settle.`);
}

async function run() {
  await app.whenReady();
  const server = http.createServer((request, response) => {
    const second = request.url === "/second";
    response.setHeader("content-type", "text/html");
    response.end(`<!doctype html><title>${second ? "Second" : "First"}</title>
      <style>html,body{margin:0;min-height:100%;background:rgb(${second ? "0,64,192" : "192,32,0"})}</style>
      <h1>${second ? "Second target" : "First target"}</h1>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const rootUrl = `http://127.0.0.1:${server.address().port}`;
  const window = new BrowserWindow({ width: 1200, height: 800, show: true });
  const profileRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pack-capture-viewport-"));
  const registry = new PackCreatorBrowserOwnerRegistry();
  const binding = registry.bind(window, "pack-viewport-fixture", 1);
  const owner = { kind: "pack", id: binding.workspaceId, generation: binding.ownerGeneration };
  const controller = new ReferenceBrowserController({
    tempDirectory: profileRoot,
    fixtures: new Map([["synthetic-reference", "<!doctype html>"]]),
    packOwners: registry,
    loadNativeAddon: () => addon,
    allocateAgentControlPort: port,
    getScaleFactor: (target) => screen.getDisplayMatching(target.getBounds()).scaleFactor,
    createCaptureImage: (png) => nativeImage.createFromBuffer(Buffer.from(png), { scaleFactor: 1 }),
  });
  let control;
  let code = 0;
  try {
    const monitorScale = screen.getDisplayMatching(window.getBounds()).scaleFactor;
    const open = (additional = false) => (additional ? controller.openAdditionalOwned : controller.openOwned)
      .call(controller, window, {
        kind: "pack",
        expectedRevision: binding.revision,
        expectedOwnerGeneration: binding.ownerGeneration,
      });
    const first = await open();
    assert.equal(first.kind, "ready");
    await controller.navigateReference(window, first.browserId, `${rootUrl}/first`);
    const second = await open(true);
    assert.equal(second.kind, "ready");
    await controller.navigateReference(window, second.browserId, `${rootUrl}/second`);
    control = new BrowserAgentControl({
      getTarget: (id) => controller.ownedControlTarget(window, id),
      getTargetUrl: (id) => controller.ownedControlTargetAddress(window, id),
      isTargetVisible: (id) => controller.ownedControlTargetVisible(window, id),
      isTargetNavigationPending: (id) => controller.ownedControlTargetNavigationPending(window, id),
      getOwnerToken: () => owner,
      onStateChanged: () => {},
      onViewportChanged: (id, viewport) => controller.viewportChanged(window, id, viewport),
      switchTarget: async (id) => { await controller.switchOwnedTab(window, id); },
      isSessionBackgroundEligible: (id) => controller.isPackBackgroundEligibleById(window, id),
    });
    control.approvePackOrigin(`${rootUrl}/first`);
    control.approvePackOrigin(`${rootUrl}/second`);
    await control.attachTarget(controller.ownedControlTarget(window, first.browserId), false);
    const firstTab = control.activeTabId;
    await control.attachTarget(controller.ownedControlTarget(window, second.browserId), true);
    const secondTab = control.activeTabId;
    await control.selectTab(firstTab);
    await control.selectTab(secondTab);
    assert.equal(control.browserId, second.browserId);
    await waitFor(async () => (await browserPage(control).title()) === "Second", "selected target navigation");

    let sequence = 0;
    const preset = { width: 1280, height: 800 };
    const layout = (id, pane, zoom) => controller.layout(window, id, {
      ...pane, ...(zoom ? { zoom } : {}), sequence: ++sequence, overlayEpoch: 0,
    });
    const visiblePane = { x: 20, y: 20, width: 960, height: 600 };
    const fitted = fitBrowserViewport(browserPageArea(visiblePane), preset, monitorScale);
    await layout(second.browserId, fitted, fitted.scale);
    const native = () => controller.sessions.get(second.browserId);
    native().host.setBounds(0, 0, Math.round(1280 * monitorScale), Math.round(800 * monitorScale));
    native().host.setZoomFactor(0.625);
    let failingSize;
    await waitFor(async () => {
      failingSize = await size(control);
      return failingSize.width === 2048;
    }, "native 0.625 zoom fixture");
    assert.deepEqual(failingSize, { width: 2048, height: 1280 });

    const profile = { profileId: "desktop-100", width: 1280, height: 800, uiScale: 100 };
    const restore = await control.applyCaptureProfile(profile);
    assert.deepEqual(await size(control), preset);
    const capture = await controller.capturePackEvidence(window, second.browserId);
    const image = nativeImage.createFromBuffer(Buffer.from(capture.png), { scaleFactor: 1 });
    const bitmap = image.toBitmap();
    assert.ok(bitmap[0] > 170 && bitmap[1] >= 50 && bitmap[1] <= 80 && bitmap[2] < 20,
      `The selected second target was not captured: ${[...bitmap.subarray(0, 4)]}`);
    assert.ok(capture.pixelWidth > 0 && capture.pixelHeight > 0);

    const shrunk = { x: 20, y: 20, width: 864, height: 540 };
    const shrunkFit = fitBrowserViewport(browserPageArea(shrunk), preset, monitorScale);
    await layout(second.browserId, shrunkFit, shrunkFit.scale);
    await waitFor(async () => {
      const current = await size(control);
      return current.width === 1280 && current.height === 800;
    }, "shrinking native capture viewport");
    assert.deepEqual(await size(control), preset);

    await layout(second.browserId, { x: 0, y: 0, width: 0, height: 0 });
    await waitFor(async () => {
      const current = await size(control);
      return current.width === 1280 && current.height === 800;
    }, "hidden native capture viewport");
    assert.deepEqual(await size(control), preset);
    await restore();
    assert.equal(native().bounds.width, Math.round(shrunkFit.width * monitorScale),
      "Hidden capture restore leaked temporary native bounds.");
    assert.equal(native().bounds.height, Math.round(shrunkFit.height * monitorScale),
      "Hidden capture restore leaked temporary native height.");
    assert.equal(native().lastVisibleZoom, shrunkFit.scale,
      "Hidden capture restore leaked temporary native zoom.");
    await layout(second.browserId, fitted, fitted.scale);
    native().host.setZoomFactor(0.625);
    await browserPage(control).setViewportSize({ width: 1280, height: 800 });
    let stickySize;
    await waitFor(async () => {
      stickySize = await size(control);
      return stickySize.width === 2048;
    }, "sticky CDP viewport fixture").catch((error) => {
      throw new Error(`${error.message} Last size: ${JSON.stringify(stickySize)}`);
    });
    await layout(second.browserId, { x: 0, y: 0, width: 0, height: 0 });
    const secondRestore = await control.applyCaptureProfile(profile);
    assert.deepEqual(await size(control), preset);
    await layout(second.browserId, fitted, fitted.scale);
    await waitFor(async () => {
      const current = await size(control);
      return current.width === 1280 && current.height === 800;
    }, "restored visible native capture viewport");
    await secondRestore();
    assert.deepEqual(native().lastLayout, { ...fitted, zoom: fitted.scale, sequence, overlayEpoch: 0 });
    assert.equal(native().lastVisibleZoom, fitted.scale);
    assert.equal(native().bounds.width, Math.round(fitted.width * monitorScale));
    assert.equal(native().bounds.height, Math.round(fitted.height * monitorScale));
    await waitFor(async () => {
      const current = await size(control);
      return current.width === 1280 && current.height === 800;
    }, "restored original pane viewport");
    const restored = await size(control);
    assert.deepEqual(restored, preset);
    console.log(JSON.stringify({ monitorScale, restored, target: "second", captured: [capture.pixelWidth, capture.pixelHeight] }));
  } catch (error) {
    code = 1;
    console.error(error);
  } finally {
    await control?.stop();
    await controller.dispose();
    server.close();
    window.destroy();
    fs.rmSync(profileRoot, { recursive: true, force: true, maxRetries: 5 });
    app.exit(code);
  }
}

void run().catch((error) => { console.error(error); app.exit(1); });
