import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import {
  ReferenceBrowserController,
  type ReferenceBrowserContext,
  type ReferenceBrowserDiagnostic,
  type ReferenceBrowserWindow
} from "../src/main/reference-browser.js";

const tempRoot = path.resolve("test/fixtures/reference-browser");
const fixture = "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'\">";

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
  failHide = false;
  focusReleases = 0;
  bounds = { x: 0, y: 0, width: 0, height: 0 };
  closed = false;
  processExited = true;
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

  focus() {
    this.recordNativeCall("focus");
    return this.visible;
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
    return { ready: this.ready, loaded: this.loaded, processFailed: this.processFailed };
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
    this.ready = false;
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

test("fixture browser clips DIP layout, captures a bounded local PNG, and closes cleanly", async () => {
  const closeResults: { kind: "closed" | "cleanup-pending" }[] = [];
  const { controller, host, removedProfiles } = makeController({
    onCloseResult: (result) => closeResults.push(result)
  });
  const { browserId, window } = await openBrowser(controller);

  await controller.layout(window, browserId, {
    x: -5, y: -2, width: 50, height: 40, sequence: 1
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
    x: 10, y: 10, width: 0, height: 20, sequence: 2
  });
  assert.equal(host.visible, false);
  await assert.rejects(
    controller.layout(window, browserId, {
      x: 0, y: 0, width: 10, height: 10, sequence: 2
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
      x: 0, y: 0, width: 20, height: 10, sequence: 1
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
    x: 0, y: 0, width: 20, height: 10, sequence: 1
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
    x: 0, y: 0, width: 2, height: 2, sequence: 1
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
    x: 0, y: 0, width: 20, height: 10, sequence: 1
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
    x: 0, y: 0, width: 1281 / 2.25, height: 1173 / 2.25, sequence: 1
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
    x: 0, y: 0, width: 1281 / 2.25, height: 1173 / 2.25, sequence: 1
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
      sequence: 1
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
      sequence: 1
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
    x: 0, y: 0, width: 20, height: 10, sequence: 1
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
    x: 0, y: 0, width: 20, height: 10, sequence: 1
  });
  host.failHide = true;

  assert.equal(await controller.hideForOverlay(window, browserId), false);
  assert.equal(host.focusReleases, 1);
  assert.equal(host.visible, true);
  await controller.close(window, browserId);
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
  await assert.rejects(result.controller.state(window, browserId), /not available/);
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

  result.host.diagnostic?.(event);

  assert.deepEqual(diagnostics, [event]);
  assert.match(harness, /cancelledUriScheme[\s\S]*mimePrefix[\s\S]*webErrorStatus[\s\S]*httpStatus/);
  assert.match(harness, /expectedWidth[\s\S]*expectedHeight[\s\S]*pngWidth[\s\S]*pngHeight[\s\S]*scaleFactor/);
  assert.match(harness, /captureDpi[\s\S]*rasterizationScale[\s\S]*controllerWidth[\s\S]*controllerHeight/);
  assert.match(harness, /rasterizationScaleHresult[\s\S]*controllerBoundsHresult/);
  assert.doesNotMatch(harness, /\.\.\.diagnostic(?!Report)/);
  await result.controller.close(window, browserId);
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
    x: 0, y: 0, width: 20, height: 10, sequence: 1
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
  assert.match(layoutSetup, /const layout = \{ x: 0, y: 0, width, height, sequence: 1 \}/);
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
  assert.equal((source.match(/RejectNative\(initPending_/g) ?? []).length, 5);
  assert.match(source, /void RejectInJs\([\s\S]*?InJs\(pending->deferred\.Env\(\)/);
  assert.match(source, /WebView2 phase=.*? step=.*? hresult=/s);
  assert.match(
    source,
    /if \(comInitialized_ && nativeCloseSucceeded_ &&\s*!initRefHeld_ && !loadRefHeld_ && !captureRefHeld_\)/
  );
  assert.match(source, /nativeCloseSucceeded_ = succeeded;\s*MaybeUninitializeCom\(\);/);
  assert.match(source, /DataMimePrefix\(uri\)/);
  assert.match(source, /get_WebErrorStatus/);
  assert.match(source, /get_StatusCode/);
  assert.doesNotMatch(source, /ToUtf8\(uri\)/);
});
