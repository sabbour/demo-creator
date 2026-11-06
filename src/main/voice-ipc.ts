import type { BrowserWindow, IpcMain } from "electron";
import { voiceIpcChannels, type VoiceSetupStatus } from "../shared/voice.js";
import type { LocalVoiceService } from "./voice-service.js";

export interface VoiceIpcDependencies {
  ipcMain: Pick<IpcMain, "handle">;
  requireTrustedWindow(event: Electron.IpcMainInvokeEvent): BrowserWindow;
  ownerForWindow(window: BrowserWindow): string;
  service: LocalVoiceService;
  getSetupStatus(): VoiceSetupStatus;
}

export function registerLocalVoiceIpc(dependencies: VoiceIpcDependencies): void {
  const { ipcMain, requireTrustedWindow, ownerForWindow, service } = dependencies;

  ipcMain.handle(voiceIpcChannels.setupStatus, (event) => {
    requireTrustedWindow(event);
    return dependencies.getSetupStatus();
  });
  ipcMain.handle(voiceIpcChannels.start, (event, request: unknown) =>
    service.start(ownerForWindow(requireTrustedWindow(event)), request));
  ipcMain.handle(voiceIpcChannels.appendAudio, (event, request: unknown) =>
    service.append(ownerForWindow(requireTrustedWindow(event)), request));
  ipcMain.handle(voiceIpcChannels.finishInput, (event, request: unknown) =>
    service.finish(ownerForWindow(requireTrustedWindow(event)), request));
  ipcMain.handle(voiceIpcChannels.cancel, (event, request: unknown) =>
    service.cancel(ownerForWindow(requireTrustedWindow(event)), request));
}
