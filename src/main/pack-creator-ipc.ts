import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from "electron";
import { packHashSchema, packIdSchema, packVersionSchema } from "../shared/packs.js";
import { packCreatorIpcChannels } from "../shared/pack-creator-ipc.js";
import { PackCreatorWorkspaceService } from "./pack-creator-workspace.js";
import type { ReferenceBrowserWindow } from "./reference-browser.js";
import { parsePackWorkspaceOwner } from "./pack-workspace-ipc.js";

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

export interface PackCreatorIpcOptions {
  ipcMain: Pick<IpcMain, "handle" | "removeHandler">;
  workspaces: PackCreatorWorkspaceService;
  requireTrustedWindow(event: IpcMainInvokeEvent): BrowserWindow;
}

export function registerPackCreatorIpc(options: PackCreatorIpcOptions): () => void {
  const handle = (
    channel: string,
    count: number,
    operation: (window: ReferenceBrowserWindow, args: unknown[]) => unknown,
  ) => {
    const handler: Handler = async (event, ...args) => {
      const window = options.requireTrustedWindow(event);
      if (args.length !== count) throw new Error("The Pack workspace operation has invalid arguments.");
      return operation(window as ReferenceBrowserWindow, args);
    };
    options.ipcMain.handle(channel, handler);
  };

  handle(packCreatorIpcChannels.create, 1, (window, args) =>
    options.workspaces.createSaved(window, args[0]));
  handle(packCreatorIpcChannels.load, 1, (window, args) =>
    options.workspaces.load(window, packIdSchema.parse(args[0])));
  handle(packCreatorIpcChannels.current, 0, (window) =>
    options.workspaces.currentSnapshot(window));
  handle(packCreatorIpcChannels.command, 1, (window, args) =>
    options.workspaces.command(window, args[0]));
  handle(packCreatorIpcChannels.close, 1, (window, args) =>
    options.workspaces.close(window, parsePackWorkspaceOwner(args[0])));
  handle(packCreatorIpcChannels.listWorkspaces, 0, () => options.workspaces.listWorkspaces());
  handle(packCreatorIpcChannels.listAcceptedPacks, 0, () => options.workspaces.listAcceptedPacks());
  handle(packCreatorIpcChannels.loadAcceptedPack, 2, (_window, args) =>
    options.workspaces.loadAcceptedPack(
      packIdSchema.parse(args[0]),
      packVersionSchema.parse(args[1]),
    ));
  handle(packCreatorIpcChannels.saveBrief, 1, (window, args) =>
    options.workspaces.saveBrief(window, args[0]));
  handle(packCreatorIpcChannels.listEvidence, 0, (window) =>
    options.workspaces.listEvidence(window));
  handle(packCreatorIpcChannels.selectEvidence, 2, (window, args) =>
    options.workspaces.selectEvidence(window, args[0], args[1]));
  handle(packCreatorIpcChannels.captureBrowserEvidence, 1, (window, args) =>
    options.workspaces.captureBrowserEvidence(window, args[0]));
  handle(packCreatorIpcChannels.reviewBrowserEvidenceRights, 1, (window, args) =>
    options.workspaces.reviewBrowserEvidenceRights(window, args[0]));
  handle(packCreatorIpcChannels.sendDisclosure, 1, (window, args) =>
    options.workspaces.getSendDisclosure(window, packIdSchema.parse(args[0])));
  handle(packCreatorIpcChannels.acceptanceData, 1, (window, args) =>
    options.workspaces.getLibraryAcceptanceData(window, args[0]));
  handle(packCreatorIpcChannels.acceptLibrary, 2, (window, args) =>
    options.workspaces.acceptLibrary(window, args[0], packHashSchema.parse(args[1])));
  handle(packCreatorIpcChannels.cancelBuild, 1, (window, args) =>
    options.workspaces.cancelBuild(window, args[0]));

  return () => {
    for (const channel of Object.values(packCreatorIpcChannels)) {
      if (channel !== packCreatorIpcChannels.changed) options.ipcMain.removeHandler(channel);
    }
  };
}
