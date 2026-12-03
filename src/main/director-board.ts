import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import type {
  DirectorBoardActionResult,
  DirectorBoardApplyRunRequest,
  DirectorBoardBlocker,
  DirectorBoardCancelWaitRequest,
  DirectorBoardEnqueueRequest,
  DirectorBoardFrozenInput,
  DirectorBoardGetRunRequest,
  DirectorBoardMoveNextRequest,
  DirectorBoardReviewRequest,
  DirectorBoardSnapshot,
  DirectorBoardStartRequest,
  DirectorBoardStopRunRequest,
  DirectorBoardTicket,
  DirectorBoardTicketKind,
  DirectorBoardTicketMutation,
  DirectorBoardWait,
} from "../shared/director-board.js";
import type {
  DirectorBoardActionRecord,
  DirectorBoardRecord,
  DirectorBoardRunRecord,
  DirectorBoardStore,
  DirectorBoardStoreState,
} from "./director-board-store.js";
import type { DirectorAdmissionGuard } from "./director-admission.js";

export interface DirectorBoardPreparedOwner {
  owner: DirectorBoardTicket["owner"];
  input: DirectorBoardFrozenInput;
}

export interface DirectorBoardResourceClaim {
  id: string;
  access: "read" | "write" | "exclusive";
  owner?: string | undefined;
  unknown?: true | undefined;
}

export interface DirectorBoardAdmission {
  claims: DirectorBoardResourceClaim[];
  blocker?: DirectorBoardBlocker | undefined;
  runtimeModelId?: string | undefined;
  runtimeReasoningEffort?: string | undefined;
  dependencyOutputHash?: string | undefined;
}

export interface DirectorBoardDispatch {
  run: DirectorBoardRunRecord;
  ticket: DirectorBoardRecord;
  onStarted(runtimeMessageId: string): Promise<void>;
  onResult(resultRef: string, resultHash: string): Promise<void>;
}

export interface DirectorBoardRuntimeAdapter {
  ready(): boolean;
  capacity(): number;
  prepare(request: DirectorBoardEnqueueRequest): Promise<DirectorBoardPreparedOwner>;
  admit(
    ticket: DirectorBoardRecord,
    activeRuns: readonly DirectorBoardRunRecord[],
  ): Promise<DirectorBoardAdmission>;
  dispatch(
    request: DirectorBoardDispatch,
  ): Promise<{
    outcome: "completed" | "failed" | "interrupted" | "unknown";
    result?: unknown;
    error?: string;
    cleanupError?: string;
  }>;
  stop(run: DirectorBoardRunRecord): Promise<"stopped" | "failed" | "unknown" | "not-found">;
  recover(
    run: DirectorBoardRunRecord,
    ticket: DirectorBoardRecord,
  ): Promise<{
    outcome: "running" | "completed" | "failed" | "interrupted" | "unknown";
    resultRef?: string;
    resultHash?: string;
    error?: string;
    cleanupError?: string;
  }>;
  details(
    run: DirectorBoardRunRecord,
    ticket: DirectorBoardRecord,
  ): Promise<import("../shared/director-board.js").DirectorBoardRunDetails>;
  apply(
    run: DirectorBoardRunRecord,
    ticket: DirectorBoardRecord,
    expectedResultHash: string,
    expectedProjectVersion: string,
  ): Promise<void>;
}

export interface DirectorBoardOptions {
  store: DirectorBoardStore;
  runtime: DirectorBoardRuntimeAdapter;
  externalClaims?(): readonly DirectorBoardResourceClaim[];
  admission?: DirectorAdmissionGuard;
  onChanged?(): void;
}

export class DirectorBoardQueue {
  private guard = Promise.resolve();
  private readonly waits = new Map<string, DirectorBoardWait>();
  private readonly eligibility = new Map<string, {
    eligible: boolean;
    blocker?: DirectorBoardBlocker;
  }>();
  private cachedActiveClaims: DirectorBoardResourceClaim[] = [];

  constructor(private readonly options: DirectorBoardOptions) {}

  activeClaims(): readonly DirectorBoardResourceClaim[] {
    if (this.options.admission) return this.options.admission.claims();
    return this.cachedActiveClaims;
  }

  async list(retry = false): Promise<DirectorBoardSnapshot> {
    return this.inGuard(async () => {
      if (retry) await this.options.store.retry();
      const loaded = await this.options.store.load();
      await this.refreshEligibility(loaded.state);
      return this.snapshot(loaded.state, loaded.error, loaded.retryable);
    });
  }

  async recover(): Promise<void> {
    await this.inGuard(async () => {
      const loaded = await this.options.store.load();
      if (loaded.error) return;
      await this.options.admission?.restore(activeRuns(loaded.state).map((run) => ({
        id: run.id,
        kind: "board" as const,
        claims: run.resourceClaims.map(savedClaim),
      })));
      for (const run of activeRuns(loaded.state)) {
        const ticket = loaded.state.tickets.find((item) => item.id === run.ticketId);
        if (!ticket) continue;
        const outcome = await this.options.runtime.recover(run, ticket);
        if (outcome.outcome !== "unknown") {
          await this.updateRunTerminal(
            run.id,
            outcome.outcome === "running" ? "running" : outcome.outcome,
            undefined,
            outcome.error,
            outcome.resultRef,
            outcome.resultHash,
            outcome.cleanupError,
          );
        }
      }
    });
  }

