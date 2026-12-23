import { createHash, randomUUID } from "node:crypto";
import { constants as fsConstants, createReadStream } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm
} from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { RecentProject, RecentProjectsResult } from "../shared/ipc.js";
import type {
  PrepareProjectDeleteResult,
  PrepareProjectMigrationResult,
  ProjectDeletePlan,
  ProjectDeleteResult,
  ProjectMigrationResult
} from "../shared/project-ipc.js";
import type { DemoProject } from "../shared/model.js";
import { extension, validateProject } from "../shared/validation.js";
import { assertProjectReferenceFile, projectReferenceFiles, type ProjectReferenceFile } from "./project-reference-files.js";
import { readProjectLayout, type ProjectLayout } from "./project-layout.js";
import { ProjectSettingsStore } from "./project-settings-store.js";
import { ProjectStore, validateProjectFiles, type ProjectSnapshot } from "./project-store.js";

export type {
  PrepareProjectDeleteResult,
  PrepareProjectMigrationResult,
  ProjectDeletePlan,
  ProjectDeleteResult,
  ProjectMigrationResult
} from "../shared/project-ipc.js";

const ownershipFileName = ".demo-creator-owner.json";
const ownershipRegistryName = "project-ownership.json";
const planLifetimeMs = 5 * 60 * 1000;

interface OwnershipRecord {
  canonicalPath: string;
  projectId: string;
  creationToken: string;
  device: string;
  inode: string;
}

interface OwnershipDocument {
  schemaVersion: 1;
  entries: OwnershipRecord[];
}

interface PathIdentity {
  path: string;
  kind: "directory" | "file";
  device: string;
  inode: string;
}

interface ContentIdentity {
  relativePath: string;
  sizeBytes: number;
  sha256: string;
  device: string;
  inode: string;
}

interface SourceAsset {
  uri: string;
  sha256: string;
  sizeBytes: number;
  device: string;
  inode: string;
}

interface SourceSnapshot {
  projectFilePath: string;
  directoryPath: string;
  project: DemoProject;
  projectSha256: string;
  layout: ProjectLayout;
  directoryIdentity: PathIdentity;
  assets: SourceAsset[];
}

interface DeletePlanState {
  projectFilePath: string;
  directoryPath: string;
  record: OwnershipRecord;
  directoryAndAncestors: PathIdentity[];
  contents: ContentIdentity[];
  catalogEntryPresent: boolean;
  expiresAt: number;
}

interface MigrationPlanState {
  source: SourceSnapshot;
  destinationParent: string;
  destinationParentAndAncestors: PathIdentity[];
  destinationPath: string;
  expiresAt: number;
}

export interface ProjectLifecycleOptions {
  userDataDirectory: string;
  homeDirectory?: string;
  projectStore: ProjectStore;
  recentProjects: Pick<RecentProjectsStorePort, "find" | "remove">;
  settingsStore: ProjectSettingsStore;
  trashItem?: (directoryPath: string) => Promise<void>;
  protectedRoots?: string[];
  protectedSubtrees?: string[];
  renameOwnershipFile?: typeof rename;
  renameProjectImport?: typeof rename;
  onDeleted?: (projectId: string, projectFilePath: string) => Promise<void>;
}

interface RecentProjectsStorePort {
  find(projectFilePath: string): Promise<RecentProject | null>;
  remove(projectFilePath: string): Promise<RecentProjectsResult>;
}

export interface ProjectCreationAttempt {
  creationId: string;
  recoveryDirectory?: string;
  onTargetChosen?(recoveryDirectory: string): Promise<void>;
  beforeFirstWrite?(): void;
  initialPackDependencies?: import("../shared/model.js").ProjectPackDependency[];
}

export class ProjectCreationOutcomeError extends Error {
  constructor(
    readonly recoveryDirectory: string,
    cause: unknown
  ) {
    super("Project creation needs recovery. Its files were preserved. Retry this attempt to check its selected folder.", { cause });
    this.name = "ProjectCreationOutcomeError";
  }
}

export class ProjectLifecycleStore {
  private readonly registryPath: string;
  private readonly trashItem: ((directoryPath: string) => Promise<void>) | undefined;
  private readonly protectedRoots: string[];
  private readonly protectedSubtrees: string[];
  private readonly protectedPathsConfigured: boolean;
  private readonly renameOwnershipFile: typeof rename;
  private readonly renameProjectImport: typeof rename;
  private readonly projectStore: ProjectStore;
  private readonly recentProjects: Pick<RecentProjectsStorePort, "find" | "remove">;
  private readonly settingsStore: ProjectSettingsStore;
  private readonly onDeleted: ProjectLifecycleOptions["onDeleted"];
  private readonly deletePlans = new Map<string, DeletePlanState>();
  private readonly migrationPlans = new Map<string, MigrationPlanState>();
  private ownershipQueue: Promise<void> = Promise.resolve();

  constructor(options: ProjectLifecycleOptions) {
    this.registryPath = path.join(options.userDataDirectory, ownershipRegistryName);
    this.projectStore = options.projectStore;
    this.recentProjects = options.recentProjects;
    this.settingsStore = options.settingsStore;
    this.trashItem = options.trashItem;
    this.onDeleted = options.onDeleted;
    this.protectedPathsConfigured =
      (options.protectedRoots?.length ?? 0) > 0 &&
      (options.protectedSubtrees?.length ?? 0) > 0;
    this.protectedRoots = [
      options.userDataDirectory,
      options.homeDirectory ?? homedir(),
      ...(options.protectedRoots ?? [])
    ].map(normalizePath);
    this.protectedSubtrees = [
      options.userDataDirectory,
      ...(options.protectedSubtrees ?? [])
    ].map(normalizePath);
    this.renameOwnershipFile = options.renameOwnershipFile ?? rename;
    this.renameProjectImport = options.renameProjectImport ?? rename;
  }

  async createDedicated(
    parentDirectory: string,
    value: unknown,
    attempt?: ProjectCreationAttempt
  ): Promise<{
    snapshot: ProjectSnapshot;
    projectFilePath: string;
    warnings: string[];
    ownershipRegistered: boolean;
  }> {
    const project = validateProject(value);
    const parent = await inspectPathComponents(parentDirectory, "directory");
    const creationId = attempt?.creationId ?? randomUUID();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(creationId)) {
      throw new Error("The project creation attempt is invalid.");
    }

