import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { deflateSync, inflateSync } from "node:zlib";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { ChatService } from "../src/main/chat-service.js";
import { PackCreatorBrowserOwnerRegistry } from "../src/main/pack-creator-owner.js";
import { PackCreatorWorkspaceService } from "../src/main/pack-creator-workspace.js";
import { PackCreatorEvidenceStore } from "../src/main/pack-creator-evidence.js";
import type { PackStore } from "../src/main/pack-store.js";
import { makeBinding, makeBrief } from "./pack-creator-fixtures.js";
import { ProjectReferenceOwnerResolverV3 } from "../src/main/project-reference-owner.js";
import { registerReferenceBrowserIpc } from "../src/main/reference-browser-ipc.js";
import { completeAgentBrowserTargetOpen } from "../src/main/browser-agent-target.js";
import { createReferenceBrowserApi } from "../src/preload/reference-browser.js";
import type { CopilotService } from "../src/main/copilot.js";
import {
  ReferenceBrowserController,
  type ReferenceBrowserContext,
  type ReferenceBrowserDiagnostic,
  type ReferenceBrowserFixtureDriverBinding,
  type ReferenceBrowserFixtureObservationDriver,
  type ReferenceBrowserFixtureTaskBinding,
  type ReferenceBrowserWindow
} from "../src/main/reference-browser.js";
import { ProjectStore, type OpenProjectContext } from "../src/main/project-store.js";
import { ResourceService } from "../src/main/resource-service.js";
import type { ProjectSettingsStore } from "../src/main/project-settings-store.js";
import { makeTestDirectory, sampleProject } from "./helpers.js";
import type { IpcMainInvokeEvent, IpcRenderer } from "electron";
import type { ChatBatchSendResult } from "../src/shared/chat.js";
import { a2uiCatalogId } from "../src/shared/a2ui.js";
import type {
  FrozenPageRequestV3,
  ReferenceSiteActionV3,
  ReviewedPageEnvelopeV3,
  ReviewedPagePayloadV3
} from "../src/shared/reference-browser.js";
import { isAllowedPublicReferenceUrl } from "../src/shared/reference-browser.js";

test("reference capture URLs allow HTTP and HTTPS on any host and port without credentials", () => {
  for (const url of [
    "https://example.com/",
    "http://localhost:3000/",
    "http://192.168.1.10:8080/",
  ]) assert.equal(isAllowedPublicReferenceUrl(url), true, url);
  for (const url of [
    "https://user:secret@example.com/",
    "http://user@localhost:3000/",
    "file:///C:/reference.html",
    "javascript:alert(1)",
    "data:text/html,<p>reference</p>",
    "not a url",
  ]) assert.equal(isAllowedPublicReferenceUrl(url), false, url);
});

import { canonicalJson, redactPng, safePageSource, sha256, validatePagePng } from "../src/main/reference-page.js";

const tempRoot = path.join(tmpdir(), `demo-creator-reference-browser-${process.pid}`);
after(() => rm(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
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
  zoomFactor = 1;
  closed = false;
  processExited = true;
  debugListenerStatus: "owned" | "absent" | "foreign" | "unknown" = "owned";
  debugIdentity = { processId: 1234, targetId: "a".repeat(32) };
  tabOut?: (direction: "next" | "previous") => void;
  processFailure?: () => void;
  navigationCompleted?: () => void;
  diagnostic?: (diagnostic: ReferenceBrowserDiagnostic) => void;
  nextCapture: Promise<Uint8Array> | null = null;
  captureBytes: Uint8Array | null = null;
  captureSamples: Uint8Array[] = [];
  captureDpi: number | null = 144;
  rasterizationScale: number | null = 1.5;
  useNativeCallbackPromises = false;
  rejectFixtureLoad: Error | null = null;
  captureFailure: { error: Error; diagnostic: ReferenceBrowserDiagnostic } | null = null;
  inNativeCallback = false;
  nativePromiseSettlement: (() => void) | null = null;
  nativeCalls: string[] = [];
  nativeReentries: string[] = [];
  referenceUrl: string | null = null;
  uri = "";
  canGoBack = false;
  canGoForward = false;
  navigationGeneration = 1;
  navigationPending = false;
  navigationError = -1;
  popupStatus: "none" | "initializing" | "open" = "none";
  popupGeneration = "0";
  popupPhase: "" | "authorize" | "creating" | "attach" | "attaching" = "";
  popupNotice: "" | "failed" | "limit" = "";
  popupAdmission?: (phase: "start" | "ready") => boolean;
  popupChanged?: () => void;
  popupDrain: Promise<void> | null = null;
  popupApprovals: string[] = [];
  nativePageRevision = 1;
  collectorSupported = false;
  pageStampCurrent = true;
  viewportOnlyMetadata = false;
  visiblePageText = "Visible account page";
  pageDocumentsEncountered = 1;
  visiblePageSamples: string[] = [];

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

  loadReferenceUrl(value: string) {
    this.recordNativeCall("loadReferenceUrl");
    this.referenceUrl = value;
    this.uri = value;
    this.loaded = true;
    this.navigationGeneration = 1;
    return Promise.resolve();
  }

  loadReferenceBlank() {
    this.recordNativeCall("loadReferenceBlank");
    this.uri = "about:blank";
    this.loaded = true;
    this.navigationGeneration = 1;
    this.nativePageRevision = 1;
    return Promise.resolve();
  }

  navigateReferenceUrl(value: string) {
    this.recordNativeCall("navigateReferenceUrl");
    this.referenceUrl = value;
    this.uri = value;
    this.navigationGeneration++;
    this.nativePageRevision++;
    return true;
  }

  goBack() {
    this.recordNativeCall("goBack");
    if (!this.canGoBack) return false;
    this.canGoBack = false;
    this.canGoForward = true;
    this.uri = "https://author.example.test/previous";
    this.navigationGeneration++;
    this.nativePageRevision++;
    return true;
  }

  goForward() {
    this.recordNativeCall("goForward");
    if (!this.canGoForward) return false;
    this.canGoBack = true;
    this.canGoForward = false;
    this.uri = this.referenceUrl ?? this.uri;
    this.navigationGeneration++;
    this.nativePageRevision++;
    return true;
  }

  reloadReference() {
    this.recordNativeCall("reloadReference");
    if (!this.loaded) return false;
    this.navigationGeneration++;
    this.nativePageRevision++;
    return true;
  }

  initializePageTracker() {
    this.recordNativeCall("initializePageTracker");
    this.nativePageRevision = 1;
    return Promise.resolve();
  }

  readVisiblePage() {
    this.recordNativeCall("readVisiblePage");
    return Promise.resolve(JSON.stringify({
      text: this.visiblePageSamples.shift() ?? this.visiblePageText,
      documentsEncountered: this.pageDocumentsEncountered,
      omissions: ["form-value", "canvas"],
      pageRevision: this.nativePageRevision,
      viewport: { widthCss: 100, heightCss: 80, dpr: 1 }
    }));
  }

  readPageInfo() {
    this.recordNativeCall("readPageInfo");
    return Promise.resolve(JSON.stringify({
      ...(this.viewportOnlyMetadata ? {} : { documentsEncountered: this.pageDocumentsEncountered }),
      omissions: ["form-value", "canvas"],
      pageRevision: this.nativePageRevision,
      title: "Current page",
      viewport: { widthCss: 100, heightCss: 80, dpr: 1 }
    }));
  }

  pageRevision() {
    this.recordNativeCall("pageRevision");
    return Promise.resolve(this.nativePageRevision);
  }

  pageCollectorCapabilities() {
    return this.collectorSupported
      ? { viewportRevision: "supported" as const, textVisibility: "supported" as const }
      : { viewportRevision: "unsupported" as const, textVisibility: "unsupported" as const };
  }

  isPageStampCurrent(stamp: { navigationGeneration: number }) {
    return this.pageStampCurrent && stamp.navigationGeneration === this.navigationGeneration;
  }

  currentUri() { return this.uri; }

  setBounds(x: number, y: number, width: number, height: number) {
    this.recordNativeCall("setBounds");
    this.bounds = { x, y, width, height };
    return true;
  }

  setZoomFactor(value: number) {
    this.recordNativeCall(`setZoomFactor(${value})`);
    this.zoomFactor = value;
    return true;
  }

  setVisible(value: boolean) {
    this.recordNativeCall("setVisible");
    if (value && !this.loaded) return false;
    if (!value && this.failHide) return false;
    if (!value) this.manualInputEnabled = false;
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
    if (this.captureSamples.length) return Promise.resolve(Uint8Array.from(this.captureSamples.shift()!));
    this.captureBytes ??= makePng(this.bounds.width, this.bounds.height);
    return this.useNativeCallbackPromises
      ? this.settleFromNativeCallback(Uint8Array.from(this.captureBytes))
      : Promise.resolve(Uint8Array.from(this.captureBytes));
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
      manualInputEnabled: this.manualInputEnabled,
      navigationGeneration: this.navigationGeneration,
      navigationPending: this.navigationPending,
      navigationError: this.navigationError,
      canGoBack: this.canGoBack,
      canGoForward: this.canGoForward,
      popupStatus: this.popupStatus,
      popupGeneration: this.popupGeneration,
      popupPhase: this.popupPhase,
      popupNotice: this.popupNotice,
    };
  }

  onTabOut(listener: (direction: "next" | "previous") => void) {
    this.tabOut = listener;
  }

  onProcessFailure(listener: () => void) {
    this.processFailure = listener;
  }

  onNavigationCompleted(listener: () => void) {
    this.navigationCompleted = listener;
  }

  onPopupAdmission(listener: (phase: "start" | "ready") => boolean) {
    this.popupAdmission = listener;
  }

  onPopupChanged(listener: () => void) {
    this.popupChanged = listener;
  }

  startPopup(): boolean {
    if (!this.popupAdmission?.("start")) return false;
    this.popupStatus = "initializing";
    this.popupPhase = "authorize";
    this.popupGeneration = String(Number(this.popupGeneration) + 1);
    this.manualInputEnabled = false;
    this.popupChanged?.();
    return true;
  }

  finishPopup(): boolean {
    if (!this.popupAdmission?.("ready")) return false;
    this.popupStatus = "open";
    this.popupPhase = "";
    this.manualInputEnabled = true;
    this.popupChanged?.();
    return true;
  }

  async cancelPopupCreation(): Promise<boolean> {
    await this.popupDrain;
    this.popupStatus = "none";
    this.popupPhase = "";
    this.popupChanged?.();
    return true;
  }

  closePopup(generation: string): boolean {
    if (this.popupStatus !== "open" || generation !== this.popupGeneration) return false;
    this.popupStatus = "none";
    this.popupChanged?.();
    return true;
  }

  approvePopup(generation: string, phase: "authorize" | "attach"): boolean {
    if (this.popupStatus !== "initializing" ||
        generation !== this.popupGeneration || phase !== this.popupPhase) return false;
    this.popupApprovals.push(phase);
    this.popupPhase = phase === "authorize" ? "creating" : "attaching";
    return true;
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

function pngCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = Buffer.alloc(data.byteLength + 12);
  chunk.writeUInt32BE(data.byteLength, 0);
  chunk.write(type, 4, "ascii");
  chunk.set(data, 8);
  chunk.writeUInt32BE(pngCrc32(chunk.subarray(4, 8 + data.byteLength)), 8 + data.byteLength);
  return chunk;
}

function makeValidPng(red = 20): Uint8Array {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  const chunks = [
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.from([0, red, 40, 60, 255]))),
    pngChunk("IEND", new Uint8Array())
  ];
  return Uint8Array.from(Buffer.concat(chunks));
}

function makeRgbPng(): Uint8Array {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 2;
  return Uint8Array.from(Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.from([0, 20, 40, 60]))),
    pngChunk("IEND", new Uint8Array())
  ]));
}

test("page PNG validation preserves bytes and rejects corruption", () => {
  const png = makeValidPng();
  const before = Uint8Array.from(png);
  assert.deepEqual(validatePagePng(png), { width: 1, height: 1 });
  assert.deepEqual(png, before);
  png[png.length - 1] = png[png.length - 1]! ^ 1;
  assert.throws(() => validatePagePng(png), /integrity check/);
});

test("native RGB screenshots validate and support manual redaction", () => {
  const png = makeRgbPng();
  assert.deepEqual(validatePagePng(png), { width: 1, height: 1 });
  const redacted = redactPng(png, [{ x: 0, y: 0, width: 1, height: 1 }]);
  assert.deepEqual(validatePagePng(redacted.data), { width: 1, height: 1 });
});

test("page image redaction clears working pixels on success and invalid edits", () => {
  for (const invalid of [false, true]) {
    const input = makeValidPng();
    const originalInput = Uint8Array.from(input);
    const originalAlloc = Buffer.alloc;
    const allocations: Buffer[] = [];
    let output: Uint8Array | undefined;
    let failure: unknown;
    try {
      Buffer.alloc = ((size: number, ...args: unknown[]) => {
        const buffer = Reflect.apply(originalAlloc, Buffer, [size, ...args]) as Buffer;
        if (size === 4 || size === 5) allocations.push(buffer);
        return buffer;
      }) as typeof Buffer.alloc;
      try {
        output = redactPng(input, [{
          x: invalid ? 1 : 0, y: 0, width: 1, height: 1
        }]).data;
      } catch (error) {
        failure = error;
      }
    } finally {
      Buffer.alloc = originalAlloc;
    }
    assert.deepEqual(input, originalInput);
    assert.ok(allocations.some((buffer) => buffer.length === 4));
    assert.ok(allocations.every((buffer) => buffer.every((byte) => byte === 0)));
    if (invalid) {
      assert.match(String(failure), /outside the page image/);
      assert.equal(output, undefined);
    } else {
      assert.equal(failure, undefined);
      assert.ok(output && output.some((byte) => byte !== 0));
      const png = Buffer.from(output);
      let offset = 8;
      while (png.toString("ascii", offset + 4, offset + 8) !== "IDAT") {
        offset += png.readUInt32BE(offset) + 12;
      }
      const length = png.readUInt32BE(offset);
      assert.deepEqual(inflateSync(png.subarray(offset + 8, offset + 8 + length)),
        Buffer.from([0, 0, 0, 0, 255]));
    }
  }
});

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
    webContents: Object.assign(new EventEmitter(), { isDestroyed: () => false, send: () => undefined })
  });
  return window as unknown as ReferenceBrowserWindow;
}

test("Pack workspace ownership is main-bound, revisioned, and exclusive", () => {
  const registry = new PackCreatorBrowserOwnerRegistry();
  const first = createWindow(8011);
  const foreign = createWindow(8012);
  const binding = registry.bind(first, "workspace-local", 1);
  assert.equal(binding.kind, "pack-workspace");
  assert.equal("projectFilePath" in binding, false);
  assert.equal(registry.bind(first, "workspace-local", 1), binding);
  assert.throws(() => registry.bind(foreign, "workspace-local", 1), /already open/);
  assert.throws(() => registry.bind(first, "workspace-local", 0), /stale/);
  const updated = registry.bind(first, "workspace-local", 2);
  assert.equal(updated.ownerRequestId, binding.ownerRequestId);
  assert.equal(updated.ownerGeneration, binding.ownerGeneration);
  assert.throws(() => registry.assertCurrent(binding), /changed/);
  registry.clear(first);
  assert.equal(registry.getBinding(first), null);
  const rebound = registry.bind(foreign, "workspace-local", 2);
  assert.equal(rebound.window, foreign);
  assert.throws(() => registry.assertCurrent(updated), /changed/);
});

test("the workspace service retains its browser across same-workspace revisions", async (t) => {
  await mkdir(tempRoot, { recursive: true });
  const root = await mkdtemp(path.join(tempRoot, "pack-workspace-owner-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspaceDirectory = path.join(root, "workspace");
  await mkdir(workspaceDirectory);
  const window = createWindow(8010);
  const owners = new PackCreatorBrowserOwnerRegistry();
  const workspaces = new PackCreatorWorkspaceService({
    store: {} as PackStore,
    model: {
      isModelAvailable: () => false,
      generatePackCandidate: async () => { throw new Error("No model request is expected."); }
    },
    isCopilotReady: () => true,
    createEvidenceStore: () => new PackCreatorEvidenceStore(),
    browserOwners: owners,
    workspaceOwnerDirectory: await realpath(workspaceDirectory),
    onSnapshot: () => undefined
  });
  const created = workspaces.create(window, makeBrief());
  const binding = owners.getBinding(window)!;
  assert.equal(binding.workspaceId, created.workspaceId);
  assert.equal(binding.canonicalWorkspaceDirectory, await realpath(workspaceDirectory));
  const initialHost = new FakeHost();
  const hosts: FakeHost[] = [initialHost];
  let hostConstructed = false;
  let sharedWithLiveAgent = false;
  let profile = "";
  const controller = new ReferenceBrowserController({
    tempDirectory: root,
    fixtures: new Map([["synthetic-reference", fixture]]),
    packOwners: owners,
    isSharedWithLiveAgentRequest: () => sharedWithLiveAgent,
    openPackReference: async (actual) => {
      assert.equal(actual, binding);
      return "http://127.0.0.1:4242/local";
    },
    getScaleFactor: () => 1,
    createProfile: async (parent, prefix) => {
      profile = await mkdtemp(path.join(parent, prefix));
      return profile;
    },
    removeProfile: (directory) => rm(directory, { recursive: true, force: true }),
    loadNativeAddon: () => ({
      runtimeVersion: () => "local-fixture",
      WebView2Host: class {
        constructor() {
          if (!hostConstructed) {
            hostConstructed = true;
            return initialHost;
          }
          const host = new FakeHost();
          hosts.push(host);
          return host;
        }
      } as unknown as new () => FakeHost
    })
  });
  t.after(() => controller.dispose());
  const opened = await controller.openPackReference(window, {
    referenceId: "source-1",
    expectedRevision: binding.revision,
    expectedOwnerGeneration: binding.ownerGeneration
  });
  assert.equal(opened.kind, "ready");
  assert.equal(hosts[0]!.referenceUrl, "http://127.0.0.1:4242/local");
  await workspaces.command(window, {
    schemaVersion: 1,
    kind: "update-brief",
    binding: makeBinding(created),
    brief: { ...makeBrief(), request: "Changed request." }
  });
  assert.throws(() => owners.assertCurrent(binding), /owner changed/i);
  const revised = owners.getBinding(window)!;
  assert.equal(revised.ownerRequestId, binding.ownerRequestId);
  assert.equal(revised.ownerGeneration, binding.ownerGeneration);
  assert.equal(hosts[0]!.closed, false);
  await controller.navigateReference(window, opened.browserId, "http://127.0.0.1:4242/revised");
  assert.deepEqual(await controller.close(window, opened.browserId), { kind: "closed" });
  assert.equal(hosts[0]!.closed, true);
  await assert.rejects(() => stat(profile), { code: "ENOENT" });
  workspaces.close(window);
});

test("shared intake browser stays open across state revisions and closes on intake replacement", async (t) => {
  await mkdir(tempRoot, { recursive: true });
  const root = await mkdtemp(path.join(tempRoot, "pack-intake-owner-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const window = createWindow(8016);
  const owners = new PackCreatorBrowserOwnerRegistry();
  let releaseModel!: () => void;
  const modelGate = new Promise<void>((resolve) => { releaseModel = resolve; });
  const workspaces = new PackCreatorWorkspaceService({
    store: {} as PackStore,
    model: {
      isModelAvailable: () => true,
      generatePackCandidate: async () => { throw new Error("No Pack request is expected."); },
      generatePackIntakeResponse: async () => {
        await modelGate;
        return {
          message: "Which overview should the Pack include?",
          scope: { productName: "Sample product", surfaces: ["Overview"] },
          a2uiMessages: [JSON.stringify({
            version: "1.0",
            createSurface: {
              surfaceId: "intake-question",
              catalogId: a2uiCatalogId,
              components: [
                { id: "root", component: "Column", children: ["question", "choice"] },
                { id: "question", component: "Text", text: "Which overview?" },
                {
                  id: "choice",
                  component: "Button",
                  child: "choice-label",
                  action: {
                    functionCall: {
                      "@call": "answerQuestion",
                      catalogId: a2uiCatalogId,
                      args: {},
                    },
                  },
                },
                { id: "choice-label", component: "Text", text: "Overview" },
              ],
            },
          })],
        };
      },
    },
    isCopilotReady: () => true,
    createEvidenceStore: () => new PackCreatorEvidenceStore(),
    browserOwners: owners,
    workspaceOwnerDirectory: root,
    onSnapshot: () => undefined,
  });
  const hosts: FakeHost[] = [];
  const controller = new ReferenceBrowserController({
    tempDirectory: root,
    fixtures: new Map([["synthetic-reference", fixture]]),
    packOwners: owners,
    getScaleFactor: () => 1,
    createProfile: (parent, prefix) => mkdtemp(path.join(parent, prefix)),
    removeProfile: (directory) => rm(directory, { recursive: true, force: true }),
    loadNativeAddon: () => ({
      runtimeVersion: () => "local-fixture",
      WebView2Host: class {
        constructor() {
          const host = new FakeHost();
          hosts.push(host);
          return host;
        }
      } as unknown as new () => FakeHost,
    }),
  });
  t.after(() => controller.dispose());
  let state = workspaces.startPackIntake(window, "intake-browser-stable");
  const initialOwner = owners.getBrowserBinding(window);
  assert.equal(initialOwner?.kind, "pack-intake");
  const opened = await controller.openOwned(window, {
    kind: "pack-intake",
    expectedRevision: initialOwner!.revision,
    expectedOwnerGeneration: initialOwner!.ownerGeneration,
  });
  assert.equal(opened.kind, "ready");
  if (opened.kind !== "ready") throw new Error("The Pack intake browser did not open.");
  const second = await controller.openAdditionalOwned(window, {
    kind: "pack-intake",
    expectedRevision: initialOwner!.revision,
    expectedOwnerGeneration: initialOwner!.ownerGeneration,
  });
  assert.equal(second.kind, "ready");
  if (second.kind !== "ready") throw new Error("The second Pack intake browser did not open.");

  const assertOpen = async () => {
    const owner = owners.getBrowserBinding(window);
    assert.equal(owner?.ownerRequestId, initialOwner?.ownerRequestId);
    assert.equal(owner?.ownerGeneration, initialOwner?.ownerGeneration);
    assert.equal((await controller.stateV3(window, opened.browserId)).kind, "ready");
    assert.equal((await controller.stateV3(window, second.browserId)).kind, "ready");
    assert.equal(hosts[0]!.closed, false);
    assert.equal(hosts[1]!.closed, false);
  };

  state = workspaces.savePackIntakeDraft(window, state.intakeId, "Build an overview Pack.");
  await assertOpen();
  const review = await workspaces.preparePackIntake(window, {
    intakeId: state.intakeId,
    revision: state.revision,
    message: state.draft,
    modelId: "model-live",
  });
  const sending = workspaces.sendPackIntake(window, {
    intakeId: state.intakeId,
    reviewId: review.reviewId,
  });
  await assertOpen();
  releaseModel();
  state = await sending;
  await assertOpen();
  const surface = state.messages.find((message) => message.a2uiSurface)?.a2uiSurface;
  assert.ok(surface);
  state = workspaces.answerPackIntakeQuestion(window, {
    intakeId: state.intakeId,
    revision: state.revision,
    requestId: review.reviewId,
    surfaceId: surface.surfaceId,
    buttonId: "choice",
  });
  await assertOpen();

  const intakeOwner = owners.getBrowserBinding(window);
  assert.equal(intakeOwner?.kind, "pack-intake");
  const adopted = owners.adoptIntake(window, intakeOwner!, "workspace-adopted", 0);
  assert.equal(adopted.ownerRequestId, initialOwner?.ownerRequestId);
  assert.equal(adopted.ownerGeneration, initialOwner?.ownerGeneration);
  await assertOpen();

  workspaces.startPackIntake(window, "intake-browser-replaced");
  const replacement = owners.getBrowserBinding(window);
  assert.equal(replacement?.kind, "pack-intake");
  assert.notEqual(replacement?.ownerRequestId, initialOwner?.ownerRequestId);
  assert.equal(replacement?.ownerGeneration, initialOwner!.ownerGeneration + 1);
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(controller.stateV3(window, opened.browserId), /not available/i);
  await assert.rejects(controller.stateV3(window, second.browserId), /not available/i);
  assert.equal(hosts[0]!.closed, true);
  assert.equal(hosts[1]!.closed, true);
});

test("Pack owner expires on renderer reload or loss without reviving old work", () => {
  const registry = new PackCreatorBrowserOwnerRegistry();
  const window = createWindow(8013);
  const contents = window.webContents as unknown as EventEmitter;
  const first = registry.bind(window, "workspace-lifecycle", 1);
  contents.emit("did-start-navigation", {}, "", true, true);
  assert.equal(registry.getBinding(window), first);
  contents.emit("did-start-navigation", {}, "", false, true);
  assert.equal(registry.getBinding(window), null);
  const next = registry.bind(window, "workspace-lifecycle", 1);
  assert.ok(next.ownerGeneration > first.ownerGeneration);
  assert.throws(() => registry.assertCurrent(first), /changed/);
  contents.emit("render-process-gone");
  assert.equal(registry.getBinding(window), null);
  assert.throws(() => registry.assertCurrent(next), /changed/);
});

test("Project and Pack owner replacement closes the owned browser before a new owner can use it", async (t) => {
  {
    const h = await makeM1dProjectHarness(t);
    const replacement = {
      ...h.context,
      version: "b".repeat(64),
      project: { ...h.context.project, id: "project-replacement" },
    };
    h.ownerResolver.associate(h.window, replacement);
    await new Promise<void>((resolve) => setImmediate(resolve));
    await assert.rejects(
      h.controller.stateV3(h.window, h.browserId),
      /not available/iu,
    );
    assert.equal(h.host.closed, true);
    assert.equal(h.controller.ownedControlTarget(h.window), null);
  }

  {
    const h = await makePackBrowserHarness(t, undefined, false, 43210);
    const opened = await h.controller.openOwned(h.window, {
      kind: "pack",
      expectedRevision: h.binding.revision,
      expectedOwnerGeneration: h.binding.ownerGeneration,
    });
    assert.equal(opened.kind, "ready");
    if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
    await h.controller.layout(h.window, opened.browserId, {
      x: 0,
      y: 0,
      width: 80,
      height: 50,
      sequence: 1,
      overlayEpoch: 0,
    });
    h.owners.bind(
      h.window,
      "replacement-workspace",
      0,
      h.binding.canonicalWorkspaceDirectory,
    );
    await new Promise<void>((resolve) => setImmediate(resolve));
    await assert.rejects(
      h.controller.stateV3(h.window, opened.browserId),
      /not available/iu,
    );
    assert.equal(h.host.closed, true);
    assert.equal(h.controller.ownedControlTarget(h.window), null);
  }
});

test("Pack takeover revokes agent control, and return grants it on the same owner and page", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  const opened = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  assert.equal(opened.kind, "ready");
  if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
  await h.controller.layout(h.window, opened.browserId, {
    x: 0,
    y: 0,
    width: 80,
    height: 50,
    sequence: 1,
    overlayEpoch: 0,
  });
  await h.controller.navigateReference(
    h.window,
    opened.browserId,
    "https://approved.test/library",
  );

  const manual = await h.controller.stateV3(h.window, opened.browserId);
  const shared = await h.controller.giveControlBack(
    h.window,
    opened.browserId,
    manual.controlEpoch,
  );
  assert.equal(shared.controlState, "agent");
  assert.equal(h.host.manualInputEnabled, false);
  assert.equal(h.controller.agentControlTarget(h.window)?.browserId, opened.browserId);

  const takenOver = await h.controller.takeOver(
    h.window,
    opened.browserId,
    shared.controlEpoch,
  );
  assert.equal(takenOver.controlState, "manual");
  assert.equal(h.host.manualInputEnabled, true);
  assert.equal(h.controller.agentControlTarget(h.window), null);

  await h.controller.returnControlForAgent(h.window, opened.browserId);
  const returned = await h.controller.stateV3(h.window, opened.browserId);
  assert.equal(returned.controlState, "app");
  assert.equal(h.host.manualInputEnabled, false);
  assert.equal(h.controller.agentControlTarget(h.window)?.browserId, opened.browserId);
  await h.controller.close(h.window, opened.browserId);
});

test("closing a Pack owner uses retained webContents after window destruction", () => {
  const registry = new PackCreatorBrowserOwnerRegistry();
  const window = createWindow(8014);
  const contents = window.webContents;
  let destroyed = false;
  Object.defineProperty(window, "isDestroyed", { value: () => destroyed });
  Object.defineProperty(window, "webContents", {
    get: () => {
      if (destroyed) throw new Error("Object has been destroyed");
      return contents;
    }
  });
  registry.bind(window, "workspace-closed", 1);
  destroyed = true;
  assert.doesNotThrow(() => (window as unknown as EventEmitter).emit("closed"));
  const next = createWindow(8015);
  assert.equal(registry.bind(next, "workspace-closed", 1).window, next);
});

async function makePackBrowserHarness(
  t: { after(callback: () => void | Promise<void>): void },
  resolveReference?: () => Promise<string>,
  profileInsideWorkspace = false,
  agentControlPort?: number,
  scaleFactor = 1,
) {
  await mkdir(tempRoot, { recursive: true });
  const root = await mkdtemp(path.join(tempRoot, "pack-browser-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = path.join(root, "workspace");
  await mkdir(workspace);
  await writeFile(path.join(workspace, "brief.txt"), "Pack workspace fixture");
  const window = createWindow(8021);
  const owners = new PackCreatorBrowserOwnerRegistry();
  const binding = owners.bind(window, "workspace-real", 1, await realpath(workspace));
  const initialHost = new FakeHost();
  const hosts: FakeHost[] = [initialHost];
  let hostConstructed = false;
  let sharedWithLiveAgent = false;
  const host = new FakeHost();
  let profile = "";
  let nativeOptions: unknown;
  const controller = new ReferenceBrowserController({
    tempDirectory: root,
    fixtures: new Map([["synthetic-reference", fixture]]),
    packOwners: owners,
    isSharedWithLiveAgentRequest: () => sharedWithLiveAgent,
    openPackReference: async (actual, referenceId) => {
      assert.equal(actual, binding);
      assert.equal(referenceId, "source-1");
      return resolveReference ? resolveReference() : "https://author.example.test/";
    },
    getScaleFactor: () => scaleFactor,
    ...(agentControlPort ? { allocateAgentControlPort: async () => agentControlPort } : {}),
    createProfile: async (parent, prefix) => {
      profile = await mkdtemp(path.join(profileInsideWorkspace ? workspace : parent, prefix));
      return profile;
    },
    removeProfile: (directory) => rm(directory, { recursive: true, force: true }),
    loadNativeAddon: () => ({
      runtimeVersion: () => "local-fixture",
      WebView2Host: class {
        constructor(_handle: Buffer, _profile: string, options: unknown) {
          nativeOptions = options;
          if (!hostConstructed) {
            hostConstructed = true;
            return initialHost;
          }
          const host = new FakeHost();
          hosts.push(host);
          return host;
        }
      } as unknown as new () => FakeHost
    })
  });
  t.after(() => controller.dispose());
  const action = {
    referenceId: "source-1",
    expectedRevision: binding.revision,
    expectedOwnerGeneration: binding.ownerGeneration
  };
  return {
    root, workspace, window, owners, binding, hosts, get host() { return hosts[0]!; }, controller, action,
    setSharedWithLiveAgent(value: boolean) { sharedWithLiveAgent = value; },
    get profile() { return profile; },
    get nativeOptions() { return nativeOptions; }
  };
}

test("Pack startup selects native author sign-in with and without agent control", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  const opened = await h.controller.openPackReference(h.window, h.action);
  assert.equal(opened.kind, "ready");
  h.setSharedWithLiveAgent(true);
  await assert.rejects(
    h.controller.close(h.window, opened.browserId),
    /still in use by a Pack run/u,
  );
  await assert.rejects(
    h.controller.cancel(h.window, opened.browserId),
    /still in use by a Pack run/u,
  );
  assert.equal(h.host.closed, false);
  assert.deepEqual(await h.controller.close(h.window, opened.browserId, true), { kind: "closed" });
  assert.equal(h.host.closed, true);
});

test("visible Pack viewport capture uses fitted bounds and restores pane layout", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  h.window.getContentSize = () => [1600, 1000];
  const opened = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  assert.equal(opened.kind, "ready");
  if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");

  await h.controller.layout(h.window, opened.browserId, {
    x: 24,
    y: 36,
    width: 480,
    height: 300,
    zoom: 0.5,
    sequence: 1,
    overlayEpoch: 0,
  });
  assert.equal(h.host.visible, true);
  assert.equal(h.host.zoomFactor, 0.5);
  const fittedBounds = { ...h.host.bounds };

  await h.controller.viewportChanged(h.window, opened.browserId, {
    width: 1280,
    height: 800,
  });
  assert.deepEqual(h.host.bounds, { x: 56, y: 56, width: 416, height: 260 });
  assert.equal(h.host.zoomFactor, 0.325);
  assert.equal(h.host.visible, true);

  await h.controller.viewportChanged(h.window, opened.browserId);
  assert.deepEqual(h.host.bounds, fittedBounds);
  assert.equal(h.host.zoomFactor, 0.5);
});

test("narrow visible Pack capture stays inside the pane when the profile exceeds native zoom limits", async (t) => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 1281, height: 801 }]) {
    const h = await makePackBrowserHarness(t, undefined, false, 43210);
    h.window.getContentSize = () => [1600, 1000];
    const opened = await h.controller.openOwned(h.window, {
      kind: "pack",
      expectedRevision: h.binding.revision,
      expectedOwnerGeneration: h.binding.ownerGeneration,
    });
    if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
    const pane = { x: 80, y: 60, width: 200, height: 150, zoom: 0.5 };
    await h.controller.layout(h.window, opened.browserId, { ...pane, sequence: 1, overlayEpoch: 0 });
    await h.controller.viewportChanged(h.window, opened.browserId, viewport);
    assert.equal(h.host.visible, true);
    assert.equal(h.host.zoomFactor, 0.25);
    assert.ok(h.host.bounds.x >= pane.x && h.host.bounds.y >= pane.y);
    assert.ok(h.host.bounds.x + h.host.bounds.width <= pane.x + pane.width);
    assert.ok(h.host.bounds.y + h.host.bounds.height <= pane.y + pane.height);
    assert.deepEqual(h.host.bounds, { x: 100, y: 85, width: 160, height: 100 });
    assert.ok(Math.abs(h.host.bounds.width / h.host.bounds.height - viewport.width / viewport.height) < 0.02);
    await h.controller.layout(h.window, opened.browserId, { ...pane, sequence: 2, overlayEpoch: 0 });
    assert.deepEqual(h.host.bounds, { x: 100, y: 85, width: 160, height: 100 });
    await h.controller.viewportChanged(h.window, opened.browserId);
    assert.deepEqual(h.host.bounds, { x: 80, y: 60, width: 200, height: 150 });
    assert.equal(h.host.zoomFactor, 0.5);
  }
});

