import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import type { BrowserWindow } from "electron";
import type {
  ReferenceBrowserCapture,
  ReferenceBrowserCloseResult,
  ReferenceBrowserFixtureId,
  ReferenceBrowserLayout,
  ReferenceBrowserOpenResult,
  ReferenceBrowserState,
  ReferenceBrowserTabOut
} from "../shared/reference-browser.js";

const captureLimitBytes = 8 * 1024 * 1024;
const operationDeadlineMs = 10_000;
const processExitDeadlineMs = 5_000;
const maxRecentCloseResults = 32;
const requireFromMain = createRequire(__filename);

export interface ReferenceBrowserContext {
  projectFilePath: string;
  projectVersion: string;
  requestId: string;
}

export interface ReferenceBrowserWindow extends BrowserWindow {
  getNativeWindowHandle(): Buffer;
  getContentSize(): [number, number];
}

export interface ReferenceBrowserDiagnostic {
  phase: "init" | "load" | "capture";
  step: string;
  hresult: string | null;
  cancelledUriScheme?: string;
  mimePrefix?: string;
  webErrorStatus?: number;
  httpStatus?: number;
  expectedWidth?: number;
  expectedHeight?: number;
  pngWidth?: number;
  pngHeight?: number;
  scaleFactor?: number | null;
  captureDpi?: number | null;
  rasterizationScale?: number | null;
  rasterizationScaleHresult?: string | null;
  controllerWidth?: number | null;
  controllerHeight?: number | null;
  controllerBoundsHresult?: string | null;
}

interface NativeState {
  ready: boolean;
  loaded: boolean;
  processFailed: boolean;
}

interface NativeWebView {
  init(): Promise<NativeState>;
  loadFixture(html: string): Promise<void>;
  setBounds(x: number, y: number, width: number, height: number): boolean;
  setVisible(visible: boolean): boolean;
  focus(): boolean;
  releaseFocus(): boolean;
  captureLocal(): Promise<Uint8Array>;
  reportCaptureViewportMismatch(
    expectedWidth: number,
    expectedHeight: number,
    pngWidth: number,
    pngHeight: number,
    scaleFactor: number | null
  ): void;
  state(): NativeState;
  onTabOut(listener: (direction: "next" | "previous") => void): void;
  onProcessFailure(listener: () => void): void;
  onDiagnostic(listener: (diagnostic: ReferenceBrowserDiagnostic) => void): void;
  close(): boolean;
  waitForProcessExit(timeoutMs: number): Promise<boolean>;
}

interface NativeAddon {
  runtimeVersion(): string | null;
  WebView2Host: new (parentHandle: Buffer, profilePath: string) => NativeWebView;
}

interface CanonicalContext {
  projectFilePath: string;
  projectVersion: string;
  requestId: string;
}

interface PhysicalBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface CaptureImage {
  isEmpty(): boolean;
  getSize(scaleFactor?: number): { width: number; height: number };
  crop(rect: PhysicalBounds): CaptureImage;
  toPNG(): Uint8Array;
}

interface BrowserSession {
  browserId: string;
  window: ReferenceBrowserWindow;
  owner: CanonicalContext;
  ownerGeneration: number;
  navigationGeneration: 1;
  host: NativeWebView | null;
  profilePath: string | null;
  profileAllocation: Promise<void> | null;
  profileAllocationUncertain: boolean;
  generation: number;
  lastLayoutSequence: number;
  bounds: PhysicalBounds;
  scaleFactor: number | null;
  visible: boolean;
  closed: boolean;
  closePromise: Promise<ReferenceBrowserCloseResult> | null;
  onWindowClosed: () => void;
}

