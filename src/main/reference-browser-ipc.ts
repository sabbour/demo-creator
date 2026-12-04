import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from "electron";
import {
  referenceBrowserChannels,
  referenceBrowserSourceIds,
  type ReferenceSiteActionV3,
  type ReferenceBrowserLayout,
  type PrepareReviewedPageRequestV3,
  type PageReadRequestV3,
  type BeginPageReviewV3,
  type UpdatePageReviewV3,
  type ReferenceBrowserOwnerOpenRequestV3,
  type ReferenceBrowserOverlaySnapshotRequest
} from "../shared/reference-browser.js";
import {
  ReferenceBrowserController,
  type ReferenceBrowserWindow
} from "./reference-browser.js";

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

export interface ReferenceBrowserIpcOptions {
  ipcMain: Pick<IpcMain, "handle" | "removeHandler">;
  controller: ReferenceBrowserController;
  requireTrustedWindow(event: IpcMainInvokeEvent): BrowserWindow;
  onUserNavigated?(window: ReferenceBrowserWindow, url: string): void;
  onBrowserOpened?(window: ReferenceBrowserWindow): void;
}

export function registerReferenceBrowserIpc(options: ReferenceBrowserIpcOptions): () => void {
  const handle = (
    channel: string,
    count: number,
    operation: (window: ReferenceBrowserWindow, args: unknown[]) => unknown
  ) => {
    const handler: Handler = async (event, ...args) => {
      const window = options.requireTrustedWindow(event);
      if (args.length !== count) throw new Error("The browser operation has invalid arguments.");
      return operation(window as ReferenceBrowserWindow, args);
    };
    options.ipcMain.handle(channel, handler);
  };

  handle(referenceBrowserChannels.open, 1, (window, args) => {
    const sourceId = args[0];
    if (!isSourceId(sourceId)) throw new Error("This browser source is not registered.");
    return options.controller.open(window, sourceId);
  });
  handle(referenceBrowserChannels.layout, 2, (window, args) => {
    const browserId = requireBrowserId(args[0]);
    return options.controller.layout(window, browserId, requireLayout(args[1]));
  });
  handle(referenceBrowserChannels.focus, 1, (window, args) =>
    options.controller.focus(window, requireBrowserId(args[0])));
  handle(referenceBrowserChannels.captureLocal, 1, (window, args) =>
    options.controller.captureLocal(window, requireBrowserId(args[0])));
  handle(referenceBrowserChannels.cancel, 1, (window, args) =>
    options.controller.cancel(window, requireBrowserId(args[0])));
  handle(referenceBrowserChannels.close, 2, (window, args) => {
    if (args[1] !== undefined && typeof args[1] !== "boolean") {
      throw new Error("The browser close request is invalid.");
    }
    return options.controller.close(window, requireBrowserId(args[0]), args[1] === true);
  });
  handle(referenceBrowserChannels.pendingCleanup, 0, (window) =>
    options.controller.listPendingCleanup(window));
  handle(referenceBrowserChannels.canShowOverlay, 1, (window, args) =>
    options.controller.canShowOverlay(window, args[0] === null ? null : requireBrowserId(args[0])));
  handle(referenceBrowserChannels.retryCleanup, 1, (window, args) =>
    options.controller.retryCleanup(window, requireBrowserId(args[0])));
  handle(referenceBrowserChannels.state, 1, (window, args) =>
    options.controller.state(window, requireBrowserId(args[0])));
  handle(referenceBrowserChannels.stateV3, 1, (window, args) =>
    options.controller.stateV3(window, requireBrowserId(args[0])));
  handle(referenceBrowserChannels.activeState, 0, (window) =>
    options.controller.activeState(window));
  handle(referenceBrowserChannels.projectOwner, 0, (window) =>
    options.controller.projectOwner(window));
  handle(referenceBrowserChannels.packOwner, 0, (window) =>
    options.controller.packBrowserOwner(window));
  handle(referenceBrowserChannels.navigateReference, 2, async (window, args) => {
    const url = requireWebsiteAddress(args[1]);
    const state = await options.controller.navigateReference(
      window,
      requireBrowserId(args[0]),
      url
    );
    options.onUserNavigated?.(window, url);
    return state;
  });
  handle(referenceBrowserChannels.goBack, 1, (window, args) =>
    options.controller.goBack(window, requireBrowserId(args[0])));
  handle(referenceBrowserChannels.goForward, 1, (window, args) =>
    options.controller.goForward(window, requireBrowserId(args[0])));
  handle(referenceBrowserChannels.reloadReference, 1, (window, args) =>
    options.controller.reloadReference(window, requireBrowserId(args[0])));
  handle(referenceBrowserChannels.closePopup, 2, (window, args) => {
    if (typeof args[1] !== "string" || !/^[1-9][0-9]{0,19}$/u.test(args[1])) {
      throw new Error("The sign-in window request is invalid.");
    }
    return options.controller.closePopup(window, requireBrowserId(args[0]), args[1]);
  });
  handle(referenceBrowserChannels.openProjectReference, 1, async (window, args) => {
    const state = await options.controller.openProjectReference(window, requireProjectAction(args[0]));
    if (state.kind === "ready") {
      options.onBrowserOpened?.(window);
      if (state.address) options.onUserNavigated?.(window, state.address);
    }
    return state;
  });
  handle(referenceBrowserChannels.openPackReference, 1, async (window, args) => {
    const state = await options.controller.openPackReference(window, requirePackReferenceAction(args[0]));
    if (state.kind === "ready") {
      options.onBrowserOpened?.(window);
      if (state.address) options.onUserNavigated?.(window, state.address);
    }
    return state;
  });
  handle(referenceBrowserChannels.openOwned, 1, async (window, args) => {
    const state = await options.controller.openOwned(window, requireOwnedOpenAction(args[0]));
    if (state.kind === "ready") {
      options.onBrowserOpened?.(window);
      if (state.address) options.onUserNavigated?.(window, state.address);
    }
    return state;
  });
  handle(referenceBrowserChannels.connectSite, 1, (window, args) =>
    options.controller.connectSite(window, requireProjectAction(args[0])));
  handle(referenceBrowserChannels.completeSiteConnect, 1, (window, args) =>
    options.controller.completeSiteConnect(window, requireConnectionAction(args[0])));
  handle(referenceBrowserChannels.disconnectSite, 1, (window, args) =>
    options.controller.disconnectSite(window, requireConnectionAction(args[0])));
  handle(referenceBrowserChannels.prepareReviewedPageRequest, 1, (window, args) =>
    options.controller.prepareReviewedPageRequest(window, requirePagePreparation(args[0])));
  handle(referenceBrowserChannels.readPageLocal, 1, (window, args) =>
    options.controller.readPageLocal(window, requirePageRead(args[0])));
  handle(referenceBrowserChannels.beginPageReview, 1, (window, args) =>
    options.controller.beginPageReview(window, requireBeginPageReview(args[0])));
  handle(referenceBrowserChannels.updatePageReview, 1, (window, args) =>
    options.controller.updatePageReview(window, requireUpdatePageReview(args[0])));
  handle(referenceBrowserChannels.sendWithReviewedPage, 1, (window, args) =>
    options.controller.sendWithReviewedPage(window, requireReviewedPageSend(args[0])));
  handle(referenceBrowserChannels.cancelPageRead, 1, (window, args) =>
    options.controller.cancelPageRead(window, requireCancelPageRead(args[0]).requestId));
  handle(referenceBrowserChannels.takeOver, 2, (window, args) =>
    options.controller.takeOver(
      window,
      requireBrowserId(args[0]),
      requireEpoch(args[1], "control")
    ));
  handle(referenceBrowserChannels.giveControlBack, 2, (window, args) =>
    options.controller.giveControlBack(
      window,
      requireBrowserId(args[0]),
      requireEpoch(args[1], "control")
    ));
  handle(referenceBrowserChannels.hideForOverlay, 2, (window, args) =>
    options.controller.hideForOverlay(
      window,
      requireBrowserId(args[0]),
      requireEpoch(args[1], "overlay")
    ));
  handle(referenceBrowserChannels.releaseOverlay, 2, (window, args) =>
    options.controller.releaseOverlay(
      window,
      requireBrowserId(args[0]),
      requireEpoch(args[1], "overlay")
    ));
  handle(referenceBrowserChannels.captureOverlaySnapshot, 1, (window, args) =>
    options.controller.captureOverlaySnapshot(
      window,
      requireOverlaySnapshotRequest(args[0])
    ));

  const removeTabOutListener = options.controller.onTabOut((window, event) => {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(referenceBrowserChannels.tabOut, event);
    }
  });
  const removeStateChangedListener = options.controller.onStateChanged((window, state) => {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(referenceBrowserChannels.stateChanged, state);
    }
  });
  const removeStateChangedV3Listener = options.controller.onStateChangedV3((window, state) => {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(referenceBrowserChannels.stateChangedV3, state);
    }
  });
  const removePageEvidenceListener = options.controller.onPageEvidenceStateChanged((window, state) => {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(referenceBrowserChannels.pageEvidenceChanged, state);
    }
  });

  return () => {
    for (const channel of Object.values(referenceBrowserChannels)) {
      if (channel !== referenceBrowserChannels.tabOut &&
          channel !== referenceBrowserChannels.stateChanged &&
          channel !== referenceBrowserChannels.stateChangedV3 &&
          channel !== referenceBrowserChannels.pageEvidenceChanged) {
        options.ipcMain.removeHandler(channel);
      }
    }
    removeTabOutListener();
    removeStateChangedListener();
    removeStateChangedV3Listener();
    removePageEvidenceListener();
  };
}

