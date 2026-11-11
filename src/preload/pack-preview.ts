import { contextBridge, ipcRenderer } from "electron";
import {
  createPackPreviewBridge,
  installPackPreviewDomFence,
  type PackPreviewDomPort,
  type PackPreviewIpcPort,
} from "./pack-preview-api.js";

contextBridge.exposeInMainWorld(
  "packPreviewBridge",
  createPackPreviewBridge(ipcRenderer as unknown as PackPreviewIpcPort),
);
installPackPreviewDomFence(window as unknown as PackPreviewDomPort);