export interface ReferenceBrowserControllerOptions {
  tempDirectory: string;
  fixtures: ReadonlyMap<ReferenceBrowserFixtureId, string>;
  getContext(window: ReferenceBrowserWindow): ReferenceBrowserContext | null;
  getScaleFactor(window: ReferenceBrowserWindow, layout: ReferenceBrowserLayout): number;
  createProfile?(tempRoot: string, prefix: string): Promise<string>;
  removeProfile?(profilePath: string): Promise<void>;
  loadNativeAddon?: () => NativeAddon;
  createCaptureImage?(png: Uint8Array): CaptureImage;
  now?: () => number;
  onCleanupPending?(): void;
  onCloseResult?(result: ReferenceBrowserCloseResult): void;
  onDiagnostic?(diagnostic: ReferenceBrowserDiagnostic): void;
}

export class ReferenceBrowserController {
  private readonly sessions = new Map<string, BrowserSession>();
  private readonly windows = new Map<number, string>();
  private readonly closeResults = new Map<string, Promise<ReferenceBrowserCloseResult>>();
  private readonly tabOutListeners = new Set<
    (window: ReferenceBrowserWindow, event: ReferenceBrowserTabOut) => void
  >();
  private generation = 0;

  constructor(private readonly options: ReferenceBrowserControllerOptions) {}

  onTabOut(
    listener: (window: ReferenceBrowserWindow, event: ReferenceBrowserTabOut) => void
  ): () => void {
    this.tabOutListeners.add(listener);
    return () => this.tabOutListeners.delete(listener);
  }

  async open(
    window: ReferenceBrowserWindow,
    fixtureId: ReferenceBrowserFixtureId
  ): Promise<ReferenceBrowserOpenResult> {
    const html = this.options.fixtures.get(fixtureId);
    if (!html) throw new Error("This browser fixture is not registered.");
    if (process.platform !== "win32") {
      return { kind: "unavailable", reason: "unsupported-platform" };
    }

    const owner = canonicalContext(this.options.getContext(window));
    if (!owner) throw new Error("Open a project before opening the fixture browser.");
    if (this.windows.has(window.id)) {
      throw new Error("Close the current fixture browser before opening another.");
    }

    let addon: NativeAddon;
    try {
      addon = (this.options.loadNativeAddon ?? loadNativeAddon)();
    } catch {
      return { kind: "unavailable", reason: "native-addon-missing" };
    }
    try {
      if (!addon.runtimeVersion()) {
        return { kind: "unavailable", reason: "runtime-missing" };
      }
    } catch {
      return { kind: "unavailable", reason: "runtime-missing" };
    }

    const browserId = randomUUID();
    const session: BrowserSession = {
      browserId,
      window,
      owner,
      ownerGeneration: ++this.generation,
      navigationGeneration: 1,
      host: null,
      profilePath: null,
      profileAllocation: null,
      profileAllocationUncertain: false,
      generation: this.generation,
      lastLayoutSequence: 0,
      bounds: { x: 0, y: 0, width: 0, height: 0 },
      scaleFactor: null,
      visible: false,
      closed: false,
      closePromise: null,
      onWindowClosed: () => {
        void this.closeSession(session);
      }
    };
    this.sessions.set(browserId, session);
    this.windows.set(window.id, browserId);
    window.once("closed", session.onWindowClosed);

    try {
      const tempRoot = path.resolve(this.options.tempDirectory);
      const profileAllocation = (async () => {
        const profilePath = await (this.options.createProfile ?? createProfile)(
          tempRoot,
          "demo-creator-reference-browser-"
        );
        if (!isPathInside(tempRoot, profilePath) ||
            pathsOverlap(path.dirname(owner.projectFilePath), profilePath)) {
          session.profileAllocationUncertain = true;
          throw new Error("The temporary browser profile is not isolated.");
        }
        session.profilePath = profilePath;
      })();
      session.profileAllocation = profileAllocation;
      await profileAllocation;
      if (session.profileAllocation === profileAllocation) session.profileAllocation = null;
      this.assertCurrent(session);
      const profilePath = session.profilePath;
      if (!profilePath) throw new Error("The temporary browser profile is unavailable.");
      const parentHandle = window.getNativeWindowHandle();
      if (!Buffer.isBuffer(parentHandle) || parentHandle.length < 8) {
        throw new Error("The native window handle is not available.");
      }
      session.host = new addon.WebView2Host(parentHandle, profilePath);
      session.host.onTabOut((direction) => {
        if (this.isCurrent(session)) {
          for (const listener of this.tabOutListeners) {
            listener(window, { browserId, direction });
          }
        }
      });
      session.host.onProcessFailure(() => {
        setImmediate(() => {
          if (this.isCurrent(session)) void this.closeSession(session);
        });
      });
      session.host.onDiagnostic((diagnostic) => {
        try {
          this.options.onDiagnostic?.(diagnostic);
        } catch {
          try {
            console.error("[reference-browser] diagnostic-observer-failed");
          } catch {
            // Observer and logger failures must not interrupt native cleanup.
          }
        }
      });

      await withDeadline(session.host.init(), operationDeadlineMs, "Browser initialization timed out.");
      this.assertCurrent(session);
      assertNativeReady(session.host.state());

      await withDeadline(
        session.host.loadFixture(html),
        operationDeadlineMs,
        "Fixture loading timed out."
      );
      this.assertCurrent(session);
      assertNativeReady(session.host.state());
      if (!session.host.setVisible(false)) {
        throw new Error("The native browser could not be hidden.");
      }

      return {
        kind: "ready",
        browserId,
        state: this.toState(session)
      };
    } catch (error) {
      const stillCurrent = this.isCurrent(session);
      const closeResult = await this.closeSession(session);
      if (closeResult.kind === "cleanup-pending") {
        return { kind: "unavailable", reason: "initialization-failed" };
      }
      if (!stillCurrent && error instanceof Error && error.message === "The browser owner changed.") {
        throw error;
      }
      return { kind: "unavailable", reason: "initialization-failed" };
    }
  }