test("viewportChanged keeps CSS preset dimensions at 150 percent display scale", async (t) => {
  for (const visible of [true, false]) {
    const h = await makePackBrowserHarness(t, undefined, false, 43210, 1.5);
    h.window.getContentSize = () => [1600, 1000];
    const opened = await h.controller.openOwned(h.window, {
      kind: "pack",
      expectedRevision: h.binding.revision,
      expectedOwnerGeneration: h.binding.ownerGeneration,
    });
    assert.equal(opened.kind, "ready");
    if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
    await h.controller.layout(h.window, opened.browserId, {
      x: 24,
      y: 36,
      width: visible ? 480 : 0,
      height: visible ? 300 : 0,
      zoom: 0.5,
      sequence: 1,
      overlayEpoch: 0,
    });

    await h.controller.viewportChanged(h.window, opened.browserId, {
      width: 1280,
      height: 800,
    });

    assert.ok(Math.abs(h.host.bounds.width / (1.5 * h.host.zoomFactor) - 1280) < 1e-9);
    assert.ok(Math.abs(h.host.bounds.height / (1.5 * h.host.zoomFactor) - 800) < 1e-9);
    assert.equal(h.host.zoomFactor, visible ? 0.325 : 1);
    assert.equal(h.host.bounds.x, visible ? 84 : 0);
    assert.equal(h.host.bounds.y, visible ? 84 : 0);
  }
});

test("applyLayout keeps CSS preset dimensions and latest restore layout at 150 percent scale", async (t) => {
  for (const visible of [true, false]) {
    const h = await makePackBrowserHarness(t, undefined, false, 43210, 1.5);
    h.window.getContentSize = () => [1600, 1000];
    const opened = await h.controller.openOwned(h.window, {
      kind: "pack",
      expectedRevision: h.binding.revision,
      expectedOwnerGeneration: h.binding.ownerGeneration,
    });
    assert.equal(opened.kind, "ready");
    if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
    await h.controller.layout(h.window, opened.browserId, {
      x: 24,
      y: 36,
      width: visible ? 480 : 0,
      height: visible ? 300 : 0,
      zoom: 0.5,
      sequence: 1,
      overlayEpoch: 0,
    });
    await h.controller.viewportChanged(h.window, opened.browserId, {
      width: 1280,
      height: 800,
    });
    await h.controller.layout(h.window, opened.browserId, {
      x: 80,
      y: 60,
      width: visible ? 600 : 0,
      height: visible ? 400 : 0,
      zoom: 0.6,
      sequence: 2,
      overlayEpoch: 0,
    });

    assert.ok(Math.abs(h.host.bounds.width / (1.5 * h.host.zoomFactor) - 1280) < 1e-9);
    assert.ok(Math.abs(h.host.bounds.height / (1.5 * h.host.zoomFactor) - 800) < 1e-9);
    assert.equal(h.host.zoomFactor, visible ? 0.4375 : 1);
    assert.equal(h.host.bounds.x, visible ? 150 : 0);
    assert.equal(h.host.bounds.y, visible ? 128 : 0);

    const session = (h.controller as unknown as {
      sessions: Map<string, { viewportRestoreLayout: unknown }>;
    }).sessions.get(opened.browserId);
    assert.deepEqual(session?.viewportRestoreLayout, {
      x: 80,
      y: 60,
      width: visible ? 600 : 0,
      height: visible ? 400 : 0,
      zoom: 0.6,
      sequence: 2,
      overlayEpoch: 0,
    });
    await h.controller.viewportChanged(h.window, opened.browserId);
    assert.equal(h.host.zoomFactor, visible ? 0.6 : 1);
    assert.deepEqual(h.host.bounds, visible
      ? { x: 120, y: 90, width: 900, height: 600 }
      : { x: 0, y: 0, width: 1280, height: 800 });
  }
});

test("hidden Pack capture restores prior native bounds and zoom without leaking capture zoom", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210, 1.5);
  h.window.getContentSize = () => [1600, 1000];
  const opened = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
  const pane = { x: 24, y: 36, width: 480, height: 300, zoom: 0.65 };
  await h.controller.layout(h.window, opened.browserId, { ...pane, sequence: 1, overlayEpoch: 0 });
  const prior = { ...h.host.bounds };
  assert.deepEqual(prior, { x: 36, y: 54, width: 720, height: 450 });
  assert.equal(h.host.zoomFactor, 0.65);

  await h.controller.viewportChanged(h.window, opened.browserId, { width: 1280, height: 800 });
  assert.equal(h.host.zoomFactor, 0.325);
  assert.ok(Math.abs(h.host.bounds.width / (1.5 * h.host.zoomFactor) - 1280) < 1e-9);
  assert.ok(Math.abs(h.host.bounds.height / (1.5 * h.host.zoomFactor) - 800) < 1e-9);
  await h.controller.layout(h.window, opened.browserId, {
    x: 0, y: 0, width: 0, height: 0, zoom: 0.9, sequence: 2, overlayEpoch: 0,
  });
  assert.equal(h.host.visible, false);
  assert.deepEqual(h.host.bounds, { x: 84, y: 84, width: 624, height: 390 });
  assert.equal(h.host.zoomFactor, 0.325);
  await h.controller.layout(h.window, opened.browserId, {
    x: 0, y: 0, width: 0, height: 0, zoom: 0.8, sequence: 3, overlayEpoch: 0,
  });
  await h.controller.viewportChanged(h.window, opened.browserId);
  assert.equal(h.host.visible, false);
  assert.deepEqual(h.host.bounds, prior);
  assert.equal(h.host.zoomFactor, 0.65);
  await h.controller.layout(h.window, opened.browserId, {
    x: 0, y: 0, width: 0, height: 0, zoom: 1, sequence: 4, overlayEpoch: 0,
  });
  assert.deepEqual(h.host.bounds, prior);
  assert.equal(h.host.zoomFactor, 0.65);
  await h.controller.layout(h.window, opened.browserId, { ...pane, sequence: 5, overlayEpoch: 0 });
  assert.equal(h.host.visible, true);
  assert.deepEqual(h.host.bounds, prior);
  assert.equal(h.host.zoomFactor, 0.65);

  await h.controller.layout(h.window, opened.browserId, {
    x: 0, y: 0, width: 0, height: 0, zoom: 1, sequence: 6, overlayEpoch: 0,
  });
  await h.controller.viewportChanged(h.window, opened.browserId, { width: 1024, height: 768 });
  await h.controller.viewportChanged(h.window, opened.browserId, { width: 960, height: 640 });
  assert.ok(Math.abs(h.host.bounds.width / (1.5 * h.host.zoomFactor) - 960) < 1e-9);
  assert.ok(Math.abs(h.host.bounds.height / (1.5 * h.host.zoomFactor) - 640) < 1e-9);
  assert.ok(h.host.bounds.width <= prior.width && h.host.bounds.height <= prior.height);
  await h.controller.viewportChanged(h.window, opened.browserId);
  assert.deepEqual(h.host.bounds, prior);
  assert.equal(h.host.zoomFactor, 0.65);
});

test("Pack capture retains the latest real pane layout when hidden and shown again", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210, 1.5);
  h.window.getContentSize = () => [1600, 1000];
  const opened = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
  await h.controller.layout(h.window, opened.browserId, {
    x: 0, y: 0, width: 0, height: 0, zoom: 0.9, sequence: 1, overlayEpoch: 0,
  });
  await h.controller.viewportChanged(h.window, opened.browserId, { width: 800, height: 600 });
  assert.deepEqual(h.host.bounds, { x: 0, y: 0, width: 1200, height: 900 });
  assert.equal(h.host.zoomFactor, 1);
  await h.controller.layout(h.window, opened.browserId, {
    x: 80, y: 60, width: 600, height: 400, zoom: 0.7, sequence: 2, overlayEpoch: 0,
  });
  assert.equal(h.host.visible, true);
  assert.equal(h.host.zoomFactor, 0.6);
  assert.ok(Math.abs(h.host.bounds.width / (1.5 * h.host.zoomFactor) - 800) < 1e-9);
  assert.ok(Math.abs(h.host.bounds.height / (1.5 * h.host.zoomFactor) - 600) < 1e-9);
  await h.controller.layout(h.window, opened.browserId, {
    x: 0, y: 0, width: 0, height: 0, zoom: 0.8, sequence: 3, overlayEpoch: 0,
  });
  assert.equal(h.host.visible, false);
  assert.deepEqual(h.host.bounds, { x: 210, y: 120, width: 720, height: 540 });
  assert.equal(h.host.zoomFactor, 0.6);
  await h.controller.viewportChanged(h.window, opened.browserId);
  assert.deepEqual(h.host.bounds, { x: 120, y: 90, width: 900, height: 600 });
  assert.equal(h.host.zoomFactor, 0.7);

  await h.controller.viewportChanged(h.window, opened.browserId, { width: 800, height: 600 });
  await h.controller.layout(h.window, opened.browserId, {
    x: 100, y: 80, width: 700, height: 500, zoom: 0.75, sequence: 4, overlayEpoch: 0,
  });
  assert.equal(h.host.visible, true);
  assert.ok(Math.abs(h.host.bounds.width / (1.5 * h.host.zoomFactor) - 800) < 1e-9);
  assert.ok(Math.abs(h.host.bounds.height / (1.5 * h.host.zoomFactor) - 600) < 1e-9);
  await h.controller.viewportChanged(h.window, opened.browserId);
  assert.deepEqual(h.host.bounds, { x: 150, y: 120, width: 1050, height: 750 });
  assert.equal(h.host.zoomFactor, 0.75);
});

test("Pack capture restores native state without a renderer layout", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  const opened = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
  await h.controller.viewportChanged(h.window, opened.browserId, { width: 640, height: 480 });
  assert.deepEqual(h.host.bounds, { x: 0, y: 0, width: 640, height: 480 });
  await h.controller.viewportChanged(h.window, opened.browserId);
  assert.deepEqual(h.host.bounds, { x: 0, y: 0, width: 0, height: 0 });
  assert.equal(h.host.zoomFactor, 1);
});

test("opening and selecting Pack tabs restores each tab's own native layout after capture", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210, 1.5);
  h.window.getContentSize = () => [1600, 1000];
  const input = {
    kind: "pack" as const,
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  };
  const first = await h.controller.openOwned(h.window, input);
  if (first.kind !== "ready") throw new Error("The first Pack browser did not open.");
  await h.controller.layout(h.window, first.browserId, {
    x: 24, y: 36, width: 480, height: 300, zoom: 0.65, sequence: 1, overlayEpoch: 0,
  });
  const firstBounds = { ...h.hosts[0]!.bounds };
  await h.controller.viewportChanged(h.window, first.browserId, { width: 1280, height: 800 });
  assert.equal(h.hosts[0]!.zoomFactor, 0.325);
  const second = await h.controller.openAdditionalOwned(h.window, input);
  if (second.kind !== "ready") throw new Error("The second Pack browser did not open.");
  assert.equal(h.hosts[0]!.visible, false);
  await h.controller.layout(h.window, second.browserId, {
    x: 80, y: 60, width: 600, height: 400, zoom: 0.7, sequence: 2, overlayEpoch: 0,
  });
  const secondBounds = { ...h.hosts[1]!.bounds };
  await h.controller.viewportChanged(h.window, second.browserId, { width: 800, height: 600 });
  assert.ok(Math.abs(h.hosts[1]!.bounds.width / (1.5 * h.hosts[1]!.zoomFactor) - 800) < 1e-9);
  assert.ok(Math.abs(h.hosts[1]!.bounds.height / (1.5 * h.hosts[1]!.zoomFactor) - 600) < 1e-9);
  await h.controller.viewportChanged(h.window, first.browserId);
  assert.deepEqual(h.hosts[0]!.bounds, firstBounds);
  assert.equal(h.hosts[0]!.zoomFactor, 0.65);
  assert.equal(h.hosts[0]!.visible, false);
  await h.controller.switchOwnedTab(h.window, first.browserId);
  assert.equal(h.hosts[0]!.visible, true);
  assert.equal(h.hosts[1]!.visible, false);
  assert.deepEqual(h.hosts[0]!.bounds, firstBounds);
  await h.controller.viewportChanged(h.window, second.browserId);
  assert.deepEqual(h.hosts[1]!.bounds, secondBounds);
  assert.equal(h.hosts[1]!.zoomFactor, 0.7);
  assert.equal(h.hosts[1]!.visible, false);
});

test("Pack startup records native author sign-in options with and without agent control", async (t) => {
  for (const agentControlPort of [undefined, 43210]) {
    const h = await makePackBrowserHarness(t, undefined, false, agentControlPort);
    const opened = await h.controller.openPackReference(h.window, h.action);
    assert.equal(opened.kind, "ready");
    assert.deepEqual(h.nativeOptions, {
      authorReference: true,
      ...(agentControlPort ? { agentControlPort } : {})
    });
  }
});

test("Pack evidence capture works while the Pack browser is hidden in the background", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  const opened = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  assert.equal(opened.kind, "ready");
  if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
  await h.controller.layout(h.window, opened.browserId, {
    x: 0, y: 0, width: 0, height: 0, sequence: 1, overlayEpoch: 0,
  });
  (h.host as unknown as { uri: string }).uri = "https://author.example.test/";

  const evidence = await h.controller.capturePackEvidence(h.window, opened.browserId);

  assert.equal(h.host.visible, false);
  assert.deepEqual(evidence.origin, { kind: "public-web", url: "https://author.example.test/" });
  assert.equal(evidence.pixelWidth, h.host.bounds.width);
  assert.equal(evidence.pixelHeight, h.host.bounds.height);
  assert.ok(evidence.pixelWidth > 0 && evidence.pixelHeight > 0);
  assert.equal(evidence.maySend, false);

  // A browser that is marked visible while its pane is empty keeps valid background bounds.
  const session = (h.controller as unknown as {
    sessions: Map<string, { visible: boolean }>;
  }).sessions.get(opened.browserId)!;
  session.visible = true;
  await h.controller.viewportChanged(h.window, opened.browserId, { width: 1280, height: 800 });
  assert.deepEqual(h.host.bounds, { x: 0, y: 0, width: 1280, height: 800 });
});

test("cancelling a Pack evidence capture keeps the Pack browser open", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  const opened = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  assert.equal(opened.kind, "ready");
  if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
  await h.controller.layout(h.window, opened.browserId, {
    x: 0, y: 0, width: 400, height: 300, sequence: 1, overlayEpoch: 0,
  });
  (h.host as unknown as { uri: string }).uri = "https://author.example.test/";
  const pending = h.controller.capturePackEvidence(h.window, opened.browserId);

  await h.controller.cancelPackEvidence(h.window, opened.browserId);
  await pending;

  assert.equal((await h.controller.state(h.window, opened.browserId)).kind, "ready");
  const next = await h.controller.capturePackEvidence(h.window, opened.browserId);
  assert.equal(next.browserId, opened.browserId);
});

test("opening an overlay preserves an eligible background Pack capture", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  const opened = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  assert.equal(opened.kind, "ready");
  if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
  await h.controller.layout(h.window, opened.browserId, {
    x: 0, y: 0, width: 0, height: 0, sequence: 1, overlayEpoch: 0,
  });
  (h.host as unknown as { uri: string }).uri = "https://author.example.test/";
  let finishCapture!: (bytes: Uint8Array) => void;
  h.host.nextCapture = new Promise((resolve) => { finishCapture = resolve; });

  const capture = h.controller.capturePackEvidence(h.window, opened.browserId);
  await new Promise<void>((resolve) => setImmediate(resolve));
  const hidden = await h.controller.hideForOverlay(
    h.window,
    opened.browserId,
    opened.overlayEpoch,
  );
  assert.equal(hidden.kind, "ready");
  assert.equal(h.host.visible, false);
  finishCapture(makePng(h.host.bounds.width, h.host.bounds.height));

  const result = await capture;
  assert.equal(result.browserId, opened.browserId);
  assert.equal(result.pixelWidth, h.host.bounds.width);
  assert.equal(result.pixelHeight, h.host.bounds.height);
});

