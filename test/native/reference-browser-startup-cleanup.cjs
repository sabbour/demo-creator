const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const { tmpdir } = require("node:os");
const path = require("node:path");
require("tsx/cjs");
const { app, BrowserWindow } = require("electron");
const { ReferenceBrowserController } = require("../../src/main/reference-browser.ts");
const { PackCreatorBrowserOwnerRegistry } = require("../../src/main/pack-creator-owner.ts");

const root = fs.mkdtempSync(path.join(tmpdir(), "browser-startup-cleanup-"));
app.setPath("userData", path.join(root, "electron"));
const addon = require("../../native/webview2-host/build/Release/webview2_host.node");
const rejectBeforeProcess = process.argv.includes("--reject-before-process");
const log = (entry) => {
  const line = JSON.stringify(entry) + "\n";
  fs.appendFileSync(path.join(root, "result.log"), line);
  fs.writeSync(1, line);
};

async function allocatePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function run() {
  let window;
  let controller;
  let exitCode = 1;
  try {
    await app.whenReady();
    window = new BrowserWindow({ width: 500, height: 400, show: false });
    const workspace = path.join(root, "workspace");
    fs.mkdirSync(workspace);
    const owners = new PackCreatorBrowserOwnerRegistry();
    const binding = owners.bind(window, "startup-cleanup", 1, workspace);
    let rejectNext = rejectBeforeProcess;
    controller = new ReferenceBrowserController({
      tempDirectory: root,
      fixtures: new Map(),
      packOwners: owners,
      getScaleFactor: () => 1,
      allocateAgentControlPort: allocatePort,
      onDiagnostic: ({ phase, step, hresult }) => log({ phase, step, hresult }),
      onCleanupPending: () => log({ phase: "cleanup-pending" }),
      removeProfile: async (profile) => {
        await fs.promises.rm(profile, { recursive: true, force: false, maxRetries: 5 });
        log({ phase: "profile-removed" });
      },
      loadNativeAddon: () => ({
        ...addon,
        WebView2Host: class {
          constructor(...args) {
            if (rejectNext) {
              rejectNext = false;
              args[0] = Buffer.alloc(8);
              args[0].writeBigUInt64LE(1n);
            }
            const host = new addon.WebView2Host(...args);
            return new Proxy(host, {
              get(target, key) {
                const method = target[key];
                if (typeof method !== "function") return method;
                return (...values) => {
                  const result = method.apply(target, values);
                  if (key === "close") log({ phase: "native-close", result });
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
      })
    });
    const finishClose = controller.finishClose.bind(controller);
    controller.finishClose = async (session) => {
      const result = await finishClose(session);
      log({
        phase: "finish-close",
        result: result.kind,
        profileAllocationUncertain: session.profileAllocationUncertain,
        closeAcknowledged: session.hostCloseAcknowledged,
        processExited: session.hostProcessExited,
        driverPresent: session.driver !== null,
        driverCreationPending: session.driverCreation !== null
      });
      return result;
    };
    const input = {
      kind: "pack",
      expectedRevision: binding.revision,
      expectedOwnerGeneration: binding.ownerGeneration
    };
    if (rejectBeforeProcess) {
      await assert.rejects(controller.openOwned(window, input), /initialization-failed/);
      assert.deepEqual(controller.listPendingCleanup(window), []);
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const opened = await controller.openOwned(window, input);
      assert.equal(opened.kind, "ready");
      assert.deepEqual(await controller.close(window, opened.browserId), { kind: "closed" });
    }
    log({ ok: true, rejectBeforeProcess });
    exitCode = 0;
  } catch (error) {
    log({ error: error.message });
  } finally {
    if (controller) await controller.dispose();
    if (window && !window.isDestroyed()) window.destroy();
    app.exit(exitCode);
  }
}

void run().catch((error) => { log({ error: error.message }); app.exit(1); });
