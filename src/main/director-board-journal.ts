import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, realpath, rename, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

const maximumBytes = 1_048_576;
const referencePattern = /^[a-z0-9-]+:[a-z0-9-]+$/i;

export interface DirectorBoardJournalEntry<T> {
  ref: string;
  hash: string;
  value: T;
}

export class DirectorBoardJournal {
  private readonly root: string;
  private readonly inputs = new Map<string, DirectorBoardJournalEntry<unknown>>();

  constructor(root: string) {
    this.root = path.resolve(root);
  }

  async writeInput<T>(ownerId: string, value: T): Promise<DirectorBoardJournalEntry<T>> {
    const serialized = Buffer.from(stableJson(value));
    if (serialized.byteLength > maximumBytes) throw new Error("The Project board journal entry is too large.");
    const hash = createHash("sha256").update(serialized).digest("hex");
    const key = `${ownerId}\0${hash}`;
    const cached = this.inputs.get(key);
    if (cached) return structuredClone(cached) as DirectorBoardJournalEntry<T>;
    const ref = `director-input:${randomUUID()}`;
    const entry = await this.write(ownerId, ref, value);
    this.inputs.set(key, entry);
    return entry;
  }

  async writeResult<T>(
    ownerId: string,
    runId: string,
    value: T,
  ): Promise<DirectorBoardJournalEntry<T>> {
    return this.write(ownerId, `director-result:${runId}`, value);
  }

  async read<T>(ownerId: string, ref: string): Promise<DirectorBoardJournalEntry<T>> {
    const bytes = await readFile(await this.pathFor(ownerId, ref));
    if (bytes.byteLength > maximumBytes) throw new Error("The Project board journal entry is too large.");
    const envelope = z.strictObject({
      ref: z.string(),
      hash: z.string().regex(/^[a-f0-9]{64}$/),
      value: z.unknown(),
    }).parse(JSON.parse(bytes.toString("utf8")));
    if (envelope.ref !== ref ||
        createHash("sha256").update(stableJson(envelope.value)).digest("hex") !== envelope.hash) {
      throw new Error("The Project board journal entry changed or does not match its reference.");
    }
    return envelope as DirectorBoardJournalEntry<T>;
  }

  private async write<T>(
    ownerId: string,
    ref: string,
    value: T,
  ): Promise<DirectorBoardJournalEntry<T>> {
    const serialized = stableJson(value);
    const bytes = Buffer.from(serialized, "utf8");
    if (bytes.byteLength > maximumBytes) throw new Error("The Project board journal entry is too large.");
    const entry = {
      ref,
      hash: createHash("sha256").update(bytes).digest("hex"),
      value,
    };
    const file = await this.pathFor(ownerId, ref);
    await mkdir(path.dirname(file), { recursive: true });
    const temporary = `${file}.${randomUUID()}.tmp`;
    let handle;
    try {
      handle = await open(temporary, "wx", 0o600);
      const envelope = Buffer.from(`${JSON.stringify(entry, null, 2)}\n`, "utf8");
      await handle.writeFile(envelope);
      await handle.sync();
      await handle.close();
      handle = undefined;
      await rename(temporary, file);
    } finally {
      if (handle) await handle.close().catch(() => undefined);
      await rm(temporary, { force: true }).catch(() => undefined);
    }
    return structuredClone(entry);
  }

  private async pathFor(ownerId: string, ref: string): Promise<string> {
    if (!/^[A-Za-z0-9_-]+$/u.test(ownerId) || !referencePattern.test(ref)) {
      throw new Error("The Project board journal reference is invalid.");
    }
    const ownerRoot = path.join(this.root, "director-board-journal", ownerId);
    const file = path.join(ownerRoot, `${ref.replace(":", "--")}.json`);
    await mkdir(this.root, { recursive: true });
    try {
      const info = await lstat(ownerRoot);
      if (!info.isDirectory() || info.isSymbolicLink()) {
        throw new Error("The Project board journal owner is invalid.");
      }
      const canonical = await realpath(ownerRoot);
      if (path.dirname(file) !== ownerRoot || canonical !== ownerRoot) {
        throw new Error("The Project board journal path is invalid.");
      }
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
    return file;
  }
}

function stableJson(value: unknown): string {
  return JSON.stringify(value);
}

function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null &&
    "code" in error && error.code === "ENOENT";
}