test("Pack reference uses its own owner, browser controls, and isolated profile", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  const opened = await h.controller.openPackReference(h.window, h.action);
  assert.equal(opened.kind, "ready");
  if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
  assert.equal(h.host.referenceUrl, "https://author.example.test/");
  assert.ok(h.profile.startsWith(h.root + path.sep));
  assert.notEqual(h.profile, h.root);
  await assert.rejects(() => h.controller.navigateReference(createWindow(8022), opened.browserId,
    "https://foreign.example.test/"), /not available/);
  await h.controller.layout(h.window, opened.browserId, {
    x: 0, y: 0, width: 40, height: 40, sequence: 1, overlayEpoch: 0
  });
  await assert.rejects(h.controller.captureLocal(h.window, opened.browserId),
    /Pack browser screenshots are not available/);
  assert.equal(h.host.nativeCalls.includes("captureLocal"), false);
  (h.host as unknown as { uri: string }).uri = "https://author.example.test/#view/home";
  const evidence = await h.controller.capturePackEvidence(h.window, opened.browserId);
  assert.deepEqual(evidence.origin, { kind: "public-web", url: "https://author.example.test/#view/home" });
  assert.equal(evidence.supplyState, "unreviewed");
  assert.equal(evidence.maySend, false);
  assert.equal(opened.controlState, "manual");
  assert.deepEqual(h.controller.ownedControlTarget(h.window), {
    browserId: opened.browserId,
    port: 43210,
  });
  assert.equal(h.controller.agentControlTarget(h.window), null);
  await h.controller.navigateReference(h.window, opened.browserId, "https://next.example.test/");
  assert.equal(h.host.referenceUrl, "https://next.example.test/");
  const returned = await h.controller.giveControlBack(h.window, opened.browserId, opened.controlEpoch);
  assert.equal(returned.controlState, "agent");
  assert.deepEqual(await h.controller.close(h.window, opened.browserId), { kind: "closed" });
  await assert.rejects(() => stat(h.profile), { code: "ENOENT" });
});

test("Pack browser that opened empty stays open while its source site loads", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  const opened = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration
  });
  assert.equal(opened.kind, "ready");
  if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
  // Like the native host, report no page revision because the empty page started no tracker.
  h.host.collectorSupported = true;
  h.host.pageRevision = () => { throw new Error("The native page revision is unavailable."); };
  const navigated = await h.controller.openPackReference(h.window, h.action);
  assert.equal(navigated.kind, "ready");
  h.host.navigationPending = true;
  assert.equal((await h.controller.stateV3(h.window, opened.browserId)).kind, "ready");
  h.host.navigationPending = false;
  const loaded = await h.controller.stateV3(h.window, opened.browserId);
  assert.equal(loaded.kind, "ready");
  assert.equal(loaded.address, "https://author.example.test/");
});

test("Pack browser can hand control to the agent and remains navigable", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  const opened = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration
  });

  test("agent handoff waits for owner-bound layout and load, and rejects owner cancellation", async (t) => {
    const h = await makePackBrowserHarness(t, undefined, false, 43210);
    const opened = await h.controller.openOwned(h.window, {
      kind: "pack",
      expectedRevision: h.binding.revision,
      expectedOwnerGeneration: h.binding.ownerGeneration,
    });
    assert.equal(opened.kind, "ready");
    if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
    h.host.navigationPending = true;
    const waiting = h.controller.waitForAgentHandoff(h.window, opened.browserId, 200);
    await h.controller.navigateReference(h.window, opened.browserId, "https://delayed.test/");
    const waitingForLoad = await Promise.race([
      waiting.then(() => "ready"),
      new Promise<"waiting">((resolve) => setTimeout(() => resolve("waiting"), 20)),
    ]);
    assert.equal(waitingForLoad, "waiting");
    h.host.navigationPending = false;
    h.host.navigationCompleted?.();
    await waiting;
    await h.controller.returnControlForAgent(h.window, opened.browserId);
    assert.deepEqual(h.controller.agentControlTarget(h.window, opened.browserId), {
      browserId: opened.browserId,
      port: 43210,
    });
    assert.equal(h.host.visible, false);
    assert.equal(h.host.manualInputEnabled, false);

    const next = await h.controller.openAdditionalOwned(h.window, {
      kind: "pack",
      expectedRevision: h.binding.revision,
      expectedOwnerGeneration: h.binding.ownerGeneration,
    });
    assert.equal(next.kind, "ready");
    if (next.kind !== "ready") throw new Error("The second Pack browser did not open.");
    await assert.rejects(
      h.controller.waitForAgentHandoff(h.window, next.browserId, 200, () => false),
      /no longer current/iu,
    );
    assert.equal((await h.controller.stateV3(h.window, next.browserId)).controlState, "manual");
    const cancelled = h.controller.waitForAgentHandoff(h.window, next.browserId, 200);
    h.owners.bind(
      h.window,
      `${h.binding.workspaceId}-replacement`,
      0,
      h.binding.canonicalWorkspaceDirectory,
    );
    await assert.rejects(cancelled, /owner changed/iu);
  });

  test("owned Pack tabs use independent native hosts and retain page identity when switched", async (t) => {
    const h = await makePackBrowserHarness(t, undefined, false, 43210);
    const first = await h.controller.openOwned(h.window, {
      kind: "pack",
      expectedRevision: h.binding.revision,
      expectedOwnerGeneration: h.binding.ownerGeneration,
    });
    assert.equal(first.kind, "ready");
    if (first.kind !== "ready") throw new Error("The first tab did not open.");
    assert.equal(first.active, true);
    await h.controller.navigateReference(h.window, first.browserId, "https://a.test/");
    h.hosts[0]!.visiblePageText = "form-a=retained";
    const second = await h.controller.openAdditionalOwned(h.window, {
      kind: "pack",
      expectedRevision: h.binding.revision,
      expectedOwnerGeneration: h.binding.ownerGeneration,
    });
    assert.equal(second.kind, "ready");
    if (second.kind !== "ready") throw new Error("The second tab did not open.");
    assert.notEqual(second.browserId, first.browserId);
    assert.equal(h.hosts.length, 2);
    await h.controller.navigateReference(h.window, second.browserId, "https://b.test/");
    h.hosts[1]!.visiblePageText = "form-b";
    assert.equal(h.hosts[0]!.visiblePageText, "form-a=retained");
    await h.controller.switchOwnedTab(h.window, first.browserId);
    assert.equal(h.hosts[0]!.visible, true);
    assert.equal(h.hosts[1]!.visible, false);
    assert.equal((await h.controller.stateV3(h.window, first.browserId)).active, true);
    assert.equal((await h.controller.stateV3(h.window, second.browserId)).active, false);
    assert.equal(h.hosts[0]!.visiblePageText, "form-a=retained");
    assert.equal((await h.controller.stateV3(h.window, first.browserId)).browserId, first.browserId);
    await h.controller.switchOwnedTab(h.window, second.browserId);
    assert.equal(h.hosts[0]!.visible, false);
    assert.equal(h.hosts[1]!.visible, true);
    assert.equal(h.hosts[1]!.visiblePageText, "form-b");
    assert.equal((await h.controller.stateV3(h.window, first.browserId)).active, false);
    assert.equal((await h.controller.stateV3(h.window, second.browserId)).active, true);
    assert.equal(h.controller.listOwnedTabs(h.window).length, 2);
  });
  assert.equal(opened.kind, "ready");
  if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
  await h.controller.layout(h.window, opened.browserId, {
    x: 0, y: 0, width: 40, height: 40, sequence: 1, overlayEpoch: 0
  });
  await h.controller.navigateReference(
    h.window,
    opened.browserId,
    "https://example.com/",
  );
  h.host.navigationCompleted?.();
  await new Promise((resolve) => setImmediate(resolve));
  const shared = await h.controller.giveControlBack(h.window, opened.browserId, opened.controlEpoch);
  assert.equal(shared.controlState, "agent");
  assert.deepEqual(h.controller.agentControlTarget(h.window), {
    browserId: opened.browserId,
    port: 43210,
  });
  const navigated = await h.controller.navigateReference(
    h.window,
    opened.browserId,
    "https://example.com/",
  );
  assert.equal(h.host.referenceUrl, "https://example.com/");
  assert.equal(navigated.navigationStatus, "loaded");
});

test("Pack view-switch hide preserves the same browser and page without close or navigation", async (t) => {
  const diagnostics: ReferenceBrowserDiagnostic[] = [];
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  h.controller["options"].onDiagnostic = (diagnostic) => diagnostics.push(diagnostic);
  const opened = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  assert.equal(opened.kind, "ready");
  if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
  await h.controller.navigateReference(h.window, opened.browserId, "https://same.test/source?secret=omit");
  h.host.visiblePageText = "same-page-state";
  await h.controller.layout(h.window, opened.browserId, {
    x: 4, y: 5, width: 80, height: 50, zoom: 0.5, sequence: 1, overlayEpoch: 0,
  });
  const identity = await h.controller.stateV3(h.window, opened.browserId);
  const nativeIdentity = await h.host.fixtureDebugIdentity();
  const nativePageRevision = h.host.nativePageRevision;
  h.host.nativeCalls.length = 0;

  await h.controller.layout(h.window, opened.browserId, {
    x: 0, y: 0, width: 0, height: 0, zoom: 1, sequence: 2, overlayEpoch: 0,
  });
  assert.equal(h.host.closed, false);
  assert.equal(h.host.visible, false);
  assert.deepEqual(h.host.bounds, { x: 4, y: 5, width: 80, height: 50 });
  assert.equal(h.host.zoomFactor, 0.5);
  assert.equal(h.host.uri, "https://same.test/source?secret=omit");
  assert.equal(h.host.visiblePageText, "same-page-state");
  const hiddenDiagnostics = diagnostics.filter((event) =>
    event.phase === "layout" &&
    event.browserId === opened.browserId &&
    (event.step === "apply-layout" || event.step === "visibility-applied"));
  await h.controller.layout(h.window, opened.browserId, {
    x: 0, y: 0, width: 0, height: 0, zoom: 1, sequence: 3, overlayEpoch: 0,
  });
  assert.equal(diagnostics.filter((event) =>
    event.phase === "layout" &&
    event.browserId === opened.browserId &&
    (event.step === "apply-layout" || event.step === "visibility-applied")).length,
  hiddenDiagnostics.length);
  const session = (h.controller as unknown as {
    sessions: Map<string, { lastLayout: unknown }>;
  }).sessions.get(opened.browserId);
  assert.deepEqual(session?.lastLayout, {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    zoom: 1,
    sequence: 3,
    overlayEpoch: 0,
  });
  h.host.navigationCompleted?.();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.host.visible, false);
  assert.deepEqual(h.host.bounds, { x: 4, y: 5, width: 80, height: 50 });
  assert.equal(h.host.zoomFactor, 0.5);

  await h.controller.layout(h.window, opened.browserId, {
    x: 4, y: 5, width: 80, height: 50, sequence: 4, overlayEpoch: 0,
  });
  assert.equal(h.host.visible, true);
  assert.equal(h.host.closed, false);
  assert.equal(h.host.uri, "https://same.test/source?secret=omit");
  assert.equal(h.host.visiblePageText, "same-page-state");
  assert.equal(h.host.nativePageRevision, nativePageRevision);
  assert.deepEqual(await h.host.fixtureDebugIdentity(), nativeIdentity);
  assert.equal((await h.controller.stateV3(h.window, opened.browserId)).browserId, identity.browserId);
  assert.equal(h.host.nativeCalls.includes("close"), false);
  assert.equal(h.host.nativeCalls.includes("navigateReferenceUrl"), false);
  assert.equal(h.host.nativeCalls.includes("reloadReference"), false);
  assert.equal(h.host.nativeCalls.includes("loadReferenceUrl"), false);
  assert.ok(diagnostics.some((event) =>
    event.phase === "layout" &&
    event.step === "apply-layout" &&
    event.browserId === opened.browserId &&
    event.keepBackgroundViewport === true &&
    event.boundsWidth === 80 &&
    event.boundsHeight === 50));
  assert.ok(diagnostics.every((event) => event.origin === undefined));
  assert.ok(diagnostics.every((event) => !JSON.stringify(event).includes("?secret")));
});

test("late Pack layout follows the live owned browser in the same window", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  const first = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  assert.equal(first.kind, "ready");
  if (first.kind !== "ready") throw new Error("The first Pack browser did not open.");

  const second = await h.controller.openAdditionalOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  assert.equal(second.kind, "ready");
  if (second.kind !== "ready") throw new Error("The second Pack browser did not open.");
  await h.controller.close(h.window, first.browserId);

  await h.controller.layout(h.window, first.browserId, {
    x: 4, y: 6, width: 80, height: 50, sequence: 1, overlayEpoch: 0,
  });

  assert.equal(h.hosts[1]?.visible, true);
  assert.deepEqual(h.hosts[1]?.bounds, { x: 4, y: 6, width: 80, height: 50 });
  assert.equal(h.controller.ownedControlTarget(h.window)?.browserId, second.browserId);
});

test("late Pack layout does not close a live owned browser during transient native readiness", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  const first = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  assert.equal(first.kind, "ready");
  if (first.kind !== "ready") throw new Error("The first Pack browser did not open.");

  const second = await h.controller.openAdditionalOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  assert.equal(second.kind, "ready");
  if (second.kind !== "ready") throw new Error("The second Pack browser did not open.");
  await h.controller.close(h.window, first.browserId);
  const replacement = h.hosts[1]!;
  replacement.ready = false;
  replacement.loaded = false;

  await h.controller.layout(h.window, first.browserId, {
    x: 4, y: 6, width: 80, height: 50, sequence: 1, overlayEpoch: 0,
  });

  replacement.ready = true;
  replacement.loaded = true;
  await h.controller.layout(h.window, second.browserId, {
    x: 8, y: 10, width: 90, height: 60, sequence: 2, overlayEpoch: 0,
  });
  assert.equal(replacement.closed, false);
  assert.deepEqual(replacement.bounds, { x: 8, y: 10, width: 90, height: 60 });
});

test("Pack target-tab open survives a same-workspace revision change", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  const opened = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  assert.equal(opened.kind, "ready");
  if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
  let current = true;
  const targetOpen = completeAgentBrowserTargetOpen(
    "https://target.test/",
    () => current,
    {
      navigate: (address) =>
        h.controller.navigateReference(h.window, opened.browserId, address),
      wait: (isCurrent) =>
        h.controller.waitForAgentHandoff(h.window, opened.browserId, 500, isCurrent),
      returnControl: () =>
        h.controller.returnControlForAgent(h.window, opened.browserId),
      state: () => h.controller.stateV3(h.window, opened.browserId),
      restoreManual: (expectedControlEpoch) =>
        h.controller.takeOver(h.window, opened.browserId, expectedControlEpoch),
      cancel: () => h.controller.close(h.window, opened.browserId),
      target: () => h.controller.agentControlTarget(h.window, opened.browserId),
    },
  );
  await h.controller.navigateReference(h.window, opened.browserId, "https://target.test/sign-in");
  const revised = h.owners.bind(
    h.window,
    h.binding.workspaceId,
    h.binding.revision + 1,
    h.binding.canonicalWorkspaceDirectory,
  );
  assert.equal(revised.ownerRequestId, h.binding.ownerRequestId);
  assert.equal(revised.ownerGeneration, h.binding.ownerGeneration);
  h.host.navigationPending = false;
  h.host.navigationCompleted?.();
  await h.controller.layout(h.window, opened.browserId, {
    x: 0, y: 0, width: 80, height: 50, sequence: 1, overlayEpoch: 0,
  });
  const target = await targetOpen;
  current = false;
  assert.equal(target.browserId, opened.browserId);
  assert.equal(target.port, 43210);
  assert.deepEqual(h.controller.agentControlTarget(h.window), {
    browserId: opened.browserId,
    port: 43210,
  });
  assert.equal((await h.controller.stateV3(h.window, opened.browserId)).kind, "ready");
});

test("Pack target-tab open retries agent handoff when a redirect starts during capture", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  const opened = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  assert.equal(opened.kind, "ready");
  if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
  await h.controller.layout(h.window, opened.browserId, {
    x: 0, y: 0, width: 80, height: 50, sequence: 1, overlayEpoch: 0,
  });
  let captureCount = 0;
  const originalCaptureLocal = h.host.captureLocal.bind(h.host);
  h.host.captureLocal = async () => {
    captureCount += 1;
    if (captureCount === 1) {
      h.host.navigationPending = true;
      h.host.navigationGeneration += 1;
      setTimeout(() => {
        h.host.navigationPending = false;
        h.host.navigationCompleted?.();
      }, 20);
    }
    return originalCaptureLocal();
  };
  const target = await completeAgentBrowserTargetOpen(
    "https://target.test/",
    () => true,
    {
      navigate: (address) =>
        h.controller.navigateReference(h.window, opened.browserId, address),
      wait: (isCurrent) =>
        h.controller.waitForAgentHandoff(h.window, opened.browserId, 500, isCurrent),
      returnControl: () =>
        h.controller.returnControlForAgent(h.window, opened.browserId, 500),
      state: () => h.controller.stateV3(h.window, opened.browserId),
      restoreManual: (expectedControlEpoch) =>
        h.controller.takeOver(h.window, opened.browserId, expectedControlEpoch),
      cancel: () => h.controller.close(h.window, opened.browserId),
      target: () => h.controller.agentControlTarget(h.window, opened.browserId),
    },
  );
  assert.equal(captureCount, 2);
  assert.equal(target.browserId, opened.browserId);
  assert.equal(h.host.closed, false);
  const state = await h.controller.stateV3(h.window, opened.browserId);
  assert.equal(state.kind, "ready");
  assert.equal(state.controlState, "app");
});

test("a different origin leaves the Pack browser in manual control during handoff", async (t) => {
  for (const phase of ["approval", "capture"] as const) {
    const h = await makePackBrowserHarness(t, undefined, false, 43210);
    const opened = await h.controller.openOwned(h.window, {
      kind: "pack",
      expectedRevision: h.binding.revision,
      expectedOwnerGeneration: h.binding.ownerGeneration,
    });
    assert.equal(opened.kind, "ready");
    await h.controller.layout(h.window, opened.browserId, {
      x: 0, y: 0, width: 80, height: 50, sequence: 1, overlayEpoch: 0,
    });
    let agentControlPublished = false;
    h.controller.onStateChangedV3((_window, state) => {
      if (state.kind === "ready" && state.controlState === "app") agentControlPublished = true;
    });
    const approvedPage = "https://approved.test/start";
    const otherPage = "https://different.test/next";
    let notifyApprovalStarted!: () => void;
    const approvalStarted = new Promise<void>((resolve) => { notifyApprovalStarted = resolve; });
    let finishApproval!: () => void;
    const approvalFinished = new Promise<void>((resolve) => { finishApproval = resolve; });
    const captureLocal = h.host.captureLocal.bind(h.host);
    if (phase === "capture") {
      h.host.captureLocal = async () => {
        const png = await captureLocal();
        h.host.uri = otherPage;
        return png;
      };
    }
    let checks = 0;
    const attempt = completeAgentBrowserTargetOpen(approvedPage, () => true, {
      navigate: (address) => h.controller.navigateReference(h.window, opened.browserId, address),
      wait: (current) => h.controller.waitForAgentHandoff(h.window, opened.browserId, 500, current),
      currentAddress: () => h.controller.ownedControlTargetAddress(h.window, opened.browserId),
      onNavigationOrigin: async (address) => {
        // The page moved to another site during handoff; the retry asks again and the author denies it.
        if (address !== approvedPage) throw new Error(`The user did not approve access to ${address}`);
        if (phase === "approval" && ++checks === 1) {
          notifyApprovalStarted();
          await approvalFinished;
        }
      },
      returnControl: (approvedOrigin) => h.controller.returnControlForAgent(
        h.window, opened.browserId, 500, () => true, approvedOrigin),
      state: () => h.controller.stateV3(h.window, opened.browserId),
      restoreManual: (epoch) => h.controller.takeOver(h.window, opened.browserId, epoch),
      cancel: async () => {},
      target: () => h.controller.agentControlTarget(h.window, opened.browserId),
    });
    const rejected = assert.rejects(attempt, /left the approved site before sharing|did not approve access/u);
    if (phase === "approval") {
      await Promise.race([approvalStarted, attempt]);
      h.host.uri = otherPage;
      h.host.navigationGeneration++;
      finishApproval();
    }
    await rejected;
    assert.equal(agentControlPublished, false, phase);
    assert.equal(h.host.closed, false, phase);
    assert.equal(h.host.manualInputEnabled, true, phase);
    assert.equal((await h.controller.stateV3(h.window, opened.browserId)).controlState, "manual", phase);
  }
});

test("Pack target-tab open rejects and closes when a redirect does not settle before the deadline", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  const opened = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  assert.equal(opened.kind, "ready");
  if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
  await h.controller.layout(h.window, opened.browserId, {
    x: 0, y: 0, width: 80, height: 50, sequence: 1, overlayEpoch: 0,
  });
  const originalCaptureLocal = h.host.captureLocal.bind(h.host);
  h.host.captureLocal = async () => {
    h.host.navigationPending = true;
    h.host.navigationGeneration += 1;
    return originalCaptureLocal();
  };
  await assert.rejects(
    completeAgentBrowserTargetOpen(
      "https://target.test/",
      () => true,
      {
        navigate: (address) =>
          h.controller.navigateReference(h.window, opened.browserId, address),
        wait: (isCurrent) =>
          h.controller.waitForAgentHandoff(h.window, opened.browserId, 40, isCurrent),
        returnControl: () =>
          h.controller.returnControlForAgent(h.window, opened.browserId, 40),
        state: () => h.controller.stateV3(h.window, opened.browserId),
        restoreManual: (expectedControlEpoch) =>
          h.controller.takeOver(h.window, opened.browserId, expectedControlEpoch),
        cancel: () => h.controller.close(h.window, opened.browserId),
        target: () => h.controller.agentControlTarget(h.window, opened.browserId),
      },
    ),
    /could not return control to the app before sharing|did not become (?:visible and )?ready/iu,
  );
  assert.equal(h.host.closed, true);
});

test("direct returnControlForAgent closes cleanly when gate restore fails or throws after a redirect", async (t) => {
  for (const mode of ["false-return", "readback-false", "throws"] as const) {
    const h = await makePackBrowserHarness(t, undefined, false, 43210);
    const opened = await h.controller.openOwned(h.window, {
      kind: "pack",
      expectedRevision: h.binding.revision,
      expectedOwnerGeneration: h.binding.ownerGeneration,
    });
    assert.equal(opened.kind, "ready");
    if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
    await h.controller.layout(h.window, opened.browserId, {
      x: 0, y: 0, width: 80, height: 50, sequence: 1, overlayEpoch: 0,
    });
    const originalCaptureLocal = h.host.captureLocal.bind(h.host);
    h.host.captureLocal = async () => {
      h.host.navigationPending = true;
      h.host.navigationGeneration += 1;
      return originalCaptureLocal();
    };
    const originalSetManualInput = h.host.setManualInput.bind(h.host);
    h.host.setManualInput = (enabled: boolean) => {
      if (!enabled) return originalSetManualInput(false);
      if (mode === "false-return") return false;
      if (mode === "throws") throw new Error("Input gate restore failed.");
      originalSetManualInput(true);
      h.host.manualInputEnabled = false;
      return true;
    };
    await assert.rejects(
      h.controller.returnControlForAgent(h.window, opened.browserId, 200),
      /could not return control to the app before sharing/iu,
    );
    assert.equal(h.host.closed, true);
    await assert.rejects(
      h.controller.stateV3(h.window, opened.browserId),
      /not available/iu,
    );
  }
});

test("direct returnControlForAgent timeout or cancellation keeps a usable browser or closes an unusable one", async (t) => {
  // Timeout with loaded page keeps manual control and input enabled.
  {
    const h = await makePackBrowserHarness(t, undefined, false, 43210);
    const opened = await h.controller.openOwned(h.window, {
      kind: "pack",
      expectedRevision: h.binding.revision,
      expectedOwnerGeneration: h.binding.ownerGeneration,
    });
    assert.equal(opened.kind, "ready");
    if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
    await h.controller.layout(h.window, opened.browserId, {
      x: 0, y: 0, width: 80, height: 50, sequence: 1, overlayEpoch: 0,
    });
    const originalCaptureLocal = h.host.captureLocal.bind(h.host);
    h.host.captureLocal = async () => {
      h.host.navigationPending = true;
      h.host.navigationGeneration += 1;
      return originalCaptureLocal();
    };
    await assert.rejects(
      h.controller.returnControlForAgent(h.window, opened.browserId, 40),
      /could not return control to the app before sharing|did not become (?:visible and )?ready/iu,
    );
    assert.equal(h.host.closed, false);
    assert.equal(h.host.manualInputEnabled, true);
    assert.equal((await h.controller.stateV3(h.window, opened.browserId)).controlState, "manual");
  }

  // Timeout while unloaded closes the browser instead of stranding it with input disabled.
  {
    const h = await makePackBrowserHarness(t, undefined, false, 43210);
    const opened = await h.controller.openOwned(h.window, {
      kind: "pack",
      expectedRevision: h.binding.revision,
      expectedOwnerGeneration: h.binding.ownerGeneration,
    });
    assert.equal(opened.kind, "ready");
    if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
    await h.controller.layout(h.window, opened.browserId, {
      x: 0, y: 0, width: 80, height: 50, sequence: 1, overlayEpoch: 0,
    });
    const originalCaptureLocal = h.host.captureLocal.bind(h.host);
    h.host.captureLocal = async () => {
      h.host.loaded = false;
      h.host.navigationPending = true;
      h.host.navigationGeneration += 1;
      return originalCaptureLocal();
    };
    await assert.rejects(
      h.controller.returnControlForAgent(h.window, opened.browserId, 40),
      /could not return control to the app before sharing|did not become (?:visible and )?ready/iu,
    );
    assert.equal(h.host.closed, true);
  }

  // Cancellation during retry wait preserves a usable manual browser.
  {
    const h = await makePackBrowserHarness(t, undefined, false, 43210);
    const opened = await h.controller.openOwned(h.window, {
      kind: "pack",
      expectedRevision: h.binding.revision,
      expectedOwnerGeneration: h.binding.ownerGeneration,
    });
    assert.equal(opened.kind, "ready");
    if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
    await h.controller.layout(h.window, opened.browserId, {
      x: 0, y: 0, width: 80, height: 50, sequence: 1, overlayEpoch: 0,
    });
    let current = true;
    const originalCaptureLocal = h.host.captureLocal.bind(h.host);
    h.host.captureLocal = async () => {
      h.host.navigationPending = true;
      h.host.navigationGeneration += 1;
      current = false;
      return originalCaptureLocal();
    };
    await assert.rejects(
      h.controller.returnControlForAgent(h.window, opened.browserId, 500, () => current),
      /no longer current/iu,
    );
    assert.equal(h.host.closed, false);
    assert.equal(h.host.manualInputEnabled, true);
    assert.equal((await h.controller.stateV3(h.window, opened.browserId)).controlState, "manual");
  }
});