  async enqueue(request: DirectorBoardEnqueueRequest): Promise<DirectorBoardActionResult> {
    return this.inGuard(async () => {
      const loaded = await this.options.store.load();
      if (loaded.error) {
        throw new Error(loaded.error);
      }
      const duplicate = this.findAction(request.actionId);
      if (duplicate) {
        requireEnqueueActionBinding(duplicate, request);
        return this.actionResult(duplicate);
      }
      const prepared = await this.options.runtime.prepare(request);
      this.requireDependency(
        this.options.store.snapshot().state,
        prepared.owner.id,
        request.operation,
        request.dependency,
      );
      const id = randomUUID();
      const createdAt = new Date().toISOString();
      const write = await this.options.store.update((state) => {
        const next = structuredClone(state);
        next.tickets.push({
          id,
          owner: prepared.owner,
          editionId: prepared.input.editionId,
          operation: prepared.input.operation,
          title: request.title,
          detail: request.detail ?? "",
          routeKey: `${prepared.owner.routeKey}:task-board:${id}`,
          kind: "Request",
          creationOrder: next.tickets.reduce((max, ticket) => Math.max(max, ticket.creationOrder + 1), 0),
          createdAt,
          frozenInput: prepared.input,
          runState: "queued",
          revision: 0,
        });
        next.actions.push({
          actionId: request.actionId,
          requestHash: enqueueActionHash(request),
          ownerId: prepared.owner.id,
          ticketId: id,
          operation: request.operation,
          outcome: "queued",
        });
        next.revision += 1;
        next.queueRevisions[prepared.owner.id] =
          (next.queueRevisions[prepared.owner.id] ?? 0) + 1;
        return next;
      });
      return this.afterWriteAction(write, request.actionId);
    });
  }

  async updateTicketKind(
    request: DirectorBoardTicketMutation & { kind: DirectorBoardTicketKind },
  ): Promise<DirectorBoardSnapshot> {
    return this.inGuard(async () => {
      const result = await this.options.store.update((state) => {
        const next = structuredClone(state);
        const ticket = requireTicket(next, request.ticketId);
        requireOwner(ticket, request.ownerId);
        requireRevision(ticket, request.expectedRevision);
        if (ticket.kind !== request.kind) {
          ticket.kind = request.kind;
          ticket.revision += 1;
          next.revision += 1;
          next.queueRevisions[ticket.owner.id] = (next.queueRevisions[ticket.owner.id] ?? 0) + 1;
        }
        return next;
      });
      return this.snapshot(result.state, result.error, result.retryable);
    });
  }

  async moveNext(request: DirectorBoardMoveNextRequest): Promise<DirectorBoardSnapshot> {
    return this.inGuard(async () => {
      const result = await this.options.store.update((state) => {
        const next = structuredClone(state);
        if ((next.queueRevisions[request.ownerId] ?? 0) !== request.queueRevision) {
          throw new Error("The queue changed. Reload the Task board before moving this ticket.");
        }
        const ticket = requireTicket(next, request.ticketId);
        requireOwner(ticket, request.ownerId);
        requireRevision(ticket, request.expectedRevision);
        if (ticket.runState !== "queued") throw new Error("Only a queued ticket can move to next.");
        const peers = next.tickets
          .filter((item) => item.owner.id === request.ownerId && item.runState === "queued")
          .filter((item) => item.id !== ticket.id)
          .sort(oldestFirst);
        for (const [index, peer] of peers.entries()) {
          peer.priorityOverride = index + 1;
          peer.revision += 1;
        }
        ticket.priorityOverride = 0;
        ticket.revision += 1;
        next.revision += 1;
        next.queueRevisions[request.ownerId] = request.queueRevision + 1;
        return next;
      });
      return this.snapshot(result.state, result.error, result.retryable);
    });
  }

  async start(request: DirectorBoardStartRequest): Promise<DirectorBoardActionResult> {
    return this.admit(request, false);
  }

  async wait(request: DirectorBoardStartRequest): Promise<DirectorBoardActionResult> {
    return this.admit(request, true);
  }

  async restart(request: DirectorBoardStartRequest): Promise<DirectorBoardActionResult> {
    return this.inGuard(async () => {
      await this.options.store.load();
      const duplicate = this.findAction(request.actionId);
      if (duplicate) {
        const ticket = requireTicket(this.options.store.snapshot().state, request.ticketId);
        requireActionBinding(duplicate, ticket, request);
        return this.actionResult(duplicate);
      }
      const state = this.options.store.snapshot().state;
      const ticket = requireTicket(state, request.ticketId);
      requireOwner(ticket, request.ownerId);
      if (ticket.runState !== "interrupted" && ticket.runState !== "failed") {
        throw new Error("Only an interrupted or failed ticket can restart.");
      }
      return this.admitLocked(request, false, true);
    });
  }

  async review(request: DirectorBoardReviewRequest): Promise<DirectorBoardActionResult> {
    return this.inGuard(async () => {
      await this.options.store.load();
      const duplicate = this.findAction(request.actionId);
      if (duplicate) {
        if (duplicate.ownerId !== request.ownerId ||
            duplicate.ticketId !== request.ticketId ||
            duplicate.requestHash !== actionHash(request)) {
          throw new Error("The review action binding changed.");
        }
        return this.actionResult(duplicate);
      }
      const state = this.options.store.snapshot().state;
      const ticket = requireTicket(state, request.ticketId);
      requireOwner(ticket, request.ownerId);
      requireRevision(ticket, request.expectedRevision);
      if (ticket.runState !== "queued") {
        throw new Error("Terminal tickets require an explicit restart.");
      }
      if (activeRuns(state).some((run) => run.ticketId === ticket.id)) {
        throw new Error("The ticket has an unresolved run and cannot be re-reviewed.");
      }
      const prepared = await this.options.runtime.prepare({
        actionId: request.actionId,
        ownerId: request.ownerId,
        editionId: request.editionId,
        operation: ticket.operation,
        title: ticket.title,
        ...(ticket.detail ? { detail: ticket.detail } : {}),
        ...(ticket.frozenInput.dependency
          ? { dependency: {
              producerRunId: ticket.frozenInput.dependency.producerRunId,
              outputRef: ticket.frozenInput.dependency.outputRef,
            } }
          : {}),
      });
      const result = await this.options.store.update((candidate) => {
        const next = structuredClone(candidate);
        const saved = requireTicket(next, request.ticketId);
        requireRevision(saved, request.expectedRevision);
        saved.owner = prepared.owner;
        saved.editionId = prepared.input.editionId;
        saved.frozenInput = prepared.input;
        saved.runState = "queued";
        saved.revision += 1;
        delete saved.currentRunId;
        next.actions.push({
          actionId: request.actionId,
          requestHash: actionHash(request),
          ownerId: request.ownerId,
          ticketId: ticket.id,
          operation: ticket.operation,
          outcome: "queued",
        });
        next.revision += 1;
        next.queueRevisions[request.ownerId] =
          (next.queueRevisions[request.ownerId] ?? 0) + 1;
        return next;
      });
      this.waits.delete(ticket.id);
      this.options.onChanged?.();
      return this.afterWriteAction(result, request.actionId);
    });
  }

