import type { IpcMain, IpcMainInvokeEvent } from "electron";
import {
  directorBoardIpcChannels,
  type DirectorBoardMoveNextRequest,
  type DirectorBoardSnapshot,
  type DirectorBoardTicketKind,
  type DirectorBoardTicketMutation,
} from "../shared/director-board.js";
import type { DirectorProjection } from "../shared/director.js";
import { DirectorBoardQueue } from "./director-board.js";

export interface DirectorBoardIpcOptions {
  ipcMain: Pick<IpcMain, "handle">;
  requireTrustedWindow(event: IpcMainInvokeEvent): unknown;
  board: DirectorBoardQueue;
  loadProjection(): Promise<DirectorProjection>;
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
      return options.board.list(await options.loadProjection(), Boolean(retryValue));
    },
  );
  options.ipcMain.handle(
    directorBoardIpcChannels.updateTicketKind,
    async (event, value: unknown): Promise<DirectorBoardSnapshot> => {
      options.requireTrustedWindow(event);
      const request = mutation(value, "kind");
      const result = await options.board.updateTicketKind(
        await options.loadProjection(),
        { ...request, kind: valueFrom(value, "kind") as DirectorBoardTicketKind },
      );
      options.onChanged();
      return result;
    },
  );
  options.ipcMain.handle(
    directorBoardIpcChannels.moveNext,
    async (event, value: unknown): Promise<DirectorBoardSnapshot> => {
      options.requireTrustedWindow(event);
      const request = mutation(value, "queueRevision") as unknown as DirectorBoardMoveNextRequest;
      const result = await options.board.moveNext(await options.loadProjection(), request);
      options.onChanged();
      return result;
    },
  );
}

function mutation(value: unknown, extra: "kind" | "queueRevision"):
  DirectorBoardTicketMutation & Record<string, unknown> {
  const result = {
    ownerId: text(value, "ownerId"),
    ticketId: text(value, "ticketId"),
    expectedRevision: integer(value, "expectedRevision"),
  } as DirectorBoardTicketMutation & Record<string, unknown>;
  if (extra === "kind") {
    const kind = valueFrom(value, extra);
    if (kind !== "Bug" && kind !== "Request") throw new Error("Choose Bug or Request.");
    result.kind = kind;
  } else {
    result.queueRevision = integer(value, extra);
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

function integer(value: unknown, key: string): number {
  const result = valueFrom(value, key);
  if (!Number.isInteger(result) || Number(result) < 0) {
    throw new Error(`The Task board ${key} is invalid.`);
  }
  return Number(result);
}
