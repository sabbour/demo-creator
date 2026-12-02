import type { DemoProject, ProjectPackDependency } from "./model.js";

export const projectIpcChannels = {
  projectCreate: "project:create",
  projectImport: "project:import",
  projectSettingsLoad: "project-settings:load",
  projectSettingsSet: "project-settings:set-auto-enrichment",
  projectSettingsRetry: "project-settings:retry",
  projectDeletePrepare: "project:delete-prepare",
  projectDeleteConfirm: "project:delete-confirm",
  projectMigrationPrepare: "project:migration-prepare",
  projectMigrationConfirm: "project:migration-confirm",
  projectMigrationSwitch: "project:migration-switch",
  layoutMigrationPrepare: "project:layout-migration-prepare",
  layoutMigrationConfirm: "project:layout-migration-confirm",
  projectPackInspect: "project:pack:inspect",
  projectPackAdd: "project:pack:add",
  projectPackRemove: "project:pack:remove"
} as const;

export interface ProjectImportBinding {
  ownerId: string;
  projectFilePath: string;
  name: string;
}

export type ProjectImportResult =
  | { kind: "cancelled" }
  | {
      kind: "opened";
      snapshot: { project: DemoProject; version: string; layoutVersion?: 1 | 2 };
      binding: ProjectImportBinding;
      warnings: string[];
      unresolvedPacks: ProjectPackDependencyInspection[];
    }
  | {
      kind: "imported";
      binding: ProjectImportBinding;
      warnings: string[];
      unresolvedPacks: ProjectPackDependencyInspection[];
    }
  | { kind: "invalid" | "conflict" | "retryable"; reason: string };

export interface ProjectSettingsState {
  autoEnrichResources: boolean;
  status: "default" | "saved" | "pending" | "error";
  suspendAutomaticEnrichment: boolean;
  error: string | null;
}

export interface ProjectDeletePlan {
  confirmationId: string;
  projectName: string;
  projectDirectory: string;
  contents: Array<{ relativePath: string; sizeBytes: number }>;
  expiresAt: number;
}

export type PrepareProjectDeleteResult =
  | { kind: "ready"; plan: ProjectDeletePlan }
  | { kind: "unavailable"; reason: string };

export type ProjectDeleteResult =
  | { kind: "cancelled" }
  | {
      kind: "deleted";
      projectDirectory: string;
      catalogRemoved: boolean;
      warnings: string[];
    }
  | {
      kind: "failed";
      projectDirectory?: string;
      reason: string;
      partial: boolean;
      stopUsingProject: boolean;
      catalogRetained: boolean;
    };

export type PrepareProjectMigrationResult =
  | {
      kind: "ready";
      confirmationId: string;
      sourceDirectory: string;
      destinationDirectory: string;
      projectName: string;
      copiedFiles: string[];
      expiresAt: number;
    }
  | { kind: "unavailable"; reason: string };

export type ProjectMigrationResult =
  | { kind: "cancelled" }
  | {
      kind: "migrated";
      projectFilePath: string;
      destinationDirectory: string;
      project: DemoProject;
      warnings: string[];
    }
  | {
      kind: "failed";
      destinationDirectory: string;
      reason: string;
      ownershipRegistered: false;
    };

export interface ProjectLifecycleApi {
  importProject(): Promise<ProjectImportResult>;
  prepareLayoutMigration(expectedVersion: string): Promise<LayoutMigrationPlan>;
  confirmLayoutMigration(confirmationId: string, confirmed: boolean): Promise<LayoutMigrationResult>;
  getProjectSettings(projectFilePath: string): Promise<ProjectSettingsState>;
  setProjectAutoEnrichment(projectFilePath: string, value: boolean): Promise<ProjectSettingsState>;
  retryProjectSettings(projectFilePath: string): Promise<ProjectSettingsState>;
  prepareProjectDelete(projectFilePath: string): Promise<PrepareProjectDeleteResult>;
  confirmProjectDelete(confirmationId: string): Promise<ProjectDeleteResult>;
  prepareProjectMigration(projectFilePath: string): Promise<PrepareProjectMigrationResult>;
  confirmProjectMigration(confirmationId: string): Promise<ProjectMigrationResult>;
  switchToMigratedProject(confirmationId: string): Promise<{
    snapshot: { project: DemoProject; version: string; layoutVersion?: 1 | 2 };
    projectFilePath: string;
    warnings: string[];
  }>;
}

export interface LayoutMigrationPlan {
  confirmationId: string;
  projectName: string;
  editionCount: number;
  expiresAt: number;
}

export type LayoutMigrationResult =
  | { kind: "cancelled" }
  | {
      kind: "migrated";
      snapshot: { project: DemoProject; version: string; layoutVersion?: 1 | 2 };
      warnings: string[];
    };

export interface ProjectPackDependencyInspection {
  dependency: ProjectPackDependency;
  status: "available" | "missing" | "hash-mismatch" | "invalid";
  name: string | null;
  kind: "components" | "icons" | null;
  reason: string | null;
}

export interface ProjectPackMutationResult {
  snapshot: { project: DemoProject; version: string; layoutVersion?: 1 | 2 };
  warnings: string[];
}

export interface ProjectPackApi {
  inspect(expectedVersion: string): Promise<ProjectPackDependencyInspection[]>;
  add(
    expectedVersion: string,
    dependency: ProjectPackDependency
  ): Promise<ProjectPackMutationResult>;
  remove(
    expectedVersion: string,
    dependency: ProjectPackDependency
  ): Promise<ProjectPackMutationResult>;
}
