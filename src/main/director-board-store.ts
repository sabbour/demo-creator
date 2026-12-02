import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

const ownerSchema = z.strictObject({
  id: z.string().min(1),
  kind: z.literal("project"),
  label: z.string().min(1),
  routeKey: z.string().min(1),
  epoch: z.string().min(1),
});
const pinSchema = z.strictObject({
  packId: z.string().min(1),
  packVersion: z.string().min(1),
});
const frozenInputSchema = z.strictObject({
  id: z.string().min(1),
  ownerId: z.string().min(1),
  ownerEpoch: z.string().min(1),
  editionId: z.string().min(1),
  projectVersion: z.string().min(1),
  packPins: z.array(pinSchema).max(10_000),
  operation: z.enum(["draft-narration", "draft-captions"]),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  reviewedAt: z.string().datetime(),
  inputRef: z.string().min(1).max(512),
  dependency: z.strictObject({
    producerRunId: z.string().min(1),
    outputRef: z.string().min(1).max(512),
    outputHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  }).optional(),
});
const ticketSchema = z.strictObject({
  id: z.string().min(1),
  owner: ownerSchema,
  editionId: z.string().min(1),
  operation: z.enum(["draft-narration", "draft-captions"]),
  title: z.string().min(1).max(200),
  detail: z.string().max(4_000),
  routeKey: z.string().min(1),
  kind: z.enum(["Bug", "Request"]),
  creationOrder: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
  priorityOverride: z.number().int().nonnegative().optional(),
  frozenInput: frozenInputSchema,
  runState: z.enum(["queued", "starting", "running", "interrupted", "completed", "failed"]),
  currentRunId: z.string().min(1).optional(),
  revision: z.number().int().nonnegative(),
});
const runSchema = z.strictObject({
  id: z.string().min(1),
  ticketId: z.string().min(1),
  ownerId: z.string().min(1),
  ownerEpoch: z.string().min(1),
  attempt: z.number().int().positive(),
  actionId: z.string().min(1),
  frozenInputId: z.string().min(1),
  runtimeSessionId: z.string().min(1),
  resourceClaims: z.array(z.string().min(1)).max(10_000),
  runtimeModelId: z.string().min(1).optional(),
  runtimeReasoningEffort: z.string().min(1).optional(),
  runtimeMessageId: z.string().min(1).optional(),
  state: z.enum(["starting", "running", "stopping", "unknown", "interrupted", "completed", "failed"]),
  stopPreviousState: z.enum(["starting", "running"]).optional(),
  createdAt: z.string().datetime(),
  startedAt: z.string().datetime().optional(),
  completedAt: z.string().datetime().optional(),
  resultRef: z.string().min(1).max(512).optional(),
  resultHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  error: z.string().optional(),
  cleanupError: z.string().optional(),
});
const actionSchema = z.strictObject({
  actionId: z.string().min(1),
  requestHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  ownerId: z.string().min(1),
  ticketId: z.string().min(1),
  operation: z.enum(["draft-narration", "draft-captions"]).optional(),
  frozenInputId: z.string().min(1).optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
  expectedResultHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  releaseOfActionId: z.string().min(1).optional(),
  runId: z.string().min(1).optional(),
  outcome: z.enum(["queued", "started", "stopped", "cancelled", "blocked", "duplicate", "applied"]),
  blocker: z.strictObject({
    code: z.enum(["claim-conflict", "dependency", "no-capacity", "permission", "owner-changed", "input-changed", "runtime-unavailable"]),
    message: z.string(),
    relatedRunId: z.string().min(1).optional(),
  }).optional(),
});
const stateSchema = z.strictObject({
  schemaVersion: z.literal(2),
  revision: z.number().int().nonnegative(),
  queueRevisions: z.record(z.string(), z.number().int().nonnegative()),
  tickets: z.array(ticketSchema).max(10_000),
  runs: z.array(runSchema).max(100_000),
  actions: z.array(actionSchema).max(100_000),
});

