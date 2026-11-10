import { createHash } from "node:crypto";
import { rename } from "node:fs/promises";
import path from "node:path";
import type { ProjectSettingsState } from "../shared/project-ipc.js";
import { AppSettingsStore, appSettingsReadErrorMessage } from "./app-settings-store.js";
import { parseProjectSettings, type ProjectSettingsDocument } from "./project-settings-format.js";

export type { ProjectSettingsState } from "../shared/project-ipc.js";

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
  private readonly settings: AppSettingsStore;
  private readonly pending = new Map<string, PendingSetting>();
  private queue: Promise<void> = Promise.resolve();

  constructor(userDataDirectory: string, fileSystem: ProjectSettingsFileSystem = {}, settings?: AppSettingsStore) {
    this.settingsDirectory = path.join(userDataDirectory, "project-settings");
    this.settings = settings ?? new AppSettingsStore(userDataDirectory, fileSystem.rename);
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
        if (current.status === "error" && current.error !== appSettingsReadErrorMessage) {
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
      const value = await this.settings.getProjectSetting(path.basename(filePath, ".json"));
      if (value === undefined) {
        return {
          autoEnrichResources: true,
          status: "default",
          suspendAutomaticEnrichment: false,
          error: null
        };
      }
      const document = parseProjectSettings(value);
      return {
        autoEnrichResources: document.autoEnrichResources,
        status: "saved",
        suspendAutomaticEnrichment: false,
        error: null
      };
    } catch (error) {
      return {
        autoEnrichResources: false,
        status: "error",
        suspendAutomaticEnrichment: true,
        error: error instanceof Error && error.message === appSettingsReadErrorMessage
          ? error.message : "Project settings could not be read. Automatic enrichment is suspended."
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
    await this.settings.setProjectSetting(path.basename(filePath, ".json"), document);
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
