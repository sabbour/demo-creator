import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import type { ProjectSettingsState } from "../shared/project-ipc.js";

export type { ProjectSettingsState } from "../shared/project-ipc.js";

interface ProjectSettingsDocument {
  schemaVersion: 1;
  autoEnrichResources: boolean;
}

export interface ProjectSettingsFileSystem {
  rename?: typeof rename;
}

interface PendingSetting {
  value: boolean;
  error: string;
}

const writeError = "Project settings could not be saved. Automatic enrichment is suspended until the setting is saved.";

export class ProjectSettingsStore {
  private readonly settingsDirectory: string;
  private readonly renameFile: typeof rename;
  private readonly pending = new Map<string, PendingSetting>();
  private queue: Promise<void> = Promise.resolve();

  constructor(userDataDirectory: string, fileSystem: ProjectSettingsFileSystem = {}) {
    this.settingsDirectory = path.join(userDataDirectory, "project-settings");
    this.renameFile = fileSystem.rename ?? rename;
  }

  load(projectFilePath: string): Promise<ProjectSettingsState> {
    return this.serialize(async () => {
      const { identity } = normalizeProjectFilePath(projectFilePath);
      return this.loadUnlocked({ identity, filePath: this.filePath(identity) });
    });
  }

  setAutoEnrichResources(projectFilePath: string, value: boolean): Promise<ProjectSettingsState> {
    return this.serialize(async () => {
      const { identity } = normalizeProjectFilePath(projectFilePath);
      const filePath = this.filePath(identity);
      if (typeof value !== "boolean") {
        throw new Error("Choose whether to enable automatic resource enrichment.");
      }

      const pending = this.pending.get(identity);
      if (!pending) {
        const current = await this.readDocument(filePath);
        if (current.status === "error") {
          return current;
        }
      }

      this.pending.set(identity, { value, error: writeError });
      return this.writePending(identity, filePath);
    });
  }

  retry(projectFilePath: string): Promise<ProjectSettingsState> {
    return this.serialize(async () => {
      const { identity } = normalizeProjectFilePath(projectFilePath);
      const filePath = this.filePath(identity);
      if (!this.pending.has(identity)) {
        return this.loadUnlocked({ identity, filePath });
      }
      return this.writePending(identity, filePath);
    });
  }

  withProjectSettingsLock<T>(
    projectFilePath: string,
    action: (state: ProjectSettingsState) => Promise<T>
  ): Promise<T> {
    return this.serialize(async () => {
      const { identity } = normalizeProjectFilePath(projectFilePath);
      const state = await this.loadUnlocked({
        identity,
        filePath: this.filePath(identity)
      });
      return action(state);
    });
  }

  copyForProjectMigration(sourceProjectFilePath: string, destinationProjectFilePath: string): Promise<ProjectSettingsState> {
    return this.serialize(async () => {
      const source = normalizeProjectFilePath(sourceProjectFilePath);
      const destination = normalizeProjectFilePath(destinationProjectFilePath);
      if (source.identity === destination.identity) {
        throw new Error("Project settings migration needs a different destination path.");
      }
      if (this.pending.has(source.identity) || this.pending.has(destination.identity)) {
        throw new Error("Resolve pending project settings before migration.");
      }

      const sourceState = await this.readDocument(this.filePath(source.identity));
      if (sourceState.status === "error") {
        throw new Error(sourceState.error ?? "Project settings could not be read.");
      }
      if (sourceState.status === "default") {
        return sourceState;
      }

      try {
        await this.writeDocument(this.filePath(destination.identity), {
          schemaVersion: 1,
          autoEnrichResources: sourceState.autoEnrichResources
        });
        return {
          autoEnrichResources: sourceState.autoEnrichResources,
          status: "saved",
          suspendAutomaticEnrichment: false,
          error: null
        };
      } catch {
        throw new Error("Project settings could not be copied to the migrated project.");
      }
    });
  }

  private async loadUnlocked(target: { identity: string; filePath: string }): Promise<ProjectSettingsState> {
    const pending = this.pending.get(target.identity);
    if (pending) {
      return {
        autoEnrichResources: pending.value,
        status: "pending",
        suspendAutomaticEnrichment: true,
        error: pending.error
      };
    }
    return this.readDocument(target.filePath);
  }

