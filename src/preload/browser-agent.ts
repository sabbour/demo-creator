import type { IpcRenderer, IpcRendererEvent } from "electron";
import {
  browserAgentChannels,
  type BrowserAgentApi,
  type BrowserAgentState,
  type BrowserOriginApprovalRequest,
  type BrowserOriginApprovalResolution
} from "../shared/browser-agent.js";

export function createBrowserAgentApi(
  ipcRenderer: Pick<IpcRenderer, "invoke" | "on" | "removeListener">
): BrowserAgentApi {
  return Object.freeze({
    share: (browserId: string, enabled: boolean) =>
      ipcRenderer.invoke(browserAgentChannels.share, browserId, enabled) as Promise<BrowserAgentState>,
    selectTab: (tabId: string) =>
      ipcRenderer.invoke(browserAgentChannels.selectTab, tabId) as Promise<BrowserAgentState>,
    selectViewport: (presetId: string) =>
      ipcRenderer.invoke(browserAgentChannels.selectViewport, presetId) as Promise<BrowserAgentState>,
    state: () => ipcRenderer.invoke(browserAgentChannels.state) as Promise<BrowserAgentState>,
    onStateChanged: (listener: (state: BrowserAgentState) => void) => {
      const handler = (_event: IpcRendererEvent, state: BrowserAgentState) => listener(state);
      ipcRenderer.on(browserAgentChannels.stateChanged, handler);
      return () => ipcRenderer.removeListener(browserAgentChannels.stateChanged, handler);
    },
    onOriginApprovalRequested: (listener: (request: BrowserOriginApprovalRequest) => void) => {
      const handler = (_event: IpcRendererEvent, request: BrowserOriginApprovalRequest) => listener(request);
      ipcRenderer.on(browserAgentChannels.originApprovalRequested, handler);
      return () => ipcRenderer.removeListener(browserAgentChannels.originApprovalRequested, handler);
    },
    onOriginApprovalCancelled: (listener: (requestId: string) => void) => {
      const handler = (_event: IpcRendererEvent, requestId: string) => listener(requestId);
      ipcRenderer.on(browserAgentChannels.originApprovalCancelled, handler);
      return () => ipcRenderer.removeListener(browserAgentChannels.originApprovalCancelled, handler);
    },
    pendingOriginApprovals: (packScopeKey?: string) =>
      ipcRenderer.invoke(browserAgentChannels.pendingOriginApprovals, packScopeKey) as Promise<BrowserOriginApprovalRequest[]>,
    resolveOriginApproval: (requestId: string, resolution: BrowserOriginApprovalResolution) =>
      ipcRenderer.invoke(browserAgentChannels.resolveOriginApproval, requestId, resolution) as Promise<void>,
    allowPackSite: (origin: string, packScopeKey: string) =>
      ipcRenderer.invoke(browserAgentChannels.allowPackSite, origin, packScopeKey) as Promise<void>
  });
}
