import type { IpcMain, IpcMainInvokeEvent } from "electron";
import {
  packPreviewSettingsChangeSchemaV1,
  packPreviewSettingsChannels,
} from "../shared/pack-preview-settings.js";
import { PackPreviewSettingsStore } from "./pack-preview-settings-store.js";

export function registerPackPreviewSettingsIpc(
  ipcMain: Pick<IpcMain, "handle" | "removeHandler">,
  requireTrustedWindow: (event: IpcMainInvokeEvent) => unknown,
  store: PackPreviewSettingsStore,
): () => void {
  ipcMain.handle(packPreviewSettingsChannels.status, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 0) throw new Error("Pack preview settings status takes no arguments.");
    return store.getStatus();
  });
  ipcMain.handle(packPreviewSettingsChannels.change, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Pack preview settings change has invalid arguments.");
    const request = packPreviewSettingsChangeSchemaV1.parse(args[0]);
    const status = await store.setEnabled(request.expectedRevision, request.enabled);
    event.sender.send(packPreviewSettingsChannels.changed, status);
    return status;
  });
  return () => {
    ipcMain.removeHandler(packPreviewSettingsChannels.status);
    ipcMain.removeHandler(packPreviewSettingsChannels.change);
  };
}
