const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
require("tsx/cjs");
const { app, BrowserWindow, screen } = require("electron");
const { ReferenceBrowserController } = require("../../src/main/reference-browser.ts");
const { ProjectReferenceOwnerResolverV3 } = require("../../src/main/project-reference-owner.ts");
const addon = require("../../dist/native/webview2_host.node");
const root = process.env.PROJECT_RETURN_TEST_ROOT;
if (!root || !path.isAbsolute(root)) throw new Error("The test root must be an absolute path.");
fs.mkdirSync(root);
app.setPath("userData", path.join(root, "electron"));
const log = (entry) => fs.appendFileSync(path.join(root, "result.log"), JSON.stringify(entry) + "\n");

(async () => {
  let window;
  let controller;
  let code = 1;
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<!doctype html><title>Local page</title><p>Visible local fixture</p>");
  });
  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    await app.whenReady();
    window = new BrowserWindow({ show: true, width: 500, height: 400 });
    const projectDirectory = path.join(root, "project");
    fs.mkdirSync(projectDirectory);
    const projectPath = path.join(projectDirectory, "demo.yaml");
    fs.writeFileSync(projectPath, "id: local\n");
    const context = {
      filePath: projectPath,
      version: "a".repeat(64),
      project: { id: "local", references: [{ id: "page", kind: "webPage" }] }
    };
    const store = {
      getOpenProjectContext: () => context,
      assertCurrentVersion: async (version) => assert.equal(version, context.version)
    };
    const owners = new ProjectReferenceOwnerResolverV3(store);
    owners.associate(window, context);
    const url = `http://127.0.0.1:${server.address().port}/`;
    controller = new ReferenceBrowserController({
      tempDirectory: root,
      fixtures: new Map(),
      projectOwnerResolver: owners,
      openProjectReference: async () => url,
      getScaleFactor: (owner) => screen.getDisplayMatching(owner.getBounds()).scaleFactor,
      loadNativeAddon: () => ({
        ...addon,
        WebView2Host: class {
          constructor(...args) {
            const host = new addon.WebView2Host(...args);
            return new Proxy(host, {
              get(target, key) {
                const value = target[key];
                if (typeof value !== "function") return value;
                return (...args) => {
                  const result = value.apply(target, args);
                  if (key === "close") log({ phase: "host-close", result });
                  if (key === "waitForProcessExit") {
                    return Promise.resolve(result).then((exited) => {
                      log({ phase: "process-exit", exited });
                      return exited;
                    });
                  }
                  return result;
                };
              }
            });
          }
        }
      }),
      removeProfile: async (profile) => {
        try {
          await fs.promises.rm(profile, { recursive: true, force: false, maxRetries: 2, retryDelay: 200 });
          log({ phase: "profile-removed" });
        } catch (error) {
          log({ phase: "profile-remove", code: error.code, message: error.message });
          throw error;
        }
      }
    });
    const owner = await controller.projectOwner(window);
    const opened = await controller.openProjectReference(window, {
      protocolVersion: 3,
      referenceId: "page",
      expectedOwnerVersion: owner.projectVersion,
      expectedOwnerGeneration: owner.ownerGeneration
    });
    await controller.layout(window, opened.browserId, {
      x: 0, y: 0, width: 300, height: 220, sequence: 1, overlayEpoch: 0
    });
    const manual = await controller.stateV3(window, opened.browserId);
    assert.equal(manual.controlState, "manual");
    const returned = await controller.giveControlBack(window, opened.browserId, manual.controlEpoch);
    assert.equal(returned.kind, "ready");
    const idle = await controller.stateV3(window, opened.browserId);
    assert.equal(idle.controlState, "app");
    const taken = await controller.takeOver(window, opened.browserId, idle.controlEpoch);
    assert.equal(taken.kind, "ready");
    assert.equal((await controller.stateV3(window, opened.browserId)).controlState, "manual");
    const firstClose = await controller.close(window, opened.browserId);
    const closed = firstClose.kind === "cleanup-pending"
      ? await controller.close(window, opened.browserId)
      : firstClose;
    assert.deepEqual(closed, { kind: "closed" });
    log({ returned: idle.controlState, taken: "manual", firstClose: firstClose.kind, closed: closed.kind });
    code = 0;
  } catch (error) {
    log({ error: error.stack });
  } finally {
    if (controller) await controller.dispose();
    if (window && !window.isDestroyed()) window.close();
    server.close();
    app.exit(code);
  }
})().catch((error) => { log({ error: error.stack }); app.exit(1); });
