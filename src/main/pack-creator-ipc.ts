import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from "electron";
import { ZodError } from "zod";
import { packHashSchema, packIdSchema, packPathSchema, packVersionSchema } from "../shared/packs.js";
import { packIconCollectionIpcChannels as iconChannels } from "../shared/pack-icon-collection-ipc.js";
import { packCreatorIpcChannels } from "../shared/pack-creator-ipc.js";
import { PackIconCollectionWorkspaceService } from "./pack-icon-collection-workspace.js";
import { PackCreatorWorkspaceService } from "./pack-creator-workspace.js";
import type { ReferenceBrowserWindow } from "./reference-browser.js";
import { parsePackWorkspaceOwner } from "./pack-workspace-ipc.js";

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

const generatedZodMessage = /^(Invalid|Too (small|big)|Expected|Unrecognized|Required)\b/u;

const readOnlyPackIpcChannels = new Set<string>([
  packCreatorIpcChannels.current,
  packCreatorIpcChannels.listWorkspaces,
  packCreatorIpcChannels.listAcceptedPacks,
  packCreatorIpcChannels.listAcceptedPackReferences,
  packCreatorIpcChannels.loadAcceptedPack,
  packCreatorIpcChannels.listPackDependencies,
  packCreatorIpcChannels.listPackDependents,
  packCreatorIpcChannels.listEvidence,
  packCreatorIpcChannels.readEvidence,
  packCreatorIpcChannels.readArtifact,
  packCreatorIpcChannels.sendDisclosure,
  packCreatorIpcChannels.acceptanceData,
  packCreatorIpcChannels.chatToolStatus,
  packCreatorIpcChannels.chatActiveRequest,
  packCreatorIpcChannels.intakeCurrent,
  iconChannels.current,
  iconChannels.page,
  iconChannels.safetyPage,
  iconChannels.listDrafts,
  iconChannels.loadAccepted,
]);

/** Turns a schema error into one plain field message, so raw patterns never reach the UI. */
export function plainPackFieldError(error: unknown): unknown {
  if (!(error instanceof ZodError)) return error;
  const issue = error.issues[0];
  if (issue?.message && !generatedZodMessage.test(issue.message)) return new Error(issue.message);
  const field = [...(issue?.path ?? [])].reverse().find((part): part is string => typeof part === "string");
  const label = field ? field.replace(/([a-z])([A-Z])/gu, "$1 $2").toLowerCase() : "request";
  return new Error(`Check the ${label} value and try again.`);
}

