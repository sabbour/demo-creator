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

function fixtureTaskIdentity(
  task: ReferenceBrowserFixtureTaskBinding
): Pick<
  ReferenceBrowserFixtureTaskBinding,
  "taskId" | "taskGeneration" | "sessionId" | "sessionGeneration"
> {
  return {
    taskId: task.taskId,
    taskGeneration: task.taskGeneration,
    sessionId: task.sessionId,
    sessionGeneration: task.sessionGeneration
  };
}

function matchesFixtureTaskIdentity(
  task: ReferenceBrowserFixtureTaskBinding,
  identity: BrowserSession["taskIdentity"]
): boolean {
  return identity !== null &&
    task.taskId === identity.taskId &&
    task.taskGeneration === identity.taskGeneration &&
    task.sessionId === identity.sessionId &&
    task.sessionGeneration === identity.sessionGeneration;
}

export interface ReferenceBrowserWindow extends BrowserWindow {
  getNativeWindowHandle(): Buffer;
  getContentSize(): [number, number];
}

export interface ReferenceBrowserDiagnostic {
  phase: "open" | "init" | "load" | "capture" | "input-gate";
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
  inputGateReady: boolean;
  manualInputEnabled: boolean;
}

interface NativeWebView {
  init(): Promise<NativeState>;
  loadFixture(html: string): Promise<void>;
  setBounds(x: number, y: number, width: number, height: number): boolean;
  setVisible(visible: boolean): boolean;
  setManualInput(enabled: boolean): boolean;
  focus(): boolean;
  releaseFocus(): boolean;
  captureLocal(): Promise<Uint8Array>;
  fixtureDebugIdentity?(): Promise<ReferenceBrowserFixtureDebugIdentity>;
  fixtureDebugListenerStatus?(): "owned" | "absent" | "foreign" | "unknown";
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
  WebView2Host: new (
    parentHandle: Buffer,
    profilePath: string,
    options?: { fixtureDebugging: { port: number } }
  ) => NativeWebView;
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

export interface ReferenceBrowserFixtureDebugIdentity {
  processId: number;
  targetId: string;
}

export type ReferenceBrowserFixtureDebugListenerStatus =
  | "owned"
  | "absent"
  | "foreign"
  | "unknown";

export interface ReferenceBrowserFixtureDriverBinding {
  port: number;
  processId: number;
  targetId: string;
  getNativeIdentity(): Promise<ReferenceBrowserFixtureDebugIdentity>;
  getListenerStatus(): ReferenceBrowserFixtureDebugListenerStatus;
  isCurrent(): boolean;
  onInvalid(): void;
}

export interface ReferenceBrowserFixtureObservationDriver {
  pause(): void;
  drain(): Promise<void>;
  resume(): void;
  observe(): Promise<Uint8Array>;
  observeCurrentViewport(): Promise<Uint8Array>;
  close(): Promise<void>;
}

export interface ReferenceBrowserFixtureTaskBinding {
  taskId: string;
  taskGeneration: number;
  sessionId: string;
  sessionGeneration: number;
  isCurrent(): boolean;
  reevaluateCurrentViewport(png: Uint8Array): Promise<"ready" | "no-longer-valid">;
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
  controlState: "agent" | "taking-over" | "manual" | "returning" | "stopped";
  controlEpoch: number;
  driver: ReferenceBrowserFixtureObservationDriver | null;
  driverCreation: Promise<ReferenceBrowserFixtureObservationDriver> | null;
  driverClosePromise: Promise<void> | null;
  task: ReferenceBrowserFixtureTaskBinding | null;
  taskIdentity: Pick<
    ReferenceBrowserFixtureTaskBinding,
    "taskId" | "taskGeneration" | "sessionId" | "sessionGeneration"
  > | null;
  driverKind: "none" | "synthetic-fixture";
  overlayHidden: boolean;
  overlayLatchHeld: boolean;
  overlayTransition: boolean;
  overlayEpoch: number;
  driverPausedForOverlay: boolean;
  pendingCaptures: Set<Promise<ReferenceBrowserCapture>>;
  inputGateEstablished: boolean;
  closed: boolean;
  closeReason: "cancelled" | "context-changed" | "task-ended" | "operation-failed";
  closePromise: Promise<ReferenceBrowserCloseResult> | null;
  onWindowClosed: () => void;
}

export interface ReferenceBrowserControllerOptions {
  tempDirectory: string;
  fixtures: ReadonlyMap<ReferenceBrowserFixtureId, string>;
  getContext(window: ReferenceBrowserWindow): ReferenceBrowserContext | null;
  getScaleFactor(window: ReferenceBrowserWindow, layout: ReferenceBrowserLayout): number;
  fixtureDebugging?: { port: number };
  fixtureTask?: ReferenceBrowserFixtureTaskBinding;
  createFixtureObservationDriver?(
    binding: ReferenceBrowserFixtureDriverBinding
  ): Promise<ReferenceBrowserFixtureObservationDriver>;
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
  private readonly terminalStates = new Map<string, {
    windowId: number;
    state: ReferenceBrowserState;
  }>();
  private readonly stateChangedListeners = new Set<
    (window: ReferenceBrowserWindow, state: ReferenceBrowserState) => void
  >();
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

