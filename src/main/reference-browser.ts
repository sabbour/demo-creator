import { handoffTimedOutErrorName, leftApprovedSiteErrorName } from "./browser-agent-target.js";
import { callPathOf } from "./call-path.js";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { lstat, mkdtemp, realpath, rm } from "node:fs/promises";
import path from "node:path";
import { parse as parsePublicSuffix } from "tldts";
import type { BrowserWindow } from "electron";
import { browserViewportGutter, fitBrowserViewport } from "../renderer/reference-browser-layout.js";
import type {
  ProjectBrowserOwnerBindingV3,
  ProjectReferenceOwnerResolverV3
} from "./project-reference-owner.js";
import type { OpenProjectContext } from "./project-store.js";
import type {
  PackBrowserOwnerBinding,
  PackWorkspaceBrowserOwnerBinding,
  PackCreatorBrowserOwnerRegistry
} from "./pack-creator-owner.js";
import type { ChatBatchSendResult } from "../shared/chat.js";
import { isAllowedPublicReferenceUrl } from "../shared/reference-browser.js";
import { ReferenceProfileProviderV3, type ReferenceProfileLeaseV3 } from "./reference-profile.js";
import {
  canonicalJson,
  readPngDimensions,
  redactPng,
  safePageSource,
  sanitizePageText,
  sha256,
  validatePagePng,
  type VisiblePageRead
} from "./reference-page.js";
import type {
  ReferenceBrowserApiState,
  ReferenceBrowserCapture,
  ReferenceBrowserCloseResult,
  ReferenceBrowserOverlaySnapshot,
  ReferenceBrowserOverlaySnapshotRequest,
  ReferenceBrowserSourceId,
  ReferenceBrowserLayout,
  ReferenceBrowserOpenResult,
  ReferenceBrowserState,
  ReferenceBrowserTabOut,
  ReferenceBrowserStateV3,
  PageReadRequestV3,
  ReferencePageEvidenceV3,
  ProjectReferenceOwnerSnapshotV3,
  ReferenceBrowserOwnerOpenRequestV3,
  ReferenceSiteActionV3,
  ReferenceSiteConnectionV3,
  PrepareReviewedPageRequestV3,
  FrozenPageRequestV3,
  BeginPageReviewV3,
  PageReviewPreviewV3,
  UpdatePageReviewV3,
  PageStampV3,
  ReviewedPageEnvelopeV3,
  ReviewedPagePayloadV3
} from "../shared/reference-browser.js";

const captureLimitBytes = 8 * 1024 * 1024;
const operationDeadlineMs = 10_000;
const pageReadAttempts = 3;
const processExitDeadlineMs = 5_000;
const maxPendingCleanupsPerWindow = 4;
export const pendingCleanupLimitMessage =
  "Closed browser tabs are still shutting down. Try again in a few seconds.";
const maxRecentCloseResults = 32;
const requireFromMain = createRequire(__filename);

export interface ReferenceBrowserContext {
  projectFilePath: string;
  projectVersion: string;
  requestId: string;
}

export interface ReferenceBrowserProjectOwner extends ReferenceBrowserContext {
  kind: "project";
}

export type ReferenceBrowserOwner = ReferenceBrowserProjectOwner;

export interface ReferenceBrowserOwnerPort {
  getCurrentOwner(window: ReferenceBrowserWindow): ReferenceBrowserOwner | null;
  onChanged(listener: (window: ReferenceBrowserWindow) => void): () => void;
}

type CanonicalOwner = ReferenceBrowserProjectOwner | {
  kind: "pack-library";
  revision: number;
  requestId: string;
} | {
  kind: "pack-workspace";
  workspaceId: string;
  revision: number;
  requestId: string;
} | {
  kind: "pack-intake";
  intakeId: string;
  revision: number;
  requestId: string;
};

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
  identity: BrowserSessionRecord["taskIdentity"]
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
  phase: "open" | "init" | "load" | "capture" | "input-gate" | "layout" | "process";
  step: string;
  hresult: string | null;
  browserId?: string;
  origin?: string | null;
  shouldShow?: boolean;
  keepBackgroundViewport?: boolean;
  boundsX?: number;
  boundsY?: number;
  boundsWidth?: number;
  boundsHeight?: number;
  visible?: boolean;
  navigationId?: string;
  navigationKind?: "main" | "frame";
  isErrorPage?: boolean;
  processFailedKind?: number;
  processFailedReason?: number;
  processFailedExitCode?: number;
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
  navigationGeneration?: number;
  navigationPending?: boolean;
  navigationError?: number;
  canGoBack?: boolean;
  canGoForward?: boolean;
  popupStatus?: "none" | "initializing" | "open";
  popupGeneration?: string;
  popupPhase?: "" | "authorize" | "creating" | "attach" | "attaching";
  popupNotice?: "" | "failed" | "limit";
}

interface NativeWebView {
  init(): Promise<NativeState>;
  loadFixture(html: string): Promise<void>;
  loadReferenceBlank?(): Promise<void>;
  loadPublicUrl?(url: string): Promise<void>;
  loadReferenceUrl?(url: string): Promise<void>;
  navigateReferenceUrl?(url: string): boolean;
  goBack?(): boolean;
  goForward?(): boolean;
  reloadReference?(): boolean;
  setBounds(x: number, y: number, width: number, height: number): boolean;
  setZoomFactor?(zoomFactor: number): boolean;
  setVisible(visible: boolean): boolean;
  setManualInput(enabled: boolean): boolean;
  focus(): boolean;
  releaseFocus(): boolean;
  captureLocal(): Promise<Uint8Array>;
  initializePageTracker?(): Promise<void>;
  readVisiblePage?(): Promise<string>;
  readPageInfo?(): Promise<string>;
  pageRevision?(): Promise<number> | number;
  currentUri?(): string | null;
  pageCollectorCapabilities?(): {
    viewportRevision: "supported" | "unsupported";
    textVisibility: "supported" | "unsupported";
  };
  isPageStampCurrent?(stamp: PageStampV3): boolean;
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
  onNavigationCompleted?(listener: () => void): void;
  onPopupAdmission?(listener: (phase: "start" | "ready") => boolean): void;
  onPopupChanged?(listener: () => void): void;
  cancelPopupCreation?(): Promise<boolean>;
  closePopup?(generation: string): boolean;
  approvePopup?(generation: string, phase: "authorize" | "attach"): boolean;
  onDiagnostic(listener: (diagnostic: ReferenceBrowserDiagnostic) => void): void;
  close(): boolean;
  waitForProcessExit(timeoutMs: number): Promise<boolean>;
}

interface NativeAddon {
  runtimeVersion(): string | null;
  WebView2Host: new (
    parentHandle: Buffer,
    profilePath: string,
    options?: {
      fixtureDebugging?: { port: number };
      authorReference?: boolean;
      agentControlPort?: number;
    }
  ) => NativeWebView;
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

interface BrowserSessionRecord {
  browserId: string;
  sourceKind: "fixture" | "project" | "pack";
  window: ReferenceBrowserWindow;
  owner: CanonicalOwner;
  projectOwnerBinding?: ProjectBrowserOwnerBindingV3;
  packOwnerBinding?: PackBrowserOwnerBinding;
  projectReference?: {
    referenceId: string;
    sourceUrl?: string;
    pageMode: "public" | "authenticated";
    connection: ReferenceSiteConnectionV3 | null;
    connectionRevision: number;
    connectionOperationPending: boolean;
    pageRevision: number;
    nativePageRevision: number;
    nativeNavigationGeneration: number;
    profileLease: ReferenceProfileLeaseV3 | null;
    pageRequestIds: Set<string>;
    activePageReadRequestId: string | null;
  };
  referenceFreePage?: {
    pageRevision: number;
    nativePageRevision: number;
    nativeNavigationGeneration: number;
  };
  ownerGeneration: number;
  navigationGeneration: number;
  agentControlPort: number | null;
  host: NativeWebView | null;
  profilePath: string | null;
  profileAllocation: Promise<void> | null;
  profileAllocationUncertain: boolean;
  pageRevisionPoll: ReturnType<typeof setInterval> | null;
  pageRevisionPollPending: boolean;
  /** The native page revision is readable only after initializePageTracker succeeds. */
  pageTrackerStarted: boolean;
  popupTimer: ReturnType<typeof setTimeout> | null;
  popupApproval: string | null;
  generation: number;
  lastLayoutSequence: number;
  lastLayout: ReferenceBrowserLayout | null;
  backgroundLayout: { bounds: PhysicalBounds; zoom: number } | null;
  lastVisibleZoom: number | null;
  lastLayoutDiagnosticState: {
    shouldShow: boolean;
    keepBackgroundViewport: boolean;
    bounds: PhysicalBounds;
    visible: boolean;
  } | null;
  bounds: PhysicalBounds;
  captureBounds: PhysicalBounds;
  scaleFactor: number | null;
  viewportOverride: { width: number; height: number } | null;
  viewportRestoreLayout: ReferenceBrowserLayout | null;
  viewportRestoreBackgroundLayout: { bounds: PhysicalBounds; zoom: number } | null;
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
  pendingBackgroundCaptures: Set<Promise<ReferenceBrowserCapture>>;
  inputGateEstablished: boolean;
  closed: boolean;
  hostCloseAcknowledged: boolean;
  hostProcessExited: boolean;
  closeReason: "cancelled" | "context-changed" | "task-ended" | "operation-failed";
  closePromise: Promise<ReferenceBrowserCloseResult> | null;
  cleanupRetryTimer: ReturnType<typeof setTimeout> | null;
  cleanupRetryAttempts: number;
  onWindowClosed: () => void;
}

export interface ReferenceBrowserControllerOptions {
  tempDirectory: string;
  fixtures: ReadonlyMap<ReferenceBrowserSourceId, string>;
  getContext?(window: ReferenceBrowserWindow): ReferenceBrowserContext | null;
  projectOwnerResolver?: ProjectReferenceOwnerResolverV3;
  openProjectReference?(referenceId: string): Promise<string>;
  packOwners?: PackCreatorBrowserOwnerRegistry;
  openPackReference?(binding: PackWorkspaceBrowserOwnerBinding, referenceId: string): Promise<string>;
  prepareReviewedPageRequest?(
    input: PrepareReviewedPageRequestV3,
    owner: { ownerRequestId: string; ownerGeneration: number; projectVersion: string }
  ): Promise<FrozenPageRequestV3>;
  assertReviewedPageReady?(requestId: string): Promise<void>;
  sendReviewedPage?(
    envelope: ReviewedPageEnvelopeV3,
    fence: { assertCurrent(): Promise<void>; beforeDispatch(): void }
  ): Promise<ChatBatchSendResult>;
  cancelReviewedPageRequest?(requestId: string): void;
  profileProvider?: ReferenceProfileProviderV3;
  getScaleFactor(window: ReferenceBrowserWindow, layout: ReferenceBrowserLayout): number;
  fixtureDebugging?: { port: number };
  fixtureTask?: ReferenceBrowserFixtureTaskBinding;
  createFixtureObservationDriver?(
    binding: ReferenceBrowserFixtureDriverBinding
  ): Promise<ReferenceBrowserFixtureObservationDriver>;
  createProfile?(tempRoot: string, prefix: string): Promise<string>;
  removeProfile?(profilePath: string): Promise<void>;
  loadNativeAddon?: () => NativeAddon;
  /** When set, project and pack browsers open a loopback debugging port for agent control. */
  allocateAgentControlPort?: () => Promise<number>;
  createCaptureImage?(png: Uint8Array): CaptureImage;
  now?: () => number;
  onCleanupPending?(): void;
  /** Automatic retries for a closed browser whose process or profile cleanup is still pending. */
  cleanupRetry?: { delayMs: number; attempts: number };
  onCloseResult?(result: ReferenceBrowserCloseResult): void;
  onDiagnostic?(diagnostic: ReferenceBrowserDiagnostic): void;
  /** Receives the reason and call path of each closed browser session, for diagnostics. */
  onSessionClosed?(details: { sourceKind: string; reason: string; callPath: string }): void;
  onCursorOverlayLayoutChanged?(window: ReferenceBrowserWindow, browserId: string): void;
  isSharedWithLiveAgentRequest?(window: ReferenceBrowserWindow, browserId: string): boolean;
}

export class ReferenceBrowserController {
  private readonly additionalOwnedOpens = new WeakSet<ReferenceBrowserWindow>();
  private readonly sessions = new Map<string, BrowserSessionRecord>();
  private readonly pendingProfileCleanup = new Map<string, BrowserSessionRecord>();
  private readonly windows = new Map<number, string>();
  private readonly closeResults = new Map<string, Promise<ReferenceBrowserCloseResult>>();
  private readonly terminalStates = new Map<string, {
    windowId: number;
    owner: CanonicalOwner;
    owned: boolean;
    state: ReferenceBrowserState;
  }>();
  private readonly stateChangedListeners = new Set<
    (window: ReferenceBrowserWindow, state: ReferenceBrowserState) => void
  >();
  private readonly stateChangedV3Listeners = new Set<
    (window: ReferenceBrowserWindow, state: ReferenceBrowserStateV3) => void
  >();
  private readonly pageEvidenceListeners = new Set<
    (window: ReferenceBrowserWindow, state: import("../shared/reference-browser.js").PageEvidenceStateChangedV3) => void
  >();
  private readonly tabOutListeners = new Set<
    (window: ReferenceBrowserWindow, event: ReferenceBrowserTabOut) => void
  >();
  private readonly pendingProjectOpens = new WeakMap<ReferenceBrowserWindow, {
    input: ReferenceSiteActionV3;
    binding: ProjectBrowserOwnerBindingV3;
    url: string;
    session: BrowserSessionRecord | undefined;
  }>();
  private readonly pendingPackOpens = new WeakMap<ReferenceBrowserWindow, {
    input: { referenceId: string };
    binding: PackWorkspaceBrowserOwnerBinding;
    url: string;
    session: BrowserSessionRecord | undefined;
  }>();
  private readonly pendingOwnedOpens = new WeakMap<ReferenceBrowserWindow, {
    binding: ProjectBrowserOwnerBindingV3 | PackBrowserOwnerBinding;
    session: BrowserSessionRecord | undefined;
  }>();
  private readonly ownerSubscriptions: Array<() => void> = [];
  private readonly profileProvider: ReferenceProfileProviderV3;
  private readonly pageRequests = new Map<string, {
    session: BrowserSessionRecord;
    frozen: FrozenPageRequestV3;
    stamp: import("../shared/reference-browser.js").PageStampV3;
    representation?: import("../shared/reference-browser.js").PageReadRepresentationV3;
  }>();
  private readonly pageEvidence = new Map<string, {
    session: BrowserSessionRecord;
    request: FrozenPageRequestV3;
    evidence: ReferencePageEvidenceV3;
    payload: ReviewedPagePayloadV3;
  }>();
  private readonly pageReviews = new Map<string, {
    session: BrowserSessionRecord;
    request: FrozenPageRequestV3;
    evidence: ReferencePageEvidenceV3;
    preview: PageReviewPreviewV3;
    consumed: boolean;
    sent: boolean;
  }>();
  private generation = 0;
  private disposed = false;

  constructor(private readonly options: ReferenceBrowserControllerOptions) {
    this.profileProvider = options.profileProvider ?? new ReferenceProfileProviderV3();
    const removeProjectOwnerListener = options.projectOwnerResolver?.onChanged((window) => {
      for (const session of this.sessions.values()) {
        if (session.window === window && session.projectOwnerBinding) {
          void this.closeSession(session, this.bindingFailureReason(session) ?? "context-changed");
        }
      }
    });
    if (removeProjectOwnerListener) this.ownerSubscriptions.push(removeProjectOwnerListener);
    const removePackOwnerListener = options.packOwners?.onChanged((window) => {
      for (const session of this.sessions.values()) {
        if (session.window !== window || !session.packOwnerBinding) continue;
        const current = options.packOwners?.getBrowserBinding(window);
        if (current && current.ownerRequestId === session.packOwnerBinding.ownerRequestId &&
            current.ownerGeneration === session.packOwnerBinding.ownerGeneration) {
          session.packOwnerBinding = current;
          session.owner = ownerFromBinding(current);
          continue;
        }
        void this.closeSession(session, "context-changed");
      }
    });
    if (removePackOwnerListener) this.ownerSubscriptions.push(removePackOwnerListener);
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    for (const unsubscribe of this.ownerSubscriptions.splice(0)) unsubscribe();
    const sessions = [...this.sessions.values(), ...this.pendingProfileCleanup.values()];
    for (const session of sessions) this.clearCleanupRetry(session);
    await Promise.all(sessions.map((session) => this.closeSession(session)));
    this.stateChangedListeners.clear();
    this.stateChangedV3Listeners.clear();
    this.pageEvidenceListeners.clear();
    this.tabOutListeners.clear();
  }

  projectSaved(window: ReferenceBrowserWindow, context: OpenProjectContext): boolean {
    const browserId = this.windows.get(window.id);
    const session = browserId ? this.sessions.get(browserId) : undefined;
    const binding = session?.projectOwnerBinding;
    const source = session?.projectReference;
    if (!session || session.window !== window || session.closed || !binding || !source?.sourceUrl ||
        source.pageRevision >= Number.MAX_SAFE_INTEGER) return false;
    const reference = context.project.references.find((item) => item.id === source.referenceId);
    try {
      if (!reference || (reference.kind !== "webPage" && reference.kind !== "figma") ||
          new URL(reference.uri).toString() !== source.sourceUrl) return false;
    } catch {
      return false;
    }
    const next = this.options.projectOwnerResolver?.refreshSaved(binding, context);
    if (!next) return false;
    session.projectOwnerBinding = next;
    session.owner = canonicalOwner(next)!;
    session.generation++;
    source.pageRevision++;
    this.invalidatePageEvidence(session);
    this.emitState(session);
    return true;
  }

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

  onStateChangedV3(
    listener: (window: ReferenceBrowserWindow, state: ReferenceBrowserStateV3) => void
  ): () => void {
    this.stateChangedV3Listeners.add(listener);
    return () => this.stateChangedV3Listeners.delete(listener);
  }

  onPageEvidenceStateChanged(
    listener: (window: ReferenceBrowserWindow, state: import("../shared/reference-browser.js").PageEvidenceStateChangedV3) => void
  ): () => void {
    this.pageEvidenceListeners.add(listener);
    return () => this.pageEvidenceListeners.delete(listener);
  }

  /** Returns the open project or pack browser that the agent can control, if any. */
  agentControlTarget(
    window: ReferenceBrowserWindow,
    selectedBrowserId = this.windows.get(window.id),
  ): { browserId: string; port: number } | null {
    const browserId = selectedBrowserId;
    const session = browserId ? this.sessions.get(browserId) : undefined;
    if (!session || session.controlState !== "agent" ||
        !session.agentControlPort || !session.host ||
        !session.host.state().loaded ||
        !isAllowedPublicReferenceUrl(session.host.currentUri?.() ?? "") ||
        !this.isCurrent(session)) {
      return null;
    }
    return { browserId: session.browserId, port: session.agentControlPort };
  }

  ownedControlTarget(
    window: ReferenceBrowserWindow,
    selectedBrowserId = this.windows.get(window.id),
  ): { browserId: string; port: number } | null {
    const session = selectedBrowserId ? this.sessions.get(selectedBrowserId) : undefined;
    if (!session || session.closed || !session.agentControlPort ||
        !session.host || !session.host.state().loaded ||
        !this.isCurrent(session) ||
        this.bindingFailureReason(session)) {
      return null;
    }
    return { browserId: session.browserId, port: session.agentControlPort };
  }

  ownedControlTargetAddress(
    window: ReferenceBrowserWindow,
    selectedBrowserId = this.windows.get(window.id),
  ): string | null {
    const session = selectedBrowserId ? this.sessions.get(selectedBrowserId) : undefined;
    if (!session || session.closed || !session.agentControlPort ||
        !session.host || !session.host.state().loaded ||
        !this.isCurrent(session) ||
        this.bindingFailureReason(session)) {
      return null;
    }
    return session.host.currentUri?.() ?? null;
  }

  ownedControlTargetVisible(window: ReferenceBrowserWindow, browserId: string): boolean {
    const session = this.sessions.get(browserId);
    return Boolean(session && !session.closed && session.window === window && session.visible);
  }

  private isPackBackgroundEligible(session: BrowserSessionRecord): boolean {
    const state = session.host?.state();
    return session.sourceKind === "pack" &&
      Boolean(session.packOwnerBinding) &&
      !session.projectReference &&
      (!state?.popupStatus || state.popupStatus === "none");
  }

  isPackBackgroundEligibleById(window: ReferenceBrowserWindow, browserId: string): boolean {
    const session = this.sessions.get(browserId);
    return Boolean(session && !session.closed && session.window === window &&
      this.isPackBackgroundEligible(session));
  }

  private ensureBackgroundLogicalViewport(session: BrowserSessionRecord): void {
    if (!this.isPackBackgroundEligible(session) || !session.host) return;
    if (session.captureBounds.width > 0 && session.captureBounds.height > 0) return;
    const width = 1280;
    const height = 800;
    if (!session.host.setBounds(0, 0, width, height)) {
      throw new Error("The native browser layout failed.");
    }
    if (session.host.setZoomFactor && !session.host.setZoomFactor(1)) {
      throw new Error("The native browser scale failed.");
    }
    session.bounds = { x: 0, y: 0, width, height };
    session.captureBounds = { x: 0, y: 0, width, height };
    session.scaleFactor = session.scaleFactor ?? 1;
  }