function requireRecord(value: unknown, keys: string, allowed?: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The page review request is invalid.");
  }
  const record = value as Record<string, unknown>;
  const actual = Object.keys(record).sort().join(",");
  if (actual !== keys && (!allowed || Object.keys(record).some((key) => !allowed.includes(key)))) {
    throw new Error("The page review request is invalid.");
  }
  return record;
}

function requirePagePreparation(value: unknown): PrepareReviewedPageRequestV3 {
  const record = requireRecord(value, [
    "message", "pageReferenceId", "selectedReferenceIds", "targetEditionIds", "modelId"
  ].sort().join(","), [
    "message", "pageReferenceId", "selectedReferenceIds", "targetEditionIds",
    "modelId", "reasoningEffort", "references"
  ]);
  if (typeof record.message !== "string" ||
      !Array.isArray(record.targetEditionIds) ||
      !Array.isArray(record.selectedReferenceIds) ||
      typeof record.pageReferenceId !== "string" ||
      typeof record.modelId !== "string" ||
      (record.reasoningEffort !== undefined && typeof record.reasoningEffort !== "string") ||
      (record.references !== undefined && !Array.isArray(record.references))) {
    throw new Error("The page request is invalid.");
  }
  return record as unknown as PrepareReviewedPageRequestV3;
}