  onStateChanged(
    listener: (window: ReferenceBrowserWindow, state: ReferenceBrowserState) => void
  ): () => void {
    this.stateChangedListeners.add(listener);
    return () => this.stateChangedListeners.delete(listener);
  }

  async open(
    window: ReferenceBrowserWindow,
    fixtureId: ReferenceBrowserFixtureId
  ): Promise<ReferenceBrowserOpenResult> {
    const html = this.options.fixtures.get(fixtureId);
    if (!html) throw new Error("This browser fixture is not registered.");
    const fixtureDebugging = validateFixtureDebugging(this.options.fixtureDebugging);
    if (fixtureDebugging &&
        (!this.options.fixtureTask || !this.options.createFixtureObservationDriver)) {
      return { kind: "unavailable", reason: "observation-driver-unavailable" };
    }
    if (fixtureDebugging && !isValidFixtureTask(this.options.fixtureTask)) {
      return { kind: "unavailable", reason: "observation-driver-unavailable" };
    }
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
      controlState: "manual",
      controlEpoch: 0,
      driver: null,
      driverCreation: null,
      driverClosePromise: null,
      task: null,
      taskIdentity: null,
      driverKind: "none",
      overlayHidden: false,
      overlayLatchHeld: false,
      overlayTransition: false,
      overlayEpoch: 0,
      driverPausedForOverlay: false,
      pendingCaptures: new Set(),
      inputGateEstablished: false,
      closed: false,
      closeReason: "cancelled",
      closePromise: null,
      onWindowClosed: () => {
        void this.closeSession(session);
      }
    };
    this.sessions.set(browserId, session);
    this.windows.set(window.id, browserId);
    window.once("closed", session.onWindowClosed);

    let openStep: "profile" | "construct" | "init" | "load" | "hide" |
      "gate-off" | "gate-state" | "gate-on" | "driver" | "ready" = "profile";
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
      openStep = "construct";
      const parentHandle = window.getNativeWindowHandle();
      if (!Buffer.isBuffer(parentHandle) || parentHandle.length < 8) {
        throw new Error("The native window handle is not available.");
      }
      session.host = fixtureDebugging
        ? new addon.WebView2Host(parentHandle, profilePath, { fixtureDebugging })
        : new addon.WebView2Host(parentHandle, profilePath);
      session.host.onTabOut((direction) => {
        if (this.isCurrent(session)) {
          for (const listener of this.tabOutListeners) {
            listener(window, { browserId, direction });
          }
        }
      });
      session.host.onProcessFailure(() => {
        setImmediate(() => {
          if (this.isCurrent(session)) void this.closeSession(session, "operation-failed");
        });
      });
      session.host.onDiagnostic((diagnostic) => this.reportDiagnostic(diagnostic));

      openStep = "init";
      await withDeadline(session.host.init(), operationDeadlineMs, "Browser initialization timed out.");
      this.assertCurrent(session);
      assertNativeReady(session.host.state());

      openStep = "load";
      await withDeadline(
        session.host.loadFixture(html),
        operationDeadlineMs,
        "Fixture loading timed out."
      );
      this.assertCurrent(session);
      assertNativeReady(session.host.state());
      openStep = "hide";
      if (!session.host.setVisible(false)) {
        throw new Error("The native browser could not be hidden.");
      }
      openStep = "gate-off";
      if (!session.host.setManualInput(false)) {
        throw new Error("The native browser input gate is unavailable.");
      }
      openStep = "gate-state";
      const inputState = session.host.state();
      if (inputState.manualInputEnabled || !inputState.inputGateReady) {
        throw new Error("The native browser input gate is unavailable.");
      }
      session.inputGateEstablished = true;