    const directoryPath = path.join(parent.path, `${folderName(project.name)}-${creationId}`);
    if (attempt?.recoveryDirectory &&
        !samePath(path.resolve(attempt.recoveryDirectory), path.resolve(directoryPath))) {
      throw new Error("The recovery folder does not match this project creation attempt.");
    }
    this.assertSafeTarget(directoryPath);
    await assertPathIdentities(parent.components);
    await attempt?.onTargetChosen?.(directoryPath);
    if (attempt?.recoveryDirectory) {
      try {
        const info = await lstat(directoryPath);
        if (info.isSymbolicLink() || !info.isDirectory()) {
          throw new Error("The project recovery folder is not a regular folder.");
        }
      } catch (error) {
        if (errorCode(error) !== "ENOENT") throw error;
        attempt.beforeFirstWrite?.();
        await mkdir(directoryPath, { recursive: false });
      }
    } else {
      attempt?.beforeFirstWrite?.();
      await mkdir(directoryPath, { recursive: false });
    }

    let created: { snapshot: ProjectSnapshot; warnings: string[] };
    const projectFilePath = path.join(directoryPath, "demo.yaml");
    if (attempt?.recoveryDirectory && await pathExists(projectFilePath)) {
      try {
        const layout = await readProjectLayout(directoryPath);
        if (!sameCreatedProject(layout.project, project)) {
          throw new Error("The project in the recovery folder does not match this attempt.");
        }
        created = { snapshot: await this.projectStore.open(projectFilePath), warnings: [] };
      } catch (error) {
        throw new ProjectCreationOutcomeError(directoryPath, error);
      }
    } else {
      try {
        created = await this.projectStore.create(
          directoryPath,
          project,
          2,
          attempt?.initialPackDependencies
            ? { initialPackDependencies: attempt.initialPackDependencies }
            : {},
        );
      } catch (error) {
        if (!attempt) throw error;
        try {
          const layout = await readProjectLayout(directoryPath);
          if (!sameCreatedProject(layout.project, project)) {
            throw new Error("The project in the recovery folder does not match this attempt.");
          }
          created = { snapshot: await this.projectStore.open(projectFilePath), warnings: [] };
        } catch {
          throw new ProjectCreationOutcomeError(directoryPath, error);
        }
      }
    }
    const finalProjectFilePath = path.join(await realpath(directoryPath), "demo.yaml");
    const warnings = [...created.warnings];
    let ownershipRegistered = false;
    try {
      await this.registerOwnership(path.dirname(finalProjectFilePath), created.snapshot.project.id);
      ownershipRegistered = true;
    } catch (error) {
      warnings.push(`The project was created, but ownership could not be recorded: ${errorMessage(error)} Delete is disabled for this folder.`);
    }
    return { ...created, projectFilePath: finalProjectFilePath, warnings, ownershipRegistered };
  }

  async importManaged(projectFilePath: string): Promise<{
    projectFilePath: string;
    destinationDirectory: string;
    project: DemoProject;
    version: string;
    warnings: string[];
  }> {
    const source = await captureSource(projectFilePath);
    const managedRoot = path.join(path.dirname(this.registryPath), "imported-projects");
    await mkdir(managedRoot, { recursive: true, mode: 0o700 });
    await ensureRegularDirectory(managedRoot);
    const existing = (await this.readOwnershipRegistry())
      .find((entry) => entry.projectId === source.project.id);
    if (existing) {
      const installed = await captureSource(path.join(existing.canonicalPath, "demo.yaml")).catch(() => null);
      if (!installed || installed.projectSha256 !== source.projectSha256 ||
          JSON.stringify(installed.project) !== JSON.stringify(source.project)) {
        throw new Error("A different Project with this ID is already imported.");
      }
      return {
        projectFilePath: path.join(existing.canonicalPath, "demo.yaml"),
        destinationDirectory: existing.canonicalPath,
        project: installed.project,
        version: installed.projectSha256,
        warnings: ["The exact Project is already imported."],
      };
    }

    const destinationPath = path.join(managedRoot, `${folderName(source.project.name)}-${randomUUID()}`);
    const stagingPath = path.join(managedRoot, `.${path.basename(destinationPath)}.staging`);
    await mkdir(stagingPath, { recursive: false, mode: 0o700 });
    let promoted = false;
    try {
      for (const [relativePath, bytes] of source.layout.files) {
        const target = path.join(stagingPath, ...relativePath.split("/"));
        await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
        await writeExclusive(target, bytes);
      }
      for (const asset of source.assets) {
        const sourcePath = path.join(source.directoryPath, ...asset.uri.split("/"));
        const identity = await inspectPathComponents(sourcePath, "file");
        if (identity.final.device !== asset.device || identity.final.inode !== asset.inode) {
          throw new Error(`The source reference "${asset.uri}" identity changed before copying.`);
        }
        const target = path.join(stagingPath, ...asset.uri.split("/"));
        await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
        await copyFile(identity.path, target, fsConstants.COPYFILE_EXCL);
        const copied = await hashFile(target);
        if (copied.sha256 !== asset.sha256 || copied.sizeBytes !== asset.sizeBytes) {
          throw new Error(`The copied reference "${asset.uri}" did not match the source.`);
        }
      }
      const staged = await readProject(path.join(stagingPath, "demo.yaml"));
      if (staged.projectSha256 !== source.projectSha256 ||
          JSON.stringify(staged.project) !== JSON.stringify(source.project)) {
        throw new Error("The staged Project did not match the selected source.");
      }
      await verifySourceSnapshot(source);
      await this.renameProjectImport(stagingPath, destinationPath);
      promoted = true;
      const imported = await readProject(path.join(destinationPath, "demo.yaml"));
      await this.registerOwnership(destinationPath, imported.project.id, true);
      return {
        projectFilePath: path.join(destinationPath, "demo.yaml"),
        destinationDirectory: destinationPath,
        project: imported.project,
        version: imported.projectSha256,
        warnings: [],
      };
    } catch (error) {
      await rm(promoted ? destinationPath : stagingPath, { recursive: true, force: true })
        .catch(() => undefined);
      throw error;
    }
  }

  async prepareDelete(projectFilePath: string): Promise<PrepareProjectDeleteResult> {
    if (!this.trashItem) {
      return { kind: "unavailable", reason: "Recycle Bin support is not configured. Delete is disabled." };
    }
    if (!this.protectedPathsConfigured) {
      return { kind: "unavailable", reason: "Protected path checks are not configured. Delete is disabled." };
    }

    try {
      const authorized = await this.authorizeProjectPath(projectFilePath);
      const source = await readProject(projectFilePath);
      const record = await this.findOwnershipRecord(source.directoryPath);
      if (!record || record.projectId !== source.project.id) {
        return {
          kind: "unavailable",
          reason: "This project has no matching app-owned folder record. Migrate it to a dedicated folder before Delete."
        };
      }

      this.assertSafeTarget(source.directoryPath);
      await verifyOwnerMarker(source.directoryPath, record);
      const ownership = await inspectPathComponents(source.directoryPath, "directory");
      assertStrongIdentity(ownership.final);
      if (ownership.final.device !== record.device || ownership.final.inode !== record.inode) {
        throw new Error("The project folder identity does not match its ownership record.");
      }
      const contents = await collectOwnedContents(source.directoryPath, source.project, true,
        this.projectStore.getRetainedReferenceFiles(source.projectFilePath));
      const confirmationId = randomUUID();
      const expiresAt = Date.now() + planLifetimeMs;
      this.deletePlans.set(confirmationId, {
        projectFilePath: source.projectFilePath,
        directoryPath: source.directoryPath,
        record,
        directoryAndAncestors: ownership.components,
        contents,
        catalogEntryPresent: authorized.catalogEntryPresent,
        expiresAt
      });
      return {
        kind: "ready",
        plan: {
          confirmationId,
          projectName: source.project.name,
          projectDirectory: source.directoryPath,
          contents: contents.map(({ relativePath, sizeBytes }) => ({ relativePath, sizeBytes })),
          expiresAt
        }
      };
    } catch (error) {
      return { kind: "unavailable", reason: errorMessage(error) };
    }
  }

  async confirmDelete(confirmationId: string, confirmed: boolean): Promise<ProjectDeleteResult> {
    if (typeof confirmationId !== "string" || !confirmationId.trim() || typeof confirmed !== "boolean") {
      return {
        kind: "failed",
        reason: "The project delete confirmation is invalid.",
        partial: false,
        stopUsingProject: false,
        catalogRetained: true
      };
    }
    const plan = this.deletePlans.get(confirmationId);
    this.deletePlans.delete(confirmationId);
    if (!plan) {
      return {
        kind: "failed",
        reason: "This delete plan is missing, expired, or already used.",
        partial: false,
        stopUsingProject: false,
        catalogRetained: true
      };
    }
    if (!confirmed) {
      return { kind: "cancelled" };
    }
    return this.projectStore.withProjectWriteLock(() => this.confirmDeletePlan(plan));
  }

  private async confirmDeletePlan(plan: DeletePlanState): Promise<ProjectDeleteResult> {
    const trashItem = this.trashItem;
    if (Date.now() > plan.expiresAt || !trashItem) {
      return this.failedDelete(plan, "The delete plan expired or Recycle Bin support is unavailable.", false);
    }

    return this.settingsStore.withProjectSettingsLock(plan.projectFilePath, async (settings) => {
      if (settings.status === "pending" || settings.status === "error") {
        return this.failedDelete(plan, "Resolve the project settings error before deleting this project.", false);
      }

      try {
        const authorized = await this.authorizeProjectPath(plan.projectFilePath);
        if (!authorized.catalogEntryPresent && !this.isActiveProject(plan.projectFilePath)) {
          throw new Error("This project is no longer in recent projects or open.");
        }
        await this.verifyDeletePlan(plan);
      } catch (error) {
        const unchanged = await this.deleteTargetStillMatches(plan).catch(() => false);
        if (!unchanged) {
          this.projectStore.closeIfCurrentPath(plan.projectFilePath);
        }
        return this.failedDelete(plan, errorMessage(error), false, !unchanged);
      }

      try {
        await trashItem(plan.directoryPath);
      } catch (error) {
        const unchanged = await this.deleteTargetStillMatches(plan).catch(() => false);
        const stopUsingProject = !unchanged;
        if (stopUsingProject) {
          this.projectStore.closeIfCurrentPath(plan.projectFilePath);
        }
        return this.failedDelete(
          plan,
          `Recycle Bin move failed: ${errorMessage(error)}${unchanged ? "" : " The folder may have changed; normal project use is stopped."}`,
          !unchanged,
          stopUsingProject
        );
      }

      if (await pathExists(plan.directoryPath)) {
        const unchanged = await this.deleteTargetStillMatches(plan).catch(() => false);
        const stopUsingProject = !unchanged;
        if (stopUsingProject) {
          this.projectStore.closeIfCurrentPath(plan.projectFilePath);
        }
        return this.failedDelete(
          plan,
          "The Recycle Bin call returned, but the project folder is still present. No successful deletion is reported.",
          !unchanged,
          stopUsingProject
        );
      }

      this.projectStore.closeIfCurrentPath(plan.projectFilePath);
      const warnings: string[] = [];
      try {
        await this.onDeleted?.(plan.record.projectId, plan.projectFilePath);
      } catch (error) {
        warnings.push(`The folder moved to the Recycle Bin, but Copilot session cleanup failed: ${errorMessage(error)}`);
      }
      try {
        await this.removeOwnershipRecord(plan.record);
      } catch {
        warnings.push("The folder moved to the Recycle Bin, but its ownership record could not be removed.");
      }

      let catalogRemoved = true;
      if (plan.catalogEntryPresent) {
        const removal = await this.recentProjects.remove(plan.projectFilePath);
        if (removal.error) {
          catalogRemoved = false;
          warnings.push("The folder moved to the Recycle Bin, but the recent-project entry could not be removed.");
        }
      }
      return {
        kind: "deleted",
        projectDirectory: plan.directoryPath,
        catalogRemoved,
        warnings
      };
    });
  }

  async prepareMigration(projectFilePath: string): Promise<PrepareProjectMigrationResult> {
    try {
      await this.authorizeProjectPath(projectFilePath);
      const source = await captureSource(projectFilePath);
      const parent = await inspectPathComponents(path.dirname(source.directoryPath), "directory");
      const destinationPath = path.join(parent.path, `${folderName(source.project.name)}-${randomUUID()}`);
      this.assertSafeTarget(destinationPath);
      if (isWithin(source.directoryPath, destinationPath) || isWithin(destinationPath, source.directoryPath)) {
        throw new Error("The migrated project must use a separate sibling folder.");
      }
      const confirmationId = randomUUID();
      this.migrationPlans.set(confirmationId, {
        source,
        destinationParent: parent.path,
        destinationParentAndAncestors: parent.components,
        destinationPath,
        expiresAt: Date.now() + planLifetimeMs
      });
      return {
        kind: "ready",
        confirmationId,
        sourceDirectory: source.directoryPath,
        destinationDirectory: destinationPath,
        projectName: source.project.name,
        copiedFiles: [...source.layout.files.keys(), ...source.assets.map((asset) => asset.uri)],
        expiresAt: Date.now() + planLifetimeMs
      };
    } catch (error) {
      return { kind: "unavailable", reason: errorMessage(error) };
    }
  }

  async confirmMigration(confirmationId: string, confirmed: boolean): Promise<ProjectMigrationResult> {
    const plan = this.migrationPlans.get(confirmationId);
    this.migrationPlans.delete(confirmationId);
    if (!plan) {
      return {
        kind: "failed",
        destinationDirectory: "",
        reason: "This migration plan is missing, expired, or already used.",
        ownershipRegistered: false
      };
    }
    if (!confirmed) {
      return { kind: "cancelled" };
    }
    return this.projectStore.withProjectWriteLock(() => this.migrateWithPlan(plan));
  }

  private async migrateWithPlan(plan: MigrationPlanState): Promise<ProjectMigrationResult> {
    if (Date.now() > plan.expiresAt) {
      return {
        kind: "failed",
        destinationDirectory: plan.destinationPath,
        reason: "The migration plan expired. The source project was not changed.",
        ownershipRegistered: false
      };
    }

    let destinationCreated = false;
    try {
      const authorized = await this.authorizeProjectPath(plan.source.projectFilePath);
      if (!authorized.catalogEntryPresent && !this.isActiveProject(plan.source.projectFilePath)) {
        throw new Error("This project is no longer in recent projects or open.");
      }
      await verifySourceSnapshot(plan.source);
      await assertPathIdentities(plan.destinationParentAndAncestors);
      this.assertSafeTarget(plan.destinationPath);
      await mkdir(plan.destinationPath, { recursive: false });
      destinationCreated = true;

      const createdDirectories = new Map<string, PathIdentity[]>();
      const destinationIdentity = await inspectPathComponents(plan.destinationPath, "directory");
      createdDirectories.set(normalizePath(destinationIdentity.path), destinationIdentity.components);
      await assertPathIdentities(destinationIdentity.components);
      for (const [relativePath, bytes] of plan.source.layout.files) {
        const components = await ensureMigrationAssetDirectories(plan.destinationPath, relativePath, createdDirectories);
        await assertPathIdentities(components);
        await writeExclusive(path.join(plan.destinationPath, ...relativePath.split("/")), bytes);
      }
      const sourceFiles = new Map(projectReferenceFiles(plan.source.project).map((file) => [file.uri, file]));
      for (const asset of plan.source.assets) {
        const destination = path.join(plan.destinationPath, ...asset.uri.split("/"));
        const parentDirectories = await ensureMigrationAssetDirectories(plan.destinationPath, asset.uri, createdDirectories);
        await assertPathIdentities(parentDirectories);
        const sourceAssetPath = path.join(plan.source.directoryPath, ...asset.uri.split("/"));
        const sourceAssetIdentity = await inspectPathComponents(sourceAssetPath, "file");
        if (sourceAssetIdentity.final.device !== asset.device ||
            sourceAssetIdentity.final.inode !== asset.inode) {
          throw new Error(`The source reference "${asset.uri}" identity changed before copying.`);
        }
        await assertProjectReferenceFile(sourceAssetIdentity.path, sourceFiles.get(asset.uri)!);
        await copyFile(sourceAssetIdentity.path, destination, fsConstants.COPYFILE_EXCL);
        const copiedIdentity = await inspectPathComponents(destination, "file");
        const copiedHash = await hashFile(copiedIdentity.path);
        if (copiedHash.sha256 !== asset.sha256 || copiedHash.sizeBytes !== asset.sizeBytes) {
          throw new Error(`The copied reference "${asset.uri}" did not match the source snapshot.`);
        }
        const sourceAfterCopy = await inspectPathComponents(sourceAssetPath, "file");
        if (sourceAfterCopy.final.device !== asset.device || sourceAfterCopy.final.inode !== asset.inode ||
            (await hashFile(sourceAfterCopy.path)).sha256 !== asset.sha256) {
          throw new Error(`The source reference "${asset.uri}" changed while copying.`);
        }
      }

      const copied = await readProject(path.join(plan.destinationPath, "demo.yaml"));
      if (copied.projectSha256 !== plan.source.projectSha256 ||
          JSON.stringify(copied.project) !== JSON.stringify(plan.source.project)) {
        throw new Error("The copied project did not match the validated source.");
      }
      await validateProjectFiles(copied.project, copied.directoryPath);
      await verifySourceSnapshot(plan.source);
      await this.settingsStore.copyForProjectMigration(
        plan.source.projectFilePath,
        path.join(plan.destinationPath, "demo.yaml")
      );
      await this.registerOwnership(plan.destinationPath, copied.project.id);
      return {
        kind: "migrated",
        projectFilePath: path.join(plan.destinationPath, "demo.yaml"),
        destinationDirectory: plan.destinationPath,
        project: copied.project,
        warnings: []
      };
    } catch (error) {
      return {
        kind: "failed",
        destinationDirectory: destinationCreated ? plan.destinationPath : "",
        reason: `${errorMessage(error)} The source was not changed, and the copy has no confirmed ownership record.`,
        ownershipRegistered: false
      };
    }
  }

  private async authorizeProjectPath(projectFilePath: string): Promise<{ catalogEntryPresent: boolean }> {
    if (typeof projectFilePath !== "string" || !path.isAbsolute(projectFilePath) ||
        path.basename(projectFilePath).toLowerCase() !== "demo.yaml") {
      throw new Error("Choose a project from the recent list or the open project.");
    }
    const entry = await this.recentProjects.find(projectFilePath);
    if (!entry && !this.isActiveProject(projectFilePath)) {
      throw new Error("This project is no longer in recent projects or open.");
    }
    return { catalogEntryPresent: entry !== null };
  }

  private isActiveProject(projectFilePath: string): boolean {
    if (!this.projectStore.hasOpenProject()) {
      return false;
    }
    return samePath(
      this.projectStore.getOpenProjectContext().filePath,
      projectFilePath
    );
  }

  private async findOwnershipRecord(directoryPath: string): Promise<OwnershipRecord | null> {
    const entries = await this.readOwnershipRegistry();
    return entries.find((entry) => samePath(entry.canonicalPath, directoryPath)) ?? null;
  }

  private async registerOwnership(
    directoryPath: string,
    projectId: string,
    managed = false,
  ): Promise<void> {
    await this.serializeOwnership(async () => {
      await ensureRegularDirectory(path.dirname(this.registryPath));
      const folder = await inspectPathComponents(directoryPath, "directory");
      assertStrongIdentity(folder.final);
      if (!managed) this.assertSafeTarget(folder.path);
      else if (!isWithin(path.dirname(this.registryPath), folder.path)) {
        throw new Error("The managed Project is outside the app data folder.");
      }
      const source = await readProject(path.join(folder.path, "demo.yaml"));
      if (source.project.id !== projectId) {
        throw new Error("The project ID changed before ownership was recorded.");
      }
      await collectOwnedContents(folder.path, source.project, false);
      const record: OwnershipRecord = {
        canonicalPath: folder.path,
        projectId,
        creationToken: randomUUID(),
        device: folder.final.device,
        inode: folder.final.inode
      };
      const entries = await this.readOwnershipRegistry();
      if (entries.some((entry) => samePath(entry.canonicalPath, folder.path))) {
        throw new Error("This project folder already has an ownership record.");
      }

      await writeExclusive(
        path.join(folder.path, ownershipFileName),
        serializeOwnershipRecord(record)
      );
      await this.writeOwnershipRegistry([...entries, record]);
    });
  }

  private async removeOwnershipRecord(record: OwnershipRecord): Promise<void> {
    await this.serializeOwnership(async () => {
      const entries = await this.readOwnershipRegistry();
      const next = entries.filter((entry) =>
        !(samePath(entry.canonicalPath, record.canonicalPath) &&
          entry.creationToken === record.creationToken)
      );
      if (next.length !== entries.length) {
        await this.writeOwnershipRegistry(next);
      }
    });
  }

  private async readOwnershipRegistry(): Promise<OwnershipRecord[]> {
    try {
      const info = await lstat(this.registryPath);
      if (!info.isFile() || info.isSymbolicLink()) {
        throw new Error("The ownership registry must be a regular file.");
      }
      return parseOwnershipDocument(await readFile(this.registryPath, "utf8")).entries;
    } catch (error) {
      if (errorCode(error) === "ENOENT") {
        return [];
      }
      throw new Error(`The project ownership registry is unreadable: ${errorMessage(error)}`);
    }
  }

  private async writeOwnershipRegistry(entries: OwnershipRecord[]): Promise<void> {
    const document: OwnershipDocument = { schemaVersion: 1, entries };
    const bytes = Buffer.from(`${JSON.stringify(document, null, 2)}\n`, "utf8");
    const temporaryPath = path.join(
      path.dirname(this.registryPath),
      `.${path.basename(this.registryPath)}.${randomUUID()}.tmp`
    );
    let handle: FileHandle | undefined;
    let committed = false;
    try {
      handle = await open(temporaryPath, "wx", 0o600);
      await handle.writeFile(bytes);
      await handle.sync();
      await handle.close();
      handle = undefined;

      const written = await readFile(temporaryPath);
      if (JSON.stringify(parseOwnershipDocument(written.toString("utf8"))) !== JSON.stringify(document)) {
        throw new Error("The temporary ownership registry did not match the validated data.");
      }
      try {
        await replaceOwnershipFile(this.renameOwnershipFile, temporaryPath, this.registryPath);
      } catch (error) {
        const current = await readFile(this.registryPath).catch(() => Buffer.alloc(0));
        if (!current.equals(bytes)) {
          throw error;
        }
      }
      committed = true;
    } finally {
      await handle?.close().catch(() => undefined);
      if (!committed) {
        await rm(temporaryPath, { force: true }).catch(() => undefined);
      }
    }
  }

  private async verifyDeletePlan(plan: DeletePlanState): Promise<void> {
    this.assertSafeTarget(plan.directoryPath);
    const currentFolder = await inspectPathComponents(plan.directoryPath, "directory");
    assertPathIdentityListsEqual(plan.directoryAndAncestors, currentFolder.components);
    if (!samePath(currentFolder.path, plan.directoryPath) ||
        currentFolder.final.device !== plan.record.device ||
        currentFolder.final.inode !== plan.record.inode) {
      throw new Error("The confirmed project folder identity changed.");
    }

    const currentRecord = await this.findOwnershipRecord(plan.directoryPath);
    if (!currentRecord || !sameOwnershipRecord(currentRecord, plan.record)) {
      throw new Error("The project ownership record changed after confirmation.");
    }
    await verifyOwnerMarker(plan.directoryPath, plan.record);
    const source = await readProject(plan.projectFilePath);
    if (source.project.id !== plan.record.projectId) {
      throw new Error("The project ID changed after confirmation.");
    }
    const contents = await collectOwnedContents(plan.directoryPath, source.project, true,
      this.projectStore.getRetainedReferenceFiles(plan.projectFilePath));
    assertContentListsEqual(plan.contents, contents);
  }

  private async deleteTargetStillMatches(plan: DeletePlanState): Promise<boolean> {
    if (!(await pathExists(plan.directoryPath))) {
      return false;
    }
    await this.verifyDeletePlan(plan);
    return true;
  }

  private failedDelete(
    plan: DeletePlanState,
    reason: string,
    partial: boolean,
    stopUsingProject = false
  ): ProjectDeleteResult {
    return {
      kind: "failed",
      projectDirectory: plan.directoryPath,
      reason,
      partial,
      stopUsingProject,
      catalogRetained: true
    };
  }

  private assertSafeTarget(directoryPath: string): void {
    const target = normalizePath(directoryPath);
    const root = path.parse(target).root;
    if (samePath(target, root)) {
      throw new Error("A drive or share root cannot be a project target.");
    }
    for (const protectedRoot of this.protectedRoots) {
      if (samePath(target, protectedRoot) || isWithin(target, protectedRoot)) {
        throw new Error("A protected folder or one of its parent folders cannot be a project target.");
      }
    }
    for (const protectedSubtree of this.protectedSubtrees) {
      if (samePath(target, protectedSubtree) || isWithin(protectedSubtree, target)) {
        throw new Error("A project inside a protected workspace cannot be deleted.");
      }
    }
  }

  private serializeOwnership<T>(action: () => Promise<T>): Promise<T> {
    const result = this.ownershipQueue.then(action, action);
    this.ownershipQueue = result.then(() => undefined, () => undefined);
    return result;
  }
}

