import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import {
  ReferenceBrowserController,
  type ReferenceBrowserContext,
  type ReferenceBrowserDiagnostic,
  type ReferenceBrowserFixtureDriverBinding,
  type ReferenceBrowserFixtureObservationDriver,
  type ReferenceBrowserFixtureTaskBinding,
  type ReferenceBrowserWindow
} from "../src/main/reference-browser.js";

const tempRoot = path.resolve("test/fixtures/reference-browser");
const fixture = "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'\">";
const requireFromTest = createRequire(__filename);
const { connectFixtureObservationDriver } = requireFromTest(
  "./native/reference-browser-playwright-driver.cjs"
) as {
  connectFixtureObservationDriver(
    binding: ReferenceBrowserFixtureDriverBinding,
    options: { connectOverCDP(endpoint: string, options: { timeout: number }): Promise<unknown> }
  ): Promise<ReferenceBrowserFixtureObservationDriver>;
};

interface TestCaptureImage {
  isEmpty(): boolean;
  getSize(scaleFactor?: number): { width: number; height: number };
  crop(rect: { x: number; y: number; width: number; height: number }): TestCaptureImage;
  toPNG(): Uint8Array;
}

class FakeHost {
  ready = false;
  loaded = false;
  processFailed = false;
  visible = false;
  inputGateReady = true;
  manualInputEnabled = false;
  failHide = false;
  focusReleases = 0;
  bounds = { x: 0, y: 0, width: 0, height: 0 };
  closed = false;
  processExited = true;
  debugListenerStatus: "owned" | "absent" | "foreign" | "unknown" = "owned";
  debugIdentity = { processId: 1234, targetId: "a".repeat(32) };
  tabOut?: (direction: "next" | "previous") => void;
  processFailure?: () => void;
  diagnostic?: (diagnostic: ReferenceBrowserDiagnostic) => void;
  nextCapture: Promise<Uint8Array> | null = null;
  captureBytes: Uint8Array | null = null;
  captureDpi: number | null = 144;
  rasterizationScale: number | null = 1.5;
  useNativeCallbackPromises = false;
  rejectFixtureLoad: Error | null = null;
  captureFailure: { error: Error; diagnostic: ReferenceBrowserDiagnostic } | null = null;
  inNativeCallback = false;
  nativePromiseSettlement: (() => void) | null = null;
  nativeCalls: string[] = [];
  nativeReentries: string[] = [];

  init() {
    this.recordNativeCall("init");
    this.ready = true;
    const state = this.state();
    return this.useNativeCallbackPromises
      ? this.settleFromNativeCallback(state)
      : Promise.resolve(state);
  }

  loadFixture(value: string) {
    this.recordNativeCall("loadFixture");
    assert.equal(value, fixture);
    this.loaded = true;
    if (this.rejectFixtureLoad) {
      return this.useNativeCallbackPromises
        ? this.settleFromNativeCallback<void>(undefined, this.rejectFixtureLoad)
        : Promise.reject(this.rejectFixtureLoad);
    }
    return this.useNativeCallbackPromises
      ? this.settleFromNativeCallback<void>(undefined)
      : Promise.resolve();
  }

  setBounds(x: number, y: number, width: number, height: number) {
    this.recordNativeCall("setBounds");
    this.bounds = { x, y, width, height };
    return true;
  }

  setVisible(value: boolean) {
    this.recordNativeCall("setVisible");
    if (!value && this.failHide) return false;
    this.visible = value;
    return true;
  }
  setManualInput(value: boolean) {
    this.recordNativeCall(value ? "setManualInput(true)" : "setManualInput(false)");
    if (value && !this.inputGateReady) return false;
    this.manualInputEnabled = value;
    return this.inputGateReady;
  }
  async fixtureDebugIdentity() { return this.debugIdentity; }
  fixtureDebugListenerStatus() { return this.debugListenerStatus; }
  focus() {
    this.recordNativeCall("focus");
    return this.visible && this.manualInputEnabled;
  }

  releaseFocus() {
    this.recordNativeCall("releaseFocus");
    this.focusReleases++;
    return true;
  }

  captureLocal() {
    this.recordNativeCall("captureLocal");
    if (this.captureFailure) {
      const { error, diagnostic } = this.captureFailure;
      return this.useNativeCallbackPromises
        ? this.settleFromNativeCallback<Uint8Array>(
          new Uint8Array(),
          error,
          () => this.diagnostic?.(diagnostic)
        )
        : Promise.reject(error);
    }
    if (this.nextCapture) return this.nextCapture;
    this.captureBytes ??= makePng(this.bounds.width, this.bounds.height);
    return this.useNativeCallbackPromises
      ? this.settleFromNativeCallback(this.captureBytes)
      : Promise.resolve(this.captureBytes);
  }

  reportCaptureViewportMismatch(
    expectedWidth: number,
    expectedHeight: number,
    pngWidth: number,
    pngHeight: number,
    scaleFactor: number | null
  ) {
    this.diagnostic?.({
      phase: "capture",
      step: "viewport-mismatch",
      hresult: null,
      expectedWidth,
      expectedHeight,
      pngWidth,
      pngHeight,
      scaleFactor,
      captureDpi: this.captureDpi,
      rasterizationScale: this.rasterizationScale,
      rasterizationScaleHresult: this.rasterizationScale === null ? "0x80004005" : "0x00000000",
      controllerWidth: this.bounds.width,
      controllerHeight: this.bounds.height,
      controllerBoundsHresult: "0x00000000"
    });
  }

  state() {
    this.recordNativeCall("state");
    return {
      ready: this.ready,
      loaded: this.loaded,
      processFailed: this.processFailed,
      inputGateReady: this.inputGateReady,
      manualInputEnabled: this.manualInputEnabled
    };
  }

  onTabOut(listener: (direction: "next" | "previous") => void) {
    this.tabOut = listener;
  }

  onProcessFailure(listener: () => void) {
    this.processFailure = listener;
  }

  onDiagnostic(listener: (diagnostic: ReferenceBrowserDiagnostic) => void) {
    this.diagnostic = listener;
  }

  close() {
    this.recordNativeCall("close");
    this.closed = true;
    this.visible = false;
    this.manualInputEnabled = false;
    this.ready = false;
    this.debugListenerStatus = "absent";
    return true;
  }

  async waitForProcessExit() {
    return this.processExited;
  }

  private recordNativeCall(name: string) {
    this.nativeCalls.push(name);
    if (this.inNativeCallback) this.nativeReentries.push(name);
  }

  private settleFromNativeCallback<T>(
    value: T,
    error?: Error,
    beforeSettle?: () => void
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const settlement = () => {
        this.inNativeCallback = true;
        try {
          beforeSettle?.();
          if (error) reject(error);
          else resolve(value);
        } catch (reason) {
          reject(reason);
        } finally {
          setImmediate(() => { this.inNativeCallback = false; });
        }
      };
      this.nativePromiseSettlement = settlement;
      setImmediate(settlement);
    });
  }
}

class FakeFixtureDriver implements ReferenceBrowserFixtureObservationDriver {
  paused = true;
  closed = false;
  calls: string[] = [];
  pendingObservation: Promise<Uint8Array> | null = null;
  inFlight: Promise<Uint8Array> | null = null;
  observeStarted: (() => void) | null = null;
  currentViewport = makePng(30, 15);

  pause() {
    this.calls.push("pause");
    this.paused = true;
  }
  async drain() {
    this.calls.push("drain");
    const pending = this.inFlight;
    if (pending) {
      try { await pending; } catch { /* Settlement is the drain barrier. */ }
    }
  }
  resume() {
    this.calls.push("resume");
    if (this.closed) throw new Error("The fixture driver is closed.");
    this.paused = false;
  }
  observe() {
    this.calls.push("observe");
    if (this.paused || this.closed || this.inFlight) {
      throw new Error("The fixture observation is unavailable.");
    }
    this.observeStarted?.();
    const pending = this.pendingObservation ?? Promise.resolve(this.currentViewport);
    this.pendingObservation = null;
    const current = pending.finally(() => {
      if (this.inFlight === current) this.inFlight = null;
    });
    this.inFlight = current;
    return current;
  }
  observeCurrentViewport() {
    this.calls.push("observeCurrentViewport");
    if (!this.paused || this.closed || this.inFlight) {
      throw new Error("The current fixture viewport is unavailable.");
    }
    const current = Promise.resolve(this.currentViewport);
    this.inFlight = current;
    return current.finally(() => {
      if (this.inFlight === current) this.inFlight = null;
    });
  }
  async close() {
    this.calls.push("close");
    this.closed = true;
    this.paused = true;
    await this.drain();
  }
}

function makePng(width: number, height: number): Uint8Array {
  const png = new Uint8Array(24);
  png.set([137, 80, 78, 71, 13, 10, 26, 10]);
  png.set([73, 72, 68, 82], 12);
  const view = new DataView(png.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return png;
}

function makeCaptureImage(options: {
  sourceSize: { width: number; height: number };
  croppedSize: { width: number; height: number };
  output: Uint8Array;
  sourceEmpty?: boolean;
  croppedEmpty?: boolean;
  onCrop?(rect: { x: number; y: number; width: number; height: number }): void;
}): TestCaptureImage {
  return {
    isEmpty: () => options.sourceEmpty ?? false,
    getSize: (scaleFactor) => {
      assert.equal(scaleFactor, 1);
      return options.sourceSize;
    },
    crop: (rect) => {
      options.onCrop?.(rect);
      return {
        isEmpty: () => options.croppedEmpty ?? false,
        getSize: (scaleFactor) => {
          assert.equal(scaleFactor, 1);
          return options.croppedSize;
        },
        crop: () => { throw new Error("The cropped image cannot be cropped again."); },
        toPNG: () => options.output
      };
    },
    toPNG: () => { throw new Error("The source image must not be encoded."); }
  };
}

function createWindow(id = 1): ReferenceBrowserWindow {
  const emitter = new EventEmitter();
  const window = Object.assign(emitter, {
    id,
    getNativeWindowHandle: () => Buffer.alloc(8),
    getContentSize: () => [100, 80] as [number, number],
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false, send: () => undefined }
  });
  return window as unknown as ReferenceBrowserWindow;
}