  ownedControlTargetNavigationPending(
    window: ReferenceBrowserWindow,
    selectedBrowserId = this.windows.get(window.id),
  ): boolean {
    const session = selectedBrowserId ? this.sessions.get(selectedBrowserId) : undefined;
    return Boolean(session && !session.closed && session.window === window &&
      session.host?.state().navigationPending);
  }

  agentCursorViewBounds(
    window: ReferenceBrowserWindow,
    browserId: string,
  ): (ReferenceBrowserLayout & { zoom: number }) | null {
    const session = this.sessions.get(browserId);
    if (!session || session.window !== window || session.closed || !session.lastLayout ||
        !session.visible || session.overlayHidden || session.overlayLatchHeld) {
      return null;
    }
    return { ...session.lastLayout, zoom: session.lastLayout.zoom ?? 1 };
  }

  /** Returns a manually controlled owned project browser to app control before sharing. */
  async returnControlForAgent(
    window: ReferenceBrowserWindow,
    browserId: string,
    timeoutMs = operationDeadlineMs,
    isCurrent: () => boolean = () => true,
    approvedOrigin?: string,
  ): Promise<void> {
    const deadline = performance.now() + timeoutMs;
    const ensureUsableOrClose = async (session: BrowserSessionRecord): Promise<void> => {
      if (session.closed || !this.isCurrent(session)) return;
      const host = session.host;
      const nativeState = host?.state();
      const usable = session.controlState === "manual" &&
        Boolean(nativeState?.ready && !nativeState.processFailed && nativeState.loaded &&
          nativeState.inputGateReady &&
          (!session.visible || session.overlayLatchHeld || session.overlayHidden ||
            session.overlayTransition || nativeState.manualInputEnabled));
      if (!usable) {
        await this.closeSession(session, "operation-failed");
      }
    };
    while (true) {
      if (!isCurrent()) {
        const session = this.sessions.get(browserId);
        if (session && session.window === window && !session.closed) {
          await ensureUsableOrClose(session);
        }
        throw new Error("The browser open request is no longer current.");
      }
      const session = this.requireSession(window, browserId);
      if (approvedOrigin !== undefined) {
        const native = session.host?.state();
        const settled = native?.loaded && !native.navigationPending;
        if ((settled || session.controlState === "agent") &&
            (!settled || !matchesApprovedHandoffOrigin(session.host, approvedOrigin))) {
          throw Object.assign(new Error("The browser left the approved site before sharing."),
            { name: leftApprovedSiteErrorName });
        }
      }
      if (session.controlState === "agent") return;
      if (session.controlState !== "manual" ||
          (!session.projectOwnerBinding && !session.packOwnerBinding)) return;
      const allowBackground = this.isPackBackgroundEligible(session);
      if (!allowBackground && (!session.visible || session.bounds.width < 1 || session.bounds.height < 1 ||
          session.overlayHidden || session.overlayLatchHeld || session.overlayTransition)) {
        // The author can switch canvas tabs while a tab opens; wait for the browser to return on screen.
        try {
          await this.waitForAgentHandoff(window, browserId, deadline - performance.now(), isCurrent);
        } catch (waitError) {
          await ensureUsableOrClose(session);
          throw waitError;
        }
        continue;
      }
      try {
        const state = session.projectReference || session.referenceFreePage
          ? await this.returnProject(
              session, session.controlEpoch, true, deadline, approvedOrigin, allowBackground)
          : await this.giveControlBack(window, browserId, session.controlEpoch);
        if (state.controlState === "agent") return;
        throw new Error("The browser could not return control to the app before sharing.");
      } catch (error) {
        if (!(error instanceof NavigationChangedDuringHandoffError)) {
          if (!session.closed && session.window === window) {
            await ensureUsableOrClose(session);
          }
          throw error;
        }
        const remainingMs = deadline - performance.now();
        if (remainingMs <= 0) {
          await this.closeSession(session, "operation-failed");
          throw new Error("The browser could not return control to the app before sharing.");
        }
        try {
          await this.waitForAgentHandoff(window, browserId, remainingMs, isCurrent);
        } catch (waitError) {
          await ensureUsableOrClose(session);
          throw waitError;
        }
      }
    }
  }

