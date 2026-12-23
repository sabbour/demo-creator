import path from "node:path";
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent, MessageBoxOptions } from "electron";
import type { OpenProjectResponse, ProjectSnapshot } from "../shared/ipc.js";
import {
  projectIpcChannels,
  type ProjectPackDependencyInspection,
  type ProjectMigrationResult
} from "../shared/project-ipc.js";
import { projectPackDependencySchema, validateProject } from "../shared/validation.js";
import type { PackLibraryStore } from "./pack-library-store.js";
import type { ProjectLifecycleStore } from "./project-lifecycle-store.js";
import type { ProjectSettingsStore } from "./project-settings-store.js";
import type { ProjectStore } from "./project-store.js";
import type { RecentProjectsStore } from "./recent-projects-store.js";

type InvokeHandler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

interface Confirmation<T> {
  plan: T;
  expiresAt: number;
}

export interface ProjectLifecycleIpcOptions {
  ipcMain: Pick<IpcMain, "handle">;
  projectStore: ProjectStore;
  recentProjects: Pick<RecentProjectsStore, "find" | "remember">;
  settingsStore: ProjectSettingsStore;
  lifecycle: ProjectLifecycleStore;
  requireTrustedWindow: (event: IpcMainInvokeEvent) => BrowserWindow;
  showMessageBox: (window: BrowserWindow, options: MessageBoxOptions) => Promise<{ response: number }>;
  pickProjectParent: (window: BrowserWindow) => Promise<string | null>;
  withCurrentProjectSettingsLock: <T>(action: () => Promise<T>) => Promise<T>;
  openProjectFile: (filePath: string) => Promise<OpenProjectResponse>;
  pickProjectImport?: (window: BrowserWindow) => Promise<string | null>;
  isProjectBusy: () => boolean;
  clearProjectTransient: () => void;
  flushPendingProject?: () => Promise<unknown>;
  packLibrary?: Pick<
    PackLibraryStore,
    "inspectProjectDependency" | "withVerifiedProjectDependency"
  >;
  onProjectPackDependenciesChanged?: () => void;
}

export interface ProjectCreationAttempt {
  creationId: string;
  recoveryDirectory?: string;
  onTargetChosen?(recoveryDirectory: string): Promise<void>;
  beforeFirstWrite?(): void;
  isCurrent(): boolean;
  packReferences?: import("../shared/director-creation.js").DirectorPackReference[];
}

export async function createProjectWithLifecycle(
  options: ProjectLifecycleIpcOptions,
  event: IpcMainInvokeEvent,
  value: unknown,
  attempt?: ProjectCreationAttempt
): Promise<{
  snapshot: ProjectSnapshot;
  projectFilePath: string;
  warnings: string[];
} | null> {
  const window = options.requireTrustedWindow(event);
  assertProjectIdle(options, "Wait for the current operation to finish.");
  const requestedProject = validateProject(value);
  if (requestedProject.schemaVersion === 3 && !attempt) {
    throw new Error("Create the Project first, then link an accepted Pack through the Project Pack action.");
  }
  const initialPackDependencies = (attempt?.packReferences ?? []).map((reference) => ({
    packId: reference.packId,
    version: reference.version,
    contentHash: reference.contentHash,
  }));
  if (requestedProject.schemaVersion === 3 &&
      !samePackDependencies(requestedProject.packDependencies, initialPackDependencies)) {
    throw new Error("The Project Pack References changed. Review the creation details again.");
  }
  if (requestedProject.schemaVersion !== 3 && initialPackDependencies.length) {
    throw new Error("The Project Pack References changed. Review the creation details again.");
  }
  if (attempt && !attempt.isCurrent()) {
    throw new Error("The Welcome project request is no longer current.");
  }
  const parentDirectory = attempt?.recoveryDirectory
    ? path.dirname(attempt.recoveryDirectory)
    : await options.pickProjectParent(window);
  if (!parentDirectory) return null;
  if (attempt && !attempt.isCurrent()) {
    throw new Error("The Welcome project request is no longer current.");
  }
  assertProjectIdle(options, "Wait for the current operation to finish.");
  await options.flushPendingProject?.();
  if (attempt && !attempt.isCurrent()) {
    throw new Error("The Welcome project request is no longer current.");
  }
  const created = await options.projectStore.withProjectWriteLock(
    () => options.withCurrentProjectSettingsLock(async () => {
      assertProjectIdle(options, "Wait for the current operation to finish.");
      if (attempt && !attempt.isCurrent()) {
        throw new Error("The Welcome project request is no longer current.");
      }
      return options.lifecycle.createDedicated(parentDirectory, requestedProject, attempt ? {
        creationId: attempt.creationId,
        ...(attempt.recoveryDirectory ? { recoveryDirectory: attempt.recoveryDirectory } : {}),
        ...(attempt.onTargetChosen ? { onTargetChosen: attempt.onTargetChosen } : {}),
        ...(attempt.beforeFirstWrite ? { beforeFirstWrite: attempt.beforeFirstWrite } : {}),
        ...(initialPackDependencies.length ? { initialPackDependencies } : {}),
      } : undefined);
    })
  );
  options.clearProjectTransient();
  const catalog = await options.recentProjects.remember(
    created.snapshot.project.name,
    created.projectFilePath
  );
  return {
    snapshot: created.snapshot,
    projectFilePath: created.projectFilePath,
    warnings: [
      ...created.warnings,
      ...(catalog.error ? ["The project was created, but the recent projects list was not saved."] : [])
    ]
  };
}