function makeController(options: {
  host?: FakeHost;
  createProfile?: (root: string, prefix: string) => Promise<string>;
  getContext?: () => ReferenceBrowserContext | null;
  loadNativeAddon?: () => { runtimeVersion(): string | null; WebView2Host: new () => FakeHost };
  removeProfile?: (path: string) => Promise<void>;
  onCleanupPending?: () => void;
  onCloseResult?: (result: { kind: "closed" | "cleanup-pending" }) => void;
  onDiagnostic?: (diagnostic: ReferenceBrowserDiagnostic) => void;
  getScaleFactor?: () => number;
  createCaptureImage?: (png: Uint8Array) => TestCaptureImage;
  fixtureDebugging?: { port: number };
  fixtureTask?: ReferenceBrowserFixtureTaskBinding;
  createFixtureObservationDriver?: (
    binding: ReferenceBrowserFixtureDriverBinding
  ) => Promise<ReferenceBrowserFixtureObservationDriver>;
} = {}) {
  const host = options.host ?? new FakeHost();
  const removedProfiles: string[] = [];
  let profileNumber = 0;
  let cleanupPendingCount = 0;
  const controller = new ReferenceBrowserController({
    tempDirectory: tempRoot,
    fixtures: new Map([["synthetic-reference", fixture]]),
    getContext: () => options.getContext?.() ?? {
      projectFilePath: path.join(tempRoot, "fixture-project", "demo.yaml"),
      projectVersion: "version-1",
      requestId: "fixture-request"
    },
    getScaleFactor: () => options.getScaleFactor?.() ?? 1.5,
    createProfile: options.createProfile ??
      (async (root, prefix) => path.join(root, `${prefix}${++profileNumber}`)),
    removeProfile: async (profilePath) => {
      removedProfiles.push(profilePath);
      await options.removeProfile?.(profilePath);
    },
    loadNativeAddon: options.loadNativeAddon ?? (() => ({
      runtimeVersion: () => "fixture-runtime",
      WebView2Host: class {
        constructor() { return host; }
      } as unknown as new () => FakeHost
    })),
    ...(options.fixtureDebugging ? { fixtureDebugging: options.fixtureDebugging } : {}),
    ...(options.fixtureTask ? { fixtureTask: options.fixtureTask } : {}),
    ...(options.createFixtureObservationDriver
      ? { createFixtureObservationDriver: options.createFixtureObservationDriver }
      : {}),
    ...(options.createCaptureImage ? { createCaptureImage: options.createCaptureImage } : {}),
    now: () => Date.parse("2026-11-05T00:00:00.000Z"),
    ...(options.onDiagnostic ? { onDiagnostic: options.onDiagnostic } : {}),
    ...(options.onCloseResult ? { onCloseResult: options.onCloseResult } : {}),
    onCleanupPending: () => {
      cleanupPendingCount++;
      options.onCleanupPending?.();
    }
  });
  return { controller, host, removedProfiles, get cleanupPendingCount() { return cleanupPendingCount; } };
}

async function openBrowser(
  controller: ReferenceBrowserController,
  window = createWindow()
): Promise<{ browserId: string; window: ReferenceBrowserWindow }> {
  const opened = await controller.open(window, "synthetic-reference");
  assert.equal(opened.kind, "ready");
  if (opened.kind !== "ready") throw new Error("The fake browser did not open.");
  return { browserId: opened.browserId, window };
}

function makeFixtureTask(overrides: Partial<ReferenceBrowserFixtureTaskBinding> = {}) {
  let active = true;
  const reevaluated: Uint8Array[] = [];
  const task: ReferenceBrowserFixtureTaskBinding = {
    taskId: "synthetic-task",
    taskGeneration: 1,
    sessionId: "synthetic-session",
    sessionGeneration: 1,
    isCurrent: () => active,
    reevaluateCurrentViewport: async (png) => {
      reevaluated.push(new Uint8Array(png));
      return "ready";
    },
    ...overrides
  };
  return {
    task,
    reevaluated,
    stop: () => { active = false; }
  };
}

function fixtureDriverOptions(
  host: FakeHost,
  driver: FakeFixtureDriver,
  task: ReferenceBrowserFixtureTaskBinding
) {
  return {
    host,
    fixtureDebugging: { port: 43210 },
    fixtureTask: task,
    createFixtureObservationDriver: async (binding: ReferenceBrowserFixtureDriverBinding) => {
      assert.equal(binding.port, 43210);
      assert.equal(binding.processId, host.debugIdentity.processId);
      assert.equal(binding.targetId, host.debugIdentity.targetId);
      assert.equal(binding.isCurrent(), true);
      return driver;
    }
  };
}

async function openManualFixture(windowId: number) {
  const host = new FakeHost();
  const driver = new FakeFixtureDriver();
  const fixtureTask = makeFixtureTask();
  const { controller } = makeController(
    fixtureDriverOptions(host, driver, fixtureTask.task)
  );
  const { browserId, window } = await openBrowser(controller, createWindow(windowId));
  const initial = await controller.state(window, browserId);
  assert.equal(initial.kind, "ready");
  if (initial.kind !== "ready") throw new Error("The fixture driver did not open.");
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 20, height: 10, sequence: 1, overlayEpoch: 0
  });
  const manual = await controller.takeOver(window, browserId, initial.controlEpoch);
  assert.equal(manual.kind, "ready");
  if (manual.kind !== "ready") throw new Error("Manual takeover did not complete.");
  return { controller, host, driver, fixtureTask, browserId, window, manual };
}

async function createFixtureDebugEndpoint(targetId: string) {
  let debugPort = 0;
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.url === "/json/version") {
      response.end(JSON.stringify({
        webSocketDebuggerUrl: `ws://127.0.0.1:${debugPort}/devtools/browser/owned`
      }));
      return;
    }
    if (request.url === "/json/list") {
      response.end(JSON.stringify([{
        id: targetId,
        type: "page",
        url: "data:text/html,synthetic",
        webSocketDebuggerUrl: `ws://127.0.0.1:${debugPort}/devtools/page/${targetId}`
      }]));
      return;
    }
    response.writeHead(404);
    response.end("{}");
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("The fake listener did not start.");
  debugPort = address.port;
  return { server, port: address.port };
}

function createPlaywrightFixture(
  screenshot: () => Promise<Uint8Array>,
  url = "data:text/html,synthetic"
) {
  const page = Object.assign(new EventEmitter(), {
    url: () => url,
    mainFrame: () => ({ url: () => url }),
    screenshot
  });
  const context = Object.assign(new EventEmitter(), {
    pages: () => [page]
  });
  const browser = Object.assign(new EventEmitter(), {
    contexts: () => [context],
    close: async () => { browser.emit("disconnected"); }
  });
  return { browser, context, page };
}

function makeFixtureDriverBinding(port: number, targetId: string): ReferenceBrowserFixtureDriverBinding {
  return {
    port,
    processId: 1234,
    targetId,
    getNativeIdentity: async () => ({ processId: 1234, targetId }),
    getListenerStatus: () => "owned",
    isCurrent: () => true,
    onInvalid: () => undefined
  };
}

test("Playwright adapter connects only to the attested synthetic target and drains a stale shot", async (t) => {
  const targetId = "b".repeat(32);
  const endpoint = await createFixtureDebugEndpoint(targetId);
  t.after(() => new Promise<void>((resolve) => endpoint.server.close(() => resolve())));
  let releaseScreenshot!: (png: Uint8Array) => void;
  let screenshotStarted!: () => void;
  const started = new Promise<void>((resolve) => { screenshotStarted = resolve; });
  const stalePng = makePng(30, 15);
  const fixture = createPlaywrightFixture(
    () => {
      screenshotStarted();
      return new Promise((resolve) => { releaseScreenshot = resolve; });
    }
  );
  const connectionCalls: unknown[][] = [];
  let loopbackDebugOperations = 0;
  const driver = await connectFixtureObservationDriver(
    makeFixtureDriverBinding(endpoint.port, targetId),
    {
      onLoopbackOperation: () => { loopbackDebugOperations++; },
      connectOverCDP: async (...args: unknown[]) => {
        connectionCalls.push(args);
        return fixture.browser;
      }
    } as {
      connectOverCDP(endpoint: string, options: { timeout: number }): Promise<unknown>;
    }
  );
  assert.deepEqual(connectionCalls, [[
    `ws://127.0.0.1:${endpoint.port}/devtools/browser/owned`,
    { timeout: 10_000 }
  ]]);
  assert.equal(loopbackDebugOperations, 4);

  driver.resume();
  const staleObservation = driver.observe();
  await started;
  driver.pause();
  const drained = driver.drain();
  releaseScreenshot(stalePng);
  await assert.rejects(staleObservation, /became stale/);
  await drained;
  assert.equal(stalePng[0], 0);
  assert.ok(loopbackDebugOperations > 4);

  const currentPng = makePng(30, 15);
  fixture.page.screenshot = async () => currentPng;
  const current = await driver.observeCurrentViewport();
  assert.deepEqual(current, currentPng);
  await driver.close();
});

test("Playwright adapter rejects a foreign listener and a non-synthetic target", async (t) => {
  const targetId = "c".repeat(32);
  const endpoint = await createFixtureDebugEndpoint(targetId);
  t.after(() => new Promise<void>((resolve) => endpoint.server.close(() => resolve())));
  let connectionCount = 0;
  const foreignBinding = makeFixtureDriverBinding(endpoint.port, targetId);
  foreignBinding.getListenerStatus = () => "foreign";
  await assert.rejects(
    connectFixtureObservationDriver(foreignBinding, {
      connectOverCDP: async () => {
        connectionCount++;
        throw new Error("Must not connect to a foreign listener.");
      }
    }),
    /connection failed/
  );
  assert.equal(connectionCount, 0);

  const fixture = createPlaywrightFixture(async () => makePng(30, 15), "https://example.test/");
  await assert.rejects(
    connectFixtureObservationDriver(
      makeFixtureDriverBinding(endpoint.port, targetId),
      { connectOverCDP: async () => fixture.browser }
    ),
    /connection failed/
  );
  assert.equal(fixture.browser.listenerCount("disconnected"), 0);
});

