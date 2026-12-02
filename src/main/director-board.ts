import type {
  DirectorBoardMoveNextRequest,
  DirectorBoardSnapshot,
  DirectorBoardTicket,
  DirectorBoardTicketKind,
  DirectorBoardTicketMutation,
} from "../shared/director-board.js";
import type {
  DirectorProjection,
  DirectorWorkRow,
  DirectorWorkState,
} from "../shared/director.js";
import type {
  DirectorBoardRecord,
  DirectorBoardStore,
  DirectorBoardStoreState,
} from "./director-board-store.js";

export interface DirectorBoardRuntimeControl {
  ownerId: string;
  ticketId: string;
  stopRuntime?(runtimeRequestId: string): Promise<"stopped" | "failed" | "not-found">;
}

export interface DirectorBoardOptions {
  store: DirectorBoardStore;
  runtimeControl?(ownerId: string, ticketId: string): DirectorBoardRuntimeControl | null;
}

export class DirectorBoardQueue {
  private readonly ownerQueues = new Map<string, Promise<unknown>>();

  constructor(private readonly options: DirectorBoardOptions) {}

  async list(projection: DirectorProjection, retry = false): Promise<DirectorBoardSnapshot> {
    if (retry) await this.options.store.retry();
    const loaded = retry ? this.options.store.snapshot() : await this.options.store.load();
    if (loaded.error) return this.snapshot(loaded.state, loaded.error, loaded.retryable);
    const result = await this.options.store.update((state) => {
      const next = structuredClone(state);
      let changed = false;
      for (const row of [...projection.work].sort((left, right) =>
        left.lastUpdatedAt.localeCompare(right.lastUpdatedAt) ||
        left.id.localeCompare(right.id))) {
        const existingIndex = next.tickets.findIndex((ticket) => ticket.id === row.id);
        const reconciled = reconcileRecord(next, row, projection);
        if (existingIndex < 0) {
          next.tickets.push(reconciled);
          changed = true;
        } else if (JSON.stringify(next.tickets[existingIndex]) !== JSON.stringify(reconciled)) {
          next.tickets[existingIndex] = reconciled;
          changed = true;
        }
      }
      next.tickets.sort((left, right) =>
        left.creationOrder - right.creationOrder || left.id.localeCompare(right.id));
      if (changed || next.tickets.length !== state.tickets.length) {
        next.revision += 1;
      }
      return next;
    });
    if (result.error) return this.snapshot(result.state, result.error, result.retryable);
    return this.snapshot(result.state);
  }

  async updateTicketKind(
    projection: DirectorProjection,
    request: DirectorBoardTicketMutation & { kind: DirectorBoardTicketKind },
  ): Promise<DirectorBoardSnapshot> {
    return this.mutateOwner(projection, request.ownerId, (state) => {
      const ticket = requireTicket(state, request.ticketId);
      requireRevision(ticket, request.expectedRevision);
      if (ticket.kind === request.kind) return false;
      ticket.kind = request.kind;
      ticket.revision += 1;
      return true;
    });
  }

  async moveNext(
    projection: DirectorProjection,
    request: DirectorBoardMoveNextRequest,
  ): Promise<DirectorBoardSnapshot> {
    return this.mutateOwner(projection, request.ownerId, (state) => {
      if (state.revision !== request.queueRevision) {
        throw new Error("The queue changed. Reload the Task board before moving this ticket.");
      }
      const ticket = requireTicket(state, request.ticketId);
      requireRevision(ticket, request.expectedRevision);
      if (ticket.owner.id !== request.ownerId || ticket.runState !== "queued") {
        throw new Error("Only a queued ticket can move to next.");
      }
      const ownerTickets = state.tickets.filter((item) =>
        item.owner.id === request.ownerId && item.runState === "queued");
      for (const [index, item] of [...ownerTickets]
        .filter((item) => item.id !== ticket.id)
        .sort(oldestFirst)
        .entries()) {
        item.priorityOverride = index + 1;
        item.revision += 1;
      }
      ticket.priorityOverride = 0;
      ticket.revision += 1;
      return true;
    });
  }

