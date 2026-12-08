import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import {
  directorDecisionIpcChannels,
  type DirectorDecisionListResult,
  type DirectorDecisionRecord,
  type DirectorDecisionResolveRequest,
  type DirectorDecisionResolveResult,
} from "../shared/director-decisions.js";
import type { BrowserOriginApprovalManager } from "./browser-agent-ipc.js";
import type { DirectorDecisionHistoryStore } from "./director-decisions-store.js";
import type { ProjectQuestionProducer } from "./project-questions.js";

const resolveRequestSchema = z.strictObject({
  decisionId: z.string().min(1).max(256),
  sourceKind: z.enum(["pack-choice", "browser-approval", "project-question", "worker-approval"]),
  sourceId: z.string().min(1).max(256),
  ownerId: z.string().min(1).max(256),
  expectedRevision: z.number().int().nonnegative(),
  actionId: z.string().min(1).max(128),
});

export interface PackChoiceDecisionSource {
  list(window: BrowserWindow): Promise<DirectorDecisionRecord[]>;
  resolve(
    window: BrowserWindow,
    request: {
      choiceId: string;
      ownerId: string;
      expectedRevision: number;
      actionId: string;
    },
  ): Promise<DirectorDecisionRecord>;
}

export interface DirectorDecisionServiceOptions {
  packChoices: PackChoiceDecisionSource;
  browserApprovals: Pick<BrowserOriginApprovalManager, "listDecisions" | "resolveFromDecision">;
  projectQuestions: ProjectQuestionProducer;
  workerApprovals?: {
    listDecisions(): Promise<DirectorDecisionRecord[]>;
    resolveDecision(request: {
      approvalId: string;
      ownerId: string;
      expectedRevision: number;
      actionId: string;
    }): Promise<DirectorDecisionRecord>;
  };
  historyStore: DirectorDecisionHistoryStore;
  onChanged?: () => void;
}

export class DirectorDecisionService {
  private readonly inFlight = new Map<string, Promise<DirectorDecisionResolveResult>>();

  constructor(private readonly options: DirectorDecisionServiceOptions) {}

  async list(window?: BrowserWindow): Promise<DirectorDecisionListResult> {
    const loaded = await this.listUnfiltered(window);
    const cleared = new Set(loaded.history.clearedSettled.map((entry) =>
      `${entry.id}\0${entry.state}\0${entry.revision}`));
    return {
      decisions: loaded.decisions.filter((decision) =>
        !cleared.has(`${decision.id}\0${decision.state}\0${decision.revision}`)),
      ...(loaded.history.error ? { historyError: loaded.history.error } : {}),
    };
  }

  async clearSettled(window?: BrowserWindow): Promise<DirectorDecisionListResult> {
    const loaded = await this.listUnfiltered(window);
    const settled = loaded.decisions.filter(isSettledDecision).map((decision) => ({
      id: decision.id,
      state: decision.state,
      revision: decision.revision,
    }));
    const result = await this.options.historyStore.clearSettled(settled);
    if (!result.ok) throw new Error(result.error ?? "Settled decisions could not be cleared.");
    this.options.onChanged?.();
    return this.list(window);
  }

  private async listUnfiltered(window?: BrowserWindow): Promise<{
    decisions: DirectorDecisionRecord[];
    history: Awaited<ReturnType<DirectorDecisionHistoryStore["load"]>>;
  }> {
    const [packRecords, workerRecords, historyLoad] = await Promise.all([
      window ? this.options.packChoices.list(window).catch(() => [] as DirectorDecisionRecord[]) : Promise.resolve([]),
      this.options.workerApprovals?.listDecisions().catch(() => [] as DirectorDecisionRecord[]) ??
        Promise.resolve([]),
      this.options.historyStore.load(),
    ]);
    const browserRecords = this.options.browserApprovals.listDecisions(window);
    const projectRecords = this.options.projectQuestions.listDecisions();

    const byId = new Map<string, DirectorDecisionRecord>();
    for (const record of historyLoad.records) {
      byId.set(record.id, { ...record, actions: [], actionable: false });
    }
    for (const record of [...packRecords, ...browserRecords, ...projectRecords, ...workerRecords]) {
      const existing = byId.get(record.id);
      if (!existing || record.state === "pending" || record.revision >= existing.revision) {
        byId.set(record.id, record);
      }
    }

    const decisions = [...byId.values()].sort((left, right) => {
      if (left.state === "pending" && right.state !== "pending") return -1;
      if (left.state !== "pending" && right.state === "pending") return 1;
      return Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
    });

    return { decisions, history: historyLoad };
  }