test("Playwright fixture driver observes screenshots without page-control APIs", async () => {
  const source = await readFile("test/native/reference-browser-playwright-driver.cjs", "utf8");
  assert.match(source, /page\.screenshot\(/);
  assert.doesNotMatch(
    source,
    /page\.(?:goto|click|dblclick|fill|type|press|evaluate|evaluateHandle|locator|addInitScript|exposeFunction|route|keyboard|mouse)\b/
  );
});

test("fixture handoff drains old observations and returns only a fresh current viewport", async () => {
  const host = new FakeHost();
  const driver = new FakeFixtureDriver();
  const fixtureTask = makeFixtureTask();
  const { controller, removedProfiles } = makeController(
    fixtureDriverOptions(host, driver, fixtureTask.task)
  );
  const { browserId, window } = await openBrowser(controller, createWindow(70));
  const initial = await controller.state(window, browserId);
  assert.equal(initial.kind, "ready");
  if (initial.kind !== "ready") throw new Error("The fixture driver did not open.");
  assert.equal(initial.protocolVersion, 2);
  assert.equal(initial.driverKind, "synthetic-fixture");
  assert.equal(initial.taskBound, true);
  assert.equal(host.manualInputEnabled, false);
  assert.equal(driver.paused, false);

  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 20, height: 10, sequence: 1, overlayEpoch: 0
  });
  let resolveOldObservation!: (png: Uint8Array) => void;
  const stalePng = makePng(30, 15);
  driver.pendingObservation = new Promise((resolve) => {
    resolveOldObservation = resolve;
  });
  const observationStarted = new Promise<void>((resolve) => {
    driver.observeStarted = resolve;
  });
  const oldCapture = controller.captureLocal(window, browserId);
  const oldCaptureRejected = assert.rejects(oldCapture, /cancelled/);
  await observationStarted;

  const takeover = controller.takeOver(window, browserId, initial.controlEpoch);
  assert.equal(host.manualInputEnabled, false);
  assert.equal(driver.paused, true);
  resolveOldObservation(stalePng);
  const manual = await takeover;
  await oldCaptureRejected;
  assert.equal(manual.kind, "ready");
  if (manual.kind !== "ready") throw new Error("Manual takeover did not complete.");
  assert.equal(manual.controlState, "manual");
  assert.equal(manual.controlEpoch, initial.controlEpoch + 1);
  assert.equal(host.manualInputEnabled, true);
  assert.equal(stalePng[0], 0);

  const callCountAtManualAck = driver.calls.length;
  await assert.rejects(
    controller.takeOver(window, browserId, manual.controlEpoch),
    /stale or unavailable/
  );
  assert.equal(driver.calls.length, callCountAtManualAck);
  const handoffEvents: string[] = [];
  const releaseFocus = host.releaseFocus.bind(host);
  host.releaseFocus = () => {
    handoffEvents.push("releaseFocus");
    return releaseFocus();
  };
  const setManualInput = host.setManualInput.bind(host);
  host.setManualInput = (enabled) => {
    if (!enabled) {
      driver.calls.push("native-gate-closed");
      handoffEvents.push("gate-closed");
    }
    return setManualInput(enabled);
  };
  const observeCurrentViewport = driver.observeCurrentViewport.bind(driver);
  driver.observeCurrentViewport = () => {
    handoffEvents.push("fresh-observe");
    return observeCurrentViewport();
  };
  const reevaluateCurrentViewport =
    fixtureTask.task.reevaluateCurrentViewport.bind(fixtureTask.task);
  fixtureTask.task.reevaluateCurrentViewport = async (png) => {
    handoffEvents.push("reevaluate-ready");
    return reevaluateCurrentViewport(png);
  };
  const resume = driver.resume.bind(driver);
  driver.resume = () => {
    handoffEvents.push("resume");
    resume();
  };
  const returned = await controller.giveControlBack(window, browserId, manual.controlEpoch);
  assert.equal(returned.kind, "ready");
  if (returned.kind !== "ready") throw new Error("Control return did not complete.");
  assert.equal(returned.controlState, "agent");
  assert.equal(returned.controlEpoch, manual.controlEpoch + 1);
  assert.equal(host.manualInputEnabled, false);
  assert.equal(driver.paused, false);
  assert.deepEqual(handoffEvents, [
    "releaseFocus", "gate-closed", "fresh-observe", "reevaluate-ready", "resume"
  ]);
  assert.ok(
    driver.calls.indexOf("native-gate-closed") <
      driver.calls.indexOf("observeCurrentViewport")
  );
  assert.equal(driver.calls.at(-2), "observeCurrentViewport");
  assert.deepEqual(fixtureTask.reevaluated, [makePng(30, 15)]);

  assert.deepEqual(await controller.close(window, browserId), { kind: "closed" });
  assert.equal(driver.closed, true);
  assert.equal(removedProfiles.length, 1);
});

test("return stops when the native input gate does not acknowledge closure", async () => {
  const host = new FakeHost();
  const driver = new FakeFixtureDriver();
  const fixtureTask = makeFixtureTask();
  const { controller } = makeController(
    fixtureDriverOptions(host, driver, fixtureTask.task)
  );
  const { browserId, window } = await openBrowser(controller, createWindow(701));
  const initial = await controller.state(window, browserId);
  assert.equal(initial.kind, "ready");
  if (initial.kind !== "ready") throw new Error("The fixture driver did not open.");
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 20, height: 10, sequence: 1, overlayEpoch: 0
  });
  const manual = await controller.takeOver(window, browserId, initial.controlEpoch);
  assert.equal(manual.kind, "ready");
  if (manual.kind !== "ready") throw new Error("Manual takeover did not complete.");

  const setManualInput = host.setManualInput.bind(host);
  host.setManualInput = (enabled) => enabled ? setManualInput(true) : false;
  const stopped = await controller.giveControlBack(window, browserId, manual.controlEpoch);

  assert.equal(stopped.kind, "stopped");
  if (stopped.kind === "stopped") assert.equal(stopped.reason, "operation-failed");
  assert.equal(driver.calls.includes("observeCurrentViewport"), false);
  assert.deepEqual(fixtureTask.reevaluated, []);
  assert.equal(driver.paused, true);
  assert.equal(host.closed, true);
});

for (const [label, release] of [
  ["returns false", () => false],
  ["throws", () => { throw new Error("Focus release failed."); }]
] as const) {
  test(`return stops when native focus release ${label}`, async () => {
    const { controller, host, driver, fixtureTask, browserId, window, manual } =
      await openManualFixture(label === "returns false" ? 702 : 703);
    host.releaseFocus = release;

    const stopped = await controller.giveControlBack(window, browserId, manual.controlEpoch);

    assert.equal(stopped.kind, "stopped");
    if (stopped.kind === "stopped") assert.equal(stopped.reason, "operation-failed");
    assert.equal(driver.calls.includes("observeCurrentViewport"), false);
    assert.deepEqual(fixtureTask.reevaluated, []);
    assert.equal(driver.paused, true);
    assert.equal(host.manualInputEnabled, false);
    assert.equal(host.closed, true);
  });
}

test("return stops when the native gate reports closure but remains enabled", async () => {
  const { controller, host, driver, fixtureTask, browserId, window, manual } =
    await openManualFixture(704);
  const setManualInput = host.setManualInput.bind(host);
  host.setManualInput = (enabled) => {
    if (!enabled) return true;
    return setManualInput(true);
  };

  const stopped = await controller.giveControlBack(window, browserId, manual.controlEpoch);

  assert.equal(stopped.kind, "stopped");
  if (stopped.kind === "stopped") assert.equal(stopped.reason, "operation-failed");
  assert.equal(driver.calls.includes("observeCurrentViewport"), false);
  assert.deepEqual(fixtureTask.reevaluated, []);
  assert.equal(driver.paused, true);
  assert.equal(host.manualInputEnabled, false);
  assert.equal(host.closed, true);
});

test("return stops when foreign capture prevents native gate closure", async () => {
  const { controller, host, driver, fixtureTask, browserId, window, manual } =
    await openManualFixture(705);
  let foreignCapture = true;
  const setManualInput = host.setManualInput.bind(host);
  host.setManualInput = (enabled) => {
    if (!enabled && foreignCapture) return false;
    return setManualInput(enabled);
  };

  const stopped = await controller.giveControlBack(window, browserId, manual.controlEpoch);

  assert.equal(stopped.kind, "stopped");
  if (stopped.kind === "stopped") assert.equal(stopped.reason, "operation-failed");
  assert.equal(foreignCapture, true);
  assert.equal(driver.calls.includes("observeCurrentViewport"), false);
  assert.deepEqual(fixtureTask.reevaluated, []);
  assert.equal(driver.paused, true);
  assert.equal(host.manualInputEnabled, false);
  assert.equal(host.closed, true);
});

test("fixture driver refuses stale task generations and never falls back to manual-only", async () => {
  const host = new FakeHost();
  const driver = new FakeFixtureDriver();
  const fixtureTask = makeFixtureTask();
  const result = makeController(fixtureDriverOptions(host, driver, fixtureTask.task));
  const { browserId, window } = await openBrowser(result.controller, createWindow(71));
  await result.controller.state(window, browserId);
  fixtureTask.task.taskGeneration++;
  await assert.rejects(result.controller.state(window, browserId), /task is no longer available/);
  assert.deepEqual(await result.controller.close(window, browserId), { kind: "closed" });
  assert.equal(driver.closed, true);
  assert.equal(host.closed, true);
  assert.equal(result.removedProfiles.length, 1);

  const noDriverHost = new FakeHost();
  const noDriver = makeController({
    host: noDriverHost,
    fixtureDebugging: { port: 43210 },
    fixtureTask: makeFixtureTask().task
  });
  assert.deepEqual(
    await noDriver.controller.open(createWindow(72), "synthetic-reference"),
    { kind: "unavailable", reason: "observation-driver-unavailable" }
  );
  assert.equal(noDriverHost.ready, false);
  assert.equal(noDriverHost.manualInputEnabled, false);
});

test("cancelling Playwright attachment closes its late driver before profile cleanup", async () => {
  const host = new FakeHost();
  const driver = new FakeFixtureDriver();
  const task = makeFixtureTask();
  let resolveDriver!: (value: ReferenceBrowserFixtureObservationDriver) => void;
  let signalStarted!: () => void;
  const started = new Promise<void>((resolve) => { signalStarted = resolve; });
  const result = makeController({
    host,
    fixtureDebugging: { port: 43210 },
    fixtureTask: task.task,
    createFixtureObservationDriver: async () => {
      signalStarted();
      return new Promise((resolve) => { resolveDriver = resolve; });
    }
  });
  const window = createWindow(74);
  const opening = result.controller.open(window, "synthetic-reference");
  await started;
  const closing = result.controller.invalidate(window);
  resolveDriver(driver);

  assert.deepEqual(await closing, { kind: "closed" });
  await assert.rejects(opening, /owner changed/);
  assert.equal(driver.closed, true);
  assert.equal(host.closed, true);
  assert.equal(result.removedProfiles.length, 1);
});