function requirePageRead(value: unknown): PageReadRequestV3 {
  const record = requireRecord(value, [
    "browserId", "expectedControlEpoch", "expectedNavigationGeneration", "expectedOwnerGeneration",
    "expectedPageRevision", "protocolVersion", "referenceId", "representation", "requestId"
  ].sort().join(","));
  return record as unknown as PageReadRequestV3;
}

function requireBeginPageReview(value: unknown): BeginPageReviewV3 {
  const record = requireRecord(value, "evidenceId,expectedEvidenceRevision,expectedPayloadSha256,requestId,selection");
  if (typeof record.requestId !== "string" || typeof record.evidenceId !== "string" ||
      typeof record.expectedEvidenceRevision !== "number" ||
      typeof record.expectedPayloadSha256 !== "string" ||
      !record.selection || typeof record.selection !== "object" || Array.isArray(record.selection)) {
    throw new Error("The page review request is invalid.");
  }
  return record as unknown as BeginPageReviewV3;
}

function requireUpdatePageReview(value: unknown): UpdatePageReviewV3 {
  const record = requireRecord(value, "expectedReviewRevision,reviewId", [
    "reviewId", "expectedReviewRevision", "selection", "textRanges", "imageRedactions"
  ]);
  if (typeof record.reviewId !== "string" || typeof record.expectedReviewRevision !== "number" ||
      (record.selection !== undefined &&
        (!record.selection || typeof record.selection !== "object" || Array.isArray(record.selection))) ||
      (record.textRanges !== undefined && !Array.isArray(record.textRanges)) ||
      (record.imageRedactions !== undefined && !Array.isArray(record.imageRedactions))) {
    throw new Error("The page review update is invalid.");
  }
  return record as unknown as UpdatePageReviewV3;
}

