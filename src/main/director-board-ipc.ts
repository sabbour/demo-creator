import type { IpcMain, IpcMainInvokeEvent } from "electron";
import {
  directorBoardIpcChannels,
  type DirectorBoardApplyRunRequest,
  type DirectorBoardActionResult,
  type DirectorBoardCancelWaitRequest,
  type DirectorBoardEnqueueRequest,
  type DirectorBoardGetRunRequest,
  type DirectorBoardMoveNextRequest,
  type DirectorBoardOperation,
  type DirectorBoardReviewRequest,
  type DirectorBoardSnapshot,
  type DirectorBoardStartRequest,
  type DirectorBoardStopRunRequest,
  type DirectorBoardTicketKind,
  type DirectorBoardTicketMutation,
} from "../shared/director-board.js";
import { DirectorBoardQueue } from "./director-board.js";

export interface DirectorBoardIpcOptions {
  ipcMain: Pick<IpcMain, "handle">;
  requireTrustedWindow(event: IpcMainInvokeEvent): unknown;
  board: DirectorBoardQueue;
  onChanged(): void;
}

export function registerDirectorBoardIpc(options: DirectorBoardIpcOptions): void {
  options.ipcMain.handle(
    directorBoardIpcChannels.list,
    async (event, retryValue?: unknown): Promise<DirectorBoardSnapshot> => {
      options.requireTrustedWindow(event);
      if (retryValue !== undefined && typeof retryValue !== "boolean") {
        throw new Error("The Task board retry request is invalid.");
      }
      return options.board.list(Boolean(retryValue));
    },
  );
  mutate(options, directorBoardIpcChannels.enqueue, (value) => enqueue(value), true);
  mutate(options, directorBoardIpcChannels.start, (value) => start(value, false));
  mutate(options, directorBoardIpcChannels.restart, (value) => start(value, true));
  mutate(options, directorBoardIpcChannels.wait, (value) => start(value, false));
  options.ipcMain.handle(
    directorBoardIpcChannels.cancelWait,
    async (event, value: unknown): Promise<DirectorBoardActionResult> => {
      options.requireTrustedWindow(event);
      const result = await options.board.cancelWait(cancelWait(value));
      options.onChanged();
      return result;
    },
  );
  options.ipcMain.handle(
    directorBoardIpcChannels.stopRun,
    async (event, value: unknown): Promise<DirectorBoardActionResult> => {
      options.requireTrustedWindow(event);
      const result = await options.board.stop(stopRun(value));
      options.onChanged();
      return result;
    },
  );
  options.ipcMain.handle(
    directorBoardIpcChannels.getRun,
    async (event, value: unknown): Promise<DirectorBoardActionResult> => {
      options.requireTrustedWindow(event);
      return options.board.getRun(getRun(value));
    },
  );
  options.ipcMain.handle(
    directorBoardIpcChannels.applyRun,
    async (event, value: unknown): Promise<DirectorBoardActionResult> => {
      options.requireTrustedWindow(event);
      const result = await options.board.apply(applyRun(value));
      options.onChanged();
      return result;
    },
  );
  options.ipcMain.handle(
    directorBoardIpcChannels.reviewTicket,
    async (event, value: unknown): Promise<DirectorBoardActionResult> => {
      options.requireTrustedWindow(event);
      const result = await options.board.review(review(value));
      options.onChanged();
      return result;
    },
  );
  options.ipcMain.handle(
    directorBoardIpcChannels.updateTicketKind,
    async (event, value: unknown): Promise<DirectorBoardSnapshot> => {
      options.requireTrustedWindow(event);
      const result = await options.board.updateTicketKind({
        ...mutation(value),
        kind: kind(value),
      });
      options.onChanged();
      return result;
    },
  );
  options.ipcMain.handle(
    directorBoardIpcChannels.moveNext,
    async (event, value: unknown): Promise<DirectorBoardSnapshot> => {
      options.requireTrustedWindow(event);
      const result = await options.board.moveNext({
        ...mutation(value),
        queueRevision: integer(value, "queueRevision"),
      } as DirectorBoardMoveNextRequest);
      options.onChanged();
      return result;
    },
  );
}