  async resolve(
    window: BrowserWindow,
    rawRequest: unknown,
  ): Promise<DirectorDecisionResolveResult> {
    const request: DirectorDecisionResolveRequest = resolveRequestSchema.parse(rawRequest);
    const expectedId = `${request.sourceKind}:${request.sourceId}`;
    if (request.decisionId !== expectedId) {
      throw new Error("The decision identifier does not match the source record.");
    }

    const pendingOperation = this.inFlight.get(request.decisionId);
    if (pendingOperation) {
      const firstResult = await pendingOperation;
      return {
        decision: firstResult.decision,
        accepted: false,
        error: "This decision was already settled.",
      };
    }

    const operation = this.executeResolve(window, request);
    this.inFlight.set(request.decisionId, operation);
    try {
      return await operation;
    } finally {
      if (this.inFlight.get(request.decisionId) === operation) {
        this.inFlight.delete(request.decisionId);
      }
    }
  }

  async recordSettled(decision: DirectorDecisionRecord): Promise<void> {
    if (decision.state === "pending" || decision.state === "resolving") return;
    await this.options.historyStore.record(decision).catch(() => undefined);
    this.options.onChanged?.();
  }

  private async executeResolve(
    window: BrowserWindow,
    request: DirectorDecisionResolveRequest,
  ): Promise<DirectorDecisionResolveResult> {
    const currentList = await this.listUnfiltered(window);
    const current = currentList.decisions.find((item) => item.id === request.decisionId);
    if (!current) {
      throw new Error("The decision was not found.");
    }
    if (current.owner.id !== request.ownerId) {
      throw new Error("The decision belongs to another workspace.");
    }
    if (current.state !== "pending" || !current.actionable) {
      return {
        decision: current,
        accepted: false,
        error: `This decision is already ${current.state}.`,
      };
    }
    if (current.revision !== request.expectedRevision) {
      return {
        decision: current,
        accepted: false,
        error: "This decision changed. Refresh and try again.",
      };
    }
    if (!current.actions.some((action) => action.id === request.actionId)) {
      throw new Error("The selected action is not valid for this decision.");
    }

    let settled: DirectorDecisionRecord;
    if (request.sourceKind === "pack-choice") {
      settled = await this.options.packChoices.resolve(window, {
        choiceId: request.sourceId,
        ownerId: request.ownerId,
        expectedRevision: request.expectedRevision,
        actionId: request.actionId,
      });
    } else if (request.sourceKind === "browser-approval") {
      settled = this.options.browserApprovals.resolveFromDecision(
        window,
        request.sourceId,
        request.ownerId,
        request.expectedRevision,
        request.actionId,
      );
    } else if (request.sourceKind === "project-question") {
      const answered = this.options.projectQuestions.answerQuestion({
        questionId: request.sourceId,
        projectId: request.ownerId,
        expectedRevision: request.expectedRevision,
        optionId: request.actionId,
      });
      const updated = this.options.projectQuestions.getDecision(answered.questionId);
      if (!updated) {
        throw new Error("The Project question could not be read after answering.");
      }
      settled = updated;
    } else {
      if (!this.options.workerApprovals) {
        throw new Error("Worker approvals are unavailable.");
      }
      settled = await this.options.workerApprovals.resolveDecision({
        approvalId: request.sourceId,
        ownerId: request.ownerId,
        expectedRevision: request.expectedRevision,
        actionId: request.actionId,
      });
    }

    const historyWrite = await this.options.historyStore.record(settled);
    this.options.onChanged?.();

    if (!historyWrite.ok) {
      return {
        decision: settled,
        accepted: true,
        historyWriteFailed: true,
        error: historyWrite.error ?? "The decision was applied, but decision history could not be saved.",
      };
    }

    return {
      decision: settled,
      accepted: true,
    };
  }
}

export interface DirectorDecisionsIpcOptions {
  ipcMain: Pick<IpcMain, "handle" | "removeHandler">;
  requireTrustedWindow(event: IpcMainInvokeEvent): BrowserWindow;
  service: DirectorDecisionService;
}

export function registerDirectorDecisionsIpc(
  options: DirectorDecisionsIpcOptions,
): () => void {
  options.ipcMain.handle(directorDecisionIpcChannels.list, async (event) => {
    const window = options.requireTrustedWindow(event);
    return options.service.list(window);
  });
  options.ipcMain.handle(directorDecisionIpcChannels.resolve, async (event, request) => {
    const window = options.requireTrustedWindow(event);
    return options.service.resolve(window, request);
  });
  options.ipcMain.handle(directorDecisionIpcChannels.clearSettled, async (event) => {
    const window = options.requireTrustedWindow(event);
    return options.service.clearSettled(window);
  });
  return () => {
    options.ipcMain.removeHandler(directorDecisionIpcChannels.list);
    options.ipcMain.removeHandler(directorDecisionIpcChannels.resolve);
    options.ipcMain.removeHandler(directorDecisionIpcChannels.clearSettled);
  };
}

function isSettledDecision(
  record: DirectorDecisionRecord,
): record is DirectorDecisionRecord & {
  state: "answered" | "stale" | "timed-out" | "cancelled" | "failed";
} {
  return ["answered", "stale", "timed-out", "cancelled", "failed"].includes(record.state);
}