  async cancelWait(request: DirectorBoardCancelWaitRequest): Promise<DirectorBoardActionResult> {
    return this.inGuard(async () => {
      const wait = this.waits.get(request.ticketId);
      if (!wait) {
        const duplicate = this.findAction(request.actionId);
        if (duplicate?.outcome === "cancelled") {
          if (duplicate.ownerId !== request.ownerId || duplicate.ticketId !== request.ticketId) {
            throw new Error("The cancellation binding changed.");
          }
          return this.actionResult(duplicate);
        }
        throw new Error("The Task board wait is no longer active.");
      }
      requireOwner({ owner: { id: wait.ownerId } } as DirectorBoardRecord, request.ownerId);
      if (wait.actionId !== request.actionId) {
        throw new Error("The Task board wait changed. Reload the board.");
      }
      this.waits.delete(request.ticketId);
      const result = await this.options.store.update((state) => {
        const next = structuredClone(state);
        const action = next.actions.find((item) => item.actionId === request.actionId);
        if (!action) throw new Error("The Task board wait action is no longer available.");
        action.outcome = "cancelled";
        delete action.blocker;
        next.revision += 1;
        return next;
      });
      return this.afterWriteAction(result, request.actionId);
    });
  }

  async stop(request: DirectorBoardStopRunRequest): Promise<DirectorBoardActionResult> {
    const runOrResult = await this.inGuard(async () => {
      await this.options.store.load();
      const duplicate = this.findAction(request.actionId);
      if (duplicate) {
        requireRunActionBinding(duplicate, request.ownerId, request.runId);
        return this.actionResult(duplicate);
      }
      const state = this.options.store.snapshot().state;
      const current = requireRun(state, request.runId);
      requireOwnerById(current.ownerId, request.ownerId);
      if (current.state !== request.expectedRunState) {
        throw new Error("The run changed. Reload the Task board.");
      }
      const reserved = await this.options.store.update((candidate) => {
        const next = structuredClone(candidate);
        const saved = requireRun(next, current.id);
        if (saved.state !== request.expectedRunState) {
          throw new Error("The run changed. Reload the Task board.");
        }
        saved.stopPreviousState = saved.state;
        saved.state = "stopping";
        next.actions.push({
          actionId: request.actionId,
          ownerId: current.ownerId,
          ticketId: current.ticketId,
          runId: current.id,
          outcome: "queued",
        });
        next.revision += 1;
        return next;
      });
      if (reserved.error) throw new Error(reserved.error);
      return requireRun(reserved.state, current.id);
    });
    if ("snapshot" in runOrResult) return runOrResult;
    const run = runOrResult;
    const outcome = await this.options.runtime.stop(run);
    return this.inGuard(async () => {
      const result = await this.options.store.update((state) => {
        const next = structuredClone(state);
        const savedRun = requireRun(next, run.id);
        const action = next.actions.find((item) => item.actionId === request.actionId);
        if (!action) throw new Error("The exact Stop action record is unavailable.");
        if (outcome === "stopped") {
          savedRun.state = "interrupted";
          savedRun.completedAt = new Date().toISOString();
          delete savedRun.stopPreviousState;
          action.outcome = "stopped";
          const ticket = next.tickets.find((item) => item.id === savedRun.ticketId);
          if (ticket?.currentRunId === savedRun.id) {
            ticket.runState = "interrupted";
            ticket.revision += 1;
          }
        } else {
          savedRun.state = outcome === "unknown"
            ? "unknown"
            : savedRun.stopPreviousState ?? "running";
          if (outcome === "unknown") {
            savedRun.cleanupError = "Stop cleanup or terminal outcome is unknown.";
          }
          delete savedRun.stopPreviousState;
          action.outcome = "blocked";
          action.blocker = {
            code: "runtime-unavailable",
            message: outcome === "not-found"
              ? "The exact run was not found."
              : "Stop did not finish.",
          };
        }
        next.revision += 1;
        return next;
      });
      return {
        actionId: request.actionId,
        outcome: outcome === "stopped" ? "stopped" : "blocked",
        ...(outcome === "stopped"
          ? {}
          : {
              blocker: {
                code: "runtime-unavailable" as const,
                message: outcome === "not-found"
                  ? "The exact run was not found."
                  : "Stop did not finish.",
              },
            }),
        runId: run.id,
        snapshot: this.snapshot(result.state, result.error, result.retryable),
      };
    });
  }

  async getRun(request: DirectorBoardGetRunRequest): Promise<DirectorBoardActionResult> {
    return this.inGuard(async () => {
      const loaded = await this.options.store.load();
      const run = requireRun(loaded.state, request.runId);
      requireOwnerById(run.ownerId, request.ownerId);
      const ticket = requireTicket(loaded.state, run.ticketId);
      const details = await this.options.runtime.details(run, ticket);
      return {
        actionId: `read:${request.runId}`,
        outcome: "read",
        runId: run.id,
        snapshot: {
          ...this.snapshot(this.options.store.snapshot().state),
          details,
        },
      };
    });
  }