export interface PackCreatorIpcOptions {
  ipcMain: Pick<IpcMain, "handle" | "removeHandler">;
  workspaces: PackCreatorWorkspaceService;
  iconCollections?: PackIconCollectionWorkspaceService;
  requireTrustedWindow(event: IpcMainInvokeEvent): BrowserWindow;
  onChanged?(): void;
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
      try {
        const result = await operation(window as ReferenceBrowserWindow, args);
        if (!isPackRead(channel)) options.onChanged?.();
        if (options.iconCollections && isIconCollectionSnapshot(result)) {
          return options.iconCollections.toBrowserSnapshot(result);
        }
        return result;
      } catch (error) {
        throw plainPackFieldError(error);
      }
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
  handle(packCreatorIpcChannels.deletePack, 1, (window, args) =>
    options.workspaces.deletePack(window, args[0]));
  handle(packCreatorIpcChannels.listAcceptedPacks, 0, () => options.workspaces.listAcceptedPacks());
  handle(packCreatorIpcChannels.listAcceptedPackReferences, 1, (_window, args) =>
    options.workspaces.listAcceptedPackReferences(
      typeof args[0] === "string" ? args[0] : "",
    ));
  handle(packCreatorIpcChannels.loadAcceptedPack, 2, (_window, args) =>
    options.workspaces.loadAcceptedPack(
      packIdSchema.parse(args[0]),
      packVersionSchema.parse(args[1]),
    ));
  handle(packCreatorIpcChannels.listPackDependencies, 1, (_window, args) =>
    options.workspaces.listPackDependencies(typeof args[0] === "string" ? args[0] : ""));
  handle(packCreatorIpcChannels.listPackDependents, 1, (_window, args) =>
    options.workspaces.listPackDependents(packIdSchema.parse(args[0])));
  handle(packCreatorIpcChannels.saveBrief, 1, (window, args) =>
    options.workspaces.saveBrief(window, args[0]));
  handle(packCreatorIpcChannels.saveCandidate, 1, (window, args) =>
    options.workspaces.saveCandidate(window, args[0]));
  handle(packCreatorIpcChannels.startCreationTask, 2, (window, args) =>
    options.workspaces.startCreationTask(window, args[0], args[1]));
  handle(packCreatorIpcChannels.continueCreationTask, 4, (window, args) =>
    options.workspaces.continueCreationTask(window, args[0], args[1], args[2], args[3]));
  handle(packCreatorIpcChannels.stopCreationTask, 2, (window, args) =>
    options.workspaces.stopCreationTask(window, args[0], args[1]));
  handle(packCreatorIpcChannels.listEvidence, 0, (window) =>
    options.workspaces.listEvidence(window));
  handle(packCreatorIpcChannels.readEvidence, 1, (window, args) =>
    options.workspaces.readEvidence(window, packIdSchema.parse(args[0])));
  handle(packCreatorIpcChannels.readArtifact, 1, (window, args) =>
    options.workspaces.readArtifact(window, packPathSchema.parse(args[0])));
  handle(packCreatorIpcChannels.selectEvidence, 2, (window, args) =>
    options.workspaces.selectEvidence(window, args[0], args[1]));
  handle(packCreatorIpcChannels.captureBrowserEvidence, 1, (window, args) =>
    options.workspaces.captureBrowserEvidence(window, args[0]));
  handle(packCreatorIpcChannels.discardBrowserCapture, 1, (window, args) =>
    options.workspaces.discardBrowserCapture(window, args[0]));
  handle(packCreatorIpcChannels.reviewBrowserEvidence, 1, (window, args) =>
    options.workspaces.reviewBrowserEvidence(window, args[0]));
  handle(packCreatorIpcChannels.decideAgentEvidence, 1, (window, args) =>
    options.workspaces.decideAgentEvidence(window, args[0]));
  handle(packCreatorIpcChannels.sendDisclosure, 1, (window, args) =>
    options.workspaces.getSendDisclosure(window, packIdSchema.parse(args[0])));
  handle(packCreatorIpcChannels.acceptanceData, 1, (window, args) =>
    options.workspaces.getLibraryAcceptanceData(window, args[0]));
  handle(packCreatorIpcChannels.acceptLibrary, 2, (window, args) =>
    options.workspaces.acceptLibrary(window, args[0], packHashSchema.parse(args[1])));
  handle(packCreatorIpcChannels.setStrictVisual, 2, (window, args) =>
    options.workspaces.setStrictVisual(window, args[0], args[1]));
  handle(packCreatorIpcChannels.cancelBuild, 1, (window, args) =>
    options.workspaces.cancelBuild(window, args[0]));
  handle(packCreatorIpcChannels.chatToolStatus, 0, (window) =>
    options.workspaces.currentPackChatToolStatus(window));
  handle(packCreatorIpcChannels.chatActiveRequest, 0, (window) =>
    options.workspaces.currentActivePackChatRequest(window));
  handle(packCreatorIpcChannels.chatLoad, 1, (window, args) =>
    options.workspaces.loadPackChat(window, args[0]));
  handle(packCreatorIpcChannels.chatSaveDraft, 3, (window, args) =>
    options.workspaces.savePackChatDraft(window, args[0], args[1], args[2]));
  handle(packCreatorIpcChannels.chatPrepare, 1, (window, args) =>
    options.workspaces.preparePackChat(window, args[0]));
  handle(packCreatorIpcChannels.chatSend, 1, (window, args) =>
    options.workspaces.sendPackChat(window, args[0]));
  handle(packCreatorIpcChannels.chatSteer, 1, (window, args) =>
    options.workspaces.steerPackChat(window, args[0]));
  handle(packCreatorIpcChannels.chatStop, 1, (window, args) =>
    options.workspaces.stopPackChat(window, args[0]));
  handle(packCreatorIpcChannels.chatCanvasEdit, 1, (window, args) =>
    options.workspaces.updatePackChatFromCanvas(window, args[0]));
  handle(packCreatorIpcChannels.chatAcceptChangeSet, 1, (window, args) =>
    options.workspaces.acceptPackChatChangeSet(window, args[0]));
  handle(packCreatorIpcChannels.chatRejectChangeSet, 1, (window, args) =>
    options.workspaces.rejectPackChatChangeSet(window, args[0]));
  handle(packCreatorIpcChannels.resolveChoice, 1, (window, args) =>
    options.workspaces.resolvePackChoice(window, args[0]));
  handle(packCreatorIpcChannels.intakeStart, 2, (window, args) =>
    options.workspaces.startPackIntake(window, args[0], args[1] as "components" | "icons"));
  handle(packCreatorIpcChannels.intakeOpen, 1, (window, args) =>
    options.workspaces.openPackIntake(window, args[0]));
  handle(packCreatorIpcChannels.intakeCurrent, 0, (window) =>
    options.workspaces.currentPackIntake(window));
  handle(packCreatorIpcChannels.intakeSave, 1, (window, args) =>
    options.workspaces.savePackIntake(window, args[0]));
  handle(packCreatorIpcChannels.intakeUpdateScope, 1, (window, args) =>
    options.workspaces.updatePackIntakeScope(window, args[0]));
  handle(packCreatorIpcChannels.intakeSaveDraft, 3, (window, args) =>
    options.workspaces.savePackIntakeDraft(window, args[0], args[1], args[2]));
  handle(packCreatorIpcChannels.intakePrepare, 1, (window, args) =>
    options.workspaces.preparePackIntake(window, args[0]));
  handle(packCreatorIpcChannels.intakeSend, 1, (window, args) =>
    options.workspaces.sendPackIntake(window, args[0]));
  handle(packCreatorIpcChannels.intakeStop, 1, (window, args) =>
    options.workspaces.stopPackIntake(window, args[0]));
  handle(packCreatorIpcChannels.intakeAnswer, 1, (window, args) =>
    options.workspaces.answerPackIntakeQuestion(window, args[0]));
  handle(packCreatorIpcChannels.intakeAddReference, 1, (window, args) =>
    options.workspaces.addPackIntakeReference(window, args[0]));
  handle(packCreatorIpcChannels.intakeCancel, 1, (window, args) =>
    options.workspaces.cancelPackIntake(window, args[0]));
  handle(packCreatorIpcChannels.intakeCreate, 1, (window, args) =>
    options.workspaces.createPackWorkspaceFromIntake(window, args[0]));
  handle(packCreatorIpcChannels.libraryChatCurrent, 0, (window) =>
    options.workspaces.viewPackLibraryChat(window));
  handle(packCreatorIpcChannels.libraryChatSaveDraft, 1, (window, args) =>
    options.workspaces.savePackLibraryChatDraft(window, args[0]));
  handle(packCreatorIpcChannels.libraryChatPrepare, 1, (window, args) =>
    options.workspaces.preparePackLibraryChat(window, args[0]));
  handle(packCreatorIpcChannels.libraryChatSend, 1, (window, args) =>
    options.workspaces.sendPackLibraryChat(window, args[0]));
  handle(packCreatorIpcChannels.libraryChatStop, 1, (window, args) =>
    options.workspaces.stopPackLibraryChat(window, args[0]));

