import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type {
  DirectorBoardRunState,
  DirectorBoardTicketKind,
} from "../shared/director-board.js";

const ownerSchema = z.strictObject({
  id: z.string().min(1),
  kind: z.enum(["project", "pack"]),
  label: z.string().min(1),
  routeKey: z.string().min(1),
});

const recordSchema = z.strictObject({
  id: z.string().min(1),
  owner: ownerSchema,
  title: z.string().min(1),
  detail: z.string(),
  routeKey: z.string().min(1),
  kind: z.enum(["Bug", "Request"]),
  creationOrder: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
  priorityOverride: z.number().int().nonnegative().optional(),
  runState: z.enum(["queued", "starting", "running", "interrupted", "completed", "failed"]),
  revision: z.number().int().nonnegative(),
  runtimeRequestId: z.string().min(1).optional(),
});

const stateSchema = z.strictObject({
  schemaVersion: z.literal(1),
  revision: z.number().int().nonnegative(),
  tickets: z.array(recordSchema).max(10_000),
});

export interface DirectorBoardRecord {
  id: string;
  owner: z.infer<typeof ownerSchema>;
  title: string;
  detail: string;
  routeKey: string;
  kind: DirectorBoardTicketKind;
  creationOrder: number;
  createdAt: string;
  priorityOverride?: number | undefined;
  runState: DirectorBoardRunState;
  revision: number;
  runtimeRequestId?: string | undefined;
}

export interface DirectorBoardStoreState {
  schemaVersion: 1;
  revision: number;
  tickets: DirectorBoardRecord[];
}

export interface DirectorBoardStoreRead {
  state: DirectorBoardStoreState;
  error?: string;
  retryable: boolean;
}

export class DirectorBoardStore {
  private state: DirectorBoardStoreState = emptyState();
  private error: string | undefined;
  private loaded = false;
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
      const envelope = z.object({
        schemaVersion: z.number().int(),
      }).passthrough().parse(value);
      this.state = (envelope.schemaVersion < 1
        ? emptyState()
        : stateSchema.parse(value)) as DirectorBoardStoreState;
      this.error = undefined;
      this.loaded = true;
    } catch (error) {
      if (isMissing(error)) {
        this.state = emptyState();
        this.error = undefined;
        this.loaded = true;
      } else if (!this.loaded) {
        this.error = "The Task board store could not be read. Previous board state is unavailable.";
      } else {
        this.error = "The Task board store could not be read. Showing the last committed board.";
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
      const candidate = stateSchema.parse(
        mutate(structuredClone(this.state)),
      ) as DirectorBoardStoreState;
      if (candidate === this.state) return;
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

  private async write(state: DirectorBoardStoreState): Promise<void> {
    const directory = path.dirname(this.filePath());
    await mkdir(directory, { recursive: true });
    const temporary = `${this.filePath()}.${randomUUID()}.tmp`;
    let handle;
    try {
      handle = await open(temporary, "wx", 0o600);
      await handle.writeFile(`${JSON.stringify(state, null, 2)}\n`, "utf8");
      await handle.sync();
      await handle.close();
      handle = undefined;
      await this.renameFile(temporary, this.filePath());
    } finally {
      if (handle) await handle.close().catch(() => undefined);
      await rm(temporary, { force: true }).catch(() => undefined);
    }
  }
}

function emptyState(): DirectorBoardStoreState {
  return { schemaVersion: 1, revision: 0, tickets: [] };
}

function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null &&
    "code" in error && error.code === "ENOENT";
}