async function readProject(projectFilePath: string): Promise<SourceSnapshot> {
  const file = await inspectPathComponents(projectFilePath, "file");
  if (path.basename(file.path).toLowerCase() !== "demo.yaml") {
    throw new Error("Open a project file named demo.yaml.");
  }
  const directoryPath = path.dirname(file.path);
  const layout = await readProjectLayout(directoryPath);
  const project = layout.project;
  await validateProjectFiles(project, directoryPath);
  const directory = await inspectPathComponents(directoryPath, "directory");
  return {
    projectFilePath: file.path,
    directoryPath: directory.path,
    project,
    projectSha256: layout.version,
    layout,
    directoryIdentity: directory.final,
    assets: await captureAssets(project, directory.path)
  };
}

async function captureSource(projectFilePath: string): Promise<SourceSnapshot> {
  return readProject(projectFilePath);
}

async function captureAssets(project: DemoProject, directoryPath: string): Promise<SourceAsset[]> {
  const uniqueUris = new Map(projectReferenceFiles(project).map((file) => [file.uri, file]));

  const assets: SourceAsset[] = [];
  for (const [uri, file] of uniqueUris) {
    const filePath = path.join(directoryPath, ...uri.split("/"));
    const identity = await inspectPathComponents(filePath, "file");
    await assertProjectReferenceFile(identity.path, file);
    const bytesHash = await hashFile(identity.path);
    const verifiedIdentity = await inspectPathComponents(identity.path, "file");
    if (verifiedIdentity.final.device !== identity.final.device ||
        verifiedIdentity.final.inode !== identity.final.inode) {
      throw new Error(`The source reference "${uri}" changed while it was read.`);
    }
    assets.push({
      uri,
      sha256: bytesHash.sha256,
      sizeBytes: bytesHash.sizeBytes,
      device: verifiedIdentity.final.device,
      inode: verifiedIdentity.final.inode
    });
  }
  return assets;
}

