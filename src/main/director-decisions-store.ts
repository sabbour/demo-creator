import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { DirectorDecisionRecord } from "../shared/director-decisions.js";

const maximumHistoryEntries = 100;

const ownerSchema = z.strictObject({
  id: z.string().min(1),
  kind: z.enum(["project", "pack"]),
  label: z.string().min(1),
  routeKey: z.string().min(1),
  taskId: z.string().nullable().optional(),
});

const historyRecordSchema = z.strictObject({
  id: z.string().min(1),
  sourceKind: z.enum(["pack-choice", "browser-approval", "project-question", "worker-approval"]),
  sourceId: z.string().min(1),
  owner: ownerSchema,
  question: z.string().min(1).max(512),
  reason: z.string().max(1024),
  state: z.enum(["answered", "stale", "timed-out", "cancelled", "failed"]),
  revision: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  redactedOutcome: z.string().min(1).max(512).optional(),
  selectedActionId: z.string().min(1).max(128).optional(),
  originScopeKey: z.string().min(1).max(256).optional(),
});

const historyStateSchema = z.strictObject({
  schemaVersion: z.literal(1),
  records: z.array(historyRecordSchema).max(maximumHistoryEntries),
  clearedSettled: z.array(z.strictObject({
    id: z.string().min(1),
    state: z.enum(["answered", "stale", "timed-out", "cancelled", "failed"]),
    revision: z.number().int().nonnegative(),
  })).max(10_000).optional(),
});

export type DirectorDecisionHistoryEntry = z.infer<typeof historyRecordSchema>;

interface HistoryStoreState {
  schemaVersion: 1;
  records: DirectorDecisionHistoryEntry[];
  clearedSettled?: Array<{
    id: string;
    state: Extract<DirectorDecisionRecord["state"], "answered" | "stale" | "timed-out" | "cancelled" | "failed">;
    revision: number;
  }>;
}

export interface DirectorDecisionHistoryLoadResult {
  records: DirectorDecisionRecord[];
  clearedSettled: NonNullable<HistoryStoreState["clearedSettled"]>;
  error?: string;
}

export interface DirectorDecisionHistoryWriteResult {
  ok: boolean;
  error?: string;
}

function emptyState(): HistoryStoreState {
  return { schemaVersion: 1, records: [] };
}

function isMissing(error: unknown): boolean {
  return Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT",
  );
}

