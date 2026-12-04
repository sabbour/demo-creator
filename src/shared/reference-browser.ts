export const referenceBrowserChannels = {
  open: "reference-browser:open",
  layout: "reference-browser:layout",
  focus: "reference-browser:focus",
  captureLocal: "reference-browser:capture-local",
  cancel: "reference-browser:cancel",
  close: "reference-browser:close",
  pendingCleanup: "reference-browser:pending-cleanup",
  canShowOverlay: "reference-browser:can-show-overlay",
  retryCleanup: "reference-browser:retry-cleanup",
  state: "reference-browser:state",
  stateV3: "reference-browser:state-v3",
  activeState: "reference-browser:active-state",
  projectOwner: "reference-browser:project-owner",
  packOwner: "reference-browser:pack-owner",
  navigateReference: "reference-browser:navigate-reference",
  goBack: "reference-browser:go-back",
  goForward: "reference-browser:go-forward",
  reloadReference: "reference-browser:reload-reference",
  closePopup: "reference-browser:close-popup",
  tabOut: "reference-browser:tab-out",
  takeOver: "reference-browser:take-over",
  giveControlBack: "reference-browser:give-control-back",
  hideForOverlay: "reference-browser:hide-for-overlay",
  releaseOverlay: "reference-browser:release-overlay",
  captureOverlaySnapshot: "reference-browser:capture-overlay-snapshot",
  stateChanged: "reference-browser:state-changed",
  stateChangedV3: "reference-browser:state-changed-v3",
  openOwned: "reference-browser:open-owned",
  openProjectReference: "reference-browser:open-project-reference",
  openPackReference: "reference-browser:open-pack-reference",
  connectSite: "reference-browser:connect-site",
  completeSiteConnect: "reference-browser:complete-site-connect",
  disconnectSite: "reference-browser:disconnect-site",
  prepareReviewedPageRequest: "reference-browser:prepare-reviewed-page-request",
  readPageLocal: "reference-browser:read-page-local",
  beginPageReview: "reference-browser:begin-page-review",
  updatePageReview: "reference-browser:update-page-review",
  sendWithReviewedPage: "reference-browser:send-with-reviewed-page",
  cancelPageRead: "reference-browser:cancel-page-read",
  pageEvidenceChanged: "reference-browser:page-evidence-changed"
} as const;

export const referenceBrowserFixtureIds = ["synthetic-reference"] as const;
export type ReferenceBrowserFixtureId = typeof referenceBrowserFixtureIds[number];
export const referenceBrowserSourceIds = referenceBrowserFixtureIds;
export type ReferenceBrowserSourceId = ReferenceBrowserFixtureId;

export function isAllowedPublicReferenceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username && !url.password;
  } catch {
    return false;
  }
}

export interface ReferenceBrowserLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  zoom?: number;
  sequence: number;
  overlayEpoch: number;
}

export interface ReferenceBrowserOverlaySnapshotRequest {
  browserId: string;
  expectedOwnerGeneration: number;
  expectedOverlayEpoch: number;
}

export interface ReferenceBrowserOverlaySnapshot {
  kind: "overlay-snapshot";
  browserId: string;
  ownerGeneration: number;
  navigationGeneration: number;
  overlayEpoch: number;
  png: Uint8Array;
  pixelWidth: number;
  pixelHeight: number;
}

export interface ReferenceBrowserCapture {
  kind: "local-only";
  origin?:
    | { kind: "synthetic-fixture"; fixtureId: "synthetic-reference" }
    | { kind: "public-web"; url: string };
  captureId: string;
  browserId: string;
  png: Uint8Array;
  pixelWidth: number;
  pixelHeight: number;
  capturedAt: string;
  sha256: string;
  ownerGeneration: number;
  navigationGeneration: number;
  supplyState: "unreviewed";
  maySend: false;
}

export type ReferenceBrowserOpenResult =
  | { kind: "ready"; browserId: string; state: ReferenceBrowserState }
  | {
      kind: "unavailable";
      reason:
        | "unsupported-platform"
        | "native-addon-missing"
        | "runtime-missing"
        | "observation-driver-unavailable"
        | "initialization-failed";
      cleanupBrowserId?: string;
    };

export type ProjectReferenceOpenResultV3 =
  | ReferenceBrowserStateV3
  | { kind: "cleanup-pending"; browserId: string };