async function verifySourceSnapshot(expected: SourceSnapshot): Promise<void> {
  const current = await captureSource(expected.projectFilePath);
  if (!samePath(current.directoryPath, expected.directoryPath) ||
      current.projectSha256 !== expected.projectSha256 ||
      current.directoryIdentity.device !== expected.directoryIdentity.device ||
      current.directoryIdentity.inode !== expected.directoryIdentity.inode ||
      current.assets.length !== expected.assets.length) {
    throw new Error("The source project changed after the migration plan was made.");
  }
  for (const [index, asset] of current.assets.entries()) {
    const previous = expected.assets[index];
    if (!previous || asset.uri !== previous.uri || asset.sha256 !== previous.sha256 ||
        asset.sizeBytes !== previous.sizeBytes || asset.device !== previous.device ||
        asset.inode !== previous.inode) {
      throw new Error("A source reference changed after the migration plan was made.");
    }
  }
}

async function collectOwnedContents(
  directoryPath: string,
  project: DemoProject,
  requireMarker = true,
  retained: ProjectReferenceFile[] = []
): Promise<ContentIdentity[]> {
  const rootEntries = await readdir(directoryPath);
  const layout = await readProjectLayout(directoryPath);
  const contents: ContentIdentity[] = [];
  const allowedRootEntries = new Set(["demo.yaml", ownershipFileName, "references"]);
  if (layout.layoutVersion === 2) {
    if (rootEntries.includes("editions")) {
      const editionsRoot = path.join(directoryPath, "editions");
      const expectedIds = new Set(layout.project.editions.map((edition) => edition.id));
      const directories = await readdir(editionsRoot);
      if (directories.some((id) => !expectedIds.has(id))) {
        throw new Error("The project contains an unindexed edition folder.");
      }
      for (const relativePath of ["editions", ...directories.map((id) => `editions/${id}`)]) {
        const identity = await inspectPathComponents(path.join(directoryPath, ...relativePath.split("/")), "directory");
        contents.push({
          relativePath: `${relativePath}/`, sizeBytes: 0, sha256: "",
          device: identity.final.device, inode: identity.final.inode
        });
      }
    }
    allowedRootEntries.add("editions");
    allowedRootEntries.add(".demo-creator");
  }
  if (rootEntries.some((entry) => !allowedRootEntries.has(entry)) ||
      !rootEntries.includes("demo.yaml") || (requireMarker && !rootEntries.includes(ownershipFileName))) {
    throw new Error("The project folder contains unexpected files or directories.");
  }

  contents.push(await inspectContent(path.join(directoryPath, "demo.yaml"), "demo.yaml"));
  if (layout.layoutVersion === 2) {
    for (const relativePath of layout.files.keys()) {
      if (relativePath !== "demo.yaml") {
        contents.push(await inspectContent(path.join(directoryPath, ...relativePath.split("/")), relativePath));
      }
    }
    if (rootEntries.includes(".demo-creator")) {
      const identity = await inspectPathComponents(path.join(directoryPath, ".demo-creator"), "directory");
      if ((await readdir(path.join(directoryPath, ".demo-creator"))).length > 0) {
        throw new Error("Complete project recovery before deleting this folder.");
      }
      contents.push({
        relativePath: ".demo-creator/", sizeBytes: 0, sha256: "",
        device: identity.final.device, inode: identity.final.inode
      });
    }
  }
  if (rootEntries.includes(ownershipFileName)) {
    contents.push(await inspectContent(
      path.join(directoryPath, ownershipFileName),
      ownershipFileName
    ));
  }

  const projectFiles = projectReferenceFiles(project);
  const assetKinds = new Map([...retained, ...projectFiles].map((file) => [file.uri, file]));

  const referencesDirectory = path.join(directoryPath, "references");
  if (rootEntries.includes("references")) {
    const referenceDirectoryIdentity = await inspectPathComponents(referencesDirectory, "directory");
    const expectedPaths = new Set(projectFiles.map((file) => file.uri));
    const foundPaths = new Set<string>();
    await walkReferences(referencesDirectory, "references", assetKinds, foundPaths, contents);
    for (const uri of expectedPaths) {
      if (!foundPaths.has(uri)) {
        throw new Error(`Project reference "${uri}" is missing from the owned folder.`);
      }
    }
    if (referenceDirectoryIdentity.final.kind !== "directory") {
      throw new Error("The project references path is not a regular folder.");
    }
  } else if (assetKinds.size > 0) {
    throw new Error("The project references folder is missing.");
  }
  return contents.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
}