  private async readDocument(filePath: string): Promise<ProjectSettingsState> {
    try {
      const directoryInfo = await lstat(this.settingsDirectory);
      if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
        throw new Error("The project settings folder must be a regular directory.");
      }
      const fileInfo = await lstat(filePath);
      if (!fileInfo.isFile() || fileInfo.isSymbolicLink()) {
        throw new Error("The project settings file must be a regular file.");
      }
      const document = parseDocument(await readFile(filePath, "utf8"));
      return {
        autoEnrichResources: document.autoEnrichResources,
        status: "saved",
        suspendAutomaticEnrichment: false,
        error: null
      };
    } catch (error) {
      if (errorCode(error) === "ENOENT") {
        return {
          autoEnrichResources: true,
          status: "default",
          suspendAutomaticEnrichment: false,
          error: null
        };
      }
      return {
        autoEnrichResources: false,
        status: "error",
        suspendAutomaticEnrichment: true,
        error: "Project settings could not be read. Automatic enrichment is suspended."
      };
    }
  }

  private async writePending(identity: string, filePath: string): Promise<ProjectSettingsState> {
    const pending = this.pending.get(identity)!;
    try {
      await this.writeDocument(filePath, { schemaVersion: 1, autoEnrichResources: pending.value });
      this.pending.delete(identity);
      return {
        autoEnrichResources: pending.value,
        status: "saved",
        suspendAutomaticEnrichment: false,
        error: null
      };
    } catch {
      const failed = { value: pending.value, error: writeError };
      this.pending.set(identity, failed);
      return {
        autoEnrichResources: failed.value,
        status: "pending",
        suspendAutomaticEnrichment: true,
        error: failed.error
      };
    }
  }

  private async writeDocument(filePath: string, document: ProjectSettingsDocument): Promise<void> {
    await ensureSettingsDirectory(this.settingsDirectory);
    const temporaryPath = path.join(this.settingsDirectory, `.${path.basename(filePath)}.${randomUUID()}.tmp`);
    const bytes = Buffer.from(`${JSON.stringify(document, null, 2)}\n`, "utf8");
    let handle: FileHandle | undefined;
    let committed = false;
    try {
      handle = await open(temporaryPath, "wx", 0o600);
      await handle.writeFile(bytes);
      await handle.sync();
      await handle.close();
      handle = undefined;

      const written = await readFile(temporaryPath);
      if (JSON.stringify(parseDocument(written.toString("utf8"))) !== JSON.stringify(document)) {
        throw new Error("The temporary project settings did not match the requested value.");
      }
      await replaceSettingsFile(this.renameFile, temporaryPath, filePath);
      committed = true;
    } finally {
      await handle?.close().catch(() => undefined);
      if (!committed) {
        await rm(temporaryPath, { force: true }).catch(() => undefined);
      }
    }
  }

  private filePath(identity: string): string {
    return path.join(this.settingsDirectory, `${identity}.json`);
  }

  private serialize<T>(action: () => Promise<T>): Promise<T> {
    const result = this.queue.then(action, action);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }
}

function parseDocument(contents: string): ProjectSettingsDocument {
  let value: unknown;
  try {
    value = JSON.parse(contents);
  } catch {
    throw new Error("Project settings contain invalid JSON.");
  }
  if (!isRecord(value) || !hasExactKeys(value, ["schemaVersion", "autoEnrichResources"]) ||
      value.schemaVersion !== 1 || typeof value.autoEnrichResources !== "boolean") {
    throw new Error("Project settings have an unsupported or invalid format.");
  }
  return { schemaVersion: 1, autoEnrichResources: value.autoEnrichResources };
}

function normalizeProjectFilePath(projectFilePath: string): { identity: string } {
  if (typeof projectFilePath !== "string" || !path.isAbsolute(projectFilePath) ||
      path.basename(projectFilePath).toLowerCase() !== "demo.yaml") {
    throw new Error("A project file path is required.");
  }
  const canonicalPath = path.normalize(path.resolve(projectFilePath));
  const canonical = process.platform === "win32" ? canonicalPath.toLowerCase() : canonicalPath;
  return {
    identity: createHash("sha256").update(canonical).digest("hex")
  };
}

async function ensureSettingsDirectory(directory: string): Promise<void> {
  try {
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) {
      throw new Error("The project settings path must be a regular folder.");
    }
  } catch (error) {
    if (errorCode(error) !== "ENOENT") {
      throw error;
    }
    await mkdir(directory, { recursive: false });
  }
}

async function replaceSettingsFile(
  renameFile: typeof rename,
  source: string,
  destination: string
): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await renameFile(source, destination);
      return;
    } catch (error) {
      if (process.platform !== "win32" || errorCode(error) !== "EPERM" || attempt === 4) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
    }
  }
}

function hasExactKeys(value: Record<string, unknown>, expected: string[]): boolean {
  const keys = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return keys.length === sortedExpected.length && keys.every((key, index) => key === sortedExpected[index]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as NodeJS.ErrnoException).code)
    : undefined;
}