function samePackDependencies(
  actual: readonly import("../shared/model.js").ProjectPackDependency[],
  expected: readonly import("../shared/model.js").ProjectPackDependency[],
): boolean {
  return actual.length > 0 &&
    actual.length === expected.length &&
    actual.every((dependency, index) => {
      const match = expected[index];
      return Boolean(match) &&
        dependency.packId === match!.packId &&
        dependency.version === match!.version &&
        dependency.contentHash === match!.contentHash;
    });
}

export function registerProjectLifecycleIpcHandlers(options: ProjectLifecycleIpcOptions): void {
  const deleteConfirmations = new Map<string, Confirmation<{
    confirmationId: string;
    projectName: string;
    projectDirectory: string;
    contents: Array<{ relativePath: string; sizeBytes: number }>;
    expiresAt: number;
  }>>();
  const migrationConfirmations = new Map<string, Confirmation<{
    confirmationId: string;
    sourceDirectory: string;
    destinationDirectory: string;
    projectName: string;
    copiedFiles: string[];
    expiresAt: number;
  }>>();
  const migratedProjects = new Map<string, { projectFilePath: string; expiresAt: number }>();

  options.ipcMain.handle(projectIpcChannels.projectCreate, (event, value: unknown) =>
    createProjectWithLifecycle(options, event, value));

  options.ipcMain.handle(projectIpcChannels.projectImport, async (event) => {
    const window = options.requireTrustedWindow(event);
    if (!options.pickProjectImport) throw new Error("Project import is unavailable.");
    assertProjectIdle(options, "Wait for the current operation to finish.");
    const selected = await options.pickProjectImport(window);
    if (!selected) return { kind: "cancelled" } as const;
    try {
      await options.flushPendingProject?.();
      const imported = await options.projectStore.withProjectWriteLock(
        () => options.withCurrentProjectSettingsLock(() =>
          options.lifecycle.importManaged(selected)));
      const unresolvedPacks = options.packLibrary
        ? await Promise.all((imported.project.packDependencies ?? [])
            .map((dependency) => options.packLibrary!.inspectProjectDependency(dependency)))
            .then((items) => items.filter((item) => item.status !== "available"))
        : [];
      const catalog = await options.recentProjects.remember(imported.project.name, imported.projectFilePath);
      const warnings = [
        ...imported.warnings,
        ...(catalog.error ? ["The Project was imported, but the recent Projects list was not saved."] : []),
        ...unresolvedPacks.map((item) =>
          `Pack "${item.dependency.packId}" version "${item.dependency.version}" is unresolved. ${
            item.reason ?? "The affected preview is unavailable."
          }`),
      ];
      const binding = {
        ownerId: imported.project.id,
        projectFilePath: imported.projectFilePath,
        name: imported.project.name,
      };
      try {
        const opened = await options.openProjectFile(imported.projectFilePath);
        return {
          kind: "opened" as const,
          snapshot: opened.snapshot,
          binding,
          warnings: [...warnings, ...opened.warnings],
          unresolvedPacks,
        };
      } catch {
        return {
          kind: "imported" as const,
          binding,
          warnings: [...warnings, "Imported. Open the Project again to continue."],
          unresolvedPacks,
        };
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : "The Project could not be imported.";
      if (/different Project with this ID|already imported/i.test(reason)) {
        return { kind: "conflict" as const, reason };
      }
      if (/changed|missing|unsafe|outside|link|invalid|schema|edition/i.test(reason)) {
        return { kind: "invalid" as const, reason };
      }
      return { kind: "retryable" as const, reason };
    }
  });

  options.ipcMain.handle(projectIpcChannels.projectPackInspect, async (event, value: unknown) => {
    options.requireTrustedWindow(event);
    const expectedVersion = requiredString(value, "Project version");
    if (!options.packLibrary) throw new Error("The accepted Pack library is unavailable.");
    const initial = options.projectStore.getOpenProjectContext();
    await options.projectStore.assertCurrentVersion(expectedVersion);
    const inspections = await Promise.all((initial.project.packDependencies ?? [])
      .map((dependency) => options.packLibrary!.inspectProjectDependency(dependency)));
    await options.projectStore.assertCurrentVersion(expectedVersion);
    if (options.projectStore.getOpenProjectContext().filePath !== initial.filePath) {
      throw new Error("The open Project changed. Reload it and inspect the Pack links again.");
    }
    return inspections satisfies ProjectPackDependencyInspection[];
  });

  options.ipcMain.handle(projectIpcChannels.projectPackAdd, async (event, expected: unknown, value: unknown) => {
    options.requireTrustedWindow(event);
    assertProjectIdle(options, "Wait for the current operation to finish before linking a Pack.");
    if (!options.packLibrary) throw new Error("The accepted Pack library is unavailable.");
    await options.flushPendingProject?.();
    const expectedVersion = requiredString(expected, "Project version");
    await options.projectStore.assertCurrentVersion(expectedVersion);
    const dependency = projectPackDependencySchema.parse(value);
    const result = await options.packLibrary.withVerifiedProjectDependency(
      dependency,
      async () => {
        await options.projectStore.assertCurrentVersion(expectedVersion);
        return options.projectStore.addPackDependency(dependency, expectedVersion);
      }
    );
    try {
      options.onProjectPackDependenciesChanged?.();
    } catch { /* The Project commit remains successful. */ }
    return result;
  });

  options.ipcMain.handle(projectIpcChannels.projectPackRemove, async (event, expected: unknown, value: unknown) => {
    options.requireTrustedWindow(event);
    assertProjectIdle(options, "Wait for the current operation to finish before unlinking a Pack.");
    await options.flushPendingProject?.();
    const expectedVersion = requiredString(expected, "Project version");
    await options.projectStore.assertCurrentVersion(expectedVersion);
    const dependency = projectPackDependencySchema.parse(value);
    const result = await options.projectStore.removePackDependency(dependency, expectedVersion);
    try {
      options.onProjectPackDependenciesChanged?.();
    } catch { /* The Project commit remains successful. */ }
    return result;
  });

  options.ipcMain.handle(projectIpcChannels.projectSettingsLoad, async (event, value: unknown) => {
    options.requireTrustedWindow(event);
    return options.settingsStore.load(await resolveAuthorizedProjectPath(value, options));
  });

  options.ipcMain.handle(projectIpcChannels.projectSettingsSet, async (event, filePath: unknown, value: unknown) => {
    options.requireTrustedWindow(event);
    if (typeof value !== "boolean") {
      throw new Error("Choose whether to enable automatic resource enrichment.");
    }
    return options.settingsStore.setAutoEnrichResources(
      await resolveAuthorizedProjectPath(filePath, options),
      value
    );
  });

  options.ipcMain.handle(projectIpcChannels.projectSettingsRetry, async (event, value: unknown) => {
    options.requireTrustedWindow(event);
    return options.settingsStore.retry(await resolveAuthorizedProjectPath(value, options));
  });

  options.ipcMain.handle(projectIpcChannels.projectDeletePrepare, async (event, value: unknown) => {
    options.requireTrustedWindow(event);
    if (options.isProjectBusy()) {
      throw new Error("Wait for the current operation to finish before deleting a project.");
    }
    const filePath = await resolveAuthorizedProjectPath(value, options);
    await options.flushPendingProject?.();
    const result = await options.lifecycle.prepareDelete(filePath);
    pruneExpired(deleteConfirmations);
    if (result.kind === "ready") {
      deleteConfirmations.set(result.plan.confirmationId, {
        plan: result.plan,
        expiresAt: result.plan.expiresAt
      });
    }
    return result;
  });

  options.ipcMain.handle(projectIpcChannels.projectDeleteConfirm, async (event, value: unknown) => {
    const window = options.requireTrustedWindow(event);
    const confirmationId = requiredString(value, "Delete confirmation");
    const confirmation = deleteConfirmations.get(confirmationId);
    deleteConfirmations.delete(confirmationId);
    if (!confirmation || confirmation.expiresAt < Date.now()) {
      return options.lifecycle.confirmDelete(confirmationId, false);
    }
    if (options.isProjectBusy()) {
      await options.lifecycle.confirmDelete(confirmationId, false);
      throw new Error("Wait for the current operation to finish before deleting a project.");
    }

    try {
      await resolveAuthorizedProjectPath(
        path.join(confirmation.plan.projectDirectory, "demo.yaml"),
        options
      );
      const { response } = await options.showMessageBox(window, deleteConfirmationOptions(confirmation.plan));
      if (response === 0 && options.isProjectBusy()) {
        await options.lifecycle.confirmDelete(confirmationId, false);
        throw new Error("Wait for the current operation to finish before deleting a project.");
      }
      const wasActive = isActiveProject(
        options.projectStore,
        path.join(confirmation.plan.projectDirectory, "demo.yaml")
      );
      if (response === 0) await options.flushPendingProject?.();
      const result = await options.lifecycle.confirmDelete(confirmationId, response === 0);
      if (result.kind === "deleted" && wasActive) {
        options.clearProjectTransient();
      }
      return result;
    } catch (error) {
      await options.lifecycle.confirmDelete(confirmationId, false);
      throw error;
    }
  });

  options.ipcMain.handle(projectIpcChannels.projectMigrationPrepare, async (event, value: unknown) => {
    options.requireTrustedWindow(event);
    if (options.isProjectBusy()) {
      throw new Error("Wait for the current operation to finish before migrating a project.");
    }
    const filePath = await resolveAuthorizedProjectPath(value, options);
    await options.flushPendingProject?.();
    const result = await options.lifecycle.prepareMigration(filePath);
    pruneExpired(migrationConfirmations);
    pruneExpired(migratedProjects);
    if (result.kind === "ready") {
      migrationConfirmations.set(result.confirmationId, {
        plan: result,
        expiresAt: result.expiresAt
      });
    }
    return result;
  });

  options.ipcMain.handle(projectIpcChannels.projectMigrationConfirm, async (event, value: unknown) => {
    const window = options.requireTrustedWindow(event);
    const confirmationId = requiredString(value, "Migration confirmation");
    const confirmation = migrationConfirmations.get(confirmationId);
    migrationConfirmations.delete(confirmationId);
    if (!confirmation || confirmation.expiresAt < Date.now()) {
      return options.lifecycle.confirmMigration(confirmationId, false);
    }
    if (options.isProjectBusy()) {
      await options.lifecycle.confirmMigration(confirmationId, false);
      throw new Error("Wait for the current operation to finish before migrating a project.");
    }

    try {
      await resolveAuthorizedProjectPath(
        path.join(confirmation.plan.sourceDirectory, "demo.yaml"),
        options
      );
      const { response } = await options.showMessageBox(
        window,
        migrationConfirmationOptions(confirmation.plan)
      );
      if (response === 0 && options.isProjectBusy()) {
        await options.lifecycle.confirmMigration(confirmationId, false);
        throw new Error("Wait for the current operation to finish before migrating a project.");
      }
      if (response === 0) await options.flushPendingProject?.();
      const result = await options.lifecycle.confirmMigration(confirmationId, response === 0);
      if (result.kind === "migrated") {
        const catalog = await options.recentProjects.remember(
          result.project.name,
          result.projectFilePath
        );
        const warnings = catalog.error
          ? ["The copy was created, but the recent projects list was not saved."]
          : [];
        const completeResult: ProjectMigrationResult = { ...result, warnings };
        migratedProjects.set(confirmationId, {
          projectFilePath: result.projectFilePath,
          expiresAt: Date.now() + 5 * 60 * 1000
        });
        return completeResult;
      }
      return result;
    } catch (error) {
      await options.lifecycle.confirmMigration(confirmationId, false);
      throw error;
    }
  });

  options.ipcMain.handle(projectIpcChannels.projectMigrationSwitch, async (event, value: unknown) => {
    options.requireTrustedWindow(event);
    const confirmationId = requiredString(value, "Migration confirmation");
    const migrated = migratedProjects.get(confirmationId);
    if (!migrated || migrated.expiresAt < Date.now()) {
      migratedProjects.delete(confirmationId);
      throw new Error("This migrated project is no longer available to open.");
    }
    assertProjectIdle(options, "Wait for the current operation to finish before opening a migrated project.");
    const response = await options.openProjectFile(migrated.projectFilePath);
    migratedProjects.delete(confirmationId);
    return response;
  });
}

function assertProjectIdle(options: ProjectLifecycleIpcOptions, message: string): void {
  if (options.isProjectBusy()) {
    throw new Error(message);
  }
}

async function resolveAuthorizedProjectPath(
  value: unknown,
  options: Pick<ProjectLifecycleIpcOptions, "projectStore" | "recentProjects">
): Promise<string> {
  const requestedPath = requiredString(value, "Project file path");
  if (!path.isAbsolute(requestedPath) || path.basename(requestedPath).toLowerCase() !== "demo.yaml") {
    throw new Error("Choose a project from the recent list or the open project.");
  }
  if (isActiveProject(options.projectStore, requestedPath)) {
    return options.projectStore.getOpenProjectContext().filePath;
  }
  const entry = await options.recentProjects.find(requestedPath);
  if (!entry) {
    throw new Error("This project is no longer in recent projects or open.");
  }
  return entry.projectFilePath;
}

function isActiveProject(projectStore: ProjectStore, candidatePath: string): boolean {
  if (!projectStore.hasOpenProject()) {
    return false;
  }
  const activePath = projectStore.getOpenProjectContext().filePath;
  const candidate = path.resolve(candidatePath);
  const active = path.resolve(activePath);
  return process.platform === "win32"
    ? candidate.toLocaleLowerCase("en-US") === active.toLocaleLowerCase("en-US")
    : candidate === active;
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${label} is required.`);
  }
  return value;
}

function deleteConfirmationOptions(plan: {
  projectName: string;
  projectDirectory: string;
  contents: Array<{ relativePath: string; sizeBytes: number }>;
}): MessageBoxOptions {
  const contents = plan.contents
    .map(({ relativePath, sizeBytes }) => `${relativePath} (${sizeBytes} bytes)`)
    .join("\n");
  return {
    type: "warning",
    title: "Delete project",
    message: `Move "${plan.projectName}" to the Recycle Bin?`,
    detail: `Folder:\n${plan.projectDirectory}\n\nContents:\n${contents}\n\nFiles outside this folder will remain unchanged.`,
    buttons: ["Move to Recycle Bin", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    noLink: true
  };
}

function migrationConfirmationOptions(plan: {
  projectName: string;
  sourceDirectory: string;
  destinationDirectory: string;
  copiedFiles: string[];
}): MessageBoxOptions {
  return {
    type: "info",
    title: "Copy project to a dedicated folder",
    message: `Create an app-owned copy of "${plan.projectName}"?`,
    detail: `Source:\n${plan.sourceDirectory}\n\nCopy:\n${plan.destinationDirectory}\n\nFiles:\n${plan.copiedFiles.join("\n")}\n\nThe source project will not be changed or deleted.`,
    buttons: ["Create copy", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    noLink: true
  };
}

function pruneExpired<T extends { expiresAt: number }>(confirmations: Map<string, T>): void {
  const now = Date.now();
  for (const [id, confirmation] of confirmations) {
    if (confirmation.expiresAt < now) {
      confirmations.delete(id);
    }
  }
}