  async layout(
    window: ReferenceBrowserWindow,
    browserId: string,
    layout: ReferenceBrowserLayout
  ): Promise<void> {
    const session = this.requireSession(window, browserId);
    this.assertCurrent(session);
    validateLayout(layout);
    if (layout.sequence <= session.lastLayoutSequence) {
      throw new Error("The browser layout sequence is stale.");
    }
    const [contentWidth, contentHeight] = window.getContentSize();
    const scaleFactor = this.options.getScaleFactor(window, layout);
    const bounds = toPhysicalBounds(layout, contentWidth, contentHeight,
      scaleFactor);
    const host = requireHost(session);
    if (!host.setBounds(bounds.x, bounds.y, bounds.width, bounds.height)) {
      if (host.setVisible(false)) session.visible = false;
      throw new Error("The native browser layout failed.");
    }
    if (!host.setVisible(bounds.width > 0 && bounds.height > 0)) {
      if (host.setVisible(false)) session.visible = false;
      throw new Error("The native browser visibility update failed.");
    }
    session.lastLayoutSequence = layout.sequence;
    session.bounds = bounds;
    session.scaleFactor = scaleFactor;
    session.visible = bounds.width > 0 && bounds.height > 0;
  }

  async focus(window: ReferenceBrowserWindow, browserId: string): Promise<void> {
    const session = this.requireSession(window, browserId);
    this.assertCurrent(session);
    if (!session.visible || !requireHost(session).focus()) {
      throw new Error("The fixture browser cannot receive focus.");
    }
  }

  async hideForOverlay(window: ReferenceBrowserWindow, browserId: string): Promise<boolean> {
    const session = this.requireSession(window, browserId);
    this.assertCurrent(session);
    const host = requireHost(session);
    const hidden = host.setVisible(false);
    const released = host.releaseFocus();
    if (hidden) session.visible = false;
    return hidden && released;
  }