  async apply(request: DirectorBoardApplyRunRequest): Promise<DirectorBoardActionResult> {
    return this.inGuard(async () => {
      await this.options.store.load();
      const duplicate = this.findAction(request.actionId);
      if (duplicate) {
        requireRunActionBinding(duplicate, request.ownerId, request.runId);
        if (duplicate.expectedResultHash !== request.expectedResultHash) {
          throw new Error("The Apply action binding changed.");
        }
        if (duplicate.outcome === "applied") return this.actionResult(duplicate);
        if (duplicate.outcome !== "queued") return this.actionResult(duplicate);
      }
      const state = this.options.store.snapshot().state;
      const run = requireRun(state, request.runId);
      requireOwnerById(run.ownerId, request.ownerId);
      const ticket = requireTicket(state, run.ticketId);
      if (run.state !== "completed" || run.resultHash !== request.expectedResultHash) {
        throw new Error("The completed Project result changed. Reload it before Apply.");
      }
      if (!duplicate) {
        const preparing = await this.writeAction({
          actionId: request.actionId,
          ownerId: request.ownerId,
          ticketId: ticket.id,
          operation: ticket.operation,
          frozenInputId: ticket.frozenInput.id,
          runId: run.id,
          expectedResultHash: request.expectedResultHash,
          outcome: "queued",
        });
        if (preparing.snapshot.error) return preparing;
      }
      await this.options.runtime.apply(
        run,
        ticket,
        request.expectedResultHash,
        request.expectedProjectVersion,
      );
      const result = await this.options.store.update((state) => {
        const next = structuredClone(state);
        const action = next.actions.find((item) => item.actionId === request.actionId);
        if (!action) throw new Error("The Apply action record is unavailable.");
        action.outcome = "applied";
        next.revision += 1;
        return next;
      });
      this.options.onChanged?.();
      return {
        actionId: request.actionId,
        outcome: "applied",
        runId: run.id,
        snapshot: this.snapshot(result.state, result.error, result.retryable),
      };
    });
  }

  isOwnerBusy(ownerId: string): boolean {
    return activeRuns(this.options.store.snapshot().state)
      .some((run) => run.ownerId === ownerId);
  }

  async recheckWaits(): Promise<void> {
    await this.inGuard(() => this.recheckWaitsLocked());
    this.options.onChanged?.();
  }

  private async admit(
    request: DirectorBoardStartRequest,
    authorizeWait: boolean,
  ): Promise<DirectorBoardActionResult> {
    return this.inGuard(() => this.admitLocked(request, authorizeWait, false));
  }

  private async admitLocked(
    request: DirectorBoardStartRequest,
    authorizeWait: boolean,
    restart = false,
  ): Promise<DirectorBoardActionResult> {
    const loaded = await this.options.store.load();
    if (loaded.error) throw new Error(loaded.error);
    const state = this.options.store.snapshot().state;
    const ticket = requireTicket(state, request.ticketId);
    requireOwner(ticket, request.ownerId);
    if (ticket.frozenInput.id !== request.frozenInputId) {
      throw new Error("The reviewed input changed. Review the ticket before starting.");
    }
    const duplicate = this.findAction(request.actionId);
    if (duplicate) {
      requireActionBinding(duplicate, ticket, request);
      return this.actionResult(duplicate);
    }
    requireRevision(ticket, request.expectedRevision);
    if (!restart && ticket.runState !== "queued") {
      throw new Error("A terminal ticket requires an explicit restart.");
    }
    if (!this.options.runtime.ready()) {
      return this.recordBlocked(request, ticket, {
        code: "runtime-unavailable",
        message: "The isolated Project runtime is unavailable.",
      }, authorizeWait);
    }
    if (ticket.currentRunId) {
      const current = state.runs.find((run) => run.id === ticket.currentRunId);
      if (current && !["completed", "failed", "interrupted"].includes(current.state)) {
        throw new Error("This ticket already has an unsettled run.");
      }
    }
    const active = activeRuns(state);
    const admission = await this.options.runtime.admit(ticket, active);
    const guardBlocker = this.options.admission
      ? this.options.admission.blocker({
          id: ticket.id,
          kind: "board",
          claims: admission.claims,
        })
      : undefined;
    const blocker = admission.blocker ??
      (guardBlocker ? {
        code: guardBlocker,
        message: guardBlocker === "no-capacity"
          ? "All two worker slots are in use."
          : "A required resource is held by another operation.",
      } satisfies DirectorBoardBlocker : undefined) ??
      dependencyBlocker(state, ticket, admission.dependencyOutputHash) ??
      capacityBlocker(active, this.options.runtime.capacity()) ??
      claimBlocker(ticket, [
        ...admission.claims,
        ...(this.options.externalClaims?.() ?? []),
      ], active);
    if (blocker) return this.recordBlocked(request, ticket, blocker, authorizeWait);

    const attempt = 1 + Math.max(0, ...state.runs
      .filter((run) => run.ticketId === ticket.id).map((run) => run.attempt));
    const run: DirectorBoardRunRecord = {
      id: randomUUID(),
      ticketId: ticket.id,
      ownerId: ticket.owner.id,
      ownerEpoch: ticket.owner.epoch,
      attempt,
      actionId: request.actionId,
      frozenInputId: ticket.frozenInput.id,
      runtimeSessionId: randomUUID(),
      resourceClaims: admission.claims.map((claim) => `${claim.access}:${claim.id}`),
      ...(admission.runtimeModelId ? { runtimeModelId: admission.runtimeModelId } : {}),
      ...(admission.runtimeReasoningEffort
        ? { runtimeReasoningEffort: admission.runtimeReasoningEffort }
        : {}),
      state: "starting",
      createdAt: new Date().toISOString(),
    };
    let dispatchTicket: DirectorBoardRecord | undefined;
    const commit = () => this.options.store.update((candidate) => {
      const next = structuredClone(candidate);
      const saved = requireTicket(next, ticket.id);
      requireOwner(saved, request.ownerId);
      requireRevision(saved, request.expectedRevision);
      saved.runState = "starting";
      saved.currentRunId = run.id;
      saved.revision += 1;
      bindDependencyOutput(saved, next, admission.dependencyOutputHash);
      next.runs.push(run);
      next.actions.push({
        actionId: request.actionId,
        ownerId: ticket.owner.id,
        ticketId: ticket.id,
        operation: ticket.operation,
        frozenInputId: ticket.frozenInput.id,
        expectedRevision: request.expectedRevision,
        runId: run.id,
        outcome: "started",
      });
      next.revision += 1;
      next.queueRevisions[ticket.owner.id] = (next.queueRevisions[ticket.owner.id] ?? 0) + 1;
      dispatchTicket = structuredClone(saved);
      return next;
    });
    const reserved = this.options.admission
      ? await this.options.admission.reserve({
          id: run.id,
          kind: "board",
          claims: admission.claims,
        }, commit)
      : { result: await commit() };
    const write = "result" in reserved ? reserved.result : undefined;
    if (!write) {
      if (!("blocker" in reserved)) throw new Error("The admission result is unavailable.");
      return {
        actionId: request.actionId,
        outcome: "blocked",
        blocker: {
          code: reserved.blocker,
          message: reserved.blocker === "no-capacity"
            ? "All two worker slots are in use."
            : "A required resource is held by another operation.",
        },
        snapshot: this.snapshot(state),
      };
    }
    if (write.error || !dispatchTicket ||
        !write.state.runs.some((saved) => saved.id === run.id)) {
      await this.options.admission?.release(run.id);
      this.waits.delete(ticket.id);
      return {
        actionId: request.actionId,
        outcome: "blocked",
        blocker: { code: "runtime-unavailable", message: "The Starting record could not be saved." },
        snapshot: this.snapshot(write.state, write.error, write.retryable),
      };
    }
    this.waits.delete(ticket.id);
    void this.dispatch(run, dispatchTicket).catch(() => {
      this.options.onChanged?.();
    });
    return {
      actionId: request.actionId,
      outcome: "started",
      runId: run.id,
      snapshot: this.snapshot(write.state),
    };
  }