async function walkReferences(
  directory: string,
  relativeDirectory: string,
  assetKinds: Map<string, ProjectReferenceFile>,
  foundPaths: Set<string>,
  contents: ContentIdentity[]
): Promise<number> {
  const entries = await readdir(directory, { withFileTypes: true });
  let fileCount = 0;
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    const relativePath = `${relativeDirectory}/${entry.name}`;
    if (entry.isSymbolicLink()) {
      throw new Error(`The project folder contains a symbolic link at "${relativePath}".`);
    }
    if (entry.isDirectory()) {
      const identity = await inspectPathComponents(fullPath, "directory");
      contents.push({
        relativePath: `${relativePath}/`,
        sizeBytes: 0,
        sha256: "",
        device: identity.final.device,
        inode: identity.final.inode
      });
      if (await walkReferences(fullPath, relativePath, assetKinds, foundPaths, contents) === 0) {
        throw new Error(`The project folder contains an empty directory at "${relativePath}".`);
      }
      continue;
    }
    if (!entry.isFile()) {
      throw new Error(`The project folder contains an unexpected file at "${relativePath}".`);
    }
    if (foundPaths.has(relativePath)) {
      throw new Error(`The project folder contains a duplicate asset path "${relativePath}".`);
    }
    foundPaths.add(relativePath);
    const file = assetKinds.get(relativePath);
    const fallbackKind = mediaKindFromPath(relativePath);
    if (!file && !fallbackKind) {
      throw new Error(`The project folder contains unsupported media at "${relativePath}".`);
    }
    await assertProjectReferenceFile(fullPath, file ?? { uri: relativePath, kind: fallbackKind! });
    contents.push(await inspectContent(fullPath, relativePath));
    fileCount += 1;
  }
  return fileCount;
}

