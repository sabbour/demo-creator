const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { tmpdir } = require("node:os");
require("tsx/cjs");
const { app, BrowserWindow, nativeImage, screen } = require("electron");
const { ReferenceBrowserController } = require("../../src/main/reference-browser.ts");
const { ProjectReferenceOwnerResolverV3 } = require("../../src/main/project-reference-owner.ts");
const { ProjectStore } = require("../../src/main/project-store.ts");
const { ResourceService } = require("../../src/main/resource-service.ts");
const { sampleProject } = require("../helpers.ts");

const root = fs.mkdtempSync(path.join(tmpdir(), "native-project-check-"));
app.setPath("userData", path.join(root, "electron-state"));
app.setPath("temp", root);

async function main() {
  const projectDirectory = path.join(root, `project-${process.pid}`);
  fs.mkdirSync(projectDirectory);
  fs.mkdirSync(path.join(root, "profiles"), { recursive: true });
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<!doctype html><title>Local fixture</title><p>Screenshot fixture</p>");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const url = `http://127.0.0.1:${address.port}/`;
  const project = sampleProject();
  project.references.push({ id: "site", kind: "webPage", uri: url });
  const store = new ProjectStore();
  const created = await store.create(projectDirectory, project);
  const resolver = new ProjectReferenceOwnerResolverV3(store);
  const window = new BrowserWindow({ width: 720, height: 520, frame: false, show: true });
  resolver.associate(window, store.getOpenProjectContext());
  const controller = new ReferenceBrowserController({
    tempDirectory: path.join(root, "profiles"),
    fixtures: new Map(),
    getContext: () => null,
    projectOwnerResolver: resolver,
    openProjectReference: id => store.openReference(id),
    getScaleFactor: owner => screen.getDisplayMatching(owner.getBounds()).scaleFactor,
    createProfile: async () => {
      const profile = path.join(root, "profiles", `profile-${process.pid}`);
      fs.mkdirSync(profile);
      return profile;
    },
    removeProfile: async () => {},
    loadNativeAddon: () => require("../../native/webview2-host/build/Release/webview2_host.node")
  });
  store.onDidChange(change => {
    if (change.kind !== "saved" || !controller.projectSaved(window, change.context)) {
      resolver.associate(window, change.kind === "closed" ? null : change.context);
    }
  });
  const resources = new ResourceService(store, {}, {
    abortCurrentRequest: () => { throw new Error("No model request is allowed."); }
  });
  let browserId;
  try {
    const owner = await controller.projectOwner(window);
    const opened = await controller.openProjectReference(window, {
      protocolVersion: 3, referenceId: "site",
      expectedOwnerVersion: owner.projectVersion, expectedOwnerGeneration: owner.ownerGeneration
    });
    assert.equal(opened.kind, "ready");
    browserId = opened.browserId;
    const [width, height] = window.getContentSize();
    await controller.layout(window, opened.browserId, {
      x: 0, y: 0, width, height, sequence: 1, overlayEpoch: 0
    });
    const shot = await controller.captureLocal(window, opened.browserId);
    const saved = Buffer.from(shot.png);
    assert.equal(nativeImage.createFromBuffer(saved).isEmpty(), false);
    const batch = await resources.acquire(created.snapshot.version, [{ type: "image", bytes: saved }]);
    assert.equal(batch.failures.length, 0);
    assert.equal(batch.references.length, 1);
    project.references.push(...batch.references);
    const result = await store.save(project, created.snapshot.version);
    assert.equal((await controller.projectOwner(window)).projectVersion, result.version);
    assert.equal((await controller.stateV3(window, browserId)).kind, "ready");
    assert.deepEqual(fs.readFileSync(path.join(projectDirectory, batch.references[0].uri)), saved);
    await controller.navigateReference(window, opened.browserId, `${url}next`);
    assert.deepEqual(Buffer.from(shot.png), saved);
    const retry = await controller.captureLocal(window, opened.browserId);
    assert.equal(nativeImage.createFromBuffer(Buffer.from(retry.png)).isEmpty(), false);
    await new Promise(resolve => setTimeout(resolve, 1000));
    let closed = await controller.close(window, browserId);
    if (closed.kind === "cleanup-pending") {
      await new Promise(resolve => setTimeout(resolve, 2000));
      closed = await controller.retryCleanup(window, browserId);
    }
    assert.equal(closed.kind, "closed");
    console.log(JSON.stringify({ status: "passed", bytes: saved.length, width: shot.pixelWidth, height: shot.pixelHeight, closed: true }));
  } finally {
    await controller.dispose();
    window.destroy();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
}

app.whenReady().then(main).then(() => app.exit(0), error => {
  console.error(error);
  app.exit(1);
});