      if (fixtureDebugging) {
        openStep = "driver";
        const host = requireHost(session);
        const identity = await withDeadline(
          requireFixtureDebugIdentity(host)(),
          operationDeadlineMs,
          "The fixture observation identity timed out."
        );
        if (!isValidFixtureDebugIdentity(identity) ||
            requireFixtureDebugListenerStatus(host)() !== "owned") {
          throw new FixtureDriverUnavailableError();
        }
        session.task = this.options.fixtureTask!;
        session.taskIdentity = fixtureTaskIdentity(session.task);
        const driverBinding: ReferenceBrowserFixtureDriverBinding = {
          port: fixtureDebugging.port,
          processId: identity.processId,
          targetId: identity.targetId,
          getNativeIdentity: () => requireFixtureDebugIdentity(host)(),
          getListenerStatus: () => requireFixtureDebugListenerStatus(host)(),
          isCurrent: () => this.isCurrent(session),
          onInvalid: () => { void this.closeSession(session, "operation-failed"); }
        };
        const driverCreation = this.options.createFixtureObservationDriver!(driverBinding);
        session.driverCreation = driverCreation;
        void driverCreation.then((driver) => {
          if (session.closed) {
            session.driver = driver;
            void this.closeFixtureDriver(session, driver).catch(() => undefined);
          }
        }, () => {
          if (session.driverCreation === driverCreation) session.driverCreation = null;
        });
        session.driver = await withDeadline(
          driverCreation,
          operationDeadlineMs,
          "The fixture observation connection timed out."
        );
        if (session.driverCreation === driverCreation) session.driverCreation = null;
        this.assertCurrent(session);
        await this.assertFixtureDriverBinding(session, identity);
        session.driverKind = "synthetic-fixture";
        session.controlState = "agent";
        session.driver.resume();
      } else {
        openStep = "gate-on";
        if (!session.host.setManualInput(true) ||
            !session.host.state().manualInputEnabled) {
          throw new Error("The native browser input gate is unavailable.");
        }
        session.controlState = "manual";
      }

      openStep = "ready";
      this.emitState(session);
      return {
        kind: "ready",
        browserId,
        state: this.toState(session)
      };
    } catch (error) {
      const stillCurrent = this.isCurrent(session);
      const driverUnavailable = error instanceof FixtureDriverUnavailableError;
      this.reportDiagnostic({ phase: "open", step: openStep, hresult: null });
      const closeResult = await this.closeSession(session,
        stillCurrent ? "operation-failed" : this.bindingFailureReason(session) ?? "operation-failed");
      if (closeResult.kind === "cleanup-pending") {
        return {
          kind: "unavailable",
          reason: driverUnavailable ? "observation-driver-unavailable" : "initialization-failed"
        };
      }
      if (!stillCurrent && error instanceof Error && error.message === "The browser owner changed.") {
        throw error;
      }
      return {
        kind: "unavailable",
        reason: driverUnavailable ? "observation-driver-unavailable" : "initialization-failed"
      };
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
    if (session.overlayTransition) {
      throw new Error("The browser overlay transition is in progress.");
    }
    if (layout.overlayEpoch !== session.overlayEpoch) {
      throw new Error("The browser layout overlay epoch is stale.");
    }
    if (layout.sequence <= session.lastLayoutSequence) {
      throw new Error("The browser layout sequence is stale.");
    }
    const [contentWidth, contentHeight] = window.getContentSize();
    const scaleFactor = this.options.getScaleFactor(window, layout);
    const bounds = toPhysicalBounds(layout, contentWidth, contentHeight,
      scaleFactor);
    const host = requireHost(session);
    const shouldShow = bounds.width > 0 && bounds.height > 0 &&
      !session.overlayLatchHeld && !session.overlayHidden;
    if (!shouldShow && session.controlState === "manual" &&
        host.state().manualInputEnabled && !host.setManualInput(false)) {
      await this.closeSession(session, "operation-failed");
      throw new Error("The native browser input gate could not be closed.");
    }
    if (!host.setBounds(bounds.x, bounds.y, bounds.width, bounds.height)) {
      if (host.setVisible(false)) session.visible = false;
      void this.closeSession(session, "operation-failed");
      throw new Error("The native browser layout failed.");
    }
    if (shouldShow && session.controlState === "manual" &&
        !host.state().manualInputEnabled && !host.setManualInput(true)) {
      await this.closeSession(session, "operation-failed");
      throw new Error("The native browser input gate could not be opened.");
    }
    if (!host.setVisible(shouldShow)) {
      if (host.setVisible(false)) session.visible = false;
      void this.closeSession(session, "operation-failed");
      throw new Error("The native browser visibility update failed.");
    }
    if (!shouldShow && !host.releaseFocus()) {
      await this.closeSession(session, "operation-failed");
      throw new Error("The native browser focus could not be released.");
    }
    session.lastLayoutSequence = layout.sequence;
    session.bounds = bounds;
    session.scaleFactor = scaleFactor;
    session.visible = shouldShow;
    if (shouldShow && session.driverPausedForOverlay && session.driver &&
        session.controlState === "agent") {
      await this.assertFixtureDriverBinding(session);
      this.assertCurrent(session);
      if (!session.overlayLatchHeld &&
          !session.overlayHidden &&
          !session.overlayTransition &&
          session.visible &&
          session.overlayEpoch === layout.overlayEpoch &&
          session.lastLayoutSequence === layout.sequence) {
        session.driver.resume();
        session.driverPausedForOverlay = false;
      }
    }
    this.emitState(session);
  }