/** Redacts query strings and fragments from any URL-like scope key before storing history. */
export function redactDecisionOrigin(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    return parsed.origin;
  } catch {
    return trimmed.split(/[?#]/u)[0]?.slice(0, 256) || undefined;
  }
}

export function toDirectorDecisionHistoryRecord(
  entry: DirectorDecisionHistoryEntry,
): DirectorDecisionRecord {
  return {
    id: entry.id,
    sourceKind: entry.sourceKind,
    sourceId: entry.sourceId,
    owner: {
      id: entry.owner.id,
      kind: entry.owner.kind,
      label: entry.owner.label,
      routeKey: entry.owner.routeKey,
      ...(entry.owner.taskId !== undefined ? { taskId: entry.owner.taskId } : {}),
    },
    question: entry.question,
    reason: entry.reason,
    actions: [],
    state: entry.state,
    revision: entry.revision,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    actionable: false,
    ...(entry.redactedOutcome ? { redactedOutcome: entry.redactedOutcome } : {}),
    ...(entry.selectedActionId ? { selectedActionId: entry.selectedActionId } : {}),
    ...(entry.originScopeKey ? { originScopeKey: entry.originScopeKey } : {}),
  };
}

export class DirectorDecisionHistoryStore {
  private state: HistoryStoreState = emptyState();
  private loadError: string | undefined;
  private loaded = false;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly userDataDirectory: string,
    private readonly renameFile: typeof rename = rename,
  ) {}

  async load(): Promise<DirectorDecisionHistoryLoadResult> {
    if (this.loaded && !this.loadError) {
      return {
        records: this.state.records.map(toDirectorDecisionHistoryRecord),
        clearedSettled: this.state.clearedSettled ?? [],
      };
    }
    try {
      const contents = await readFile(this.filePath(), "utf8");
      const parsed: unknown = JSON.parse(contents);
      const envelope = z.object({ schemaVersion: z.number().int() }).passthrough().parse(parsed);
      this.state = (envelope.schemaVersion < 1
        ? emptyState()
        : historyStateSchema.parse(parsed)) as HistoryStoreState;
      this.loadError = undefined;
      this.loaded = true;
    } catch (error) {
      if (isMissing(error)) {
        this.state = emptyState();
        this.loadError = undefined;
        this.loaded = true;
      } else {
        this.loadError = "Decision history could not be read.";
      }
    }
    return {
      records: this.state.records.map(toDirectorDecisionHistoryRecord),
      clearedSettled: this.state.clearedSettled ?? [],
      ...(this.loadError ? { error: this.loadError } : {}),
    };
  }

  async record(decision: DirectorDecisionRecord): Promise<DirectorDecisionHistoryWriteResult> {
    if (decision.state === "pending" || decision.state === "resolving") {
      return { ok: true };
    }
    const sanitized: DirectorDecisionHistoryEntry = historyRecordSchema.parse({
      id: decision.id,
      sourceKind: decision.sourceKind,
      sourceId: decision.sourceId,
      owner: {
        id: decision.owner.id,
        kind: decision.owner.kind,
        label: decision.owner.label,
        routeKey: decision.owner.routeKey,
        ...(decision.owner.taskId !== undefined ? { taskId: decision.owner.taskId } : {}),
      },
      question: decision.question.slice(0, 512),
      reason: decision.reason.slice(0, 1024),
      state: decision.state,
      revision: decision.revision,
      createdAt: decision.createdAt,
      updatedAt: decision.updatedAt,
      ...(decision.redactedOutcome ? { redactedOutcome: decision.redactedOutcome.slice(0, 512) } : {}),
      ...(decision.selectedActionId ? { selectedActionId: decision.selectedActionId.slice(0, 128) } : {}),
      ...(redactDecisionOrigin(decision.originScopeKey)
        ? { originScopeKey: redactDecisionOrigin(decision.originScopeKey) }
        : {}),
    });

    const operation = this.writeQueue.then(async (): Promise<DirectorDecisionHistoryWriteResult> => {
      await this.load();
      if (this.loadError) {
        return {
          ok: false,
          error: "The decision was applied, but decision history could not be saved.",
        };
      }
      const remaining = this.state.records.filter((item) => item.id !== sanitized.id);
      const nextRecords = [sanitized, ...remaining].slice(0, maximumHistoryEntries);
      const nextState: HistoryStoreState = {
        schemaVersion: 1,
        records: nextRecords,
        ...(this.state.clearedSettled?.length
          ? { clearedSettled: this.state.clearedSettled }
          : {}),
      };
      try {
        await this.write(nextState);
        this.state = nextState;
        return { ok: true };
      } catch {
        return {
          ok: false,
          error: "The decision was applied, but decision history could not be saved.",
        };
      }

    });
    this.writeQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  async clearSettled(
    entries: readonly NonNullable<HistoryStoreState["clearedSettled"]>[number][],
  ): Promise<DirectorDecisionHistoryWriteResult> {
    const settledEntrySchema = z.strictObject({
      id: z.string().min(1),
      state: z.enum(["answered", "stale", "timed-out", "cancelled", "failed"]),
      revision: z.number().int().nonnegative(),
    });
    const validated = z.array(settledEntrySchema).max(10_000).parse(entries);
    const operation = this.writeQueue.then(async (): Promise<DirectorDecisionHistoryWriteResult> => {
      await this.load();
      if (this.loadError) {
        return { ok: false, error: "Decision history could not be saved." };
      }
      const cleared = new Map(
        (this.state.clearedSettled ?? []).map((entry) =>
          [`${entry.id}\0${entry.state}\0${entry.revision}`, entry]),
      );
      for (const entry of validated) {
        cleared.set(`${entry.id}\0${entry.state}\0${entry.revision}`, entry);
      }
      const nextState: HistoryStoreState = {
        schemaVersion: 1,
        records: this.state.records,
        clearedSettled: [...cleared.values()].slice(-10_000),
      };
      try {
        await this.write(nextState);
        this.state = nextState;
        return { ok: true };
      } catch {
        return { ok: false, error: "Decision history could not be saved." };
      }
    });
    this.writeQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  private filePath(): string {
    return path.join(this.userDataDirectory, "director-decisions-history.json");
  }

  private async write(state: HistoryStoreState): Promise<void> {
    const target = this.filePath();
    await mkdir(path.dirname(target), { recursive: true });
    const temp = `${target}.${randomUUID()}.tmp`;
    const handle = await open(temp, "w");
    try {
      await handle.writeFile(JSON.stringify(state, null, 2), "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await this.renameFile(temp, target);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw error;
    }
  }
}