  private async recordBlocked(
    request: DirectorBoardStartRequest,
    ticket: DirectorBoardRecord,
    blocker: DirectorBoardBlocker,
    authorizeWait: boolean,
  ): Promise<DirectorBoardActionResult> {
    const waitEligible = authorizeWait && isWaitBlocker(blocker);
    const action: DirectorBoardActionRecord = {
      actionId: request.actionId,
      ownerId: ticket.owner.id,
      ticketId: ticket.id,
      operation: ticket.operation,
      frozenInputId: ticket.frozenInput.id,
      expectedRevision: ticket.revision,
      outcome: waitEligible ? "queued" : "blocked",
      ...(waitEligible ? { blocker } : { blocker }),
    };
    const result = await this.writeAction(action);
    if (result.snapshot.error) {
      this.waits.delete(ticket.id);
      return {
        ...result,
        outcome: "blocked",
        blocker: { code: "runtime-unavailable", message: "The wait could not be saved." },
      };
    }
    if (waitEligible) {
      this.waits.set(ticket.id, {
        actionId: request.actionId,
        ownerId: ticket.owner.id,
        ticketId: ticket.id,
        ticketRevision: ticket.revision,
        frozenInputId: ticket.frozenInput.id,
        blocker,
        createdAt: new Date().toISOString(),
      });
    }
    return {
      ...result,
      outcome: waitEligible ? "queued" : "blocked",
      blocker,
      snapshot: this.snapshot(this.options.store.snapshot().state),
    };
  }

  private async dispatch(run: DirectorBoardRunRecord, ticket: DirectorBoardRecord): Promise<void> {
    const outcome = await this.options.runtime.dispatch({
      run,
      ticket,
      onStarted: async (runtimeMessageId) => {
        await this.inGuard(async () => {
          const result = await this.options.store.update((state) => {
            const next = structuredClone(state);
            const saved = next.runs.find((item) => item.id === run.id);
            if (!saved || saved.state !== "starting" ||
                saved.runtimeMessageId === runtimeMessageId) return next;
            saved.runtimeMessageId = runtimeMessageId;
            saved.state = "running";
            saved.startedAt = new Date().toISOString();
            const savedTicket = next.tickets.find((item) => item.id === saved.ticketId);
            if (savedTicket?.currentRunId === run.id) savedTicket.runState = "running";
            next.revision += 1;
            return next;
          });
          if (result.error) throw new Error(result.error);
          this.options.onChanged?.();
        });
      },
      onResult: async (resultRef, resultHash) => {
        await this.inGuard(async () => {
          const result = await this.options.store.update((state) => {
            const next = structuredClone(state);
            const saved = next.runs.find((item) => item.id === run.id);
            if (!saved) return next;
            saved.resultRef = resultRef;
            saved.resultHash = resultHash;
            next.revision += 1;
            return next;
          });
          if (result.error) throw new Error(result.error);
          this.options.onChanged?.();
        });
      },
    }).catch((error: unknown) => ({
      outcome: "unknown" as const,
      error: error instanceof Error ? error.message : "The isolated Project run failed.",
      cleanupError: error instanceof Error
        ? error.message
        : "Runtime cleanup outcome is unknown.",
    }));
    await this.inGuard(async () => {
    await this.updateRunTerminal(
      run.id,
      outcome.outcome,
      undefined,
      outcome.error,
      undefined,
      undefined,
      outcome.cleanupError,
    );
      await this.recheckWaitsLocked();
    this.options.onChanged?.();
    });
  }

