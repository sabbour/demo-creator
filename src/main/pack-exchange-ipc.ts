import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from "electron";
import { packExchangeIpcChannels } from "../shared/pack-exchange.js";
import { plainPackFieldError } from "./pack-creator-ipc.js";
import type { PackExchangeService } from "./pack-exchange-service.js";

export interface PackExchangeIpcOptions {
  ipcMain: Pick<IpcMain, "handle" | "removeHandler">;
  requireTrustedWindow(event: IpcMainInvokeEvent): BrowserWindow;
  exchange: PackExchangeService;
}

export function registerPackExchangeIpc(options: PackExchangeIpcOptions): () => void {
  const handle = (
    channel: string,
    minArgs: number,
    maxArgs: number,
    operation: (window: BrowserWindow, args: unknown[]) => unknown,
  ) => {
    options.ipcMain.handle(channel, async (event, ...args) => {
      const window = options.requireTrustedWindow(event);
      if (args.length < minArgs || args.length > maxArgs) {
        throw new Error("The Pack exchange operation has invalid arguments.");
      }
      try {
        return await operation(window, args);
      } catch (error) {
        throw plainPackFieldError(error);
      }
    });
  };

  handle(packExchangeIpcChannels.exportZip, 1, 1, (window, args) =>
    options.exchange.exportZip(window, args[0]));
  handle(packExchangeIpcChannels.importZip, 0, 1, (window, args) =>
    options.exchange.importZip(window, args[0]));
  handle(packExchangeIpcChannels.listGitHubAccounts, 0, 0, () =>
    options.exchange.listGitHubAccounts());
  handle(packExchangeIpcChannels.prepareGitHubPublish, 1, 1, (_window, args) =>
    options.exchange.prepareGitHubPublish(args[0]));
  handle(packExchangeIpcChannels.executeGitHubPublish, 1, 1, (_window, args) =>
    options.exchange.executeGitHubPublish(args[0]));
  handle(packExchangeIpcChannels.prepareGitHubImport, 1, 1, (_window, args) =>
    options.exchange.prepareGitHubImport(args[0]));
  handle(packExchangeIpcChannels.executeGitHubImport, 1, 1, (_window, args) =>
    options.exchange.executeGitHubImport(args[0]));
  handle(packExchangeIpcChannels.cancel, 1, 1, (_window, args) =>
    options.exchange.cancel(args[0]));

  return () => {
    for (const channel of Object.values(packExchangeIpcChannels)) {
      if (channel !== packExchangeIpcChannels.progress) {
        options.ipcMain.removeHandler(channel);
      }
    }
  };
}
