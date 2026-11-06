import type { IpcRenderer, IpcRendererEvent } from "electron";
import {
  referenceBrowserChannels,
  type ReferenceBrowserApi,
  type ReferenceBrowserCapture,
  type ReferenceBrowserCloseResult,
  type ReferenceBrowserFixtureId,
  type ReferenceBrowserLayout,
  type ReferenceBrowserOpenResult,
  type ReferenceBrowserState,
  type ReferenceBrowserTabOut
} from "../shared/reference-browser.js";

export function createReferenceBrowserApi(
  ipcRenderer: Pick<IpcRenderer, "invoke" | "on" | "removeListener">
): ReferenceBrowserApi {
  return Object.freeze({
    open: (fixtureId: ReferenceBrowserFixtureId) =>
      ipcRenderer.invoke(referenceBrowserChannels.open, fixtureId) as Promise<ReferenceBrowserOpenResult>,
    layout: (browserId: string, layout: ReferenceBrowserLayout) =>
      ipcRenderer.invoke(referenceBrowserChannels.layout, browserId, layout) as Promise<void>,
    focus: (browserId: string) =>
      ipcRenderer.invoke(referenceBrowserChannels.focus, browserId) as Promise<void>,
    captureLocal: (browserId: string) =>
      ipcRenderer.invoke(referenceBrowserChannels.captureLocal, browserId) as Promise<ReferenceBrowserCapture>,
    cancel: (browserId: string) =>
      ipcRenderer.invoke(referenceBrowserChannels.cancel, browserId) as Promise<ReferenceBrowserCloseResult>,
    close: (browserId: string) =>
      ipcRenderer.invoke(referenceBrowserChannels.close, browserId) as Promise<ReferenceBrowserCloseResult>,
    state: (browserId: string) =>
      ipcRenderer.invoke(referenceBrowserChannels.state, browserId) as Promise<ReferenceBrowserState>,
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
    onTabOut: (listener: (event: ReferenceBrowserTabOut) => void) => {
      const handler = (_event: IpcRendererEvent, value: ReferenceBrowserTabOut) => listener(value);
      ipcRenderer.on(referenceBrowserChannels.tabOut, handler);
      return () => ipcRenderer.removeListener(referenceBrowserChannels.tabOut, handler);
    },
    onStateChanged: (listener: (state: ReferenceBrowserState) => void) => {
      const handler = (_event: IpcRendererEvent, value: ReferenceBrowserState) => listener(value);
      ipcRenderer.on(referenceBrowserChannels.stateChanged, handler);
      return () => ipcRenderer.removeListener(referenceBrowserChannels.stateChanged, handler);
    }
  });
}