test("returnControlForAgent shares one deadline across retries and keeps the tab when a slow final attempt times out", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  const opened = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  assert.equal(opened.kind, "ready");
  if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
  await h.controller.layout(h.window, opened.browserId, {
    x: 0, y: 0, width: 80, height: 50, sequence: 1, overlayEpoch: 0,
  });
  let captureCount = 0;
  const originalCaptureLocal = h.host.captureLocal.bind(h.host);
  h.host.captureLocal = async () => {
    captureCount += 1;
    if (captureCount === 1) {
      h.host.navigationPending = true;
      h.host.navigationGeneration += 1;
      setTimeout(() => {
        h.host.navigationPending = false;
        h.host.navigationCompleted?.();
      }, 15);
      return originalCaptureLocal();
    }
    return new Promise<Uint8Array>(() => undefined);
  };
  const startedAt = performance.now();
  await assert.rejects(
    h.controller.returnControlForAgent(h.window, opened.browserId, 90),
    (error: Error) => error.name === "BrowserHandoffTimedOutError" && /kept loading/u.test(error.message),
  );
  const elapsed = performance.now() - startedAt;
  assert.equal(captureCount, 2);
  assert.ok(elapsed < 1_000, `Expected shared deadline to abort slow final attempt, took ${elapsed}ms`);
  // A slow page must not close the tab: the open can retry, and a shared browser stays shared.
  assert.equal(h.host.closed, false);
  assert.equal(h.host.manualInputEnabled, true);
  assert.equal((await h.controller.stateV3(h.window, opened.browserId)).controlState, "manual");
});

test("Pack preview resources cannot use the reference Browser Canvas path", async (t) => {
  const h = await makePackBrowserHarness(t, async () => "pack-preview://scope/index.html");
  await assert.rejects(
    () => h.controller.openPackReference(h.window, h.action),
    /Open an HTTP or HTTPS reference/,
  );
  assert.equal(h.profile, "");
  assert.equal(h.host.ready, false);
  assert.equal(h.host.nativeCalls.length, 0);
});

test("reference-free browser opens only for the current Pack owner", async (t) => {
  const h = await makePackBrowserHarness(t);
  await assert.rejects(() => h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration + 1
  }), /Pack workspace owner changed/);
  assert.equal(h.host.nativeCalls.includes("loadReferenceBlank"), false);

  const opened = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration
  });
  assert.equal(opened.kind, "ready");
  if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
  assert.equal(opened.ownerGeneration, h.binding.ownerGeneration);
  assert.equal(opened.pageMode, "unreferenced");
  assert.equal(opened.supplyState, "unreviewed");
  assert.equal(h.host.uri, "about:blank");
  assert.deepEqual(h.nativeOptions, { authorReference: true });
  assert.equal(h.host.nativeCalls.filter((call) => call === "loadReferenceBlank").length, 1);
  await h.controller.close(h.window, opened.browserId);
});

test("a late Pack reference cannot open after its owner changes", async (t) => {
  let release!: (url: string) => void;
  const source = new Promise<string>((resolve) => { release = resolve; });
  const h = await makePackBrowserHarness(t, () => source);
  const opening = h.controller.openPackReference(h.window, h.action);
  h.owners.bind(h.window, `${h.binding.workspaceId}-replacement`, 0, h.binding.canonicalWorkspaceDirectory);
  release("https://author.example.test/");
  await assert.rejects(opening, /owner changed/);
  assert.equal(h.host.ready, false);
  assert.equal(h.profile, "");
  await assert.rejects(() => h.controller.openPackReference(h.window, h.action), /owner changed/);
});

test("foreign windows and stale Pack selectors cannot establish an owner", async (t) => {
  const h = await makePackBrowserHarness(t);
  await assert.rejects(() => h.controller.openPackReference(createWindow(8031), h.action), /owner changed/);
  await assert.rejects(() => h.controller.openPackReference(h.window, {
    ...h.action, expectedOwnerGeneration: h.action.expectedOwnerGeneration + 1
  }), /owner changed/);
  assert.equal(h.profile, "");
  assert.equal(h.host.ready, false);
});

test("a Pack replacement while native initialization is pending cannot publish a browser", async (t) => {
  const h = await makePackBrowserHarness(t);
  let release!: () => void;
  let started!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const began = new Promise<void>((resolve) => { started = resolve; });
  const originalInit = h.host.init.bind(h.host);
  h.host.init = async () => {
    started();
    await pending;
    return originalInit();
  };
  const opening = h.controller.openPackReference(h.window, h.action);
  await began;
  h.owners.bind(h.window, `${h.binding.workspaceId}-replacement`, 0, h.binding.canonicalWorkspaceDirectory);
  release();
  await assert.rejects(opening, /owner changed/);
  assert.equal(h.host.closed, true);
  await assert.rejects(() => stat(h.profile), { code: "ENOENT" });
});

test("Pack profile cannot overlap its canonical workspace", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, true);
  const result = await h.controller.openPackReference(h.window, h.action);
  assert.equal(result.kind, "cleanup-pending");
  assert.equal(h.host.ready, false);
  assert.equal(await readFile(path.join(h.workspace, "brief.txt"), "utf8"), "Pack workspace fixture");
  assert.ok((await stat(h.profile)).isDirectory());
});

test("changing a Pack revision keeps its browser owned and usable", async (t) => {
  const h = await makePackBrowserHarness(t);
  const opened = await h.controller.openPackReference(h.window, h.action);
  assert.equal(opened.kind, "ready");
  const revised = h.owners.bind(
    h.window,
    h.binding.workspaceId,
    h.binding.revision + 1,
    h.binding.canonicalWorkspaceDirectory,
  );
  assert.equal(revised.ownerRequestId, h.binding.ownerRequestId);
  assert.equal(revised.ownerGeneration, h.binding.ownerGeneration);
  const navigated = await h.controller.navigateReference(
    h.window,
    opened.browserId,
    "https://example.test/",
  );
  assert.equal(navigated.kind, "ready");
  assert.equal(h.host.closed, false);
  assert.deepEqual(await h.controller.close(h.window, opened.browserId), { kind: "closed" });
  await assert.rejects(() => stat(h.profile), { code: "ENOENT" });
  assert.equal(await readFile(path.join(h.workspace, "brief.txt"), "utf8"), "Pack workspace fixture");
});

test("replacing a Pack workspace directory invalidates the owner", async (t) => {
  const h = await makePackBrowserHarness(t);
  const opened = await h.controller.openPackReference(h.window, h.action);
  assert.equal(opened.kind, "ready");
  await rename(h.workspace, `${h.workspace}-original`);
  await mkdir(h.workspace);
  assert.equal(h.owners.getBinding(h.window), null);
  await assert.rejects(() => h.controller.navigateReference(h.window, opened.browserId,
    "https://example.test/"), /not available|owner changed/);
  assert.deepEqual(await h.controller.close(h.window, opened.browserId), { kind: "closed" });
  assert.equal(await readFile(path.join(`${h.workspace}-original`, "brief.txt"), "utf8"), "Pack workspace fixture");
});

test("Pack profile remains until the owned browser exit is confirmed", async (t) => {
  const h = await makePackBrowserHarness(t);
  const opened = await h.controller.openPackReference(h.window, h.action);
  assert.equal(opened.kind, "ready");
  h.host.processExited = false;
  assert.deepEqual(await h.controller.close(h.window, opened.browserId), { kind: "cleanup-pending" });
  assert.ok((await stat(h.profile)).isDirectory());
  h.host.processExited = true;
  assert.deepEqual(await h.controller.retryCleanup(h.window, opened.browserId), { kind: "closed" });
  await assert.rejects(() => stat(h.profile), { code: "ENOENT" });
});

function makeController(options: {
  host?: FakeHost;
  createProfile?: (root: string, prefix: string) => Promise<string>;
  getContext?: () => ReferenceBrowserContext | null;
  loadNativeAddon?: () => { runtimeVersion(): string | null; WebView2Host: new () => FakeHost };
  removeProfile?: (path: string) => Promise<void>;
  onCleanupPending?: () => void;
  cleanupRetry?: { delayMs: number; attempts: number };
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
    ...(options.cleanupRetry ? { cleanupRetry: options.cleanupRetry } : {}),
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

async function makeM1dProjectHarness(
  t: { after(callback: () => void | Promise<void>): void },
  options: {
    failTransport?: Error;
    beforeDispatch?: () => void;
    afterDispatch?: () => Promise<void>;
    collectorSupported?: boolean;
    beforeOwnerCheck?: () => Promise<void>;
    createCaptureImage?: (png: Uint8Array) => TestCaptureImage;
    scaleFactor?: number;
    agentControlPort?: number;
  } = {}
) {
  await mkdir(tempRoot, { recursive: true });
  const root = await mkdtemp(path.join(tempRoot, "m1d-source-flow-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const projectDirectory = path.join(root, "project");
  await mkdir(projectDirectory);
  const projectFilePath = path.join(projectDirectory, "demo.yaml");
  await writeFile(projectFilePath, "id: m1d-project\n");
  const savedUrl = "https://author.example.test/start";
  const version = "a".repeat(64);
  const context = {
    filePath: projectFilePath,
    project: {
      schemaVersion: 1,
      id: "m1d-project",
      name: "M1d fixture",
      description: "Offline page-read fixture",
      references: [{
        id: "saved-page",
        kind: "webPage",
        uri: savedUrl,
        title: "Saved page"
      }],
      editions: [{
        schemaVersion: 1,
        id: "edition-1",
        name: "Desktop",
        referenceIds: [],
        reviewState: "reviewed",
        story: { cues: [] }
      }]
    },
    version
  } as OpenProjectContext;
  const projectStore = {
    getOpenProjectContext: () => context,
    assertCurrentVersion: async (expected: string) => {
      await options.beforeOwnerCheck?.();
      if (expected !== context.version) throw new Error("The project version changed.");
    }
  };
  const window = createWindow(Math.floor(Math.random() * 1_000_000) + 10_000);
  const ownerResolver = new ProjectReferenceOwnerResolverV3(projectStore);
  ownerResolver.associate(window, context);

  const host = new FakeHost();
  host.collectorSupported = options.collectorSupported ?? true;
  host.visiblePageText = "Owner: user@example.test; access_token=abc123";
  host.captureBytes = makeValidPng();
  let transportCalls = 0;
  let transportAborts = 0;
  let transportedPrompt: string | undefined;
  let transportedAttachments: Array<{ type: string; data: string; mimeType: string }> = [];
  let transportModelId: string | undefined;
  const copilot = {
    isModelAvailable: () => false,
    isReasoningEffortAvailable: () => false,
    getModelChoice: () => undefined,
    assertReviewedPageTransportAvailable: () => undefined,
    abortCurrentRequest: async () => { transportAborts++; },
    generateChatBatch: async (
      prompt: string,
      modelId: string,
      _reasoningEffort: string | undefined,
      attachments: Array<{ type: string; data: string; mimeType: string }>,
      beforeSend?: () => Promise<void>,
      _onMessageDelta?: (delta: string) => void,
      reviewedPageOptions?: { beforeDispatch: () => void }
    ) => {
      await beforeSend?.();
      options.beforeDispatch?.();
      reviewedPageOptions?.beforeDispatch();
      transportCalls++;
      transportedPrompt = prompt;
      transportedAttachments = attachments.map((attachment) => ({ ...attachment }));
      transportModelId = modelId;
      await options.afterDispatch?.();
      if (options.failTransport) throw options.failTransport;
      return {
        message: "Draft ready",
        editions: [{ editionId: "edition-1", story: { cues: [] } }]
      };
    }
  } as unknown as CopilotService;
  const chat = new ChatService(projectStore as unknown as ProjectStore, copilot);
  let profilePath = "";
  let nativeOptions: unknown;
  const controller = new ReferenceBrowserController({
    tempDirectory: root,
    fixtures: new Map(),
    getContext: () => null,
    projectOwnerResolver: ownerResolver,
    openProjectReference: async (referenceId) => {
      assert.equal(referenceId, "saved-page");
      return savedUrl;
    },
    prepareReviewedPageRequest: (input, owner) =>
      chat.prepareReviewedPageRequest(input, owner),
    assertReviewedPageReady: (requestId) => chat.assertReviewedPageReady(requestId),
    sendReviewedPage: (envelope, fence) => chat.sendReviewedPage(envelope, fence),
    cancelReviewedPageRequest: (requestId) => chat.cancelReviewedPageRequest(requestId),
    getScaleFactor: () => options.scaleFactor ?? 1,
    ...(options.agentControlPort
      ? { allocateAgentControlPort: async () => options.agentControlPort! } : {}),
    ...(options.createCaptureImage ? { createCaptureImage: options.createCaptureImage } : {}),
    createProfile: async (profileRoot, prefix) => {
      profilePath = await mkdtemp(path.join(profileRoot, prefix));
      return profilePath;
    },
    removeProfile: async (profilePath) =>
      rm(profilePath, { recursive: true, force: true }),
    loadNativeAddon: () => ({
      runtimeVersion: () => "offline-fixture",
      WebView2Host: class {
        constructor(_handle: Buffer, _profile: string, options: unknown) {
          nativeOptions = options;
          return host;
        }
      } as unknown as new () => FakeHost
    })
  });
  t.after(() => controller.dispose());

  const owner = await controller.projectOwner(window);
  const action: ReferenceSiteActionV3 = {
    protocolVersion: 3,
    referenceId: "saved-page",
    expectedOwnerVersion: owner.projectVersion,
    expectedOwnerGeneration: owner.ownerGeneration
  };
  const opened = await controller.openProjectReference(window, action);
  const browserId = opened.browserId;
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 100, height: 80, sequence: 1, overlayEpoch: 0
  });
  return {
    controller,
    ownerResolver,
    host,
    window,
    action,
    browserId,
    version,
    savedUrl,
    context,
    get profilePath() { return profilePath; },
    get nativeOptions() { return nativeOptions; },
    transport: {
      get calls() { return transportCalls; },
      get aborts() { return transportAborts; },
      get prompt() { return transportedPrompt; },
      get attachments() { return transportedAttachments; },
      get modelId() { return transportModelId; }
    }
  };
}

test("Project startup selects native author sign-in with and without agent control", async (t) => {
  for (const agentControlPort of [undefined, 43210]) {
    const h = await makeM1dProjectHarness(t, agentControlPort ? { agentControlPort } : {});
    assert.deepEqual(h.nativeOptions, {
      authorReference: true,
      ...(agentControlPort ? { agentControlPort } : {})
    });
  }
});

test("saving a captured resource keeps the project browser and its profile usable", async (t) => {
  const directory = await makeTestDirectory();
  const projectDirectory = path.join(directory.path, "project");
  const profilePath = path.join(directory.path, "profile");
  await mkdir(projectDirectory);
  const store = new ProjectStore();
  const project = sampleProject();
  project.references.push({ id: "site", kind: "webPage", uri: "https://fixture.invalid/site" });
  const created = await store.create(projectDirectory, project);
  const window = createWindow(5001);
  const resolver = new ProjectReferenceOwnerResolverV3(store);
  resolver.associate(window, store.getOpenProjectContext());
  const host = new FakeHost();
  host.collectorSupported = true;
  host.captureBytes = makeValidPng();
  const cancelled: string[] = [];
  const controller = new ReferenceBrowserController({
    tempDirectory: directory.path,
    fixtures: new Map(),
    projectOwnerResolver: resolver,
    openProjectReference: (id) => store.openReference(id),
    prepareReviewedPageRequest: async (input, owner) => ({
      requestId: "00000000-0000-4000-8000-000000000001", requestSha256: "b".repeat(64),
      sessionId: "00000000-0000-4000-8000-000000000002",
      userMessageId: "00000000-0000-4000-8000-000000000003",
      projectId: project.id, projectVersion: owner.projectVersion,
      ownerRequestId: owner.ownerRequestId, ownerGeneration: owner.ownerGeneration,
      pageReferenceId: input.pageReferenceId, message: input.message,
      selectedReferenceIds: input.selectedReferenceIds, targetEditionIds: input.targetEditionIds,
      modelId: input.modelId, settingsRevision: 1, preparedContextDigest: "c".repeat(64)
    }),
    cancelReviewedPageRequest: (id) => { cancelled.push(id); },
    getScaleFactor: () => 1,
    createProfile: async () => { await mkdir(profilePath); return profilePath; },
    removeProfile: async () => {},
    loadNativeAddon: () => ({
      runtimeVersion: () => "offline-fixture",
      WebView2Host: class { constructor() { return host; } } as unknown as new () => FakeHost
    })
  });
  t.after(async () => { await controller.dispose(); await directory.cleanup(); });
  store.onDidChange((change) => {
    if (change.kind !== "saved" || !controller.projectSaved(window, change.context)) {
      resolver.associate(window, change.kind === "closed" ? null : change.context);
    }
  });
  const owner = await controller.projectOwner(window);
  const opened = await controller.openProjectReference(window, {
    protocolVersion: 3, referenceId: "site",
    expectedOwnerVersion: owner.projectVersion, expectedOwnerGeneration: owner.ownerGeneration
  });
  assert.equal(opened.kind, "ready");
  await controller.layout(window, opened.browserId, {
    x: 0, y: 0, width: 1, height: 1, sequence: 1, overlayEpoch: 0
  });
  const connecting = await controller.connectSite(window, {
    protocolVersion: 3, referenceId: "site",
    expectedOwnerVersion: owner.projectVersion, expectedOwnerGeneration: owner.ownerGeneration
  });
  await controller.completeSiteConnect(window, {
    protocolVersion: 3, connectionId: connecting.connectionId,
    expectedConnectionRevision: connecting.connectionRevision
  });
  const frozen = await controller.prepareReviewedPageRequest(window, {
    message: "Review this page", targetEditionIds: ["edition-1"],
    selectedReferenceIds: ["site"], pageReferenceId: "site", modelId: "offline"
  });
  const before = await controller.stateV3(window, opened.browserId);
  const readRequest = {
    protocolVersion: 3 as const, browserId: opened.browserId, requestId: frozen.requestId,
    referenceId: "site", expectedOwnerGeneration: before.ownerGeneration,
    expectedNavigationGeneration: before.navigationGeneration,
    expectedPageRevision: before.pageRevision, expectedControlEpoch: before.controlEpoch,
    representation: "text" as const
  };
  await controller.readPageLocal(window, readRequest);
  const oldBinding = resolver.getBinding(window);
  assert.ok(oldBinding);
  const shot = await controller.captureLocal(window, opened.browserId);
  const original = Buffer.from(shot.png);
  const resources = new ResourceService(
    store, {} as ProjectSettingsStore, {} as CopilotService
  );
  const batch = await resources.acquire(created.snapshot.version, [{ type: "image", bytes: original }]);
  assert.equal(batch.failures.length, 0);
  assert.equal(batch.references.length, 1);
  project.references.push(...batch.references);
  const saved = await store.save(project, created.snapshot.version);
  const newOwner = await controller.projectOwner(window);
  assert.equal(newOwner.projectVersion, saved.version);
  await assert.rejects(resolver.assertCurrent(oldBinding), /stale/);
  assert.deepEqual(cancelled, [frozen.requestId]);
  await assert.rejects(controller.readPageLocal(window, readRequest), /Prepare a current chat request/);
  assert.equal((await stat(profilePath)).isDirectory(), true);
  assert.equal(host.closed, false);
  assert.equal((await controller.stateV3(window, opened.browserId)).kind, "ready");
  await controller.navigateReference(window, opened.browserId, "https://fixture.invalid/next");
  assert.deepEqual(await readFile(path.join(projectDirectory, batch.references[0]!.uri)), original);
  assert.deepEqual(Buffer.from((await controller.captureLocal(window, opened.browserId)).png), original);

  project.references[0]!.uri = "https://fixture.invalid/replaced";
  await store.save(project, saved.version);
  await assert.rejects(controller.stateV3(window, opened.browserId), /not available/);
});

async function prepareConnectedPage(
  harness: Awaited<ReturnType<typeof makeM1dProjectHarness>>,
  representation: "text" | "viewport" | "text-and-viewport" = "text-and-viewport"
) {
  const { controller, window, browserId, action, savedUrl, host } = harness;
  const connecting = await controller.connectSite(window, action);
  assert.equal(connecting.state, "connecting");
  const connected = await controller.completeSiteConnect(window, {
    protocolVersion: 3,
    connectionId: connecting.connectionId,
    expectedConnectionRevision: connecting.connectionRevision
  });
  assert.equal(connected.state, "connected");
  await controller.navigateReference(
    window,
    browserId,
    "https://login.other-company.example/sign-in?tenant=private"
  );
  assert.equal(host.currentUri(), "https://login.other-company.example/sign-in?tenant=private");

  const frozen = await controller.prepareReviewedPageRequest(window, {
    message: "Summarize the visible account page.",
    targetEditionIds: ["edition-1"],
    selectedReferenceIds: ["saved-page"],
    references: [{
      referenceId: "saved-page",
      representation: { type: "url", url: savedUrl }
    }],
    pageReferenceId: "saved-page",
    modelId: "model-without-readiness-metadata"
  });
  const state = await controller.stateV3(window, browserId);
  const evidence = await controller.readPageLocal(window, {
    protocolVersion: 3,
    browserId,
    requestId: frozen.requestId,
    referenceId: "saved-page",
    expectedOwnerGeneration: state.ownerGeneration,
    expectedNavigationGeneration: state.navigationGeneration,
    expectedPageRevision: state.pageRevision,
    expectedControlEpoch: state.controlEpoch,
    representation
  });
  return { connecting, connected, frozen, evidence };
}

test("public project pages can be reviewed and sent without an optional site sign-in", async (t) => {
  const harness = await makeM1dProjectHarness(t);
  const { controller, window, browserId, action, savedUrl, transport } = harness;
  const frozen = await controller.prepareReviewedPageRequest(window, {
    message: "Summarize this public page.",
    targetEditionIds: ["edition-1"],
    selectedReferenceIds: ["saved-page"],
    references: [{
      referenceId: "saved-page",
      representation: { type: "url", url: savedUrl }
    }],
    pageReferenceId: "saved-page",
    modelId: "model-without-readiness-metadata"
  });
  const state = await controller.stateV3(window, browserId);
  assert.equal(state.pageMode, "public");
  assert.equal(state.connection, null);
  const evidence = await controller.readPageLocal(window, {
    protocolVersion: 3,
    browserId,
    requestId: frozen.requestId,
    referenceId: action.referenceId,
    expectedOwnerGeneration: state.ownerGeneration,
    expectedNavigationGeneration: state.navigationGeneration,
    expectedPageRevision: state.pageRevision,
    expectedControlEpoch: state.controlEpoch,
    representation: "text-and-viewport"
  });
  const review = await controller.beginPageReview(window, {
    requestId: frozen.requestId,
    evidenceId: evidence.evidenceId,
    expectedEvidenceRevision: evidence.evidenceRevision,
    expectedPayloadSha256: evidence.payloadSha256,
    selection: { text: true, png: true }
  });

  await controller.sendWithReviewedPage(window, {
    requestId: review.requestId,
    reviewId: review.reviewId,
    expectedReviewRevision: review.reviewRevision,
    expectedPayloadSha256: review.payloadSha256
  });

  assert.equal(transport.calls, 1);
});

test("a failed refresh keeps the current page snapshot available for Send", async (t) => {
  const harness = await makeM1dProjectHarness(t);
  const { controller, window, browserId, action, savedUrl, host, transport } = harness;
  const prepare = (message: string) => controller.prepareReviewedPageRequest(window, {
    message,
    targetEditionIds: ["edition-1"],
    selectedReferenceIds: ["saved-page"],
    references: [{
      referenceId: "saved-page",
      representation: { type: "url", url: savedUrl }
    }],
    pageReferenceId: "saved-page",
    modelId: "model-without-readiness-metadata"
  });

  const original = await prepare("Use the existing page snapshot.");
  const state = await controller.stateV3(window, browserId);
  const originalEvidence = await controller.readPageLocal(window, {
    protocolVersion: 3,
    browserId,
    requestId: original.requestId,
    referenceId: action.referenceId,
    expectedOwnerGeneration: state.ownerGeneration,
    expectedNavigationGeneration: state.navigationGeneration,
    expectedPageRevision: state.pageRevision,
    expectedControlEpoch: state.controlEpoch,
    representation: "text"
  });
  const originalReview = await controller.beginPageReview(window, {
    requestId: original.requestId,
    evidenceId: originalEvidence.evidenceId,
    expectedEvidenceRevision: originalEvidence.evidenceRevision,
    expectedPayloadSha256: originalEvidence.payloadSha256,
    selection: { text: true, png: false }
  });

  const replacement = await prepare("Replace the page snapshot.");
  const replacementState = await controller.stateV3(window, browserId);
  host.captureFailure = {
    error: new Error("The local browser capture failed."),
    diagnostic: { phase: "capture", step: "capture-preview", hresult: "0x80004005" }
  };
  await assert.rejects(controller.readPageLocal(window, {
    protocolVersion: 3,
    browserId,
    requestId: replacement.requestId,
    referenceId: action.referenceId,
    expectedOwnerGeneration: replacementState.ownerGeneration,
    expectedNavigationGeneration: replacementState.navigationGeneration,
    expectedPageRevision: replacementState.pageRevision,
    expectedControlEpoch: replacementState.controlEpoch,
    representation: "text"
  }), /local browser capture failed/);

  host.captureFailure = null;
  await controller.sendWithReviewedPage(window, {
    requestId: originalReview.requestId,
    reviewId: originalReview.reviewId,
    expectedReviewRevision: originalReview.reviewRevision,
    expectedPayloadSha256: originalReview.payloadSha256
  });
  assert.equal(transport.calls, 1);
});

test("a successful refresh replaces the previous snapshot before Send", async (t) => {
  const harness = await makeM1dProjectHarness(t);
  const { controller, window, browserId, action, savedUrl, host, transport } = harness;
  const prepare = (message: string) => controller.prepareReviewedPageRequest(window, {
    message,
    targetEditionIds: ["edition-1"],
    selectedReferenceIds: ["saved-page"],
    references: [{
      referenceId: "saved-page",
      representation: { type: "url", url: savedUrl }
    }],
    pageReferenceId: "saved-page",
    modelId: "model-without-readiness-metadata"
  });
  const captureAndReview = async (requestId: string) => {
    const state = await controller.stateV3(window, browserId);
    const evidence = await controller.readPageLocal(window, {
      protocolVersion: 3,
      browserId,
      requestId,
      referenceId: action.referenceId,
      expectedOwnerGeneration: state.ownerGeneration,
      expectedNavigationGeneration: state.navigationGeneration,
      expectedPageRevision: state.pageRevision,
      expectedControlEpoch: state.controlEpoch,
      representation: "text"
    });
    const review = await controller.beginPageReview(window, {
      requestId,
      evidenceId: evidence.evidenceId,
      expectedEvidenceRevision: evidence.evidenceRevision,
      expectedPayloadSha256: evidence.payloadSha256,
      selection: { text: true, png: false }
    });
    return review;
  };

  const original = await prepare("Use the existing page snapshot.");
  const originalReview = await captureAndReview(original.requestId);
  const replacement = await prepare("Use the replacement page snapshot.");
  host.visiblePageText = "Replacement page content";
  const replacementReview = await captureAndReview(replacement.requestId);
  await controller.cancelPageRead(window, original.requestId);
  await assert.rejects(controller.sendWithReviewedPage(window, {
    requestId: originalReview.requestId,
    reviewId: originalReview.reviewId,
    expectedReviewRevision: originalReview.reviewRevision,
    expectedPayloadSha256: originalReview.payloadSha256
  }), /not eligible for Send/);
  await controller.sendWithReviewedPage(window, {
    requestId: replacementReview.requestId,
    reviewId: replacementReview.reviewId,
    expectedReviewRevision: replacementReview.reviewRevision,
    expectedPayloadSha256: replacementReview.payloadSha256
  });
  assert.equal(transport.calls, 1);
  assert.match(transport.prompt ?? "", /Replacement page content/);
});

test("project browser history reports safe address and state", async (t) => {
  const harness = await makeM1dProjectHarness(t);
  const { controller, window, browserId, host } = harness;
  host.canGoBack = true;
  host.uri = "https://author.example.test/current?token=private#section";

  const current = await controller.stateV3(window, browserId);
  assert.equal(current.address, "https://author.example.test/current");
  assert.equal(current.canGoBack, true);

  const previous = await controller.goBack(window, browserId);
  assert.equal(host.nativeCalls.includes("goBack"), true);
  assert.equal(previous.address, "https://author.example.test/previous");
  assert.equal(previous.canGoForward, true);
});

test("project takeover and Return use the owned page without a fixture task", async (t) => {
  const { controller, window, browserId, host, transport } = await makeM1dProjectHarness(t);
  host.captureBytes = makePng(100, 80);
  const manual = await controller.stateV3(window, browserId);
  assert.equal(manual.controlState, "manual");
  assert.equal(host.manualInputEnabled, true);
  host.nativeCalls.length = 0;
  await controller.giveControlBack(window, browserId, manual.controlEpoch);
  const returned = await controller.stateV3(window, browserId);
  assert.equal(returned.controlState, "app");
  assert.equal(host.manualInputEnabled, false);
  assert.ok(host.nativeCalls.indexOf("releaseFocus") < host.nativeCalls.indexOf("setManualInput(false)"));
  assert.ok(host.nativeCalls.indexOf("setManualInput(false)") < host.nativeCalls.indexOf("captureLocal"));
  await controller.takeOver(window, browserId, returned.controlEpoch);
  assert.equal((await controller.stateV3(window, browserId)).controlState, "manual");
  assert.equal(host.manualInputEnabled, true);
  assert.equal(transport.calls, 0);
});

for (const handoff of ["takeover", "return"] as const) {
  test(`project ${handoff} stays open when an overlay supersedes its owner check`, async (t) => {
    let blockOwner = false;
    let signalOwner!: () => void;
    let releaseOwner!: () => void;
    const ownerStarted = new Promise<void>((resolve) => { signalOwner = resolve; });
    const ownerGate = new Promise<void>((resolve) => { releaseOwner = resolve; });
    const harness = await makeM1dProjectHarness(t, {
      beforeOwnerCheck: async () => {
        if (blockOwner) {
          signalOwner();
          await ownerGate;
        }
      }
    });
    const { controller, window, browserId, host } = harness;
    host.captureBytes = makePng(100, 80);
    if (handoff === "takeover") {
      const manual = await controller.stateV3(window, browserId);
      await controller.giveControlBack(window, browserId, manual.controlEpoch);
    }
    const before = await controller.stateV3(window, browserId);
    blockOwner = true;
    const pending = handoff === "takeover"
      ? controller.takeOver(window, browserId, before.controlEpoch)
      : controller.giveControlBack(window, browserId, before.controlEpoch);
    await ownerStarted;
    const hidden = await controller.hideForOverlay(window, browserId, 0);
    releaseOwner();
    const result = await pending;
    assert.equal(hidden.kind, "ready");
    assert.equal(result.kind, "ready");
    if (hidden.kind !== "ready" || result.kind !== "ready") throw new Error("Browser closed.");
    assert.equal(hidden.overlayHidden, true);
    assert.equal(result.overlayHidden, true);
    assert.equal(result.controlState, handoff === "takeover" ? "agent" : "manual");
    assert.equal(host.visible, false);
    assert.equal(host.manualInputEnabled, false);
    assert.equal(host.closed, false);
    assert.equal((await stat(harness.profilePath)).isDirectory(), true);
  });
}

test("project Return keeps the hidden browser when an overlay interrupts viewport capture", async (t) => {
  const harness = await makeM1dProjectHarness(t);
  const { controller, window, browserId, host, transport } = harness;
  const manual = await controller.stateV3(window, browserId);
  const pixels = makePng(100, 80);
  const states: unknown[] = [];
  controller.onStateChanged((_window, state) => states.push(structuredClone(state)));
  controller.onStateChangedV3((_window, state) => states.push(structuredClone(state)));
  let captureStarted!: () => void;
  let resolveCapture!: (bytes: Uint8Array) => void;
  const started = new Promise<void>((resolve) => { captureStarted = resolve; });
  host.captureLocal = () => {
    captureStarted();
    return new Promise<Uint8Array>((resolve) => { resolveCapture = resolve; });
  };
  const returning = controller.giveControlBack(window, browserId, manual.controlEpoch);
  await started;
  const hidden = await controller.hideForOverlay(window, browserId, manual.overlayEpoch);
  assert.equal(hidden.kind, "ready");
  assert.equal(host.visible, false);
  resolveCapture(pixels);
  const result = await returning;
  assert.equal(result.kind, "ready");
  if (result.kind !== "ready") throw new Error("Browser closed.");
  assert.equal(result.overlayHidden, true);
  assert.equal(result.controlState, "manual");
  assert.equal(host.visible, false);
  assert.equal(host.manualInputEnabled, false);
  assert.equal(host.closed, false);
  assert.equal((await stat(harness.profilePath)).isDirectory(), true);
  assert.ok(pixels.every((byte) => byte === 0));
  assert.ok(states.length > 0);
  assert.doesNotMatch(JSON.stringify({ result, states }), /"png"|"captureId"/);
  assert.equal(transport.calls, 0);
});

test("project Return closes on viewport capture failure even when an overlay opens", async (t) => {
  const harness = await makeM1dProjectHarness(t);
  const { controller, window, browserId, host } = harness;
  const manual = await controller.stateV3(window, browserId);
  let captureStarted!: () => void;
  let rejectCapture!: (error: Error) => void;
  const started = new Promise<void>((resolve) => { captureStarted = resolve; });
  host.captureLocal = () => {
    captureStarted();
    return new Promise<Uint8Array>((_resolve, reject) => { rejectCapture = reject; });
  };
  const returning = controller.giveControlBack(window, browserId, manual.controlEpoch);
  await started;
  const hidden = await controller.hideForOverlay(window, browserId, manual.overlayEpoch);
  assert.equal(hidden.kind, "ready");
  rejectCapture(new Error("Capture failed."));
  const result = await returning;
  assert.equal(result.kind, "stopped");
  assert.equal(host.closed, true);
  await assert.rejects(stat(harness.profilePath), { code: "ENOENT" });
});

test("project Return stops on input-gate failure without capturing", async (t) => {
  const { controller, window, browserId, host } = await makeM1dProjectHarness(t);
  const manual = await controller.stateV3(window, browserId);
  host.nativeCalls.length = 0;
  host.setManualInput = () => false;
  const stopped = await controller.giveControlBack(window, browserId, manual.controlEpoch);
  assert.equal(stopped.kind, "stopped");
  assert.equal(host.nativeCalls.includes("captureLocal"), false);
  assert.equal(host.closed, true);
});

test("project Return rejects a different window without changing the owner", async (t) => {
  const { controller, window, browserId, host } = await makeM1dProjectHarness(t);
  const manual = await controller.stateV3(window, browserId);
  host.nativeCalls.length = 0;
  await assert.rejects(controller.giveControlBack(createWindow(999), browserId, manual.controlEpoch));
  assert.equal(host.nativeCalls.includes("setManualInput(false)"), false);
  assert.equal(host.manualInputEnabled, true);
  assert.equal((await controller.stateV3(window, browserId)).controlState, "manual");
});

test("project Return stops if the gate readback remains enabled", async (t) => {
  const { controller, window, browserId, host } = await makeM1dProjectHarness(t);
  const manual = await controller.stateV3(window, browserId);
  host.setManualInput = () => true;
  host.nativeCalls.length = 0;
  const result = await controller.giveControlBack(window, browserId, manual.controlEpoch);
  assert.equal(result.kind, "stopped");
  assert.equal(host.nativeCalls.includes("captureLocal"), false);
  assert.equal(host.closed, true);
});

test("project Return uses one deadline through its owner and viewport checks", async (t) => {
  let time = 0;
  let advance = false;
  const { controller, window, browserId, host } = await makeM1dProjectHarness(t, {
    beforeOwnerCheck: async () => { if (advance) time += 6_000; }
  });
  const manual = await controller.stateV3(window, browserId);
  host.captureBytes = makePng(100, 80);
  t.mock.method(performance, "now", () => time);
  advance = true;
  const result = await controller.giveControlBack(window, browserId, manual.controlEpoch);
  assert.equal(result.kind, "stopped");
  assert.equal(host.closed, true);
});

test("project Return clears its fresh local viewport and rejects a navigation race", async (t) => {
  const { controller, window, browserId, host } = await makeM1dProjectHarness(t);
  const manual = await controller.stateV3(window, browserId);
  const pixels = makePng(100, 80);
  host.captureLocal = async () => {
    host.navigationGeneration++;
    return pixels;
  };
  const stopped = await controller.giveControlBack(window, browserId, manual.controlEpoch);
  assert.equal(stopped.kind, "stopped");
  assert.ok(pixels.every((byte) => byte === 0));
  assert.equal(host.closed, true);
});

test("project Return normalizes the observed one-axis 150 percent viewport excess", async (t) => {
  let cropCalled = false;
  const normalized = makePng(200, 120);
  const { controller, window, browserId, host } = await makeM1dProjectHarness(t, {
    scaleFactor: 1.5,
    createCaptureImage: () => makeCaptureImage({
      sourceSize: { width: 201, height: 120 },
      croppedSize: { width: 200, height: 120 },
      output: normalized,
      onCrop: () => { cropCalled = true; }
    })
  });
  window.getContentSize = () => [200, 80];
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 200 / 1.5, height: 80, sequence: 2, overlayEpoch: 0
  });
  const manual = await controller.stateV3(window, browserId);
  host.captureBytes = makePng(201, 120);
  const result = await controller.giveControlBack(window, browserId, manual.controlEpoch);
  assert.equal(result.kind, "ready");
  assert.equal(cropCalled, true);
  assert.ok(normalized.every((byte) => byte === 0));
  assert.equal((await controller.stateV3(window, browserId)).controlState, "app");
});