  private async mutateOwner(
    projection: DirectorProjection,
    ownerId: string,
    mutate: (state: DirectorBoardStoreState) => boolean,
  ): Promise<DirectorBoardSnapshot> {
    await this.list(projection);
    return this.enqueue(ownerId, async () => {
      const result = await this.options.store.update((state) => {
        if (!mutate(state)) return state;
        state.revision += 1;
        return state;
      });
      return this.snapshot(result.state, result.error, result.retryable);
    });
  }

  private enqueue<T>(ownerId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.ownerQueues.get(ownerId) ?? Promise.resolve();
    const operation = previous.then(work, work);
    const queued = operation.then(() => undefined, () => undefined);
    this.ownerQueues.set(ownerId, queued);
    return operation.finally(() => {
      if (this.ownerQueues.get(ownerId) === queued) this.ownerQueues.delete(ownerId);
    });
  }

  private controlFor(record: DirectorBoardRecord): DirectorBoardRuntimeControl | null {
    return this.options.runtimeControl?.(record.owner.id, record.id) ?? null;
  }

  private snapshot(
    state: DirectorBoardStoreState,
    error?: string,
    retryable = false,
  ): DirectorBoardSnapshot {
    const tickets = state.tickets.map((record): DirectorBoardTicket => {
      const control = this.controlFor(record);
      return {
        ...record,
        detail: record.detail || `${record.owner.label} task`,
        controllable: Boolean(control),
        canStop: Boolean(control?.stopRuntime),
      };
    });
    return {
      revision: state.revision,
      tickets,
      ...(error ? { error, retryable } : {}),
    };
  }
}

function reconcileRecord(
  state: DirectorBoardStoreState,
  row: DirectorWorkRow,
  projection: DirectorProjection,
): DirectorBoardRecord {
  const existing = state.tickets.find((ticket) => ticket.id === row.id);
  const owner = projection.owners.find((item) => item.id === row.ownerId);
  if (!owner) throw new Error(`The Task board owner for ${row.ownerId} is unavailable.`);
  const runState = boardState(row.state);
  if (!existing) {
    const creationOrder = state.tickets.reduce(
      (maximum, ticket) => Math.max(maximum, ticket.creationOrder + 1), 0);
    return {
      id: row.id,
      owner: {
        id: owner.id,
        kind: owner.kind,
        label: owner.label,
        routeKey: owner.routeKey,
      },
      title: row.label ?? (row.taskId ? `Task ${row.taskId}` : owner.label),
      detail: row.description ?? row.label ?? "Task work",
      routeKey: row.routeKey,
      kind: "Request",
      creationOrder,
      createdAt: row.lastUpdatedAt,
      runState,
      revision: 0,
      ...(row.taskId ? { runtimeRequestId: row.taskId } : {}),
    };
  }
  if (existing.runState === "starting") return existing;
  if (existing.runState === "interrupted" && runState !== "completed") return existing;
  if (existing.runState === "running" && runState === "queued") return existing;
  return {
    ...existing,
    owner: {
      id: owner.id,
      kind: owner.kind,
      label: owner.label,
      routeKey: owner.routeKey,
    },
    runState,
    title: row.label ?? existing.title,
    detail: row.description ?? existing.detail,
    ...(row.taskId ? { runtimeRequestId: row.taskId } : {}),
    ...(!row.taskId && existing.runtimeRequestId
      ? { runtimeRequestId: existing.runtimeRequestId } : {}),
    routeKey: row.routeKey,
  };
}

function boardState(state: DirectorWorkState): DirectorBoardRecord["runState"] {
  if (state === "running") return "running";
  if (state === "completed") return "completed";
  if (state === "interrupted") return "interrupted";
  return "queued";
}

function requireTicket(state: DirectorBoardStoreState, id: string): DirectorBoardRecord {
  const ticket = state.tickets.find((item) => item.id === id);
  if (!ticket) throw new Error("The ticket is no longer available.");
  return ticket;
}

function requireRevision(ticket: DirectorBoardRecord, revision: number): void {
  if (ticket.revision !== revision) {
    throw new Error("The ticket changed. Reload the Task board and try again.");
  }
}

function oldestFirst(left: DirectorBoardRecord, right: DirectorBoardRecord): number {
  return (left.priorityOverride ?? left.creationOrder) -
    (right.priorityOverride ?? right.creationOrder) || left.id.localeCompare(right.id);
}