test("overlay hide closes manual input before drain and needs a fresh matching layout to show", async () => {
  const host = new FakeHost();
  const driver = new FakeFixtureDriver();
  const fixtureTask = makeFixtureTask();
  const { controller } = makeController(fixtureDriverOptions(host, driver, fixtureTask.task));
  const { browserId, window } = await openBrowser(controller, createWindow(73));
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 20, height: 10, sequence: 1, overlayEpoch: 0
  });
  const beforeOverlay = await controller.takeOver(window, browserId, 0);
  assert.equal(beforeOverlay.kind, "ready");
  assert.equal(host.manualInputEnabled, true);
  const order: string[] = [];
  const setManualInput = host.setManualInput.bind(host);
  host.setManualInput = (enabled) => {
    order.push(`input:${enabled}`);
    return setManualInput(enabled);
  };
  const drain = driver.drain.bind(driver);
  driver.drain = async () => {
    order.push("drain");
    await drain();
  };

  const hidden = await controller.hideForOverlay(window, browserId, 0);
  assert.ok(order.indexOf("input:false") < order.indexOf("drain"));
  assert.equal(hidden.kind, "ready");
  if (hidden.kind !== "ready") throw new Error("The overlay hide did not complete.");
  assert.equal(hidden.overlayHidden, true);
  assert.equal(hidden.overlayEpoch, 1);
  assert.equal(host.visible, false);
  assert.equal(host.manualInputEnabled, false);
  assert.ok(host.focusReleases > 0);
  assert.equal(driver.paused, true);
  await assert.rejects(
    controller.layout(window, browserId, {
      x: 0, y: 0, width: 20, height: 10, sequence: 2, overlayEpoch: 0
    }),
    /overlay epoch is stale/
  );

  const released = await controller.releaseOverlay(window, browserId, hidden.overlayEpoch);
  assert.equal(released.kind, "ready");
  if (released.kind !== "ready") throw new Error("The overlay release did not complete.");
  assert.equal(released.overlayEpoch, 2);
  assert.equal(released.visible, false);
  assert.equal(host.visible, false);
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 20, height: 10, sequence: 2, overlayEpoch: released.overlayEpoch
  });
  assert.equal(host.visible, true);
  assert.equal(driver.paused, true);
  assert.equal(host.manualInputEnabled, true);
  await assert.rejects(
    controller.releaseOverlay(window, browserId, released.overlayEpoch),
    /overlay request is stale/
  );
  await controller.close(window, browserId);
});

test("overlay hide supersedes a takeover that is waiting for the driver drain", async () => {
  const host = new FakeHost();
  const driver = new FakeFixtureDriver();
  const task = makeFixtureTask();
  const { controller } = makeController(fixtureDriverOptions(host, driver, task.task));
  const { browserId, window } = await openBrowser(controller, createWindow(75));
  const initial = await controller.state(window, browserId);
  assert.equal(initial.kind, "ready");
  if (initial.kind !== "ready") throw new Error("The fixture driver did not open.");
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 20, height: 10, sequence: 1, overlayEpoch: 0
  });

  let releaseDrain!: () => void;
  const drainGate = new Promise<void>((resolve) => { releaseDrain = resolve; });
  let signalDrain!: () => void;
  const drainStarted = new Promise<void>((resolve) => { signalDrain = resolve; });
  const drain = driver.drain.bind(driver);
  driver.drain = async () => {
    signalDrain();
    await drainGate;
    await drain();
  };

  const resumesBeforeTakeover = driver.calls.filter((call) => call === "resume").length;
  const takeover = controller.takeOver(window, browserId, initial.controlEpoch);
  await drainStarted;
  const hiding = controller.hideForOverlay(window, browserId, 0);
  releaseDrain();
  const [handoffState, hidden] = await Promise.all([takeover, hiding]);

  assert.equal(handoffState.kind, "ready");
  if (handoffState.kind !== "ready" || hidden.kind !== "ready") {
    throw new Error("The overlay and takeover did not settle.");
  }
  assert.equal(hidden.overlayHidden, true);
  assert.equal(handoffState.controlState, "agent");
  assert.equal(host.manualInputEnabled, false);
  assert.ok(!host.nativeCalls.includes("setManualInput(true)"));
  assert.equal(driver.paused, true);
  assert.equal(driver.calls.filter((call) => call === "resume").length, resumesBeforeTakeover);
  await controller.close(window, browserId);
});

test("overlay hide supersedes a return while fixture-task reevaluation is pending", async () => {
  const host = new FakeHost();
  const driver = new FakeFixtureDriver();
  let finishReevaluation!: (result: "ready") => void;
  let signalReevaluation!: () => void;
  const reevaluationStarted = new Promise<void>((resolve) => {
    signalReevaluation = resolve;
  });
  const task = makeFixtureTask({
    reevaluateCurrentViewport: async () => {
      signalReevaluation();
      return new Promise((resolve) => { finishReevaluation = resolve; });
    }
  });
  const { controller } = makeController(fixtureDriverOptions(host, driver, task.task));
  const { browserId, window } = await openBrowser(controller, createWindow(76));
  const initial = await controller.state(window, browserId);
  assert.equal(initial.kind, "ready");
  if (initial.kind !== "ready") throw new Error("The fixture driver did not open.");
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 20, height: 10, sequence: 1, overlayEpoch: 0
  });
  const manual = await controller.takeOver(window, browserId, initial.controlEpoch);
  assert.equal(manual.kind, "ready");
  if (manual.kind !== "ready") throw new Error("Manual takeover did not complete.");

  const returning = controller.giveControlBack(window, browserId, manual.controlEpoch);
  await reevaluationStarted;
  const hidden = await controller.hideForOverlay(window, browserId, 0);
  assert.equal(hidden.kind, "ready");
  if (hidden.kind !== "ready") throw new Error("The overlay hide did not complete.");
  const resumesAfterHide = driver.calls.filter((call) => call === "resume").length;
  finishReevaluation("ready");
  const returned = await returning;

  assert.equal(returned.kind, "ready");
  if (returned.kind !== "ready") throw new Error("The pending return did not settle.");
  assert.equal(returned.overlayHidden, true);
  assert.equal(returned.controlState, "manual");
  assert.equal(host.manualInputEnabled, false);
  assert.equal(driver.paused, true);
  assert.equal(driver.calls.filter((call) => call === "resume").length, resumesAfterHide);
  await controller.close(window, browserId);
});

test("open reports a hidden-browser failure and closes the owned profile", async () => {
  const host = new FakeHost();
  host.failHide = true;
  const diagnostics: ReferenceBrowserDiagnostic[] = [];
  const closeResults: { kind: "closed" | "cleanup-pending" }[] = [];
  const result = makeController({
    host,
    onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
    onCloseResult: (closeResult) => closeResults.push(closeResult)
  });

  assert.deepEqual(
    await result.controller.open(createWindow(77), "synthetic-reference"),
    { kind: "unavailable", reason: "initialization-failed" }
  );
  assert.deepEqual(diagnostics, [{ phase: "open", step: "hide", hresult: null }]);
  assert.deepEqual(closeResults, [{ kind: "closed" }]);
  assert.equal(host.closed, true);
  assert.equal(result.removedProfiles.length, 1);
});

test("open reports an input-gate failure at the gate-off stage", async () => {
  const host = new FakeHost();
  const setManualInput = host.setManualInput.bind(host);
  let failGateOff = true;
  host.setManualInput = (enabled) => {
    if (!enabled && failGateOff) {
      failGateOff = false;
      return false;
    }
    return setManualInput(enabled);
  };
  const diagnostics: ReferenceBrowserDiagnostic[] = [];
  const result = makeController({
    host,
    onDiagnostic: (diagnostic) => diagnostics.push(diagnostic)
  });

  assert.deepEqual(
    await result.controller.open(createWindow(78), "synthetic-reference"),
    { kind: "unavailable", reason: "initialization-failed" }
  );
  assert.deepEqual(diagnostics, [{ phase: "open", step: "gate-off", hresult: null }]);
  assert.equal(host.closed, true);
  assert.equal(result.removedProfiles.length, 1);
});

test("fixture browser clips DIP layout, captures a bounded local PNG, and closes cleanly", async () => {
  const closeResults: { kind: "closed" | "cleanup-pending" }[] = [];
  const { controller, host, removedProfiles } = makeController({
    onCloseResult: (result) => closeResults.push(result)
  });
  const { browserId, window } = await openBrowser(controller);

  await controller.layout(window, browserId, {
    x: -5, y: -2, width: 50, height: 40, sequence: 1, overlayEpoch: 0
  });
  assert.deepEqual(host.bounds, { x: 0, y: 0, width: 68, height: 57 });
  assert.equal(host.visible, true);

  const capture = await controller.captureLocal(window, browserId);
  assert.equal(capture.kind, "local-only");
  assert.equal(capture.pixelWidth, 68);
  assert.equal(capture.pixelHeight, 57);
  assert.equal(capture.browserId, browserId);
  assert.equal(capture.capturedAt, "2026-11-05T00:00:00.000Z");
  assert.equal(
    capture.sha256,
    createHash("sha256").update(capture.png).digest("hex")
  );
  assert.equal(capture.ownerGeneration, 1);
  assert.equal(capture.navigationGeneration, 1);
  assert.equal(capture.supplyState, "unreviewed");
  assert.equal(capture.maySend, false);

  await controller.layout(window, browserId, {
    x: 10, y: 10, width: 0, height: 20, sequence: 2, overlayEpoch: 0
  });
  assert.equal(host.visible, false);
  await assert.rejects(
    controller.layout(window, browserId, {
      x: 0, y: 0, width: 10, height: 10, sequence: 2, overlayEpoch: 0
    }),
    /stale/
  );
  await assert.rejects(controller.captureLocal(window, browserId), /Show the fixture browser/);

  assert.deepEqual(await controller.close(window, browserId), { kind: "closed" });
  assert.deepEqual(await controller.close(window, browserId), { kind: "closed" });
  assert.equal(host.closed, true);
  assert.equal(removedProfiles.length, 1);
  assert.deepEqual(closeResults, [{ kind: "closed" }]);
});