function requireReviewedPageSend(value: unknown): {
  requestId: string; reviewId: string; expectedReviewRevision: number; expectedPayloadSha256: string;
} {
  const record = requireRecord(value, "expectedPayloadSha256,expectedReviewRevision,requestId,reviewId");
  if (typeof record.requestId !== "string" || typeof record.reviewId !== "string" ||
      typeof record.expectedReviewRevision !== "number" ||
      typeof record.expectedPayloadSha256 !== "string") {
    throw new Error("The reviewed-page Send request is invalid.");
  }
  return record as unknown as {
    requestId: string; reviewId: string; expectedReviewRevision: number; expectedPayloadSha256: string;
  };
}

function requireCancelPageRead(value: unknown): { requestId: string } {
  const record = requireRecord(value, "requestId");
  if (typeof record.requestId !== "string") throw new Error("The page cancellation is invalid.");
  return { requestId: record.requestId };
}

function isSourceId(value: unknown): value is (typeof referenceBrowserSourceIds)[number] {
  return typeof value === "string" &&
    (referenceBrowserSourceIds as readonly string[]).includes(value);
}

function requireBrowserId(value: unknown): string {
  if (typeof value !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error("The browser ID is invalid.");
  }
  return value;
}

function requireProjectAction(value: unknown): ReferenceSiteActionV3 {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The saved-reference browser request is invalid.");
  }
  const action = value as Record<string, unknown>;
  const keys = Object.keys(action).sort();
  if (keys.join(",") !== "expectedOwnerGeneration,expectedOwnerVersion,protocolVersion,referenceId" ||
      action.protocolVersion !== 3 ||
      typeof action.referenceId !== "string" ||
      action.referenceId.trim().length === 0 ||
      action.referenceId.length > 200 ||
      typeof action.expectedOwnerVersion !== "string" ||
      !/^[a-f0-9]{64}$/i.test(action.expectedOwnerVersion) ||
      typeof action.expectedOwnerGeneration !== "number" ||
      !Number.isSafeInteger(action.expectedOwnerGeneration) ||
      action.expectedOwnerGeneration < 0) {
    throw new Error("The saved-reference browser request is invalid.");
  }
  return {
    protocolVersion: 3,
    referenceId: action.referenceId,
    expectedOwnerVersion: action.expectedOwnerVersion,
    expectedOwnerGeneration: action.expectedOwnerGeneration
  };
}

function requireOwnedOpenAction(value: unknown): ReferenceBrowserOwnerOpenRequestV3 {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The browser owner request is invalid.");
  }
  const action = value as Record<string, unknown>;
  const generation = action.expectedOwnerGeneration;
  if (typeof generation !== "number" || !Number.isSafeInteger(generation) || generation < 1) {
    throw new Error("The browser owner request is invalid.");
  }
  if (action.kind === "project") {
    if (Object.keys(action).sort().join(",") !== "expectedOwnerGeneration,expectedOwnerVersion,kind" ||
        typeof action.expectedOwnerVersion !== "string" ||
        !/^[a-f0-9]{64}$/i.test(action.expectedOwnerVersion)) {
      throw new Error("The browser owner request is invalid.");
    }
    return {
      kind: "project",
      expectedOwnerVersion: action.expectedOwnerVersion,
      expectedOwnerGeneration: generation
    };
  }
  if (action.kind === "pack") {
    if (Object.keys(action).sort().join(",") !== "expectedOwnerGeneration,expectedRevision,kind" ||
        typeof action.expectedRevision !== "number" ||
        !Number.isSafeInteger(action.expectedRevision) || action.expectedRevision < 0) {
      throw new Error("The browser owner request is invalid.");
    }
    return {
      kind: "pack",
      expectedRevision: action.expectedRevision,
      expectedOwnerGeneration: generation
    };
  }
  if (action.kind === "pack-intake") {
    if (Object.keys(action).sort().join(",") !== "expectedOwnerGeneration,expectedRevision,kind" ||
        typeof action.expectedRevision !== "number" ||
        !Number.isSafeInteger(action.expectedRevision) || action.expectedRevision < 0) {
      throw new Error("The browser owner request is invalid.");
    }
    return {
      kind: "pack-intake",
      expectedRevision: action.expectedRevision,
      expectedOwnerGeneration: generation
    };
  }
  if (action.kind === "pack-library") {
    if (Object.keys(action).sort().join(",") !== "expectedOwnerGeneration,expectedRevision,kind" ||
        action.expectedRevision !== 0) {
      throw new Error("The browser owner request is invalid.");
    }
    return {
      kind: "pack-library",
      expectedRevision: 0,
      expectedOwnerGeneration: generation,
    };
  }
  throw new Error("The browser owner request is invalid.");
}