export type ReferenceBrowserOwnerOpenRequestV3 =
  | {
      kind: "project";
      expectedOwnerVersion: string;
      expectedOwnerGeneration: number;
    }
  | {
      kind: "pack";
      expectedRevision: number;
      expectedOwnerGeneration: number;
    }
  | {
      kind: "pack-intake";
      expectedRevision: number;
      expectedOwnerGeneration: number;
    }
  | {
      kind: "pack-library";
      expectedRevision: 0;
      expectedOwnerGeneration: number;
    };

export type PackReferenceBrowserOwnerSnapshotV3 =
  | {
      kind: "pack-workspace";
      workspaceId: string;
      revision: number;
      ownerGeneration: number;
    }
  | {
      kind: "pack-intake";
      intakeId: string;
      revision: number;
      ownerGeneration: number;
    }
  | {
      kind: "pack-library";
      revision: 0;
      ownerGeneration: number;
    };

export type ReferenceBrowserCloseResult =
  | { kind: "closed" }
  | { kind: "cleanup-pending" };

export type ReferenceBrowserControlState =
  | "agent"
  | "taking-over"
  | "manual"
  | "returning"
  | "stopped";

export type ReferenceBrowserDriverKind = "none" | "synthetic-fixture";

export interface ReferenceBrowserReadyState {
  kind: "ready";
  protocolVersion: 2;
  browserId: string;
  ownerGeneration: number;
  navigationGeneration: number;
  visible: boolean;
  supplyState: "unreviewed";
  maySend: false;
  controlState: Exclude<ReferenceBrowserControlState, "stopped">;
  controlEpoch: number;
  driverKind: ReferenceBrowserDriverKind;
  taskBound: boolean;
  overlayHidden: boolean;
  overlayEpoch: number;
}

export interface ReferenceBrowserStoppedState {
  kind: "stopped";
  protocolVersion: 2;
  browserId: string;
  ownerGeneration: number;
  navigationGeneration: number;
  visible: false;
  supplyState: "unreviewed";
  maySend: false;
  controlState: "stopped";
  controlEpoch: number;
  driverKind: ReferenceBrowserDriverKind;
  taskBound: false;
  overlayHidden: boolean;
  overlayEpoch: number;
  reason: "cancelled" | "context-changed" | "task-ended" | "operation-failed";
}

export type ReferenceBrowserState = ReferenceBrowserReadyState | ReferenceBrowserStoppedState;

export type ReferenceBrowserPageModeV3 = "fixture" | "public" | "authenticated" | "unreferenced";
export type ReferenceBrowserControlStateV3 =
  | "app" | "taking-over" | "manual" | "returning" | "stopped";

export interface ReferenceSiteActionV3 {
  protocolVersion: 3;
  referenceId: string;
  expectedOwnerVersion: string;
  expectedOwnerGeneration: number;
}

export interface ProjectReferenceOwnerSnapshotV3 {
  projectVersion: string;
  ownerGeneration: number;
}

export interface ReferenceSiteConnectionV3 {
  protocolVersion: 3;
  connectionId: string;
  referenceId: string;
  connectionRevision: number;
  state:
    | "connecting"
    | "connected"
    | "reauthentication-required"
    | "disconnecting"
    | "disconnected"
    | "cleanup-pending";
}

export interface ReferenceBrowserStateV3 {
  kind: "ready" | "stopped";
  protocolVersion: 3;
  browserId: string;
  ownerGeneration: number;
  navigationGeneration: number;
  pageRevision: number;
  navigationStatus?: "loading" | "loaded" | "failed";
  navigationError?: number;
  address?: string;
  canGoBack?: boolean;
  canGoForward?: boolean;
  popupStatus?: "none" | "initializing" | "open";
  popupGeneration?: string;
  popupNotice?: "failed" | "limit";
  collectorCapabilities: {
    viewportRevision: "supported" | "unsupported";
    textVisibility: "supported" | "unsupported";
  };
  pageMode: ReferenceBrowserPageModeV3;
  active: boolean;
  visible: boolean;
  manualInputEnabled?: boolean;
  supplyState: "unreviewed" | "reviewing" | "reviewed" | "submitting" | "sent" | "cancelled" | "stale" | "failed";
  maySend: boolean;
  controlState: ReferenceBrowserControlStateV3;
  controlEpoch: number;
  driverKind: "none";
  taskBound: false;
  overlayHidden: boolean;
  overlayEpoch: number;
  connection: ReferenceSiteConnectionV3 | null;
  reason?: "cancelled" | "context-changed" | "operation-failed";
}