test("project Return normalizes the native 225 percent viewport dimensions", async (t) => {
  const normalized = makePng(200, 120);
  const { controller, window, browserId, host } = await makeM1dProjectHarness(t, {
    scaleFactor: 2.25,
    createCaptureImage: () => makeCaptureImage({
      sourceSize: { width: 201, height: 122 },
      croppedSize: { width: 200, height: 120 },
      output: normalized
    })
  });
  window.getContentSize = () => [200, 80];
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 200 / 2.25, height: 120 / 2.25, sequence: 2, overlayEpoch: 0
  });
  const manual = await controller.stateV3(window, browserId);
  host.captureBytes = makePng(201, 122);
  const result = await controller.giveControlBack(window, browserId, manual.controlEpoch);
  assert.equal(result.kind, "ready");
  assert.ok(normalized.every((byte) => byte === 0));
});

test("popup creation waits for a current project version", async (t) => {
  let blocked = false;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const harness = await makeM1dProjectHarness(t, {
    beforeOwnerCheck: async () => { if (blocked) await gate; }
  });
  blocked = true;
  assert.equal(harness.host.startPopup(), true);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(harness.host.popupApprovals, []);
  harness.context.version = "b".repeat(64);
  release();
  await new Promise<void>((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(harness.host.popupApprovals, []);
  assert.equal(harness.host.closed, true);
});

test("popup attachment checks the project version again", async (t) => {
  let blocked = false;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const harness = await makeM1dProjectHarness(t, {
    beforeOwnerCheck: async () => { if (blocked) await gate; }
  });
  assert.equal(harness.host.startPopup(), true);
  for (let attempt = 0; attempt < 50 && !harness.host.popupApprovals.length; attempt++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
  }
  assert.deepEqual(harness.host.popupApprovals, ["authorize"]);
  blocked = true;
  harness.host.popupPhase = "attach";
  harness.host.popupChanged?.();
  await new Promise<void>((resolve) => setImmediate(resolve));
  harness.context.version = "b".repeat(64);
  release();
  await new Promise<void>((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(harness.host.popupApprovals, ["authorize"]);
  assert.equal(harness.host.closed, true);
});

test("popup admission keeps a sealed snapshot and rejects stale close selectors", async (t) => {
  const harness = await makeM1dProjectHarness(t);
  const { controller, window, browserId, host, transport } = harness;
  const { frozen, evidence } = await prepareConnectedPage(harness);
  assert.equal(host.startPopup(), true);
  assert.equal(host.finishPopup(), true);
  const reviewed = await controller.beginPageReview(window, {
    requestId: frozen.requestId,
    evidenceId: evidence.evidenceId,
    expectedEvidenceRevision: evidence.evidenceRevision,
    expectedPayloadSha256: evidence.payloadSha256,
    selection: { text: true, png: true }
  });
  await controller.sendWithReviewedPage(window, {
    requestId: frozen.requestId,
    reviewId: reviewed.reviewId,
    expectedReviewRevision: reviewed.reviewRevision,
    expectedPayloadSha256: reviewed.payloadSha256
  });
  assert.equal(transport.calls, 1);
  await assert.rejects(controller.navigateReference(window, browserId, "https://example.test/"),
    /Close the sign-in window/);
  await assert.rejects(controller.closePopup(window, browserId, "999"),
    /no longer available/);
  assert.equal(host.popupStatus, "open");
  await controller.closePopup(window, browserId, host.popupGeneration);
  assert.equal(host.popupStatus, "none");
});

test("overlay waits for popup creation to drain before acknowledgement", async (t) => {
  const { controller, window, browserId, host } = await makeM1dProjectHarness(t);
  let release!: () => void;
  host.popupDrain = new Promise<void>((resolve) => { release = resolve; });
  assert.equal(host.startPopup(), true);
  let acknowledged = false;
  const hiding = controller.hideForOverlay(window, browserId, 0).then((value) => {
    acknowledged = true;
    return value;
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(acknowledged, false);
  assert.equal(host.popupAdmission?.("ready"), false);
  release();
  const hidden = await hiding;
  assert.equal(hidden.kind, "ready");
  assert.equal(hidden.overlayHidden, true);
  assert.equal(host.startPopup(), false);
});

test("browser close waits for pending popup creation before closing its host", async (t) => {
  const { controller, window, browserId, host } = await makeM1dProjectHarness(t);
  let release!: () => void;
  host.popupDrain = new Promise<void>((resolve) => { release = resolve; });
  assert.equal(host.startPopup(), true);
  const closing = controller.close(window, browserId);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(host.closed, false);
  assert.equal(host.popupAdmission?.("ready"), false);
  release();
  assert.deepEqual(await closing, { kind: "closed" });
  assert.equal(host.closed, true);
});

test("project browser capture uses pixels without collecting page text or sending", async (t) => {
  for (const collectorSupported of [false, true]) {
    const { controller, window, browserId, host, transport } = await makeM1dProjectHarness(t, {
      collectorSupported
    });
    host.captureBytes = makePng(100, 80);
    host.nativeCalls.length = 0;
    const capture = await controller.captureLocal(window, browserId);
    assert.deepEqual(capture.png, host.captureBytes);
    assert.equal(host.nativeCalls.includes("captureLocal"), true);
    assert.equal(host.nativeCalls.includes("readVisiblePage"), false);
    assert.equal(transport.calls, 0);
    const state = await controller.stateV3(window, browserId);
    host.captureBytes = makePng(100, 80);
    const app = await controller.giveControlBack(window, browserId, state.controlEpoch);
    host.captureBytes = makePng(100, 80);
    const appCapture = await controller.captureLocal(window, browserId);
    assert.deepEqual(appCapture.png, makePng(100, 80));
    await controller.takeOver(window, browserId, app.controlEpoch);
    await controller.navigateReference(window, browserId, "https://example.test/next");
    assert.deepEqual(capture.png, makePng(100, 80));
  }
});

test("project screenshot normalizes a one-pixel display-scale excess", async (t) => {
  const normalized = makePng(200, 120);
  const { controller, window, browserId, host } = await makeM1dProjectHarness(t, {
    scaleFactor: 1.5,
    createCaptureImage: () => makeCaptureImage({
      sourceSize: { width: 201, height: 120 },
      croppedSize: { width: 200, height: 120 },
      output: normalized
    })
  });
  window.getContentSize = () => [200, 80];
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 200 / 1.5, height: 80, sequence: 2, overlayEpoch: 0
  });
  host.captureBytes = makePng(201, 120);
  const capture = await controller.captureLocal(window, browserId);
  assert.deepEqual(capture.png, makePng(200, 120));
});

test("project navigation completion reports failures and allows recovery", async (t) => {
  const { controller, window, browserId, host } = await makeM1dProjectHarness(t, {
    collectorSupported: false
  });
  const events: Array<{ navigationStatus?: string; navigationError?: number; navigationGeneration: number }> = [];
  controller.onStateChangedV3((_window, state) => events.push(state));
  host.navigationGeneration++;
  host.loaded = false;
  host.navigationError = 13;
  host.navigationCompleted?.();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(events.at(-1)?.navigationStatus, "failed");
  assert.equal(events.at(-1)?.navigationError, 13);
  assert.equal(events.at(-1)?.navigationGeneration, host.navigationGeneration);
  await controller.navigateReference(window, browserId, "https://recover.example.test/");
  host.loaded = true;
  host.navigationError = -1;
  host.navigationCompleted?.();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(events.at(-1)?.navigationStatus, "loaded");
  assert.equal(events.at(-1)?.navigationError, undefined);
});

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

test("unsupported native collector denies page reads before capture or text access", async (t) => {
  const harness = await makeM1dProjectHarness(t, { collectorSupported: false });
  const { controller, window, browserId, action, host, transport } = harness;
  const connecting = await controller.connectSite(window, action);
  const connected = await controller.completeSiteConnect(window, {
    protocolVersion: 3,
    connectionId: connecting.connectionId,
    expectedConnectionRevision: connecting.connectionRevision
  });
  assert.equal(connected.state, "connected");
  const frozen = await controller.prepareReviewedPageRequest(window, {
    message: "Summarize the visible account page.",
    targetEditionIds: ["edition-1"],
    selectedReferenceIds: ["saved-page"],
    references: [{
      referenceId: "saved-page",
      representation: { type: "url", url: harness.savedUrl }
    }],
    pageReferenceId: "saved-page",
    modelId: "model-without-readiness-metadata"
  });
  const state = await controller.stateV3(window, browserId);
  assert.equal(state.collectorCapabilities.viewportRevision, "unsupported");
  const callsBeforeRead = [...host.nativeCalls];

  await assert.rejects(controller.readPageLocal(window, {
    protocolVersion: 3,
    browserId,
    requestId: frozen.requestId,
    referenceId: "saved-page",
    expectedOwnerGeneration: state.ownerGeneration,
    expectedNavigationGeneration: state.navigationGeneration,
    expectedPageRevision: state.pageRevision,
    expectedControlEpoch: state.controlEpoch,
    representation: "text-and-viewport"
  }), /does not provide the fixed page collector/);
  assert.equal(host.nativeCalls.slice(callsBeforeRead.length).some((call) =>
    ["readVisiblePage", "readPageInfo", "captureLocal"].includes(call)), false);
  assert.equal(transport.calls, 0);
  await controller.close(window, browserId);
});

test("viewport-only page reads do not inherit the text frame-count limit", async (t) => {
  const harness = await makeM1dProjectHarness(t);
  harness.host.pageDocumentsEncountered = 17;

  const { evidence } = await prepareConnectedPage(harness, "viewport");

  assert.equal(evidence.representations.text, undefined);
  assert.ok(evidence.representations.png);
  assert.equal(harness.host.nativeCalls.includes("readPageInfo"), true);
  assert.equal(harness.host.nativeCalls.includes("readVisiblePage"), false);
});

test("text page reads reject a frame tree over the collector limit", async (t) => {
  const harness = await makeM1dProjectHarness(t);
  harness.host.pageDocumentsEncountered = 17;

  await assert.rejects(
    prepareConnectedPage(harness, "text"),
    /exceeded the local read limits/
  );
  assert.equal(harness.host.nativeCalls.includes("captureLocal"), false);
});

test("authenticated page read, exact review, and reviewed Send use the project batch transport", async (t) => {
  const harness = await makeM1dProjectHarness(t);
  const { controller, window, browserId, transport } = harness;
  const expectedPng = Uint8Array.from(harness.host.captureBytes!);
  const { frozen, evidence } = await prepareConnectedPage(harness);
  assert.equal(evidence.supplyState, "unreviewed");
  assert.equal(evidence.maySend, false);
  assert.equal(evidence.representations.text, "Owner: [REDACTED]; access_token=[REDACTED]");
  assert.deepEqual(evidence.provenance.source, {
    origin: "https://login.other-company.example",
    path: "/sign-in"
  });
  assert.ok(evidence.representations.png);

  const reviewed = await controller.beginPageReview(window, {
    requestId: frozen.requestId,
    evidenceId: evidence.evidenceId,
    expectedEvidenceRevision: evidence.evidenceRevision,
    expectedPayloadSha256: evidence.payloadSha256,
    selection: { text: true, png: true }
  });
  assert.equal(reviewed.supplyState, "reviewed");
  assert.equal(reviewed.maySend, true);
  assert.equal(reviewed.payload.representations.text, evidence.representations.text);
  assert.deepEqual(reviewed.payload.representations.png!.data, expectedPng);

  const sent = await controller.sendWithReviewedPage(window, {
    requestId: frozen.requestId,
    reviewId: reviewed.reviewId,
    expectedReviewRevision: reviewed.reviewRevision,
    expectedPayloadSha256: reviewed.payloadSha256
  });
  assert.equal(sent.candidate.message, "Draft ready");
  assert.equal(transport.calls, 1);
  assert.equal(transport.modelId, "model-without-readiness-metadata");
  const prompt = JSON.parse(transport.prompt!) as {
    reviewedPage: {
      payloadSha256: string;
      text: string;
      png: { attachmentIndex: number; sha256: string; byteLength: number };
      provenance: ReviewedPagePayloadV3["provenance"];
    };
    references?: unknown[];
  };
  assert.equal(prompt.reviewedPage.payloadSha256, reviewed.payloadSha256);
  assert.equal(prompt.reviewedPage.text, evidence.representations.text);
  assert.equal(prompt.reviewedPage.png.attachmentIndex, 0);
  assert.equal(prompt.reviewedPage.png.byteLength, transport.attachments[0]!.data.length * 3 / 4 -
    (transport.attachments[0]!.data.endsWith("==") ? 2 :
      transport.attachments[0]!.data.endsWith("=") ? 1 : 0));
  assert.equal(sha256(Buffer.from(transport.attachments[0]!.data, "base64")),
    prompt.reviewedPage.png.sha256);
  assert.deepEqual(Uint8Array.from(Buffer.from(transport.attachments[0]!.data, "base64")), expectedPng);
  assert.deepEqual(prompt.references, []);
  assert.deepEqual(prompt.reviewedPage.provenance.source, {
    origin: "https://login.other-company.example",
    path: "/sign-in"
  });
  assert.doesNotMatch(transport.prompt!, /access_token=abc123|private/);
  await assert.rejects(
    controller.sendWithReviewedPage(window, {
      requestId: frozen.requestId,
      reviewId: reviewed.reviewId,
      expectedReviewRevision: reviewed.reviewRevision,
      expectedPayloadSha256: reviewed.payloadSha256
    }),
    /not eligible for Send/
  );
  assert.equal(transport.calls, 1);
  await controller.close(window, browserId);
});

test("page acquisition retries a mismatched sample pair and seals the second matched sample", async (t) => {
  const harness = await makeM1dProjectHarness(t);
  const firstMatchedImage = makeValidPng(20);
  const mismatchedImage = makeValidPng(21);
  const finalImage = makeValidPng(22);
  harness.host.visiblePageSamples = [
    "discarded sample",
    "discarded sample",
    "accepted sample",
    "accepted sample"
  ];
  harness.host.captureSamples = [
    firstMatchedImage,
    mismatchedImage,
    finalImage,
    finalImage
  ];

  const { evidence } = await prepareConnectedPage(harness);

  assert.equal(evidence.representations.text, "accepted sample");
  assert.deepEqual(evidence.representations.png?.data, finalImage);
  assert.equal(harness.host.nativeCalls.filter((call) => call === "captureLocal").length, 4);
  assert.ok(evidence.provenance.captureStartedAt.endsWith("Z"));
  assert.ok(evidence.provenance.capturedAt.endsWith("Z"));
});

test("manual image marks change the preview and the bytes sent", async (t) => {
  const harness = await makeM1dProjectHarness(t);
  const { controller, window, browserId, transport } = harness;
  const original = Uint8Array.from(harness.host.captureBytes!);
  const { frozen, evidence } = await prepareConnectedPage(harness, "viewport");
  const preview = await controller.beginPageReview(window, {
    requestId: frozen.requestId,
    evidenceId: evidence.evidenceId,
    expectedEvidenceRevision: evidence.evidenceRevision,
    expectedPayloadSha256: evidence.payloadSha256,
    selection: { text: false, png: true }
  });
  assert.deepEqual(preview.payload.representations.png!.data, original);
  const marked = await controller.updatePageReview(window, {
    reviewId: preview.reviewId,
    expectedReviewRevision: preview.reviewRevision,
    imageRedactions: [{ x: 0, y: 0, width: 1, height: 1 }]
  });
  assert.notDeepEqual(marked.payload.representations.png!.data, original);
  await controller.sendWithReviewedPage(window, {
    requestId: frozen.requestId,
    reviewId: marked.reviewId,
    expectedReviewRevision: marked.reviewRevision,
    expectedPayloadSha256: marked.payloadSha256
  });
  assert.deepEqual(Uint8Array.from(Buffer.from(transport.attachments[0]!.data, "base64")),
    marked.payload.representations.png!.data);
  await controller.close(window, browserId);
});

test("viewport-only reads do not call the text collector or require frame counts", async (t) => {
  const harness = await makeM1dProjectHarness(t);
  harness.host.viewportOnlyMetadata = true;
  const { controller, window, browserId } = harness;
  const expectedPng = Uint8Array.from(harness.host.captureBytes!);
  const { evidence } = await prepareConnectedPage(harness, "viewport");

  assert.equal(evidence.representations.text, undefined);
  assert.ok(evidence.representations.png);
  assert.deepEqual(evidence.representations.png.data, expectedPng);
  assert.equal(harness.host.nativeCalls.includes("readVisiblePage"), false);
  assert.equal(harness.host.nativeCalls.includes("readPageInfo"), true);
  await controller.close(window, browserId);
});

test("the final reviewed-page fence denies dispatch after a native process failure", async (t) => {
  let host: FakeHost | undefined;
  const harness = await makeM1dProjectHarness(t, {
    beforeDispatch: () => { if (host) host.processFailed = true; }
  });
  host = harness.host;
  const { controller, window, browserId, transport } = harness;
  const { frozen, evidence } = await prepareConnectedPage(harness);
  const reviewed = await controller.beginPageReview(window, {
    requestId: frozen.requestId,
    evidenceId: evidence.evidenceId,
    expectedEvidenceRevision: evidence.evidenceRevision,
    expectedPayloadSha256: evidence.payloadSha256,
    selection: { text: true, png: true }
  });
  await assert.rejects(
    controller.sendWithReviewedPage(window, {
      requestId: frozen.requestId,
      reviewId: reviewed.reviewId,
      expectedReviewRevision: reviewed.reviewRevision,
      expectedPayloadSha256: reviewed.payloadSha256
    }),
    /changed before Send/
  );
  assert.equal(transport.calls, 0);
  await controller.close(window, browserId);
});

test("owner invalidation closes reviewed-page admission before Send", async (t) => {
  const harness = await makeM1dProjectHarness(t);
  const { controller, ownerResolver, window, browserId, transport } = harness;
  const { frozen, evidence } = await prepareConnectedPage(harness);
  const reviewed = await controller.beginPageReview(window, {
    requestId: frozen.requestId,
    evidenceId: evidence.evidenceId,
    expectedEvidenceRevision: evidence.evidenceRevision,
    expectedPayloadSha256: evidence.payloadSha256,
    selection: { text: true, png: true }
  });
  ownerResolver.invalidate(window);

  await assert.rejects(
    controller.sendWithReviewedPage(window, {
      requestId: frozen.requestId,
      reviewId: reviewed.reviewId,
      expectedReviewRevision: reviewed.reviewRevision,
      expectedPayloadSha256: reviewed.payloadSha256
    })
  );
  assert.equal(transport.calls, 0);
  await controller.close(window, browserId);
});

test("actual reviewed-page transport errors reach the caller without an automatic retry", async (t) => {
  const failure = new Error("The model rejected the reviewed request.");
  const harness = await makeM1dProjectHarness(t, { failTransport: failure });
  const { controller, window, browserId, transport } = harness;
  const { frozen, evidence } = await prepareConnectedPage(harness);
  const reviewed = await controller.beginPageReview(window, {
    requestId: frozen.requestId,
    evidenceId: evidence.evidenceId,
    expectedEvidenceRevision: evidence.evidenceRevision,
    expectedPayloadSha256: evidence.payloadSha256,
    selection: { text: true, png: true }
  });
  const send = {
    requestId: frozen.requestId,
    reviewId: reviewed.reviewId,
    expectedReviewRevision: reviewed.reviewRevision,
    expectedPayloadSha256: reviewed.payloadSha256
  };

  await assert.rejects(controller.sendWithReviewedPage(window, send), (error) => error === failure);
  assert.equal(transport.calls, 1);
  await assert.rejects(controller.sendWithReviewedPage(window, send), /not eligible for Send/);
  assert.equal(transport.calls, 1);
  await controller.close(window, browserId);
});

async function reviewConnectedPage(harness: Awaited<ReturnType<typeof makeM1dProjectHarness>>) {
  const { frozen, evidence } = await prepareConnectedPage(harness);
  const reviewed = await harness.controller.beginPageReview(harness.window, {
    requestId: frozen.requestId,
    evidenceId: evidence.evidenceId,
    expectedEvidenceRevision: evidence.evidenceRevision,
    expectedPayloadSha256: evidence.payloadSha256,
    selection: { text: true, png: true }
  });
  return {
    reviewed,
    send: {
      requestId: frozen.requestId,
      reviewId: reviewed.reviewId,
      expectedReviewRevision: reviewed.reviewRevision,
      expectedPayloadSha256: reviewed.payloadSha256
    }
  };
}

test("cancelling the page request during Send denies dispatch", async (t) => {
  let cancel: (() => Promise<void>) | undefined;
  const harness = await makeM1dProjectHarness(t, { beforeDispatch: () => { void cancel?.(); } });
  const { controller, window, browserId, transport } = harness;
  const { send } = await reviewConnectedPage(harness);
  cancel = () => controller.cancelPageRead(window, send.requestId);

  await assert.rejects(controller.sendWithReviewedPage(window, send), /(stopped|changed) before Send/);
  assert.equal(transport.calls, 0);
  assert.equal(transport.aborts, 1);
  await assert.rejects(controller.sendWithReviewedPage(window, send), /not eligible for Send/);
  assert.equal(transport.calls, 0);
  await controller.close(window, browserId);
});

test("cancelling after dispatch stops the transport and discards the late result", async (t) => {
  let cancel: (() => Promise<void>) | undefined;
  const harness = await makeM1dProjectHarness(t, { afterDispatch: async () => { await cancel?.(); } });
  const { controller, window, browserId, transport } = harness;
  const { send } = await reviewConnectedPage(harness);
  cancel = () => controller.cancelPageRead(window, send.requestId);

  await assert.rejects(controller.sendWithReviewedPage(window, send), /cannot be recalled/);
  assert.equal(transport.calls, 1);
  assert.equal(transport.aborts, 1);
  await assert.rejects(controller.sendWithReviewedPage(window, send), /not eligible for Send/);
  assert.equal(transport.calls, 1);
  await controller.close(window, browserId);
});

test("a project version change at the final fence denies dispatch", async (t) => {
  let changeVersion: (() => void) | undefined;
  const harness = await makeM1dProjectHarness(t, { beforeDispatch: () => changeVersion?.() });
  const { controller, window, browserId, transport, context } = harness;
  const { send } = await reviewConnectedPage(harness);
  changeVersion = () => { context.version = "b".repeat(64); };

  await assert.rejects(controller.sendWithReviewedPage(window, send), /saved version changed/);
  assert.equal(transport.calls, 0);
  await assert.rejects(controller.sendWithReviewedPage(window, send), /not eligible for Send/);
  assert.equal(transport.calls, 0);
  await controller.close(window, browserId);
});

test("text-redaction failure publishes no preview and permits no Send", async (t) => {
  const harness = await makeM1dProjectHarness(t);
  const { controller, window, browserId, host, transport } = harness;
  const events: Array<{ state: string; evidenceId?: string }> = [];
  controller.onPageEvidenceStateChanged((_window, event) => { events.push(event); });
  // Each address grows from 7 to 11 bytes when redacted, so the redacted text exceeds the limit.
  host.visiblePageText = "a@b.cc ".repeat(9_000);

  await assert.rejects(prepareConnectedPage(harness), /65,536-byte limit/);
  assert.equal(events.some((event) => event.evidenceId !== undefined), false);
  assert.equal(events.at(-1)?.state, "failed");
  assert.equal(transport.calls, 0);
  await controller.close(window, browserId);
});

test("concurrent duplicate Send dispatches the selected snapshot once", async (t) => {
  const harness = await makeM1dProjectHarness(t);
  const { controller, window, browserId, transport } = harness;
  const { send } = await reviewConnectedPage(harness);

  const results = await Promise.allSettled([
    controller.sendWithReviewedPage(window, send),
    controller.sendWithReviewedPage(window, send)
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  const rejected = results.find((result) => result.status === "rejected") as PromiseRejectedResult;
  assert.match(String(rejected.reason), /not eligible for Send/);
  assert.equal(transport.calls, 1);
  await controller.close(window, browserId);
});

// CAP-23: page changes after source sealing must not invalidate the snapshot.
test("Send after manual takeover sends the sealed snapshot", async (t) => {
  const harness = await makeM1dProjectHarness(t);
  const { controller, window, browserId, transport } = harness;
  const expectedPng = Uint8Array.from(harness.host.captureBytes!);
  const { send } = await reviewConnectedPage(harness);
  const state = await controller.stateV3(window, browserId);
  assert.equal(state.controlState, "manual");
  harness.host.captureBytes = makePng(100, 80);
  const app = await controller.giveControlBack(window, browserId, state.controlEpoch);
  await controller.takeOver(window, browserId, app.controlEpoch);
  assert.equal((await controller.stateV3(window, browserId)).controlState, "manual");

  await controller.sendWithReviewedPage(window, send);
  assert.equal(transport.calls, 1);
  assert.deepEqual(Uint8Array.from(Buffer.from(transport.attachments[0]!.data, "base64")), expectedPng);
  await controller.close(window, browserId);
});

test("Send after navigation sends the sealed snapshot with its original source", async (t) => {
  const harness = await makeM1dProjectHarness(t);
  const { controller, window, browserId, transport } = harness;
  const expectedPng = Uint8Array.from(harness.host.captureBytes!);
  const { send } = await reviewConnectedPage(harness);
  await controller.navigateReference(window, browserId, "https://login.other-company.example/next");

  await controller.sendWithReviewedPage(window, send);
  assert.equal(transport.calls, 1);
  assert.deepEqual(Uint8Array.from(Buffer.from(transport.attachments[0]!.data, "base64")), expectedPng);
  const prompt = JSON.parse(transport.prompt!) as { reviewedPage: ReviewedPagePayloadV3 };
  assert.deepEqual(prompt.reviewedPage.provenance.source, {
    origin: "https://login.other-company.example",
    path: "/sign-in"
  });
  await controller.close(window, browserId);
});

test("Send after an in-page change sends the sealed snapshot", async (t) => {
  let host: FakeHost | undefined;
  const harness = await makeM1dProjectHarness(t, {
    beforeDispatch: () => { if (host) host.pageStampCurrent = false; }
  });
  host = harness.host;
  const { controller, window, browserId, transport } = harness;
  const { send } = await reviewConnectedPage(harness);

  await controller.sendWithReviewedPage(window, send);
  assert.equal(transport.calls, 1);
  await controller.close(window, browserId);
});

test("Connect allows author-selected cross-origin navigation and Disconnect closes its profile", async (t) => {
  const harness = await makeM1dProjectHarness(t);
  const { controller, host, window, browserId, action } = harness;
  const connecting = await controller.connectSite(window, action);
  assert.equal(connecting.state, "connecting");
  const connected = await controller.completeSiteConnect(window, {
    protocolVersion: 3,
    connectionId: connecting.connectionId,
    expectedConnectionRevision: connecting.connectionRevision
  });
  await controller.navigateReference(
    window,
    browserId,
    "https://new-site.example/auth/continue?tenant=private"
  );
  assert.equal(host.currentUri(), "https://new-site.example/auth/continue?tenant=private");

  assert.deepEqual(await controller.disconnectSite(window, {
    protocolVersion: 3,
    connectionId: connected.connectionId,
    expectedConnectionRevision: connected.connectionRevision
  }), { kind: "closed" });
  assert.equal(host.closed, true);
});

test("Public Return rejects a stale request without changing native input", async (t) => {
  const harness = await makeM1dProjectHarness(t);
  const { controller, host, window, browserId } = harness;
  const state = await controller.stateV3(window, browserId);
  const callsBefore = host.nativeCalls.length;

  await assert.rejects(
    controller.giveControlBack(window, browserId, state.controlEpoch + 1),
    /handoff request is stale or unavailable/
  );
  assert.deepEqual(host.nativeCalls.slice(callsBefore).filter((call) => call !== "state"), []);
  await controller.close(window, browserId);
});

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

test("fixture driver crops fractional-scale single-axis excess on return and capture", async () => {
  const host = new FakeHost();
  const driver = new FakeFixtureDriver();
  const fixtureTask = makeFixtureTask();
  const inputPng = makePng(1236, 480);
  driver.currentViewport = inputPng;
  const cropRects: Array<{ x: number; y: number; width: number; height: number }> = [];
  const { controller } = makeController({
    ...fixtureDriverOptions(host, driver, fixtureTask.task),
    getScaleFactor: () => 1.5,
    createCaptureImage: () => makeCaptureImage({
      sourceSize: { width: 1236, height: 480 },
      croppedSize: { width: 1235, height: 480 },
      output: makePng(1235, 480),
      onCrop: (rect) => { cropRects.push(rect); }
    })
  });
  const window = createWindow(702);
  window.getContentSize = () => [900, 400];
  const { browserId } = await openBrowser(controller, window);
  const initial = await controller.state(window, browserId);
  assert.equal(initial.kind, "ready");
  if (initial.kind !== "ready") throw new Error("The fixture driver did not open.");
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 1235 / 1.5, height: 320, sequence: 1, overlayEpoch: 0
  });
  const manual = await controller.takeOver(window, browserId, initial.controlEpoch);
  assert.equal(manual.kind, "ready");
  if (manual.kind !== "ready") throw new Error("Manual takeover did not complete.");

  const returned = await controller.giveControlBack(window, browserId, manual.controlEpoch);
  assert.equal(returned.kind, "ready");
  if (returned.kind === "ready") assert.equal(returned.controlState, "agent");
  assert.deepEqual(cropRects, [{ x: 0, y: 0, width: 1235, height: 480 }]);
  assert.deepEqual(fixtureTask.reevaluated, [makePng(1235, 480)]);
  assert.equal(inputPng[0], 0);

  driver.currentViewport = makePng(1236, 480);
  const capture = await controller.captureLocal(window, browserId);
  assert.equal(capture.pixelWidth, 1235);
  assert.equal(capture.pixelHeight, 480);
  assert.equal(cropRects.length, 2);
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

  const opened = await result.controller.open(createWindow(8), "synthetic-reference");
  assert.equal(opened.kind, "unavailable");
  if (opened.kind !== "unavailable") throw new Error("The fixture unexpectedly opened.");
  assert.equal(opened.reason, "initialization-failed");
  assert.match(opened.cleanupBrowserId ?? "", /^[0-9a-f-]{36}$/u);
  assert.deepEqual(result.removedProfiles, []);
  assert.equal(result.cleanupPendingCount, 1);
  assert.deepEqual(closeResults, [{ kind: "cleanup-pending" }]);
});

test("unresolved allocated project profile is not reported as cleaned or deleted", async (t) => {
  await mkdir(tempRoot, { recursive: true });
  const root = await mkdtemp(path.join(tempRoot, "unresolved-profile-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const window = createWindow(803);
  const projectFilePath = path.join(tempRoot, "project", "demo.yaml");
  const context = {
    filePath: projectFilePath, version: "a".repeat(64), project: { id: "project" }
  } as OpenProjectContext;
  const resolver = new ProjectReferenceOwnerResolverV3({
    getOpenProjectContext: () => context, assertCurrentVersion: async () => {}
  }, async () => ({
    projectFilePath, projectDirectory: path.dirname(projectFilePath),
    device: 1, inode: 2, directoryDevice: 1, directoryInode: 3
  }));
  resolver.associate(window, context);
  let removals = 0;
  const controller = new ReferenceBrowserController({
    tempDirectory: root, fixtures: new Map(), getContext: () => null,
    projectOwnerResolver: resolver, openProjectReference: async () => "https://example.test/",
    getScaleFactor: () => 1,
    createProfile: async (directory, prefix) => {
      const allocated = await mkdtemp(path.join(directory, prefix));
      return path.join(allocated, "unresolved");
    },
    removeProfile: async () => { removals++; },
    loadNativeAddon: () => ({
      runtimeVersion: () => "fixture",
      WebView2Host: class extends FakeHost {
        constructor(_handle: Buffer, _profile: string, options?: unknown) {
          super();
          assert.deepEqual(options, { authorReference: true });
        }
      }
    })
  });
  const owner = await controller.projectOwner(window);
  const result = await controller.openProjectReference(window, {
    protocolVersion: 3, referenceId: "saved",
    expectedOwnerVersion: owner.projectVersion, expectedOwnerGeneration: owner.ownerGeneration
  });
  assert.equal(result.kind, "cleanup-pending");
  assert.deepEqual(Object.keys(result).sort(), ["browserId", "kind"]);
  assert.deepEqual(await controller.retryCleanup(window, result.browserId), { kind: "cleanup-pending" });
  assert.equal(removals, 0);
  await controller.dispose();
});

test("reference-free project browser opens when the project path has capital letters", {
  skip: process.platform !== "win32"
}, async (t) => {
  await mkdir(tempRoot, { recursive: true });
  const root = await mkdtemp(path.join(tempRoot, "owned-project-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const window = createWindow(804);
  const projectFilePath = path.join(root, "My Project", "demo.yaml");
  const context = {
    filePath: projectFilePath, version: "b".repeat(64), project: { id: "project" }
  } as OpenProjectContext;
  const resolver = new ProjectReferenceOwnerResolverV3({
    getOpenProjectContext: () => context, assertCurrentVersion: async () => {}
  }, async () => ({
    projectFilePath, projectDirectory: path.dirname(projectFilePath),
    device: 1, inode: 2, directoryDevice: 1, directoryInode: 3
  }));
  resolver.associate(window, context);
  const controller = new ReferenceBrowserController({
    tempDirectory: root, fixtures: new Map(), getContext: () => null,
    projectOwnerResolver: resolver, getScaleFactor: () => 1,
    createProfile: async (directory, prefix) => mkdtemp(path.join(directory, prefix)),
    removeProfile: async (profile) => rm(profile, { recursive: true, force: true }),
    loadNativeAddon: () => ({
      runtimeVersion: () => "fixture",
      WebView2Host: class extends FakeHost {}
    })
  });
  t.after(() => controller.dispose());
  const owner = await controller.projectOwner(window);
  const opened = await controller.openOwned(window, {
    kind: "project",
    expectedOwnerVersion: owner.projectVersion,
    expectedOwnerGeneration: owner.ownerGeneration
  });
  assert.equal(opened.kind, "ready");
  if (opened.kind !== "ready") throw new Error("The project browser did not open.");
  assert.equal(opened.pageMode, "unreferenced");
  assert.equal(opened.controlState, "manual");
  await controller.layout(window, opened.browserId, {
    x: 0, y: 0, width: 40, height: 40, sequence: 1, overlayEpoch: 0
  });
  await controller.returnControlForAgent(window, opened.browserId);
  assert.equal((await controller.state(window, opened.browserId)).controlState, "agent");
  assert.deepEqual(await controller.close(window, opened.browserId), { kind: "closed" });
});

test("failed profile removal can be retried after confirmed exit", async () => {
  let attempts = 0;
  const result = makeController({
    removeProfile: async () => { if (++attempts === 1) throw new Error("locked"); }
  });

  const { browserId, window } = await openBrowser(result.controller);
  assert.equal(result.controller.canShowOverlay(window, null), false);
  assert.equal(result.controller.canShowOverlay(window, browserId), true);
  assert.deepEqual(await result.controller.close(window, browserId), { kind: "cleanup-pending" });
  assert.equal(result.controller.canShowOverlay(window, null), true);
  await assert.rejects(result.controller.close(createWindow(99), browserId), /another window/);
  assert.deepEqual(await result.controller.close(window, browserId), { kind: "closed" });
  assert.equal(attempts, 2);
  assert.equal(result.removedProfiles[0], result.removedProfiles[1]);
});

test("same-window reload can recover an in-flight failed open without controlling a browser", async () => {
  const host = new FakeHost();
  host.failHide = true;
  let entered!: () => void;
  let release!: () => void;
  const removing = new Promise<void>((resolve) => { entered = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let attempts = 0;
  const result = makeController({
    host,
    removeProfile: async () => {
      if (++attempts === 1) {
        entered();
        await gate;
        throw new Error("locked");
      }
    }
  });
  const window = createWindow(801);
  const foreign = createWindow(802);
  const opening = result.controller.open(window, "synthetic-reference");
  await removing;
  const ids = result.controller.listPendingCleanup(window);
  assert.equal(ids.length, 1);
  assert.equal(result.controller.canShowOverlay(window, null), true);
  assert.deepEqual(result.controller.listPendingCleanup(foreign), []);
  await assert.rejects(result.controller.retryCleanup(foreign, ids[0]!), /another window/);
  await assert.rejects(result.controller.focus(window, ids[0]!));
  const pending = result.controller.retryCleanup(window, ids[0]!);
  release();
  assert.deepEqual(await pending, { kind: "cleanup-pending" });
  const opened = await opening;
  assert.equal(opened.kind, "unavailable");
  if (opened.kind !== "unavailable") throw new Error("The fixture unexpectedly opened.");
  assert.equal(opened.cleanupBrowserId, ids[0]);
  assert.deepEqual(await result.controller.retryCleanup(window, ids[0]!), { kind: "closed" });
  assert.deepEqual(result.controller.listPendingCleanup(window), []);
  await result.controller.dispose();
});

test("post-allocation failures retain an owned cleanup handle", async (t) => {
  for (const stage of ["construct", "init", "load", "tracker", "hide", "gate-off", "gate-state", "gate-on"] as const) {
    await t.test(stage, async (t) => {
      await mkdir(tempRoot, { recursive: true });
      const root = await mkdtemp(path.join(tempRoot, "open-failure-"));
      t.after(() => rm(root, { recursive: true, force: true }));
      const window = createWindow(800);
      const projectFilePath = path.join(tempRoot, "project", "demo.yaml");
      const context = {
        filePath: projectFilePath, version: "a".repeat(64), project: { id: "project" }
      } as OpenProjectContext;
      const resolver = new ProjectReferenceOwnerResolverV3({
        getOpenProjectContext: () => context, assertCurrentVersion: async () => {}
      }, async () => ({
        projectFilePath, projectDirectory: path.dirname(projectFilePath),
        device: 1, inode: 2, directoryDevice: 1, directoryInode: 3
      }));
      resolver.associate(window, context);
      const host = new FakeHost();
      if (stage === "init") host.init = () => Promise.reject(new Error("init failed"));
      if (stage === "load") host.loadReferenceUrl = () => Promise.reject(new Error("load failed"));
      if (stage === "tracker") {
        host.collectorSupported = true;
        host.initializePageTracker = () => Promise.reject(new Error("tracker failed"));
      }
      if (stage === "hide") host.failHide = true;
      if (stage === "gate-off" || stage === "gate-on") {
        const setInput = host.setManualInput.bind(host);
        host.setManualInput = (enabled) =>
          (stage === "gate-off" ? !enabled : enabled) ? false : setInput(enabled);
      }
      if (stage === "gate-state") {
        const setInput = host.setManualInput.bind(host);
        host.setManualInput = (enabled) => {
          const result = setInput(enabled);
          if (!enabled) host.inputGateReady = false;
          return result;
        };
      }
      let blocked = true;
      let profile = "";
      const controller = new ReferenceBrowserController({
        tempDirectory: root, fixtures: new Map(), getContext: () => null,
        projectOwnerResolver: resolver, openProjectReference: async () => "https://example.test/",
        getScaleFactor: () => 1,
        createProfile: async (directory, prefix) => {
          profile = await mkdtemp(path.join(directory, prefix));
          return profile;
        },
        removeProfile: async (value) => {
          if (blocked) throw new Error("locked");
          await rm(value, { recursive: true, force: true });
        },
        loadNativeAddon: () => ({
          runtimeVersion: () => "fixture",
          WebView2Host: class {
            constructor() {
              if (stage === "construct") throw new Error("construct failed");
              return host;
            }
          } as unknown as new () => FakeHost
        })
      });
      const owner = await controller.projectOwner(window);
      const result = await controller.openProjectReference(window, {
        protocolVersion: 3, referenceId: "saved",
        expectedOwnerVersion: owner.projectVersion, expectedOwnerGeneration: owner.ownerGeneration
      });
      assert.equal(result.kind, "cleanup-pending", stage);
      assert.deepEqual(Object.keys(result).sort(), ["browserId", "kind"]);
      assert.deepEqual(controller.listPendingCleanup(window), [result.browserId]);
      assert.equal((await stat(profile)).isDirectory(), true);
      await assert.rejects(controller.stateV3(window, result.browserId));
      blocked = false;
      assert.deepEqual(await controller.retryCleanup(window, result.browserId), { kind: "closed" });
      await assert.rejects(stat(profile), { code: "ENOENT" });
      assert.deepEqual(controller.listPendingCleanup(window), []);
      await controller.dispose();
    });
  }
});

test("post-allocation owner changes and cancellation retain only a cleanup handle", async (t) => {
  for (const [label, check, cancel] of [
    ["profile", 3, false], ["init", 4, false], ["load", 5, false],
    ["pre-ready", 6, false], ["final owner check", 7, false],
    ["final check rejects without notification", 7, false],
    ["cancellation at final check", 7, true], ["ready notification changes owner", 0, false]
  ] as const) {
    await t.test(label, async (t) => {
      await mkdir(tempRoot, { recursive: true });
      const root = await mkdtemp(path.join(tempRoot, "open-exit-"));
      t.after(() => rm(root, { recursive: true, force: true }));
      const window = createWindow(801);
      const foreign = createWindow(802);
      const projectFilePath = path.join(tempRoot, "project", "demo.yaml");
      const context = {
        filePath: projectFilePath, version: "a".repeat(64), project: { id: "project" }
      } as OpenProjectContext;
      const resolver = new ProjectReferenceOwnerResolverV3({
        getOpenProjectContext: () => context,
        assertCurrentVersion: async () => {}
      }, async () => ({
        projectFilePath, projectDirectory: path.dirname(projectFilePath),
        device: 1, inode: 2, directoryDevice: 1, directoryInode: 3
      }));
      resolver.associate(window, context);
      const host = new FakeHost();
      let blocked = true;
      let removals = 0;
      let profile = "";
      const controller = new ReferenceBrowserController({
        tempDirectory: root, fixtures: new Map(), getContext: () => null,
        projectOwnerResolver: resolver,
        openProjectReference: async () => "https://example.test/",
        getScaleFactor: () => 1,
        createProfile: async (directory, prefix) => {
          profile = await mkdtemp(path.join(directory, prefix));
          return profile;
        },
        removeProfile: async (value) => {
          removals++;
          if (blocked) throw new Error("locked");
          await rm(value, { recursive: true, force: true });
        },
        loadNativeAddon: () => ({
          runtimeVersion: () => "fixture",
          WebView2Host: class {
            constructor() { return host; }
          } as unknown as new () => FakeHost
        })
      });
      const assertCurrent = resolver.assertCurrent.bind(resolver);
      let checks = 0;
      if (check === 0) {
        controller.onStateChangedV3((_window, state) => {
          if (state.kind === "ready") resolver.associate(window, context);
        });
      }
      resolver.assertCurrent = async (binding) => {
        checks++;
        if (checks === check) {
          if (label === "final check rejects without notification") throw new Error("stale");
          if (cancel) void controller.invalidate(window);
          else resolver.associate(window, context);
        }
        await assertCurrent(binding);
      };
      const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>();
      const ownEvent = {} as IpcMainInvokeEvent;
      const foreignEvent = {} as IpcMainInvokeEvent;
      const removeIpc = registerReferenceBrowserIpc({
        ipcMain: {
          handle: (channel, handler) => { handlers.set(channel, handler); },
          removeHandler: (channel) => { handlers.delete(channel); }
        },
        controller,
        requireTrustedWindow: (event) => {
          if (event === ownEvent) return window as never;
          if (event === foreignEvent) return foreign as never;
          throw new Error("untrusted");
        }
      });
      const apiFor = (event: IpcMainInvokeEvent) => createReferenceBrowserApi({
        invoke: async (channel: string, ...args: unknown[]) => {
          const handler = handlers.get(channel);
          assert.ok(handler);
          return handler(event, ...args);
        },
        on: () => undefined, removeListener: () => undefined
      } as unknown as IpcRenderer);
      const api = apiFor(ownEvent);
      const owner = await api.projectOwner();
      checks = 0;
      const result = await api.openProjectReference({
        protocolVersion: 3, referenceId: "saved",
        expectedOwnerVersion: owner.projectVersion,
        expectedOwnerGeneration: owner.ownerGeneration
      });
      assert.equal(result.kind, "cleanup-pending", label);
      assert.deepEqual(Object.keys(result).sort(), ["browserId", "kind"]);
      assert.ok(removals >= 1);
      assert.equal((await stat(profile)).isDirectory(), true);
      assert.deepEqual(await api.pendingCleanup(), [result.browserId]);
      assert.deepEqual(await apiFor(foreignEvent).pendingCleanup(), []);
      await assert.rejects(apiFor({} as IpcMainInvokeEvent).pendingCleanup(), /untrusted/);
      await assert.rejects(api.stateV3(result.browserId));
      await assert.rejects(apiFor(foreignEvent).retryCleanup(result.browserId), /another window/);
      assert.deepEqual(await api.retryCleanup(result.browserId), { kind: "cleanup-pending" });
      blocked = false;
      assert.deepEqual(await api.retryCleanup(result.browserId), { kind: "closed" });
      assert.deepEqual(await api.pendingCleanup(), []);
      await assert.rejects(stat(profile), { code: "ENOENT" });
      removeIpc();
      await controller.dispose();
    });
  }
});

test("failed project open returns only an owned cleanup reference through IPC and preload", async (t) => {
  await mkdir(tempRoot, { recursive: true });
  const root = await mkdtemp(path.join(tempRoot, "failed-open-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const window = createWindow(701);
  const foreign = createWindow(702);
  const projectFilePath = path.join(tempRoot, "project", "demo.yaml");
  const context = {
    filePath: projectFilePath, version: "a".repeat(64), project: { id: "project" }
  } as OpenProjectContext;
  const resolver = new ProjectReferenceOwnerResolverV3({
    getOpenProjectContext: () => context,
    assertCurrentVersion: async (version) => {
      if (version !== context.version) throw new Error("stale");
    }
  }, async () => ({
    projectFilePath, projectDirectory: path.dirname(projectFilePath),
    device: 1, inode: 2, directoryDevice: 1, directoryInode: 3
  }));
  resolver.associate(window, context);
  let profiles = 0;
  let removals = 0;
  const profilePaths: string[] = [];
  const failedHost = new FakeHost();
  failedHost.failHide = true;
  const replacementHost = new FakeHost();
  const controller = new ReferenceBrowserController({
    tempDirectory: root,
    fixtures: new Map(),
    getContext: () => null,
    projectOwnerResolver: resolver,
    openProjectReference: async () => "https://example.test/",
    getScaleFactor: () => 1,
    createProfile: async (profileRoot, prefix) => {
      profiles++;
      const profile = await mkdtemp(path.join(profileRoot, prefix));
      profilePaths.push(profile);
      return profile;
    },
    removeProfile: async (profilePath) => {
      if (++removals <= 2) throw new Error("locked");
      await rm(profilePath, { recursive: true, force: true });
    },
    loadNativeAddon: () => ({
      runtimeVersion: () => "fixture",
      WebView2Host: class {
        constructor() { return profiles === 1 ? failedHost : replacementHost; }
      } as unknown as new () => FakeHost
    })
  });
  const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>();
  const firstEvent = {} as IpcMainInvokeEvent;
  const foreignEvent = {} as IpcMainInvokeEvent;
  const dispose = registerReferenceBrowserIpc({
    ipcMain: {
      handle: (channel, handler) => { handlers.set(channel, handler); },
      removeHandler: (channel) => { handlers.delete(channel); }
    },
    controller,
    requireTrustedWindow: (event) => {
      if (event === firstEvent) return window as never;
      if (event === foreignEvent) return foreign as never;
      throw new Error("untrusted");
    }
  });
  const apiFor = (event: IpcMainInvokeEvent) => createReferenceBrowserApi({
    invoke: async (channel: string, ...args: unknown[]) => {
      const handler = handlers.get(channel);
      assert.ok(handler);
      return handler(event, ...args);
    },
    on: () => undefined,
    removeListener: () => undefined
  } as unknown as IpcRenderer);
  const api = apiFor(firstEvent);
  const owner = await api.projectOwner();
  const action = {
    protocolVersion: 3 as const, referenceId: "saved",
    expectedOwnerVersion: owner.projectVersion, expectedOwnerGeneration: owner.ownerGeneration
  };
  const failed = await api.openProjectReference(action);
  assert.equal(failed.kind, "cleanup-pending");
  assert.deepEqual(Object.keys(failed).sort(), ["browserId", "kind"]);
  assert.match(failed.browserId, /^[0-9a-f-]{36}$/u);
  assert.equal(removals, 1);
  const failedProfile = profilePaths[0];
  assert.ok(failedProfile);
  assert.equal((await stat(failedProfile)).isDirectory(), true);
  await assert.rejects(apiFor(foreignEvent).close(failed.browserId), /another window/);
  await assert.rejects(apiFor({} as IpcMainInvokeEvent).close(failed.browserId), /untrusted/);
  assert.deepEqual(await api.pendingCleanup(), [failed.browserId]);
  assert.deepEqual(await apiFor(foreignEvent).pendingCleanup(), []);
  await assert.rejects(apiFor(foreignEvent).retryCleanup(failed.browserId), /another window/);
  assert.equal(removals, 1);

  resolver.associate(window, context);
  await assert.rejects(api.openProjectReference(action), /stale/);
  const nextOwner = await api.projectOwner();
  const replacement = await api.openProjectReference({
    ...action, expectedOwnerGeneration: nextOwner.ownerGeneration
  });
  assert.equal(replacement.kind, "ready");
  assert.notEqual(replacement.browserId, failed.browserId);
  assert.equal(profiles, 2);
  assert.deepEqual(await api.pendingCleanup(), [failed.browserId]);
  assert.deepEqual(await api.retryCleanup(failed.browserId), { kind: "cleanup-pending" });
  assert.equal((await stat(failedProfile)).isDirectory(), true);
  assert.deepEqual(await api.retryCleanup(failed.browserId), { kind: "closed" });
  assert.equal(removals, 3);
  await assert.rejects(stat(failedProfile), { code: "ENOENT" });
  await assert.rejects(api.retryCleanup(replacement.browserId), /not awaiting cleanup/);
  assert.deepEqual(await api.retryCleanup(failed.browserId), { kind: "closed" });
  assert.deepEqual(await api.pendingCleanup(), []);
  assert.equal((await api.stateV3(replacement.browserId)).kind, "ready");
  assert.equal(replacementHost.closed, false);
  assert.deepEqual(await api.close(replacement.browserId), { kind: "closed" });
  dispose();
  await controller.dispose();
});

test("slow browser exit keeps cleanup pending without blocking a new tab", async () => {
  const hosts: FakeHost[] = [];
  const { controller } = makeController({
    cleanupRetry: { delayMs: 60_000, attempts: 1 },
    loadNativeAddon: () => ({
      runtimeVersion: () => "fixture-runtime",
      WebView2Host: class {
        constructor() { const host = new FakeHost(); hosts.push(host); return host; }
      } as unknown as new () => FakeHost
    })
  });
  const window = createWindow(910);
  const first = await openBrowser(controller, window);
  hosts[0]!.processExited = false;
  assert.deepEqual(await controller.close(window, first.browserId), { kind: "cleanup-pending" });
  const second = await openBrowser(controller, window);
  assert.notEqual(second.browserId, first.browserId);
  assert.deepEqual(controller.listPendingCleanup(window), [first.browserId]);
  hosts[0]!.processExited = true;
  await controller.dispose();
});

test("pending browser cleanup retries automatically and removes the profile", async () => {
  const result = makeController({ cleanupRetry: { delayMs: 5, attempts: 5 } });
  const { browserId, window } = await openBrowser(result.controller, createWindow(911));
  result.host.processExited = false;
  assert.deepEqual(await result.controller.close(window, browserId), { kind: "cleanup-pending" });
  assert.equal(result.removedProfiles.length, 0);
  result.host.processExited = true;
  for (let i = 0; i < 100 && result.controller.listPendingCleanup(window).length; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.deepEqual(result.controller.listPendingCleanup(window), []);
  assert.equal(result.removedProfiles.length, 1);
  await result.controller.dispose();
});

test("four pending browser cleanups block a fifth tab", async () => {
  const hosts: FakeHost[] = [];
  const { controller } = makeController({
    cleanupRetry: { delayMs: 60_000, attempts: 1 },
    loadNativeAddon: () => ({
      runtimeVersion: () => "fixture-runtime",
      WebView2Host: class {
        constructor() { const host = new FakeHost(); hosts.push(host); return host; }
      } as unknown as new () => FakeHost
    })
  });
  const window = createWindow(912);
  for (let i = 0; i < 4; i++) {
    const { browserId } = await openBrowser(controller, window);
    hosts[i]!.processExited = false;
    assert.deepEqual(await controller.close(window, browserId), { kind: "cleanup-pending" });
  }
  const blocked = await controller.open(window, "synthetic-reference");
  assert.equal(blocked.kind, "unavailable");
  if (blocked.kind !== "unavailable") throw new Error("The fifth tab unexpectedly opened.");
  assert.equal(blocked.cleanupBrowserId, controller.listPendingCleanup(window)[0]);
  assert.equal(hosts.length, 4);
  for (const host of hosts) host.processExited = true;
  await controller.dispose();
});

test("dispose retries a pending profile removal", async () => {
  let attempts = 0;
  const result = makeController({
    removeProfile: async () => { if (++attempts === 1) throw new Error("locked"); }
  });
  const { browserId, window } = await openBrowser(result.controller);
  assert.deepEqual(await result.controller.close(window, browserId), { kind: "cleanup-pending" });
  await result.controller.dispose();
  assert.equal(attempts, 2);
});

test("dispose waits for an in-flight close before returning", async () => {
  let release!: () => void;
  let started!: () => void;
  const removalStarted = new Promise<void>((resolve) => { started = resolve; });
  const removalGate = new Promise<void>((resolve) => { release = resolve; });
  const result = makeController({
    removeProfile: async () => { started(); await removalGate; }
  });
  const { browserId, window } = await openBrowser(result.controller);
  const close = result.controller.close(window, browserId);
  await removalStarted;
  let disposed = false;
  const dispose = result.controller.dispose().then(() => { disposed = true; });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(disposed, false);
  release();
  assert.deepEqual(await close, { kind: "closed" });
  await dispose;
  assert.equal(disposed, true);
  assert.equal(result.removedProfiles.length, 1);
});

test("browser layout passes display zoom to the native host", async () => {
  const { controller, host } = makeController();
  const { browserId, window } = await openBrowser(controller);
  await controller.layout(window, browserId, {
    x: 10,
    y: 20,
    width: 73.6111111111,
    height: 46.0069444444,
    zoom: 0.7361111111,
    sequence: 1,
    overlayEpoch: 0,
  });
  assert.equal(host.zoomFactor, 0.7361111111);
  assert.deepEqual(host.bounds, { x: 15, y: 30, width: 110, height: 69 });
  const capture = Buffer.from((await controller.captureLocal(window, browserId)).png);
  assert.deepEqual([capture.readUInt32BE(16), capture.readUInt32BE(20)], [110, 69]);
  await controller.close(window, browserId);
});

test("manual layout hide and show release focus before disabling input and preserve the session and page", async () => {
  const { controller, host } = makeController();
  const { browserId, window } = await openBrowser(controller);
  host.uri = "https://example.com/session";
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 20, height: 10, sequence: 1, overlayEpoch: 0
  });
  assert.equal(host.visible, true);
  assert.equal(host.manualInputEnabled, true);
  host.nativeCalls.length = 0;

  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 0, height: 0, sequence: 2, overlayEpoch: 0
  });
  assert.equal(host.closed, false);
  assert.equal(host.visible, false);
  assert.equal(host.manualInputEnabled, false);
  const releaseIndex = host.nativeCalls.indexOf("releaseFocus");
  const disableIndex = host.nativeCalls.indexOf("setManualInput(false)");
  assert.ok(releaseIndex >= 0 && disableIndex > releaseIndex);

  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 20, height: 10, sequence: 3, overlayEpoch: 0
  });
  assert.equal(host.closed, false);
  assert.equal(host.visible, true);
  assert.equal(host.manualInputEnabled, true);
  assert.equal((await controller.state(window, browserId)).kind, "ready");
  assert.equal(host.uri, "https://example.com/session");
  await controller.close(window, browserId);
});

test("manual layout hide fails closed when focus release fails", async () => {
  const { controller, host } = makeController();
  const { browserId, window } = await openBrowser(controller);
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 20, height: 10, sequence: 1, overlayEpoch: 0
  });
  assert.equal(host.visible, true);
  host.nativeCalls.length = 0;
  host.releaseFocus = () => {
    host.nativeCalls.push("releaseFocus");
    return false;
  };
  await assert.rejects(
    controller.layout(window, browserId, {
      x: 0, y: 0, width: 0, height: 0, sequence: 2, overlayEpoch: 0
    }),
    /focus could not be released/
  );
  assert.equal(host.closed, true);
  assert.ok(host.nativeCalls.includes("releaseFocus"));
  assert.equal((await controller.state(window, browserId)).kind, "stopped");
});

test("failed navigation hides the latest layout and restores it only after recovery", async () => {
  const { controller, host } = makeController();
  const { browserId, window } = await openBrowser(controller);
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 20, height: 10, sequence: 1, overlayEpoch: 0
  });
  assert.equal(host.visible, true);
  host.loaded = false;
  await controller.layout(window, browserId, {
    x: 5, y: 6, width: 30, height: 20, sequence: 2, overlayEpoch: 0
  });
  const latestBounds = { ...host.bounds };
  assert.equal(host.closed, false);
  assert.equal(host.visible, false);
  assert.equal(host.manualInputEnabled, false);
  host.navigationCompleted?.();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(host.visible, false);
  host.loaded = true;
  host.navigationCompleted?.();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(host.visible, true);
  assert.equal(host.manualInputEnabled, true);
  assert.deepEqual(host.bounds, latestBounds);
  host.loaded = false;
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 0, height: 0, sequence: 3, overlayEpoch: 0
  });
  host.loaded = true;
  host.navigationCompleted?.();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(host.visible, false);
  assert.equal(host.manualInputEnabled, false);
  assert.deepEqual(await controller.close(window, browserId), { kind: "closed" });
  host.navigationCompleted?.();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(host.visible, false);
});

test("navigation completion ignores transient native layout readiness", async () => {
  const { controller, host } = makeController();
  const { browserId, window } = await openBrowser(controller);
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 20, height: 10, sequence: 1, overlayEpoch: 0
  });
  host.ready = false;
  host.loaded = false;

  host.navigationCompleted?.();
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(host.closed, false);
  host.ready = true;
  host.loaded = true;
  host.navigationCompleted?.();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(host.visible, true);
  await controller.close(window, browserId);
});