  async focus(window: ReferenceBrowserWindow, browserId: string): Promise<void> {
    const session = this.requireSession(window, browserId);
    this.assertCurrent(session);
    const host = requireHost(session);
    if (session.controlState !== "manual" || session.overlayLatchHeld || session.overlayHidden ||
        !session.visible || !host.state().manualInputEnabled || !host.focus()) {
      throw new Error("The fixture browser cannot receive focus.");
    }
  }

  async hideForOverlay(
    window: ReferenceBrowserWindow,
    browserId: string,
    expectedOverlayEpoch: number
  ): Promise<ReferenceBrowserState> {
    const session = this.requireSession(window, browserId);
    this.assertCurrent(session);
    if (!Number.isSafeInteger(expectedOverlayEpoch) ||
        expectedOverlayEpoch !== session.overlayEpoch ||
        session.overlayHidden ||
        session.overlayTransition) {
      throw new Error("The browser overlay request is stale.");
    }
    const generation = session.generation;
    session.overlayLatchHeld = true;
    session.overlayTransition = true;
    if (session.controlState === "taking-over") session.controlState = "agent";
    else if (session.controlState === "returning") session.controlState = "manual";
    session.driverPausedForOverlay = Boolean(session.driver);
    if (session.driver) session.driver.pause();

    const host = requireHost(session);
    let inputReleased = false;
    try {
      inputReleased = !host.state().manualInputEnabled || host.setManualInput(false);
    } catch {
      inputReleased = false;
    }
    if (!inputReleased) {
      await this.closeSession(session, "operation-failed");
      return this.terminalState(session);
    }

    try {
      await withDeadline(this.drainPendingCaptures(session), operationDeadlineMs,
        "The browser overlay handoff timed out.");
      if (session.driver) {
        await withDeadline(session.driver.drain(), operationDeadlineMs,
          "The browser overlay handoff timed out.");
      }
      this.assertTransitionCurrent(session, generation);
    } catch {
      await this.closeSession(session, "operation-failed");
      return this.terminalState(session);
    }

    const hidden = host.setVisible(false);
    const focusReleased = host.releaseFocus();
    if (!hidden || !focusReleased) {
      await this.closeSession(session, "operation-failed");
      return this.terminalState(session);
    }
    this.assertTransitionCurrent(session, generation);
    session.visible = false;
    session.overlayHidden = true;
    session.overlayEpoch++;
    session.overlayTransition = false;
    this.emitState(session);
    return this.toState(session);
  }

  async releaseOverlay(
    window: ReferenceBrowserWindow,
    browserId: string,
    expectedOverlayEpoch: number
  ): Promise<ReferenceBrowserState> {
    const session = this.requireSession(window, browserId);
    this.assertCurrent(session);
    if (!Number.isSafeInteger(expectedOverlayEpoch) ||
        expectedOverlayEpoch !== session.overlayEpoch ||
        !session.overlayHidden ||
        session.overlayTransition) {
      throw new Error("The browser overlay request is stale.");
    }
    session.overlayLatchHeld = false;
    session.overlayHidden = false;
    session.overlayEpoch++;
    this.emitState(session);
    return this.toState(session);
  }

  async captureLocal(
    window: ReferenceBrowserWindow,
    browserId: string
  ): Promise<ReferenceBrowserCapture> {
    const session = this.requireSession(window, browserId);
    this.assertCurrent(session);
    if (session.overlayLatchHeld || session.overlayHidden ||
        !session.visible || session.bounds.width < 1 || session.bounds.height < 1) {
      throw new Error("Show the fixture browser before capturing it.");
    }
    if (session.controlState !== "agent" && session.controlState !== "manual") {
      throw new Error("The fixture browser capture is not available during handoff.");
    }
    const generation = session.generation;
    const controlEpoch = session.controlEpoch;
    const overlayEpoch = session.overlayEpoch;
    const host = requireHost(session);
    const driver = session.driver && session.controlState === "agent" ? session.driver : null;
    let pending: Promise<Uint8Array>;
    try {
      pending = driver
        ? this.observeWithDriver(session, driver, generation, controlEpoch, overlayEpoch)
        : host.captureLocal();
    } catch (error) {
      void this.closeSession(session, "operation-failed");
      throw error;
    }
    const operation = this.captureToResult(
      session,
      pending,
      generation,
      controlEpoch,
      overlayEpoch,
      driver !== null
    );
    session.pendingCaptures.add(operation);
    try {
      return await operation;
    } finally {
      session.pendingCaptures.delete(operation);
    }
  }