  async captureLocal(
    window: ReferenceBrowserWindow,
    browserId: string
  ): Promise<ReferenceBrowserCapture> {
    const session = this.requireSession(window, browserId);
    this.assertCurrent(session);
    if (!session.visible || session.bounds.width < 1 || session.bounds.height < 1) {
      throw new Error("Show the fixture browser before capturing it.");
    }
    const generation = session.generation;
    const host = requireHost(session);
    let pending: Promise<Uint8Array>;
    try {
      pending = host.captureLocal();
    } catch (error) {
      void this.closeSession(session);
      throw error;
    }
    pending.then((bytes) => {
      if (session.closed || session.generation !== generation) bytes.fill(0);
    }, () => undefined);

    let capturedBytes: Uint8Array | undefined;
    let normalizedBytes: Uint8Array | undefined;
    try {
      const png = await withDeadline(pending, operationDeadlineMs, "Browser capture timed out.");
      capturedBytes = png;
      this.assertGeneration(session, generation);
      if (png.byteLength > captureLimitBytes) {
        throw new Error("The browser capture exceeds the 8 MiB limit.");
      }
      const dimensions = readPngDimensions(png);
      let outputPng = png;
      if (dimensions.width !== session.bounds.width || dimensions.height !== session.bounds.height) {
        const scaleFactor = session.scaleFactor;
        const canCropQuantizationExcess = scaleFactor !== null &&
          Number.isFinite(scaleFactor) &&
          scaleFactor >= 0.5 &&
          scaleFactor <= 4 &&
          // Only the observed two-axis rounding case is accepted.
          dimensions.width > session.bounds.width &&
          dimensions.height > session.bounds.height &&
          dimensions.width <= Math.ceil(Math.ceil(session.bounds.width / scaleFactor) * scaleFactor) &&
          dimensions.height <= Math.ceil(Math.ceil(session.bounds.height / scaleFactor) * scaleFactor);
        if (!canCropQuantizationExcess) {
          host.reportCaptureViewportMismatch(
            session.bounds.width,
            session.bounds.height,
            dimensions.width,
            dimensions.height,
            scaleFactor
          );
          throw new Error("The captured image does not match the browser viewport.");
        }
        normalizedBytes = cropPngToViewport(
          png,
          dimensions,
          session.bounds,
          this.options.createCaptureImage ?? createNativeCaptureImage
        );
        outputPng = normalizedBytes;
        if (outputPng.buffer !== png.buffer) png.fill(0);
      }
      if (outputPng.byteLength > captureLimitBytes) {
        throw new Error("The browser capture exceeds the 8 MiB limit.");
      }
      const finalDimensions = outputPng === png ? dimensions : readPngDimensions(outputPng);
      if (finalDimensions.width !== session.bounds.width ||
          finalDimensions.height !== session.bounds.height) {
        host.reportCaptureViewportMismatch(
          session.bounds.width,
          session.bounds.height,
          finalDimensions.width,
          finalDimensions.height,
          session.scaleFactor
        );
        throw new Error("The captured image does not match the browser viewport.");
      }
      this.assertGeneration(session, generation);
      return {
        kind: "local-only",
        captureId: randomUUID(),
        browserId: session.browserId,
        png: outputPng,
        pixelWidth: finalDimensions.width,
        pixelHeight: finalDimensions.height,
        capturedAt: new Date((this.options.now ?? Date.now)()).toISOString(),
        sha256: createHash("sha256").update(outputPng).digest("hex"),
        ownerGeneration: session.ownerGeneration,
        navigationGeneration: session.navigationGeneration,
        supplyState: "unreviewed",
        maySend: false
      };
    } catch (error) {
      capturedBytes?.fill(0);
      if (normalizedBytes && normalizedBytes.buffer !== capturedBytes?.buffer) {
        normalizedBytes.fill(0);
      }
      let processFailed = false;
      try {
        processFailed = session.host?.state().processFailed ?? false;
      } catch {
        processFailed = true;
      }
      if (isDeadlineError(error) || processFailed) {
        void this.closeSession(session);
      }
      throw error;
    }
  }

