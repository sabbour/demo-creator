import { contextBridge, ipcRenderer } from "electron";
import {
  createPackPreviewBridge,
  installPackPreviewDomFence,
  type PackPreviewDomPort,
  type PackPreviewIpcPort,
} from "./pack-preview-api.js";

if (process.env.MXC_PACKAGED_RENDERER_SANDBOX_PROBE === "1") {
  ipcRenderer.send("pack-preview:native-sandbox-probe", process.sandboxed);
}

contextBridge.exposeInMainWorld(
  "packPreviewBridge",
  createPackPreviewBridge(ipcRenderer as unknown as PackPreviewIpcPort),
);
installPackPreviewDomFence(window as unknown as PackPreviewDomPort);