test("navigation failure during native layout keeps the host hidden and recoverable", async () => {
  for (const transition of ["bounds", "input", "visibility"] as const) {
    const { controller, host } = makeController();
    const { browserId, window } = await openBrowser(controller);
    if (transition === "bounds") {
      const original = host.setBounds.bind(host);
      host.setBounds = (...args) => { host.loaded = false; return original(...args); };
    } else if (transition === "input") {
      host.manualInputEnabled = false;
      const original = host.setManualInput.bind(host);
      host.setManualInput = (value) => {
        if (value) { host.loaded = false; return false; }
        return original(value);
      };
    } else {
      const original = host.setVisible.bind(host);
      host.setVisible = (value) => {
        if (value) host.loaded = false;
        return original(value);
      };
    }
    await controller.layout(window, browserId, {
      x: 7, y: 8, width: 30, height: 20, sequence: 1, overlayEpoch: 0
    });
    assert.equal(host.closed, false, transition);
    assert.equal(host.visible, false, transition);
    assert.equal(host.manualInputEnabled, false, transition);
    host.loaded = true;
    if (transition === "bounds") delete (host as Partial<FakeHost>).setBounds;
    if (transition === "input") delete (host as Partial<FakeHost>).setManualInput;
    if (transition === "visibility") delete (host as Partial<FakeHost>).setVisible;
    host.navigationCompleted?.();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(host.visible, true, transition);
    assert.equal(host.manualInputEnabled, true, transition);
    await controller.close(window, browserId);
  }
});

