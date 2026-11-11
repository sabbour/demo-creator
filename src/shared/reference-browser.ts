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
  projectOwner: "reference-browser:project-owner",
  navigateReference: "reference-browser:navigate-reference",
  closePopup: "reference-browser:close-popup",
  tabOut: "reference-browser:tab-out",
  takeOver: "reference-browser:take-over",
  giveControlBack: "reference-browser:give-control-back",
  hideForOverlay: "reference-browser:hide-for-overlay",
  releaseOverlay: "reference-browser:release-overlay",
  stateChanged: "reference-browser:state-changed",
  stateChangedV3: "reference-browser:state-changed-v3",
  openProjectReference: "reference-browser:open-project-reference",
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
    return url.protocol === "https:" && !url.username && !url.password &&
      (!url.port || url.port === "443") && isPublicHostname(url.hostname);
  } catch {
    return false;
  }
}

// shortcut: DNS names that resolve to private addresses are not checked here.
function isPublicHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("[") && host.endsWith("]")) return isPublicIpv6(host.slice(1, -1));
  if (!host.includes(".") || host === "localhost" || host.endsWith(".localhost")) return false;
  const ipv4 = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  return !ipv4 || isPublicIpv4(Number(ipv4[1]), Number(ipv4[2]));
}

function isPublicIpv4(a: number, b: number): boolean {
  return !(a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127));
}

function isPublicIpv6(address: string): boolean {
  const [head, tail = ""] = address.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = address.includes("::")
    ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right]
    : left;
  const words = groups.map((group) => parseInt(group, 16));
  const [first = NaN, , , , , sixth = NaN, seventh = NaN, last = NaN] = words;
  if (words.length !== 8 || words.some((word) => Number.isNaN(word))) return false;
  if (words.slice(0, 7).every((word) => word === 0) && last <= 1) return false;
  if ((first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80) return false;
  if (words.slice(0, 5).every((word) => word === 0) && sixth === 0xffff) {
    return isPublicIpv4(seventh >> 8, seventh & 0xff);
  }
  return true;
}

export interface ReferenceBrowserLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  sequence: number;
  overlayEpoch: number;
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

export type ReferenceBrowserPageModeV3 = "fixture" | "public" | "authenticated";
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
  popupStatus?: "none" | "initializing" | "open";
  popupGeneration?: string;
  popupNotice?: "failed" | "limit";
  collectorCapabilities: {
    viewportRevision: "supported" | "unsupported";
    textVisibility: "supported" | "unsupported";
  };
  pageMode: ReferenceBrowserPageModeV3;
  visible: boolean;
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
  openProjectReference(input: ReferenceSiteActionV3): Promise<ProjectReferenceOpenResultV3>;
  projectOwner(): Promise<ProjectReferenceOwnerSnapshotV3>;
  navigateReference(browserId: string, url: string): Promise<ReferenceBrowserStateV3>;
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
  close(browserId: string): Promise<ReferenceBrowserCloseResult>;
  pendingCleanup(): Promise<string[]>;
  canShowOverlay(browserId: string | null): Promise<boolean>;
  retryCleanup(browserId: string): Promise<ReferenceBrowserCloseResult>;
  state(browserId: string): Promise<ReferenceBrowserState>;
  stateV3(browserId: string): Promise<ReferenceBrowserStateV3>;
  takeOver(browserId: string, expectedControlEpoch: number): Promise<ReferenceBrowserApiState>;
  giveControlBack(browserId: string, expectedControlEpoch: number): Promise<ReferenceBrowserApiState>;
  hideForOverlay(browserId: string, expectedOverlayEpoch: number): Promise<ReferenceBrowserApiState>;
  releaseOverlay(browserId: string, expectedOverlayEpoch: number): Promise<ReferenceBrowserApiState>;
  onTabOut(listener: (event: ReferenceBrowserTabOut) => void): () => void;
  onStateChanged(listener: (state: ReferenceBrowserState) => void): () => void;
  onStateChangedV3(listener: (state: ReferenceBrowserStateV3) => void): () => void;
  onPageEvidenceStateChanged(listener: (state: PageEvidenceStateChangedV3) => void): () => void;
}