function mutate(
  options: DirectorBoardIpcOptions,
  channel: string,
  parse: (value: unknown) => DirectorBoardEnqueueRequest | DirectorBoardStartRequest,
  isEnqueue = false,
): void {
  options.ipcMain.handle(channel, async (event, value: unknown): Promise<DirectorBoardActionResult> => {
    options.requireTrustedWindow(event);
    const request = parse(value);
    const result = isEnqueue
      ? await options.board.enqueue(request as DirectorBoardEnqueueRequest)
      : channel === directorBoardIpcChannels.wait
        ? await options.board.wait(request as DirectorBoardStartRequest)
        : channel === directorBoardIpcChannels.restart
          ? await options.board.restart(request as DirectorBoardStartRequest)
          : await options.board.start(request as DirectorBoardStartRequest);
    options.onChanged();
    return result;
  });
}

function enqueue(value: unknown): DirectorBoardEnqueueRequest {
  return {
    actionId: text(value, "actionId"),
    ownerId: text(value, "ownerId"),
    editionId: text(value, "editionId"),
    operation: operation(value),
    title: text(value, "title"),
    ...(optionalText(value, "detail") !== undefined
      ? { detail: optionalText(value, "detail") }
      : {}),
    ...(dependency(value) ? { dependency: dependency(value)! } : {}),
  };
}

function dependency(value: unknown):
  DirectorBoardEnqueueRequest["dependency"] | undefined {
  if (!value || typeof value !== "object" || !("dependency" in value)) return undefined;
  const request = (value as Record<string, unknown>).dependency;
  return {
    producerRunId: text(request, "producerRunId"),
    outputRef: text(request, "outputRef"),
  };
}

function start(value: unknown, _restart: boolean): DirectorBoardStartRequest {
  return {
    ...mutation(value),
    actionId: text(value, "actionId"),
    frozenInputId: text(value, "frozenInputId"),
  };
}

function cancelWait(value: unknown): DirectorBoardCancelWaitRequest {
  return {
    ownerId: text(value, "ownerId"),
    ticketId: text(value, "ticketId"),
    actionId: text(value, "actionId"),
  };
}

function stopRun(value: unknown): DirectorBoardStopRunRequest {
  const state = text(value, "expectedRunState");
  if (state !== "starting" && state !== "running") throw new Error("The run state is invalid.");
  return {
    ownerId: text(value, "ownerId"),
    runId: text(value, "runId"),
    actionId: text(value, "actionId"),
    expectedRunState: state,
  };
}

function getRun(value: unknown): DirectorBoardGetRunRequest {
  return { ownerId: text(value, "ownerId"), runId: text(value, "runId") };
}

function applyRun(value: unknown): DirectorBoardApplyRunRequest {
  return {
    ownerId: text(value, "ownerId"),
    runId: text(value, "runId"),
    actionId: text(value, "actionId"),
    expectedResultHash: text(value, "expectedResultHash"),
    expectedProjectVersion: text(value, "expectedProjectVersion"),
  };
}

function review(value: unknown): DirectorBoardReviewRequest {
  return {
    actionId: text(value, "actionId"),
    ownerId: text(value, "ownerId"),
    ticketId: text(value, "ticketId"),
    editionId: text(value, "editionId"),
    expectedRevision: integer(value, "expectedRevision"),
  };
}

function mutation(value: unknown): DirectorBoardTicketMutation {
  return {
    ownerId: text(value, "ownerId"),
    ticketId: text(value, "ticketId"),
    expectedRevision: integer(value, "expectedRevision"),
  };
}

function kind(value: unknown): DirectorBoardTicketKind {
  const result = valueFrom(value, "kind");
  if (result !== "Bug" && result !== "Request") throw new Error("Choose Bug or Request.");
  return result;
}

function operation(value: unknown): DirectorBoardOperation {
  const result = valueFrom(value, "operation");
  if (result !== "draft-narration" && result !== "draft-captions") {
    throw new Error("The Project operation is not supported.");
  }
  return result;
}

function valueFrom(value: unknown, key: string): unknown {
  if (!value || typeof value !== "object" || !(key in value)) {
    throw new Error(`The Task board ${key} is missing.`);
  }
  return (value as Record<string, unknown>)[key];
}

function text(value: unknown, key: string): string {
  const result = valueFrom(value, key);
  if (typeof result !== "string" || !result.trim()) {
    throw new Error(`The Task board ${key} is invalid.`);
  }
  return result;
}

function optionalText(value: unknown, key: string): string | undefined {
  if (!value || typeof value !== "object" || !(key in value)) return undefined;
  const result = (value as Record<string, unknown>)[key];
  if (typeof result !== "string") throw new Error(`The Task board ${key} is invalid.`);
  return result;
}

function integer(value: unknown, key: string): number {
  const result = valueFrom(value, key);
  if (!Number.isInteger(result) || Number(result) < 0) {
    throw new Error(`The Task board ${key} is invalid.`);
  }
  return Number(result);
}