test("navigation completion cannot restore a surface behind an overlay", async () => {
  const { controller, host } = makeController();
  const { browserId, window } = await openBrowser(controller);
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 20, height: 10, sequence: 1, overlayEpoch: 0
  });
  host.loaded = false;
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 20, height: 10, sequence: 2, overlayEpoch: 0
  });
  const hidden = await controller.hideForOverlay(window, browserId, 0);
  assert.equal(hidden.kind, "ready");
  host.loaded = true;
  host.navigationCompleted?.();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(host.visible, false);
  assert.equal(host.manualInputEnabled, false);
  const released = await controller.releaseOverlay(window, browserId, 1);
  assert.equal(released.overlayEpoch, 2);
  host.navigationCompleted?.();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(host.visible, false);
  await controller.layout(window, browserId, {
    x: 0, y: 0, width: 20, height: 10, sequence: 3, overlayEpoch: 2
  });
  assert.equal(host.visible, true);
  await controller.close(window, browserId);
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
  host.nextCapture = Promise.resolve(inputPng);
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
  host.nextCapture = Promise.resolve(inputPng);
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
  host.nextCapture = Promise.resolve(inputPng);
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
    host.nextCapture = Promise.resolve(scenario.inputPng);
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
    host.nextCapture = Promise.resolve(scenario.inputPng);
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
      if (diagnostic.phase !== "capture") return;
      const { browserId: _browserId, ...captureDiagnostic } = diagnostic;
      diagnostics.push(captureDiagnostic);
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
  assert.equal(result.controller.canShowOverlay(window, null), true);
  assert.equal(result.removedProfiles.length, 0);
  assert.equal(result.cleanupPendingCount, 1);
});

