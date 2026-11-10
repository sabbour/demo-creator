const { app, BrowserWindow } = require("electron");
const { strict: assert } = require("node:assert");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const net = require("node:net");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const addon = require("../dist/native/webview2_host.node");
const root = process.env.BROWSER_EXIT_TEST_ROOT;
if (!root || !path.isAbsolute(root)) throw new Error("BROWSER_EXIT_TEST_ROOT must name a new absolute directory.");
fs.mkdirSync(root);
app.setPath("userData", path.join(root, "electron"));
const log = (value) => fs.appendFileSync(path.join(root, "result.log"), JSON.stringify(value) + "\n");

(async () => {
  let host;
  let window;
  let exited = false;
  let code = 1;
  const listener = net.createServer();
  await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  try {
    await app.whenReady();
    window = new BrowserWindow({ show: false });
    const profile = path.join(root, "profile");
    fs.mkdirSync(profile);
    host = new addon.WebView2Host(window.getNativeWindowHandle(), profile, { fixtureDebugging: { port } });
    await host.init();
    const identity = await host.fixtureDebugIdentity();
    assert.ok(Number.isInteger(identity.processId) && identity.processId > 0);
    assert.equal(await host.waitForProcessExit(0), false);
    execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      `Stop-Process -Id ${identity.processId} -Force -ErrorAction Stop`], { stdio: "ignore" });
    exited = await host.waitForProcessExit(5000);
    assert.equal(exited, true, "The owned browser exit must be observed before host close");
    assert.equal(await host.waitForProcessExit(0), true);
    log({ phase: "exit-before-close", observed: exited, retry: true });
    const closed = host.close();
    assert.equal(await host.waitForProcessExit(0), true);
    log({ phase: "close-after-exit", closed, retainedExit: true });
    code = 0;
  } catch (error) {
    log({ phase: "failure", stack: error.stack });
  } finally {
    if (host) {
      try { host.close(); } catch {}
    }
    if (window && !window.isDestroyed()) window.close();
    if (exited) await fsp.rm(path.join(root, "profile"), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    app.exit(code);
  }
})().catch((error) => { log({ phase: "failure", stack: error.stack }); app.exit(1); });