  async cancel(window: ReferenceBrowserWindow, browserId: string): Promise<ReferenceBrowserCloseResult> {
    const session = this.sessions.get(browserId);
    if (!session) return this.closeResults.get(browserId)
      ? await this.closeResults.get(browserId)!
      : { kind: "closed" };
    if (session.window !== window) throw new Error("This browser belongs to another window.");
    return this.closeSession(session);
  }

  async close(window: ReferenceBrowserWindow, browserId: string): Promise<ReferenceBrowserCloseResult> {
    return this.cancel(window, browserId);
  }

  async state(window: ReferenceBrowserWindow, browserId: string): Promise<ReferenceBrowserState> {
    const session = this.requireSession(window, browserId);
    this.assertCurrent(session);
    assertNativeReady(requireHost(session).state());
    return this.toState(session);
  }

  invalidate(window: ReferenceBrowserWindow): void {
    const browserId = this.windows.get(window.id);
    const session = browserId ? this.sessions.get(browserId) : undefined;
    if (session) void this.closeSession(session);
  }

  private requireSession(window: ReferenceBrowserWindow, browserId: string): BrowserSession {
    const session = this.sessions.get(browserId);
    if (!session || session.window !== window || session.closed) {
      throw new Error("This fixture browser is not available to this window.");
    }
    return session;
  }

  private assertCurrent(session: BrowserSession): void {
    if (!this.isCurrent(session)) {
      void this.closeSession(session);
      throw new Error("The browser owner changed.");
    }
    if (session.host) {
      try {
        assertNativeReady(session.host.state());
      } catch (error) {
        void this.closeSession(session);
        throw error;
      }
    }
  }

  private assertGeneration(session: BrowserSession, generation: number): void {
    if (session.closed || session.generation !== generation || !this.isCurrent(session)) {
      void this.closeSession(session);
      throw new Error("The browser operation was cancelled.");
    }
    try {
      assertNativeReady(requireHost(session).state());
    } catch (error) {
      void this.closeSession(session);
      throw error;
    }
  }

  private isCurrent(session: BrowserSession): boolean {
    if (session.closed || this.sessions.get(session.browserId) !== session) return false;
    try {
      return sameContext(session.owner, canonicalContext(this.options.getContext(session.window)));
    } catch {
      return false;
    }
  }

  private toState(session: BrowserSession): ReferenceBrowserState {
    return {
      kind: "ready",
      browserId: session.browserId,
      ownerGeneration: session.ownerGeneration,
      navigationGeneration: session.navigationGeneration,
      visible: session.visible,
      supplyState: "unreviewed",
      maySend: false
    };
  }

  private closeSession(session: BrowserSession): Promise<ReferenceBrowserCloseResult> {
    if (session.closePromise) return session.closePromise;
    session.closed = true;
    session.generation++;
    this.sessions.delete(session.browserId);
    if (this.windows.get(session.window.id) === session.browserId) {
      this.windows.delete(session.window.id);
    }
    session.window.removeListener("closed", session.onWindowClosed);

    const closing = this.finishClose(session).then((result) => {
      try {
        this.options.onCloseResult?.(result);
      } catch {
        try {
          console.error("[reference-browser] close-observer-failed");
        } catch {
          // A reporting failure must not change the completed close result.
        }
      }
      return result;
    });
    session.closePromise = closing;
    this.closeResults.set(session.browserId, closing);
    while (this.closeResults.size > maxRecentCloseResults) {
      const oldest = this.closeResults.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.closeResults.delete(oldest);
    }
    return closing;
  }