export interface PageStampV3 {
  browserId: string;
  ownerGeneration: number;
  connectionRevision: number;
  navigationGeneration: number;
  pageRevision: number;
  controlEpoch: number;
}

export type ViewportOmissionV3 = "cross-origin-frame" | "form-value" | "canvas";

export interface ViewportCoverageV3 {
  documentsEncountered: number;
  utf8Bytes: number;
  omissions: ViewportOmissionV3[];
}

export type PageReadRepresentationV3 = "text" | "viewport" | "text-and-viewport";

export interface PageReadRequestV3 {
  protocolVersion: 3;
  browserId: string;
  requestId: string;
  referenceId: string;
  expectedOwnerGeneration: number;
  expectedNavigationGeneration: number;
  expectedPageRevision: number;
  expectedControlEpoch: number;
  representation: PageReadRepresentationV3;
}

export interface PrepareReviewedPageRequestV3 {
  message: string;
  targetEditionIds: string[];
  selectedReferenceIds: string[];
  references?: import("./chat.js").ChatReferenceContext[];
  pageReferenceId: string;
  modelId: string;
  reasoningEffort?: string;
}

export interface FrozenPageRequestV3 {
  requestId: string;
  requestSha256: string;
  sessionId: string;
  userMessageId: string;
  projectId: string;
  projectVersion: string;
  ownerRequestId: string;
  pageReferenceId: string;
  message: string;
  selectedReferenceIds: string[];
  targetEditionIds: string[];
  modelId: string;
  reasoningEffort?: string;
  settingsRevision: number;
  preparedContextDigest: string;
  ownerGeneration: number;
}

export interface ReviewedPagePayloadV3 {
  representations: {
    text?: string;
    png?: {
      data: Uint8Array;
      mimeType: "image/png";
      sha256: string;
      byteLength: number;
      pixelWidth: number;
      pixelHeight: number;
    };
  };
  provenance: {
    source: { origin: string; path: string };
    captureStartedAt: string;
    capturedAt: string;
    viewport: { widthCss: number; heightCss: number; dpr: number };
    coverage: "viewport-only";
    omissions: ViewportOmissionV3[];
    contextLabel?: string;
  };
}

export interface ReferencePageEvidenceV3 {
  protocolVersion: 3;
  kind: "local-only";
  evidenceId: string;
  evidenceRevision: number;
  browserId: string;
  requestId: string;
  referenceId: string;
  ownerGeneration: number;
  navigationGeneration: number;
  pageRevision: number;
  stamp: PageStampV3;
  capturedAt: string;
  provenance: ReviewedPagePayloadV3["provenance"];
  representations: ReviewedPagePayloadV3["representations"];
  payloadSha256: string;
  supplyState: "unreviewed";
  maySend: false;
}

export interface BeginPageReviewV3 {
  requestId: string;
  evidenceId: string;
  expectedEvidenceRevision: number;
  expectedPayloadSha256: string;
  selection: { text: boolean; png: boolean };
}

export interface PageReviewPreviewV3 {
  protocolVersion: 3;
  reviewId: string;
  reviewRevision: number;
  requestId: string;
  evidenceId: string;
  payloadSha256: string;
  payload: ReviewedPagePayloadV3;
  supplyState: "reviewing" | "reviewed";
  maySend: boolean;
}

export interface UpdatePageReviewV3 {
  reviewId: string;
  expectedReviewRevision: number;
  selection?: { text: boolean; png: boolean };
  textRanges?: Array<{ start: number; end: number }>;
  imageRedactions?: Array<{ x: number; y: number; width: number; height: number }>;
}

export interface ReviewedPageEnvelopeV3 {
  protocolVersion: 3;
  requestId: string;
  requestSha256: string;
  reviewId: string;
  reviewRevision: number;
  stamp: PageStampV3;
  payloadSha256: string;
  payload: ReviewedPagePayloadV3;
}

export type ReviewedPageReadinessV3 =
  | { kind: "ready"; requestSha256: string }
  | { kind: "blocked"; code: "unavailable" | "unsupported" | "invalid-request" | "stale" };

export interface PageEvidenceStateChangedV3 {
  protocolVersion: 3;
  requestId: string;
  evidenceId?: string;
  reviewId?: string;
  revision: number;
  state: "unreviewed" | "reviewing" | "reviewed" | "submitting" | "sent" |
    "cancelled" | "stale" | "failed";
  maySend: boolean;
}