function mediaKindFromPath(filePath: string): "screenshot" | "walkthroughVideo" | null {
  const fileExtension = extension(filePath);
  if ([".png", ".jpg", ".jpeg", ".webp", ".svg"].includes(fileExtension)) {
    return "screenshot";
  }
  if ([".mp4", ".webm"].includes(fileExtension)) {
    return "walkthroughVideo";
  }
  return null;
}

async function inspectContent(filePath: string, relativePath: string): Promise<ContentIdentity> {
  const identity = await inspectPathComponents(filePath, "file");
  const hashed = await hashFile(identity.path);
  return {
    relativePath,
    sizeBytes: hashed.sizeBytes,
    sha256: hashed.sha256,
    device: identity.final.device,
    inode: identity.final.inode
  };
}

async function verifyOwnerMarker(directoryPath: string, expected: OwnershipRecord): Promise<void> {
  const markerPath = path.join(directoryPath, ownershipFileName);
  await inspectPathComponents(markerPath, "file");
  const marker = parseOwnershipMarker(await readFile(markerPath, "utf8"));
  if (!sameOwnershipRecord(marker, expected)) {
    throw new Error("The project ownership marker does not match the registry.");
  }
}

async function inspectPathComponents(
  targetPath: string,
  expectedType: "directory" | "file"
): Promise<{ path: string; components: PathIdentity[]; final: PathIdentity }> {
  if (typeof targetPath !== "string" || !path.isAbsolute(targetPath)) {
    throw new Error("A canonical absolute path is required.");
  }
  const absolutePath = path.normalize(path.resolve(targetPath));
  const parsed = path.parse(absolutePath);
  const paths = [parsed.root];
  let current = parsed.root;
  for (const part of absolutePath.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    paths.push(current);
  }

  const components: PathIdentity[] = [];
  for (const [index, componentPath] of paths.entries()) {
    const info = await lstat(componentPath, { bigint: true });
    if (info.isSymbolicLink()) {
      throw new Error(`The path contains a symbolic link: "${componentPath}".`);
    }
    const final = index === paths.length - 1;
    if (!final && !info.isDirectory()) {
      throw new Error(`A path component is not a regular folder: "${componentPath}".`);
    }
    if (final && expectedType === "directory" && !info.isDirectory()) {
      throw new Error("The project target must be a regular folder.");
    }
    if (final && expectedType === "file" && !info.isFile()) {
      throw new Error("The project file must be a regular file.");
    }
    components.push({
      path: componentPath,
      kind: info.isDirectory() ? "directory" : "file",
      device: info.dev.toString(),
      inode: info.ino.toString()
    });
  }

  const canonicalPath = await realpath(absolutePath);
  if (!samePath(canonicalPath, absolutePath)) {
    throw new Error("The project path resolves through a link or alias.");
  }
  return { path: canonicalPath, components, final: components[components.length - 1]! };
}

