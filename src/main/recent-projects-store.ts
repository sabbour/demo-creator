import { randomUUID } from "node:crypto";
import { open, readFile, rename, rm } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import type { RecentProject, RecentProjectsResult } from "../shared/ipc.js";

interface RecentProjectsDocument {
  schemaVersion: 1;
  entries: RecentProject[];
}

interface RecentProjectsFileSystem {
  open?: (filePath: string, flags: "wx", mode: number) => Promise<FileHandle>;
  readFile?: (filePath: string) => Promise<Buffer>;
  rename?: (source: string, destination: string) => Promise<void>;
}

const loadError =
  "Recent projects could not be loaded. The saved list was not changed. You can still create or open a project.";
const saveError =
  "The recent projects list could not be saved. The saved list was not changed.";

export class RecentProjectsStore {
  private readonly filePath: string;
  private readonly fileSystem: Required<RecentProjectsFileSystem>;
  private entries: RecentProject[] = [];
  private queue: Promise<void> = Promise.resolve();

  constructor(userDataDirectory: string, fileSystem: RecentProjectsFileSystem = {}) {
    this.filePath = path.join(userDataDirectory, "recent-projects.json");
    this.fileSystem = {
      open: fileSystem.open ?? open,
      readFile: fileSystem.readFile ?? readFile,
      rename: fileSystem.rename ?? rename
    };
  }

  list(): Promise<RecentProjectsResult> {
    return this.serialize(async () => {
      const loaded = await this.readDocument();
      if (loaded.error) {
        return { entries: this.copyEntries(), error: loaded.error };
      }
      this.entries = loaded.entries;
      return { entries: this.copyEntries(), error: null };
    });
  }

  remember(name: string, projectFilePath: string): Promise<RecentProjectsResult> {
    return this.serialize(async () => {
      const loaded = await this.readDocument();
      if (loaded.error) {
        return { entries: this.copyEntries(), error: loaded.error };
      }
      this.entries = loaded.entries;

      const normalized = normalizeEntry({ name, projectFilePath });
      if (!normalized) {
        return { entries: this.copyEntries(), error: saveError };
      }
      const existing = loaded.entries.find((item) =>
        pathIdentity(item.projectFilePath) === pathIdentity(normalized.projectFilePath)
      );
      const entry = existing
        ? { name: normalized.name, projectFilePath: existing.projectFilePath }
        : normalized;
      const next = [
        entry,
        ...loaded.entries.filter((item) => pathIdentity(item.projectFilePath) !== pathIdentity(entry.projectFilePath))
      ];
      if (sameEntries(loaded.entries, next)) {
        return { entries: this.copyEntries(), error: null };
      }
      return this.writeDocument(next);
    });
  }

  remove(projectFilePath: string): Promise<RecentProjectsResult> {
    return this.serialize(async () => {
      const loaded = await this.readDocument();
      if (loaded.error) {
        return { entries: this.copyEntries(), error: loaded.error };
      }
      this.entries = loaded.entries;

      const identity = pathIdentity(projectFilePath);
      if (!identity || !loaded.entries.some((item) => pathIdentity(item.projectFilePath) === identity)) {
        return { entries: this.copyEntries(), error: "This project is no longer in recent projects." };
      }
      const next = loaded.entries.filter((item) => pathIdentity(item.projectFilePath) !== identity);
      return this.writeDocument(next);
    });
  }

  renameExisting(projectFilePath: string, name: string): Promise<RecentProjectsResult> {
    return this.serialize(async () => {
      const loaded = await this.readDocument();
      if (loaded.error) {
        return { entries: this.copyEntries(), error: loaded.error };
      }
      this.entries = loaded.entries;

      const identity = pathIdentity(projectFilePath);
      if (!identity || typeof name !== "string" || !name.trim()) {
        return { entries: this.copyEntries(), error: saveError };
      }
      const index = loaded.entries.findIndex((item) => pathIdentity(item.projectFilePath) === identity);
      if (index < 0 || loaded.entries[index]?.name === name) {
        return { entries: this.copyEntries(), error: null };
      }
      const next = structuredClone(loaded.entries);
      next[index] = { ...next[index]!, name };
      return this.writeDocument(next);
    });
  }