  private async finishClose(session: BrowserSession): Promise<ReferenceBrowserCloseResult> {
    if (session.profileAllocation) {
      try {
        await session.profileAllocation;
      } catch {
        // The allocation result records whether an unknown path must be retained.
      }
    }
    if (session.profileAllocationUncertain) return this.cleanupPending();

    const host = session.host;
    let closeAcknowledged = host === null;
    if (host) {
      try { host.setVisible(false); } catch { /* Continue safe teardown. */ }
      try { host.releaseFocus(); } catch { /* Continue safe teardown. */ }
      try { closeAcknowledged = host.close(); } catch { /* Keep the profile if close is uncertain. */ }
    }

    let processExited = host === null;
    if (host && closeAcknowledged) {
      try {
        processExited = await withDeadline(
          host.waitForProcessExit(processExitDeadlineMs),
          processExitDeadlineMs,
          "The browser process did not exit in time."
        );
      } catch {
        processExited = false;
      }
    }

    if (session.profilePath && processExited) {
      try {
        await (this.options.removeProfile ?? removeProfile)(session.profilePath);
        session.profilePath = null;
      } catch {
        return this.cleanupPending();
      }
    }
    return processExited && closeAcknowledged
      ? { kind: "closed" }
      : this.cleanupPending();
  }

  private cleanupPending(): ReferenceBrowserCloseResult {
    try {
      (this.options.onCleanupPending ?? (() => {
        console.warn("The fixture browser profile cleanup is pending.");
      }))();
    } catch {
      // Cleanup status must remain available even if its reporter fails.
    }
    return { kind: "cleanup-pending" };
  }
}

function createProfile(tempRoot: string, prefix: string): Promise<string> {
  return mkdtemp(path.join(tempRoot, prefix));
}

function removeProfile(profilePath: string): Promise<void> {
  return rm(profilePath, { recursive: true, force: false });
}

function loadNativeAddon(): NativeAddon {
  if (process.platform !== "win32") throw new Error("Unsupported platform.");
  const addonPath = path.resolve(
    __dirname,
    "../../native/webview2-host/build/Release/webview2_host.node"
  );
  return requireFromMain(addonPath) as NativeAddon;
}

function canonicalContext(context: ReferenceBrowserContext | null): CanonicalContext | null {
  if (!context ||
      typeof context.projectFilePath !== "string" ||
      !path.isAbsolute(context.projectFilePath) ||
      path.basename(context.projectFilePath).toLowerCase() !== "demo.yaml" ||
      typeof context.projectVersion !== "string" ||
      context.projectVersion.length === 0 ||
      typeof context.requestId !== "string" ||
      context.requestId.length === 0) {
    return null;
  }
  const projectFilePath = path.resolve(context.projectFilePath);
  return {
    projectFilePath: process.platform === "win32" ? projectFilePath.toLowerCase() : projectFilePath,
    projectVersion: context.projectVersion,
    requestId: context.requestId
  };
}

function sameContext(left: CanonicalContext, right: CanonicalContext | null): boolean {
  return Boolean(right &&
    left.projectFilePath === right.projectFilePath &&
    left.projectVersion === right.projectVersion &&
    left.requestId === right.requestId);
}

function isPathInside(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate);
  return relative !== "" && relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function pathsOverlap(left: string, right: string): boolean {
  const resolvedLeft = path.resolve(left);
  const resolvedRight = path.resolve(right);
  const normalize = process.platform === "win32"
    ? (value: string) => value.toLowerCase()
    : (value: string) => value;
  return normalize(resolvedLeft) === normalize(resolvedRight) ||
    isPathInside(resolvedLeft, resolvedRight) ||
    isPathInside(resolvedRight, resolvedLeft);
}

function validateLayout(layout: ReferenceBrowserLayout): void {
  const values = [layout.x, layout.y, layout.width, layout.height];
  if (!values.every(Number.isFinite) ||
      Math.abs(layout.x) > 32_768 ||
      Math.abs(layout.y) > 32_768 ||
      layout.width < 0 ||
      layout.height < 0 ||
      layout.width > 32_768 ||
      layout.height > 32_768 ||
      !Number.isSafeInteger(layout.sequence) ||
      layout.sequence < 1) {
    throw new Error("The browser layout is invalid.");
  }
}