async function assertPathIdentities(expected: PathIdentity[]): Promise<void> {
  const current = await inspectPathComponents(
    expected[expected.length - 1]!.path,
    expected[expected.length - 1]!.kind
  );
  assertPathIdentityListsEqual(expected, current.components);
}

async function ensureRegularDirectory(directory: string): Promise<void> {
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error(`The storage folder is not a regular directory: "${directory}".`);
  }
}

async function writeExclusive(filePath: string, bytes: Buffer): Promise<void> {
  const handle = await open(filePath, "wx", 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function ensureMigrationAssetDirectories(
  root: string,
  uri: string,
  createdDirectories: Map<string, PathIdentity[]>
): Promise<PathIdentity[]> {
  let current = root;
  for (const part of uri.split("/").slice(0, -1)) {
    current = path.join(current, part);
    const key = normalizePath(current);
    const known = createdDirectories.get(key);
    if (known) {
      await assertPathIdentities(known);
      continue;
    }
    await mkdir(current, { recursive: false });
    const identity = await inspectPathComponents(current, "directory");
    createdDirectories.set(key, identity.components);
  }
  return createdDirectories.get(normalizePath(current))!;
}

async function replaceOwnershipFile(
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

function parseOwnershipDocument(source: string): OwnershipDocument {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    throw new Error("The ownership registry contains invalid JSON.");
  }
  if (!isRecord(value) || !hasExactKeys(value, ["schemaVersion", "entries"]) ||
      value.schemaVersion !== 1 || !Array.isArray(value.entries)) {
    throw new Error("The ownership registry has an unsupported or invalid format.");
  }
  const entries = value.entries.map(parseOwnershipRecord);
  const paths = entries.map((entry) => normalizePath(entry.canonicalPath));
  if (new Set(paths).size !== paths.length) {
    throw new Error("The ownership registry contains duplicate folder paths.");
  }
  return { schemaVersion: 1, entries };
}

function parseOwnershipRecord(value: unknown): OwnershipRecord {
  if (!isRecord(value) || !hasExactKeys(value, [
    "canonicalPath", "projectId", "creationToken", "device", "inode"
  ]) || typeof value.canonicalPath !== "string" || !path.isAbsolute(value.canonicalPath) ||
      typeof value.projectId !== "string" || !value.projectId.trim() ||
      typeof value.creationToken !== "string" || !value.creationToken.trim() ||
      typeof value.device !== "string" || typeof value.inode !== "string") {
    throw new Error("A project ownership record is invalid.");
  }
  return {
    canonicalPath: path.normalize(path.resolve(value.canonicalPath)),
    projectId: value.projectId,
    creationToken: value.creationToken,
    device: value.device,
    inode: value.inode
  };
}

function parseOwnershipMarker(source: string): OwnershipRecord {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    throw new Error("The project ownership marker contains invalid JSON.");
  }
  if (!isRecord(value) || !hasExactKeys(value, [
    "schemaVersion", "canonicalPath", "projectId", "creationToken", "device", "inode"
  ]) || value.schemaVersion !== 1) {
    throw new Error("The project ownership marker has an unsupported or invalid format.");
  }
  const { schemaVersion: _schemaVersion, ...record } = value;
  return parseOwnershipRecord(record);
}

function serializeOwnershipRecord(record: OwnershipRecord): Buffer {
  return Buffer.from(`${JSON.stringify({ schemaVersion: 1, ...record }, null, 2)}\n`, "utf8");
}

function sameOwnershipRecord(left: OwnershipRecord, right: OwnershipRecord): boolean {
  return samePath(left.canonicalPath, right.canonicalPath) &&
    left.projectId === right.projectId &&
    left.creationToken === right.creationToken &&
    left.device === right.device &&
    left.inode === right.inode;
}

function assertPathIdentityListsEqual(expected: PathIdentity[], current: PathIdentity[]): void {
  if (expected.length !== current.length || expected.some((identity, index) => {
    const next = current[index];
    return !next || !samePath(identity.path, next.path) || identity.kind !== next.kind ||
      identity.device !== next.device || identity.inode !== next.inode;
  })) {
    throw new Error("A project path component changed after confirmation.");
  }
}

function assertContentListsEqual(expected: ContentIdentity[], current: ContentIdentity[]): void {
  if (expected.length !== current.length || expected.some((entry, index) => {
    const next = current[index];
    return !next || entry.relativePath !== next.relativePath ||
      entry.sizeBytes !== next.sizeBytes || entry.sha256 !== next.sha256 ||
      entry.device !== next.device || entry.inode !== next.inode;
  })) {
    throw new Error("The project contents changed after confirmation.");
  }
}

function assertStrongIdentity(identity: PathIdentity): void {
  if (identity.kind !== "directory" || identity.device === "0" || identity.inode === "0") {
    throw new Error("This platform cannot prove the project folder identity. Delete is disabled.");
  }
}

function folderName(name: string): string {
  const safe = name.trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/[. ]+$/g, "")
    .slice(0, 80);
  return safe || "Project";
}