  async waitForAgentHandoff(
    window: ReferenceBrowserWindow,
    browserId: string,
    timeoutMs = operationDeadlineMs,
    isCurrent: () => boolean = () => true,
  ): Promise<void> {
    const deadline = performance.now() + timeoutMs;
    const initial = this.requireSession(window, browserId);
    while (performance.now() < deadline) {
      if (!isCurrent()) throw new Error("The browser open request is no longer current.");
      await this.assertProjectBindingCurrent(initial);
      this.assertCurrent(initial);
      const state = initial.host?.state();
      if (initial.controlState === "agent") return;
      const allowBackground = this.isPackBackgroundEligible(initial);
      if (initial.controlState === "manual" &&
          (allowBackground || (
            initial.visible &&
            initial.bounds.width > 0 &&
            initial.bounds.height > 0 &&
            !initial.overlayLatchHeld &&
            !initial.overlayHidden &&
            !initial.overlayTransition
          )) &&
          state?.ready && state.loaded && !state.processFailed &&
          !state.navigationPending &&
          (!state.popupStatus || state.popupStatus === "none")) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new DeadlineError(agentHandoffDeadlineMessage(initial));
  }

  async open(
    window: ReferenceBrowserWindow,
    sourceId: ReferenceBrowserSourceId
  ): Promise<ReferenceBrowserOpenResult> {
    const projectOpen = this.pendingProjectOpens.get(window);
    const packOpen = this.pendingPackOpens.get(window);
    const ownedOpen = this.pendingOwnedOpens.get(window);
    const referenceOpen = projectOpen ?? packOpen;
    const html = this.options.fixtures.get(sourceId);
    if (!referenceOpen && !ownedOpen && !html) {
      throw new Error("This browser fixture is not registered.");
    }
    const ownerOpen = referenceOpen ?? ownedOpen;
    const fixtureDebugging = ownerOpen ? null : validateFixtureDebugging(this.options.fixtureDebugging);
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

    const owner = projectOpen
      ? canonicalOwner({
          kind: "project",
          projectFilePath: projectOpen.binding.projectFilePath,
          projectVersion: projectOpen.binding.projectVersion,
          requestId: projectOpen.binding.ownerRequestId
        })
      : packOpen ? {
          kind: "pack-workspace" as const,
          workspaceId: packOpen.binding.workspaceId,
          revision: packOpen.binding.revision,
          requestId: packOpen.binding.ownerRequestId
        } : ownedOpen ? ownerFromBinding(ownedOpen.binding) : this.currentOwner(window);
    if (!owner) throw new Error("Open a project before opening the fixture browser.");
    const currentBrowserId = this.windows.get(window.id);
    if (currentBrowserId && !this.additionalOwnedOpens.has(window)) {
      throw new Error(this.sessions.has(currentBrowserId)
        ? "Close the current browser before opening another."
        : "The previous browser cleanup is still pending.");
    }
    const pendingCleanupId = this.pendingCleanupLimitReached(window);
    if (pendingCleanupId) {
      return {
        kind: "unavailable",
        reason: "initialization-failed",
        cleanupBrowserId: pendingCleanupId
      };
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
    const session: BrowserSessionRecord = {
      browserId,
      sourceKind: projectOpen || (ownedOpen?.binding.kind === "project")
        ? "project"
        : packOpen || ownedOpen?.binding.kind === "pack-workspace" ||
            ownedOpen?.binding.kind === "pack-intake" ||
            ownedOpen?.binding.kind === "pack-library" ? "pack" : "fixture",
      window,
      owner,
      ...(referenceOpen ? {
        ...(projectOpen ? { projectOwnerBinding: projectOpen.binding } : {}),
        ...(packOpen ? { packOwnerBinding: packOpen.binding } : {}),
        projectReference: {
          referenceId: referenceOpen.input.referenceId,
          ...(projectOpen ? { sourceUrl: projectOpen.url } : {}),
          pageMode: "public" as const,
          connection: null,
          connectionRevision: 0,
          connectionOperationPending: false,
          pageRevision: 0,
          nativePageRevision: 0,
          nativeNavigationGeneration: 0,
          profileLease: null,
          pageRequestIds: new Set<string>(),
          activePageReadRequestId: null
        }
      } : {}),
      ...(ownedOpen?.binding.kind === "project"
        ? { projectOwnerBinding: ownedOpen.binding }
        : {}),
      ...(ownedOpen?.binding.kind === "pack-workspace" || ownedOpen?.binding.kind === "pack-intake" ||
          ownedOpen?.binding.kind === "pack-library"
        ? { packOwnerBinding: ownedOpen.binding }
        : {}),
      ...(ownedOpen ? {
        referenceFreePage: {
          pageRevision: 1,
          nativePageRevision: 0,
          nativeNavigationGeneration: 1
        }
      } : {}),
      ownerGeneration: referenceOpen?.binding.ownerGeneration ??
        ownedOpen?.binding.ownerGeneration ?? ++this.generation,
      navigationGeneration: 1,
      agentControlPort: null,
      host: null,
      profilePath: null,
      profileAllocation: null,
      profileAllocationUncertain: false,
      pageRevisionPoll: null,
      pageRevisionPollPending: false,
      pageTrackerStarted: false,
      popupTimer: null,
      popupApproval: null,
      generation: this.generation,
      lastLayoutSequence: 0,
      lastLayout: null,
      backgroundLayout: null,
      lastVisibleZoom: null,
      lastLayoutDiagnosticState: null,
      bounds: { x: 0, y: 0, width: 0, height: 0 },
      captureBounds: { x: 0, y: 0, width: 0, height: 0 },
      scaleFactor: null,
      viewportOverride: null,
      viewportRestoreLayout: null,
      viewportRestoreBackgroundLayout: null,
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
      pendingBackgroundCaptures: new Set(),
      inputGateEstablished: false,
      closed: false,
      hostCloseAcknowledged: false,
      hostProcessExited: false,
      closeReason: "cancelled",
      closePromise: null,
      cleanupRetryTimer: null,
      cleanupRetryAttempts: 0,
      onWindowClosed: () => {
        void this.closeSession(session);
      }
    };
    if (referenceOpen) referenceOpen.session = session;
    if (ownedOpen) ownedOpen.session = session;
    this.sessions.set(browserId, session);
    this.windows.set(window.id, browserId);
    window.once("closed", session.onWindowClosed);

    let openStep: "profile" | "construct" | "init" | "load" | "hide" |
      "gate-off" | "gate-state" | "gate-on" | "driver" | "ready" = "profile";
    try {
      const tempRoot = path.resolve(this.options.tempDirectory);
      const profileAllocation = (async () => {
        const canonicalTempRoot = ownerOpen ? await realpath(tempRoot) : tempRoot;
        const allocatedPath = await (this.options.createProfile ?? createProfile)(
          tempRoot,
          "demo-creator-reference-browser-"
        );
        session.profileAllocationUncertain = true;
        const profilePath = ownerOpen ? await realpath(allocatedPath) : allocatedPath;
        const ownerBinding = ownerOpen?.binding;
        const projectDirectory = projectOpen?.binding.canonicalProjectDirectory ??
          (packOpen?.binding.canonicalWorkspaceDirectory ??
            (ownerBinding?.kind === "project" ? ownerBinding.canonicalProjectDirectory
              : ownerBinding?.kind === "pack-workspace" ? ownerBinding.canonicalWorkspaceDirectory : null) ??
            (owner.kind === "project" ? path.dirname(owner.projectFilePath) : null));
        const profileDirectoryInfo = ownerOpen ? await lstat(profilePath) : null;
        if (!isPathInside(canonicalTempRoot, profilePath) ||
            (projectDirectory && pathsOverlap(projectDirectory, profilePath)) ||
            (profileDirectoryInfo && (!profileDirectoryInfo.isDirectory() ||
              profileDirectoryInfo.isSymbolicLink()))) {
          session.profileAllocationUncertain = true;
          throw new Error("The temporary browser profile is not isolated.");
        }
        session.profilePath = profilePath;
        session.profileAllocationUncertain = false;
        if (ownerOpen) await this.assertProjectBindingCurrent(session);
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
      if (ownerOpen && this.options.allocateAgentControlPort) {
        session.agentControlPort = await this.options.allocateAgentControlPort();
        this.assertCurrent(session);
      }
      const nativeOptions = {
        ...(fixtureDebugging ? { fixtureDebugging } : {}),
        ...(ownerOpen ? { authorReference: true } : {}),
        ...(session.agentControlPort ? { agentControlPort: session.agentControlPort } : {}),
      };
      session.host = Object.keys(nativeOptions).length > 0
        ? new addon.WebView2Host(parentHandle, profilePath, nativeOptions)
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
      session.host.onPopupAdmission?.((phase) => {
        const valid = session.sourceKind !== "fixture" && this.isCurrent(session) &&
          session.controlState === "manual" && session.visible &&
          !session.overlayLatchHeld && !session.overlayHidden && !session.overlayTransition &&
          !session.projectReference?.activePageReadRequestId;
        if (valid && phase === "start") this.invalidateUnsealedPageWork(session);
        return valid;
      });
      session.host.onPopupChanged?.(() => {
        setImmediate(() => {
          if (!this.isCurrent(session)) return;
          const native = requireHost(session).state();
          if (native.popupStatus === "initializing" && !session.popupTimer) {
            session.popupTimer = setTimeout(() => {
              session.popupTimer = null;
              if (this.isCurrent(session) &&
                  requireHost(session).state().popupStatus === "initializing") {
                void this.closeSession(session, "operation-failed");
              }
            }, operationDeadlineMs);
          } else if (native.popupStatus !== "initializing" && session.popupTimer) {
            clearTimeout(session.popupTimer);
            session.popupTimer = null;
          }
          if (native.popupStatus === "initializing" && native.popupGeneration &&
              (native.popupPhase === "authorize" || native.popupPhase === "attach")) {
            const generation = native.popupGeneration;
            const phase = native.popupPhase;
            const approval = `${generation}:${phase}`;
            if (session.popupApproval !== approval) {
              session.popupApproval = approval;
              void (async () => {
                try {
                  await this.assertProjectBindingCurrent(session);
                  const current = requireHost(session).state();
                  if (current.popupStatus !== "initializing" ||
                      current.popupGeneration !== generation || current.popupPhase !== phase ||
                      session.overlayLatchHeld || session.overlayHidden || session.overlayTransition) return;
                  if (!requireHost(session).approvePopup?.(generation, phase)) {
                    await this.closeSession(session, "operation-failed");
                  }
                } catch {
                  if (this.isCurrent(session)) await this.closeSession(session, "operation-failed");
                }
              })();
            }
          }
          this.emitState(session);
        });
      });
      if (ownerOpen && !session.host.onNavigationCompleted) {
        throw new Error("The native browser navigation state is unavailable.");
      }
      session.host.onNavigationCompleted?.(() => {
        setImmediate(() => {
          if (!this.isCurrent(session)) return;
          try { this.assertBindingCurrent(session); } catch { return; }
          const pageState = session.projectReference ?? session.referenceFreePage;
          if (pageState) {
            const native = requireHost(session).state();
            if (Number.isSafeInteger(native.navigationGeneration) &&
                native.navigationGeneration! > pageState.nativeNavigationGeneration) {
              if (pageState.pageRevision >= Number.MAX_SAFE_INTEGER) {
                void this.closeSession(session, "operation-failed");
                return;
              }
              pageState.nativeNavigationGeneration = native.navigationGeneration!;
              session.navigationGeneration = native.navigationGeneration!;
              pageState.nativePageRevision = 0;
              pageState.pageRevision++;
              this.invalidateUnsealedPageWork(session);
            }
            this.emitState(session);
          }
          const layout = session.lastLayout;
          if (!layout || session.overlayTransition ||
              layout.overlayEpoch !== session.overlayEpoch) return;
          const native = requireHost(session).state();
          if (!native.ready || !native.inputGateReady) return;
          void this.applyLayout(session, layout).catch(() => {
            if (!this.isCurrent(session)) return;
            const native = requireHost(session).state();
            if (native.ready && native.loaded && native.inputGateReady) {
              void this.closeSession(session, "operation-failed");
            }
          });
        });
      });
      session.host.onDiagnostic((diagnostic) => this.reportDiagnostic({
        ...diagnostic,
        browserId: session.browserId,
      }));

      openStep = "init";
      await withDeadline(session.host.init(), operationDeadlineMs, "Browser initialization timed out.");
      this.assertCurrent(session);
      if (ownerOpen) await this.assertProjectBindingCurrent(session);
      assertNativeReady(session.host.state());

      openStep = "load";
      if (referenceOpen && !session.host.loadReferenceUrl) {
        throw new Error("The native browser does not support saved author references.");
      }
      if (ownedOpen && !session.host.loadReferenceBlank) {
        throw new Error("The native browser does not support an empty author page.");
      }
      await withDeadline(
        referenceOpen
          ? session.host.loadReferenceUrl!(referenceOpen.url)
          : ownedOpen
            ? session.host.loadReferenceBlank!()
            : session.host.loadFixture(html!),
        operationDeadlineMs,
        ownerOpen ? "The browser page did not load in time."
          : "Fixture loading timed out."
      );
      this.assertCurrent(session);
      if (ownerOpen) await this.assertProjectBindingCurrent(session);
      assertNativeReady(session.host.state());
      if (referenceOpen &&
          this.pageCollectorCapabilities(session.host).viewportRevision === "supported" &&
          session.host.initializePageTracker) {
        await withDeadline(session.host.initializePageTracker(), operationDeadlineMs,
          "The page revision tracker could not be started.");
        session.pageTrackerStarted = true;
        const nativeRevision = await readHostPageRevision(session.host);
        const navigationGeneration = session.host.state().navigationGeneration;
        if (!Number.isSafeInteger(navigationGeneration) || navigationGeneration! < 1) {
          throw new Error("The page navigation state is unavailable.");
        }
        session.projectReference!.pageRevision = 1;
        session.projectReference!.nativePageRevision = nativeRevision;
        session.projectReference!.nativeNavigationGeneration = navigationGeneration!;
        session.navigationGeneration = navigationGeneration!;
      }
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

      this.assertCurrent(session);
      if (ownerOpen) await this.assertProjectBindingCurrent(session);
      openStep = "ready";
      if (referenceOpen) this.startPageRevisionPolling(session);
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
      if (referenceOpen && closeResult.kind !== "cleanup-pending") {
        throw error instanceof Error ? error : new Error(String(error));
      }
      if (closeResult.kind === "cleanup-pending") {
        return {
          kind: "unavailable",
          reason: driverUnavailable ? "observation-driver-unavailable" : "initialization-failed",
          cleanupBrowserId: browserId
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

  async openOwned(
    window: ReferenceBrowserWindow,
    input: ReferenceBrowserOwnerOpenRequestV3,
    allowAdditional = false
  ): Promise<import("../shared/reference-browser.js").ProjectReferenceOpenResultV3> {
    let binding: ProjectBrowserOwnerBindingV3 | PackBrowserOwnerBinding;
    if (input?.kind === "project") {
      const resolver = this.options.projectOwnerResolver;
      if (!resolver || typeof input.expectedOwnerVersion !== "string" ||
          !Number.isSafeInteger(input.expectedOwnerGeneration) ||
          input.expectedOwnerGeneration < 1) {
        throw new Error("The project browser owner is unavailable.");
      }
      const resolution = await resolver.resolve(window);
      if (resolution.kind !== "ready") throw new Error("The project browser owner is unavailable.");
      binding = resolution.binding;
      if (binding.projectVersion !== input.expectedOwnerVersion ||
          binding.ownerGeneration !== input.expectedOwnerGeneration) {
        throw new Error("The project browser owner changed.");
      }
      await resolver.assertCurrent(binding);
      if (resolver.getBinding(window) !== binding) {
        throw new Error("The project browser owner changed.");
      }
    } else if (input?.kind === "pack" || input?.kind === "pack-intake" || input?.kind === "pack-library") {
      const registry = this.options.packOwners;
      const current = registry?.getBrowserBinding(window);
      if (!current || !Number.isSafeInteger(input.expectedRevision) ||
          input.expectedRevision < 0 ||
          !Number.isSafeInteger(input.expectedOwnerGeneration) ||
          input.expectedOwnerGeneration < 1 ||
          current.revision !== input.expectedRevision ||
          current.ownerGeneration !== input.expectedOwnerGeneration ||
          (input.kind === "pack") !== (current.kind === "pack-workspace") ||
          (input.kind === "pack-library") !== (current.kind === "pack-library")) {
        throw new Error("The Pack workspace owner changed.");
      }
      registry!.assertCurrent(current);
      binding = current;
    } else {
      throw new Error("The browser owner request is invalid.");
    }

    if (this.pendingProjectOpens.has(window) || this.pendingPackOpens.has(window) ||
        this.pendingOwnedOpens.has(window)) {
      throw new Error("A browser is already opening in this window.");
    }
    const activeId = this.windows.get(window.id);
    const active = activeId ? this.sessions.get(activeId) : undefined;
    if (allowAdditional && this.pendingCleanupLimitReached(window)) {
      throw new Error(pendingCleanupLimitMessage);
    }
    if (active) {
      const sameBinding = input.kind === "project"
        ? active.projectOwnerBinding === binding
        : active.packOwnerBinding === binding;
      if (sameBinding && this.isCurrent(active) && !allowAdditional) {
        await this.assertProjectBindingCurrent(active);
        return this.toStateV3(active);
      }
      if (allowAdditional && sameBinding && this.isCurrent(active)) {
        if (active.host) {
          active.host.setVisible(false);
          active.host.releaseFocus();
          if (active.host.state().manualInputEnabled) active.host.setManualInput(false);
        }
        active.visible = false;
      } else {
        await this.closeSession(active, "context-changed");
      }
    }
    if (this.pendingCleanupLimitReached(window)) throw new Error(pendingCleanupLimitMessage);

    const pending = { binding, session: undefined as BrowserSessionRecord | undefined };
    this.pendingOwnedOpens.set(window, pending);
    this.additionalOwnedOpens.add(window);
    let result: ReferenceBrowserOpenResult;
    try {
      result = await this.open(window, "synthetic-reference");
    } finally {
      this.additionalOwnedOpens.delete(window);
      if (this.pendingOwnedOpens.get(window) === pending) this.pendingOwnedOpens.delete(window);
    }

    if (result.kind !== "ready") {
      this.restorePreviousOwnedTabOnFailure(window, allowAdditional, active, pending.session?.browserId);
      if (result.cleanupBrowserId) {
        return { kind: "cleanup-pending", browserId: result.cleanupBrowserId };
      }
      throw new Error(`The browser is unavailable: ${result.reason}.`);
    }
    const session = pending.session!;
    try {
      this.assertCurrent(session);
      await this.assertProjectBindingCurrent(session);
      this.assertCurrent(session);
      return this.toStateV3(session);
    } catch (error) {
      const closed = await this.closeSession(session, "context-changed");
      this.restorePreviousOwnedTabOnFailure(window, allowAdditional, active, session.browserId);
      if (closed.kind === "cleanup-pending") {
        return { kind: "cleanup-pending", browserId: session.browserId };
      }
      throw error;
    }
  }

  private restorePreviousOwnedTabOnFailure(
    window: ReferenceBrowserWindow,
    allowAdditional: boolean,
    active: BrowserSessionRecord | undefined,
    attemptBrowserId: string | undefined,
  ): void {
    if (!allowAdditional || !active || !this.sessions.has(active.browserId) || !this.isCurrent(active)) {
      return;
    }
    const currentWindowBrowserId = this.windows.get(window.id);
    if (currentWindowBrowserId && currentWindowBrowserId !== active.browserId &&
        currentWindowBrowserId !== attemptBrowserId) {
      return;
    }
    this.windows.set(window.id, active.browserId);
    active.visible = false;
    active.host?.setVisible(false);
    this.emitState(active);
  }

  async openAdditionalOwned(
    window: ReferenceBrowserWindow,
    input: ReferenceBrowserOwnerOpenRequestV3,
  ): Promise<ReferenceBrowserStateV3 | { kind: "cleanup-pending"; browserId: string }> {
    return this.openOwned(window, input, true);
  }

  listOwnedTabs(window: ReferenceBrowserWindow): ReferenceBrowserStateV3[] {
    const current = this.options.packOwners?.getBrowserBinding(window);
    const sessions = [...this.sessions.values()].filter((session) =>
      session.window === window &&
      (current
        ? session.packOwnerBinding?.ownerGeneration === current.ownerGeneration
        : session.projectOwnerBinding !== undefined));
    return sessions.map((session) => this.toStateV3(session));
  }

  async switchOwnedTab(
    window: ReferenceBrowserWindow,
    browserId: string,
  ): Promise<ReferenceBrowserStateV3> {
    const target = this.requireOwnedSessionById(window, browserId);
    await this.assertProjectBindingCurrent(target);
    const activeId = this.windows.get(window.id);
    const active = activeId ? this.sessions.get(activeId) : undefined;
    if (active && active !== target) {
      active.host?.setVisible(false);
      active.host?.releaseFocus();
      if (active.host?.state().manualInputEnabled) active.host.setManualInput(false);
      active.visible = false;
      this.emitState(active);
    }
    this.windows.set(window.id, target.browserId);
    if (!target.overlayHidden && !target.overlayLatchHeld) {
      target.host?.setVisible(true);
      target.visible = true;
      if (target.controlState === "manual" && target.host && !target.host.state().manualInputEnabled) {
        target.host.setManualInput(true);
      }
    }
    this.emitState(target);
    return this.toStateV3(target);
  }

  async viewportChanged(
    window: ReferenceBrowserWindow,
    browserId: string,
    viewport?: { width: number; height: number },
  ): Promise<void> {
    const session = this.requireOwnedSessionById(window, browserId);
    await this.assertProjectBindingCurrent(session);
    const page = session.projectReference ?? session.referenceFreePage;
    if (!page) throw new Error("The browser page is unavailable.");
    if (viewport && this.isPackBackgroundEligible(session) &&
        session.host && viewport.width > 0 && viewport.height > 0) {
      if (!session.viewportOverride) {
        session.viewportRestoreLayout = session.lastLayout ? { ...session.lastLayout } : null;
        session.viewportRestoreBackgroundLayout = session.backgroundLayout
          ? { bounds: { ...session.backgroundLayout.bounds }, zoom: session.backgroundLayout.zoom }
          : session.bounds.width > 0 && session.bounds.height > 0
            ? { bounds: { ...session.bounds }, zoom: session.lastVisibleZoom ?? 1 }
            : null;
      }
      session.viewportOverride = { width: viewport.width, height: viewport.height };
      const fallbackLayout = physicalBoundsToLayout(
        session.bounds,
        session.scaleFactor ?? 1,
        session.lastLayoutSequence,
        session.overlayEpoch,
      );
      const layoutForScale = session.viewportRestoreLayout ?? session.lastLayout ?? fallbackLayout;
      const scaleFactor = this.browserScaleFactor(session, layoutForScale);
      const [contentWidth, contentHeight] = session.window.getContentSize();
      const viewportLayout = toViewportLayoutBounds(
        layoutForScale,
        viewport,
        contentWidth,
        contentHeight,
        scaleFactor,
        session.visible,
        session.backgroundLayout?.bounds,
      );
      if (!session.host.setBounds(
        viewportLayout.bounds.x,
        viewportLayout.bounds.y,
        viewportLayout.bounds.width,
        viewportLayout.bounds.height,
      )) {
        throw new Error("The native browser layout failed.");
      }
      if (session.host.setZoomFactor && !session.host.setZoomFactor(viewportLayout.zoom)) {
        throw new Error("The native browser scale failed.");
      }
      session.bounds = viewportLayout.bounds;
      session.captureBounds = {
        x: 0,
        y: 0,
        width: viewportLayout.bounds.width,
        height: viewportLayout.bounds.height,
      };
      session.scaleFactor = scaleFactor;
    } else if (!viewport && session.viewportOverride) {
      const restoreLayout = session.viewportRestoreLayout;
      const restoreBackgroundLayout = session.viewportRestoreBackgroundLayout;
      session.viewportOverride = null;
      session.viewportRestoreLayout = null;
      session.viewportRestoreBackgroundLayout = null;
      session.backgroundLayout = restoreBackgroundLayout;
      if (restoreLayout) {
        await this.applyLayout(
          session,
          !session.visible && session.lastLayout ? session.lastLayout : restoreLayout,
        );
      } else if (session.host) {
        const bounds = restoreBackgroundLayout?.bounds ?? { x: 0, y: 0, width: 0, height: 0 };
        const zoom = restoreBackgroundLayout?.zoom ?? 1;
        if (!session.host.setBounds(bounds.x, bounds.y, bounds.width, bounds.height)) {
          throw new Error("The native browser layout failed.");
        }
        if (session.host.setZoomFactor && !session.host.setZoomFactor(zoom)) {
          throw new Error("The native browser scale failed.");
        }
        session.bounds = bounds;
        session.captureBounds = { x: 0, y: 0, width: bounds.width, height: bounds.height };
      }
    }
    page.pageRevision++;
    this.invalidatePageEvidence(session);
    this.emitState(session);
  }

  async openProjectReference(
    window: ReferenceBrowserWindow,
    input: ReferenceSiteActionV3
  ): Promise<import("../shared/reference-browser.js").ProjectReferenceOpenResultV3> {
    const resolver = this.options.projectOwnerResolver;
    const openReference = this.options.openProjectReference;
    if (!resolver || !openReference) {
      throw new Error("Saved-reference browsing is unavailable.");
    }
    validateProjectAction(input);
    const resolution = await resolver.resolve(window);
    if (resolution.kind !== "ready") {
      throw new Error("The project browser owner is unavailable.");
    }
    const binding = resolution.binding;
    assertExpectedOwner(input, binding);
    const urlValue = await openReference(input.referenceId);
    const url = new URL(urlValue);
    if ((url.protocol !== "http:" && url.protocol !== "https:") ||
        !url.hostname || url.username || url.password) {
      throw new Error("Open a saved HTTP or HTTPS reference without embedded credentials.");
    }
    await resolver.assertCurrent(binding);
    if (resolver.getBinding(window) !== binding) {
      throw new Error("The project browser owner changed.");
    }
    const activeId = this.windows.get(window.id);
    const active = activeId ? this.sessions.get(activeId) : undefined;
    if (active) {
      if (active.projectOwnerBinding !== binding) {
        throw new Error("Close the current browser before opening this reference.");
      }
      return this.navigateOwnedReference(active, input.referenceId, url.toString(), binding);
    }
    if (this.pendingProjectOpens.has(window) || this.pendingPackOpens.has(window) ||
        this.pendingOwnedOpens.has(window)) {
      throw new Error("A browser is already opening in this window.");
    }
    const projectOpen = { input, binding, url: url.toString(), session: undefined as BrowserSessionRecord | undefined };
    this.pendingProjectOpens.set(window, projectOpen);
    let result: ReferenceBrowserOpenResult;
    try {
      result = await this.open(window, "synthetic-reference");
    } finally {
      this.pendingProjectOpens.delete(window);
    }
    if (result.kind !== "ready") {
      if (result.cleanupBrowserId) {
        return { kind: "cleanup-pending", browserId: result.cleanupBrowserId };
      }
      throw new Error(`The saved-reference browser is unavailable: ${result.reason}.`);
    }
    const session = projectOpen.session!;
    try {
      this.assertCurrent(session);
      await resolver.assertCurrent(binding);
      this.assertCurrent(session);
      return this.toStateV3(session);
    } catch (error) {
      const closeResult = await this.closeSession(session, "context-changed");
      if (closeResult.kind === "cleanup-pending") {
        return { kind: "cleanup-pending", browserId: session.browserId };
      }
      throw error;
    }
  }

  async projectOwner(
    window: ReferenceBrowserWindow
  ): Promise<ProjectReferenceOwnerSnapshotV3> {
    const resolver = this.options.projectOwnerResolver;
    if (!resolver) throw new Error("The project browser owner is unavailable.");
    const resolution = await resolver.resolve(window);
    if (resolution.kind !== "ready") throw new Error("The project browser owner is unavailable.");
    await resolver.assertCurrent(resolution.binding);
    if (resolver.getBinding(window) !== resolution.binding) {
      throw new Error("The project browser owner changed.");
    }
    return {
      projectVersion: resolution.binding.projectVersion,
      ownerGeneration: resolution.binding.ownerGeneration
    };
  }

  async openPackReference(
    window: ReferenceBrowserWindow,
    input: { referenceId: string; expectedRevision: number; expectedOwnerGeneration: number }
  ): Promise<import("../shared/reference-browser.js").ProjectReferenceOpenResultV3> {
    const registry = this.options.packOwners;
    const openReference = this.options.openPackReference;
    if (!registry || !openReference) throw new Error("Pack reference browsing is unavailable.");
    if (!input || typeof input.referenceId !== "string" ||
        !/^[a-zA-Z][a-zA-Z0-9._-]{0,127}$/u.test(input.referenceId) ||
        !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 ||
        !Number.isSafeInteger(input.expectedOwnerGeneration) || input.expectedOwnerGeneration < 1) {
      throw new Error("The Pack reference request is invalid.");
    }
    const binding = registry.getBinding(window);
    if (!binding || binding.revision !== input.expectedRevision ||
        binding.ownerGeneration !== input.expectedOwnerGeneration) {
      throw new Error("The Pack workspace owner changed.");
    }
    const value = await openReference(binding, input.referenceId);
    registry.assertCurrent(binding);
    let url: URL;
    try { url = new URL(value); } catch { throw new Error("The Pack reference address is invalid."); }
    if ((url.protocol !== "http:" && url.protocol !== "https:") ||
        !url.hostname || url.username || url.password) {
      throw new Error("Open an HTTP or HTTPS reference without embedded credentials.");
    }
    const activeId = this.windows.get(window.id);
    const active = activeId ? this.sessions.get(activeId) : undefined;
    if (active) {
      if (active.packOwnerBinding !== binding) {
        throw new Error("Close the current browser before opening this reference.");
      }
      return this.navigateOwnedReference(active, input.referenceId, url.toString(), binding);
    }
    if (this.pendingProjectOpens.has(window) || this.pendingPackOpens.has(window) ||
        this.pendingOwnedOpens.has(window)) {
      throw new Error("A browser is already opening in this window.");
    }
    const pending = { input, binding, url: url.toString(), session: undefined as BrowserSessionRecord | undefined };
    this.pendingPackOpens.set(window, pending);
    let result: ReferenceBrowserOpenResult;
    try {
      result = await this.open(window, "synthetic-reference");
    } finally {
      if (this.pendingPackOpens.get(window) === pending) this.pendingPackOpens.delete(window);
    }
    if (result.kind !== "ready") {
      if (result.cleanupBrowserId) return { kind: "cleanup-pending", browserId: result.cleanupBrowserId };
      throw new Error(`The Pack reference browser is unavailable: ${result.reason}.`);
    }
    const session = pending.session!;
    try {
      this.assertCurrent(session);
      registry.assertCurrent(binding);
      return this.toStateV3(session);
    } catch (error) {
      const closed = await this.closeSession(session, "context-changed");
      if (closed.kind === "cleanup-pending") return { kind: "cleanup-pending", browserId: session.browserId };
      throw error;
    }
  }

  private async navigateOwnedReference(
    session: BrowserSessionRecord,
    referenceId: string,
    url: string,
    binding: ProjectBrowserOwnerBindingV3 | PackBrowserOwnerBinding
  ): Promise<ReferenceBrowserStateV3> {
    await this.assertProjectBindingCurrent(session);
    if (session.closed || session.projectOwnerBinding !== (binding.kind === "project" ? binding : undefined) ||
        session.packOwnerBinding !== (binding.kind !== "project" ? binding : undefined)) {
      throw new Error("The browser owner changed.");
    }
    const native = requireHost(session);
    const nativeState = native.state();
    if (nativeState.popupStatus && nativeState.popupStatus !== "none") {
      throw new Error("Close the sign-in window before navigating the main page.");
    }
    const previous = session.projectReference;
    if (previous?.connectionOperationPending) {
      throw new Error("Wait for the current site connection before opening another reference.");
    }
    const previousPageState = previous ?? session.referenceFreePage;
    if (!previousPageState || previousPageState.pageRevision >= Number.MAX_SAFE_INTEGER) {
      throw new Error("The browser page revision is unavailable.");
    }
    if (!native.navigateReferenceUrl?.(url)) {
      throw new Error("The native browser could not open that website.");
    }
    if (previous?.profileLease) this.profileProvider.release(previous.profileLease);
    const navigationGeneration = native.state().navigationGeneration;
    if (!Number.isSafeInteger(navigationGeneration) || navigationGeneration! < 1) {
      await this.closeSession(session, "operation-failed");
      throw new Error("The native browser navigation state is unavailable.");
    }
    session.navigationGeneration = navigationGeneration!;
    delete session.referenceFreePage;
    session.projectReference = {
      referenceId,
      ...(binding.kind === "project" ? { sourceUrl: url } : {}),
      pageMode: previous?.pageMode === "authenticated" ? "authenticated" : "public",
      connection: null,
      connectionRevision: previous?.connectionRevision ?? 0,
      connectionOperationPending: false,
      pageRevision: previousPageState.pageRevision + 1,
      nativePageRevision: 0,
      nativeNavigationGeneration: navigationGeneration!,
      profileLease: null,
      pageRequestIds: new Set<string>(),
      activePageReadRequestId: null
    };
    this.invalidatePageEvidence(session);
    await this.assertProjectBindingCurrent(session);
    this.emitState(session);
    return this.toStateV3(session);
  }

  async packBrowserOwner(
    window: ReferenceBrowserWindow
  ): Promise<import("../shared/reference-browser.js").PackReferenceBrowserOwnerSnapshotV3> {
    const binding = this.options.packOwners?.getBrowserBinding(window);
    if (!binding) throw new Error("The Pack browser owner is unavailable.");
    this.options.packOwners!.assertCurrent(binding);
    return binding.kind === "pack-library"
      ? {
          kind: "pack-library",
          revision: 0,
          ownerGeneration: binding.ownerGeneration,
        }
      : binding.kind === "pack-intake"
      ? {
          kind: "pack-intake",
          intakeId: binding.intakeId,
          revision: binding.revision,
          ownerGeneration: binding.ownerGeneration
        }
      : {
          kind: "pack-workspace",
          workspaceId: binding.workspaceId,
          revision: binding.revision,
          ownerGeneration: binding.ownerGeneration
        };
  }

  async packOwner(window: ReferenceBrowserWindow): Promise<{
    workspaceId: string;
    revision: number;
    ownerGeneration: number;
  }> {
    const binding = this.options.packOwners?.getBinding(window);
    if (!binding || binding.kind !== "pack-workspace") {
      throw new Error("The Pack workspace owner is unavailable.");
    }
    this.options.packOwners!.assertCurrent(binding);
    return {
      workspaceId: binding.workspaceId,
      revision: binding.revision,
      ownerGeneration: binding.ownerGeneration
    };
  }

  async navigateReference(
    window: ReferenceBrowserWindow,
    browserId: string,
    value: string
  ): Promise<ReferenceBrowserStateV3> {
    if (typeof value !== "string" || value.length > 8192) {
      throw new Error("Enter a valid website address.");
    }
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new Error("Enter a valid website address.");
    }
    if ((url.protocol !== "http:" && url.protocol !== "https:") ||
        !url.hostname || url.username || url.password) {
      throw new Error("Use an HTTP or HTTPS website address without embedded credentials.");
    }
    return this.startBrowserNavigation(
      window,
      browserId,
      (host) => host.navigateReferenceUrl?.(url.toString()) ?? false,
      "The native browser could not open that website."
    );
  }

  async goBack(window: ReferenceBrowserWindow, browserId: string): Promise<ReferenceBrowserStateV3> {
    return this.startBrowserNavigation(
      window, browserId, (host) => host.goBack?.() ?? false, "There is no previous page."
    );
  }

  async goForward(window: ReferenceBrowserWindow, browserId: string): Promise<ReferenceBrowserStateV3> {
    return this.startBrowserNavigation(
      window, browserId, (host) => host.goForward?.() ?? false, "There is no next page."
    );
  }

  async reloadReference(window: ReferenceBrowserWindow, browserId: string): Promise<ReferenceBrowserStateV3> {
    return this.startBrowserNavigation(
      window, browserId, (host) => host.reloadReference?.() ?? false, "The browser cannot reload this page."
    );
  }

  private async startBrowserNavigation(
    window: ReferenceBrowserWindow,
    browserId: string,
    start: (host: NativeWebView) => boolean,
    failureMessage: string
  ): Promise<ReferenceBrowserStateV3> {
    const session = this.requireOwnedSessionById(window, browserId);
    await this.assertProjectBindingCurrent(session);
    const host = requireHost(session);
    const nativeState = host.state();
    if (nativeState.popupStatus && nativeState.popupStatus !== "none") {
      throw new Error("Close the sign-in window before navigating the main page.");
    }
    if (!start(host)) throw new Error(failureMessage);
    this.assertCurrent(session);
    const navigationGeneration = host.state().navigationGeneration;
    if (!Number.isSafeInteger(navigationGeneration) || navigationGeneration! < 1) {
      await this.closeSession(session, "operation-failed");
      throw new Error("The native browser navigation state is unavailable.");
    }
    session.navigationGeneration = navigationGeneration!;
    const pageState = session.projectReference ?? session.referenceFreePage;
    if (!pageState) throw new Error("The browser page state is unavailable.");
    pageState.nativeNavigationGeneration = navigationGeneration!;
    pageState.nativePageRevision = 0;
    pageState.pageRevision++;
    this.invalidateUnsealedPageWork(session);
    await this.assertProjectBindingCurrent(session);
    this.emitState(session);
    return this.toStateV3(session);
  }

  async closePopup(window: ReferenceBrowserWindow, browserId: string, generation: string): Promise<void> {
    const session = this.requireOwnedSessionById(window, browserId);
    await this.assertProjectBindingCurrent(session);
    const host = requireHost(session);
    const native = host.state();
    if (!/^[1-9][0-9]{0,19}$/u.test(generation) ||
        native.popupGeneration !== generation ||
        (native.popupStatus !== "initializing" && native.popupStatus !== "open") ||
        session.overlayLatchHeld || session.overlayHidden || session.overlayTransition) {
      throw new Error("The sign-in window is no longer available.");
    }
    if (native.popupStatus === "initializing") {
      try {
        if (!host.cancelPopupCreation || !await withDeadline(
          host.cancelPopupCreation(), operationDeadlineMs, "The sign-in window did not close in time."
        )) throw new Error("The sign-in window could not be closed.");
        await this.assertProjectBindingCurrent(session);
        if (session.lastLayout) await this.applyLayout(session, session.lastLayout);
      } catch (error) {
        await this.closeSession(session, "operation-failed");
        throw error;
      }
    } else if (!host.closePopup?.(generation)) {
      await this.closeSession(session, "operation-failed");
      throw new Error("The sign-in window could not be closed.");
    }
    this.emitState(session);
  }

  async connectSite(
    window: ReferenceBrowserWindow,
    input: ReferenceSiteActionV3
  ): Promise<ReferenceSiteConnectionV3> {
    const session = this.requireProjectSession(window, input);
    const reference = session.projectReference!;
    if (reference.connectionOperationPending ||
        (reference.connection &&
          reference.connection.state !== "disconnected" &&
          reference.connection.state !== "reauthentication-required")) {
      throw new Error("A site connection is already active.");
    }
    const currentRevision = reference.connectionRevision;
    if (currentRevision >= Number.MAX_SAFE_INTEGER) {
      await this.closeSession(session, "operation-failed");
      throw new Error("The site connection revision is exhausted.");
    }
    const connection: ReferenceSiteConnectionV3 = {
      protocolVersion: 3,
      connectionId: randomUUID(),
      referenceId: session.projectReference!.referenceId,
      connectionRevision: currentRevision + 1,
      state: "connecting"
    };
    reference.connectionOperationPending = true;
    reference.connectionRevision = connection.connectionRevision;
    reference.connection = connection;
    reference.pageMode = "authenticated";
    reference.pageRevision++;
    this.invalidatePageEvidence(session);
    this.emitState(session);
    try {
      await this.assertProjectBindingCurrent(session);
      if (reference.connection !== connection || session.closed) {
        throw new Error("The site connection changed while Connect was starting.");
      }
      const profilePath = session.profilePath;
      if (!profilePath) throw new Error("The isolated site profile is unavailable.");
      reference.profileLease = this.profileProvider.acquire({
        browserId: session.browserId,
        ownerGeneration: session.ownerGeneration,
        connectionRevision: connection.connectionRevision,
        profilePath
      });
      this.assertCurrent(session);
      await this.assertProjectBindingCurrent(session);
      if (reference.connection !== connection ||
          !this.profileProvider.isCurrent(reference.profileLease)) {
        throw new Error("The site connection changed while Connect was starting.");
      }
      return { ...connection };
    } catch (error) {
      if (reference.connection === connection) {
        if (reference.profileLease) this.profileProvider.release(reference.profileLease);
        reference.profileLease = null;
        if (reference.connectionRevision < Number.MAX_SAFE_INTEGER) {
          reference.connectionRevision++;
        }
        reference.connection = {
          ...connection,
          connectionRevision: reference.connectionRevision,
          state: "disconnected"
        };
        reference.pageRevision++;
        this.invalidatePageEvidence(session);
        this.emitState(session);
      }
      throw error;
    } finally {
      reference.connectionOperationPending = false;
    }
  }

  async completeSiteConnect(
    window: ReferenceBrowserWindow,
    input: { protocolVersion: 3; connectionId: string; expectedConnectionRevision: number }
  ): Promise<ReferenceSiteConnectionV3> {
    const session = this.requireConnectionSession(window, input);
    await this.assertProjectBindingCurrent(session);
    const current = session.projectReference!.connection!;
    if (current.state !== "connecting") {
      throw new Error("This site connection is no longer waiting for confirmation.");
    }
    if (session.projectReference!.connectionRevision >= Number.MAX_SAFE_INTEGER) {
      void this.closeSession(session, "operation-failed");
      throw new Error("The site connection revision is exhausted.");
    }
    const connection = {
      ...current,
      connectionRevision: session.projectReference!.connectionRevision + 1,
      state: "connected" as const
    };
    const lease = session.projectReference!.profileLease;
    if (!lease || !this.profileProvider.isCurrent(lease)) {
      await this.closeSession(session, "operation-failed");
      throw new Error("The isolated site profile lease is no longer active.");
    }
    session.projectReference!.connectionRevision = connection.connectionRevision;
    session.projectReference!.connection = connection;
    session.projectReference!.pageMode = "authenticated";
    session.projectReference!.pageRevision++;
    this.profileProvider.release(lease);
    session.projectReference!.profileLease = this.profileProvider.acquire({
      browserId: session.browserId,
      ownerGeneration: session.ownerGeneration,
      connectionRevision: connection.connectionRevision,
      profilePath: lease.profilePath
    });
    this.invalidatePageEvidence(session);
    this.emitState(session);
    return { ...connection };
  }

  async disconnectSite(
    window: ReferenceBrowserWindow,
    input: { protocolVersion: 3; connectionId: string; expectedConnectionRevision: number }
  ): Promise<ReferenceBrowserCloseResult> {
    const session = this.requireConnectionSession(window, input);
    await this.assertProjectBindingCurrent(session);
    const connection = session.projectReference!.connection!;
    if (session.projectReference!.connectionRevision >= Number.MAX_SAFE_INTEGER) {
      void this.closeSession(session, "operation-failed");
      throw new Error("The site connection revision is exhausted.");
    }
    session.projectReference!.connectionRevision++;
    session.projectReference!.connection = {
      ...connection,
      connectionRevision: session.projectReference!.connectionRevision,
      state: "disconnecting"
    };
    this.emitState(session);
    this.invalidatePageEvidence(session);
    const result = await this.closeSession(session);
    if (result.kind === "cleanup-pending") {
      session.projectReference!.connection = { ...connection, state: "cleanup-pending" };
      return result;
    }
    return { kind: "closed" };
  }

  async prepareReviewedPageRequest(
    window: ReferenceBrowserWindow,
    input: PrepareReviewedPageRequestV3
  ): Promise<FrozenPageRequestV3> {
    validatePageRequestPreparation(input);
    const browserId = this.windows.get(window.id);
    const session = browserId ? this.sessions.get(browserId) : undefined;
    if (!session?.projectOwnerBinding || !session.projectReference ||
        session.window !== window || session.closed) {
      throw new Error("Open a saved reference before preparing a page request.");
    }
    await this.assertConnectedPageSession(session);
    await this.syncPageRevision(session);
    const existingRequestIds = [...session.projectReference!.pageRequestIds];
    if (existingRequestIds.length > 0) {
      const onlySent = existingRequestIds.every((requestId) =>
        [...this.pageReviews.values()].some((review) =>
          review.session === session && review.preview.requestId === requestId && review.sent));
      const replaceableSnapshot = existingRequestIds.length === 1 &&
        this.pageEvidence.has(existingRequestIds[0]!) &&
        [...this.pageReviews.values()].some((review) =>
          review.session === session && review.preview.requestId === existingRequestIds[0] &&
          !review.consumed && review.preview.maySend);
      if (!onlySent && !replaceableSnapshot) {
        throw new Error("Cancel the current page request before preparing another one.");
      }
      if (onlySent) {
        for (const requestId of existingRequestIds) {
          this.invalidatePageEvidence(session, requestId);
        }
      }
    }
    const binding = session.projectOwnerBinding;
    let frozen: FrozenPageRequestV3 | undefined;
    try {
      frozen = await this.options.prepareReviewedPageRequest?.(input, {
        ownerRequestId: binding.ownerRequestId,
        ownerGeneration: binding.ownerGeneration,
        projectVersion: binding.projectVersion
      });
      if (!frozen) throw new Error("Reviewed-page chat preparation is unavailable.");
      await this.assertConnectedPageSession(session);
      await this.syncPageRevision(session);
      if (session.projectOwnerBinding !== binding ||
          frozen.ownerGeneration !== session.ownerGeneration ||
          frozen.projectVersion !== binding.projectVersion ||
          frozen.ownerRequestId !== binding.ownerRequestId ||
          frozen.pageReferenceId !== session.projectReference.referenceId ||
          !/^[a-f0-9]{64}$/u.test(frozen.requestSha256)) {
        throw new Error("The project or page changed while the chat request was prepared.");
      }
    } catch (error) {
      if (frozen) this.options.cancelReviewedPageRequest?.(frozen.requestId);
      throw error;
    }
    const stamp = this.pageStamp(session);
    this.pageRequests.set(frozen.requestId, { session, frozen: structuredClone(frozen), stamp });
    session.projectReference.pageRequestIds.add(frozen.requestId);
    this.emitPageEvidence(session, frozen.requestId, undefined, "unreviewed", false);
    return structuredClone(frozen);
  }

  async stateV3(window: ReferenceBrowserWindow, browserId: string): Promise<ReferenceBrowserStateV3> {
    const session = this.requireOwnedSessionById(window, browserId);
    await this.assertProjectBindingCurrent(session);
    // A state read must not fail while a page loads. The revision syncs after the load.
    if (session.projectReference && !session.host?.state().navigationPending) {
      await this.syncPageRevision(session);
    }
    return this.toStateV3(session);
  }

  async readPageLocal(
    window: ReferenceBrowserWindow,
    request: PageReadRequestV3
  ): Promise<ReferencePageEvidenceV3> {
    validatePageReadRequest(request);
    const session = this.requireProjectSessionById(window, request.browserId);
    const pending = this.pageRequests.get(request.requestId);
    if (!pending || pending.session !== session ||
        !session.projectReference!.pageRequestIds.has(request.requestId)) {
      throw new Error("Prepare a current chat request before reading the page.");
    }
    await this.assertConnectedPageSession(session);
    await this.syncPageRevision(session);
    const expectedStamp: PageStampV3 = {
      browserId: request.browserId,
      ownerGeneration: request.expectedOwnerGeneration,
      connectionRevision: session.projectReference!.connectionRevision,
      navigationGeneration: request.expectedNavigationGeneration,
      pageRevision: request.expectedPageRevision,
      controlEpoch: request.expectedControlEpoch
    };
    assertPageReadBinding(request, expectedStamp, pending.stamp, session);
    if (!session.visible || session.overlayHidden || session.overlayLatchHeld ||
        session.bounds.width < 1 || session.bounds.height < 1) {
      throw new Error("Show the current page before reading its visible viewport.");
    }
    if (session.projectReference!.activePageReadRequestId !== null ||
        [...this.pageReviews.values()].some((review) =>
          review.session === session && !review.consumed && !review.preview.maySend)) {
      throw new Error("Finish or cancel the current page operation before another read.");
    }
    const generation = session.generation;
    const host = requireHost(session);
    if (!host.readPageInfo || !host.pageRevision ||
        (request.representation !== "viewport" && !host.readVisiblePage) ||
        this.pageCollectorCapabilities(host).viewportRevision !== "supported" ||
        (request.representation !== "viewport" &&
          this.pageCollectorCapabilities(host).textVisibility !== "supported")) {
      throw new Error("The native host does not provide the fixed page collector.");
    }
    if (pending.representation && pending.representation !== request.representation) {
      throw new Error("Cancel the current page request before changing its representation.");
    }
    pending.representation = request.representation;
    if (host.state().navigationPending) {
      throw new Error("Wait for the current page navigation before reading it.");
    }
    let gateClosed = false;
    let rawText = "";
    let screenshot: Uint8Array | undefined;
    let viewport: VisiblePageRead["viewport"];
    let omissions: VisiblePageRead["omissions"] = [];
    let captureStartedAt = "";
    let capturedAt = "";
    session.projectReference!.activePageReadRequestId = request.requestId;
    try {
      const beforeRevision = await readHostPageRevision(host);
      if (beforeRevision !== session.projectReference!.nativePageRevision) {
        await this.syncPageRevision(session);
        throw new Error("The page changed. Read it again before review.");
      }
      if (!host.setManualInput(false) || host.state().manualInputEnabled ||
          !host.releaseFocus()) {
        await this.closeSession(session, "operation-failed");
        throw new Error("The browser input gate could not be closed for page reading.");
      }
      gateClosed = true;
      const operationStart = (this.options.now ?? Date.now)();
      const remaining = () => Math.max(1, operationDeadlineMs -
        ((this.options.now ?? Date.now)() - operationStart));
      const readObservation = async () => {
        if (!host.isPageStampCurrent?.(expectedStamp)) {
          throw new Error("The page changed during reading. Read it again before review.");
        }
        const requiresText = request.representation !== "viewport";
        const value = requiresText
          ? await withDeadline(host.readVisiblePage!(), remaining(),
            "The page read exceeded its 10-second deadline.")
          : await withDeadline(host.readPageInfo!(), remaining(),
            "The page read exceeded its 10-second deadline.");
        const observation = parseVisiblePageRead(value, requiresText);
        const text = requiresText ? observation.text : "";
        if (observation.pageRevision !== beforeRevision ||
            (requiresText && (observation.documentsEncountered ?? 0) > 16) ||
            (requiresText && Buffer.byteLength(text, "utf8") > 65_536)) {
          throw new Error("The page changed or exceeded the local read limits.");
        }
        const image = await withDeadline(host.captureLocal(), remaining(),
          "The page capture exceeded its 10-second deadline.");
        try {
          if (image.byteLength > captureLimitBytes) {
            throw new Error("The page image exceeds the 8 MiB limit.");
          }
          const dimensions = readPngDimensions(image);
          const source = this.options.createCaptureImage?.(image);
          if (source && source.isEmpty()) throw new Error("The page image is invalid.");
          const validated = validatePagePng(image);
          if (validated.width !== dimensions.width || validated.height !== dimensions.height) {
            throw new Error("The page image changed while it was captured.");
          }
          if (!host.isPageStampCurrent?.(expectedStamp) ||
              await readHostPageRevision(host, false, remaining()) !== beforeRevision) {
            throw new Error("The page changed during reading. Read it again before review.");
          }
          return {
            observation,
            text,
            textHash: requiresText ? sha256(text) : undefined,
            image,
            imageHash: sha256(image)
          };
        } catch (error) {
          image.fill(0);
          throw error;
        }
      };
      let accepted: Awaited<ReturnType<typeof readObservation>> | undefined;
      for (let attempt = 0; attempt < pageReadAttempts; attempt++) {
        const intervalStart = (this.options.now ?? Date.now)();
        const first = await readObservation();
        let second: Awaited<ReturnType<typeof readObservation>>;
        try {
          second = await readObservation();
        } catch (error) {
          first.image.fill(0);
          throw error;
        }
        const intervalEnd = (this.options.now ?? Date.now)();
        const stable = first.imageHash === second.imageHash &&
          first.textHash === second.textHash &&
          first.observation.viewport.widthCss === second.observation.viewport.widthCss &&
          first.observation.viewport.heightCss === second.observation.viewport.heightCss &&
          first.observation.viewport.dpr === second.observation.viewport.dpr &&
          first.observation.omissions.join(",") === second.observation.omissions.join(",");
        first.image.fill(0);
        if (!stable) {
          second.image.fill(0);
          continue;
        }
        accepted = second;
        captureStartedAt = new Date(intervalStart).toISOString();
        capturedAt = new Date(intervalEnd).toISOString();
        break;
      }
      if (!accepted) {
        throw new Error("The page changed between samples. Read it again before review.");
      }
      rawText = accepted.text;
      viewport = accepted.observation.viewport;
      omissions = accepted.observation.omissions;
      if (request.representation !== "text") {
        screenshot = accepted.image;
      } else {
        accepted.image.fill(0);
      }
      const afterRevision = await readHostPageRevision(host);
      if (afterRevision !== beforeRevision || !host.isPageStampCurrent?.(expectedStamp)) {
        await this.syncPageRevision(session);
        throw new Error("The page changed during reading. Read it again before review.");
      }
      this.assertCaptureCurrent(session, generation, session.controlEpoch, session.overlayEpoch);
      await this.assertConnectedPageSession(session);
      await this.syncPageRevision(session);
      if (session.projectReference!.nativePageRevision !== beforeRevision ||
          session.projectReference!.pageRevision !== request.expectedPageRevision) {
        throw new Error("The page changed during reading. Read it again before review.");
      }
      if (gateClosed) {
        const currentHost = requireHost(session);
        if (!currentHost.setManualInput(true) || !currentHost.state().manualInputEnabled) {
          await this.closeSession(session, "operation-failed");
          throw new Error("The browser input gate could not be restored.");
        }
        gateClosed = false;
      }
      await this.assertConnectedPageSession(session);
      await this.syncPageRevision(session);
      if (session.projectReference!.nativePageRevision !== beforeRevision ||
          session.projectReference!.pageRevision !== request.expectedPageRevision) {
        throw new Error("The page changed while input was restored. Read it again.");
      }
      const url = host.currentUri?.() ?? "";
      const provenance = {
        source: safePageSource(url),
        captureStartedAt,
        capturedAt,
        viewport: { ...viewport },
        coverage: "viewport-only" as const,
        omissions: [...new Set(omissions)],
        ...(accepted.observation.title
          ? { contextLabel: sanitizePageText(accepted.observation.title) } : {})
      };
      const representations: ReviewedPagePayloadV3["representations"] = {};
      if (request.representation !== "viewport") {
        representations.text = sanitizePageText(rawText);
      }
      if (screenshot) {
        const dimensions = readPngDimensions(screenshot);
        representations.png = {
          data: Uint8Array.from(screenshot),
          mimeType: "image/png",
          sha256: sha256(screenshot),
          byteLength: screenshot.byteLength,
          pixelWidth: dimensions.width,
          pixelHeight: dimensions.height
        };
      }
      const payload: ReviewedPagePayloadV3 = { representations, provenance };
      const payloadSha256 = payloadDigest(payload);
      const stamp = this.pageStamp(session);
      const evidence: ReferencePageEvidenceV3 = {
        protocolVersion: 3,
        kind: "local-only",
        evidenceId: randomUUID(),
        evidenceRevision: 1,
        browserId: session.browserId,
        requestId: request.requestId,
        referenceId: request.referenceId,
        ownerGeneration: session.ownerGeneration,
        navigationGeneration: session.navigationGeneration,
        pageRevision: session.projectReference!.pageRevision,
        stamp,
        capturedAt: provenance.capturedAt,
        provenance: structuredClone(provenance),
        representations: cloneRepresentations(representations),
        payloadSha256,
        supplyState: "unreviewed",
        maySend: false
      };
      this.pageEvidence.set(request.requestId, {
        session,
        request: pending.frozen,
        evidence,
        payload: clonePayload(payload)
      });
      this.emitPageEvidence(session, request.requestId, evidence.evidenceId, "unreviewed", false);
      return structuredClone(evidence);
    } catch (error) {
      if (isDeadlineError(error)) {
        await this.closeSession(session, "operation-failed");
      } else if (gateClosed) {
        try {
          await this.assertConnectedPageSession(session);
          const currentRevision = await readHostPageRevision(requireHost(session));
          if (currentRevision === session.projectReference!.nativePageRevision &&
              session.projectReference!.pageRevision === request.expectedPageRevision &&
              requireHost(session).setManualInput(true) &&
              requireHost(session).state().manualInputEnabled) {
            gateClosed = false;
          } else {
            await this.closeSession(session, "operation-failed");
          }
        } catch {
          await this.closeSession(session, "operation-failed");
        }
      }
      this.invalidatePageEvidence(session, request.requestId);
      this.emitPageEvidence(session, request.requestId, undefined, "failed", false);
      throw error;
    } finally {
      if (session.projectReference?.activePageReadRequestId === request.requestId) {
        session.projectReference.activePageReadRequestId = null;
      }
      rawText = "";
      screenshot?.fill(0);
    }
  }

  async beginPageReview(window: ReferenceBrowserWindow, input: BeginPageReviewV3): Promise<PageReviewPreviewV3> {
    const evidence = this.pageEvidence.get(input.requestId);
    if (!evidence || evidence.session.window !== window ||
        evidence.evidence.evidenceId !== input.evidenceId ||
        evidence.evidence.evidenceRevision !== input.expectedEvidenceRevision ||
        evidence.evidence.payloadSha256 !== input.expectedPayloadSha256 ||
        (!input.selection.text && !input.selection.png)) {
      throw new Error("The page evidence changed. Read it again before Review.");
    }
    if ([...this.pageReviews.values()].some((review) =>
      review.session === evidence.session &&
      review.preview.requestId === input.requestId && !review.consumed)) {
      throw new Error("A page review is already active for this browser.");
    }
    await this.assertCurrentPageEvidence(evidence.session, evidence.evidence);
    const payload: ReviewedPagePayloadV3 = {
      provenance: structuredClone(evidence.payload.provenance),
      representations: {
        ...(input.selection.text && evidence.payload.representations.text !== undefined
          ? { text: evidence.payload.representations.text } : {}),
        ...(input.selection.png && evidence.payload.representations.png
          ? { png: clonePng(evidence.payload.representations.png) } : {})
      }
    };
    if (!Object.keys(payload.representations).length) {
      throw new Error("Select at least one captured page representation.");
    }
    const preview: PageReviewPreviewV3 = {
      protocolVersion: 3,
      reviewId: randomUUID(),
      reviewRevision: 1,
      requestId: input.requestId,
      evidenceId: evidence.evidence.evidenceId,
      payloadSha256: payloadDigest(payload),
      payload,
      supplyState: "reviewed",
      maySend: true
    };
    this.pageReviews.set(preview.reviewId, {
      session: evidence.session,
      request: evidence.request,
      evidence: evidence.evidence,
      preview,
      consumed: false,
      sent: false
    });
    this.emitPageEvidence(evidence.session, input.requestId, evidence.evidence.evidenceId,
      "reviewed", true, preview.reviewId, preview.reviewRevision);
    return structuredClone(preview);
  }

  async updatePageReview(window: ReferenceBrowserWindow, input: UpdatePageReviewV3): Promise<PageReviewPreviewV3> {
    const record = this.pageReviews.get(input.reviewId);
    if (!record || record.session.window !== window || record.consumed ||
        record.preview.reviewRevision !== input.expectedReviewRevision) {
      throw new Error("The page review changed. Open the current review again.");
    }
    await this.assertCurrentPageEvidence(record.session, record.evidence);
    if (record.preview.reviewRevision !== input.expectedReviewRevision) {
      throw new Error("The page review changed while the update was being checked.");
    }
    if (record.preview.reviewRevision >= Number.MAX_SAFE_INTEGER) {
      this.invalidatePageEvidence(record.session);
      throw new Error("The page review revision is exhausted.");
    }
    const source = this.pageEvidence.get(record.preview.requestId);
    if (!source || source.session !== record.session) {
      throw new Error("The selected page snapshot is no longer available.");
    }
    const selection = input.selection ?? {
      text: record.preview.payload.representations.text !== undefined,
      png: record.preview.payload.representations.png !== undefined
    };
    if ((!selection.text && !selection.png) ||
        (selection.text && source.payload.representations.text === undefined) ||
        (selection.png && source.payload.representations.png === undefined)) {
      throw new Error("Select visible text, the viewport image, or both.");
    }
    const payload = clonePayload(source.payload);
    if (!selection.text) {
      delete payload.representations.text;
    }
    if (!selection.png) {
      delete payload.representations.png;
    }
    if (input.textRanges !== undefined) {
      if (payload.representations.text === undefined) {
        throw new Error("This review has no text to redact.");
      }
      payload.representations.text = redactTextRanges(payload.representations.text, input.textRanges);
    }
    if (input.imageRedactions !== undefined) {
      const png = payload.representations.png;
      if (!png) throw new Error("This review has no image to redact.");
      if (input.imageRedactions.length > 0) {
        const redacted = redactPng(png.data, input.imageRedactions);
        png.data.fill(0);
        payload.representations.png = {
          ...png,
          data: redacted.data,
          byteLength: redacted.data.byteLength,
          pixelWidth: redacted.width,
          pixelHeight: redacted.height,
          sha256: sha256(redacted.data)
        };
      }
    }
    const preview: PageReviewPreviewV3 = {
      ...record.preview,
      reviewRevision: record.preview.reviewRevision + 1,
      payload,
      payloadSha256: payloadDigest(payload),
      supplyState: "reviewed",
      maySend: true
    };
    record.preview.payload.representations.png?.data.fill(0);
    record.preview = preview;
    this.emitPageEvidence(record.session, preview.requestId, preview.evidenceId,
      "reviewed", true, preview.reviewId, preview.reviewRevision);
    return structuredClone(preview);
  }

  async sendWithReviewedPage(
    window: ReferenceBrowserWindow,
    input: { requestId: string; reviewId: string; expectedReviewRevision: number; expectedPayloadSha256: string }
  ): Promise<ChatBatchSendResult> {
    const record = this.pageReviews.get(input.reviewId);
    if (!record || record.session.window !== window || record.consumed ||
        record.preview.requestId !== input.requestId ||
        record.preview.reviewRevision !== input.expectedReviewRevision ||
        record.preview.payloadSha256 !== input.expectedPayloadSha256 ||
        record.preview.supplyState !== "reviewed" || !record.preview.maySend) {
      throw new Error("The current reviewed page is not eligible for Send.");
    }
    record.consumed = true;
    record.preview = { ...record.preview, supplyState: "reviewed", maySend: false };
    this.emitPageEvidence(record.session, input.requestId, record.evidence.evidenceId,
      "submitting", false, record.preview.reviewId, record.preview.reviewRevision);
    const envelope: ReviewedPageEnvelopeV3 = {
      protocolVersion: 3,
      requestId: record.request.requestId,
      requestSha256: record.request.requestSha256,
      reviewId: record.preview.reviewId,
      reviewRevision: record.preview.reviewRevision,
      stamp: record.evidence.stamp,
      payloadSha256: record.preview.payloadSha256,
      payload: clonePayload(record.preview.payload)
    };
    try {
      await this.assertCurrentPageEvidence(record.session, record.evidence);
      if (!this.options.assertReviewedPageReady) {
        throw new Error("Reviewed-page Send is unavailable.");
      }
      await this.options.assertReviewedPageReady(record.request.requestId);
      await this.assertCurrentPageEvidence(record.session, record.evidence);
      const result = await this.options.sendReviewedPage?.(envelope, {
        assertCurrent: async () => {
          await this.assertCurrentPageEvidence(record.session, record.evidence);
        },
        beforeDispatch: () => {
          const currentEvidence = this.pageEvidence.get(input.requestId);
          const currentRequest = this.pageRequests.get(input.requestId);
          const session = record.session;
          const host = requireHost(session);
          const reference = session.projectReference;
          const binding = session.projectOwnerBinding;
          const nativeState = host.state();
          const hasText = record.preview.payload.representations.text !== undefined;
          const hasPng = record.preview.payload.representations.png !== undefined;
          const representationMatches = currentRequest?.representation === "text"
            ? hasText && !hasPng
            : currentRequest?.representation === "viewport"
              ? !hasText && hasPng
              : currentRequest?.representation === "text-and-viewport" && hasText && hasPng;
          if (this.pageReviews.get(input.reviewId) !== record ||
              currentEvidence?.evidence !== record.evidence ||
              currentEvidence?.request !== record.request ||
              currentRequest?.frozen !== record.request ||
              !record.consumed || record.sent ||
              record.preview.reviewRevision !== input.expectedReviewRevision ||
              record.preview.payloadSha256 !== input.expectedPayloadSha256 ||
              payloadDigest(record.preview.payload) !== input.expectedPayloadSha256 ||
              !representationMatches ||
              !this.isCurrent(session) ||
              !reference ||
              !this.hasCurrentPageAccess(session) ||
              !binding || this.options.projectOwnerResolver?.getBinding(session.window) !== binding ||
              record.evidence.browserId !== session.browserId ||
              record.evidence.ownerGeneration !== session.ownerGeneration ||
              record.evidence.stamp.connectionRevision !== reference.connectionRevision ||
              !nativeState.ready || nativeState.processFailed) {
            throw new Error("The reviewed page changed before Send.");
          }
        }
      });
      if (!result) throw new Error("Reviewed-page Send is unavailable.");
      await this.assertCurrentPageEvidence(record.session, record.evidence);
      record.preview = { ...record.preview, supplyState: "reviewed", maySend: false };
      record.sent = true;
      this.emitPageEvidence(record.session, input.requestId, record.evidence.evidenceId,
        "sent", false, record.preview.reviewId, record.preview.reviewRevision);
      return result;
    } catch (error) {
      record.preview = { ...record.preview, supplyState: "reviewing", maySend: false };
      this.emitPageEvidence(record.session, input.requestId, record.evidence.evidenceId,
        "failed", false, record.preview.reviewId, record.preview.reviewRevision);
      throw error;
    } finally {
      envelope.payload.representations.png?.data.fill(0);
    }
  }

  async cancelPageRead(window: ReferenceBrowserWindow, requestId: string): Promise<void> {
    const pending = this.pageRequests.get(requestId);
    if (!pending || pending.session.window !== window) return;
    const activeRead = pending.session.projectReference?.activePageReadRequestId === requestId;
    this.invalidatePageEvidence(pending.session, requestId);
    if (activeRead) await this.closeSession(pending.session);
  }

  async layout(
    window: ReferenceBrowserWindow,
    browserId: string,
    layout: ReferenceBrowserLayout
  ): Promise<void> {
    const session = this.requireLayoutSession(window, browserId);
    this.assertBindingCurrent(session);
    const native = session.host?.state();
    if (!native?.ready || native.processFailed || !native.inputGateReady ||
        (session.browserId !== browserId && !native.loaded)) return;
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
    await this.applyLayout(session, layout);
  }

  private requireLayoutSession(
    window: ReferenceBrowserWindow,
    browserId: string
  ): BrowserSessionRecord {
    const requested = this.sessions.get(browserId);
    if (requested && requested.window === window && !requested.closed) return requested;
    if (requested && requested.window !== window) {
      throw new Error("This fixture browser is not available to this window.");
    }
    const terminal = this.terminalStates.get(browserId);
    const activeId = this.windows.get(window.id);
    const active = activeId ? this.sessions.get(activeId) : undefined;
    if (terminal?.windowId === window.id && terminal.owned && active &&
        active.browserId !== browserId &&
        active.ownerGeneration === terminal.state.ownerGeneration &&
        sameOwner(active.owner, terminal.owner) &&
        (active.projectOwnerBinding || active.packOwnerBinding) &&
        this.isCurrent(active)) {
      return active;
    }
    throw new Error("This fixture browser is not available to this window.");
  }

  private async applyLayout(session: BrowserSessionRecord, layout: ReferenceBrowserLayout): Promise<void> {
    const [contentWidth, contentHeight] = session.window.getContentSize();
    if (session.viewportOverride) session.viewportRestoreLayout = { ...layout };
    const layoutForScale = session.viewportOverride
      ? (session.viewportRestoreLayout ?? session.lastLayout ?? layout)
      : layout;
    const scaleFactor = this.browserScaleFactor(session, layoutForScale);
    const fittedBounds = toPhysicalBounds(layout, contentWidth, contentHeight,
      scaleFactor);
    const paneVisible = this.windows.get(session.window.id) === session.browserId &&
      fittedBounds.width > 0 && fittedBounds.height > 0 &&
      !session.overlayLatchHeld && !session.overlayHidden;
    const viewportLayout = session.viewportOverride
      ? toViewportLayoutBounds(
          layoutForScale,
          session.viewportOverride,
          contentWidth,
          contentHeight,
          scaleFactor,
          paneVisible,
          session.backgroundLayout?.bounds,
        )
      : null;
    const bounds = viewportLayout?.bounds ?? fittedBounds;
    const host = requireHost(session);
    const zoom = viewportLayout?.zoom ?? (layout.zoom ?? 1);
    const paneLayout = { bounds: { ...fittedBounds }, zoom: layout.zoom ?? 1 };
    if (session.viewportOverride && paneVisible) {
      session.viewportRestoreBackgroundLayout = paneLayout;
    }
    if (host.state().popupStatus === "initializing") {
      if (bounds.width < 1 || bounds.height < 1 || session.overlayLatchHeld || session.overlayHidden) {
        try {
          if (!host.cancelPopupCreation || !await withDeadline(
            host.cancelPopupCreation(), operationDeadlineMs, "The sign-in window did not close in time."
          )) throw new Error("The sign-in window could not be closed.");
          this.assertCurrent(session);
        } catch (error) {
          await this.closeSession(session, "operation-failed");
          throw error;
        }
      } else {
        if (!host.setBounds(bounds.x, bounds.y, bounds.width, bounds.height)) {
          await this.closeSession(session, "operation-failed");
          throw new Error("The native browser layout failed.");
        }
        if (host.setZoomFactor && !host.setZoomFactor(zoom)) {
          await this.closeSession(session, "operation-failed");
          throw new Error("The native browser scale failed.");
        }
        session.lastLayoutSequence = layout.sequence;
        session.lastLayout = { ...layout };
        if (!session.viewportOverride) session.lastVisibleZoom = zoom;
        else if (paneVisible) session.lastVisibleZoom = paneLayout.zoom;
        session.bounds = bounds;
        session.captureBounds = { x: 0, y: 0, width: bounds.width, height: bounds.height };
        session.scaleFactor = scaleFactor;
        return;
      }
    }
    let shouldShow = paneVisible && host.state().loaded;
    const keepBackgroundViewport = !shouldShow &&
      (bounds.width < 1 || bounds.height < 1) &&
      this.isPackBackgroundEligible(session);
    const effectiveBounds = keepBackgroundViewport
      ? (session.backgroundLayout?.bounds.width && session.backgroundLayout.bounds.height
          ? session.backgroundLayout.bounds
          : { x: 0, y: 0, width: 1280, height: 800 })
      : bounds;
    const effectiveZoom = keepBackgroundViewport && (bounds.width < 1 || bounds.height < 1)
      ? (session.backgroundLayout?.zoom && session.backgroundLayout.zoom > 0
          ? session.backgroundLayout.zoom
          : session.lastVisibleZoom && session.lastVisibleZoom > 0
            ? session.lastVisibleZoom
          : 1)
      : zoom;
    this.reportLayoutDiagnostic(session, "apply-layout", {
      shouldShow,
      keepBackgroundViewport,
      bounds: effectiveBounds,
      visible: session.visible,
    });
    const isUnloaded = () => {
      const state = host.state();
      return state.ready && !state.loaded && !state.processFailed && state.inputGateReady;
    };
    if (!shouldShow && session.controlState === "manual" &&
        host.state().manualInputEnabled) {
      if (!host.releaseFocus()) {
        await this.closeSession(session, "operation-failed");
        throw new Error("The native browser focus could not be released.");
      }
      if (!host.setManualInput(false) || host.state().manualInputEnabled) {
        await this.closeSession(session, "operation-failed");
        throw new Error("The native browser input gate could not be closed.");
      }
    }
    if (!host.setBounds(effectiveBounds.x, effectiveBounds.y, effectiveBounds.width, effectiveBounds.height)) {
      if (host.setVisible(false)) session.visible = false;
      void this.closeSession(session, "operation-failed");
      throw new Error("The native browser layout failed.");
    }
    if (host.setZoomFactor && !host.setZoomFactor(effectiveZoom)) {
      await this.closeSession(session, "operation-failed");
      throw new Error("The native browser scale failed.");
    }
    if (shouldShow && isUnloaded()) shouldShow = false;
    if (shouldShow && session.controlState === "manual" &&
        !host.state().manualInputEnabled && !host.setManualInput(true)) {
      if (isUnloaded()) {
        shouldShow = false;
      } else {
        await this.closeSession(session, "operation-failed");
        throw new Error("The native browser input gate could not be opened.");
      }
    }
    if (!host.setVisible(shouldShow)) {
      if (shouldShow && isUnloaded() && host.setVisible(false)) {
        shouldShow = false;
      } else {
        if (host.setVisible(false)) session.visible = false;
        void this.closeSession(session, "operation-failed");
        throw new Error("The native browser visibility update failed.");
      }
    }
    // Hiding the browser is not a control handoff. When the input gate is closed,
    // the hidden page cannot receive input, so a failed focus release keeps the session.
    if (!shouldShow && !host.releaseFocus() && host.state().manualInputEnabled) {
      await this.closeSession(session, "operation-failed");
      throw new Error("The native browser focus could not be released.");
    }
    session.lastLayoutSequence = layout.sequence;
    if (!keepBackgroundViewport && effectiveBounds.width > 0 && effectiveBounds.height > 0) {
      if (!session.viewportOverride) {
        session.backgroundLayout = {
          bounds: { ...effectiveBounds },
          zoom: effectiveZoom,
        };
        session.lastVisibleZoom = effectiveZoom;
      } else if (paneVisible) {
        session.backgroundLayout = paneLayout;
        session.lastVisibleZoom = paneLayout.zoom;
      }
    }
    session.lastLayout = { ...layout };
    session.bounds = effectiveBounds;
    // WebView2 captures the device-pixel surface, so ZoomFactor does not change the PNG size.
    session.captureBounds = { x: 0, y: 0, width: effectiveBounds.width, height: effectiveBounds.height };
    session.scaleFactor = scaleFactor;
    session.visible = shouldShow;
    this.reportLayoutDiagnostic(session, "visibility-applied", {
      shouldShow,
      keepBackgroundViewport,
      bounds: effectiveBounds,
      visible: session.visible,
    });
    this.options.onCursorOverlayLayoutChanged?.(session.window, session.browserId);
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
      inputReleased = !host.state().manualInputEnabled ||
        (host.releaseFocus() && host.setManualInput(false) && !host.state().manualInputEnabled);
    } catch {
      inputReleased = false;
    }
    if (!inputReleased) {
      await this.closeSession(session, "operation-failed");
      return this.terminalState(session);
    }

    try {
      if (host.state().popupStatus === "initializing" &&
          (!host.cancelPopupCreation || !await withDeadline(
            host.cancelPopupCreation(), operationDeadlineMs, "The sign-in window did not close in time."
          ))) throw new Error("The sign-in window could not be closed.");
      await withDeadline(
        this.drainPendingCaptures(session, this.isPackBackgroundEligible(session)),
        operationDeadlineMs,
        "The browser overlay handoff timed out.");
      if (session.driver && !this.isPackBackgroundEligible(session)) {
        await withDeadline(session.driver.drain(), operationDeadlineMs,
          "The browser overlay handoff timed out.");
      }
      this.assertTransitionCurrent(session, generation);
    } catch {
      await this.closeSession(session, "operation-failed");
      return this.terminalState(session);
    }

    const hidden = host.setVisible(false);
    const focusReleased = host.releaseFocus() || !host.state().manualInputEnabled;
    if (!hidden || !focusReleased) {
      await this.closeSession(session, "operation-failed");
      return this.terminalState(session);
    }
    for (const other of this.sessions.values()) {
      if (other !== session && other.window === window && !other.closed && other.visible) {
        other.host?.setVisible(false);
        other.host?.releaseFocus();
        if (other.host?.state().manualInputEnabled) other.host.setManualInput(false);
        other.visible = false;
        this.emitState(other);
      }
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
    return this.captureSession(window, browserId, false);
  }

  /**
   * Captures a temporary in-memory PNG of the active embedded browser before
   * an overlay menu hides the native WebView2 child.
   */
  async captureOverlaySnapshot(
    window: ReferenceBrowserWindow,
    input: ReferenceBrowserOverlaySnapshotRequest
  ): Promise<ReferenceBrowserOverlaySnapshot> {
    const session = this.requireSession(window, input.browserId);
    this.assertCurrent(session);
    if (this.windows.get(window.id) !== session.browserId) {
      throw new Error("Only the active browser can be captured.");
    }
    if (session.sourceKind !== "project" && session.sourceKind !== "pack") {
      throw new Error("Overlay snapshots are only available for the embedded workspace browser.");
    }
    if (!Number.isSafeInteger(input.expectedOwnerGeneration) ||
        !Number.isSafeInteger(input.expectedOverlayEpoch) ||
        session.ownerGeneration !== input.expectedOwnerGeneration ||
        session.overlayEpoch !== input.expectedOverlayEpoch) {
      throw new Error("The browser overlay capture request is stale.");
    }
    if (session.overlayLatchHeld || session.overlayHidden || session.overlayTransition ||
        !session.visible || session.bounds.width < 1 || session.bounds.height < 1 ||
        session.captureBounds.width < 1 || session.captureBounds.height < 1) {
      throw new Error("Show the browser before capturing it.");
    }
    if (session.controlState !== "agent" && session.controlState !== "manual") {
      throw new Error("The browser capture is not available during handoff.");
    }
    const generation = session.generation;
    const controlEpoch = session.controlEpoch;
    const overlayEpoch = session.overlayEpoch;
    const host = requireHost(session);
    let pending: Promise<Uint8Array>;
    try {
      pending = host.captureLocal();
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
      false,
      true
    );
    session.pendingCaptures.add(operation);
    try {
      const capture = await operation;
      if (this.windows.get(window.id) !== session.browserId ||
          session.ownerGeneration !== input.expectedOwnerGeneration ||
          session.overlayEpoch !== input.expectedOverlayEpoch) {
        capture.png.fill(0);
        throw new Error("The browser overlay capture request is stale.");
      }
      return {
        kind: "overlay-snapshot",
        browserId: session.browserId,
        ownerGeneration: session.ownerGeneration,
        navigationGeneration: session.navigationGeneration,
        overlayEpoch: session.overlayEpoch,
        png: capture.png,
        pixelWidth: capture.pixelWidth,
        pixelHeight: capture.pixelHeight
      };
    } finally {
      session.pendingCaptures.delete(operation);
      session.pendingBackgroundCaptures.delete(operation);
    }
  }

  /**
   * Captures the shared Pack page for the `pack_capture_evidence` path only.
   * The Pack workspace masks the capture automatically or keeps it pending for author review.
   * Send consent stays a separate author decision.
   */
  async capturePackEvidence(
    window: ReferenceBrowserWindow,
    browserId: string
  ): Promise<ReferenceBrowserCapture> {
    return this.captureSession(window, browserId, true);
  }

  /**
   * Waits for an in-flight Pack evidence capture to settle after its tool call stops.
   * The browser session and sharing stay open; a native capture that hangs closes the
   * session through its own deadline in captureToResult.
   */
  async cancelPackEvidence(
    window: ReferenceBrowserWindow,
    browserId: string,
  ): Promise<void> {
    const session = this.sessions.get(browserId);
    if (!session || session.window !== window || session.sourceKind !== "pack") return;
    await this.drainPendingCaptures(session);
  }

  private async captureSession(
    window: ReferenceBrowserWindow,
    browserId: string,
    allowPack: boolean
  ): Promise<ReferenceBrowserCapture> {
    const session = this.requireSession(window, browserId);
    this.assertCurrent(session);
    if (session.sourceKind === "pack" && !allowPack) {
      throw new Error("Pack browser screenshots are not available.");
    }
    if (allowPack && session.sourceKind === "project") {
      throw new Error("Pack evidence can only come from the shared Pack browser.");
    }
    // A Pack run captures evidence while the author is on another page. The hidden page keeps
    // its background viewport, so the native capture has the same size as a visible capture.
    const background = allowPack && session.sourceKind === "pack" &&
      this.isPackBackgroundEligible(session);
    if (background) this.ensureBackgroundLogicalViewport(session);
    if (background
      ? session.captureBounds.width < 1 || session.captureBounds.height < 1
      : session.overlayLatchHeld || session.overlayHidden ||
        !session.visible || session.bounds.width < 1 || session.bounds.height < 1) {
      throw new Error(session.sourceKind === "fixture"
        ? "Show the fixture browser before capturing it."
        : "Show the browser before capturing it.");
    }
    if (session.controlState !== "agent" && session.controlState !== "manual") {
      throw new Error(session.sourceKind === "fixture"
        ? "The fixture browser capture is not available during handoff."
        : "The browser capture is not available during handoff.");
    }
    const generation = session.generation;
    const controlEpoch = session.controlEpoch;
    const overlayEpoch = session.overlayEpoch;
    const host = requireHost(session);
    const driver = session.driver && session.controlState === "agent" ? session.driver : null;
    const pageAddress = allowPack && session.sourceKind === "pack"
      ? host.currentUri?.() ?? null
      : null;
    if (allowPack && session.sourceKind === "pack" &&
        (!pageAddress || !isAllowedPublicReferenceUrl(pageAddress))) {
      throw new Error("The shared Pack page has no public address to capture.");
    }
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
      driver !== null,
      driver !== null || session.sourceKind === "project",
      background,
    );
    session.pendingCaptures.add(operation);
    if (background) session.pendingBackgroundCaptures.add(operation);
    try {
      const capture = await operation;
      if (!allowPack) return capture;
      if (session.sourceKind === "fixture") {
        return { ...capture, origin: { kind: "synthetic-fixture", fixtureId: "synthetic-reference" } };
      }
      if (host.currentUri?.() !== pageAddress) {
        capture.png.fill(0);
        throw new Error("The shared Pack page changed during capture.");
      }
      return { ...capture, origin: { kind: "public-web", url: pageAddress! } };
    } finally {
      session.pendingCaptures.delete(operation);
      session.pendingBackgroundCaptures.delete(operation);
    }
  }

  private async captureToResult(
    session: BrowserSessionRecord,
    pending: Promise<Uint8Array>,
    generation: number,
    controlEpoch: number,
    overlayEpoch: number,
    fromDriver: boolean,
    allowSingleAxisExcess = false,
    allowBackground = false,
  ): Promise<ReferenceBrowserCapture> {
    const host = requireHost(session);
    pending.then((bytes) => {
      if (!this.isCaptureCurrent(session, generation, controlEpoch, overlayEpoch, allowBackground)) {
        bytes.fill(0);
      }
    }, () => undefined);

    let capturedBytes: Uint8Array | undefined;
    let normalizedBytes: Uint8Array | undefined;
    try {
      const png = await withDeadline(pending, operationDeadlineMs, "Browser capture timed out.");
      capturedBytes = png;
      this.assertCaptureCurrent(session, generation, controlEpoch, overlayEpoch, allowBackground);
      if (png.byteLength > captureLimitBytes) {
        throw new Error("The browser capture exceeds the 8 MiB limit.");
      }
      const dimensions = readPngDimensions(png);
      let outputPng = png;
      if (dimensions.width !== session.captureBounds.width ||
          dimensions.height !== session.captureBounds.height) {
        const scaleFactor = session.scaleFactor;
        if (!canCropQuantizationExcess(
          dimensions, session.captureBounds, scaleFactor, allowSingleAxisExcess
        )) {
          host.reportCaptureViewportMismatch(
            session.captureBounds.width,
            session.captureBounds.height,
            dimensions.width,
            dimensions.height,
            scaleFactor
          );
          throw new Error("The captured image does not match the browser viewport.");
        }
        normalizedBytes = cropPngToViewport(
          png,
          dimensions,
          session.captureBounds,
          this.options.createCaptureImage ?? createNativeCaptureImage
        );
        outputPng = normalizedBytes;
        if (outputPng.buffer !== png.buffer) png.fill(0);
      }
      if (outputPng.byteLength > captureLimitBytes) {
        throw new Error("The browser capture exceeds the 8 MiB limit.");
      }
      const finalDimensions = outputPng === png ? dimensions : readPngDimensions(outputPng);
      if (finalDimensions.width !== session.captureBounds.width ||
          finalDimensions.height !== session.captureBounds.height) {
        host.reportCaptureViewportMismatch(
          session.captureBounds.width,
          session.captureBounds.height,
          finalDimensions.width,
          finalDimensions.height,
          session.scaleFactor
        );
        throw new Error("The captured image does not match the browser viewport.");
      }
      this.assertCaptureCurrent(session, generation, controlEpoch, overlayEpoch, allowBackground);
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

  async cancel(
    window: ReferenceBrowserWindow,
    browserId: string,
  ): Promise<ReferenceBrowserCloseResult> {
    const activeSession = this.sessions.get(browserId);
    if (activeSession?.window === window &&
        this.options.isSharedWithLiveAgentRequest?.(window, browserId)) {
      throw new Error("The shared browser is still in use by a Pack run.");
    }
    const session = this.sessions.get(browserId);
    if (!session) {
      const pending = this.pendingProfileCleanup.get(browserId);
      if (pending) {
        if (pending.window !== window) throw new Error("This browser belongs to another window.");
        return this.closeSession(pending);
      }
      return this.closeResults.get(browserId)
        ? await this.closeResults.get(browserId)!
        : { kind: "closed" };
    }
    if (session.window !== window) throw new Error("This browser belongs to another window.");
    return this.closeSession(session);
  }

  async close(
    window: ReferenceBrowserWindow,
    browserId: string,
    explicit = false,
  ): Promise<ReferenceBrowserCloseResult> {
    const session = this.sessions.get(browserId);
    if (!explicit && session?.window === window &&
        this.options.isSharedWithLiveAgentRequest?.(window, browserId)) {
      throw new Error("The shared browser is still in use by a Pack run.");
    }
    if (!session) {
      const pending = this.pendingProfileCleanup.get(browserId);
      if (pending) {
        if (pending.window !== window) throw new Error("This browser belongs to another window.");
        return this.closeSession(pending);
      }
      return this.closeResults.get(browserId)
        ? await this.closeResults.get(browserId)!
        : { kind: "closed" };
    }
    if (session.window !== window) throw new Error("This browser belongs to another window.");
    return this.closeSession(session);
  }

  listPendingCleanup(window: ReferenceBrowserWindow): string[] {
    return [...this.pendingProfileCleanup.values()]
      .filter((session) => session.window === window && session.closed)
      .map((session) => session.browserId);
  }

  canShowOverlay(window: ReferenceBrowserWindow, browserId: string | null): boolean {
    const activeId = this.windows.get(window.id);
    return [...this.sessions.values()].every((session) =>
      session.window !== window || session.browserId === browserId ||
      (session.overlayHidden && !session.overlayTransition) ||
      (activeId !== session.browserId && !session.visible && !session.overlayTransition)
    ) && [...this.pendingProfileCleanup.values()].every((session) =>
      session.window !== window || !session.host ||
      session.hostCloseAcknowledged
    );
  }

  activeState(window: ReferenceBrowserWindow): ReferenceBrowserApiState | null {
    const activeId = this.windows.get(window.id);
    const active = activeId ? this.sessions.get(activeId) : undefined;
    const session = active && active.window === window && !active.closed
      ? active
      : [...this.sessions.values()].find((item) => item.window === window && !item.closed);
    if (!session || session.closed) return null;
    return session.projectReference || session.referenceFreePage
      ? this.toStateV3(session)
      : this.toState(session);
  }

  async retryCleanup(window: ReferenceBrowserWindow, browserId: string): Promise<ReferenceBrowserCloseResult> {
    const pending = this.pendingProfileCleanup.get(browserId);
    if (pending) {
      if (pending.window !== window) throw new Error("This browser belongs to another window.");
      return this.closeSession(pending);
    }
    if (this.sessions.has(browserId)) throw new Error("This browser is not awaiting cleanup.");
    return { kind: "closed" };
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
    if (session.projectReference || session.referenceFreePage) {
      return this.takeOverProject(session, expectedControlEpoch);
    }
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
    if (session.projectReference || session.referenceFreePage) {
      return this.returnProject(session, expectedControlEpoch);
    }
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
      if (observation.byteLength > captureLimitBytes) {
        throw new Error("The current browser viewport is invalid.");
      }
      const dimensions = readPngDimensions(observation);
      if ((dimensions.width !== session.captureBounds.width ||
           dimensions.height !== session.captureBounds.height) &&
          canCropQuantizationExcess(
            dimensions, session.captureBounds, session.scaleFactor, true
          )) {
        const raw = observation;
        observation = cropPngToViewport(
          raw,
          dimensions,
          session.captureBounds,
          this.options.createCaptureImage ?? createNativeCaptureImage
        );
        if (observation.buffer !== raw.buffer) raw.fill(0);
      }
      if (!matchesPngViewport(observation, session.captureBounds)) {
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

  private async takeOverProject(
    session: BrowserSessionRecord,
    expectedControlEpoch: number
  ): Promise<ReferenceBrowserState> {
    this.assertCurrent(session);
    if (!Number.isSafeInteger(expectedControlEpoch) ||
        expectedControlEpoch !== session.controlEpoch ||
        session.controlEpoch >= Number.MAX_SAFE_INTEGER ||
        session.controlState !== "agent" || !session.visible ||
        session.overlayLatchHeld || session.overlayHidden || session.overlayTransition ||
        session.projectReference?.activePageReadRequestId) {
      throw new Error("The browser handoff request is stale or unavailable.");
    }
    const deadline = performance.now() + operationDeadlineMs;
    const generation = session.generation;
    const overlayEpoch = session.overlayEpoch;
    const epoch = ++session.controlEpoch;
    session.controlState = "taking-over";
    this.emitState(session);
    try {
      await handoffWait(deadline, () => this.drainPendingCaptures(session));
      await handoffWait(deadline, () => this.assertProjectBindingCurrent(session));
      this.assertTransitionCurrent(session, generation, epoch, "taking-over", overlayEpoch);
      const host = requireHost(session);
      if (!host.setManualInput(true) || !host.state().inputGateReady ||
          !host.state().manualInputEnabled) {
        throw new Error("The native browser input gate could not be opened.");
      }
      this.assertTransitionCurrent(session, generation, epoch, "taking-over", overlayEpoch);
      if (performance.now() >= deadline) throw new DeadlineError("The browser handoff timed out.");
      session.controlState = "manual";
      this.emitState(session);
      return this.toState(session);
    } catch (error) {
      if (error instanceof OverlayTransitionSupersededError) return this.toState(session);
      await this.closeSession(session, "operation-failed");
      return this.terminalState(session);
    }
  }

  private async returnProject(
    session: BrowserSessionRecord,
    expectedControlEpoch: number,
    retryOnNavigation = false,
    deadline = performance.now() + operationDeadlineMs,
    approvedOrigin?: string,
    allowBackground = false,
  ): Promise<ReferenceBrowserState> {
    this.assertCurrent(session);
    const background = allowBackground && this.isPackBackgroundEligible(session);
    if (!Number.isSafeInteger(expectedControlEpoch) ||
        expectedControlEpoch !== session.controlEpoch ||
        session.controlEpoch >= Number.MAX_SAFE_INTEGER ||
        session.controlState !== "manual" ||
        (!background && (!session.visible ||
          session.bounds.width < 1 || session.bounds.height < 1 ||
          session.overlayLatchHeld || session.overlayHidden || session.overlayTransition)) ||
        session.projectReference?.activePageReadRequestId) {
      throw new Error("The browser handoff request is stale or unavailable.");
    }
    const generation = session.generation;
    const overlayEpoch = session.overlayEpoch;
    const epoch = ++session.controlEpoch;
    session.controlState = "returning";
    this.emitState(session);
    let capture: ReferenceBrowserCapture | undefined;
    let active = true;
    try {
      const host = requireHost(session);
      const initialNative = host.state();
      if (retryOnNavigation && initialNative.ready && !initialNative.processFailed &&
          (!initialNative.popupStatus || initialNative.popupStatus === "none") &&
          (!initialNative.loaded || initialNative.navigationPending)) {
        throw new NavigationChangedDuringHandoffError();
      }
      if (!host.releaseFocus() || !host.setManualInput(false) ||
          !host.state().inputGateReady || host.state().manualInputEnabled) {
        throw new Error("The native browser input gate could not be closed.");
      }
      await handoffWait(deadline, () => this.drainPendingCaptures(session));
      await handoffWait(deadline, () => this.assertProjectBindingCurrent(session));
      this.assertTransitionCurrent(session, generation, epoch, "returning", overlayEpoch);
      const before = host.state();
      if (!before.ready || before.processFailed ||
          (before.popupStatus && before.popupStatus !== "none") ||
          !Number.isSafeInteger(before.navigationGeneration) || before.navigationGeneration! < 1) {
        throw new Error("The current page is unavailable.");
      }
      if (!before.loaded || before.navigationPending) {
        if (retryOnNavigation) throw new NavigationChangedDuringHandoffError();
        throw new Error("The current page is unavailable.");
      }
      if (!matchesApprovedHandoffOrigin(host, approvedOrigin)) {
        throw new NavigationChangedDuringHandoffError();
      }
      if (background) {
        this.ensureBackgroundLogicalViewport(session);
      }
      capture = await handoffWait(deadline, () => {
        const pending = this.captureToResult(
          session, host.captureLocal(), generation, epoch, overlayEpoch, false, true, background
        ).catch((error) => {
          if (error instanceof CaptureCancelledError) {
            this.assertTransitionCurrent(session, generation, epoch, "returning", overlayEpoch);
          }
          throw error;
        });
        void pending.then((result) => {
          if (!active) result.png.fill(0);
        }, () => undefined);
        return pending;
      });
      await handoffWait(deadline, () => this.assertProjectBindingCurrent(session));
      this.assertTransitionCurrent(session, generation, epoch, "returning", overlayEpoch);
      const after = host.state();
      if (!after.ready || after.processFailed ||
          (after.popupStatus && after.popupStatus !== "none") ||
          !after.inputGateReady || after.manualInputEnabled) {
        throw new Error("The current page changed during handoff.");
      }
      if (!after.loaded || after.navigationPending ||
          after.navigationGeneration !== before.navigationGeneration) {
        if (retryOnNavigation) throw new NavigationChangedDuringHandoffError();
        throw new Error("The current page changed during handoff.");
      }
      if (performance.now() >= deadline) throw new DeadlineError("The browser handoff timed out.");
      if (!matchesApprovedHandoffOrigin(host, approvedOrigin)) {
        throw new NavigationChangedDuringHandoffError();
      }
      session.controlState = "agent";
      this.emitState(session);
      return this.toState(session);
    } catch (error) {
      active = false;
      if (error instanceof OverlayTransitionSupersededError) return this.toState(session);
      const handoffTimedOut = retryOnNavigation && error instanceof DeadlineError;
      if (error instanceof NavigationChangedDuringHandoffError || handoffTimedOut) {
        if (this.isCurrent(session) && session.controlEpoch === epoch &&
            session.controlState === "returning") {
          const host = session.host;
          const nativeState = host?.state();
          if (!host || !nativeState?.ready || nativeState.processFailed) {
            await this.closeSession(session, "operation-failed");
            return this.terminalState(session);
          }
          if (session.visible && !session.overlayLatchHeld &&
              !session.overlayHidden && !session.overlayTransition &&
              nativeState.loaded && !nativeState.manualInputEnabled) {
            let restored = false;
            try {
              if (host.setManualInput(true)) {
                const afterRestore = host.state();
                restored = afterRestore.ready && !afterRestore.processFailed &&
                  afterRestore.inputGateReady && afterRestore.manualInputEnabled;
              }
            } catch {
              restored = false;
            }
            if (!restored) {
              await this.closeSession(session, "operation-failed");
              return this.terminalState(session);
            }
          }
          session.controlState = "manual";
          this.emitState(session);
          if (handoffTimedOut) {
            // A slow page is not a broken browser. Keep the tab in manual control so the
            // opener can retry; the caller still closes a tab that is not usable.
            throw Object.assign(new Error(
              "The page kept loading, so the browser could not hand control to the agent in time. " +
              "Wait a few seconds, then try again."),
            { name: handoffTimedOutErrorName });
          }
        }
        if (!handoffTimedOut) throw error;
      }
      await this.closeSession(session, "operation-failed");
      return this.terminalState(session);
    } finally {
      active = false;
      capture?.png.fill(0);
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

  private requireSession(window: ReferenceBrowserWindow, browserId: string): BrowserSessionRecord {
    const session = this.sessions.get(browserId);
    if (!session || session.window !== window || session.closed) {
      throw new Error("This fixture browser is not available to this window.");
    }
    return session;
  }

  private async observeWithDriver(
    session: BrowserSessionRecord,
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
    session: BrowserSessionRecord,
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
    session: BrowserSessionRecord,
    generation: number,
    controlEpoch?: number,
    controlState?: BrowserSessionRecord["controlState"],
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
    session: BrowserSessionRecord,
    generation: number,
    controlEpoch: number,
    overlayEpoch: number,
    allowBackground = false,
  ): boolean {
    const visibleOk = (allowBackground && this.isPackBackgroundEligible(session)) ||
      (!session.overlayLatchHeld && !session.overlayHidden && session.visible);
    const overlayCurrent = allowBackground && this.isPackBackgroundEligible(session)
      ? true
      : session.overlayEpoch === overlayEpoch;
    return !session.closed &&
      session.generation === generation &&
      session.controlEpoch === controlEpoch &&
      overlayCurrent &&
      visibleOk &&
      this.isCurrent(session);
  }

  private assertCaptureCurrent(
    session: BrowserSessionRecord,
    generation: number,
    controlEpoch: number,
    overlayEpoch: number,
    allowBackground = false,
  ): void {
    if (!this.isCaptureCurrent(session, generation, controlEpoch, overlayEpoch, allowBackground)) {
      const failure = this.bindingFailureReason(session);
      if (failure) void this.closeSession(session, failure);
      throw new CaptureCancelledError("The browser operation was cancelled.");
    }
    assertNativeReady(requireHost(session).state());
  }

  private async drainPendingCaptures(
    session: BrowserSessionRecord,
    preserveBackgroundCaptures = false,
  ): Promise<void> {
    await Promise.all([...session.pendingCaptures]
      .filter((capture) =>
        !preserveBackgroundCaptures || !session.pendingBackgroundCaptures.has(capture))
      .map((capture) =>
      capture.then(() => undefined, () => undefined)
    ));
  }

  private assertCurrent(session: BrowserSessionRecord): void {
    this.assertBindingCurrent(session);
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

  private browserScaleFactor(
    session: BrowserSessionRecord,
    layout: ReferenceBrowserLayout,
  ): number {
    try {
      const scaleFactor = this.options.getScaleFactor(session.window, layout);
      if (Number.isFinite(scaleFactor) && scaleFactor >= 0.5 && scaleFactor <= 4) {
        return scaleFactor;
      }
    } catch {
      // The last observed scale is still usable while Electron re-resolves the display.
    }
    const fallback = session.scaleFactor ?? 1;
    return Number.isFinite(fallback) && fallback >= 0.5 && fallback <= 4 ? fallback : 1;
  }

  private assertBindingCurrent(session: BrowserSessionRecord): void {
    const failure = this.bindingFailureReason(session);
    if (failure) {
      void this.closeSession(session, failure);
      throw new Error(failure === "context-changed"
        ? "The browser owner changed."
        : "The fixture task is no longer available.");
    }
  }

  private isCurrent(session: BrowserSessionRecord): boolean {
    return this.bindingFailureReason(session) === null;
  }

  private currentOwner(window: ReferenceBrowserWindow): CanonicalOwner | null {
    if (this.options.projectOwnerResolver) {
      return canonicalOwner(this.options.projectOwnerResolver.getCurrentOwner(window));
    }
    const context = this.options.getContext?.(window) ?? null;
    return canonicalOwner(context ? { ...context, kind: "project" } : null);
  }

  private requireProjectSession(
    window: ReferenceBrowserWindow,
    input: ReferenceSiteActionV3
  ): BrowserSessionRecord {
    validateProjectAction(input);
    const browserId = this.windows.get(window.id);
    const session = browserId ? this.sessions.get(browserId) : undefined;
    if (!session || session.window !== window || !session.projectOwnerBinding ||
        !session.projectReference) {
      throw new Error("The saved-reference browser is not available to this window.");
    }
    assertExpectedOwner(input, session.projectOwnerBinding);
    if (session.projectReference.referenceId !== input.referenceId) {
      throw new Error("This saved-reference browser belongs to another reference.");
    }
    return session;
  }

  private requireProjectSessionById(
    window: ReferenceBrowserWindow,
    browserId: string
  ): BrowserSessionRecord {
    const session = this.requireOwnedSessionById(window, browserId);
    if (!session.projectReference) {
      throw new Error("The saved-reference browser is not available to this window.");
    }
    return session;
  }

  private requireOwnedSessionById(
    window: ReferenceBrowserWindow,
    browserId: string
  ): BrowserSessionRecord {
    const session = this.sessions.get(browserId);
    if (!session || session.window !== window || (!session.projectOwnerBinding && !session.packOwnerBinding) ||
        (!session.projectReference && !session.referenceFreePage) || session.closed) {
      throw new Error("The browser is not available to this window.");
    }
    return session;
  }

  private requireConnectionSession(
    window: ReferenceBrowserWindow,
    input: { protocolVersion: 3; connectionId: string; expectedConnectionRevision: number }
  ): BrowserSessionRecord {
    if (!input || input.protocolVersion !== 3 ||
        typeof input.connectionId !== "string" ||
        !Number.isSafeInteger(input.expectedConnectionRevision) ||
        input.expectedConnectionRevision < 1) {
      throw new Error("The site connection request is invalid.");
    }
    const browserId = this.windows.get(window.id);
    const session = browserId ? this.sessions.get(browserId) : undefined;
    const connection = session?.projectReference?.connection;
    if (!session || session.window !== window || !session.projectOwnerBinding ||
        !session.projectReference || !connection ||
        connection.connectionId !== input.connectionId ||
        connection.connectionRevision !== input.expectedConnectionRevision) {
      throw new Error("The site connection request is stale.");
    }
    return session;
  }

  private async assertProjectBindingCurrent(session: BrowserSessionRecord): Promise<void> {
    if (session.packOwnerBinding) {
      this.assertCurrent(session);
      const registry = this.options.packOwners;
      if (!registry) throw new Error("The Pack workspace owner is unavailable.");
      registry.assertCurrent(session.packOwnerBinding);
      this.assertCurrent(session);
      return;
    }
    const binding = session.projectOwnerBinding;
    const resolver = this.options.projectOwnerResolver;
    if (!binding || !resolver) throw new Error("The project browser owner is unavailable.");
    this.assertCurrent(session);
    await resolver.assertCurrent(binding);
    this.assertCurrent(session);
    if (resolver.getBinding(session.window) !== binding) {
      throw new Error("The project browser owner changed.");
    }
  }

  private async assertConnectedPageSession(session: BrowserSessionRecord): Promise<void> {
    await this.assertProjectBindingCurrent(session);
    if (!this.hasCurrentPageAccess(session)) {
      throw new Error("Finish the optional site sign-in before reading this page.");
    }
    const hostState = requireHost(session).state();
    assertNativeReady(hostState);
    if (hostState.navigationPending) {
      throw new Error("Wait for the current page navigation before reading it.");
    }
    if (hostState.popupStatus && hostState.popupStatus !== "none") {
      throw new Error("Close the sign-in window before reading the page.");
    }
  }

  private hasCurrentPageAccess(session: BrowserSessionRecord): boolean {
    const reference = session.projectReference;
    if (reference?.pageMode === "public") return !reference.connection;
    const lease = reference?.profileLease;
    return reference?.pageMode === "authenticated" &&
      reference.connection?.state === "connected" &&
      Boolean(lease && this.profileProvider.isCurrent(lease));
  }

  private pageStamp(session: BrowserSessionRecord): PageStampV3 {
    const reference = session.projectReference;
    if (!reference) throw new Error("The saved-reference browser is unavailable.");
    return {
      browserId: session.browserId,
      ownerGeneration: session.ownerGeneration,
      connectionRevision: reference.connectionRevision,
      navigationGeneration: session.navigationGeneration,
      pageRevision: reference.pageRevision,
      controlEpoch: session.controlEpoch
    };
  }

  private async syncPageRevision(session: BrowserSessionRecord): Promise<void> {
    const reference = session.projectReference;
    const host = requireHost(session);
    if (!reference) {
      throw new Error("The native page revision is unavailable.");
    }
    // An owned browser that opened empty and then navigated has no page tracker.
    if (!session.pageTrackerStarted ||
        this.pageCollectorCapabilities(host).viewportRevision !== "supported" ||
        !host.pageRevision) return;
    const [nativeRevision, nativeState] = await Promise.all([
      readHostPageRevision(host, true),
      Promise.resolve(host.state())
    ]);
    assertNativeReady(nativeState);
    if (nativeState.navigationPending) {
      throw new Error("Wait for the current page navigation before reading it.");
    }
    if (nativeRevision !== reference.nativePageRevision ||
        nativeState.navigationGeneration !== reference.nativeNavigationGeneration) {
      if (reference.pageRevision >= Number.MAX_SAFE_INTEGER) {
        await this.closeSession(session, "operation-failed");
        throw new Error("The page revision is exhausted.");
      }
      reference.nativePageRevision = nativeRevision;
      if (Number.isSafeInteger(nativeState.navigationGeneration)) {
        reference.nativeNavigationGeneration = nativeState.navigationGeneration!;
        session.navigationGeneration = nativeState.navigationGeneration!;
      }
      reference.pageRevision++;
      this.invalidateUnsealedPageWork(session);
      this.emitState(session);
    }
  }

  private startPageRevisionPolling(session: BrowserSessionRecord): void {
    if (session.pageRevisionPoll ||
        this.pageCollectorCapabilities(session.host).viewportRevision !== "supported" ||
        !session.host?.pageRevision) return;
    session.pageRevisionPoll = setInterval(() => {
      if (session.closed || session.pageRevisionPollPending ||
          session.host?.state().navigationPending) return;
      session.pageRevisionPollPending = true;
      void this.syncPageRevision(session).catch(() => {
        if (!session.closed) void this.closeSession(session, "operation-failed");
      }).finally(() => {
        session.pageRevisionPollPending = false;
      });
    }, 350);
    session.pageRevisionPoll.unref?.();
  }

  // CAP-23: a sealed snapshot survives page, navigation, control and popup changes; only authority changes revoke it.
  private async assertCurrentPageEvidence(
    session: BrowserSessionRecord,
    evidence: ReferencePageEvidenceV3
  ): Promise<void> {
    await this.assertProjectBindingCurrent(session);
    const reference = session.projectReference;
    if (!reference || !this.hasCurrentPageAccess(session)) {
      throw new Error("Finish the optional site sign-in before sending this page.");
    }
    assertNativeReady(requireHost(session).state());
    if (evidence.browserId !== session.browserId ||
        evidence.ownerGeneration !== session.ownerGeneration ||
        evidence.stamp.connectionRevision !== reference.connectionRevision) {
      this.invalidatePageEvidence(session);
      throw new Error("The browser owner or connection changed. Read and review the page again.");
    }
  }

  private invalidateUnsealedPageWork(session: BrowserSessionRecord): void {
    for (const requestId of [...(session.projectReference?.pageRequestIds ?? [])]) {
      if (this.pageEvidence.has(requestId)) continue;
      this.pageRequests.delete(requestId);
      this.options.cancelReviewedPageRequest?.(requestId);
      session.projectReference!.pageRequestIds.delete(requestId);
      this.emitPageEvidence(session, requestId, undefined, "stale", false);
    }
  }

  private clearEvidenceForSession(session: BrowserSessionRecord): void {
    for (const [requestId, evidence] of this.pageEvidence) {
      if (evidence.session === session) {
        evidence.payload.representations.png?.data.fill(0);
        this.pageEvidence.delete(requestId);
      }
    }
    for (const [reviewId, review] of this.pageReviews) {
      if (review.session === session) {
        review.preview.payload.representations.png?.data.fill(0);
        this.pageReviews.delete(reviewId);
      }
    }
  }

  private invalidatePageEvidence(session: BrowserSessionRecord, onlyRequestId?: string): void {
    if (onlyRequestId) {
      const request = this.pageRequests.get(onlyRequestId);
      if (request?.session === session) this.pageRequests.delete(onlyRequestId);
      this.options.cancelReviewedPageRequest?.(onlyRequestId);
      session.projectReference?.pageRequestIds.delete(onlyRequestId);
      const evidence = this.pageEvidence.get(onlyRequestId);
      evidence?.payload.representations.png?.data.fill(0);
      this.pageEvidence.delete(onlyRequestId);
      for (const [reviewId, review] of this.pageReviews) {
        if (review.session === session && review.preview.requestId === onlyRequestId) {
          review.preview.payload.representations.png?.data.fill(0);
          this.pageReviews.delete(reviewId);
        }
      }
      this.emitPageEvidence(session, onlyRequestId, undefined, "cancelled", false);
      return;
    }
    for (const requestId of session.projectReference?.pageRequestIds ?? []) {
      this.pageRequests.delete(requestId);
      this.options.cancelReviewedPageRequest?.(requestId);
      const evidence = this.pageEvidence.get(requestId);
      evidence?.payload.representations.png?.data.fill(0);
      this.pageEvidence.delete(requestId);
      this.emitPageEvidence(session, requestId, evidence?.evidence.evidenceId, "stale", false);
    }
    this.clearEvidenceForSession(session);
    session.projectReference?.pageRequestIds.clear();
  }

  private emitPageEvidence(
    session: BrowserSessionRecord,
    requestId: string,
    evidenceId: string | undefined,
    state: import("../shared/reference-browser.js").PageEvidenceStateChangedV3["state"],
    maySend: boolean,
    reviewId?: string,
    revision = 1
  ): void {
    const event: import("../shared/reference-browser.js").PageEvidenceStateChangedV3 = {
      protocolVersion: 3,
      requestId,
      ...(evidenceId ? { evidenceId } : {}),
      ...(reviewId ? { reviewId } : {}),
      revision,
      state,
      maySend
    };
    for (const listener of this.pageEvidenceListeners) {
      try { listener(session.window, event); } catch { /* State observers cannot change page ownership. */ }
    }
  }

  private toStateV3(session: BrowserSessionRecord): ReferenceBrowserStateV3 {
    const reference = session.projectReference;
    const pageState = reference ?? session.referenceFreePage;
    if (!pageState) throw new Error("The browser page is unavailable.");
    let controlState: ReferenceBrowserStateV3["controlState"] = "app";
    if (session.controlState === "manual" || session.controlState === "taking-over" || session.controlState === "returning" ||
        session.controlState === "stopped") {
      controlState = session.controlState;
    }
    const nativeState = session.closed ? null : session.host?.state();
    const currentAddress = nativeState?.loaded ? session.host?.currentUri?.() : null;
    let address: string | undefined;
    if (currentAddress) {
      try {
        const source = safePageSource(currentAddress);
        address = `${source.origin}${source.path}`;
      } catch {
        address = undefined;
      }
    }
    const navigationStatus = nativeState?.navigationPending ? "loading"
      : nativeState?.loaded ? "loaded" : "failed";
    return {
      kind: session.closed ? "stopped" : "ready",
      protocolVersion: 3,
      browserId: session.browserId,
      ownerGeneration: session.ownerGeneration,
      navigationGeneration: session.navigationGeneration,
      pageRevision: pageState.pageRevision,
      popupStatus: nativeState?.popupStatus ?? "none",
      ...(nativeState?.popupGeneration ? { popupGeneration: nativeState.popupGeneration } : {}),
      ...(nativeState?.popupNotice ? { popupNotice: nativeState.popupNotice } : {}),
      ...(nativeState?.canGoBack !== undefined ? { canGoBack: nativeState.canGoBack } : {}),
      ...(nativeState?.canGoForward !== undefined ? { canGoForward: nativeState.canGoForward } : {}),
      ...(address ? { address } : {}),
      ...(!session.closed ? {
        navigationStatus,
        ...(navigationStatus === "failed" && Number.isSafeInteger(nativeState?.navigationError) &&
            nativeState!.navigationError! >= 0
          ? { navigationError: nativeState!.navigationError } : {})
      } : {}),
      collectorCapabilities: this.pageCollectorCapabilities(session.host),
      pageMode: reference?.pageMode ?? "unreferenced",
      active: !session.closed && this.windows.get(session.window.id) === session.browserId,
      visible: session.closed ? false : session.visible,
      manualInputEnabled: Boolean(!session.closed && nativeState?.manualInputEnabled),
      supplyState: session.closed ? "cancelled" : "unreviewed",
      maySend: false,
      controlState,
      controlEpoch: session.controlEpoch,
      driverKind: "none",
      taskBound: false,
      overlayHidden: session.overlayHidden,
      overlayEpoch: session.overlayEpoch,
      connection: reference?.connection ? { ...reference.connection } : null,
      ...(session.closed ? {
        reason: session.closeReason === "task-ended" ? "context-changed" : session.closeReason
      } : {})
    };
  }

  private pageCollectorCapabilities(host: NativeWebView | null): {
    viewportRevision: "supported" | "unsupported";
    textVisibility: "supported" | "unsupported";
  } {
    const unsupported = {
      viewportRevision: "unsupported" as const,
      textVisibility: "unsupported" as const
    };
    if (!host?.pageCollectorCapabilities || !host.initializePageTracker ||
        !host.pageRevision || !host.isPageStampCurrent ||
        !host.readPageInfo || !host.captureLocal) return unsupported;
    try {
      const declared = host.pageCollectorCapabilities();
      const viewportRevision = declared?.viewportRevision === "supported"
        ? "supported" as const : "unsupported" as const;
      const textVisibility = viewportRevision === "supported" &&
        declared?.textVisibility === "supported" && Boolean(host.readVisiblePage)
        ? "supported" as const : "unsupported" as const;
      return { viewportRevision, textVisibility };
    } catch {
      return unsupported;
    }
  }

  private bindingFailureReason(
    session: BrowserSessionRecord
  ): "context-changed" | "task-ended" | null {
    if (session.closed || this.sessions.get(session.browserId) !== session) return "context-changed";
    try {
      const packBinding = session.packOwnerBinding
        ? this.options.packOwners?.getBrowserBinding(session.window) : null;
      const currentOwner: CanonicalOwner | null = session.packOwnerBinding
        ? packBinding ? ownerFromBinding(packBinding) : null
        : session.projectOwnerBinding
          ? canonicalOwner(this.options.projectOwnerResolver?.getCurrentOwner(session.window) ?? null)
          : this.currentOwner(session.window);
      if (!sameOwner(session.owner, currentOwner) ||
          (session.packOwnerBinding && packBinding !== session.packOwnerBinding) ||
          (session.projectOwnerBinding &&
            this.options.projectOwnerResolver?.getBinding(session.window) !== session.projectOwnerBinding)) {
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

  private toState(session: BrowserSessionRecord): ReferenceBrowserState {
    return {
      kind: "ready",
      protocolVersion: 2,
      browserId: session.browserId,
      ownerGeneration: session.ownerGeneration,
      navigationGeneration: session.navigationGeneration,
      visible: session.visible,
      supplyState: "unreviewed",
      maySend: false,
      controlState: session.controlState as Exclude<BrowserSessionRecord["controlState"], "stopped">,
      controlEpoch: session.controlEpoch,
      driverKind: session.driverKind,
      taskBound: Boolean(session.driver && session.task),
      overlayHidden: session.overlayHidden,
      overlayEpoch: session.overlayEpoch
    };
  }

  private terminalState(session: BrowserSessionRecord): ReferenceBrowserState {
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

  private emitState(session: BrowserSessionRecord): void {
    const state = this.toState(session);
    for (const listener of this.stateChangedListeners) {
      try { listener(session.window, state); } catch { /* State observers cannot change ownership. */ }
    }
    if (session.projectReference || session.referenceFreePage) {
      const stateV3 = this.toStateV3(session);
      for (const listener of this.stateChangedV3Listeners) {
        try { listener(session.window, stateV3); } catch { /* State observers cannot change ownership. */ }
      }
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

  private reportLayoutDiagnostic(
    session: BrowserSessionRecord,
    step: "apply-layout" | "visibility-applied",
    state: NonNullable<BrowserSessionRecord["lastLayoutDiagnosticState"]>,
  ): void {
    const previous = session.lastLayoutDiagnosticState;
    if (previous &&
        previous.shouldShow === state.shouldShow &&
        previous.keepBackgroundViewport === state.keepBackgroundViewport &&
        previous.bounds.x === state.bounds.x &&
        previous.bounds.y === state.bounds.y &&
        previous.bounds.width === state.bounds.width &&
        previous.bounds.height === state.bounds.height &&
        previous.visible === state.visible) {
      return;
    }
    session.lastLayoutDiagnosticState = {
      ...state,
      bounds: { ...state.bounds },
    };
    this.reportDiagnostic({
      phase: "layout",
      step,
      hresult: null,
      browserId: session.browserId,
      shouldShow: state.shouldShow,
      keepBackgroundViewport: state.keepBackgroundViewport,
      boundsX: state.bounds.x,
      boundsY: state.bounds.y,
      boundsWidth: state.bounds.width,
      boundsHeight: state.bounds.height,
      visible: state.visible,
    });
  }

  private closeSession(
    session: BrowserSessionRecord,
    reason: BrowserSessionRecord["closeReason"] = session.closeReason
  ): Promise<ReferenceBrowserCloseResult> {
    if (session.closePromise) return session.closePromise;
    if (session.closed) {
      return this.trackClose(session);
    }
    session.closeReason = reason;
    session.closed = true;
    try {
      this.options.onSessionClosed?.({
        sourceKind: session.sourceKind,
        reason: reason ?? "unknown",
        callPath: callPathOf(new Error().stack),
      });
    } catch {
      // Diagnostics never block cleanup.
    }
    session.generation++;
    session.controlEpoch++;
    session.controlState = "stopped";
    session.visible = false;
    if (session.popupTimer) {
      clearTimeout(session.popupTimer);
      session.popupTimer = null;
    }
    if (session.pageRevisionPoll) {
      clearInterval(session.pageRevisionPoll);
      session.pageRevisionPoll = null;
    }
    this.pendingProfileCleanup.set(session.browserId, session);
    const closing = this.trackClose(session);
    this.sessions.delete(session.browserId);
    if (this.windows.get(session.window.id) === session.browserId) {
      this.windows.delete(session.window.id);
    }
    session.window.removeListener("closed", session.onWindowClosed);
    session.driver?.pause();
    const stoppedState = this.terminalState(session);
    this.terminalStates.set(session.browserId, {
      windowId: session.window.id,
      owner: session.owner,
      owned: Boolean(session.projectOwnerBinding || session.packOwnerBinding),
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
    if (session.projectReference || session.referenceFreePage) {
      const stoppedV3 = this.toStateV3(session);
      for (const listener of this.stateChangedV3Listeners) {
        try { listener(session.window, stoppedV3); } catch { /* State observers cannot change teardown. */ }
      }
    }

    return closing;
  }

  private trackClose(session: BrowserSessionRecord): Promise<ReferenceBrowserCloseResult> {
    const closing = Promise.resolve().then(() => this.finishClose(session)).then((result) => {
      if (result.kind === "cleanup-pending") {
        this.pendingProfileCleanup.set(session.browserId, session);
        session.closePromise = null;
        this.scheduleCleanupRetry(session);
      } else {
        this.clearCleanupRetry(session);
        this.pendingProfileCleanup.delete(session.browserId);
      }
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

  private scheduleCleanupRetry(session: BrowserSessionRecord): void {
    const retry = this.options.cleanupRetry ?? { delayMs: 1_000, attempts: 5 };
    if (this.disposed || session.cleanupRetryTimer ||
        session.cleanupRetryAttempts >= retry.attempts) return;
    session.cleanupRetryTimer = setTimeout(() => {
      session.cleanupRetryTimer = null;
      session.cleanupRetryAttempts++;
      if (!this.disposed && this.pendingProfileCleanup.get(session.browserId) === session) {
        void this.closeSession(session);
      }
    }, retry.delayMs);
    session.cleanupRetryTimer.unref?.();
  }

  private clearCleanupRetry(session: BrowserSessionRecord): void {
    if (session.cleanupRetryTimer) clearTimeout(session.cleanupRetryTimer);
    session.cleanupRetryTimer = null;
  }

  /** Closed tabs keep separate profiles, so only a full queue of pending cleanups blocks a new tab. */
  private pendingCleanupLimitReached(window: ReferenceBrowserWindow): string | null {
    const pending = [...this.pendingProfileCleanup.values()]
      .filter((session) => session.window === window && session.closed);
    return pending.length >= maxPendingCleanupsPerWindow ? pending[0]!.browserId : null;
  }

  private async finishClose(session: BrowserSessionRecord): Promise<ReferenceBrowserCloseResult> {
    this.invalidatePageEvidence(session);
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
    let closeAcknowledged = host === null || session.hostCloseAcknowledged;
    if (host && !closeAcknowledged) {
      try { host.setManualInput(false); } catch { /* Keep teardown fail-closed. */ }
      try { host.setVisible(false); } catch { /* Continue safe teardown. */ }
      try { host.releaseFocus(); } catch { /* Continue safe teardown. */ }
      try {
        if (host.state().popupStatus === "initializing") {
          if (!host.cancelPopupCreation || !await withDeadline(
            host.cancelPopupCreation(), operationDeadlineMs, "The sign-in window did not close in time."
          )) return this.cleanupPending();
        }
      } catch {
        return this.cleanupPending();
      }
      try { closeAcknowledged = host.close(); } catch { /* Keep the profile if close is uncertain. */ }
      session.hostCloseAcknowledged = closeAcknowledged;
    }

    let processExited = host === null || session.hostProcessExited;
    if (host && closeAcknowledged && !processExited) {
      try {
        processExited = await withDeadline(
          host.waitForProcessExit(processExitDeadlineMs),
          processExitDeadlineMs,
          "The browser process did not exit in time."
        );
      } catch {
        processExited = false;
      }
      session.hostProcessExited = processExited;
    }

    const listenerReleased = session.sourceKind !== "fixture" || !this.options.fixtureDebugging || !host ||
      safeFixtureDebugListenerStatus(host) === "absent";
    if (session.profilePath && processExited && closeAcknowledged &&
        driverClosed && listenerReleased) {
      try {
        await (this.options.removeProfile ?? removeProfile)(session.profilePath);
        session.profilePath = null;
        if (session.projectReference?.profileLease) {
          this.profileProvider.release(session.projectReference.profileLease);
          session.projectReference.profileLease = null;
        }
      } catch {
        return this.cleanupPending();
      }
    }
    return processExited && closeAcknowledged && driverClosed && listenerReleased
      ? { kind: "closed" }
      : this.cleanupPending();
  }

  private closeFixtureDriver(
    session: BrowserSessionRecord,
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

function validateProjectAction(value: ReferenceSiteActionV3): void {
  if (!value || value.protocolVersion !== 3 ||
      typeof value.referenceId !== "string" ||
      value.referenceId.trim().length === 0 ||
      value.referenceId.length > 200 ||
      typeof value.expectedOwnerVersion !== "string" ||
      !/^[a-f0-9]{64}$/i.test(value.expectedOwnerVersion) ||
      !Number.isSafeInteger(value.expectedOwnerGeneration) ||
      value.expectedOwnerGeneration < 0) {
    throw new Error("The saved-reference browser request is invalid.");
  }
}

function assertExpectedOwner(
  input: ReferenceSiteActionV3,
  binding: ProjectBrowserOwnerBindingV3
): void {
  if (input.expectedOwnerVersion !== binding.projectVersion ||
      input.expectedOwnerGeneration !== binding.ownerGeneration) {
    throw new Error("The saved-reference browser request is stale.");
  }
}

function validatePageRequestPreparation(value: PrepareReviewedPageRequestV3): void {
  if (!value || typeof value !== "object" || typeof value.message !== "string" ||
      !value.message.trim() || value.message.length > 12_000 ||
      !Array.isArray(value.targetEditionIds) || value.targetEditionIds.length === 0 ||
      value.targetEditionIds.some((id) => typeof id !== "string" || !id.trim()) ||
      new Set(value.targetEditionIds).size !== value.targetEditionIds.length ||
      !Array.isArray(value.selectedReferenceIds) || value.selectedReferenceIds.length === 0 ||
      value.selectedReferenceIds.some((id) => typeof id !== "string" || !id.trim()) ||
      new Set(value.selectedReferenceIds).size !== value.selectedReferenceIds.length ||
      typeof value.pageReferenceId !== "string" ||
      !value.selectedReferenceIds.includes(value.pageReferenceId) ||
      typeof value.modelId !== "string" || !value.modelId.trim() ||
      (value.reasoningEffort !== undefined &&
        (typeof value.reasoningEffort !== "string" || !value.reasoningEffort.trim())) ||
      (value.references !== undefined &&
        (!Array.isArray(value.references) ||
          value.references.some((reference) => !reference ||
            typeof reference.referenceId !== "string" ||
            !value.selectedReferenceIds.includes(reference.referenceId))))) {
    throw new Error("The reviewed-page request is invalid.");
  }
}

function assertPageReadBinding(
  request: PageReadRequestV3,
  expected: PageStampV3,
  prepared: PageStampV3,
  session: BrowserSessionRecord
): void {
  if (request.protocolVersion !== 3 ||
      request.browserId !== expected.browserId ||
      request.expectedOwnerGeneration !== expected.ownerGeneration ||
      request.expectedNavigationGeneration !== expected.navigationGeneration ||
      request.expectedPageRevision !== expected.pageRevision ||
      request.expectedControlEpoch !== expected.controlEpoch ||
      session.projectReference?.referenceId !== request.referenceId ||
      prepared.browserId !== expected.browserId ||
      prepared.ownerGeneration !== expected.ownerGeneration ||
      prepared.connectionRevision !== expected.connectionRevision ||
      prepared.navigationGeneration !== expected.navigationGeneration ||
      prepared.pageRevision !== expected.pageRevision ||
      prepared.controlEpoch !== expected.controlEpoch) {
    throw new Error("The page read request is stale.");
  }
}

function parseVisiblePageRead(value: string, requiresText: boolean): VisiblePageRead {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error("The fixed page collector returned invalid data.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("The fixed page collector returned invalid data.");
  }
  const result = parsed as Record<string, unknown>;
  if (typeof result.error === "string") {
    throw new Error("The page could not be read safely.");
  }
  const text = result.text;
  const omissions = result.omissions;
  const viewport = result.viewport;
  const documentCount = typeof result.documentsEncountered === "number" &&
    Number.isSafeInteger(result.documentsEncountered) && result.documentsEncountered >= 1
    ? result.documentsEncountered : undefined;
  if ((requiresText && typeof text !== "string") ||
      (requiresText && documentCount === undefined) ||
      (!requiresText && result.documentsEncountered !== undefined && documentCount === undefined) ||
      !Array.isArray(omissions) ||
      omissions.some((entry) => entry !== "cross-origin-frame" &&
        entry !== "form-value" && entry !== "canvas") ||
      !viewport || typeof viewport !== "object" || Array.isArray(viewport)) {
    throw new Error("The fixed page collector returned invalid data.");
  }
  const dimensions = viewport as Record<string, unknown>;
  if (![dimensions.widthCss, dimensions.heightCss, dimensions.dpr].every((item) =>
    typeof item === "number" && Number.isFinite(item) && item > 0) ||
      typeof result.pageRevision !== "number" ||
      !Number.isSafeInteger(result.pageRevision) ||
      result.pageRevision < 1 ||
      (result.title !== undefined && typeof result.title !== "string")) {
    throw new Error("The fixed page collector returned invalid page metadata.");
  }
  const collectedText = typeof text === "string" ? text : "";
  if (requiresText && Buffer.byteLength(collectedText, "utf8") > 65_536) {
    throw new Error("The visible page text exceeds the 65,536-byte limit.");
  }
  return {
    text: collectedText,
    ...(typeof result.title === "string" ? { title: result.title } : {}),
    ...(documentCount !== undefined ? { documentsEncountered: documentCount } : {}),
    omissions: [...new Set(omissions as VisiblePageRead["omissions"])],
    pageRevision: result.pageRevision,
    viewport: {
      widthCss: dimensions.widthCss as number,
      heightCss: dimensions.heightCss as number,
      dpr: dimensions.dpr as number
    }
  };
}

async function readHostPageRevision(
  host: NativeWebView,
  allowMissing = false,
  timeoutMs = operationDeadlineMs
): Promise<number> {
  if (!host.pageRevision) throw new Error("The native page revision is unavailable.");
  const revision = await withDeadline(Promise.resolve(host.pageRevision()), timeoutMs,
    "The native page revision check timed out.");
  if (!Number.isSafeInteger(revision) || revision < (allowMissing ? 0 : 1)) {
    throw new Error("The native page revision is unavailable.");
  }
  return revision;
}

function payloadDigest(payload: ReviewedPagePayloadV3): string {
  return sha256(canonicalJson({
    representations: {
      ...(payload.representations.text !== undefined
        ? { text: payload.representations.text } : {}),
      ...(payload.representations.png ? {
        png: {
          data: Buffer.from(payload.representations.png.data).toString("base64"),
          mimeType: payload.representations.png.mimeType,
          sha256: payload.representations.png.sha256,
          byteLength: payload.representations.png.byteLength,
          pixelWidth: payload.representations.png.pixelWidth,
          pixelHeight: payload.representations.png.pixelHeight
        }
      } : {})
    },
    provenance: payload.provenance
  }));
}

function clonePng(png: NonNullable<ReviewedPagePayloadV3["representations"]["png"]>) {
  return { ...png, data: Uint8Array.from(png.data) };
}

function cloneRepresentations(
  value: ReviewedPagePayloadV3["representations"]
): ReviewedPagePayloadV3["representations"] {
  return {
    ...(value.text !== undefined ? { text: value.text } : {}),
    ...(value.png ? { png: clonePng(value.png) } : {})
  };
}

function clonePayload(value: ReviewedPagePayloadV3): ReviewedPagePayloadV3 {
  return { provenance: structuredClone(value.provenance), representations: cloneRepresentations(value.representations) };
}

function redactTextRanges(
  source: string,
  ranges: Array<{ start: number; end: number }>
): string {
  if (!Array.isArray(ranges) || ranges.length > 128) {
    throw new Error("The text redactions are invalid.");
  }
  let previousEnd = -1;
  for (const range of ranges) {
    if (!range || !Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) ||
        range.start < 0 || range.end <= range.start || range.end > source.length ||
        range.start < previousEnd ||
        Object.keys(range).sort().join(",") !== "end,start" ||
        isInsideSurrogatePair(source, range.start) ||
        isInsideSurrogatePair(source, range.end)) {
      throw new Error("The text redactions overlap or are outside the preview.");
    }
    previousEnd = range.end;
  }
  let text = source;
  for (const range of [...ranges].reverse()) {
    text = `${text.slice(0, range.start)}[REDACTED]${text.slice(range.end)}`;
  }
  if (Buffer.byteLength(text, "utf8") > 65_536) {
    throw new Error("The redacted page text exceeds the 65,536-byte limit.");
  }
  return sanitizePageText(text);
}

function isInsideSurrogatePair(value: string, index: number): boolean {
  if (index <= 0 || index >= value.length) return false;
  const previous = value.charCodeAt(index - 1);
  const current = value.charCodeAt(index);
  return previous >= 0xd800 && previous <= 0xdbff &&
    current >= 0xdc00 && current <= 0xdfff;
}

function validatePageReadRequest(value: PageReadRequestV3): void {
  const allowedKeys = new Set([
    "browserId", "expectedControlEpoch", "expectedNavigationGeneration", "expectedOwnerGeneration",
    "expectedPageRevision", "protocolVersion", "referenceId", "representation", "requestId"
  ]);
  if (!value || typeof value !== "object" ||
      Object.keys(value).some((key) => !allowedKeys.has(key)) ||
      value.protocolVersion !== 3 ||
      typeof value.browserId !== "string" ||
      typeof value.requestId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value.requestId) ||
      typeof value.referenceId !== "string" || value.referenceId.length === 0 ||
      !Number.isSafeInteger(value.expectedOwnerGeneration) || value.expectedOwnerGeneration < 0 ||
      !Number.isSafeInteger(value.expectedNavigationGeneration) || value.expectedNavigationGeneration < 0 ||
      !Number.isSafeInteger(value.expectedPageRevision) || value.expectedPageRevision < 0 ||
      !Number.isSafeInteger(value.expectedControlEpoch) || value.expectedControlEpoch < 0 ||
      !["text", "viewport", "text-and-viewport"].includes(value.representation)) {
    throw new Error("The page read request is invalid.");
  }
}

function removeProfile(profilePath: string): Promise<void> {
  return rm(profilePath, { recursive: true, force: false, maxRetries: 2, retryDelay: 200 });
}

function loadNativeAddon(): NativeAddon {
  if (process.platform !== "win32") throw new Error("Unsupported platform.");
  const addonPath = path.resolve(__dirname, "..", "native", "webview2_host.node");
  return requireFromMain(addonPath) as NativeAddon;
}

function canonicalOwner(
  owner: ReferenceBrowserProjectOwner | ReferenceBrowserContext | null
): CanonicalOwner | null {
  if (!owner ||
      typeof owner.projectFilePath !== "string" ||
      !path.isAbsolute(owner.projectFilePath) ||
      path.basename(owner.projectFilePath).toLowerCase() !== "demo.yaml" ||
      typeof owner.projectVersion !== "string" ||
      owner.projectVersion.length === 0 ||
      typeof owner.requestId !== "string" ||
      owner.requestId.length === 0) {
    return null;
  }
  const projectFilePath = path.resolve(owner.projectFilePath);
  return {
    kind: "project",
    projectFilePath: process.platform === "win32" ? projectFilePath.toLowerCase() : projectFilePath,
    projectVersion: owner.projectVersion,
    requestId: owner.requestId
  };
}

function ownerFromBinding(
  binding: ProjectBrowserOwnerBindingV3 | PackBrowserOwnerBinding
): CanonicalOwner {
  if (binding.kind === "project") {
    const owner = canonicalOwner({
      projectFilePath: binding.projectFilePath,
      projectVersion: binding.projectVersion,
      requestId: binding.ownerRequestId
    });
    if (!owner) throw new Error("The project browser owner is unavailable.");
    return owner;
  }
  if (binding.kind === "pack-library") {
    return {
      kind: "pack-library",
      revision: binding.revision,
      requestId: binding.ownerRequestId,
    };
  }
  if (binding.kind === "pack-intake") {
    return {
      kind: "pack-intake",
      intakeId: binding.intakeId,
      revision: binding.revision,
      requestId: binding.ownerRequestId
    };
  }
  return {
    kind: "pack-workspace",
    workspaceId: binding.workspaceId,
    revision: binding.revision,
    requestId: binding.ownerRequestId
  };
}

function sameOwner(left: CanonicalOwner, right: CanonicalOwner | null): boolean {
  if (!right || left.kind !== right.kind) return false;
  if (left.kind === "pack-library" && right.kind === "pack-library") {
    return left.requestId === right.requestId;
  }
  if (left.kind === "pack-intake" && right.kind === "pack-intake") {
    return left.intakeId === right.intakeId && left.revision === right.revision &&
      left.requestId === right.requestId;
  }
  if (left.kind === "pack-workspace" && right.kind === "pack-workspace") {
    return left.workspaceId === right.workspaceId && left.revision === right.revision &&
      left.requestId === right.requestId;
  }
  if (left.kind === "project" && right.kind === "project") {
    return left.projectFilePath === right.projectFilePath &&
      left.projectVersion === right.projectVersion && left.requestId === right.requestId;
  }
  return false;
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
  const values = [layout.x, layout.y, layout.width, layout.height, layout.zoom ?? 1];
  if (!values.every(Number.isFinite) ||
      Math.abs(layout.x) > 32_768 ||
      Math.abs(layout.y) > 32_768 ||
      layout.width < 0 ||
      layout.height < 0 ||
      layout.width > 32_768 ||
      layout.height > 32_768 ||
      (layout.zoom !== undefined && (layout.zoom <= 0 || layout.zoom > 1)) ||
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

// At a fractional scale, Chromium rounds the CSS viewport up to whole CSS pixels,
// so a device-scale PNG can be slightly larger than the physical bounds.
function canCropQuantizationExcess(
  dimensions: { width: number; height: number },
  bounds: PhysicalBounds,
  scaleFactor: number | null,
  allowSingleAxisExcess: boolean
): boolean {
  return scaleFactor !== null &&
    Number.isFinite(scaleFactor) &&
    scaleFactor >= 0.5 &&
    scaleFactor <= 4 &&
    dimensions.width >= bounds.width &&
    dimensions.height >= bounds.height &&
    (allowSingleAxisExcess ||
      (dimensions.width > bounds.width && dimensions.height > bounds.height)) &&
    dimensions.width <= Math.ceil(Math.ceil(bounds.width / scaleFactor) * scaleFactor) &&
    dimensions.height <= Math.ceil(Math.ceil(bounds.height / scaleFactor) * scaleFactor);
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

export function toPhysicalBounds(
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
  const x = Math.round(left * scaleFactor);
  const y = Math.round(top * scaleFactor);
  return {
    x,
    y,
    width: Math.round((right - left) * scaleFactor),
    height: Math.round((bottom - top) * scaleFactor),
  };
}

function physicalBoundsToLayout(
  bounds: PhysicalBounds,
  scaleFactor: number,
  sequence: number,
  overlayEpoch: number,
): ReferenceBrowserLayout {
  return {
    x: bounds.x / scaleFactor,
    y: bounds.y / scaleFactor,
    width: bounds.width / scaleFactor,
    height: bounds.height / scaleFactor,
    zoom: 1,
    sequence,
    overlayEpoch,
  };
}

function toViewportLayoutBounds(
  layout: ReferenceBrowserLayout,
  viewport: { width: number; height: number },
  contentWidth: number,
  contentHeight: number,
  scaleFactor: number,
  visible: boolean,
  background?: PhysicalBounds,
): { bounds: PhysicalBounds; zoom: number } {
  const pane = visible ? toPhysicalBounds(layout, contentWidth, contentHeight, scaleFactor) : null;
  const hasVisiblePane = Boolean(pane && pane.width > 0 && pane.height > 0);
  const available = pane && hasVisiblePane ? pane :
    background && background.width > 0 && background.height > 0 ? background :
      { x: 0, y: 0, width: Math.round(contentWidth * scaleFactor), height: Math.round(contentHeight * scaleFactor) };
  const paneDips = {
    x: available.x / scaleFactor,
    y: available.y / scaleFactor,
    width: available.width / scaleFactor,
    height: available.height / scaleFactor,
  };
  const rawScale = Math.min(
    1,
    Math.max(0, paneDips.width - browserViewportGutter * 2) / viewport.width,
    Math.max(0, paneDips.height - browserViewportGutter * 2) / viewport.height,
  );
  if (hasVisiblePane && rawScale < 0.25) {
    // Below native zoom, keep the pane contained rather than expand over neighboring controls.
    const width = Math.round(viewport.width * rawScale * scaleFactor);
    const height = Math.round(viewport.height * rawScale * scaleFactor);
    return {
      bounds: {
        x: available.x + Math.round((available.width - width) / 2),
        y: available.y + Math.round((available.height - height) / 2),
        width,
        height,
      },
      zoom: 0.25,
    };
  }
  const fitted = fitBrowserViewport(paneDips, viewport, scaleFactor);
  // Keep a usable native zoom when no visible pane has provided meaningful bounds.
  if (rawScale < 0.25) return {
    bounds: { x: 0, y: 0, width: Math.round(viewport.width * scaleFactor), height: Math.round(viewport.height * scaleFactor) },
    zoom: 1,
  };
  const fittedWidth = Math.round(viewport.width * fitted.scale * scaleFactor);
  const fittedHeight = Math.round(viewport.height * fitted.scale * scaleFactor);
  return {
    bounds: {
      x: visible || background ? available.x + Math.round((available.width - fittedWidth) / 2) : 0,
      y: visible || background ? available.y + Math.round((available.height - fittedHeight) / 2) : 0,
      width: fittedWidth,
      height: fittedHeight,
    },
    zoom: fitted.scale,
  };
}

function requireHost(session: BrowserSessionRecord): NativeWebView {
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

function handoffWait<T>(deadline: number, operation: () => Promise<T>): Promise<T> {
  const remaining = deadline - performance.now();
  if (remaining <= 0) throw new DeadlineError("The browser handoff timed out.");
  return withDeadline(operation(), remaining, "The browser handoff timed out.");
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

const browserNotOnScreenMessage =
  "The browser did not become visible and ready for agent control: the Browser tab is not on screen. " +
  "Do not call browser_open_tab again. Ask the author to select the Browser tab, then continue.";

const backgroundHostFailureMessage =
  "The browser host could not prepare the page for agent control in the background.";

function agentHandoffDeadlineMessage(session: BrowserSessionRecord): string {
  const state = session.host?.state();
  const backgroundEligible = session.sourceKind === "pack" &&
    Boolean(session.packOwnerBinding) &&
    !session.projectReference &&
    (!state?.popupStatus || state.popupStatus === "none");
  if (state?.popupStatus && state.popupStatus !== "none") {
    return "The browser did not become visible and ready for agent control: a sign-in window is open. " +
      "Ask the author to finish or close it.";
  }
  if (state && (!state.loaded || state.navigationPending)) {
    return backgroundEligible
      ? "The browser did not become ready for agent control in the background: the page did not finish loading in time. " +
        "Try browser_open_tab once more. If it fails again, tell the author."
      : "The browser did not become visible and ready for agent control: the page did not finish loading in time. " +
        "Try browser_open_tab once more. If it fails again, tell the author.";
  }
  if (backgroundEligible) {
    return backgroundHostFailureMessage;
  }
  if (!session.visible || session.bounds.width < 1 || session.bounds.height < 1 ||
      session.overlayHidden || session.overlayLatchHeld) {
    return browserNotOnScreenMessage;
  }
  return "The browser did not become visible and ready for agent control.";
}

function isDeadlineError(error: unknown): boolean {
  return error instanceof DeadlineError;
}

class FixtureDriverUnavailableError extends Error {}

class OverlayTransitionSupersededError extends Error {}
class CaptureCancelledError extends Error {}
class NavigationChangedDuringHandoffError extends Error {}

function matchesApprovedHandoffOrigin(host: NativeWebView | null, approvedOrigin?: string): boolean {
  if (approvedOrigin === undefined) return true;
  const url = URL.parse(host?.currentUri?.() ?? "");
  if (url?.protocol !== "http:" && url?.protocol !== "https:") return false;
  if (url.origin === approvedOrigin) return true;
  // A same-site redirect during handoff, such as a regional sign-in host, stays on the
  // approved site. The opener checks the handed-off address against Pack approval again.
  const approved = URL.parse(approvedOrigin);
  if (!approved || approved.protocol !== url.protocol || approved.port !== url.port) return false;
  const approvedSite = parsePublicSuffix(approved.hostname, { allowPrivateDomains: true });
  const currentSite = parsePublicSuffix(url.hostname, { allowPrivateDomains: true });
  return !approvedSite.isIp && !currentSite.isIp && Boolean(approvedSite.domain) &&
    approvedSite.domain === currentSite.domain;
}
