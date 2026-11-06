import { contextBridge, ipcRenderer } from "electron";
import { createReferenceBrowserApi } from "../../../src/preload/reference-browser.js";

contextBridge.exposeInMainWorld(
  "referenceBrowser",
  createReferenceBrowserApi(ipcRenderer)
);
