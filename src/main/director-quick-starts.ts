import type { IpcMain, IpcMainInvokeEvent } from "electron";
import {
  directorIpcChannels,
  directorQuickStartCancelRequestSchema,
  directorQuickStartGenerateRequestSchema,
  type DirectorQuickStartCancelRequest,
  type DirectorQuickStartExample,
  type DirectorQuickStartGenerateRequest,
  type DirectorQuickStartGenerateResponse,
} from "../shared/director.js";

export const directorQuickStartInstructions = [
  "Generate quick-start setup prompts for Demo Creator's Chief Director overview.",
  "Return exactly one plain-text prompt for each category: icons, website, and project.",
  "Keep every prompt short, varied, concrete, and ready to send as a setup request.",
  "Give each prompt a specific goal and realistic details. Project prompts must describe believable demo data and a polished, consistent visual style.",
  "Use these concepts as guidance: Fluent UI System Icons with Regular and Filled styles; website Packs made from Azure portal navigation, tables, status cards, and dialogs; and a developer deployment, health check, and alert response with realistic metrics and consistent typography, spacing, and status colors.",
  "Use only these generic category instructions. Do not request or infer author drafts, files, projects, Packs, conversations, or history.",
  "Do not use tools. Return only the strict response required by the schema.",
].join("\n");

interface QuickStartCopilot {
  generateDirectorQuickStarts(
    modelId: string,
    signal: AbortSignal,
    instructions: string,
  ): Promise<DirectorQuickStartExample[]>;
}

interface ActiveQuickStartRequest {
  requestId: string;
  senderId: number | null;
  controller: AbortController;
  done: Promise<void>;
  finish: () => void;
}

const maxSeenQuickStartIds = 200;

export class DirectorQuickStartService {
  private active: ActiveQuickStartRequest | undefined;
  private readonly seenRequestIds = new Set<string>();

  constructor(private readonly copilot: QuickStartCopilot) {}

  private rememberRequestId(requestId: string): void {
    this.seenRequestIds.add(requestId);
    if (this.seenRequestIds.size > maxSeenQuickStartIds) {
      const oldest = this.seenRequestIds.values().next().value;
      if (oldest) this.seenRequestIds.delete(oldest);
    }
  }

  async generate(
    request: DirectorQuickStartGenerateRequest,
    senderId: number | null = null,
  ): Promise<DirectorQuickStartGenerateResponse> {
    const parsed = directorQuickStartGenerateRequestSchema.parse(request);
    if (this.seenRequestIds.has(parsed.requestId)) {
      throw new Error("The quick-start request ID is stale or already in use.");
    }
    this.rememberRequestId(parsed.requestId);
    const previous = this.active;
    if (previous?.requestId === parsed.requestId) {
      throw new Error("A quick-start request with this ID is already active.");
    }
    let finish!: () => void;
    const active: ActiveQuickStartRequest = {
      requestId: parsed.requestId,
      senderId,
      controller: new AbortController(),
      done: new Promise<void>((resolve) => { finish = resolve; }),
      finish,
    };
    this.active = active;
    if (previous) {
      previous.controller.abort();
      await previous.done.catch(() => {});
    }
    try {
      if (this.active !== active || active.controller.signal.aborted) {
        throw new Error("The quick-start request was stopped.");
      }
      const examples = await this.copilot.generateDirectorQuickStarts(
        parsed.modelId,
        active.controller.signal,
        directorQuickStartInstructions,
      );
      if (this.active !== active || active.controller.signal.aborted) {
        throw new Error("The quick-start request was stopped.");
      }
      return { requestId: parsed.requestId, examples };
    } finally {
      if (this.active === active) this.active = undefined;
      active.finish();
    }
  }

  async cancel(
    request: DirectorQuickStartCancelRequest,
    senderId: number | null = null,
  ): Promise<void> {
    const parsed = directorQuickStartCancelRequestSchema.parse(request);
    const active = this.active;
    if (!active || active.requestId !== parsed.requestId) return;
    if (active.senderId !== senderId) {
      throw new Error("Only the requesting window can cancel this quick-start request.");
    }
    active.controller.abort();
    await active.done.catch(() => {});
  }
}

function eventSenderId(event: IpcMainInvokeEvent): number | null {
  return typeof event.sender?.id === "number" ? event.sender.id : null;
}

export function registerDirectorQuickStartIpc(options: {
  ipcMain: Pick<IpcMain, "handle">;
  requireTrustedWindow(event: IpcMainInvokeEvent): unknown;
  copilot: QuickStartCopilot;
}): DirectorQuickStartService {
  const service = new DirectorQuickStartService(options.copilot);
  options.ipcMain.handle(directorIpcChannels.generateQuickStarts, async (event, request: unknown) => {
    options.requireTrustedWindow(event);
    return service.generate(request as DirectorQuickStartGenerateRequest, eventSenderId(event));
  });
  options.ipcMain.handle(directorIpcChannels.cancelQuickStarts, async (event, request: unknown) => {
    options.requireTrustedWindow(event);
    return service.cancel(request as DirectorQuickStartCancelRequest, eventSenderId(event));
  });
  return service;
}