test("confirmed native close permits the editor while process exit is pending", async () => {
  const host = new FakeHost();
  let resolveExit!: (exited: boolean) => void;
  let startedExit!: () => void;
  const exitStarted = new Promise<void>((resolve) => { startedExit = resolve; });
  const exit = new Promise<boolean>((resolve) => { resolveExit = resolve; });
  host.waitForProcessExit = async () => { startedExit(); return exit; };
  const result = makeController({ host });
  const { browserId, window } = await openBrowser(result.controller);
  const closing = result.controller.close(window, browserId);
  assert.equal(result.controller.canShowOverlay(window, null), false);
  await exitStarted;
  assert.equal(host.closed, true);
  assert.equal(result.controller.canShowOverlay(window, null), true);
  assert.deepEqual(result.controller.listPendingCleanup(window), [browserId]);
  assert.equal(result.removedProfiles.length, 0);
  resolveExit(false);
  assert.deepEqual(await closing, { kind: "cleanup-pending" });
  assert.equal(result.controller.canShowOverlay(window, null), true);
  assert.equal(result.removedProfiles.length, 0);
  host.waitForProcessExit = async () => true;
  assert.deepEqual(await result.controller.retryCleanup(window, browserId), { kind: "closed" });
  assert.equal(result.removedProfiles.length, 1);
  assert.deepEqual(result.controller.listPendingCleanup(window), []);
});

test("unconfirmed native close blocks the editor and retains the profile", async () => {
  const host = new FakeHost();
  host.close = () => false;
  const result = makeController({ host });
  const { browserId, window } = await openBrowser(result.controller);
  assert.deepEqual(await result.controller.close(window, browserId), { kind: "cleanup-pending" });
  assert.equal(host.closed, false);
  assert.equal(result.controller.canShowOverlay(window, null), false);
  assert.deepEqual(result.controller.listPendingCleanup(window), [browserId]);
  assert.equal(result.removedProfiles.length, 0);
});

test("destroying the owner window with an active browser closes it and reports the real cleanup result", async () => {
  for (const exited of [true, false]) {
    const host = new FakeHost();
    host.processExited = exited;
    const closeResults: { kind: "closed" | "cleanup-pending" }[] = [];
    const result = makeController({ host, onCloseResult: (close) => closeResults.push(close) });
    const { browserId, window } = await openBrowser(result.controller, createWindow(exited ? 61 : 62));
    Object.defineProperty(window, "isDestroyed", { value: () => true });
    (window as unknown as EventEmitter).emit("closed");
    // A caller that runs after the window is gone still reaches the same in-flight close.
    const pending = result.controller.listPendingCleanup(window);
    const closes = [
      result.controller.invalidate(window),
      ...pending.map((id) => result.controller.retryCleanup(window, id))
    ].filter((close) => close !== null);
    assert.ok(closes.length > 0);
    const expected = exited ? "closed" : "cleanup-pending";
    for (const close of await Promise.all(closes)) assert.equal(close.kind, expected);
    assert.equal(host.closed, true);
    assert.deepEqual(closeResults, [{ kind: expected }]);
    assert.equal(result.removedProfiles.length, exited ? 1 : 0);
    assert.deepEqual(result.controller.listPendingCleanup(window), exited ? [] : [browserId]);
    assert.equal(result.controller.invalidate(window), null);
    if (!exited) {
      host.processExited = true;
      assert.deepEqual(await result.controller.retryCleanup(window, browserId), { kind: "closed" });
      assert.equal(result.removedProfiles.length, 1);
    }
  }
});

test("cleanup retries process exit confirmation without repeating the native close", async () => {
  const host = new FakeHost();
  host.processExited = false;
  const result = makeController({ host });
  const { browserId, window } = await openBrowser(result.controller);
  assert.deepEqual(await result.controller.close(window, browserId), { kind: "cleanup-pending" });
  assert.deepEqual(await result.controller.close(window, browserId), { kind: "cleanup-pending" });
  assert.equal(result.removedProfiles.length, 0);
  host.processExited = true;
  assert.deepEqual(await result.controller.close(window, browserId), { kind: "closed" });
  assert.equal(result.removedProfiles.length, 1);
  assert.equal(host.nativeCalls.filter((call) => call === "close").length, 1);
});

test("dispose retries a previously unconfirmed process exit", async () => {
  const host = new FakeHost();
  host.processExited = false;
  const result = makeController({ host });
  const { browserId, window } = await openBrowser(result.controller);
  assert.deepEqual(await result.controller.close(window, browserId), { kind: "cleanup-pending" });
  host.processExited = true;
  await result.controller.dispose();
  assert.equal(result.removedProfiles.length, 1);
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

  assert.deepEqual(diagnostics, [
    { ...event, browserId },
    { ...inputGateEvent, browserId },
  ]);
  assert.match(harness, /cancelledUriScheme[\s\S]*mimePrefix[\s\S]*webErrorStatus[\s\S]*httpStatus/);
  assert.doesNotMatch(harness, /foreignChildMatchesBrowserProcess/);
  assert.match(harness, /expectedWidth[\s\S]*expectedHeight[\s\S]*pngWidth[\s\S]*pngHeight[\s\S]*scaleFactor/);
  assert.match(harness, /captureDpi[\s\S]*rasterizationScale[\s\S]*controllerWidth[\s\S]*controllerHeight/);
  assert.match(harness, /rasterizationScaleHresult[\s\S]*controllerBoundsHresult/);
  assert.doesNotMatch(harness, /\.\.\.diagnostic(?!Report)/);
  await result.controller.close(window, browserId);
});

test("native process waits retain the original process object across exit and retry", async () => {
  const source = await readFile("native/webview2-host/src/addon.cc", "utf8");
  const handle = await readFile("native/webview2-host/src/process-handle.h", "utf8");
  const signal = await readFile("native/webview2-host/src/browser-exit-signal.h", "utf8");
  assert.match(source, /TrackBrowserProcess\(webView_\.Get\(\)\)/);
  assert.match(source, /TrackBrowserProcess\(lateView\.Get\(\)\)/);
  assert.match(source, /browserProcess_\.open\(browserProcessId_\)/);
  assert.match(source, /add_BrowserProcessExited/);
  assert.match(source, /environment_ = environment;[\s\S]*?TrackBrowserEnvironment\(\);[\s\S]*?CreateCoreWebView2Controller\(/);
  assert.match(source, /signal->Record\(exitedPid\)/);
  assert.match(signal, /if \(pid == browserProcessId\) SetEvent\(event\)/);
  assert.match(signal, /earlyExitedPids\.push_back\(pid\)/);
  assert.match(signal, /std::find\(earlyExitedPids\.begin\(\), earlyExitedPids\.end\(\), pid\)/);
  assert.match(source, /browserExitSignal_->Bind\(browserProcessId_\)/);
  assert.match(source, /WaitForMultipleObjects\(2, handles, TRUE, timeout_\)/);
  const wait = source.slice(source.indexOf("Napi::Value WaitForProcessExit"),
    source.indexOf("HRESULT UpdateRasterizationScale"));
  assert.match(source, /environmentCreationStarted_ = true;\s*const HRESULT result = CreateCoreWebView2EnvironmentWithOptions/);
  assert.match(wait,
    /if \(nativeCloseSucceeded_ && !environmentCreationStarted_\) \{\s*return Napi::Boolean::New\(env, true\);/);
  assert.match(wait, /browserProcess_\.duplicate\(\)/);
  assert.doesNotMatch(wait, /OpenProcess\(/);
  assert.match(handle, /OpenProcess\(SYNCHRONIZE, FALSE, processId\)/);
  assert.match(handle, /DuplicateHandle\(GetCurrentProcess\(\), handle_/);
  assert.match(handle, /if \(handle_\) CloseHandle\(handle_\)/);
});

test("native capture uses the page screenshot protocol at the CSS viewport", async () => {
  const source = await readFile("native/webview2-host/src/addon.cc", "utf8");
  const capture = source.slice(source.indexOf("Napi::Value CaptureLocal"),
    source.indexOf("Napi::Value ReportCaptureViewportMismatch"));
  assert.match(capture, /Page\.captureScreenshot/);
  assert.match(capture, /captureBeyondViewport.*false/);
  assert.match(capture, /ReadJsonStringField\(json, "data"/);
  assert.match(capture, /DecodeBase64\(\*encoded, kMaxCaptureBytes\)/);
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
      if (diagnostic.phase !== "capture") return;
      const { browserId: _browserId, ...captureDiagnostic } = diagnostic;
      diagnostics.push(captureDiagnostic);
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
    'EmitDiagnostic("capture", "capture-preview", diagnostic);'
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

test("multi-tab owned browser permits overlay hide for the active tab and exposes activeState and target URL", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  const first = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  assert.equal(first.kind, "ready");
  if (first.kind !== "ready") throw new Error("The first tab did not open.");
  await h.controller.navigateReference(h.window, first.browserId, "https://first.test/page");

  const second = await h.controller.openAdditionalOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  assert.equal(second.kind, "ready");
  if (second.kind !== "ready") throw new Error("The second tab did not open.");
  await h.controller.navigateReference(h.window, second.browserId, "https://iconcloud.design/icons");

  assert.equal(h.controller.ownedControlTargetAddress(h.window), "https://iconcloud.design/icons");
  assert.equal((h.controller.activeState(h.window) as { browserId: string } | null)?.browserId, second.browserId);
  assert.equal(h.controller.canShowOverlay(h.window, null), false);
  assert.equal(h.controller.canShowOverlay(h.window, second.browserId), true);
  const hidden = await h.controller.hideForOverlay(h.window, second.browserId, second.overlayEpoch);
  assert.equal(hidden.overlayHidden, true);
  assert.equal(h.controller.canShowOverlay(h.window, null), true);
});

test("native browsing accepts author websites and provides fixed page-read methods", async () => {
  const source = await readFile("native/webview2-host/src/addon.cc", "utf8");
  const topNavigation = source.match(/add_NavigationStarting\([\s\S]*?hasNavigationToken_/);
  const frameNavigation = source.match(/add_FrameNavigationStarting\([\s\S]*?hasFrameNavigationToken_/);
  assert.ok(topNavigation);
  assert.ok(frameNavigation);
  assert.match(topNavigation[0], /fixtureNavigation/);
  assert.match(topNavigation[0], /const bool authorNavigation = authorReferenceEnabled_[\s\S]*IsHttpAuthorUri\(uri\)/);
  assert.match(topNavigation[0], /initialNavigationSeen_ = true/);
  assert.match(topNavigation[0], /args->put_Cancel\(TRUE\)/);
  assert.match(frameNavigation[0], /authorReferenceEnabled_ &&[\s\S]*IsHttpAuthorUri\(uri\)/);
  assert.match(
    frameNavigation[0],
    /const bool allowFrame = authorReferenceEnabled_ && SUCCEEDED\(uriResult\) && uri &&\s*\(IsHttpAuthorUri\(uri\) \|\|\s*wcscmp\(uri, L"about:blank"\) == 0 \|\|\s*wcscmp\(uri, L"about:srcdoc"\) == 0\);/
  );
  assert.doesNotMatch(frameNavigation[0], /UriScheme\(uri\)\s*==\s*"about"/);
  assert.doesNotMatch(frameNavigation[0], /L"about:"/);
  assert.doesNotMatch(frameNavigation[0], /fixtureNavigation/);
  assert.match(frameNavigation[0], /args->put_Cancel\(TRUE\)/);
  assert.doesNotMatch(frameNavigation[0], /initialNavigationSeen_ = true/);
  assert.doesNotMatch(source, /executeScript|callCdp/i);
  assert.match(source, /webView_->Navigate\(uri\.c_str\(\)\)/);
  assert.doesNotMatch(source, /bing\.com|IsAllowedPublicWebUri|publicReferenceEnabled_/i);
  assert.match(source, /settings->put_IsScriptEnabled\(\s*authorReferenceEnabled_ \? TRUE : FALSE\)/);
  assert.match(source, /if \(authorReferenceEnabled_\) return S_OK/);
  assert.match(source, /AddWebResourceRequestedFilter/);
  assert.match(source, /add_NavigationStarting/);
  assert.match(source, /add_FrameNavigationStarting/);
  assert.match(source, /add_ContentLoading/);
  assert.match(source, /remove_ContentLoading/);
  assert.match(source, /navigation-starting[\s\S]*navigationId/);
  assert.match(source, /content-loading[\s\S]*navigationId[\s\S]*isErrorPage/);
  assert.match(source, /event\.Set\("processFailedKind"/);
  assert.match(source, /event\.Set\("processFailedReason"/);
  assert.match(source, /args->get_ProcessFailedKind/);
  assert.match(source, /extended->get_Reason/);
  assert.match(source, /extended->get_ExitCode/);
  assert.match(source, /add_NewWindowRequested/);
  assert.match(source, /CreateWebResourceResponse/);
  assert.match(source, /add_DownloadStarting/);
  assert.match(source, /put_Cancel\(TRUE\)/);
  assert.match(source, /COREWEBVIEW2_PERMISSION_STATE_DENY/);
  assert.match(source, /COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_CANCEL/);
  assert.match(source,
    /put_AllowSingleSignOnUsingOSPrimaryAccount\(\s*authorReferenceEnabled_ \? TRUE : FALSE\)/);
  assert.match(source, /kMaxCaptureBytes/);
  assert.match(source, /capabilities\.Set\("viewportRevision", status\)/);
  assert.match(source, /capabilities\.Set\("textVisibility", status\)/);
  assert.match(source, /InstanceMethod\("readPageInfo", &WebView2Host::ReadPageInfo\)/);
  assert.match(source, /InstanceMethod\("readVisiblePage", &WebView2Host::ReadVisiblePage\)/);
  assert.match(source, /InstanceMethod\("pageRevision", &WebView2Host::PageRevision\)/);
  assert.match(source, /ReadPageFrameTree\(tree\)/);
  assert.match(source, /entries\.size\(\) >= 16/);
  assert.match(source, /Page\.createIsolatedWorld/);
  assert.match(source, /Runtime\.evaluate/);
  assert.match(source, /expectedOrigin && actualOrigin !== expectedOrigin/);
  assert.match(source, /if \(textBase64\) \{\s*if \(textBase64->empty\(\)\) text = std::string\(\);/);
  assert.doesNotMatch(source, /element\.contentDocument/);
  assert.match(source, /crossOriginFrame = true/);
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
  assert.match(closedGate, /attempt < 3 && !inputOutsideHost/);
  assert.match(closedGate, /if \(!inputOutsideHost\) \{\s*return fail\("focus-capture"\)/);
  assert.match(source, /EnableWindow\(hostWindow_, TRUE\);[\s\S]*?if \(!IsWindowEnabled\(hostWindow_\)\)/);
  assert.match(source, /EnableWindow\(hostWindow_, FALSE\)/);
  assert.match(source, /state\.Set\("inputGateReady"/);
  assert.match(source, /state\.Set\("manualInputEnabled"/);
  const releaseHelper = source.slice(
    source.indexOf("bool ReleaseHostInputFocusAndCapture"),
    source.indexOf("Napi::Value ReleaseFocus")
  );
  assert.match(releaseHelper, /EnumerateInputWindows\(hostWindow,\s*hostThreadId,\s*&windows\)/);
  assert.match(releaseHelper, /GetGUIThreadInfo\(threadId,\s*&info\)/);
  assert.match(releaseHelper, /SendMessageTimeoutW\(info\.hwndCapture,\s*WM_CANCELMODE/);
  assert.match(releaseHelper, /GetCapture\(\)[\s\S]*?IsWithinWindow\(hostWindow,\s*currentCapture\)[\s\S]*?ReleaseCapture\(\)/);
  assert.match(releaseHelper, /GetFocus\(\)[\s\S]*?IsWithinWindow\(hostWindow,\s*currentFocus\)/);
  assert.match(releaseHelper, /GetForegroundWindow\(\)/);
  assert.match(releaseHelper, /SetFocus\(nullptr\)/);
  assert.match(releaseHelper, /if \(!AttachThreadInput\(hostThreadId,\s*threadId,\s*TRUE\)\) return false;/);
  assert.match(releaseHelper, /if \(!AttachThreadInput\(hostThreadId,\s*threadId,\s*FALSE\)\) return false;/);
  assert.match(releaseHelper, /VerifyInputFocusAndCaptureOutsideHost\(hostWindow,\s*hostThreadId\)/);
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
  assert.equal((source.match(/RejectNative\(initPending_/g) ?? []).length, 8);
  assert.match(source, /RejectNative\(initPending_, "init", "track-browser-environment", exitResult\)/);
  assert.match(source, /void RejectInJs\([\s\S]*?InJs\(pending->deferred\.Env\(\)/);
  assert.match(source, /WebView2 phase=.*? step=.*? hresult=/s);
  assert.match(
    source,
    /if \(comInitialized_ && nativeCloseSucceeded_ &&\s*!initRefHeld_ && !loadRefHeld_ && !captureRefHeld_ &&\s*!fixtureIdentityRefHeld_ && !pageReadRefHeld_ && !popupRefHeld_\)/
  );
  assert.match(source, /nativeCloseSucceeded_ = succeeded;\s*MaybeUninitializeCom\(\);/);
  assert.match(source, /args->put_Handled\(TRUE\);\s*if \(FAILED\(result\)\) \{\s*FailPopupHost\(\);/);
  assert.match(source, /args->GetDeferral\(&deferral\);\s*if \(FAILED\(result\) \|\| !deferral\) \{\s*popupNotice_ = "failed";\s*NotifyPopup\(\);\s*return S_OK;/);
  assert.match(source, /DataMimePrefix\(uri\)/);
  assert.match(source, /get_WebErrorStatus/);
  assert.match(source, /get_StatusCode/);
  assert.doesNotMatch(source, /ToUtf8\(uri\)/);
});

test("page source accepts a local HTTP server and rejects credentials and other schemes", () => {
  assert.deepEqual(safePageSource("http://localhost:3000/app"), {
    origin: "http://localhost:3000",
    path: "/app"
  });
  assert.throws(() => safePageSource("http://user:pass@localhost:3000/"), /without credentials/);
  assert.throws(() => safePageSource("file:///C:/page.html"), /HTTP or HTTPS/);
});

test("agent tab handoff completes while hidden for Pack, while Project/manual/signed-in still require screen visibility", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  const opened = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
  await h.controller.layout(h.window, opened.browserId, {
    x: 0, y: 0, width: 0, height: 0, sequence: 1, overlayEpoch: 0,
  });
  await h.controller.returnControlForAgent(h.window, opened.browserId, 2_000);
  const state = await h.controller.stateV3(h.window, opened.browserId);
  assert.equal(state.controlState, "app");
  assert.equal(h.host.visible, false);
  assert.equal(h.host.manualInputEnabled, false);
  assert.deepEqual(
    { width: h.host.bounds.width, height: h.host.bounds.height },
    { width: 1280, height: 800 },
  );

  // Take over and giveControlBack (manual handoff) still require visible Browser.
  await assert.rejects(
    h.controller.takeOver(h.window, opened.browserId, state.controlEpoch),
    /stale or unavailable/u,
  );
  await h.controller.layout(h.window, opened.browserId, {
    x: 0, y: 0, width: 80, height: 50, sequence: 2, overlayEpoch: 0,
  });
  const takenOver = await h.controller.takeOver(h.window, opened.browserId, state.controlEpoch);
  assert.equal(takenOver.controlState, "manual");
  await h.controller.layout(h.window, opened.browserId, {
    x: 0, y: 0, width: 0, height: 0, sequence: 3, overlayEpoch: 0,
  });
  await assert.rejects(
    h.controller.giveControlBack(h.window, opened.browserId, takenOver.controlEpoch),
    /stale or unavailable/u,
  );
});

test("Pack background handoff failure never tells the agent to select the Browser tab, while Project still does", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  const opened = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  if (opened.kind !== "ready") throw new Error("The Pack browser did not open.");
  h.host.navigationPending = true;
  await assert.rejects(
    h.controller.waitForAgentHandoff(h.window, opened.browserId, 40),
    (error: Error) => {
      assert.doesNotMatch(error.message, /select the Browser tab/iu);
      assert.match(error.message, /did not finish loading in time/iu);
      return true;
    },
  );

  // Sign-in popup keeps the session on the visible path.
  h.host.navigationPending = false;
  h.host.popupStatus = "open";
  await assert.rejects(
    h.controller.waitForAgentHandoff(h.window, opened.browserId, 40),
    /sign-in window is open/iu,
  );
});

test("failed openAdditionalOwned keeps prior host hidden until layout and completed takeover enables manual input", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  const first = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  if (first.kind !== "ready") throw new Error("The first Pack browser did not open.");
  await h.controller.layout(h.window, first.browserId, {
    x: 0, y: 0, width: 100, height: 80, sequence: 1, overlayEpoch: 0,
  });
  const firstHost = h.hosts[0]!;
  assert.equal(firstHost.visible, true);

  // Force the second openOwned to fail after hiding the first tab.
  const originalOpen = h.controller.open.bind(h.controller);
  let failNext = true;
  h.controller.open = async (...args) => {
    if (failNext) {
      failNext = false;
      return { kind: "unavailable", reason: "initialization-failed" };
    }
    return originalOpen(...args);
  };
  await assert.rejects(
    h.controller.openAdditionalOwned(h.window, {
      kind: "pack",
      expectedRevision: h.binding.revision,
      expectedOwnerGeneration: h.binding.ownerGeneration,
    }),
    /unavailable/,
  );
  // Host spy must remain hidden until a fresh layout arrives.
  assert.equal(firstHost.visible, false);
  const afterFailState = await h.controller.stateV3(h.window, first.browserId);
  assert.equal(afterFailState.visible, false);

  // Fresh valid layout restores visibility and manual input, then explicit takeover from app -> manual enables input.
  await h.controller.layout(h.window, first.browserId, {
    x: 0, y: 0, width: 100, height: 80, sequence: 2, overlayEpoch: 0,
  });
  assert.equal(firstHost.visible, true);
  assert.equal(firstHost.state().manualInputEnabled, true);

  await h.controller.returnControlForAgent(h.window, first.browserId, 2_000);
  assert.equal(firstHost.state().manualInputEnabled, false);
  const appState = await h.controller.stateV3(h.window, first.browserId);
  assert.equal(appState.controlState, "app");
  assert.equal(appState.manualInputEnabled, false);

  await h.controller.takeOver(h.window, first.browserId, appState.controlEpoch);
  assert.equal(firstHost.state().manualInputEnabled, true);
  assert.equal(firstHost.visible, true);
  const manualState = await h.controller.stateV3(h.window, first.browserId);
  assert.equal(manualState.controlState, "manual");
  assert.equal(manualState.manualInputEnabled, true);
  assert.equal(manualState.visible, true);
  await h.controller.focus(h.window, first.browserId);
});

test("deferred failed third-tab open does not clobber a tab selected while pending", async (t) => {
  const h = await makePackBrowserHarness(t, undefined, false, 43210);
  const tab1 = await h.controller.openOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  if (tab1.kind !== "ready") throw new Error("Tab 1 did not open.");
  const tab2 = await h.controller.openAdditionalOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  if (tab2.kind !== "ready") throw new Error("Tab 2 did not open.");
  await h.controller.layout(h.window, tab2.browserId, {
    x: 0, y: 0, width: 100, height: 80, sequence: 1, overlayEpoch: 0,
  });
  // Switch back to tab1 so tab1 is `active` when tab3 open starts.
  await h.controller.switchOwnedTab(h.window, tab1.browserId);
  await h.controller.layout(h.window, tab1.browserId, {
    x: 0, y: 0, width: 100, height: 80, sequence: 2, overlayEpoch: 0,
  });

  // Branch 1: result.kind !== "ready" after tab2 is selected mid-flight.
  const originalOpen = h.controller.open.bind(h.controller);
  let resolveDeferred!: (value: Awaited<ReturnType<typeof originalOpen>>) => void;
  h.controller.open = () => new Promise((resolve) => { resolveDeferred = resolve; });
  const pendingThird = h.controller.openAdditionalOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  await new Promise((r) => setTimeout(r, 0));
  await h.controller.switchOwnedTab(h.window, tab2.browserId);
  assert.equal(h.hosts[1]?.visible, true);
  resolveDeferred({ kind: "unavailable", reason: "initialization-failed" });
  await assert.rejects(pendingThird, /unavailable/);
  assert.equal((h.controller.activeState(h.window) as { browserId: string } | null)?.browserId, tab2.browserId);
  assert.equal(h.hosts[1]?.visible, true);
  assert.equal(h.hosts[0]?.visible, false);

  // Branch 2: post-open owner/binding check throws in catch after tab2 is selected mid-flight.
  await h.controller.switchOwnedTab(h.window, tab1.browserId);
  h.controller.open = originalOpen;
  const origAssert = (h.controller as unknown as {
    assertProjectBindingCurrent: (s: unknown) => Promise<void>;
  }).assertProjectBindingCurrent.bind(h.controller);
  let failAssertForThird = false;
  (h.controller as unknown as {
    assertProjectBindingCurrent: (s: { browserId: string }) => Promise<void>;
  }).assertProjectBindingCurrent = async (s) => {
    if (failAssertForThird && s.browserId !== tab1.browserId && s.browserId !== tab2.browserId) {
      throw new Error("The Pack workspace owner changed.");
    }
    return origAssert(s);
  };
  let releaseSwitch!: () => void;
  const switchGate = new Promise<void>((resolve) => { releaseSwitch = resolve; });
  const origOpen = h.controller.open.bind(h.controller);
  h.controller.open = async (...args) => {
    const res = await origOpen(...args);
    failAssertForThird = true;
    await h.controller.switchOwnedTab(h.window, tab2.browserId);
    releaseSwitch();
    return res;
  };
  const thirdCatch = h.controller.openAdditionalOwned(h.window, {
    kind: "pack",
    expectedRevision: h.binding.revision,
    expectedOwnerGeneration: h.binding.ownerGeneration,
  });
  await switchGate;
  await assert.rejects(thirdCatch, /owner changed/);
  assert.equal((h.controller.activeState(h.window) as { browserId: string } | null)?.browserId, tab2.browserId);
  assert.equal(h.hosts[1]?.visible, true);
  assert.equal(h.hosts[0]?.visible, false);
});

