import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { chatBatchIpcChannels } from "../shared/ipc.js";
import type { ChatService } from "./chat-service.js";

type BatchChatService = Pick<
  ChatService,
  | "sendBatchMessage"
  | "refreshBatchCandidate"
  | "discardBatchCandidate"
  | "applyBatchCandidate"
  | "undoBatchChange"
>;

export function registerChatBatchIpcHandlers(
  ipcMain: Pick<IpcMain, "handle">,
  chat: BatchChatService,
  requireTrustedAppWindow: (event: IpcMainInvokeEvent) => unknown,
  beforeApply: () => Promise<void>,
  beforeUndo: () => Promise<void> = beforeApply
): void {
  ipcMain.handle(
    chatBatchIpcChannels.send,
    async (
      event,
      message: unknown,
      editionIds: unknown,
      modelId: unknown,
      expectedProjectVersion: unknown,
      reasoningEffort: unknown,
      references: unknown
    ) => {
      requireTrustedAppWindow(event);
      return chat.sendBatchMessage(
        message,
        editionIds,
        modelId,
        expectedProjectVersion,
        reasoningEffort,
        references
      );
    }
  );
  ipcMain.handle(chatBatchIpcChannels.refresh, (event, candidateId: unknown) => {
    requireTrustedAppWindow(event);
    return chat.refreshBatchCandidate(candidateId);
  });
  ipcMain.handle(chatBatchIpcChannels.discard, (event, candidateId: unknown) => {
    requireTrustedAppWindow(event);
    chat.discardBatchCandidate(candidateId);
  });
  ipcMain.handle(chatBatchIpcChannels.apply, async (event, candidateId: unknown) => {
    requireTrustedAppWindow(event);
    await beforeApply();
    return chat.applyBatchCandidate(candidateId);
  });
  ipcMain.handle(chatBatchIpcChannels.undo, async (event, undoId: unknown) => {
    requireTrustedAppWindow(event);
    await beforeUndo();
    return chat.undoBatchChange(undoId);
  });
}
