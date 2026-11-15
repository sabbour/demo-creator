import type { BrowserWindow, IpcMain } from "electron";
import { voiceIpcChannels, type LocalVoiceStatus, type VoiceModelInstallResult } from "../shared/voice.js";
import type { LocalVoiceService } from "./voice-service.js";

export interface VoiceIpcDependencies {
  ipcMain: Pick<IpcMain, "handle">;
  requireTrustedWindow(event: Electron.IpcMainInvokeEvent): BrowserWindow;
  ownerForWindow(window: BrowserWindow): string;
  service: LocalVoiceService;
  getSetupStatus(owner: string): Promise<LocalVoiceStatus>;
  installModel?(window: BrowserWindow, owner: string, source: unknown): Promise<VoiceModelInstallResult>;
  cancelModelInstall?(owner: string): Promise<void>;
  openMicrophonePreferences(): Promise<void>;
}

export function registerLocalVoiceIpc(dependencies: VoiceIpcDependencies): void {
  const { ipcMain, requireTrustedWindow, ownerForWindow, service } = dependencies;

  ipcMain.handle(voiceIpcChannels.setupStatus, (event) => {
    const owner = ownerForWindow(requireTrustedWindow(event));
    return dependencies.getSetupStatus(owner);
  });
  ipcMain.handle(voiceIpcChannels.start, (event, request: unknown) =>
    service.start(ownerForWindow(requireTrustedWindow(event)), request));
  ipcMain.handle(voiceIpcChannels.appendAudio, (event, request: unknown) =>
    service.append(ownerForWindow(requireTrustedWindow(event)), request));
  ipcMain.handle(voiceIpcChannels.finishInput, (event, request: unknown) =>
    service.finish(ownerForWindow(requireTrustedWindow(event)), request));
  ipcMain.handle(voiceIpcChannels.cancel, (event, request: unknown) =>
    service.cancel(ownerForWindow(requireTrustedWindow(event)), request));
  ipcMain.handle(voiceIpcChannels.installModel, (event, source: unknown) => {
    const window = requireTrustedWindow(event);
    return dependencies.installModel?.(window, ownerForWindow(window), source) ??
      { kind: "error", message: "Model installation is not available." };
  });
  ipcMain.handle(voiceIpcChannels.cancelModelInstall, (event) =>
    dependencies.cancelModelInstall?.(ownerForWindow(requireTrustedWindow(event))));
  ipcMain.handle(voiceIpcChannels.openMicrophonePreferences, (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Microphone preferences do not accept a payload.");
    return dependencies.openMicrophonePreferences();
  });
}