  async find(projectFilePath: string): Promise<RecentProject | null> {
    const listed = await this.list();
    if (listed.error) {
      throw new Error(listed.error);
    }
    const identity = pathIdentity(projectFilePath);
    return listed.entries.find((item) => pathIdentity(item.projectFilePath) === identity) ?? null;
  }

  private async readDocument(): Promise<RecentProjectsResult> {
    try {
      const contents = await this.fileSystem.readFile(this.filePath);
      return { entries: parseDocument(contents.toString("utf8")), error: null };
    } catch (error) {
      if (errorCode(error) === "ENOENT") {
        return { entries: [], error: null };
      }
      return { entries: this.copyEntries(), error: loadError };
    }
  }

  private async writeDocument(entries: RecentProject[]): Promise<RecentProjectsResult> {
    const temporaryPath = path.join(
      path.dirname(this.filePath),
      `.${path.basename(this.filePath)}.${randomUUID()}.tmp`
    );
    let handle: FileHandle | undefined;
    try {
      const document: RecentProjectsDocument = { schemaVersion: 1, entries };
      const contents = Buffer.from(`${JSON.stringify(document, null, 2)}\n`, "utf8");
      handle = await this.fileSystem.open(temporaryPath, "wx", 0o600);
      await handle.writeFile(contents);
      await handle.sync();
      await handle.close();
      handle = undefined;

      const written = await this.fileSystem.readFile(temporaryPath);
      if (!sameEntries(parseDocument(written.toString("utf8")), entries)) {
        throw new Error("The temporary recent-project list did not match the validated list.");
      }
      await this.fileSystem.rename(temporaryPath, this.filePath);
      this.entries = structuredClone(entries);
      return { entries: this.copyEntries(), error: null };
    } catch {
      await handle?.close().catch(() => undefined);
      await rm(temporaryPath, { force: true }).catch(() => undefined);
      return { entries: this.copyEntries(), error: saveError };
    }
  }

  private copyEntries(): RecentProject[] {
    return structuredClone(this.entries);
  }

  private serialize<T>(action: () => Promise<T>): Promise<T> {
    const result = this.queue.then(action, action);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }
}

function parseDocument(contents: string): RecentProject[] {
  const value: unknown = JSON.parse(contents);
  if (!isRecord(value) || !hasExactKeys(value, ["entries", "schemaVersion"]) ||
      value.schemaVersion !== 1 || !Array.isArray(value.entries)) {
    throw new Error("The recent-project list has an unsupported or invalid format.");
  }

  const entries = value.entries.map((item) => {
    if (!isRecord(item) || !hasExactKeys(item, ["name", "projectFilePath"])) {
      throw new Error("The recent-project list has an invalid entry.");
    }
    const entry = normalizeEntry(item);
    if (!entry || entry.projectFilePath !== item.projectFilePath) {
      throw new Error("The recent-project list has an invalid entry.");
    }
    return entry;
  });
  const identities = entries.map((entry) => pathIdentity(entry.projectFilePath));
  if (identities.some((identity) => !identity) || new Set(identities).size !== identities.length) {
    throw new Error("The recent-project list has duplicate or invalid project paths.");
  }
  return entries;
}

function normalizeEntry(value: { name?: unknown; projectFilePath?: unknown }): RecentProject | null {
  if (typeof value.name !== "string" || !value.name.trim() ||
      typeof value.projectFilePath !== "string" || !path.isAbsolute(value.projectFilePath)) {
    return null;
  }
  const projectFilePath = path.normalize(path.resolve(value.projectFilePath));
  if (path.basename(projectFilePath).toLowerCase() !== "demo.yaml") {
    return null;
  }
  return { name: value.name, projectFilePath };
}

function pathIdentity(filePath: string): string {
  if (typeof filePath !== "string" || !path.isAbsolute(filePath)) {
    return "";
  }
  const normalized = path.normalize(path.resolve(filePath));
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function sameEntries(left: RecentProject[], right: RecentProject[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function hasExactKeys(value: Record<string, unknown>, expected: string[]): boolean {
  const keys = Object.keys(value).sort();
  return keys.length === expected.length && keys.every((key, index) => key === expected.sort()[index]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as NodeJS.ErrnoException).code)
    : undefined;
}
