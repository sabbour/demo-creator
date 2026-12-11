// Live check: the chat agent controls a real WebView2 page through Playwright.
// Run: npx electron test\native\browser-agent-control-harness.cjs
const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
require("tsx/cjs");
const { app, BrowserWindow } = require("electron");

const repoRoot = path.resolve(__dirname, "..", "..");
const addon = require(path.join(repoRoot, "native", "webview2-host", "build", "Release", "webview2_host.node"));
const { BrowserAgentControl } = require(path.join(repoRoot, "src", "main", "browser-agent-control.ts"));

const pageHtml = `<!doctype html><title>Agent test</title>
<h1 id="status">Waiting</h1>
<label>Name <input id="name"></label>
<button onclick="document.getElementById('status').textContent='Hello ' + document.getElementById('name').value">Greet</button>
<a href="/second">Second page</a>`;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function run() {
  await app.whenReady();
  const server = http.createServer((request, response) => {
    response.setHeader("content-type", "text/html");
    response.end(request.url === "/second" ? "<title>Second</title><h1>Second page</h1>" : pageHtml);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const siteUrl = `http://127.0.0.1:${server.address().port}/`;
  const otherServer = http.createServer((_request, response) => {
    response.setHeader("content-type", "text/html");
    response.end("<title>Other origin</title><h1>Other origin</h1>");
  });
  await new Promise((resolve) => otherServer.listen(0, "127.0.0.1", resolve));
  const otherUrl = `http://127.0.0.1:${otherServer.address().port}/`;
  const window = new BrowserWindow({ width: 800, height: 600, show: true });
  for (const [options, enabled] of [
    [undefined, false],
    [{ fixtureDebugging: { port: await freePort() } }, false],
    [{ authorReference: true }, true]
  ]) {
    const modeProfile = fs.mkdtempSync(path.join(tmpdir(), "browser-sso-profile-"));
    const modeHost = options
      ? new addon.WebView2Host(window.getNativeWindowHandle(), modeProfile, options)
      : new addon.WebView2Host(window.getNativeWindowHandle(), modeProfile);
    const diagnostics = [];
    modeHost.onDiagnostic((event) => diagnostics.push(event));
    try {
      await modeHost.init();
      assert.equal(await modeHost.waitForProcessExit(0), false);
      assert.ok(diagnostics.some((event) =>
        event.step === `os-account-sso-${enabled ? "enabled" : "disabled"}` &&
        event.hresult === "0x00000000"));
    } finally {
      modeHost.close();
      assert.equal(await modeHost.waitForProcessExit(5000), true);
      fs.rmSync(modeProfile, { recursive: true, force: true, maxRetries: 5 });
    }
  }
  const profile = fs.mkdtempSync(path.join(tmpdir(), "browser-agent-control-profile-"));
  const port = await freePort();
  const host = new addon.WebView2Host(window.getNativeWindowHandle(), profile,
    { authorReference: true, agentControlPort: port });
  let exitCode = 0;
  const diagnostics = [];
  host.onDiagnostic((event) => diagnostics.push(event));
  try {
    await host.init();
    assert.equal(await host.waitForProcessExit(0), false);
    assert.ok(diagnostics.some((event) =>
      event.step === "os-account-sso-enabled" && event.hresult === "0x00000000"));
    host.setBounds(0, 0, 800, 600);
    host.setVisible(true);
    await host.loadReferenceUrl(siteUrl);

    const states = [];
    const control = new BrowserAgentControl({
      getTarget: () => ({ browserId: "live", port }),
      onStateChanged: (state) => states.push(state)
    });
    assert.deepEqual(control.tools(), []);
    await control.share("live", true);
    const tools = Object.fromEntries(control.tools().map((tool) => [tool.name, tool]));
    const call = (name, args = {}) => tools[name].handler(args, {});

    const snapshot = await call("browser_snapshot");
    assert.match(snapshot, /heading "Waiting"/u);
    await call("browser_type", { target: "#name", text: "Ada" });
    await call("browser_click", { target: 'role=button[name="Greet"]' });
    assert.match(await call("browser_snapshot"), /heading "Hello Ada"/u);
    await call("browser_click", { target: "text=Second page" });
    assert.match(await call("browser_snapshot"), /heading "Second page"/u);
    await call("browser_navigate", { url: otherUrl });
    assert.match(await call("browser_snapshot"), /heading "Other origin"/u);
    assert.equal(control.state().sharing, true);
    await call("browser_navigate", { url: siteUrl });
    assert.match(await call("browser_snapshot"), /heading "Waiting"/u);
    const blocked = await call("browser_navigate", { url: "file:///C:/Windows/win.ini" });
    assert.equal(blocked.resultType, "failure");

    await control.share("live", false);
    assert.deepEqual(control.tools(), []);
    assert.equal(host.state().closed ?? false, false);
    assert.equal(host.currentUri(), siteUrl);
    console.log(JSON.stringify({
      ok: true, finalUrl: host.currentUri(), stateEvents: states.length,
      osAccountSso: { fixture: false, fixtureDebugging: false, author: true, authorWithAgentControl: true }
    }));
  } catch (error) {
    exitCode = 1;
    console.error(error);
  } finally {
    host.close();
    assert.equal(await host.waitForProcessExit(5000), true);
    server.close();
    otherServer.close();
    window.destroy();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    app.exit(exitCode);
  }
}

void run().catch((error) => {
  console.error(error);
  app.exit(1);
});