function requirePackReferenceAction(value: unknown): {
  referenceId: string;
  expectedRevision: number;
  expectedOwnerGeneration: number;
} {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The Pack reference request is invalid.");
  }
  const action = value as Record<string, unknown>;
  if (Object.keys(action).sort().join(",") !==
        "expectedOwnerGeneration,expectedRevision,referenceId" ||
      typeof action.referenceId !== "string" ||
      !/^[a-zA-Z][a-zA-Z0-9._-]{0,127}$/u.test(action.referenceId) ||
      typeof action.expectedRevision !== "number" ||
      !Number.isSafeInteger(action.expectedRevision) || action.expectedRevision < 0 ||
      typeof action.expectedOwnerGeneration !== "number" ||
      !Number.isSafeInteger(action.expectedOwnerGeneration) || action.expectedOwnerGeneration < 1) {
    throw new Error("The Pack reference request is invalid.");
  }
  return {
    referenceId: action.referenceId,
    expectedRevision: action.expectedRevision,
    expectedOwnerGeneration: action.expectedOwnerGeneration
  };
}

function requireConnectionAction(value: unknown): {
  protocolVersion: 3;
  connectionId: string;
  expectedConnectionRevision: number;
} {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The site connection request is invalid.");
  }
  const action = value as Record<string, unknown>;
  const keys = Object.keys(action).sort();
  if (keys.join(",") !== "connectionId,expectedConnectionRevision,protocolVersion" ||
      action.protocolVersion !== 3 ||
      typeof action.connectionId !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(action.connectionId) ||
      typeof action.expectedConnectionRevision !== "number" ||
      !Number.isSafeInteger(action.expectedConnectionRevision) ||
      action.expectedConnectionRevision < 1) {
    throw new Error("The site connection request is invalid.");
  }
  return {
    protocolVersion: 3,
    connectionId: action.connectionId,
    expectedConnectionRevision: action.expectedConnectionRevision
  };
}

function requireWebsiteAddress(value: unknown): string {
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
  return url.toString();
}

function requireLayout(value: unknown): ReferenceBrowserLayout {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The browser layout is invalid.");
  }
  const layout = value as Record<string, unknown>;
  const keys = Object.keys(layout).sort();
  if ((keys.join(",") !== "height,overlayEpoch,sequence,width,x,y" &&
       keys.join(",") !== "height,overlayEpoch,sequence,width,x,y,zoom") ||
      typeof layout.x !== "number" ||
      typeof layout.y !== "number" ||
      typeof layout.width !== "number" ||
      typeof layout.height !== "number" ||
      (layout.zoom !== undefined && typeof layout.zoom !== "number") ||
      (layout.zoom !== undefined &&
        (!Number.isFinite(layout.zoom) || layout.zoom <= 0 || layout.zoom > 1)) ||
      typeof layout.sequence !== "number" ||
      typeof layout.overlayEpoch !== "number" ||
      !Number.isSafeInteger(layout.sequence) ||
      layout.sequence < 1 ||
      !Number.isSafeInteger(layout.overlayEpoch) ||
      layout.overlayEpoch < 0) {
    throw new Error("The browser layout is invalid.");
  }
  return {
    x: layout.x,
    y: layout.y,
    width: layout.width,
    height: layout.height,
    ...(layout.zoom === undefined ? {} : { zoom: layout.zoom }),
    sequence: layout.sequence,
    overlayEpoch: layout.overlayEpoch
  };
}

function requireOverlaySnapshotRequest(
  value: unknown
): ReferenceBrowserOverlaySnapshotRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The browser overlay capture request is invalid.");
  }
  const request = value as Record<string, unknown>;
  if (Object.keys(request).sort().join(",") !==
      "browserId,expectedOverlayEpoch,expectedOwnerGeneration") {
    throw new Error("The browser overlay capture request is invalid.");
  }
  return {
    browserId: requireBrowserId(request.browserId),
    expectedOwnerGeneration: requireEpoch(request.expectedOwnerGeneration, "owner"),
    expectedOverlayEpoch: requireEpoch(request.expectedOverlayEpoch, "overlay")
  };
}

function requireEpoch(value: unknown, kind: "control" | "overlay" | "owner"): number {
  if (typeof value !== "number" ||
      !Number.isSafeInteger(value) ||
      value < 0) {
    throw new Error(`The browser ${kind} epoch is invalid.`);
  }
  return value;
}