test("close waits for and removes a profile allocated after invalidation", async () => {
  let releaseProfile!: (profilePath: string) => void;
  const profileGate = new Promise<string>((resolve) => {
    releaseProfile = resolve;
  });
  const result = makeController({ createProfile: () => profileGate });
  const window = createWindow(7);
  const opening = result.controller.open(window, "synthetic-reference");

  result.controller.invalidate(window);
  releaseProfile(path.join(tempRoot, "demo-creator-reference-browser-late"));

  await assert.rejects(opening, /browser owner changed/);
  assert.equal(result.host.closed, false);
  assert.deepEqual(result.removedProfiles, [
    path.join(tempRoot, "demo-creator-reference-browser-late")
  ]);
});

test("native promise settlement defers open, layout, and capture cleanup until callbacks return", async () => {
  const host = new FakeHost();
  host.useNativeCallbackPromises = true;
  const closeResults: { kind: "closed" | "cleanup-pending" }[] = [];
  const result = makeController({
    host,
    onCloseResult: (closeResult) => closeResults.push(closeResult)
  });
  const window = createWindow(11);
  const openAndLayout = result.controller.open(window, "synthetic-reference").then(async (opened) => {
    assert.equal(opened.kind, "ready");
    if (opened.kind !== "ready") throw new Error("The fake browser did not open.");
    await result.controller.layout(window, opened.browserId, {
      x: 0, y: 0, width: 20, height: 10, sequence: 1, overlayEpoch: 0
    });
    return opened;
  });
  const { browserId } = await openAndLayout;
  assert.deepEqual(host.nativeReentries, []);

  host.captureBytes = makePng(19, 9);
  let closeResult: { kind: "closed" | "cleanup-pending" } | undefined;
  try {
    await assert.rejects(
      result.controller.captureLocal(window, browserId),
      /does not match the browser viewport/
    );
  } finally {
    closeResult = await result.controller.close(window, browserId);
  }

  assert.deepEqual(host.nativeReentries, []);
  assert.deepEqual(closeResult, { kind: "closed" });
  assert.deepEqual(closeResults, [{ kind: "closed" }]);
  assert.equal(host.closed, true);
  assert.equal(result.removedProfiles.length, 1);
});

test("native promise rejection defers initialization cleanup until callbacks return", async () => {
  const host = new FakeHost();
  host.useNativeCallbackPromises = true;
  host.rejectFixtureLoad = new Error("The synthetic fixture load failed.");
  const closeResults: { kind: "closed" | "cleanup-pending" }[] = [];
  const result = makeController({
    host,
    onCloseResult: (closeResult) => closeResults.push(closeResult)
  });

  assert.deepEqual(
    await result.controller.open(createWindow(12), "synthetic-reference"),
    { kind: "unavailable", reason: "initialization-failed" }
  );
  assert.deepEqual(host.nativeReentries, []);
  assert.deepEqual(closeResults, [{ kind: "closed" }]);
  assert.equal(host.closed, true);
  assert.equal(result.removedProfiles.length, 1);
});

test("an invalid profile path is retained and reported as cleanup pending", async () => {
  const outsideProfile = path.resolve(tempRoot, "..", "unowned-profile");
  const closeResults: { kind: "closed" | "cleanup-pending" }[] = [];
  const result = makeController({
    createProfile: async () => outsideProfile,
    onCloseResult: (closeResult) => closeResults.push(closeResult)
  });

  assert.deepEqual(
    await result.controller.open(createWindow(8), "synthetic-reference"),
    { kind: "unavailable", reason: "initialization-failed" }
  );
  assert.deepEqual(result.removedProfiles, []);
  assert.equal(result.cleanupPendingCount, 1);
  assert.deepEqual(closeResults, [{ kind: "cleanup-pending" }]);
});

test("owner changes discard pending capture bytes and invalidate the browser", async () => {
  const host = new FakeHost();
  let context: ReferenceBrowserContext = {
    projectFilePath: path.join(tempRoot, "fixture-project", "demo.yaml"),
    projectVersion: "version-1",
    requestId: "fixture-request"
  };
  const { controller, removedProfiles } = makeController({ host, getContext: () => context });
  const { browserId, window } = await openBrowser(controller, createWindow(2));
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 20, height: 10, sequence: 1, overlayEpoch: 0
  });

  let finishCapture!: (bytes: Uint8Array) => void;
  host.nextCapture = new Promise((resolve) => { finishCapture = resolve; });
  const capture = controller.captureLocal(window, browserId);
  context = { ...context, projectVersion: "version-2" };
  const lateBytes = makePng(30, 15);
  finishCapture(lateBytes);
  await assert.rejects(capture, /cancelled/);
  await controller.close(window, browserId);
  assert.deepEqual([...lateBytes], new Array(24).fill(0));
  assert.equal(host.closed, true);
  assert.equal(removedProfiles.length, 1);
});

test("oversized captures are rejected and cleared before they leave main", async () => {
  const host = new FakeHost();
  const { controller } = makeController({ host });
  const { browserId, window } = await openBrowser(controller, createWindow(3));
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 2, height: 2, sequence: 1, overlayEpoch: 0
  });
  const oversized = new Uint8Array(8 * 1024 * 1024 + 1);
  oversized[0] = 137;
  host.nextCapture = Promise.resolve(oversized);
  await assert.rejects(controller.captureLocal(window, browserId), /8 MiB/);
  assert.equal(oversized[0], 0);
  assert.equal(oversized.at(-1), 0);
  await controller.close(window, browserId);
});

test("exact viewport PNGs bypass normalization and keep their original bytes", async () => {
  const host = new FakeHost();
  const inputPng = makePng(30, 15);
  host.captureBytes = inputPng;
  let imageFactoryCalls = 0;
  const { controller, removedProfiles } = makeController({
    host,
    getScaleFactor: () => 1.5,
    createCaptureImage: () => {
      imageFactoryCalls++;
      throw new Error("Exact viewport captures must not be decoded.");
    }
  });
  const window = createWindow(30);
  const { browserId } = await openBrowser(controller, window);
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 20, height: 10, sequence: 1, overlayEpoch: 0
  });

  const capture = await controller.captureLocal(window, browserId);
  assert.equal(imageFactoryCalls, 0);
  assert.strictEqual(capture.png, inputPng);
  assert.equal(capture.pixelWidth, 30);
  assert.equal(capture.pixelHeight, 15);
  assert.equal(capture.sha256, createHash("sha256").update(inputPng).digest("hex"));
  assert.equal(capture.supplyState, "unreviewed");
  assert.equal(capture.maySend, false);
  assert.deepEqual(await controller.close(window, browserId), { kind: "closed" });
  assert.equal(removedProfiles.length, 1);
});

test("fractional-DIP PNG excess is cropped from the physical top-left and rehashed", async () => {
  const host = new FakeHost();
  const inputPng = makePng(1283, 1175);
  const outputPng = makePng(1281, 1173);
  host.captureBytes = inputPng;
  let cropRect: { x: number; y: number; width: number; height: number } | undefined;
  const { controller, removedProfiles } = makeController({
    host,
    getScaleFactor: () => 2.25,
    createCaptureImage: (png) => {
      assert.strictEqual(png, inputPng);
      return makeCaptureImage({
        sourceSize: { width: 1283, height: 1175 },
        croppedSize: { width: 1281, height: 1173 },
        output: outputPng,
        onCrop: (rect) => { cropRect = rect; }
      });
    }
  });
  const window = createWindow(31);
  window.getContentSize = () => [600, 550];
  const { browserId } = await openBrowser(controller, window);
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 1281 / 2.25, height: 1173 / 2.25, sequence: 1, overlayEpoch: 0
  });

  const capture = await controller.captureLocal(window, browserId);
  assert.deepEqual(cropRect, { x: 0, y: 0, width: 1281, height: 1173 });
  assert.equal(inputPng[0], 0);
  assert.deepEqual(capture.png, outputPng);
  assert.equal(capture.pixelWidth, 1281);
  assert.equal(capture.pixelHeight, 1173);
  assert.equal(capture.png.byteLength, outputPng.byteLength);
  assert.equal(capture.sha256, createHash("sha256").update(outputPng).digest("hex"));
  assert.equal(capture.supplyState, "unreviewed");
  assert.equal(capture.maySend, false);
  assert.deepEqual(await controller.close(window, browserId), { kind: "closed" });
  assert.equal(removedProfiles.length, 1);
  const source = await readFile("src/main/reference-browser.ts", "utf8");
  assert.match(source, /nativeImage\.createFromBuffer\(/);
  assert.match(source, /\{ scaleFactor: 1 \}/);
  assert.match(source, /const sourceSize = image\.getSize\(1\)/);
  assert.match(source, /image\.crop\(\{ x: 0, y: 0, width: bounds\.width, height: bounds\.height \}\)/);
  assert.match(source, /const croppedSize = cropped\.getSize\(1\)/);
});

test("owner changes during normalization discard both capture buffers", async () => {
  const host = new FakeHost();
  const inputPng = makePng(1283, 1175);
  const outputPng = makePng(1281, 1173);
  host.captureBytes = inputPng;
  let context: ReferenceBrowserContext = {
    projectFilePath: path.join(tempRoot, "fixture-project", "demo.yaml"),
    projectVersion: "version-1",
    requestId: "fixture-request"
  };
  const { controller, removedProfiles } = makeController({
    host,
    getContext: () => context,
    getScaleFactor: () => 2.25,
    createCaptureImage: () => makeCaptureImage({
      sourceSize: { width: 1283, height: 1175 },
      croppedSize: { width: 1281, height: 1173 },
      output: outputPng,
      onCrop: () => { context = { ...context, projectVersion: "version-2" }; }
    })
  });
  const window = createWindow(32);
  window.getContentSize = () => [600, 550];
  const { browserId } = await openBrowser(controller, window);
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 1281 / 2.25, height: 1173 / 2.25, sequence: 1, overlayEpoch: 0
  });

  await assert.rejects(controller.captureLocal(window, browserId), /cancelled/);
  assert.equal(inputPng[0], 0);
  assert.equal(outputPng[0], 0);
  assert.deepEqual(await controller.close(window, browserId), { kind: "closed" });
  assert.equal(host.closed, true);
  assert.equal(removedProfiles.length, 1);
});