  if (options.iconCollections) {
    handle(iconChannels.create, 1, (window, args) =>
      options.iconCollections!.create(window, args[0]));
    handle(iconChannels.load, 1, (window, args) =>
      options.iconCollections!.load(window, args[0]));
    handle(iconChannels.current, 0, (window) =>
      options.iconCollections!.currentSnapshot(window));
    handle(iconChannels.listDrafts, 0, () => options.iconCollections!.list());
    handle(iconChannels.close, 1, async (window, args) => {
      await options.workspaces.cancelIconPackChatForClose(window, args[0]);
      const closed = await options.iconCollections!.close(window, args[0]);
      if (closed) options.workspaces.releaseIconCollectionOwner(window, args[0]);
      return closed;
    });
    handle(iconChannels.addFiles, 1, (window, args) =>
      options.iconCollections!.addFiles(window, args[0]));
    handle(iconChannels.selectAssets, 1, (window, args) =>
      options.iconCollections!.selectAssets(window, args[0]));
    handle(iconChannels.removeAssets, 1, (window, args) =>
      options.iconCollections!.removeAssets(window, args[0]));
    handle(iconChannels.restoreAssets, 1, (window, args) =>
      options.iconCollections!.restoreAssets(window, args[0]));
    handle(iconChannels.discoverBrowserInventory, 1, (window, args) =>
      options.iconCollections!.discoverBrowserInventory(window, args[0]).then((result) => ({
        pageUrl: result.pageUrl,
        inventoryHash: result.inventoryHash,
        totalCount: result.totalCount,
        itemCount: result.items.length,
      })));
    handle(iconChannels.startTask, 1, (window, args) =>
      options.iconCollections!.startCreationTask(window, args[0]));
    handle(iconChannels.stopTask, 2, (window, args) =>
      options.iconCollections!.stopCreationTask(window, args[0], args[1]));
    handle(iconChannels.preview, 1, (window, args) =>
      options.iconCollections!.preview(window, args[0]));
    handle(iconChannels.readPreview, 1, (window, args) =>
      options.iconCollections!.readPreview(window, args[0]));
    handle(iconChannels.page, 1, (window, args) =>
      options.iconCollections!.page(window, args[0]));
    handle(iconChannels.safetyPage, 1, (_window, args) =>
      options.iconCollections!.safetyPage(args[0]));
    handle(iconChannels.acceptLibrary, 1, (window, args) =>
      options.iconCollections!.acceptLibrary(window, args[0], (progress) => {
        if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
          window.webContents.send(iconChannels.acceptProgress, progress);
        }
      }));
    handle(iconChannels.loadAccepted, 2, (_window, args) =>
      options.iconCollections!.loadAcceptedSummary(args[0], args[1]));
  }

  function isIconCollectionSnapshot(value: unknown): value is import("../shared/pack-icon-collection.js").PackIconCollectionWorkspaceSnapshotV2 {
    return typeof value === "object" && value !== null &&
      "kind" in value && value.kind === "icon-collection" &&
      "workspaceId" in value;
  }

  function isPackRead(channel: string): boolean {
    return readOnlyPackIpcChannels.has(channel);
  }

  return () => {
    for (const channel of Object.values(packCreatorIpcChannels)) {
      if (channel !== packCreatorIpcChannels.changed &&
          channel !== packCreatorIpcChannels.intakeChanged &&
          channel !== packCreatorIpcChannels.chatToolStatusChanged) {
        options.ipcMain.removeHandler(channel);
      }
    }
    for (const channel of Object.values(iconChannels)) {
      if (channel !== iconChannels.changed &&
          channel !== iconChannels.acceptProgress) options.ipcMain.removeHandler(channel);
    }
  };
}
