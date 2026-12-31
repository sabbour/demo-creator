const { app, BrowserWindow, protocol } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

async function run(window) {
  const root = process.env.PROTOTYPE_STAGE_TEST_ROOT;
  window.webContents.on("console-message", (details) => process.stderr.write(`CONSOLE:${JSON.stringify(details)}\n`));
  window.webContents.on("did-fail-load", (_event, code, description, url, isMainFrame, processId, routingId) => process.stderr.write(`LOAD:${JSON.stringify({code,description,url,isMainFrame,processId,routingId})}\n`));
  window.webContents.on("did-frame-navigate", (_event, url, code, status, isMainFrame, processId, routingId) => process.stderr.write(`DID:${JSON.stringify({url,code,status,isMainFrame,processId,routingId})}\n`));
  window.webContents.on("will-frame-navigate", (details) => process.stderr.write(`NAV:${JSON.stringify({ url: details.url, frame: details.frame?.url, initiator: details.initiator?.url, isMainFrame: details.isMainFrame })}\n`));
  await window.loadURL(pathToFileURL(path.join(root, "page.html")).href);
  if (process.env.PROTOTYPE_STAGE_TEST_WRONG === "1") {
    const failure = await window.webContents.executeJavaScript("globalThis.stageHost.ready.then(() => '', error => error.message)");
    process.stdout.write(`STAGE_WRONG:${failure}\n`);
    return;
  }
  await window.webContents.executeJavaScript("globalThis.stageHost.ready.then(() => true)");
  const frame = window.webContents.mainFrame.frames.find((item) => item.url.startsWith("prototype-stage:"));
  if (!frame) throw new Error("The isolated stage frame is missing.");
  const parent = (script) => window.webContents.executeJavaScript(script);
  const child = (script) => frame.executeJavaScript(script);
  const initial = await parent("globalThis.stageHost.getSnapshot()");
  const bridge = await child("typeof window.demoCreator");
  const network = await child(`fetch('http://127.0.0.1:${process.env.PROTOTYPE_STAGE_TEST_PORT}/probe').then(() => 'allowed', () => 'blocked')`);
  const popup = await child("window.open('https://example.invalid') === null");
  const rejected = await parent(`globalThis.stageHost.dispatch({interactionId:"name",input:"wrong screen"}).then(() => "", error => error.message)`);
  await child(`document.querySelector("button").disabled = true`);
  const failed = await parent(`globalThis.stageHost.dispatch({interactionId:"open"}).then(() => "", error => error.message)`);
  const afterFailed = await parent("globalThis.stageHost.getSnapshot()");
  await child(`document.querySelector("button").disabled = false`);
  const details = await parent(`globalThis.stageHost.dispatch({interactionId:"open"})`);
  const title = await child(`document.querySelector("h1")?.textContent`);
  const changed = await parent(`globalThis.stageHost.dispatch({interactionId:"name",input:"Northwind"})`);
  const retainedValue = changed.values?.name;
  const field = await child(`document.querySelector("input")?.value`);
  const output = await child(`document.querySelector("output")?.textContent`);
  await parent(`globalThis.stageHost.dispatch({interactionId:"other",input:"Second"})`);
  const second = await child(`document.querySelectorAll("input")[1]?.value`);
  const retained = await child(`document.querySelector("input")?.value`);
  await child(`document.querySelectorAll("input")[1].readOnly = true`);
  const readOnly = await parent(`globalThis.stageHost.dispatch({interactionId:"other",input:"Blocked"}).then(() => "", error => error.message)`);
  const readOnlySnapshot = await parent("globalThis.stageHost.getSnapshot()");
  await child(`document.querySelectorAll("input")[1].readOnly = false`);
  const badInput = await parent(`globalThis.stageHost.dispatch({interactionId:"name",input:42}).then(() => "", error => error.message)`);
  const selected = await parent(`globalThis.stageHost.dispatch({interactionId:"choice",input:"second"})`);
  const selectedValue = await child(`document.querySelector("select")?.value`);
  const final = await parent("globalThis.stageHost.getSnapshot()");
  await child(`document.addEventListener("demo-motion", ({ detail }) => {
    if (detail.phase === "press") window.pressedLink = document.elementFromPoint(detail.point.x, detail.point.y)?.closest("a")?.id;
  })`);
  const panel = async (label, labels, motion = false, style = "") => {
    const links = labels.map((text, index) => `<a id="link-${index}" href="#shared-route">${text}</a><br>`).join("");
    await child(`(() => {
      window.clicks = [];
      window.pressedLink = null;
      const root = document.getElementById("root");
      root.innerHTML = '<main data-prototype-screen="home"><section data-prototype-target="open" data-prototype-interaction="open" style="height:110px"></section></main>';
      const panel = root.querySelector("section");
      panel.innerHTML = ${JSON.stringify(links)};
      panel.style.cssText += ${JSON.stringify(style)};
      if (${JSON.stringify(label)} !== null) panel.dataset.prototypeClickLabel = ${JSON.stringify(label)};
      panel.onclick = event => {
        event.preventDefault();
        window.clicks.push(event.target.id);
        root.innerHTML = '<main data-prototype-screen="details">Details</main>';
      };
    })()`);
    const snapshot = await parent("globalThis.stageHost.getSnapshot()");
    const error = await parent(`globalThis.stageHost.dispatch({interactionId:"open",motion:${motion}}).then(() => "", error => error.message)`);
    return { ...snapshot.controls[0], error, ...await child("({clicks:window.clicks, pressedLink:window.pressedLink})") };
  };
  const links = ["First", "Open   details", "Other"];
  const rendered = {
    invalid: [await panel(null, links), await panel(null, ["Return"]), await panel("Missing", links),
      await panel("Open details", [...links, "Open details"]),
      await panel("Open details", [...links, 'Open details<span style="opacity:0"> suffix</span>'])],
    ordinary: await panel("Open details", links),
    motion: await panel("Open details", links, true, "display:contents"),
    single: await panel("Return", ["Return"], true),
    wrapped: await panel("Go back", ["Go<br>back"], true, "text-indent:180px"),
  };
  await child(`setTimeout(() => { location.href = 'http://127.0.0.1:${process.env.PROTOTYPE_STAGE_TEST_PORT}/navigation'; }, 0); true`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const afterNavigation = frame.url;
  await parent("globalThis.stageHost.close()");
  const result = { initial, bridge, network, popup, rejected, failed, afterFailed, details, title, changed, retainedValue, field, output, second, retained, readOnly, readOnlySnapshot, badInput, selected, selectedValue, final, rendered, afterNavigation };
  process.stdout.write(`STAGE_RESULT:${JSON.stringify(result)}\n`);
}

module.exports = run;
if (process.env.PROTOTYPE_STAGE_TEST_STANDALONE === "1") {
  const root = process.env.PROTOTYPE_STAGE_TEST_ROOT;
  const { registerPrototypeStageScheme, registerPrototypeStageProtocol, restrictPrototypeStageNavigation } =
    require(path.join(root, "main.cjs"));
  registerPrototypeStageScheme(protocol);
  app.whenReady().then(async () => {
    registerPrototypeStageProtocol(protocol, async (id) =>
      id === "fixture" ? fs.readFileSync(path.join(root, "frame.html"), "utf8") : undefined);
    const window = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true },
    });
    restrictPrototypeStageNavigation(window.webContents);
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    await run(window);
    window.close();
    app.exit(0);
  }).catch((error) => {
    process.stderr.write(String(error.stack || error));
    app.exit(1);
  });
}
