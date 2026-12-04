import type { IpcRenderer, IpcRendererEvent } from "electron";
import {
  referenceBrowserChannels,
  type ReferenceBrowserApi,
  type ReferenceBrowserCapture,
  type ReferenceBrowserCloseResult,
  type ReferenceBrowserStateV3,
  type ReferenceBrowserSourceId,
  type ReferenceBrowserLayout,
  type ReferenceBrowserOpenResult,
  type ReferenceBrowserOverlaySnapshot,
  type ReferenceBrowserOverlaySnapshotRequest,
  type ProjectReferenceOpenResultV3,
  type ReferenceBrowserState,
  type ReferenceBrowserTabOut,
  type ReferenceSiteActionV3,
  type ProjectReferenceOwnerSnapshotV3,
  type ReferenceBrowserOwnerOpenRequestV3,
  type ReferenceSiteConnectionV3,
  type PrepareReviewedPageRequestV3,
  type FrozenPageRequestV3,
  type PageReadRequestV3,
  type ReferencePageEvidenceV3,
  type BeginPageReviewV3,
  type PageReviewPreviewV3,
  type UpdatePageReviewV3,
  type PageEvidenceStateChangedV3
} from "../shared/reference-browser.js";

export function createReferenceBrowserApi(
  ipcRenderer: Pick<IpcRenderer, "invoke" | "on" | "removeListener">
): ReferenceBrowserApi {
  return Object.freeze({
    open: (sourceId: ReferenceBrowserSourceId) =>
      ipcRenderer.invoke(referenceBrowserChannels.open, sourceId) as Promise<ReferenceBrowserOpenResult>,
    openOwned: (input: ReferenceBrowserOwnerOpenRequestV3) =>
      ipcRenderer.invoke(referenceBrowserChannels.openOwned, input) as Promise<ProjectReferenceOpenResultV3>,
    openProjectReference: (input: ReferenceSiteActionV3) =>
      ipcRenderer.invoke(referenceBrowserChannels.openProjectReference, input) as Promise<ProjectReferenceOpenResultV3>,
    openPackReference: (input: {
      referenceId: string;
      expectedRevision: number;
      expectedOwnerGeneration: number;
    }) =>
      ipcRenderer.invoke(referenceBrowserChannels.openPackReference, input) as Promise<ProjectReferenceOpenResultV3>,
    projectOwner: () =>
      ipcRenderer.invoke(referenceBrowserChannels.projectOwner) as Promise<ProjectReferenceOwnerSnapshotV3>,
    packOwner: () =>
      ipcRenderer.invoke(referenceBrowserChannels.packOwner) as ReturnType<ReferenceBrowserApi["packOwner"]>,
    navigateReference: (browserId: string, url: string) =>
      ipcRenderer.invoke(referenceBrowserChannels.navigateReference, browserId, url) as Promise<ReferenceBrowserStateV3>,
    goBack: (browserId: string) =>
      ipcRenderer.invoke(referenceBrowserChannels.goBack, browserId) as Promise<ReferenceBrowserStateV3>,
    goForward: (browserId: string) =>
      ipcRenderer.invoke(referenceBrowserChannels.goForward, browserId) as Promise<ReferenceBrowserStateV3>,
    reloadReference: (browserId: string) =>
      ipcRenderer.invoke(referenceBrowserChannels.reloadReference, browserId) as Promise<ReferenceBrowserStateV3>,
    closePopup: (browserId: string, generation: string) =>
      ipcRenderer.invoke(referenceBrowserChannels.closePopup, browserId, generation) as Promise<void>,
    connectSite: (input: ReferenceSiteActionV3) =>
      ipcRenderer.invoke(referenceBrowserChannels.connectSite, input) as Promise<ReferenceSiteConnectionV3>,
    completeSiteConnect: (input: {
      protocolVersion: 3;
      connectionId: string;
      expectedConnectionRevision: number;
    }) =>
      ipcRenderer.invoke(referenceBrowserChannels.completeSiteConnect, input) as Promise<ReferenceSiteConnectionV3>,
    disconnectSite: (input: {
      protocolVersion: 3;
      connectionId: string;
      expectedConnectionRevision: number;
    }) =>
      ipcRenderer.invoke(referenceBrowserChannels.disconnectSite, input) as Promise<ReferenceBrowserCloseResult>,
    prepareReviewedPageRequest: (input: PrepareReviewedPageRequestV3) =>
      ipcRenderer.invoke(referenceBrowserChannels.prepareReviewedPageRequest, input) as Promise<FrozenPageRequestV3>,
    readPageLocal: (request: PageReadRequestV3) =>
      ipcRenderer.invoke(referenceBrowserChannels.readPageLocal, request) as Promise<ReferencePageEvidenceV3>,
    beginPageReview: (input: BeginPageReviewV3) =>
      ipcRenderer.invoke(referenceBrowserChannels.beginPageReview, input) as Promise<PageReviewPreviewV3>,
    updatePageReview: (input: UpdatePageReviewV3) =>
      ipcRenderer.invoke(referenceBrowserChannels.updatePageReview, input) as Promise<PageReviewPreviewV3>,
    sendWithReviewedPage: (input: {
      requestId: string;
      reviewId: string;
      expectedReviewRevision: number;
      expectedPayloadSha256: string;
    }) =>
      ipcRenderer.invoke(referenceBrowserChannels.sendWithReviewedPage, input) as Promise<import("../shared/chat.js").ChatBatchSendResult>,
    cancelPageRead: (input: { requestId: string }) =>
      ipcRenderer.invoke(referenceBrowserChannels.cancelPageRead, input) as Promise<void>,
    layout: (browserId: string, layout: ReferenceBrowserLayout) =>
      ipcRenderer.invoke(referenceBrowserChannels.layout, browserId, layout) as Promise<void>,
    focus: (browserId: string) =>
      ipcRenderer.invoke(referenceBrowserChannels.focus, browserId) as Promise<void>,
    captureLocal: (browserId: string) =>
      ipcRenderer.invoke(referenceBrowserChannels.captureLocal, browserId) as Promise<ReferenceBrowserCapture>,
    cancel: (browserId: string) =>
      ipcRenderer.invoke(referenceBrowserChannels.cancel, browserId) as Promise<ReferenceBrowserCloseResult>,
    close: (browserId: string, explicit = false) =>
      ipcRenderer.invoke(referenceBrowserChannels.close, browserId, explicit) as Promise<ReferenceBrowserCloseResult>,
    pendingCleanup: () =>
      ipcRenderer.invoke(referenceBrowserChannels.pendingCleanup) as Promise<string[]>,
    canShowOverlay: (browserId: string | null) =>
      ipcRenderer.invoke(referenceBrowserChannels.canShowOverlay, browserId) as Promise<boolean>,
    retryCleanup: (browserId: string) =>
      ipcRenderer.invoke(referenceBrowserChannels.retryCleanup, browserId) as Promise<ReferenceBrowserCloseResult>,
    state: (browserId: string) =>
      ipcRenderer.invoke(referenceBrowserChannels.state, browserId) as Promise<ReferenceBrowserState>,
    stateV3: (browserId: string) =>
      ipcRenderer.invoke(referenceBrowserChannels.stateV3, browserId) as Promise<ReferenceBrowserStateV3>,
    activeState: () =>
      ipcRenderer.invoke(referenceBrowserChannels.activeState) as Promise<import("../shared/reference-browser.js").ReferenceBrowserApiState | null>,
    takeOver: (browserId: string, expectedControlEpoch: number) =>
      ipcRenderer.invoke(
        referenceBrowserChannels.takeOver,
        browserId,
        expectedControlEpoch
      ) as Promise<ReferenceBrowserState>,
    giveControlBack: (browserId: string, expectedControlEpoch: number) =>
      ipcRenderer.invoke(
        referenceBrowserChannels.giveControlBack,
        browserId,
        expectedControlEpoch
      ) as Promise<ReferenceBrowserState>,
    hideForOverlay: (browserId: string, expectedOverlayEpoch: number) =>
      ipcRenderer.invoke(
        referenceBrowserChannels.hideForOverlay,
        browserId,
        expectedOverlayEpoch
      ) as Promise<ReferenceBrowserState>,
    releaseOverlay: (browserId: string, expectedOverlayEpoch: number) =>
      ipcRenderer.invoke(
        referenceBrowserChannels.releaseOverlay,
        browserId,
        expectedOverlayEpoch
      ) as Promise<ReferenceBrowserState>,
    captureOverlaySnapshot: (input: ReferenceBrowserOverlaySnapshotRequest) =>
      ipcRenderer.invoke(
        referenceBrowserChannels.captureOverlaySnapshot,
        input
      ) as Promise<ReferenceBrowserOverlaySnapshot>,
    onTabOut: (listener: (event: ReferenceBrowserTabOut) => void) => {
      const handler = (_event: IpcRendererEvent, value: ReferenceBrowserTabOut) => listener(value);
      ipcRenderer.on(referenceBrowserChannels.tabOut, handler);
      return () => ipcRenderer.removeListener(referenceBrowserChannels.tabOut, handler);
    },
    onStateChanged: (listener: (state: ReferenceBrowserState) => void) => {
      const handler = (_event: IpcRendererEvent, value: ReferenceBrowserState) => listener(value);
      ipcRenderer.on(referenceBrowserChannels.stateChanged, handler);
      return () => ipcRenderer.removeListener(referenceBrowserChannels.stateChanged, handler);
    },
    onStateChangedV3: (listener: (state: ReferenceBrowserStateV3) => void) => {
      const handler = (_event: IpcRendererEvent, value: ReferenceBrowserStateV3) => listener(value);
      ipcRenderer.on(referenceBrowserChannels.stateChangedV3, handler);
      return () => ipcRenderer.removeListener(referenceBrowserChannels.stateChangedV3, handler);
    },
    onPageEvidenceStateChanged: (listener: (state: PageEvidenceStateChangedV3) => void) => {
      const handler = (_event: IpcRendererEvent, value: PageEvidenceStateChangedV3) => listener(value);
      ipcRenderer.on(referenceBrowserChannels.pageEvidenceChanged, handler);
      return () => ipcRenderer.removeListener(referenceBrowserChannels.pageEvidenceChanged, handler);
    }
  });
}