  private async captureToResult(
    session: BrowserSession,
    pending: Promise<Uint8Array>,
    generation: number,
    controlEpoch: number,
    overlayEpoch: number,
    fromDriver: boolean
  ): Promise<ReferenceBrowserCapture> {
    const host = requireHost(session);
    pending.then((bytes) => {
      if (!this.isCaptureCurrent(session, generation, controlEpoch, overlayEpoch)) {
        bytes.fill(0);
      }
    }, () => undefined);

    let capturedBytes: Uint8Array | undefined;
    let normalizedBytes: Uint8Array | undefined;
    try {
      const png = await withDeadline(pending, operationDeadlineMs, "Browser capture timed out.");
      capturedBytes = png;
      this.assertCaptureCurrent(session, generation, controlEpoch, overlayEpoch);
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
      this.assertCaptureCurrent(session, generation, controlEpoch, overlayEpoch);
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
      if (isDeadlineError(error) || processFailed ||
          (fromDriver && this.isCaptureCurrent(session, generation, controlEpoch, overlayEpoch))) {
        void this.closeSession(session, "operation-failed");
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
    const session = this.sessions.get(browserId);
    if (!session) {
      const terminal = this.terminalStates.get(browserId);
      if (terminal?.windowId === window.id) return terminal.state;
      throw new Error("This fixture browser is not available to this window.");
    }
    if (session.window !== window || session.closed) {
      throw new Error("This fixture browser is not available to this window.");
    }
    this.assertCurrent(session);
    assertNativeReady(requireHost(session).state());
    return this.toState(session);
  }

  async takeOver(
    window: ReferenceBrowserWindow,
    browserId: string,
    expectedControlEpoch: number
  ): Promise<ReferenceBrowserState> {
    const session = this.requireSession(window, browserId);
    this.assertCurrent(session);
    if (!Number.isSafeInteger(expectedControlEpoch) ||
        expectedControlEpoch !== session.controlEpoch ||
        session.controlState !== "agent" ||
        !session.driver ||
        !session.task ||
        session.overlayLatchHeld ||
        session.overlayHidden ||
        !session.visible) {
      throw new Error("The browser handoff request is stale or unavailable.");
    }
    const generation = session.generation;
    const overlayEpoch = session.overlayEpoch;
    session.controlEpoch++;
    const epoch = session.controlEpoch;
    session.controlState = "taking-over";
    session.driver.pause();
    this.emitState(session);
    try {
      await withDeadline(session.driver.drain(), operationDeadlineMs,
        "The browser handoff timed out.");
      await withDeadline(this.drainPendingCaptures(session), operationDeadlineMs,
        "The browser handoff timed out.");
      this.assertTransitionCurrent(session, generation, epoch, "taking-over", overlayEpoch);
      await this.assertFixtureDriverBinding(session);
      this.assertTransitionCurrent(session, generation, epoch, "taking-over", overlayEpoch);
      const host = requireHost(session);
      if (!host.setManualInput(true) || !host.state().manualInputEnabled) {
        throw new Error("The native browser input gate could not be opened.");
      }
      this.assertTransitionCurrent(session, generation, epoch, "taking-over", overlayEpoch);
      session.controlState = "manual";
      this.emitState(session);
      return this.toState(session);
    } catch (error) {
      if (error instanceof OverlayTransitionSupersededError) return this.toState(session);
      await this.closeSession(session, "operation-failed");
      return this.terminalState(session);
    }
  }

  async giveControlBack(
    window: ReferenceBrowserWindow,
    browserId: string,
    expectedControlEpoch: number
  ): Promise<ReferenceBrowserState> {
    const session = this.requireSession(window, browserId);
    this.assertCurrent(session);
    if (!Number.isSafeInteger(expectedControlEpoch) ||
        expectedControlEpoch !== session.controlEpoch ||
        session.controlState !== "manual" ||
        !session.driver ||
        !session.task ||
        session.overlayLatchHeld ||
        session.overlayHidden ||
        !session.visible ||
        session.bounds.width < 1 ||
        session.bounds.height < 1) {
      throw new Error("The browser handoff request is stale or unavailable.");
    }
    const generation = session.generation;
    const overlayEpoch = session.overlayEpoch;
    session.controlEpoch++;
    const epoch = session.controlEpoch;
    session.controlState = "returning";
    this.emitState(session);
    let observation: Uint8Array | undefined;
    try {
      const host = requireHost(session);
      if (!host.releaseFocus()) {
        throw new Error("The native browser focus could not be released.");
      }
      if (!host.setManualInput(false) || host.state().manualInputEnabled) {
        throw new Error("The native browser input gate could not be closed.");
      }
      await withDeadline(this.drainPendingCaptures(session), operationDeadlineMs,
        "The browser handoff timed out.");
      this.assertTransitionCurrent(session, generation, epoch, "returning", overlayEpoch);
      await this.assertFixtureDriverBinding(session);
      this.assertTransitionCurrent(session, generation, epoch, "returning", overlayEpoch);
      observation = await withDeadline(
        session.driver.observeCurrentViewport(),
        operationDeadlineMs,
        "The current browser viewport timed out."
      );
      if (observation.byteLength > captureLimitBytes ||
          !matchesPngViewport(observation, session.bounds)) {
        throw new Error("The current browser viewport is invalid.");
      }
      this.assertTransitionCurrent(session, generation, epoch, "returning", overlayEpoch);
      const reevaluation = await withDeadline(
        session.task.reevaluateCurrentViewport(observation),
        operationDeadlineMs,
        "The fixture task reevaluation timed out."
      );
      this.assertTransitionCurrent(session, generation, epoch, "returning", overlayEpoch);
      await this.assertFixtureDriverBinding(session);
      this.assertTransitionCurrent(session, generation, epoch, "returning", overlayEpoch);
      if (reevaluation !== "ready") {
        await this.closeSession(session, "task-ended");
        return this.terminalState(session);
      }
      session.driver.resume();
      session.driverPausedForOverlay = false;
      session.controlState = "agent";
      this.emitState(session);
      return this.toState(session);
    } catch (error) {
      if (error instanceof OverlayTransitionSupersededError) return this.toState(session);
      await this.closeSession(session, "operation-failed");
      return this.terminalState(session);
    } finally {
      observation?.fill(0);
    }
  }

  invalidate(window: ReferenceBrowserWindow): Promise<ReferenceBrowserCloseResult> | null {
    const browserId = this.windows.get(window.id);
    const session = browserId ? this.sessions.get(browserId) : undefined;
    if (session) {
      return this.closeSession(session, this.bindingFailureReason(session) ?? "cancelled");
    }
    return null;
  }

  private requireSession(window: ReferenceBrowserWindow, browserId: string): BrowserSession {
    const session = this.sessions.get(browserId);
    if (!session || session.window !== window || session.closed) {
      throw new Error("This fixture browser is not available to this window.");
    }
    return session;
  }

  private async observeWithDriver(
    session: BrowserSession,
    driver: ReferenceBrowserFixtureObservationDriver,
    generation: number,
    controlEpoch: number,
    overlayEpoch: number
  ): Promise<Uint8Array> {
    await this.assertFixtureDriverBinding(session);
    this.assertCaptureCurrent(session, generation, controlEpoch, overlayEpoch);
    const bytes = await withDeadline(
      driver.observe(),
      operationDeadlineMs,
      "The fixture observation timed out."
    );
    try {
      this.assertCaptureCurrent(session, generation, controlEpoch, overlayEpoch);
      await this.assertFixtureDriverBinding(session);
      return bytes;
    } catch (error) {
      bytes.fill(0);
      throw error;
    }
  }

  private async assertFixtureDriverBinding(
    session: BrowserSession,
    expectedIdentity?: ReferenceBrowserFixtureDebugIdentity
  ): Promise<void> {
    const host = requireHost(session);
    const identity = await withDeadline(
      requireFixtureDebugIdentity(host)(),
      operationDeadlineMs,
      "The fixture observation identity timed out."
    );
    if (!isValidFixtureDebugIdentity(identity) ||
        requireFixtureDebugListenerStatus(host)() !== "owned" ||
        (expectedIdentity &&
          (identity.processId !== expectedIdentity.processId ||
            identity.targetId !== expectedIdentity.targetId)) ||
        !this.isCurrent(session)) {
      throw new FixtureDriverUnavailableError();
    }
  }

  private assertTransitionCurrent(
    session: BrowserSession,
    generation: number,
    controlEpoch?: number,
    controlState?: BrowserSession["controlState"],
    overlayEpoch?: number
  ): void {
    const failure = this.bindingFailureReason(session);
    if (failure) {
      void this.closeSession(session, failure);
      throw new Error("The browser binding changed during handoff.");
    }
    if (overlayEpoch !== undefined &&
        (session.overlayEpoch !== overlayEpoch ||
          session.overlayLatchHeld ||
          session.overlayHidden ||
          session.overlayTransition)) {
      throw new OverlayTransitionSupersededError();
    }
    if (session.generation !== generation ||
        (controlEpoch !== undefined && session.controlEpoch !== controlEpoch) ||
        (controlState !== undefined && session.controlState !== controlState)) {
      throw new Error("The browser handoff became stale.");
    }
  }

  private isCaptureCurrent(
    session: BrowserSession,
    generation: number,
    controlEpoch: number,
    overlayEpoch: number
  ): boolean {
    return !session.closed &&
      session.generation === generation &&
      session.controlEpoch === controlEpoch &&
      session.overlayEpoch === overlayEpoch &&
      !session.overlayLatchHeld &&
      !session.overlayHidden &&
      session.visible &&
      this.isCurrent(session);
  }

  private assertCaptureCurrent(
    session: BrowserSession,
    generation: number,
    controlEpoch: number,
    overlayEpoch: number
  ): void {
    if (!this.isCaptureCurrent(session, generation, controlEpoch, overlayEpoch)) {
      const failure = this.bindingFailureReason(session);
      if (failure) void this.closeSession(session, failure);
      throw new Error("The browser operation was cancelled.");
    }
    assertNativeReady(requireHost(session).state());
  }

  private async drainPendingCaptures(session: BrowserSession): Promise<void> {
    await Promise.all([...session.pendingCaptures].map((capture) =>
      capture.then(() => undefined, () => undefined)
    ));
  }

  private assertCurrent(session: BrowserSession): void {
    const failure = this.bindingFailureReason(session);
    if (failure) {
      void this.closeSession(session, failure);
      throw new Error(failure === "context-changed"
        ? "The browser owner changed."
        : "The fixture task is no longer available.");
    }
    if (session.host) {
      try {
        const state = session.host.state();
        assertNativeReady(state);
        if (session.inputGateEstablished && !state.inputGateReady) {
          throw new Error("The native browser input gate is unavailable.");
        }
      } catch (error) {
        void this.closeSession(session, "operation-failed");
        throw error;
      }
    }
  }

  private isCurrent(session: BrowserSession): boolean {
    return this.bindingFailureReason(session) === null;
  }

  private bindingFailureReason(
    session: BrowserSession
  ): "context-changed" | "task-ended" | null {
    if (session.closed || this.sessions.get(session.browserId) !== session) return "context-changed";
    try {
      if (!sameContext(session.owner, canonicalContext(this.options.getContext(session.window)))) {
        return "context-changed";
      }
      if (session.task &&
          (!isValidFixtureTask(session.task) ||
            !matchesFixtureTaskIdentity(session.task, session.taskIdentity))) {
        return "task-ended";
      }
      return null;
    } catch {
      return "context-changed";
    }
  }

  private toState(session: BrowserSession): ReferenceBrowserState {
    return {
      kind: "ready",
      protocolVersion: 2,
      browserId: session.browserId,
      ownerGeneration: session.ownerGeneration,
      navigationGeneration: session.navigationGeneration,
      visible: session.visible,
      supplyState: "unreviewed",
      maySend: false,
      controlState: session.controlState as Exclude<BrowserSession["controlState"], "stopped">,
      controlEpoch: session.controlEpoch,
      driverKind: session.driverKind,
      taskBound: Boolean(session.driver && session.task),
      overlayHidden: session.overlayHidden,
      overlayEpoch: session.overlayEpoch
    };
  }

  private terminalState(session: BrowserSession): ReferenceBrowserState {
    const current = this.terminalStates.get(session.browserId);
    if (current) return current.state;
    return {
      kind: "stopped",
      protocolVersion: 2,
      browserId: session.browserId,
      ownerGeneration: session.ownerGeneration,
      navigationGeneration: session.navigationGeneration,
      visible: false,
      supplyState: "unreviewed",
      maySend: false,
      controlState: "stopped",
      controlEpoch: session.controlEpoch,
      driverKind: session.driverKind,
      taskBound: false,
      overlayHidden: session.overlayHidden,
      overlayEpoch: session.overlayEpoch,
      reason: session.closeReason
    };
  }

  private emitState(session: BrowserSession): void {
    const state = this.toState(session);
    for (const listener of this.stateChangedListeners) {
      try { listener(session.window, state); } catch { /* State observers cannot change ownership. */ }
    }
  }

  private reportDiagnostic(diagnostic: ReferenceBrowserDiagnostic): void {
    try {
      this.options.onDiagnostic?.(diagnostic);
    } catch {
      try {
        console.error("[reference-browser] diagnostic-observer-failed");
      } catch {
        // Observer and logger failures must not interrupt native cleanup.
      }
    }
  }

  private closeSession(
    session: BrowserSession,
    reason: BrowserSession["closeReason"] = session.closeReason
  ): Promise<ReferenceBrowserCloseResult> {
    if (session.closePromise) return session.closePromise;
    session.closeReason = reason;
    session.closed = true;
    session.generation++;
    session.controlEpoch++;
    session.controlState = "stopped";
    session.visible = false;
    this.sessions.delete(session.browserId);
    if (this.windows.get(session.window.id) === session.browserId) {
      this.windows.delete(session.window.id);
    }
    session.window.removeListener("closed", session.onWindowClosed);
    session.driver?.pause();
    const stoppedState = this.terminalState(session);
    this.terminalStates.set(session.browserId, {
      windowId: session.window.id,
      state: stoppedState
    });
    while (this.terminalStates.size > maxRecentCloseResults) {
      const oldest = this.terminalStates.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.terminalStates.delete(oldest);
    }
    for (const listener of this.stateChangedListeners) {
      try { listener(session.window, stoppedState); } catch { /* State observers cannot change teardown. */ }
    }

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
    let driverCreationSettled = session.driverCreation === null;
    if (session.driverCreation) {
      const driverCreation = session.driverCreation;
      try {
        session.driver = await withDeadline(
          driverCreation,
          operationDeadlineMs,
          "The fixture observation connection did not settle."
        );
        driverCreationSettled = true;
        if (session.driverCreation === driverCreation) session.driverCreation = null;
      } catch (error) {
        driverCreationSettled = !isDeadlineError(error);
        if (driverCreationSettled && session.driverCreation === driverCreation) {
          session.driverCreation = null;
        }
      }
    }
    let driverClosed = session.driver === null && driverCreationSettled;
    if (session.driver) {
      try {
        await withDeadline(
          this.closeFixtureDriver(session, session.driver),
          operationDeadlineMs,
          "The fixture observation connection did not close."
        );
        driverClosed = true;
      } catch {
        driverClosed = false;
      }
    }
    let closeAcknowledged = host === null;
    if (host) {
      try { host.setManualInput(false); } catch { /* Keep teardown fail-closed. */ }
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

    const listenerReleased = !this.options.fixtureDebugging || !host ||
      safeFixtureDebugListenerStatus(host) === "absent";
    if (session.profilePath && processExited && closeAcknowledged &&
        driverClosed && listenerReleased) {
      try {
        await (this.options.removeProfile ?? removeProfile)(session.profilePath);
        session.profilePath = null;
      } catch {
        return this.cleanupPending();
      }
    }
    return processExited && closeAcknowledged && driverClosed && listenerReleased
      ? { kind: "closed" }
      : this.cleanupPending();
  }

  private closeFixtureDriver(
    session: BrowserSession,
    driver: ReferenceBrowserFixtureObservationDriver
  ): Promise<void> {
    if (!session.driverClosePromise) {
      session.driverClosePromise = Promise.resolve().then(() => driver.close());
    }
    return session.driverClosePromise;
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
      layout.sequence < 1 ||
      !Number.isSafeInteger(layout.overlayEpoch) ||
      layout.overlayEpoch < 0) {
    throw new Error("The browser layout is invalid.");
  }
}

function validateFixtureDebugging(value: { port: number } | undefined): { port: number } | null {
  if (value === undefined) return null;
  if (!value ||
      typeof value !== "object" ||
      Object.keys(value).join(",") !== "port" ||
      !Number.isSafeInteger(value.port) ||
      value.port < 1 ||
      value.port > 65_535) {
    throw new Error("The fixture debugging option is invalid.");
  }
  return { port: value.port };
}

function isValidFixtureTask(
  task: ReferenceBrowserFixtureTaskBinding | undefined
): task is ReferenceBrowserFixtureTaskBinding {
  if (!task ||
      typeof task.taskId !== "string" ||
      task.taskId.length === 0 ||
      !Number.isSafeInteger(task.taskGeneration) ||
      task.taskGeneration < 1 ||
      typeof task.sessionId !== "string" ||
      task.sessionId.length === 0 ||
      !Number.isSafeInteger(task.sessionGeneration) ||
      task.sessionGeneration < 1 ||
      typeof task.isCurrent !== "function" ||
      typeof task.reevaluateCurrentViewport !== "function") {
    return false;
  }
  try { return task.isCurrent(); } catch { return false; }
}

function requireFixtureDebugIdentity(
  host: NativeWebView
): () => Promise<ReferenceBrowserFixtureDebugIdentity> {
  if (typeof host.fixtureDebugIdentity !== "function") {
    throw new FixtureDriverUnavailableError();
  }
  return () => host.fixtureDebugIdentity!();
}

function requireFixtureDebugListenerStatus(
  host: NativeWebView
): () => ReferenceBrowserFixtureDebugListenerStatus {
  if (typeof host.fixtureDebugListenerStatus !== "function") {
    throw new FixtureDriverUnavailableError();
  }
  return () => host.fixtureDebugListenerStatus!();
}

function safeFixtureDebugListenerStatus(
  host: NativeWebView
): ReferenceBrowserFixtureDebugListenerStatus {
  try {
    return requireFixtureDebugListenerStatus(host)();
  } catch {
    return "unknown";
  }
}

function isValidFixtureDebugIdentity(
  identity: ReferenceBrowserFixtureDebugIdentity
): boolean {
  return Number.isSafeInteger(identity?.processId) &&
    identity.processId > 0 &&
    typeof identity.targetId === "string" &&
    /^[a-f\d]{32}$/i.test(identity.targetId);
}

function matchesPngViewport(
  png: Uint8Array,
  bounds: PhysicalBounds
): boolean {
  try {
    if (png.byteLength > captureLimitBytes) return false;
    const dimensions = readPngDimensions(png);
    return dimensions.width === bounds.width && dimensions.height === bounds.height;
  } catch {
    return false;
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

class FixtureDriverUnavailableError extends Error {}

class OverlayTransitionSupersededError extends Error {}
