const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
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
const { ProjectStore } = require(path.join(repoRoot, "src", "main", "project-store.ts"));
const { ProjectReferenceOwnerResolverV3 } = require(path.join(repoRoot, "src", "main", "project-reference-owner.ts"));
const { sampleProject } = require(path.join(repoRoot, "test", "helpers.ts"));
const { connectFixtureObservationDriver } = require("./reference-browser-playwright-driver.cjs");
const windowDestroyMode = process.argv.includes("--self-test-window-destroy");
const selfTestMode = process.argv.includes("--self-test-handoff") || windowDestroyMode;
const selfTestStepDeadlineMs = 10_000;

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

async function startSavedPageFixture() {
  const state = { mutateRequested: false, mutation: null, requestCount: 0 };
  const crossOriginServer = http.createServer((request, response) => {
    if (request.method !== "GET" || new URL(request.url, "http://127.0.0.1").pathname !== "/frame") {
      response.writeHead(404);
      response.end();
      return;
    }
    response.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'"
    });
    response.end("<!doctype html><html><body><p>Cross-origin text must stay out.</p></body></html>");
  });
  await new Promise((resolve, reject) => {
    crossOriginServer.once("error", reject);
    crossOriginServer.listen(0, "127.0.0.1", resolve);
  });
  const crossOriginAddress = crossOriginServer.address();
  if (!crossOriginAddress || typeof crossOriginAddress === "string") {
    throw new Error("A cross-origin fixture port is unavailable.");
  }
  const crossOriginUrl = `http://127.0.0.1:${crossOriginAddress.port}/frame`;
  const html = `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-src 'self' ${new URL(crossOriginUrl).origin}">
<title></title>
<style>
html, body { min-height: 2400px; margin: 0; font: 20px sans-serif; }
#animated { display: inline-block; }
#animated.running { animation: shift 1s infinite alternate; }
iframe { width: 320px; height: 100px; border: 0; }
@keyframes shift { from { transform: translateX(0); } to { transform: translateX(40px); } }
</style></head><body>
<main><p id="baseline">Synthetic page baseline for the sealed snapshot.</p>
<p id="animated">CSS animation target.</p><p id="mutable">DOM before mutation.</p>
<iframe title="Same-origin fixture" src="/same-origin-frame"></iframe>
<iframe title="Cross-origin fixture" src="${crossOriginUrl}"></iframe></main>
<script>
let complete = false;
setInterval(async () => {
  if (complete) return;
  try {
    const command = await fetch("/command", { cache: "no-store" }).then((response) => response.json());
    if (!command.mutate) return;
    window.scrollTo(0, 900);
    document.getElementById("animated").classList.add("running");
    document.getElementById("mutable").textContent = "DOM after mutation.";
    complete = true;
    await fetch("/mutated", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        scrollY: window.scrollY,
        animationName: getComputedStyle(document.getElementById("animated")).animationName,
        text: document.getElementById("mutable").textContent
      })
    });
  } catch {}
}, 100);
</script></body></html>`;
  const server = http.createServer((request, response) => {
    state.requestCount++;
    const pathname = new URL(request.url, "http://127.0.0.1").pathname;
    response.setHeader("cache-control", "no-store");
    if (request.method === "GET" && pathname === "/m1d-c3") {
      response.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-src 'self' ${new URL(crossOriginUrl).origin}`
      });
      response.end(html);
    } else if (request.method === "GET" && pathname === "/same-origin-frame") {
      response.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'"
      });
      response.end("<!doctype html><html><body><p>Same-origin frame text is visible.</p></body></html>");
    } else if (request.method === "GET" && pathname === "/command") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ mutate: state.mutateRequested && !state.mutation }));
    } else if (request.method === "POST" && pathname === "/mutated") {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk) => {
        body += chunk;
        if (body.length > 4096) request.destroy();
      });
      request.on("end", () => {
        try { state.mutation = JSON.parse(body); } catch { state.mutation = { invalid: true }; }
        response.writeHead(204);
        response.end();
      });
    } else {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("The saved-page fixture is unavailable.");
  return {
    server,
    crossOriginServer,
    crossOriginUrl,
    state,
    url: `http://127.0.0.1:${address.port}/m1d-c3`,
    triggerMutation() { state.mutateRequested = true; }
  };
}

async function buildRendererHarnessFiles() {
  const runDirectory = fs.mkdtempSync(path.join(
    require("node:os").tmpdir(),
    "reference-browser-renderer-",
  ));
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
  let localFixtureRequestCount = 0;
  let loopbackDebugOperations = 0;
  let taskActive = true;
  let harnessDirectory;
  let lastCloseResult;
  let savedPageFixture;
  let savedProjectDirectory;
  let projectStore;
  let projectOwnerResolver;
  let savedReferenceController;
  let loadNativeAddon;
  let fakeTransport;
  let disposeStateObserver = () => undefined;
  const rendererConsoleErrors = [];
  const createdProfiles = [];
  const nativeCloseTrace = {};
  const nativeHostTraces = [];
  const selfTest = selfTestMode
    ? {
        status: "running",
        phase: "startup",
        opened: false,
        windowCloseStarted: false,
        closeHarnessControlRequested: false,
        controlsActivated: [],
        stateEvents: [],
        returnObservations: []
      }
    : null;
  const startedAt = Date.now();
  const debuggingPort = await allocateLoopbackPort();

  function getFailureDiagnostics() {
    return {
      rendererConsoleErrors: rendererConsoleErrors.slice(),
      windowState: window && !window.isDestroyed()
        ? {
          isVisible: window.isVisible(),
          isMinimized: window.isMinimized(),
          isFocused: window.isFocused()
        }
        : null
    };
  }

  function addFailureDiagnostics(diagnostics) {
    if (!selfTest) return;
    selfTest.rendererConsoleErrors = diagnostics.rendererConsoleErrors;
    if (diagnostics.windowState) selfTest.windowState = diagnostics.windowState;
  }

  async function waitForSelfTest(check, failureMessage) {
    const deadline = Date.now() + selfTestStepDeadlineMs;
    let lastCompletedCheck = null;
    let hasCompletedCheck = false;
    let lastCheckStatus = "no-result";
    while (Date.now() < deadline) {
      if (closing && !selfTest.closeHarnessControlRequested) {
        throw new Error("The fixture window closed before the self-test finished.");
      }
      let timeout;
      let matched;
      try {
        matched = await Promise.race([
          Promise.resolve().then(check).then((value) => ({ completed: true, value })),
          new Promise((resolve) => {
            timeout = setTimeout(() => resolve({ completed: false }), deadline - Date.now());
          })
        ]);
      } finally {
        if (timeout) clearTimeout(timeout);
      }
      if (matched.completed) {
        hasCompletedCheck = true;
        lastCompletedCheck = matched.value;
        const ready = matched.value === true ||
          (matched.value !== null &&
            typeof matched.value === "object" &&
            matched.value.ready === true);
        if (ready) return matched.value;
        lastCheckStatus = "false";
      } else {
        lastCheckStatus = "hung";
      }
      const remaining = deadline - Date.now();
      if (remaining > 0) {
        await new Promise((resolve) => setTimeout(resolve, Math.min(25, remaining)));
      }
    }
    const error = new Error(failureMessage);
    error.selfTestDiagnostic = {
      lastCheckStatus,
      lastCompletedCheck: hasCompletedCheck ? lastCompletedCheck : null
    };
    throw error;
  }

  async function readOpenFailureStatus() {
    if (!window || window.isDestroyed()) {
      return { status: "unavailable", error: "The fixture window is unavailable." };
    }
    let read;
    try {
      const result = await waitForSelfTest(() => {
        read ??= window.webContents.executeJavaScript(`(() => {
          const operationStatus = document.getElementById("browser-operation-status");
          const controlStatus = document.getElementById("browser-control-status");
          const openButton = document.getElementById("open-browser");
          return {
            operationStatusText: operationStatus?.textContent ?? null,
            operationStatusHidden: operationStatus?.hidden ?? null,
            controlStatusText: controlStatus?.textContent ?? null,
            rootAriaBusy: document.getElementById("app")?.getAttribute("aria-busy") ?? null,
            openButtonDisabled: openButton?.disabled ?? null
          };
        })()`).then((value) => ({ ready: true, value }));
        return read;
      }, "The renderer status diagnostic did not complete.");
      return { status: "available", ...result.value };
    } catch (error) {
      return {
        status: "unavailable",
        error: error instanceof Error ? error.message.slice(0, 512) : "The renderer status read failed.",
        waitDiagnostic: error && typeof error === "object" && error.selfTestDiagnostic
          ? error.selfTestDiagnostic
          : null
      };
    }
  }

  async function activateRendererControl(buttonId) {
    if (!window || window.isDestroyed()) throw new Error("The fixture window is unavailable.");
    window.show();
    window.focus();
    window.webContents.focus();
    const focusExpression = `(() => {
      const rendererStatus = document.getElementById("browser-control-status")?.textContent ?? null;
      const button = document.getElementById(${JSON.stringify(buttonId)});
      if (!button) return { ready: false, reason: "missing", rendererStatus };
      if (!(button instanceof HTMLButtonElement)) {
        return { ready: false, reason: "not-button", rendererStatus };
      }
      if (button.disabled) return { ready: false, reason: "disabled", rendererStatus };
      const visibilityState = document.visibilityState;
      if (visibilityState !== "visible") {
        return { ready: false, reason: "visibilitystate", visibilityState, rendererStatus };
      }
      button.focus();
      if (document.activeElement !== button) {
        return { ready: false, reason: "focus-rejected", visibilityState, rendererStatus };
      }
      return { ready: true, reason: "ready", visibilityState, rendererStatus };
    })()`;
    await waitForSelfTest(
      () => window.webContents.executeJavaScript(focusExpression),
      `The ${buttonId} control was not ready for keyboard activation.`
    );
    if (buttonId === "close-harness") selfTest.closeHarnessControlRequested = true;
    selfTest.controlsActivated.push(buttonId);
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Space" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Space" });
  }

  async function waitForState(predicate, startIndex, failureMessage) {
    let matched;
    await waitForSelfTest(() => {
      matched = selfTest.stateEvents.slice(startIndex).find(predicate);
      return Boolean(matched);
    }, failureMessage);
    return matched;
  }

  async function runWindowDestroySelfTest() {
    selfTest.phase = "open";
    await activateRendererControl("open-browser");
    const ready = await waitForState(
      (state) => state.kind === "ready" &&
        state.controlState === "agent" &&
        state.visible &&
        state.driverKind === "synthetic-fixture" &&
        state.taskBound,
      0,
      "The fixture did not reach native and CDP ready state."
    );
    assert.ok(loopbackDebugOperations > 0, "The fixture must verify its loopback CDP binding.");
    selfTest.nativeAndCdpReady = true;
    selfTest.openedControlEpoch = ready.controlEpoch;
    assert.equal(createdProfiles.length, 1, "The fixture must create one browser profile.");
    assert.ok(fs.existsSync(createdProfiles[0]), "The browser profile must exist before the window is destroyed.");
    assert.equal(lastCloseResult, undefined, "The browser must still be open before the window is destroyed.");
    assert.equal(externalRequestCount, 0, "The fixture must not attempt external requests.");
    selfTest.sessionActiveAtDestroy = true;
    selfTest.profileExistedAtDestroy = true;

    // Destroy the owner window without closing the browser first. This emits only "closed".
    selfTest.phase = "window-destroyed";
    window.destroy();
  }

  async function runHandoffSelfTest() {
    selfTest.phase = "open";
    await activateRendererControl("open-browser");
    const ready = await waitForState(
      (state) => state.kind === "ready" &&
        state.controlState === "agent" &&
        state.visible &&
        state.driverKind === "synthetic-fixture" &&
        state.taskBound,
      0,
      "The fixture did not reach native and CDP ready state."
    );
    assert.equal(ready.protocolVersion, 2);
    assert.equal(ready.supplyState, "unreviewed");
    assert.equal(ready.maySend, false);
    assert.ok(loopbackDebugOperations > 0, "The fixture must verify its loopback CDP binding.");
    selfTest.nativeAndCdpReady = true;
    selfTest.openedControlEpoch = ready.controlEpoch;

    selfTest.phase = "take-over";
    const takeoverStart = selfTest.stateEvents.length;
    await activateRendererControl("take-over");
    const manual = await waitForState(
      (state) => state.kind === "ready" &&
        state.controlState === "manual" &&
        state.controlEpoch > ready.controlEpoch,
      takeoverStart,
      "The typed Take over control did not reach manual state."
    );
    assert.equal(manual.controlEpoch, ready.controlEpoch + 1);
    assert.ok(selfTest.stateEvents.slice(takeoverStart).some(
      (state) => state.controlState === "taking-over"
    ));
    selfTest.manualControlEpoch = manual.controlEpoch;

    selfTest.phase = "return";
    const returnStart = selfTest.stateEvents.length;
    await activateRendererControl("give-control-back");
    const returned = await waitForState(
      (state) => state.kind === "ready" &&
        state.controlState === "agent" &&
        state.controlEpoch > manual.controlEpoch &&
        state.visible &&
        state.driverKind === "synthetic-fixture" &&
        state.taskBound &&
        !state.overlayHidden,
      returnStart,
      "The typed Give control back control did not return to agent state."
    );
    assert.equal(returned.controlEpoch, manual.controlEpoch + 1);
    assert.equal(returned.supplyState, "unreviewed");
    assert.equal(returned.maySend, false);
    assert.ok(selfTest.stateEvents.slice(returnStart).some(
      (state) => state.controlState === "returning"
    ));
    await waitForSelfTest(
      () => selfTest.returnObservations.length === 1,
      "The return transition did not produce one fresh viewport observation."
    );
    const returnObservation = selfTest.returnObservations[0];
    assert.equal(returnObservation.pngValid, true);
    assert.ok(returnObservation.pixelWidth > 0);
    assert.ok(returnObservation.pixelHeight > 0);
    selfTest.returnedControlEpoch = returned.controlEpoch;
    selfTest.freshReturnViewport = returnObservation;

    selfTest.phase = "capture";
    await activateRendererControl("capture-browser");
    let captureView;
    await waitForSelfTest(async () => {
      captureView = await window.webContents.executeJavaScript(`(() => {
        const section = document.getElementById("capture-result");
        const image = section?.querySelector("img");
        const details = document.getElementById("capture-details")?.textContent ?? "";
        const operation = document.getElementById("browser-operation-status")?.textContent ?? "";
        return {
          visible: Boolean(section && !section.hidden),
          imageLoaded: Boolean(image && image.complete && image.naturalWidth > 0 && image.naturalHeight > 0),
          pixelWidth: image?.naturalWidth ?? 0,
          pixelHeight: image?.naturalHeight ?? 0,
          sha256Present: /SHA-256 [a-f0-9]{64}/i.test(details),
          localOnlyMessage: operation.includes("unreviewed and unavailable to Send")
        };
      })()`);
      return captureView.visible && captureView.imageLoaded &&
        captureView.sha256Present && captureView.localOnlyMessage;
    }, "The renderer did not present a valid local-only PNG capture.");
    selfTest.localCapture = captureView;

    selfTest.phase = "close-browser";
    await activateRendererControl("close-browser");
    await waitForSelfTest(
      () => lastCloseResult?.kind === "closed",
      "The typed Close browser control did not confirm cleanup."
    );
    assert.equal(externalRequestCount, 0, "The fixture must not attempt external requests.");
    assert.ok(selfTest.controlsActivated.includes("close-browser"));

    await runSavedReferenceSelfTest();

    selfTest.phase = "complete";
    await activateRendererControl("close-harness");
    await waitForSelfTest(
      () => selfTest.windowCloseStarted,
      "The typed Close fixture window control did not close the harness."
    );
  }

  async function runSavedReferenceSelfTest() {
    selfTest.phase = "saved-reference-open";
    projectOwnerResolver.associate(window, projectStore.getOpenProjectContext());
    const project = projectStore.getOpenProjectContext().project;
    const projectController = new ReferenceBrowserController({
      tempDirectory: app.getPath("temp"),
      fixtures: new Map(),
      projectOwnerResolver,
      openProjectReference: (referenceId) => projectStore.openReference(referenceId),
      prepareReviewedPageRequest: async (input, owner) => ({
        requestId: crypto.randomUUID(),
        requestSha256: crypto.createHash("sha256")
          .update(JSON.stringify({ input, owner })).digest("hex"),
        projectId: project.id,
        projectVersion: owner.projectVersion,
        ownerRequestId: owner.ownerRequestId,
        ownerGeneration: owner.ownerGeneration,
        pageReferenceId: input.pageReferenceId,
        message: input.message,
        selectedReferenceIds: [...input.selectedReferenceIds],
        targetEditionIds: [...input.targetEditionIds],
        modelId: input.modelId,
        settingsRevision: 1,
        preparedContextDigest: "c".repeat(64)
      }),
      assertReviewedPageReady: async () => undefined,
      sendReviewedPage: async (envelope, fence) => {
        await fence.assertCurrent();
        fence.beforeDispatch();
        fakeTransport.calls++;
        fakeTransport.envelope = structuredClone(envelope);
        return {
          candidate: {
            message: "Fake transport accepted",
            candidateId: crypto.randomUUID(),
            requestId: envelope.requestId,
            projectId: project.id,
            projectVersion: projectStore.getOpenProjectContext().version,
            editions: []
          },
          details: {}
        };
      },
      cancelReviewedPageRequest: () => undefined,
      getScaleFactor: (owner) => screen.getDisplayMatching(owner.getBounds()).scaleFactor,
      loadNativeAddon,
      createProfile: async (root, prefix) => {
        const profilePath = await fs.promises.mkdtemp(path.join(root, prefix));
        createdProfiles.push(profilePath);
        return profilePath;
      },
      removeProfile: (profilePath) => fs.promises.rm(profilePath, { recursive: true, force: true }),
      onCloseResult: (result) => {
        lastCloseResult = result;
        selfTest.browserCloseResult = result.kind;
        writeJson(process.stdout, { kind: "reference-browser-close", result: result.kind });
      }
    });
    savedReferenceController = projectController;
    const owner = await projectController.projectOwner(window);
    const action = {
      protocolVersion: 3,
      referenceId: "m1d-c3-page",
      expectedOwnerVersion: owner.projectVersion,
      expectedOwnerGeneration: owner.ownerGeneration
    };
    const opened = await projectController.openProjectReference(window, action);
    assert.equal(opened.kind, "ready", "The saved-reference browser must open.");
    const browserId = opened.browserId;
    const [width, height] = window.getContentSize();
    await projectController.layout(window, browserId, {
      x: 0, y: 0, width, height, sequence: 1, overlayEpoch: 0
    });
    const initial = await projectController.stateV3(window, browserId);
    assert.equal(initial.kind, "ready");
    assert.equal(initial.collectorCapabilities.viewportRevision, "supported");
    assert.equal(initial.collectorCapabilities.textVisibility, "supported");

    selfTest.phase = "saved-reference-connect";
    const connecting = await projectController.connectSite(window, action);
    assert.equal(connecting.state, "connecting");
    const connected = await projectController.completeSiteConnect(window, {
      protocolVersion: 3,
      connectionId: connecting.connectionId,
      expectedConnectionRevision: connecting.connectionRevision
    });
    assert.equal(connected.state, "connected");

    selfTest.phase = "saved-reference-read";
    const pageRequest = {
      message: "Review the local synthetic page.",
      targetEditionIds: [project.editions[0].id],
      selectedReferenceIds: ["m1d-c3-page"],
      references: [{
        referenceId: "m1d-c3-page",
        representation: { type: "url", url: savedPageFixture.url }
      }],
      pageReferenceId: "m1d-c3-page",
      modelId: "offline-fake-transport"
    };
    const viewportFrozen = await projectController.prepareReviewedPageRequest(
      window, pageRequest
    );
    const beforeViewportRead = await projectController.stateV3(window, browserId);
    const viewportOnly = await projectController.readPageLocal(window, {
      protocolVersion: 3,
      browserId,
      requestId: viewportFrozen.requestId,
      referenceId: "m1d-c3-page",
      expectedOwnerGeneration: beforeViewportRead.ownerGeneration,
      expectedNavigationGeneration: beforeViewportRead.navigationGeneration,
      expectedPageRevision: beforeViewportRead.pageRevision,
      expectedControlEpoch: beforeViewportRead.controlEpoch,
      representation: "viewport"
    });
    assert.ok(viewportOnly.representations.png?.byteLength > 0);
    assert.equal(viewportOnly.representations.text, undefined);
    selfTest.viewportOnlyRead = {
      status: "passed",
      pngBytes: viewportOnly.representations.png.byteLength,
      textAbsent: viewportOnly.representations.text === undefined
    };
    await projectController.cancelPageRead(window, viewportFrozen.requestId);

    const frozen = await projectController.prepareReviewedPageRequest(window, pageRequest);
    const beforeRead = await projectController.stateV3(window, browserId);
    const evidence = await projectController.readPageLocal(window, {
      protocolVersion: 3,
      browserId,
      requestId: frozen.requestId,
      referenceId: "m1d-c3-page",
      expectedOwnerGeneration: beforeRead.ownerGeneration,
      expectedNavigationGeneration: beforeRead.navigationGeneration,
      expectedPageRevision: beforeRead.pageRevision,
      expectedControlEpoch: beforeRead.controlEpoch,
      representation: "text-and-viewport"
    });
    assert.match(evidence.representations.text, /Synthetic page baseline/);
    assert.match(evidence.representations.text, /Same-origin frame text is visible/);
    assert.doesNotMatch(evidence.representations.text, /Cross-origin text must stay out/);
    assert.ok(evidence.provenance.omissions.includes("cross-origin-frame"));
    assert.ok(
      evidence.representations.text.indexOf("Synthetic page baseline") <
      evidence.representations.text.indexOf("CSS animation target.") &&
      evidence.representations.text.indexOf("CSS animation target.") <
      evidence.representations.text.indexOf("Same-origin frame text is visible")
    );
    assert.ok(evidence.representations.png?.byteLength > 0);

    selfTest.phase = "saved-reference-page-changes";
    savedPageFixture.triggerMutation();
    await waitForSelfTest(
      () => Boolean(savedPageFixture.state.mutation),
      "The local page did not apply its scripted scroll, animation, and DOM change."
    );
    const mutation = savedPageFixture.state.mutation;
    assert.ok(mutation.scrollY > 0, "The local page must scroll after the snapshot is sealed.");
    assert.equal(mutation.animationName, "shift");
    assert.equal(mutation.text, "DOM after mutation.");

    selfTest.phase = "saved-reference-review-and-send";
    const preview = await projectController.beginPageReview(window, {
      requestId: frozen.requestId,
      evidenceId: evidence.evidenceId,
      expectedEvidenceRevision: evidence.evidenceRevision,
      expectedPayloadSha256: evidence.payloadSha256,
      selection: { text: true, png: true }
    });
    assert.equal(preview.maySend, true);
    const result = await projectController.sendWithReviewedPage(window, {
      requestId: frozen.requestId,
      reviewId: preview.reviewId,
      expectedReviewRevision: preview.reviewRevision,
      expectedPayloadSha256: preview.payloadSha256
    });
    assert.equal(result.candidate.message, "Fake transport accepted");
    assert.equal(fakeTransport.calls, 1, "The fake transport must receive one Send.");
    const sentPayload = fakeTransport.envelope.payload;
    assert.equal(sentPayload.representations.text, evidence.representations.text);
    assert.equal(sentPayload.provenance.source.origin, evidence.provenance.source.origin);
    assert.equal(sentPayload.provenance.captureStartedAt, evidence.provenance.captureStartedAt);
    assert.equal(sentPayload.provenance.capturedAt, evidence.provenance.capturedAt);
    assert.deepEqual(
      Buffer.from(sentPayload.representations.png.data),
      Buffer.from(evidence.representations.png.data),
      "Send must use the sealed PNG bytes after the page changes."
    );
    await assert.rejects(
      projectController.sendWithReviewedPage(window, {
        requestId: frozen.requestId,
        reviewId: preview.reviewId,
        expectedReviewRevision: preview.reviewRevision,
        expectedPayloadSha256: preview.payloadSha256
      }),
      /not eligible for Send/
    );
    assert.equal(fakeTransport.calls, 1, "A duplicate Send must not reach the fake transport.");

    selfTest.phase = "saved-reference-close";
    const closed = await projectController.close(window, browserId);
    assert.equal(closed.kind, "closed");
    const profilePath = createdProfiles.at(-1);
    assert.ok(profilePath && !fs.existsSync(profilePath), "The saved-reference profile must be removed.");
    assert.equal(nativeHostTraces.every((trace) => trace.close === true &&
      trace.processExit === true), true, "All owned browser processes must exit.");
    assert.equal(externalRequestCount, 0, "The native run must not make external requests.");
    selfTest.savedReferenceBrowser = {
      status: "passed",
      browserId,
      pageSource: evidence.provenance.source,
      captureStartedAt: evidence.provenance.captureStartedAt,
      capturedAt: evidence.provenance.capturedAt,
      initialTextSha256: crypto.createHash("sha256")
        .update(evidence.representations.text).digest("hex"),
      sentTextSha256: crypto.createHash("sha256")
        .update(sentPayload.representations.text).digest("hex"),
      initialPngSha256: evidence.representations.png.sha256,
      sentPngSha256: crypto.createHash("sha256")
        .update(Buffer.from(sentPayload.representations.png.data)).digest("hex"),
      mutation,
      fakeTransportCalls: fakeTransport.calls,
      duplicateSendRejected: true,
      allOwnedBrowserProcessesStopped: true,
      profileRemoved: true
    };
  }

  try {
    const { htmlPath, preloadPath } = await buildRendererHarnessFiles();
    harnessDirectory = path.dirname(preloadPath);
    savedPageFixture = await startSavedPageFixture();
    projectStore = new ProjectStore();
    projectOwnerResolver = new ProjectReferenceOwnerResolverV3(projectStore);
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
    if (selfTest) {
      window.webContents.on("console-message", (details) => {
        if (details.level === "error" && rendererConsoleErrors.length < 8) {
          rendererConsoleErrors.push({
            message: details.message.slice(0, 512),
            lineNumber: details.lineNumber
          });
        }
      });
    }
    window.webContents.on("will-navigate", (event, url) => {
      if (url !== trustedUrl) event.preventDefault();
    });
    window.webContents.on("will-redirect", (event, url) => {
      if (url !== trustedUrl) event.preventDefault();
    });
    const savedPageOrigins = new Set([
      new URL(savedPageFixture.url).origin,
      new URL(savedPageFixture.crossOriginUrl).origin
    ]);
    session.defaultSession.webRequest.onBeforeRequest(
      { urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] },
      (details, callback) => {
        if (savedPageOrigins.has(new URL(details.url).origin)) {
          localFixtureRequestCount++;
          callback({});
        } else {
          externalRequestCount++;
          callback({ cancel: true });
        }
      }
    );

    savedProjectDirectory = path.join(path.dirname(htmlPath), "saved-reference-project");
    fs.mkdirSync(savedProjectDirectory);
    const savedProject = sampleProject();
    savedProject.references.push({
      id: "m1d-c3-page",
      kind: "webPage",
      uri: savedPageFixture.url,
      title: "M1d-C3 local fixture"
    });
    await projectStore.create(savedProjectDirectory, savedProject);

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
        const dimensions = readPngViewportHeader(png);
        if (selfTest) {
          selfTest.returnObservations.push({
            pngValid: dimensions !== null,
            byteLength: png.byteLength,
            pixelWidth: dimensions?.pixelWidth ?? 0,
            pixelHeight: dimensions?.pixelHeight ?? 0
          });
        }
        if (!taskActive || !dimensions) return "no-longer-valid";
        return "ready";
      }
    };
    fakeTransport = { calls: 0, envelope: null };
    loadNativeAddon = () => {
      const addon = require(addonPath);
      if (!selfTest) return addon;
      class TracedWebView2Host extends addon.WebView2Host {
        constructor(...args) {
          super(...args);
          this.trace = {};
          nativeHostTraces.push(this.trace);
        }
        close() {
          const closed = super.close();
          this.trace.close = closed;
          nativeCloseTrace.close = closed;
          return closed;
        }
        waitForProcessExit(limit) {
          return Promise.resolve(super.waitForProcessExit(limit)).then((exited) => {
            this.trace.processExit = exited;
            nativeCloseTrace.processExit = exited;
            return exited;
          }, (error) => {
            this.trace.processExit = "error";
            nativeCloseTrace.processExit = "error";
            throw error;
          });
        }
        fixtureDebugListenerStatus() {
          const status = super.fixtureDebugListenerStatus();
          this.trace.listenerStatus = status;
          nativeCloseTrace.listenerStatus = status;
          return status;
        }
        isPageStampCurrent(stamp) {
          const current = super.isPageStampCurrent(stamp);
          this.trace.stampChecks ??= [];
          this.trace.stampChecks.push({
            suppliedNavigation: stamp.navigationGeneration,
            suppliedRevision: stamp.pageRevision,
            current
          });
          return current;
        }
        pageRevision() {
          const revision = super.pageRevision();
          this.trace.pageRevisions ??= [];
          this.trace.pageRevisions.push(revision);
          return revision;
        }
      }
      return { runtimeVersion: () => addon.runtimeVersion(), WebView2Host: TracedWebView2Host };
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
      loadNativeAddon,
      ...(selfTest ? {
        createProfile: async (root, prefix) => {
          const profilePath = await fs.promises.mkdtemp(path.join(root, prefix));
          createdProfiles.push(profilePath);
          return profilePath;
        },
        removeProfile: (profilePath) => fs.promises.rm(profilePath, { recursive: true, force: true })
      } : {}),
      onCloseResult: (result) => {
        lastCloseResult = result;
        if (selfTest) selfTest.browserCloseResult = result.kind;
        writeJson(process.stdout, {
          kind: "reference-browser-close",
          result: result.kind
        });
      }
    });
    if (selfTest) {
      disposeStateObserver = controller.onStateChanged((owner, state) => {
        if (owner !== window) return;
        selfTest.opened = true;
        selfTest.stateEvents.push({
          kind: state.kind,
          protocolVersion: state.protocolVersion,
          controlState: state.controlState,
          controlEpoch: state.controlEpoch,
          visible: state.visible,
          driverKind: state.driverKind,
          taskBound: state.taskBound,
          supplyState: state.supplyState,
          maySend: state.maySend,
          overlayHidden: state.overlayHidden,
          overlayEpoch: state.overlayEpoch
        });
      });
    }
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
      if (selfTest) selfTest.windowCloseStarted = true;
      void finish();
    });
    // A renderer window.close() can destroy the window without a "close" event.
    // finish() owns the exit, so the default quit must not end cleanup early.
    app.on("window-all-closed", () => undefined);
    window.on("closed", () => {
      if (closing) return;
      closing = true;
      phase = "close";
      if (selfTest) selfTest.windowCloseStarted = true;
      void finish();
    });
    await window.loadURL(trustedUrl);
    phase = "renderer-ready";
    writeJson(process.stdout, {
      status: "fixture-harness-ready",
      loopbackDebugOperations,
      externalRequestCount,
      localFixtureRequestCount,
      fixturePageRequests: savedPageFixture?.state.requestCount ?? 0,
      fakeTransportCalls: fakeTransport?.calls ?? 0,
      modelCalls: 0,
      sdkCalls: 0,
      artifactDirectory: path.dirname(preloadPath),
      elapsedMs: Date.now() - startedAt,
      ...(selfTest ? { mode: windowDestroyMode ? "self-test-window-destroy" : "self-test-handoff" } : {})
    });
    if (windowDestroyMode) await runWindowDestroySelfTest();
    else if (selfTest) await runHandoffSelfTest();
  } catch (error) {
    if (selfTest && closing) return;
    if (selfTest) {
      const failedPhase = selfTest.phase;
      const failureDiagnostics = getFailureDiagnostics();
      selfTest.status = "failed";
      selfTest.failure = error instanceof Error ? error.message : "The handoff self-test failed.";
      if (error && typeof error === "object" && error.selfTestDiagnostic) {
        selfTest.focusDiagnostic = error.selfTestDiagnostic;
      }
      if (failedPhase === "open") {
        selfTest.openFailureStatus = await readOpenFailureStatus();
      }
      addFailureDiagnostics(failureDiagnostics);
      const closes = [
        controller && window ? controller.invalidate(window) : null,
        savedReferenceController && window ? savedReferenceController.invalidate(window) : null
      ].filter(Boolean);
      taskActive = false;
      let cleanupResult = selfTest.opened
        ? lastCloseResult?.kind ?? "not-confirmed"
        : "not-opened";
      if (closes.length) {
        try {
          const results = await Promise.all(closes);
          cleanupResult = results.find((result) => result.kind !== "closed")?.kind ??
            results.at(-1)?.kind ?? cleanupResult;
        } catch {
          cleanupResult = "cleanup-pending";
        }
      }
      selfTest.cleanupResult = cleanupResult;
      selfTest.cleanupConfirmed = cleanupResult === "closed";
      selfTest.nativeHostTraces = nativeHostTraces;
      exitCode = selfTest.opened && cleanupResult !== "closed" ? 3 : 1;
      writeJson(process.stderr, {
        status: "self-test-failed",
        phase: failedPhase,
        cleanupResult,
        loopbackDebugOperations,
        externalRequestAttempts: externalRequestCount,
        modelCalls: 0,
        sdkCalls: 0,
        physicalInputProof: false,
        selfTest
      });
    } else {
      writeJson(process.stderr, {
        status: "harness-failed",
        phase,
        loopbackDebugOperations,
        externalRequestCount,
        modelCalls: 0,
        sdkCalls: 0
      });
      exitCode = 1;
    }
    disposeStateObserver();
    if (controller && !selfTest) {
      const close = window ? controller.invalidate(window) : null;
      taskActive = false;
      try { await close; } catch { /* Keep the harness failure result. */ }
    }
    if (window && !window.isDestroyed()) window.destroy();
    disposeIpc();
    app.exit(exitCode);
  }

  async function finish() {
    const failureDiagnostics = selfTest &&
      (selfTest.phase !== "complete" || !selfTest.closeHarnessControlRequested)
      ? getFailureDiagnostics()
      : null;
    // The window can already be destroyed; the controller still tracks its sessions.
    taskActive = false;
    let closeResult = lastCloseResult;
    try {
      const alreadyClosing = [
        ...(controller && window
          ? controller.listPendingCleanup(window).map((browserId) => [controller, browserId]) : []),
        ...(savedReferenceController && window
          ? savedReferenceController.listPendingCleanup(window)
            .map((browserId) => [savedReferenceController, browserId]) : [])
      ];
      const close = controller && window ? controller.invalidate(window) : null;
      const savedClose = savedReferenceController && window
        ? savedReferenceController.invalidate(window) : null;
      const closes = [
        ...(close ? [close] : []),
        ...(savedClose ? [savedClose] : []),
        ...alreadyClosing.map(([owner, browserId]) => owner.retryCleanup(window, browserId))
      ];
      if (closes.length > 0) closeResult = undefined;
      for (const result of await Promise.all(closes)) {
        if (!closeResult || closeResult.kind === "closed") closeResult = result;
      }
    } catch {
      closeResult = { kind: "cleanup-pending" };
    }
    closeResult ??= { kind: "closed" };
    await cleanupLocalHarnessResources();
    if (closeResult.kind !== "closed") exitCode = 3;
    if (selfTest) {
      selfTest.cleanupResult = closeResult.kind;
      selfTest.cleanupConfirmed = closeResult.kind === "closed";
      if (windowDestroyMode) {
        selfTest.profilesCreated = createdProfiles.length;
        selfTest.profilesRemaining = createdProfiles.filter((profile) => fs.existsSync(profile)).length;
        selfTest.nativeCloseTrace = nativeCloseTrace;
        selfTest.status = selfTest.phase === "window-destroyed" &&
          selfTest.sessionActiveAtDestroy === true &&
          closeResult.kind === "closed" &&
          selfTest.profilesCreated === 1 &&
          selfTest.profilesRemaining === 0
          ? "passed"
          : "failed";
      } else {
        selfTest.status = selfTest.phase === "complete" &&
          selfTest.windowCloseStarted &&
          selfTest.closeHarnessControlRequested &&
          selfTest.savedReferenceBrowser?.status === "passed" &&
          closeResult.kind === "closed"
          ? "passed"
          : "failed";
      }
      if (selfTest.status !== "passed" && exitCode === 0) exitCode = 1;
      if (selfTest.status !== "passed") {
        selfTest.failure ??= windowDestroyMode
          ? "The window-destroy self-test did not confirm browser and profile cleanup."
          : "The harness closed before the handoff self-test completed.";
        addFailureDiagnostics(failureDiagnostics ?? getFailureDiagnostics());
      }
    }
    disposeStateObserver();
    disposeIpc();
    await cleanupLocalHarnessResources();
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
      elapsedMs: Date.now() - startedAt,
      localFixtureRequestCount,
      fixturePageRequests: savedPageFixture?.state.requestCount ?? 0,
      fakeTransportCalls: fakeTransport?.calls ?? 0,
      ...(selfTest ? {
        selfTest,
        physicalInputProof: false
      } : {})
    });
    app.exit(exitCode);
  }

  async function cleanupLocalHarnessResources() {
    if (harnessDirectory) {
      await fs.promises.rm(harnessDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      harnessDirectory = undefined;
    }
    if (savedPageFixture?.server.listening) {
      await new Promise((resolve) => savedPageFixture.server.close(() => resolve()));
    }
    if (savedPageFixture?.crossOriginServer.listening) {
      await new Promise((resolve) => savedPageFixture.crossOriginServer.close(() => resolve()));
    }
    if (savedProjectDirectory) {
      await fs.promises.rm(savedProjectDirectory, { recursive: true, force: true });
      savedProjectDirectory = undefined;
    }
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

function readPngViewportHeader(bytes) {
  if (!isPngViewport(bytes)) return null;
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    pixelWidth: header.getUint32(16),
    pixelHeight: header.getUint32(20)
  };
}

run().catch(() => {
  writeJson(process.stderr, {
    status: "harness-start-failed",
    modelCalls: 0,
    sdkCalls: 0
  });
  app.exit(1);
});