function sameCreatedProject(actual: DemoProject, requested: DemoProject): boolean {
  const { editions: requestedEditions, ...requestedMetadata } = requested;
  const { editions: actualEditions, ...actualMetadata } = actual;
  const { defaultEditionId: actualDefaultId, ...actualBase } = actualMetadata;
  const { defaultEditionId: requestedDefaultId, ...requestedBase } = requestedMetadata;
  if (JSON.stringify(actualBase) !== JSON.stringify(requestedBase) ||
      (requestedDefaultId !== undefined && actualDefaultId !== requestedDefaultId)) return false;
  if (requestedEditions.length) return JSON.stringify(actualEditions) === JSON.stringify(requestedEditions);
  if (actualEditions.length !== 1) return false;
  const edition = actualEditions[0]!;
  return edition.name === "Default" &&
    edition.reviewState === "draft" &&
    edition.referenceIds.length === 0 &&
    edition.story.cues.length === 0 &&
    actualDefaultId === edition.id;
}

function normalizePath(filePath: string): string {
  const normalized = path.normalize(path.resolve(filePath));
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function samePath(left: string, right: string): boolean {
  return normalizePath(left) === normalizePath(right);
}

function isWithin(parent: string, child: string): boolean {
  const relativePath = path.relative(parent, child);
  return relativePath !== "" && relativePath !== ".." &&
    !relativePath.startsWith(`..${path.sep}`) && !path.isAbsolute(relativePath);
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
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

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await lstat(filePath);
    return true;
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return false;
    }
    throw error;
  }
}

async function hashFile(filePath: string): Promise<{ sha256: string; sizeBytes: number }> {
  const digest = createHash("sha256");
  let sizeBytes = 0;
  for await (const chunk of createReadStream(filePath)) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    digest.update(bytes);
    sizeBytes += bytes.length;
  }
  return { sha256: digest.digest("hex"), sizeBytes };
}