function toPhysicalBounds(
  layout: ReferenceBrowserLayout,
  contentWidth: number,
  contentHeight: number,
  scaleFactor: number
): PhysicalBounds {
  if (!Number.isFinite(contentWidth) || !Number.isFinite(contentHeight) ||
      contentWidth < 0 || contentHeight < 0 ||
      !Number.isFinite(scaleFactor) || scaleFactor < 0.5 || scaleFactor > 4) {
    throw new Error("The browser window layout is unavailable.");
  }
  const left = Math.max(0, layout.x);
  const top = Math.max(0, layout.y);
  const right = Math.min(contentWidth, layout.x + layout.width);
  const bottom = Math.min(contentHeight, layout.y + layout.height);
  if (right <= left || bottom <= top) return { x: 0, y: 0, width: 0, height: 0 };
  const x = Math.floor(left * scaleFactor);
  const y = Math.floor(top * scaleFactor);
  const endX = Math.ceil(right * scaleFactor);
  const endY = Math.ceil(bottom * scaleFactor);
  return { x, y, width: endX - x, height: endY - y };
}

function requireHost(session: BrowserSession): NativeWebView {
  if (!session.host) throw new Error("The fixture browser is not ready.");
  return session.host;
}

function createNativeCaptureImage(png: Uint8Array): CaptureImage {
  const { nativeImage } = requireFromMain("electron") as typeof import("electron");
  return nativeImage.createFromBuffer(
    Buffer.from(png.buffer, png.byteOffset, png.byteLength),
    { scaleFactor: 1 }
  );
}

function cropPngToViewport(
  png: Uint8Array,
  sourceDimensions: { width: number; height: number },
  bounds: PhysicalBounds,
  createImage: (png: Uint8Array) => CaptureImage
): Uint8Array {
  try {
    const image = createImage(png);
    if (image.isEmpty()) throw new Error();
    const sourceSize = image.getSize(1);
    if (!Number.isSafeInteger(sourceSize.width) ||
        !Number.isSafeInteger(sourceSize.height) ||
        sourceSize.width !== sourceDimensions.width ||
        sourceSize.height !== sourceDimensions.height) {
      throw new Error();
    }
    const cropped = image.crop({ x: 0, y: 0, width: bounds.width, height: bounds.height });
    if (cropped.isEmpty()) throw new Error();
    const croppedSize = cropped.getSize(1);
    if (!Number.isSafeInteger(croppedSize.width) ||
        !Number.isSafeInteger(croppedSize.height) ||
        croppedSize.width !== bounds.width ||
        croppedSize.height !== bounds.height) {
      throw new Error();
    }
    const encoded = cropped.toPNG();
    return new Uint8Array(encoded.buffer, encoded.byteOffset, encoded.byteLength);
  } catch {
    throw new Error("The browser capture could not be normalized.");
  }
}

function assertNativeReady(state: NativeState): void {
  if (!state.ready || state.processFailed) {
    throw new Error("The fixture browser is not available.");
  }
}

function readPngDimensions(bytes: Uint8Array): { width: number; height: number } {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.byteLength < 24 ||
      !signature.every((value, index) => bytes[index] === value) ||
      String.fromCharCode(...bytes.slice(12, 16)) !== "IHDR") {
    throw new Error("The browser returned an invalid PNG.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (width < 1 || height < 1 || width > 32_768 || height > 32_768) {
    throw new Error("The browser returned invalid PNG dimensions.");
  }
  return { width, height };
}

function withDeadline<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new DeadlineError(message)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        setImmediate(() => resolve(value));
      },
      (error: unknown) => {
        clearTimeout(timer);
        setImmediate(() => reject(error));
      }
    );
  });
}

class DeadlineError extends Error {}

function isDeadlineError(error: unknown): boolean {
  return error instanceof DeadlineError;
}