test("viewport normalization rejects undersized, one-axis, out-of-range, and wrong-scale captures", async () => {
  const fractionalLayout = { width: 1281 / 2.25, height: 1173 / 2.25 };
  const scenarios: Array<{
    name: string;
    layout: { width: number; height: number };
    scaleFactor: number;
    inputPng: Uint8Array;
  }> = [
    {
      name: "undersized source",
      layout: fractionalLayout,
      scaleFactor: 2.25,
      inputPng: makePng(1280, 1175)
    },
    {
      name: "one-axis excess",
      layout: fractionalLayout,
      scaleFactor: 2.25,
      inputPng: makePng(1283, 1173)
    },
    {
      name: "excess beyond quantization bound",
      layout: fractionalLayout,
      scaleFactor: 2.25,
      inputPng: makePng(1284, 1175)
    },
    {
      name: "wrong stored scale",
      layout: { width: 854, height: 782 },
      scaleFactor: 1.5,
      inputPng: makePng(1283, 1175)
    },
    {
      name: "integer-DIP one-pixel excess",
      layout: { width: 568, height: 520 },
      scaleFactor: 2.25,
      inputPng: makePng(1279, 1170)
    },
    {
      name: "integer-DIP two-pixel excess",
      layout: { width: 568, height: 520 },
      scaleFactor: 2.25,
      inputPng: makePng(1280, 1172)
    }
  ];

  for (const [index, scenario] of scenarios.entries()) {
    const host = new FakeHost();
    host.captureBytes = scenario.inputPng;
    let imageFactoryCalls = 0;
    const { controller, removedProfiles } = makeController({
      host,
      getScaleFactor: () => scenario.scaleFactor,
      createCaptureImage: () => {
        imageFactoryCalls++;
        return makeCaptureImage({
          sourceSize: { width: 1283, height: 1175 },
          croppedSize: { width: 1281, height: 1173 },
          output: makePng(1281, 1173)
        });
      }
    });
    const window = createWindow(32 + index);
    window.getContentSize = () => [1000, 900];
    const { browserId } = await openBrowser(controller, window);
    await controller.layout(window, browserId, {
      x: 0,
      y: 0,
      width: scenario.layout.width,
      height: scenario.layout.height,
      sequence: 1,
      overlayEpoch: 0
    });

    await assert.rejects(
      controller.captureLocal(window, browserId),
      /does not match the browser viewport/,
      scenario.name
    );
    assert.equal(imageFactoryCalls, 0, scenario.name);
    assert.equal(scenario.inputPng[0], 0, scenario.name);
    assert.deepEqual(await controller.close(window, browserId), { kind: "closed" });
    assert.equal(removedProfiles.length, 1);
  }
});

test("viewport normalization rejects unknown scale and invalid or oversized image results", async () => {
  const oversizedOutput = new Uint8Array(8 * 1024 * 1024 + 1);
  oversizedOutput[0] = 137;
  oversizedOutput[oversizedOutput.length - 1] = 42;
  const scenarios: Array<{
    name: string;
    inputPng: Uint8Array;
    error: RegExp;
    sourceSize: { width: number; height: number };
    croppedSize: { width: number; height: number };
    output: Uint8Array;
    sourceEmpty?: boolean;
    unknownScale?: boolean;
    expectedImageFactoryCalls: number;
  }> = [
    {
      name: "unknown stored scale",
      inputPng: makePng(1283, 1175),
      error: /does not match the browser viewport/,
      sourceSize: { width: 1283, height: 1175 },
      croppedSize: { width: 1281, height: 1173 },
      output: makePng(1281, 1173),
      unknownScale: true,
      expectedImageFactoryCalls: 0
    },
    {
      name: "nonintegral decoded source size",
      inputPng: makePng(1283, 1175),
      error: /could not be normalized/,
      sourceSize: { width: 1283.5, height: 1175 },
      croppedSize: { width: 1281, height: 1173 },
      output: makePng(1281, 1173),
      sourceEmpty: false,
      expectedImageFactoryCalls: 1
    },
    {
      name: "native image decode failure",
      inputPng: makePng(1283, 1175),
      error: /could not be normalized/,
      sourceSize: { width: 1283, height: 1175 },
      croppedSize: { width: 1281, height: 1173 },
      output: makePng(1281, 1173),
      sourceEmpty: true,
      expectedImageFactoryCalls: 1
    },
    {
      name: "native crop returned the wrong dimensions",
      inputPng: makePng(1283, 1175),
      error: /could not be normalized/,
      sourceSize: { width: 1283, height: 1175 },
      croppedSize: { width: 1280, height: 1173 },
      output: makePng(1280, 1173),
      expectedImageFactoryCalls: 1
    },
    {
      name: "encoded crop exceeds the output limit",
      inputPng: makePng(1283, 1175),
      error: /8 MiB/,
      sourceSize: { width: 1283, height: 1175 },
      croppedSize: { width: 1281, height: 1173 },
      output: oversizedOutput,
      expectedImageFactoryCalls: 1
    }
  ];

  for (const [index, scenario] of scenarios.entries()) {
    const host = new FakeHost();
    host.captureBytes = scenario.inputPng;
    let imageFactoryCalls = 0;
    const { controller, removedProfiles } = makeController({
      host,
      getScaleFactor: () => 2.25,
      createCaptureImage: () => {
        imageFactoryCalls++;
        return makeCaptureImage({
          sourceSize: scenario.sourceSize,
          croppedSize: scenario.croppedSize,
          output: scenario.output,
          ...(scenario.sourceEmpty !== undefined ? { sourceEmpty: scenario.sourceEmpty } : {})
        });
      }
    });
    const window = createWindow(40 + index);
    window.getContentSize = () => [600, 550];
    const { browserId } = await openBrowser(controller, window);
    await controller.layout(window, browserId, {
      x: 0,
      y: 0,
      width: 1281 / 2.25,
      height: 1173 / 2.25,
      sequence: 1,
      overlayEpoch: 0
    });
    if (scenario.unknownScale) {
      const session = (controller as unknown as {
        sessions: Map<string, { scaleFactor: number | null }>;
      }).sessions.get(browserId);
      assert.ok(session);
      session.scaleFactor = null;
    }

    await assert.rejects(controller.captureLocal(window, browserId), scenario.error, scenario.name);
    assert.equal(imageFactoryCalls, scenario.expectedImageFactoryCalls, scenario.name);
    assert.equal(scenario.inputPng[0], 0, scenario.name);
    if (scenario.output === oversizedOutput) {
      assert.equal(oversizedOutput[0], 0);
      assert.equal(oversizedOutput.at(-1), 0);
    }
    assert.deepEqual(await controller.close(window, browserId), { kind: "closed" });
    assert.equal(removedProfiles.length, 1);
  }
});

test("synthetic capture mismatch reports numeric diagnostics and keeps the original rejection", async () => {
  const host = new FakeHost();
  const diagnostics: ReferenceBrowserDiagnostic[] = [];
  const order: string[] = [];
  let scaleFactor = 1.5;
  const result = makeController({
    host,
    getScaleFactor: () => scaleFactor,
    onDiagnostic: (diagnostic) => {
      diagnostics.push(diagnostic);
      order.push("diagnostic");
    }
  });
  const { browserId, window } = await openBrowser(result.controller, createWindow(14));
  await result.controller.layout(window, browserId, {
    x: 0, y: 0, width: 20, height: 10, sequence: 1, overlayEpoch: 0
  });
  scaleFactor = 2;
  host.captureBytes = makePng(17, 9);

  let returnedCapture: unknown;
  let closeResult: { kind: "closed" | "cleanup-pending" } | undefined;
  try {
    await assert.rejects(
      (async () => {
        returnedCapture = await result.controller.captureLocal(window, browserId);
      })(),
      (error: unknown) => {
        order.push("rejection");
        return error instanceof Error &&
          error.message === "The captured image does not match the browser viewport.";
      }
    );
  } finally {
    closeResult = await result.controller.close(window, browserId);
  }

  assert.equal(returnedCapture, undefined);
  assert.deepEqual(order, ["diagnostic", "rejection"]);
  assert.deepEqual(diagnostics, [{
    phase: "capture",
    step: "viewport-mismatch",
    hresult: null,
    expectedWidth: 30,
    expectedHeight: 15,
    pngWidth: 17,
    pngHeight: 9,
    scaleFactor: 1.5,
    captureDpi: 144,
    rasterizationScale: 1.5,
    rasterizationScaleHresult: "0x00000000",
    controllerWidth: 30,
    controllerHeight: 15,
    controllerBoundsHresult: "0x00000000"
  }]);
  assert.deepEqual(closeResult, { kind: "closed" });
  assert.equal(host.closed, true);
  assert.equal(result.removedProfiles.length, 1);
});

test("overlay handoff requires an acknowledged native hide before release", async () => {
  const host = new FakeHost();
  const { controller } = makeController({ host });
  const { browserId, window } = await openBrowser(controller, createWindow(6));
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 20, height: 10, sequence: 1, overlayEpoch: 0
  });
  host.failHide = true;

  const state = await controller.hideForOverlay(window, browserId, 0);
  assert.equal(state.kind, "stopped");
  if (state.kind === "stopped") {
    assert.equal(state.reason, "operation-failed");
    assert.equal(state.overlayHidden, false);
  }
  assert.equal(host.closed, true);
  assert.equal(host.manualInputEnabled, false);
});

test("uncertain process exit keeps the owned profile and reports cleanup pending", async () => {
  const host = new FakeHost();
  host.processExited = false;
  const result = makeController({ host });
  const { browserId, window } = await openBrowser(result.controller, createWindow(5));

  assert.deepEqual(await result.controller.close(window, browserId), { kind: "cleanup-pending" });
  assert.equal(result.removedProfiles.length, 0);
  assert.equal(result.cleanupPendingCount, 1);
});