  private async recheckWaitsLocked(): Promise<void> {
    for (const wait of [...this.waits.values()]) {
      const state = this.options.store.snapshot().state;
      const ticket = state.tickets.find((item) => item.id === wait.ticketId);
      if (!ticket || ticket.owner.id !== wait.ownerId ||
          ticket.owner.epoch !== ticket.frozenInput.ownerEpoch ||
          ticket.revision !== wait.ticketRevision ||
          ticket.frozenInput.id !== wait.frozenInputId) {
        this.waits.delete(wait.ticketId);
        continue;
      }
      const admission = await this.options.runtime.admit(ticket, activeRuns(state));
      const guardBlocker = this.options.admission
        ? this.options.admission.blocker({
            id: ticket.id,
            kind: "board",
            claims: admission.claims,
          })
        : undefined;
      let blocker = admission.blocker ??
        (guardBlocker ? {
          code: guardBlocker,
          message: guardBlocker === "no-capacity"
            ? "All two worker slots are in use."
            : "A required resource is held by another operation.",
        } satisfies DirectorBoardBlocker : undefined) ??
        dependencyBlocker(state, ticket, admission.dependencyOutputHash) ??
        capacityBlocker(activeRuns(state), this.options.runtime.capacity()) ??
        claimBlocker(ticket, [
          ...admission.claims,
          ...(this.options.externalClaims?.() ?? []),
        ], activeRuns(state));
      if (blocker && !isWaitBlocker(blocker)) {
        this.waits.delete(wait.ticketId);
        await this.expireWaitAction(wait, blocker);
        continue;
      }
      if (blocker) {
        wait.blocker = blocker;
      } else {
        const action = await this.admitLocked({
          actionId: `${wait.actionId}:release`,
          ownerId: wait.ownerId,
          ticketId: wait.ticketId,
          expectedRevision: wait.ticketRevision,
          frozenInputId: wait.frozenInputId,
        }, false);
        if (action.outcome === "started") {
          this.waits.delete(wait.ticketId);
          await this.upgradeWaitAction(wait, action.runId!);
        }
      }
    }
  }

  private async updateRunTerminal(
    runId: string,
    state: DirectorBoardRunRecord["state"],
    result?: unknown,
    error?: string,
    resultRef?: string,
    resultHash?: string,
    cleanupError?: string,
  ): Promise<ReturnType<DirectorBoardStore["update"]> extends Promise<infer T> ? T : never> {
    const updated = await this.options.store.update((candidate) => {
      const next = structuredClone(candidate);
      const run = next.runs.find((item) => item.id === runId);
      if (!run || terminal(run.state) || run.state === state) return next;
      run.state = state;
      if (state !== "stopping") delete run.stopPreviousState;
      if (terminal(state)) run.completedAt = new Date().toISOString();
      if (result !== undefined) run.error = undefined;
      if (resultRef) run.resultRef = resultRef;
      if (resultHash) run.resultHash = resultHash;
      if (error !== undefined) run.error = error;
      if (cleanupError !== undefined) run.cleanupError = cleanupError;
      const ticket = next.tickets.find((item) => item.id === run.ticketId);
      if (ticket?.currentRunId === run.id && terminal(state)) {
        ticket.runState = state === "completed" || state === "failed"
          ? state
          : "interrupted";
        ticket.revision += 1;
      }
      next.revision += 1;
      return next;
    });
    if (terminal(state)) await this.options.admission?.release(runId);
    return updated;
  }

  private async writeAction(
    action: DirectorBoardActionRecord,
    saved?: Awaited<ReturnType<DirectorBoardStore["update"]>>,
  ): Promise<DirectorBoardActionResult> {
    const result = saved ?? await this.options.store.update((state) => {
      const next = structuredClone(state);
      if (!next.actions.some((item) => item.actionId === action.actionId)) next.actions.push(action);
      next.revision += 1;
      return next;
    });
    return {
      actionId: action.actionId,
      outcome: action.outcome,
      ...(action.blocker ? { blocker: action.blocker } : {}),
      ...(action.runId ? { runId: action.runId } : {}),
      snapshot: this.snapshot(result.state, result.error, result.retryable),
    };
  }

  private findAction(actionId: string): DirectorBoardActionRecord | undefined {
    return this.options.store.snapshot().state.actions.find((item) => item.actionId === actionId);
  }

  private actionResult(action: DirectorBoardActionRecord): DirectorBoardActionResult {
    return {
      actionId: action.actionId,
      outcome: action.outcome,
      ...(action.blocker ? { blocker: action.blocker } : {}),
      ...(action.runId ? { runId: action.runId } : {}),
      snapshot: this.snapshot(this.options.store.snapshot().state),
    };
  }

  private afterWriteAction(
    result: Awaited<ReturnType<DirectorBoardStore["update"]>>,
    actionId: string,
  ): DirectorBoardActionResult {
    const action = result.state.actions.find((item) => item.actionId === actionId);
    if (!action) {
      return {
        actionId,
        outcome: "blocked",
        blocker: { code: "runtime-unavailable", message: "The Task board action could not be saved." },
        snapshot: this.snapshot(result.state, result.error, result.retryable),
      };
    }
    return this.actionResult(action);
  }

  private snapshot(
    state: DirectorBoardStoreState,
    error?: string,
    retryable = false,
  ): DirectorBoardSnapshot {
    return {
      revision: state.revision,
      queueRevisions: { ...state.queueRevisions },
      tickets: state.tickets.map((ticket) => {
        const admission = this.eligibility.get(ticket.id);
        const queuedWithoutAdmission = ticket.runState === "queued" && !admission;
        return {
          ...ticket,
          controllable: true as const,
          canStart: Boolean(admission?.eligible) && ticket.runState === "queued",
          canStop: ticket.currentRunId !== undefined &&
            activeRuns(state).some((run) =>
              run.id === ticket.currentRunId && run.state !== "stopping"),
          eligible: Boolean(admission?.eligible),
          ...(admission?.blocker
            ? { blocker: admission.blocker }
            : queuedWithoutAdmission
              ? {
                  blocker: {
                    code: "runtime-unavailable" as const,
                    message: "Ticket eligibility is unknown.",
                  },
                }
              : {}),
          upNext: this.isUpNext(state, ticket),
          ...(this.waits.has(ticket.id) ? { wait: this.waits.get(ticket.id) } : {}),
        };
      }),
      runs: structuredClone(state.runs),
      ...(error ? { error, retryable } : {}),
    };
  }

  private inGuard<T>(work: () => Promise<T>): Promise<T> {
    const operation = this.guard.then(work, work);
    this.guard = operation.then(() => undefined, () => undefined);
    return operation;
  }

