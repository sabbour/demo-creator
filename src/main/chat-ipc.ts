import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { chatBatchIpcChannels } from "../shared/ipc.js";
import type { ChatService } from "./chat-service.js";
import type { ChatApplyResult, ChatBatchSendResult, ChatExecutionMode } from "../shared/chat.js";
import type { ChatMetadataStore } from "./chat-metadata-store.js";
import type { OpenProjectContext } from "./project-store.js";
import { CopilotService, ProjectSessionResumeError } from "./copilot.js";
import type { ChatMetadataLoad } from "./chat-metadata-store.js";
import type { AgentTasksAdapter } from "./agent-tasks.js";

export async function loadProjectChatState(
  metadata: ChatMetadataStore,
  copilot: Pick<CopilotService, "resumeProjectSession">,
  tasks: Pick<AgentTasksAdapter, "refresh">,
  context: OpenProjectContext,
  isCurrent: () => boolean,
): Promise<ChatMetadataLoad & { resumeError?: string }> {
  const loaded = await metadata.load(context);
  if (loaded.status === "failed" || loaded.needsRetry || !loaded.state.copilotSession?.created) {
    return loaded;
  }
  try {
    await copilot.resumeProjectSession(context, isCurrent);
    await tasks.refresh(context);
  } catch (error) {
    if (!(error instanceof ProjectSessionResumeError)) throw error;
    return { ...loaded, resumeError: error.message };
  }
  return metadata.load(context);
}

export async function sendAndRecordChatTurn<T extends {
  candidate: { message: string; requestId: string };
  mode?: ChatExecutionMode;
  applied?: ChatApplyResult;
}>(
  send: () => Promise<T>,
  metadata: ChatMetadataStore,
  context: OpenProjectContext,
  binding: { sessionId: string; userMessageId: string; message: string; editionIds: string[] }
): Promise<T & { sessionId: string; assistantMessageId: string; metadataError?: string }> {
  let result: T;
  try {
    result = await send();
  } catch (error) {
    try {
      await metadata.markFailedTurn(
        context, binding.userMessageId, binding.sessionId, binding.message, binding.editionIds
      );
    } catch (metadataError) {
      throw new Error(`${error instanceof Error ? error.message : String(error)} Chat failure metadata was not saved: ${metadataError instanceof Error ? metadataError.message : String(metadataError)}`);
    }
    throw error;
  }
  const recordContext = result.applied
    ? { ...context, project: result.applied.snapshot.project, version: result.applied.snapshot.version }
    : context;
  const recordOptions = result.applied
    ? { outcome: "applied" as const }
    : result.mode === "plan"
      ? { outcome: "sent" as const, omitCardKind: true }
      : undefined;
  const recorded = recordOptions
    ? await metadata.recordCompletedTurn(
        recordContext, binding.sessionId, binding.editionIds, binding.userMessageId,
        binding.message, result.candidate.message, result.candidate.requestId, recordOptions
      )
    : await metadata.recordCompletedTurn(
        recordContext, binding.sessionId, binding.editionIds, binding.userMessageId,
        binding.message, result.candidate.message, result.candidate.requestId
      );
  return {
    ...result,
    sessionId: binding.sessionId,
    assistantMessageId: recorded.assistantMessageId,
    ...(recorded.metadataError ? { metadataError: recorded.metadataError } : {})
  };
}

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
  beforeUndo: () => Promise<void> = beforeApply,
  sendWithSession?: (
    message: unknown,
    editionIds: unknown,
    modelId: unknown,
    expectedProjectVersion: unknown,
    reasoningEffort: unknown,
    references: unknown,
    sessionId: unknown,
    userMessageId: unknown,
    mode?: unknown,
    packReferences?: unknown,
  ) => Promise<ChatBatchSendResult & { sessionId: string; assistantMessageId: string }>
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
      references: unknown,
      sessionId: unknown,
      userMessageId: unknown,
      mode: unknown,
      packReferences: unknown
    ) => {
      requireTrustedAppWindow(event);
      if (sendWithSession) {
        return mode === undefined
          ? sendWithSession(
              message,
              editionIds,
              modelId,
              expectedProjectVersion,
              reasoningEffort,
              references,
              sessionId,
              userMessageId,
              undefined,
              packReferences,
            )
          : sendWithSession(
              message,
              editionIds,
              modelId,
              expectedProjectVersion,
              reasoningEffort,
              references,
              sessionId,
              userMessageId,
              mode,
              packReferences,
            );
      }
      const baseArgs = [
        message,
        editionIds,
        modelId,
        expectedProjectVersion,
        reasoningEffort,
        references,
      ] as const;
      if (mode !== undefined) {
        return packReferences === undefined
          ? chat.sendBatchMessage(...baseArgs, undefined, mode)
          : chat.sendBatchMessage(...baseArgs, undefined, mode, packReferences);
      }
      if (packReferences !== undefined) {
        return chat.sendBatchMessage(...baseArgs, undefined, undefined, packReferences);
      }
      return chat.sendBatchMessage(...baseArgs);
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