export type ReferenceBrowserApiState = ReferenceBrowserState | ReferenceBrowserStateV3;

export interface ReferenceBrowserTabOut {
  browserId: string;
  direction: "next" | "previous";
}

export interface ReferenceBrowserStateChanged {
  state: ReferenceBrowserState;
}

export interface ReferenceBrowserApi {
  open(sourceId: ReferenceBrowserSourceId): Promise<ReferenceBrowserOpenResult>;
  openOwned(input: ReferenceBrowserOwnerOpenRequestV3): Promise<ProjectReferenceOpenResultV3>;
  openProjectReference(input: ReferenceSiteActionV3): Promise<ProjectReferenceOpenResultV3>;
  openPackReference(input: {
    referenceId: string;
    expectedRevision: number;
    expectedOwnerGeneration: number;
  }): Promise<ProjectReferenceOpenResultV3>;
  projectOwner(): Promise<ProjectReferenceOwnerSnapshotV3>;
  packOwner(): Promise<PackReferenceBrowserOwnerSnapshotV3>;
  navigateReference(browserId: string, url: string): Promise<ReferenceBrowserStateV3>;
  goBack(browserId: string): Promise<ReferenceBrowserStateV3>;
  goForward(browserId: string): Promise<ReferenceBrowserStateV3>;
  reloadReference(browserId: string): Promise<ReferenceBrowserStateV3>;
  closePopup(browserId: string, generation: string): Promise<void>;
  connectSite(input: ReferenceSiteActionV3): Promise<ReferenceSiteConnectionV3>;
  completeSiteConnect(input: {
    protocolVersion: 3;
    connectionId: string;
    expectedConnectionRevision: number;
  }): Promise<ReferenceSiteConnectionV3>;
  disconnectSite(input: {
    protocolVersion: 3;
    connectionId: string;
    expectedConnectionRevision: number;
  }): Promise<ReferenceBrowserCloseResult>;
  prepareReviewedPageRequest(input: PrepareReviewedPageRequestV3): Promise<FrozenPageRequestV3>;
  readPageLocal(request: PageReadRequestV3): Promise<ReferencePageEvidenceV3>;
  beginPageReview(input: BeginPageReviewV3): Promise<PageReviewPreviewV3>;
  updatePageReview(input: UpdatePageReviewV3): Promise<PageReviewPreviewV3>;
  sendWithReviewedPage(input: {
    requestId: string;
    reviewId: string;
    expectedReviewRevision: number;
    expectedPayloadSha256: string;
  }): Promise<import("./chat.js").ChatBatchSendResult>;
  cancelPageRead(input: { requestId: string }): Promise<void>;
  layout(browserId: string, layout: ReferenceBrowserLayout): Promise<void>;
  focus(browserId: string): Promise<void>;
  captureLocal(browserId: string): Promise<ReferenceBrowserCapture>;
  cancel(browserId: string): Promise<ReferenceBrowserCloseResult>;
  close(browserId: string, explicit?: boolean): Promise<ReferenceBrowserCloseResult>;
  pendingCleanup(): Promise<string[]>;
  canShowOverlay(browserId: string | null): Promise<boolean>;
  retryCleanup(browserId: string): Promise<ReferenceBrowserCloseResult>;
  state(browserId: string): Promise<ReferenceBrowserState>;
  stateV3(browserId: string): Promise<ReferenceBrowserStateV3>;
  activeState(): Promise<ReferenceBrowserApiState | null>;
  takeOver(browserId: string, expectedControlEpoch: number): Promise<ReferenceBrowserApiState>;
  giveControlBack(browserId: string, expectedControlEpoch: number): Promise<ReferenceBrowserApiState>;
  hideForOverlay(browserId: string, expectedOverlayEpoch: number): Promise<ReferenceBrowserApiState>;
  releaseOverlay(browserId: string, expectedOverlayEpoch: number): Promise<ReferenceBrowserApiState>;
  captureOverlaySnapshot(
    input: ReferenceBrowserOverlaySnapshotRequest
  ): Promise<ReferenceBrowserOverlaySnapshot>;
  onTabOut(listener: (event: ReferenceBrowserTabOut) => void): () => void;
  onStateChanged(listener: (state: ReferenceBrowserState) => void): () => void;
  onStateChangedV3(listener: (state: ReferenceBrowserStateV3) => void): () => void;
  onPageEvidenceStateChanged(listener: (state: PageEvidenceStateChangedV3) => void): () => void;
}