test("native process failure closes the browser and removes its owned profile", async () => {
  const result = makeController();
  const { browserId, window } = await openBrowser(result.controller, createWindow(6));
  result.host.processFailed = true;
  result.host.processFailure?.();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(await result.controller.close(window, browserId), { kind: "closed" });

  assert.equal(result.host.closed, true);
  assert.equal(result.removedProfiles.length, 1);
  const stopped = await result.controller.state(window, browserId);
  assert.equal(stopped.kind, "stopped");
  if (stopped.kind === "stopped") assert.equal(stopped.reason, "operation-failed");
});

test("native diagnostics reach only the main-process observer", async () => {
  const diagnostics: ReferenceBrowserDiagnostic[] = [];
  const result = makeController({ onDiagnostic: (diagnostic) => diagnostics.push(diagnostic) });
  const { browserId, window } = await openBrowser(result.controller);
  const harness = await readFile("test/native/reference-browser-harness.cjs", "utf8");
  const event: ReferenceBrowserDiagnostic = {
    phase: "load",
    step: "cancel-navigation",
    hresult: "0x00000000",
    cancelledUriScheme: "data",
    mimePrefix: "text/html",
    webErrorStatus: 5,
    httpStatus: 403
  };
  const inputGateEvent: ReferenceBrowserDiagnostic = {
    phase: "input-gate",
    step: "focus-capture",
    hresult: null
  };

  result.host.diagnostic?.(event);
  result.host.diagnostic?.(inputGateEvent);

  assert.deepEqual(diagnostics, [event, inputGateEvent]);
  assert.match(harness, /cancelledUriScheme[\s\S]*mimePrefix[\s\S]*webErrorStatus[\s\S]*httpStatus/);
  assert.doesNotMatch(harness, /foreignChildMatchesBrowserProcess/);
  assert.match(harness, /expectedWidth[\s\S]*expectedHeight[\s\S]*pngWidth[\s\S]*pngHeight[\s\S]*scaleFactor/);
  assert.match(harness, /captureDpi[\s\S]*rasterizationScale[\s\S]*controllerWidth[\s\S]*controllerHeight/);
  assert.match(harness, /rasterizationScaleHresult[\s\S]*controllerBoundsHresult/);
  assert.doesNotMatch(harness, /\.\.\.diagnostic(?!Report)/);
  await result.controller.close(window, browserId);
});