  private async refreshEligibility(state: DirectorBoardStoreState): Promise<void> {
    const active = activeRuns(state);
    this.cachedActiveClaims = active.flatMap((run) =>
      run.resourceClaims.map((saved): DirectorBoardResourceClaim => {
        const [access, ...idParts] = saved.split(":");
        return {
          id: idParts.join(":"),
          access: access === "read" ? "read" : "write",
        };
      }),
    );
    for (const ticket of state.tickets) {
      if (ticket.runState !== "queued") {
        this.eligibility.delete(ticket.id);
        continue;
      }
      if (!this.options.runtime.ready()) {
        this.eligibility.set(ticket.id, {
          eligible: false,
          blocker: {
            code: "runtime-unavailable",
            message: "The isolated Project runtime is unavailable.",
          },
        });
        continue;
      }
      const admission = await this.options.runtime.admit(ticket, active);
      const guardBlocker = this.options.admission
        ? this.options.admission.blocker({
            id: ticket.id,
            kind: "board",
            claims: admission.claims,
          })
        : undefined;
      const blocker = admission.blocker ??
        (guardBlocker ? {
          code: guardBlocker,
          message: guardBlocker === "no-capacity"
            ? "All two worker slots are in use."
            : "A required resource is held by another operation.",
        } satisfies DirectorBoardBlocker : undefined) ??
        dependencyBlocker(state, ticket, admission.dependencyOutputHash) ??
        capacityBlocker(active, this.options.runtime.capacity()) ??
        claimBlocker(ticket, [
          ...admission.claims,
          ...(this.options.externalClaims?.() ?? []),
        ], active);
      this.eligibility.set(ticket.id, blocker
        ? { eligible: false, blocker }
        : { eligible: true });
    }
  }

  private isUpNext(state: DirectorBoardStoreState, ticket: DirectorBoardRecord): boolean {
    if (ticket.runState !== "queued" || !this.eligibility.get(ticket.id)?.eligible) return false;
    return state.tickets
      .filter((item) => item.owner.id === ticket.owner.id &&
        item.runState === "queued" && this.eligibility.get(item.id)?.eligible)
      .sort(oldestFirst)[0]?.id === ticket.id;
  }

  private requireDependency(
    state: DirectorBoardStoreState,
    ownerId: string,
    operation: import("../shared/director-board.js").DirectorBoardOperation,
    dependency?: import("../shared/director-board.js").DirectorBoardDependency,
  ): void {
    if (!dependency) return;
    if (operation !== "draft-captions") {
      throw new Error("Only caption drafts accept a producer dependency.");
    }
    const producer = state.runs.find((run) => run.id === dependency.producerRunId);
    if (!producer || producer.ownerId !== ownerId) {
      throw new Error("The dependency must name a run from the same Project.");
    }
    const producerTicket = state.tickets.find((ticket) => ticket.id === producer.ticketId);
    if (producerTicket?.operation !== "draft-narration") {
      throw new Error("Caption drafts must depend on a narration run.");
    }
    if (dependency.outputRef !== `director-result:${producer.id}`) {
      throw new Error("The dependency output does not belong to the producer run.");
    }
  }

  private async expireWaitAction(
    wait: DirectorBoardWait,
    blocker: DirectorBoardBlocker,
  ): Promise<void> {
    const result = await this.options.store.update((state) => {
      const next = structuredClone(state);
      const action = next.actions.find((item) => item.actionId === wait.actionId);
      if (action) {
        action.outcome = "blocked";
        action.blocker = blocker;
      }
      next.revision += 1;
      return next;
    });
    if (result.error) throw new Error(result.error);
  }

  private async upgradeWaitAction(wait: DirectorBoardWait, runId: string): Promise<void> {
    const result = await this.options.store.update((state) => {
      const next = structuredClone(state);
      const original = next.actions.find((item) => item.actionId === wait.actionId);
      const release = next.actions.find((item) =>
        item.actionId === `${wait.actionId}:release` ||
        item.releaseOfActionId === wait.actionId);
      if (!original) return next;
      original.outcome = "started";
      original.runId = runId;
      delete original.blocker;
      if (release) {
        release.releaseOfActionId = wait.actionId;
        release.runId = runId;
      }
      next.revision += 1;
      return next;
    });
    if (result.error) throw new Error(result.error);
  }
}

function activeRuns(state: DirectorBoardStoreState): DirectorBoardRunRecord[] {
  return state.runs.filter((run) => !terminal(run.state));
}

function terminal(state: DirectorBoardRunRecord["state"]): boolean {
  return state === "completed" || state === "failed" || state === "interrupted";
}

function capacityBlocker(
  active: readonly DirectorBoardRunRecord[],
  maximum: number,
): DirectorBoardBlocker | undefined {
  return active.length >= maximum
    ? { code: "no-capacity", message: `All ${maximum} isolated Project run slots are in use.` }
    : undefined;
}

function claimsConflict(left: string, right: string): boolean {
  if (left === right) return true;
  const leftClaim = physicalClaim(left);
  const rightClaim = physicalClaim(right);
  if (!leftClaim || !rightClaim) return false;
  const sameFile = leftClaim.kind === "file" &&
    rightClaim.kind === "file" &&
    leftClaim.value === rightClaim.value;
  const root = leftClaim.kind === "root"
    ? leftClaim
    : rightClaim.kind === "root"
      ? rightClaim
      : undefined;
  const other = root === leftClaim ? rightClaim : leftClaim;
  return sameFile || Boolean(root &&
    (other.value === root.value || other.value.startsWith(`${root.value}${path.sep}`)));
}

function physicalClaim(value: string): { kind: "root" | "file"; value: string } | undefined {
  const match = /^(project-(root|file)):(.+)$/u.exec(value);
  if (!match?.[2] || !match[3]) return undefined;
  return {
    kind: match[2] === "root" ? "root" : "file",
    value: path.resolve(match[3]).toLowerCase(),
  };
}