export type DirectorBoardRecord = z.infer<typeof ticketSchema>;
export type DirectorBoardRunRecord = z.infer<typeof runSchema>;
export type DirectorBoardActionRecord = z.infer<typeof actionSchema>;
export type DirectorBoardStoreState = z.infer<typeof stateSchema>;
export interface DirectorBoardStoreRead {
  state: DirectorBoardStoreState;
  error?: string;
  retryable: boolean;
}

export class DirectorBoardStore {
  private state: DirectorBoardStoreState = emptyState();
  private error: string | undefined;
  private loaded = false;
  private legacy: unknown;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly userDataDirectory: string,
    private readonly renameFile: typeof rename = rename,
  ) {}

  async load(): Promise<DirectorBoardStoreRead> {
    if (this.loaded && !this.error) return this.result();
    try {
      const contents = await readFile(this.filePath(), "utf8");
      const value: unknown = JSON.parse(contents);
      const envelope = z.object({ schemaVersion: z.number().int() }).passthrough().parse(value);
      if (envelope.schemaVersion === 1) {
        this.legacy = value;
        this.state = emptyState();
      } else {
        this.state = stateSchema.parse(value);
      }
      this.error = undefined;
      this.loaded = true;
    } catch (error) {
      if (isMissing(error)) {
        this.state = emptyState();
        this.error = undefined;
        this.loaded = true;
      } else {
        this.error = this.loaded
          ? "The Task board store could not be read. Showing the last committed board."
          : "The Task board store could not be read. Previous board state is unavailable.";
      }
    }
    return this.result();
  }

  async update(
    mutate: (state: DirectorBoardStoreState) => DirectorBoardStoreState,
  ): Promise<DirectorBoardStoreRead> {
    await this.load();
    if (this.error) return this.result();
    const operation = this.writeQueue.then(async () => {
      const candidate = stateSchema.parse(mutate(structuredClone(this.state)));
      if (JSON.stringify(candidate) === JSON.stringify(this.state)) return;
      try {
        await this.write(candidate);
        this.state = candidate;
        this.error = undefined;
      } catch {
        this.error = "The Task board could not be saved. Showing the last committed board.";
      }
    });
    this.writeQueue = operation.then(() => undefined, () => undefined);
    await operation;
    return this.result();
  }

  snapshot(): DirectorBoardStoreRead {
    return this.result();
  }

  async retry(): Promise<DirectorBoardStoreRead> {
    this.error = undefined;
    this.loaded = false;
    return this.load();
  }

  private result(): DirectorBoardStoreRead {
    return {
      state: structuredClone(this.state),
      ...(this.error ? { error: this.error } : {}),
      retryable: Boolean(this.error),
    };
  }

  private filePath(): string {
    return path.join(this.userDataDirectory, "director-board.json");
  }

  private legacyPath(): string {
    return path.join(this.userDataDirectory, "director-board-v1.rollback.json");
  }

  private async write(state: DirectorBoardStoreState): Promise<void> {
    const directory = path.dirname(this.filePath());
    await mkdir(directory, { recursive: true });
    if (this.legacy !== undefined) {
      await this.replace(this.legacyPath(), this.legacy);
    }
    await this.replace(this.filePath(), state);
    this.legacy = undefined;
  }

  private async replace(file: string, value: unknown): Promise<void> {
    const temporary = `${file}.${randomUUID()}.tmp`;
    let handle;
    try {
      handle = await open(temporary, "wx", 0o600);
      await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, "utf8");
      await handle.sync();
      await handle.close();
      handle = undefined;
      await this.renameFile(temporary, file);
    } finally {
      if (handle) await handle.close().catch(() => undefined);
      await rm(temporary, { force: true }).catch(() => undefined);
    }
  }
}

export function emptyState(): DirectorBoardStoreState {
  return { schemaVersion: 2, revision: 0, queueRevisions: {}, tickets: [], runs: [], actions: [] };
}

function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null &&
    "code" in error && error.code === "ENOENT";
}