test("native input-gate diagnostics report finite reasons without identifiers", async () => {
  const source = await readFile("native/webview2-host/src/addon.cc", "utf8");
  assert.match(source, /return fail\("controller-parent"\)/);
  assert.match(source, /return fail\("focus-capture"\)/);
  assert.match(source, /EmitDiagnostic\("input-gate", step, std::nullopt\)/);
  assert.doesNotMatch(source, /foreignChildMatchesBrowserProcess/);
  assert.doesNotMatch(source, /event\.Set\("(?:processId|threadId|windowHandle)"/);
});

test("native capture failure reports its HRESULT before rejecting the capture", async () => {
  const host = new FakeHost();
  host.useNativeCallbackPromises = true;
  host.captureFailure = {
    error: new Error("The local browser capture failed."),
    diagnostic: {
      phase: "capture",
      step: "capture-preview",
      hresult: "0x80004005"
    }
  };
  const order: string[] = [];
  const diagnostics: ReferenceBrowserDiagnostic[] = [];
  const result = makeController({
    host,
    onDiagnostic: (diagnostic) => {
      diagnostics.push(diagnostic);
      order.push("diagnostic");
    }
  });
  const { browserId, window } = await openBrowser(result.controller, createWindow(13));
  await result.controller.layout(window, browserId, {
    x: 0, y: 0, width: 20, height: 10, sequence: 1, overlayEpoch: 0
  });
  const source = await readFile("native/webview2-host/src/addon.cc", "utf8");

  await assert.rejects(
    (async () => {
      try {
        await result.controller.captureLocal(window, browserId);
      } catch (error) {
        order.push("rejection");
        throw error;
      }
    })(),
    /capture failed/
  );
  const diagnosticCall = source.indexOf(
    'EmitDiagnostic("capture", "capture-preview", captureResult);'
  );
  const rejectionCall = source.indexOf(
    'Reject(pending, "The local browser capture failed.");'
  );
  assert.ok(diagnosticCall >= 0 && diagnosticCall < rejectionCall);
  const startDiagnosticCall = source.indexOf(
    'EmitDiagnostic("capture", "capture-preview-start", result);'
  );
  const startRejectionCall = source.indexOf(
    'Reject(capturePending_, "The local browser capture could not be started.");'
  );
  assert.ok(startDiagnosticCall >= 0 && startDiagnosticCall < startRejectionCall);
  assert.deepEqual(diagnostics, [{
    phase: "capture",
    step: "capture-preview",
    hresult: "0x80004005"
  }]);
  assert.deepEqual(order, ["diagnostic", "rejection"]);
  assert.deepEqual(host.nativeReentries, []);
  await result.controller.close(window, browserId);
});

test("native mismatch diagnostics read current WebView metrics and keep failed getters unknown", async () => {
  const source = await readFile("native/webview2-host/src/addon.cc", "utf8");
  assert.match(source, /InstanceMethod\("reportCaptureViewportMismatch"/);
  assert.match(source, /GetDpiForWindow\(hostWindow_\)/);
  assert.match(source, /controller3->get_RasterizationScale\(&scale\)/);
  assert.match(source, /controller_->get_Bounds\(&bounds\)/);
  assert.match(source, /if \(dpi > 0\) viewport\.captureDpi = dpi;/);
  assert.match(source, /if \(SUCCEEDED\(result\)\) viewport\.rasterizationScale = scale;/);
  assert.match(
    source,
    /event\.Set\("captureDpi", viewport->captureDpi[\s\S]*?Napi::Value\(env\.Null\(\)\)\);/
  );
  assert.match(
    source,
    /event\.Set\("rasterizationScale", viewport->rasterizationScale[\s\S]*?Napi::Value\(env\.Null\(\)\)\);/
  );
  assert.match(
    source,
    /event\.Set\("controllerWidth", viewport->controllerWidth[\s\S]*?Napi::Value\(env\.Null\(\)\)\);/
  );
  assert.match(
    source,
    /event\.Set\("controllerHeight", viewport->controllerHeight[\s\S]*?Napi::Value\(env\.Null\(\)\)\);/
  );
  assert.match(
    source,
    /if \(SUCCEEDED\(result\)\) \{\s*viewport\.controllerWidth = bounds\.right - bounds\.left;\s*viewport\.controllerHeight = bounds\.bottom - bounds\.top;\s*\}/
  );
  assert.match(
    source,
    /event\.Set\("rasterizationScaleHresult", viewport->rasterizationScaleHresult[\s\S]*?HresultText\(\*viewport->rasterizationScaleHresult\)[\s\S]*?env\.Null\(\)/
  );
  assert.match(
    source,
    /event\.Set\("controllerBoundsHresult", viewport->controllerBoundsHresult[\s\S]*?HresultText\(\*viewport->controllerBoundsHresult\)[\s\S]*?env\.Null\(\)/
  );
  assert.match(
    source,
    /EmitDiagnostic\("capture", "viewport-mismatch", std::nullopt/
  );
});

test("a throwing diagnostic observer is reported without blocking native cleanup", async () => {
  const logged: unknown[][] = [];
  const originalError = console.error;
  console.error = (...args: Parameters<typeof console.error>) => logged.push(args);
  const thrownText = "sensitive diagnostic observer text";
  const result = makeController({
    onDiagnostic: () => { throw new Error(thrownText); }
  });

  try {
    const { browserId, window } = await openBrowser(result.controller);
    result.host.diagnostic?.({
      phase: "load",
      step: "cancel-navigation",
      hresult: "0x00000000",
      cancelledUriScheme: "data",
      mimePrefix: "text/html",
      webErrorStatus: 5,
      httpStatus: 403
    });
    assert.deepEqual(logged, [["[reference-browser] diagnostic-observer-failed"]]);

    assert.deepEqual(await result.controller.close(window, browserId), { kind: "closed" });
    assert.equal(result.host.closed, true);
    assert.equal(result.removedProfiles.length, 1);
    assert.equal(JSON.stringify(logged).includes(thrownText), false);
  } finally {
    console.error = originalError;
  }
});

test("a throwing close observer is reported without changing the close result", async () => {
  const logged: unknown[][] = [];
  const originalError = console.error;
  console.error = (...args: Parameters<typeof console.error>) => logged.push(args);
  const thrownText = "sensitive close observer text";
  const result = makeController({
    onCloseResult: () => { throw new Error(thrownText); }
  });

  try {
    const { browserId, window } = await openBrowser(result.controller);
    assert.deepEqual(await result.controller.close(window, browserId), { kind: "closed" });
    assert.equal(result.host.closed, true);
    assert.equal(result.removedProfiles.length, 1);
    assert.deepEqual(logged, [["[reference-browser] close-observer-failed"]]);
    assert.equal(JSON.stringify(logged).includes(thrownText), false);
  } finally {
    console.error = originalError;
  }
});

test("unavailable runtime paths do not create a profile or start a browser", async () => {
  const { controller, removedProfiles } = makeController({
    loadNativeAddon: () => ({
      runtimeVersion: () => null,
      WebView2Host: class {
        constructor() { throw new Error("must not start"); }
      } as unknown as new () => FakeHost
    })
  });
  const result = await controller.open(createWindow(4), "synthetic-reference");
  assert.deepEqual(result, { kind: "unavailable", reason: "runtime-missing" });
  assert.deepEqual(removedProfiles, []);
});

test("only bounded native policy and capture APIs exist in the add-on", async () => {
  const source = await readFile("native/webview2-host/src/addon.cc", "utf8");
  const topNavigation = source.match(/add_NavigationStarting\([\s\S]*?hasNavigationToken_/);
  const frameNavigation = source.match(/add_FrameNavigationStarting\([\s\S]*?hasFrameNavigationToken_/);
  assert.ok(topNavigation);
  assert.ok(frameNavigation);
  assert.match(
    topNavigation[0],
    /const bool allow = SUCCEEDED\(uriResult\) && uri && loadPending_ && !initialNavigationSeen_ &&\s*\(wcscmp\(uri, L"about:blank"\) == 0 \|\|\s*\(UriScheme\(uri\) == "data" &&\s*DataMimePrefix\(uri\) == "text\/html"\)\);/
  );
  assert.equal((topNavigation[0].match(/initialNavigationSeen_ = true/g) ?? []).length, 1);
  assert.match(topNavigation[0], /args->put_Cancel\(TRUE\)/);
  assert.match(frameNavigation[0], /args->put_Cancel\(TRUE\)/);
  assert.doesNotMatch(frameNavigation[0], /initialNavigationSeen_ = true/);
  assert.doesNotMatch(source, /executeScript|callCdp|Navigate\s*\(/i);
  assert.match(source, /AddWebResourceRequestedFilter/);
  assert.match(source, /add_NavigationStarting/);
  assert.match(source, /add_FrameNavigationStarting/);
  assert.match(source, /add_NewWindowRequested/);
  assert.match(source, /CreateWebResourceResponse/);
  assert.match(source, /add_DownloadStarting/);
  assert.match(source, /put_Cancel\(TRUE\)/);
  assert.match(source, /COREWEBVIEW2_PERMISSION_STATE_DENY/);
  assert.match(source, /COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_CANCEL/);
  assert.match(source, /put_AllowSingleSignOnUsingOSPrimaryAccount\(FALSE\)/);
  assert.match(source, /kMaxCaptureBytes/);
});

test("native host verifies its owned controller host and closed-gate readback", async () => {
  const source = await readFile("native/webview2-host/src/addon.cc", "utf8");
  const hostCreated = source.indexOf("hostWindow_ = CreateWindowExW");
  const hostDisabled = source.indexOf("EnableWindow(hostWindow_, FALSE)", hostCreated);
  const controllerCreated = source.indexOf(
    "environment_->CreateCoreWebView2Controller",
    hostDisabled
  );
  const initialReadback = source.indexOf("if (IsWindowEnabled(hostWindow_))", hostDisabled);
  assert.ok(hostCreated >= 0 && hostCreated < hostDisabled && hostDisabled < controllerCreated);
  assert.ok(initialReadback > hostDisabled && initialReadback < controllerCreated);
  const inputWindowEnumeration = source.slice(
    source.indexOf("bool EnumerateInputWindows"),
    source.indexOf("bool SameInputWindows")
  );
  assert.match(
    inputWindowEnumeration,
    /EnumChildWindows\(hostWindow,\s*CollectInputWindow,\s*reinterpret_cast<LPARAM>\(&list\)\);\s*if \(!list\.valid\) return false;/
  );
  assert.doesNotMatch(inputWindowEnumeration, /if\s*\(\s*!EnumChildWindows/);
  assert.match(
    source,
    /controller_->get_ParentWindow\(&controllerParentWindow\)[\s\S]*?IsOwnedControllerHost\(controllerParentWindow\)[\s\S]*?inputGateReady_ = true/
  );
  assert.match(source, /GetParent\(hostWindow_\) != parent_ \|\| !IsChild\(parent_, hostWindow_\)/);
  assert.match(source, /GetWindowThreadProcessId\(hostWindow_, &hostProcessId\) == inputGateThreadId_/);
  assert.match(source, /GetGUIThreadInfo\(threadId, &first\)/);
  assert.match(source, /first\.hwndFocus != second\.hwndFocus/);
  assert.match(source, /first\.hwndCapture != second\.hwndCapture/);
  assert.match(source, /VerifyInputFocusAndCaptureOutsideHost\(hostWindow_, inputGateThreadId_\)/);
  const closedGate = source.slice(
    source.indexOf("if (!enabled) {", source.indexOf("bool SetNativeManualInput")),
    source.indexOf("Napi::Value Focus", source.indexOf("bool SetNativeManualInput"))
  );
  assert.ok(closedGate.indexOf("EnableWindow(hostWindow_, FALSE)") <
    closedGate.indexOf("IsWindowEnabled(hostWindow_)"));
  assert.ok(closedGate.indexOf("IsWindowEnabled(hostWindow_)") <
    closedGate.indexOf("VerifyInputFocusAndCaptureOutsideHost"));
  assert.match(source, /EnableWindow\(hostWindow_, TRUE\);[\s\S]*?if \(!IsWindowEnabled\(hostWindow_\)\)/);
  assert.match(source, /EnableWindow\(hostWindow_, FALSE\)/);
  assert.match(source, /state\.Set\("inputGateReady"/);
  assert.match(source, /state\.Set\("manualInputEnabled"/);
  assert.doesNotMatch(
    source,
    /WH_GETMESSAGE|SetWindowsHookExW|VerifyQueuedInputGate|InputGateTreeUsesCurrentThread|PostMessageW\(hostWindow/
  );
  assert.match(source, /GetExtendedTcpTable/);
  assert.match(source, /row\.dwLocalAddr != htonl\(INADDR_LOOPBACK\)/);
  assert.match(source, /row\.dwOwningPid != browserProcessId/);
  assert.match(source, /L"Target\.getTargetInfo", L"\{\}"/);
  assert.match(source, /options->put_AdditionalBrowserArguments\(browserArguments\.c_str\(\)\)/);
  assert.doesNotMatch(source, /InstanceMethod\("executeScript"|InstanceMethod\("callCdp"/);
});

test("native fixture harness verifies pixels and reports awaited close with explicit exit codes", async () => {
  const harness = await readFile("test/native/reference-browser-harness.cjs", "utf8");
  assert.match(harness, /nativeImage\.createFromBuffer/);
  assert.match(harness, /image\.toBitmap\(\)/);
  assert.match(harness, /hasLightPixel && hasDarkPixel/);
  assert.match(harness, /modelConnections: 0/);
  assert.match(harness, /onCloseResult/);
  assert.match(harness, /publicCloseAcknowledged/);
  assert.match(harness, /let phase = "startup"/);
  assert.match(harness, /phase = "open";\s*const opened = await controller\.open/);
  assert.match(harness, /phase = "layout";\s*if \(diagnosticViewport\) \{[\s\S]*?\}\s*await controller\.layout/);
  assert.match(harness, /phase = "capture";\s*const capture = await controller\.captureLocal/);
  assert.match(harness, /phase = "verify-png";\s*if \(diagnosticViewport\) \{[\s\S]*?\}\s*assert\.ok\(capture\.png\.byteLength > 0\)/);
  assert.match(harness, /status: "harness-failed",\s*phase,\s*errorName,\s*reasonCode/);
  assert.match(harness, /status: "harness-start-failed",\s*phase: "startup",\s*errorName,/);
  assert.match(
    harness,
    /\["AssertionError", "Error", "TypeError", "RangeError", "SyntaxError"\]\.includes\(error\.name\)/
  );
  assert.doesNotMatch(
    harness,
    /error\.stack|JSON\.stringify\(error\)|String\(error\)|\.\.\.error/
  );
  assert.match(harness, /app\.exit\(exitCode\)/);
  assert.match(harness, /app\.exit\(1\)/);
  assert.doesNotMatch(harness, /app\.quit\(|process\.exitCode/);
  assert.match(harness, /const knownControllerErrors = \{/);
  assert.match(harness, /"The local browser capture failed\.": "native-capture-failed"/);
  assert.match(harness, /knownControllerErrors\[error\.message\]\s*:\s*"unknown"/);
  assert.match(harness, /reasonCode/);
  assert.doesNotMatch(harness, /error\.stack|JSON\.stringify\(error\)|String\(error\)|\.\.\.error/);

  assert.match(harness, /process\.argv\.includes\("--diagnostic-whole-dip-568x520"\)/);
  assert.match(
    harness,
    /testCase: "diagnostic-whole-dip-568x520"[\s\S]*layoutWidthDips: 568[\s\S]*layoutHeightDips: 520[\s\S]*expectedScaleFactor: 2\.25[\s\S]*expectedPixelWidth: 1278[\s\S]*expectedPixelHeight: 1170/
  );
  assert.match(
    harness,
    /if \(diagnosticViewport\) \{\s*if \(diagnosticScaleFactor === null\)[\s\S]*?return diagnosticScaleFactor;[\s\S]*?return screen\.getDisplayMatching\(owner\.getBounds\(\)\)\.scaleFactor;/
  );
  const layoutSetup = harness.slice(
    harness.indexOf("const [width, height] = window.getContentSize();"),
    harness.indexOf("await controller.layout")
  );
  assert.match(layoutSetup, /const layout = \{ x: 0, y: 0, width, height, sequence: 1, overlayEpoch: 0 \}/);
  assert.match(
    layoutSetup,
    /diagnosticScaleFactor = screen\.getDisplayMatching\(window\.getBounds\(\)\)\.scaleFactor;\s*if \(diagnosticScaleFactor !== 2\.25\) \{\s*throw new Error\("Diagnostic viewport requires a 2\.25 display scale\."\);\s*\}\s*if \(width < 568 \|\| height < 520\) \{\s*throw new Error\("Diagnostic viewport does not fit the owner window\."\);\s*\}\s*layout\.width = 568;\s*layout\.height = 520;/
  );
  assert.match(harness, /assert\.equal\(capture\.pixelWidth, 1278\);\s*assert\.equal\(capture\.pixelHeight, 1170\);/);
  assert.match(harness, /"Diagnostic viewport requires a 2\.25 display scale\.": "diagnostic-scale-mismatch"/);
  assert.match(harness, /"Diagnostic viewport does not fit the owner window\.": "diagnostic-slot-does-not-fit"/);
});

test("native init rejection and COM lifetime stay within safe callback and close boundaries", async () => {
  const source = await readFile("native/webview2-host/src/addon.cc", "utf8");
  assert.equal((source.match(/RejectNative\(initPending_/g) ?? []).length, 6);
  assert.match(source, /void RejectInJs\([\s\S]*?InJs\(pending->deferred\.Env\(\)/);
  assert.match(source, /WebView2 phase=.*? step=.*? hresult=/s);
  assert.match(
    source,
    /if \(comInitialized_ && nativeCloseSucceeded_ &&\s*!initRefHeld_ && !loadRefHeld_ && !captureRefHeld_ &&\s*!fixtureIdentityRefHeld_\)/
  );
  assert.match(source, /nativeCloseSucceeded_ = succeeded;\s*MaybeUninitializeCom\(\);/);
  assert.match(source, /DataMimePrefix\(uri\)/);
  assert.match(source, /get_WebErrorStatus/);
  assert.match(source, /get_StatusCode/);
  assert.doesNotMatch(source, /ToUtf8\(uri\)/);
});