function claimBlocker(
  ticket: DirectorBoardRecord,
  claims: readonly DirectorBoardResourceClaim[],
  active: readonly DirectorBoardRunRecord[],
): DirectorBoardBlocker | undefined {
  for (const claim of claims) {
    if (claim.unknown) {
      return {
        code: "claim-conflict",
        message: "A required physical resource claim is unknown.",
      };
    }
    for (const other of claims.slice(0, claims.indexOf(claim))) {
      if (claimsConflict(other.id, claim.id) &&
          (other.access !== "read" || claim.access !== "read")) {
        return {
          code: "claim-conflict",
          message: `${ticket.title} needs a resource held by another active owner.`,
        };
      }
    }
    for (const run of active) {
      for (const saved of run.resourceClaims) {
        const [access, ...idParts] = saved.split(":");
        const id = idParts.join(":");
        if (!claimsConflict(id, claim.id)) continue;
        if (claim.access !== "read" || access !== "read") {
          return {
            code: "claim-conflict",
            message: `${ticket.title} needs a resource held by another run.`,
            relatedRunId: run.id,
          };
        }

      }
    }
  }
  return undefined;
}

function isWaitBlocker(blocker: DirectorBoardBlocker): boolean {
  return blocker.code === "claim-conflict" ||
    blocker.code === "dependency" ||
    blocker.code === "no-capacity";
}

function dependencyBlocker(
  state: DirectorBoardStoreState,
  ticket: DirectorBoardRecord,
  admittedOutputHash?: string,
): DirectorBoardBlocker | undefined {
  const dependency = ticket.frozenInput.dependency;
  if (!dependency) return undefined;
  const producer = state.runs.find((run) => run.id === dependency.producerRunId);
  if (!producer || producer.ownerId !== ticket.owner.id) {
    return {
      code: "dependency",
      message: "The exact producer run is unavailable.",
      relatedRunId: dependency.producerRunId,
    };
  }
  if (producer.state !== "completed") {
    return {
      code: "dependency",
      message: producer.state === "failed" || producer.state === "interrupted"
        ? "The producer run did not finish."
        : "The producer run has not completed.",
      relatedRunId: producer.id,
    };
  }
  if (producer.resultRef !== dependency.outputRef || !producer.resultHash ||
      (dependency.outputHash && dependency.outputHash !== producer.resultHash) ||
      !admittedOutputHash ||
      admittedOutputHash !== producer.resultHash) {
    return {
      code: "input-changed",
      message: "The producer completed with a different or unavailable output.",
      relatedRunId: producer.id,
    };
  }

  return undefined;
}

function bindDependencyOutput(
  ticket: DirectorBoardRecord,
  state: DirectorBoardStoreState,
  admittedOutputHash?: string,
): void {
  const dependency = ticket.frozenInput.dependency;
  if (!dependency) return;
  const producer = state.runs.find((run) => run.id === dependency.producerRunId);
  if (producer?.state !== "completed" ||
      producer.resultRef !== dependency.outputRef ||
      !producer.resultHash) {
    throw new Error("The exact dependency output is unavailable.");
  }
  if (admittedOutputHash !== producer.resultHash) {
    throw new Error("The exact dependency output changed during admission.");
  }
  dependency.outputHash = producer.resultHash;
}

function requireTicket(state: DirectorBoardStoreState, ticketId: string): DirectorBoardRecord {
  const ticket = state.tickets.find((item) => item.id === ticketId);
  if (!ticket) throw new Error("The ticket is no longer available.");
  return ticket;
}

function requireRun(state: DirectorBoardStoreState, runId: string): DirectorBoardRunRecord {
  const run = state.runs.find((item) => item.id === runId);
  if (!run) throw new Error("The exact Project run is no longer available.");
  return run;
}

function requireOwner(ticket: DirectorBoardRecord, ownerId: string): void {
  if (ticket.owner.id !== ownerId) throw new Error("The ticket does not belong to that Project.");
}

function requireOwnerById(actual: string, expected: string): void {
  if (actual !== expected) throw new Error("The run does not belong to that Project.");
}

function requireRevision(ticket: DirectorBoardRecord, revision: number): void {
  if (ticket.revision !== revision) {
    throw new Error("The ticket changed. Reload the Task board and try again.");
  }

}

function requireActionBinding(
  action: DirectorBoardActionRecord,
  ticket: DirectorBoardRecord,
  request: DirectorBoardStartRequest,
): void {
  if (action.ownerId !== request.ownerId ||
      action.ticketId !== request.ticketId ||
      action.operation !== ticket.operation ||
      action.frozenInputId !== request.frozenInputId ||
      action.expectedRevision !== request.expectedRevision) {
    throw new Error("The action binding changed. Review the exact ticket and retry.");
  }
}

function requireEnqueueActionBinding(
  action: DirectorBoardActionRecord,
  request: DirectorBoardEnqueueRequest,
): void {
  if (action.ownerId !== request.ownerId ||
      action.operation !== request.operation ||
      action.requestHash !== enqueueActionHash(request)) {
    throw new Error("The action binding changed. Review the exact Project operation.");
  }
}

function enqueueActionHash(request: DirectorBoardEnqueueRequest): string {
  return createHash("sha256").update(JSON.stringify(request)).digest("hex");
}

function actionHash(request: unknown): string {
  return createHash("sha256").update(JSON.stringify(request)).digest("hex");
}

function requireRunActionBinding(
  action: DirectorBoardActionRecord,
  ownerId: string,
  runId: string,
): void {
  if (action.ownerId !== ownerId || action.runId !== runId) {
    throw new Error("The action binding does not match the exact Project run.");
  }
}

function oldestFirst(left: DirectorBoardRecord, right: DirectorBoardRecord): number {
  return (left.priorityOverride ?? left.creationOrder) -
    (right.priorityOverride ?? right.creationOrder) || left.id.localeCompare(right.id);
}

export function directorBoardInputHash(value: Omit<DirectorBoardFrozenInput, "hash">): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function savedClaim(value: string): DirectorBoardResourceClaim {
  const [access, ...parts] = value.split(":");
  return {
    id: parts.join(":"),
    access: access === "read" || access === "exclusive" ? access : "write",
  };
}
