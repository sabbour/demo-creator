import { randomUUID, createHash } from "node:crypto";
import {
  copyFile,
  lstat,
  link,
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  rm,
  unlink
} from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import type {
  DemoProject,
  DemoReference,
  ProjectPackDependency,
  ReferenceKind,
} from "../shared/model.js";
import {
  extension,
  isProjectReferencePath,
  parseProjectYaml,
  projectPackDependencySchema,
  referenceSchema,
  stringifyProjectYaml,
  validateProject
} from "../shared/validation.js";
import { assertMediaFile, readMedia } from "./safe-media.js";
import { assertProjectReferenceFile, projectReferenceFiles, type ProjectReferenceFile } from "./project-reference-files.js";
import type { LayoutMigrationPlan, LayoutMigrationResult } from "../shared/project-ipc.js";
import { encodePhysicalProject, readProjectLayout } from "./project-layout.js";
import { commitProjectTransaction, recoverProjectTransaction, stageProjectTransaction, withProjectDiskLock } from "./project-transaction.js";

export interface ProjectSnapshot {
  project: DemoProject;
  version: string;
  layoutVersion?: 1 | 2;
}

export interface SaveResult {
  version: string;
  warnings: string[];
}

export interface OpenProjectContext {
  filePath: string;
  project: DemoProject;
  version: string;
}

interface OpenProjectState {
  filePath: string;
  directory: string;
  snapshot: ProjectSnapshot;
}

export type ProjectStoreChange =
  | { kind: "opened"; context: OpenProjectContext }
  | { kind: "saved"; context: OpenProjectContext; packDependenciesChanged?: true }
  | { kind: "closed" };

export class ExternalProjectEditError extends Error {
  constructor() {
    super("This project changed outside Demo Creator. Reload it before you save.");
    this.name = "ExternalProjectEditError";
  }
}

export class ProjectStore {
  private current: OpenProjectState | undefined;
  private saveQueue: Promise<void> = Promise.resolve();
  private readonly changeListeners = new Set<(change: ProjectStoreChange) => void>();
  private retainedProjects: (() => DemoProject[]) | undefined;
  private readonly stagedReferenceFiles = new Map<string, ProjectReferenceFile[]>();
  private layoutMigration: {
    plan: LayoutMigrationPlan;
    transactionId: string;
    version: string;
    assetsHash: string;
    filePath: string;
  } | undefined;

  constructor(
    private readonly renameFile: typeof rename = rename,
    private readonly unlinkFile: typeof unlink = unlink,
    private readonly copyMediaFile: typeof copyFile = copyFile
  ) {}

  async create(
    directory: string,
    value: unknown,
    layoutVersion: 1 | 2 = 1,
    options: { initialPackDependencies?: readonly ProjectPackDependency[] } = {},
  ): Promise<{ snapshot: ProjectSnapshot; warnings: string[] }> {
    let project = validateProject(value);
    if (project.schemaVersion === 3 &&
        !samePackDependencies(project.packDependencies, options.initialPackDependencies)) {
      throw new Error("Create a Project without Pack links, then add an exact accepted Pack version through the Project Pack API.");
    }
    if (project.editions.length === 0 && project.defaultEditionId === undefined) {
      const editionId = randomUUID();
      project = validateProject({
        ...project,
        defaultEditionId: editionId,
        editions: [{
          schemaVersion: 1,
          id: editionId,
          name: "Default",
          referenceIds: [],
          reviewState: "draft",
          story: { cues: [] }
        }]
      });
    }
    const canonicalDirectory = await realpath(directory);
    const directoryInfo = await lstat(canonicalDirectory);
    if (!directoryInfo.isDirectory()) {
      throw new Error("Choose a folder for the project.");
    }
    const filePath = path.join(canonicalDirectory, "demo.yaml");
    if (layoutVersion === 2) {
      return withProjectDiskLock(canonicalDirectory, async () => {
        await recoverProjectTransaction(canonicalDirectory, () => validateLayoutFiles(canonicalDirectory), this.renameFile);
        try {
          await lstat(filePath);
          throw new Error("The project file already exists.");
        } catch (error) {
          if (code(error) !== "ENOENT") throw error;
        }
        await validateProjectFiles(project, canonicalDirectory);
        const files = encodePhysicalProject(project);
        const transactionId = await stageProjectTransaction(canonicalDirectory, project.id, new Map(), files);
        const warnings = await commitProjectTransaction(canonicalDirectory, transactionId,
          () => validateLayoutFiles(canonicalDirectory), this.renameFile);
        const layout = await readProjectLayout(canonicalDirectory);
        const snapshot = { project: layout.project, version: layout.version, layoutVersion: layout.layoutVersion };
        this.current = { filePath, directory: canonicalDirectory, snapshot };
        this.publishChange("opened");
        return { snapshot: structuredClone(snapshot), warnings };
      });
    }
    const temporaryPath = siblingTempPath(filePath);
    const contents = Buffer.from(stringifyProjectYaml(project), "utf8");
    let linked = false;
    let warnings: string[] = [];

    try {
      await writeAndValidate(temporaryPath, contents, canonicalDirectory, project);
      await link(temporaryPath, filePath);
      linked = true;
      try {
        await unlink(temporaryPath);
      } catch {
        warnings = ["The project was saved, but Demo Creator could not remove its temporary sibling file."];
      }
    } finally {
      if (!linked) {
        await rm(temporaryPath, { force: true }).catch(() => undefined);
      }
    }

    const version = hash(contents);
    const snapshot = { project: structuredClone(project), version, layoutVersion: 1 as const };
    this.current = { filePath, directory: canonicalDirectory, snapshot };
    this.publishChange("opened");
    return { snapshot: structuredClone(snapshot), warnings };
  }

  async open(filePath: string): Promise<ProjectSnapshot> {
    if (path.basename(filePath).toLowerCase() !== "demo.yaml") {
      throw new Error("Open a project file named demo.yaml.");
    }
    const directory = await realpath(path.dirname(filePath));
    const canonicalFile = path.join(directory, path.basename(filePath));
    return withProjectDiskLock(directory, async () => {
      await recoverProjectTransaction(directory, () => validateLayoutFiles(directory), this.renameFile);
      const fileInfo = await lstat(canonicalFile);
      if (!fileInfo.isFile() || fileInfo.isSymbolicLink()) {
        throw new Error("The project file must be a regular file, not a link.");
      }
      const layout = await readProjectLayout(directory);
      await validateProjectFiles(layout.project, directory);
      const snapshot = { project: layout.project, version: layout.version, layoutVersion: layout.layoutVersion };
      this.current = { filePath: canonicalFile, directory, snapshot };
      this.publishChange("opened");
      return structuredClone(snapshot);
    });
  }

  async reload(): Promise<ProjectSnapshot> {
    const current = this.requireCurrent();
    return this.open(current.filePath);
  }

  async save(value: unknown, expectedVersion: string): Promise<SaveResult> {
    return this.serializeSave(async () => {
      const result = await this.saveUnlocked(value, expectedVersion);
      this.publishChange("saved");
      return result;
    });
  }

  async addPackDependency(
    value: unknown,
    expectedVersion: string
  ): Promise<{ snapshot: ProjectSnapshot; warnings: string[] }> {
    const dependency = projectPackDependencySchema.parse(value);
    return this.serializeSave(async () => {
      const current = this.requireCurrent();
      if (expectedVersion !== current.snapshot.version) throw new ExternalProjectEditError();
      const project = structuredClone(current.snapshot.project);
      if ((project.packDependencies ?? []).some((item) => item.packId === dependency.packId)) {
        throw new Error(`Project Pack "${dependency.packId}" is already linked. Remove it before adding another version.`);
      }
      const next: DemoProject = {
        ...project,
        schemaVersion: 3,
        packDependencies: [...(project.packDependencies ?? []), dependency]
      };
      const saved = await this.saveUnlocked(next, expectedVersion, true);
      this.publishChange("saved", true);
      return { snapshot: structuredClone(current.snapshot), warnings: saved.warnings };
    });
  }

  async removePackDependency(
    value: unknown,
    expectedVersion: string
  ): Promise<{ snapshot: ProjectSnapshot; warnings: string[] }> {
    const dependency = projectPackDependencySchema.parse(value);
    return this.serializeSave(async () => {
      const current = this.requireCurrent();
      if (expectedVersion !== current.snapshot.version) throw new ExternalProjectEditError();
      const project = structuredClone(current.snapshot.project);
      const remaining = (project.packDependencies ?? []).filter((item) =>
        item.packId !== dependency.packId ||
        item.version !== dependency.version ||
        item.contentHash !== dependency.contentHash);
      if (remaining.length === (project.packDependencies?.length ?? 0)) {
        throw new Error("That exact Project Pack link no longer exists. Reload the Project.");
      }
      const { schemaVersion: _schemaVersion, packDependencies: _packDependencies, ...base } = project;
      const next: DemoProject = remaining.length
        ? { ...base, schemaVersion: 3, packDependencies: remaining }
        : { ...base, schemaVersion: 1 };
      const saved = await this.saveUnlocked(next, expectedVersion, true);
      this.publishChange("saved", true);
      return { snapshot: structuredClone(current.snapshot), warnings: saved.warnings };
    });
  }

  onDidChange(listener: (change: ProjectStoreChange) => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  retainHistoryFiles(provider: () => DemoProject[]): void {
    this.retainedProjects = provider;
  }

  getRetainedReferenceFiles(projectFilePath: string): ProjectReferenceFile[] {
    if (!this.current || pathIdentity(this.current.filePath) !== pathIdentity(projectFilePath)) return [];
    const files = [
      ...(this.retainedProjects?.() ?? []).flatMap(projectReferenceFiles),
      ...[...this.stagedReferenceFiles.values()].flat()
    ];
    return structuredClone([...new Map(files.map((file) =>
      [mediaPathIdentity(this.current!.directory, file.uri), file])).values()]);
  }

  async registerStagedReferenceFiles(projectFilePath: string, value: DemoReference): Promise<void> {
    return this.serializeSave(async () => {
      const current = this.requireCurrent();
      if (pathIdentity(current.filePath) !== pathIdentity(projectFilePath)) {
        throw new Error("Staged reference files must belong to the open project.");
      }
      const { key, files } = stagedBinding(current.snapshot.project, value);
      for (const file of files) {
        const existing = [...this.stagedReferenceFiles.values()].flat().find((registered) =>
          mediaPathIdentity(current.directory, registered.uri) === mediaPathIdentity(current.directory, file.uri));
        if (existing && !sameReferenceFile(existing, file)) {
          throw new Error(`Staged reference "${file.uri}" already has a different byte identity.`);
        }
        await assertProjectReferenceFile(await resolveMediaPath(current.directory, file.uri), file);
      }
      this.stagedReferenceFiles.set(key, structuredClone(files));
    });
  }

  async retireStagedReferenceFiles(projectFilePath: string, value: DemoReference): Promise<void> {
    return this.serializeSave(async () => {
      const current = this.requireCurrent();
      if (pathIdentity(current.filePath) !== pathIdentity(projectFilePath)) {
        throw new Error("Staged reference files must belong to the open project.");
      }
      const { key, files } = stagedBinding(current.snapshot.project, value);
      if (!this.stagedReferenceFiles.has(key)) {
        throw new Error("This staged reference binding is not registered.");
      }
      await assertCurrentVersion(current);
      const pinned = new Set([
        ...[current.snapshot.project, ...(this.retainedProjects?.() ?? [])].flatMap(projectReferenceFiles),
        ...[...this.stagedReferenceFiles].filter(([binding]) => binding !== key).flatMap(([, files]) => files)
      ].map((file) => mediaPathIdentity(current.directory, file.uri)));
      const removable = files.filter((file) => !pinned.has(mediaPathIdentity(current.directory, file.uri)));
      for (const file of removable) {
        await assertProjectReferenceFile(await resolveMediaPath(current.directory, file.uri), file);
      }
      for (const file of removable) {
        await assertCurrentVersion(current);
        const filePath = await resolveMediaPath(current.directory, file.uri);
        await assertProjectReferenceFile(filePath, file);
        await this.unlinkFile(filePath);
      }
      this.stagedReferenceFiles.delete(key);
    });
  }

  withProjectWriteLock<T>(action: () => Promise<T>): Promise<T> {
    return this.serializeSave(action);
  }

  async importMedia(kind: "screenshot" | "walkthroughVideo", sourcePath: string): Promise<string> {
    const current = this.requireCurrent();
    await assertMediaFile(sourcePath, kind);
    const referencesDirectory = await ensureReferencesDirectory(current.directory);
    const fileExtension = extension(sourcePath);
    const destination = path.join(referencesDirectory, `${randomUUID()}${fileExtension}`);
    const uri = `references/${path.basename(destination)}`;
    try {
      await this.copyMediaFile(sourcePath, destination, fsConstants.COPYFILE_EXCL);
    } catch (error) {
      if (code(error) !== "EEXIST") {
        await rm(destination, { force: true }).catch(() => undefined);
      }
      throw new Error(`Could not copy the selected file: ${errorMessage(error)}`);
    }
    try {
      await assertMediaFile(destination, kind);
      if (!isProjectReferencePath(uri)) {
        throw new Error("The copied file path is not safe for this project.");
      }
      return uri;
    } catch (error) {
      await rm(destination, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  async preview(referenceId: string): Promise<{ mimeType: string; dataUrl: string }> {
    const current = this.requireCurrent();
    const reference = current.snapshot.project.references.find((item) => item.id === referenceId);
    if (!reference || reference.kind === "webPage" || reference.kind === "figma" || reference.kind === "document") {
      throw new Error("This reference has no local media preview.");
    }
    const filePath = await resolveMediaPath(current.directory, reference.uri);
    const media = await readMedia(filePath, reference.kind);
    return {
      mimeType: media.mimeType,
      dataUrl: `data:${media.mimeType};base64,${media.bytes.toString("base64")}`
    };
  }

  async openReference(referenceId: string): Promise<string> {
    const reference = this.requireCurrent().snapshot.project.references.find((item) => item.id === referenceId);
    if (!reference || (reference.kind !== "webPage" && reference.kind !== "figma")) {
      throw new Error("This reference is not an HTTP or HTTPS link.");
    }
    const url = new URL(reference.uri);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("Only HTTP and HTTPS links can open in a browser.");
    }
    return url.toString();
  }

  getSavedProject(): DemoProject {
    return structuredClone(this.requireCurrent().snapshot.project);
  }

  getOpenProjectContext(): OpenProjectContext {
    const current = this.requireCurrent();
    return {
      filePath: current.filePath,
      project: structuredClone(current.snapshot.project),
      version: current.snapshot.version
    };
  }

  async assertCurrentVersion(expectedVersion: string): Promise<void> {
    const current = this.requireCurrent();
    if (expectedVersion !== current.snapshot.version) {
      throw new ExternalProjectEditError();
    }
    await assertCurrentVersion(current);
  }

  hasOpenProject(): boolean {
    return this.current !== undefined;
  }

  closeIfCurrentPath(projectFilePath: string): void {
    const current = this.current;
    if (current && pathIdentity(current.filePath) === pathIdentity(projectFilePath)) {
      this.current = undefined;
      this.publishChange("closed");
    }
  }

  async prepareLayoutMigration(expectedVersion: string): Promise<LayoutMigrationPlan> {
    return this.serializeSave(async () => {
      const current = this.requireCurrent();
      return withProjectDiskLock(current.directory, async () => {
        await recoverProjectTransaction(current.directory, () => validateLayoutFiles(current.directory), this.renameFile);
        await this.assertCurrentVersion(expectedVersion);
        const source = await readProjectLayout(current.directory);
        if (source.layoutVersion !== 1) throw new Error("This project already uses physical edition folders.");
        await validateProjectFiles(source.project, current.directory);
        const assetsHash = await referenceBytesHash(source.project, current.directory);
        const files = encodePhysicalProject(source.project);
        const transactionId = await stageProjectTransaction(current.directory, source.project.id, source.files, files);
        await this.assertCurrentVersion(expectedVersion);
        const plan = {
          confirmationId: randomUUID(),
          projectName: source.project.name,
          editionCount: source.project.editions.length,
          expiresAt: Date.now() + 5 * 60 * 1000
        };
        this.layoutMigration = { plan, transactionId, version: expectedVersion, assetsHash, filePath: current.filePath };
        return structuredClone(plan);
      });
    });
  }

  async confirmLayoutMigration(confirmationId: string, confirmed: boolean): Promise<LayoutMigrationResult> {
    return this.serializeSave(async () => {
      const migration = this.layoutMigration;
      this.layoutMigration = undefined;
      if (!migration || migration.plan.confirmationId !== confirmationId) throw new Error("The layout migration plan is missing.");
      const current = this.requireCurrent();
      if (current.filePath !== migration.filePath) throw new Error("Reopen the source project and prepare migration again.");
      return withProjectDiskLock(current.directory, async () => {
        if (!confirmed || migration.plan.expiresAt < Date.now()) {
          await recoverProjectTransaction(current.directory, () => validateLayoutFiles(current.directory), this.renameFile);
          if (confirmed) throw new Error("The layout migration plan expired. Prepare it again.");
          return { kind: "cancelled" };
        }
        await this.assertCurrentVersion(migration.version);
        await validateProjectFiles(current.snapshot.project, current.directory);
        if (await referenceBytesHash(current.snapshot.project, current.directory) !== migration.assetsHash) {
          throw new Error("A source reference changed after the layout migration was prepared.");
        }
        const warnings = await commitProjectTransaction(current.directory, migration.transactionId,
          () => validateLayoutFiles(current.directory), this.renameFile);
        const layout = await readProjectLayout(current.directory);
        current.snapshot = { project: layout.project, version: layout.version, layoutVersion: layout.layoutVersion };
        this.publishChange("saved");
        return { kind: "migrated", snapshot: structuredClone(current.snapshot), warnings };
      });
    });
  }

  private async saveUnlocked(
    value: unknown,
    expectedVersion: string,
    allowPackDependencyChange = false
  ): Promise<SaveResult> {
    const current = this.requireCurrent();
    if (expectedVersion !== current.snapshot.version) {
      throw new ExternalProjectEditError();
    }
    const project = validateProject(value);
    if (!allowPackDependencyChange &&
        JSON.stringify(project.packDependencies ?? []) !==
          JSON.stringify(current.snapshot.project.packDependencies ?? [])) {
      throw new Error("Use the Project Pack action to add or remove a Pack link.");
    }
    await validateProjectFiles(project, current.directory);
    return withProjectDiskLock(current.directory, async () => {
      await recoverProjectTransaction(current.directory, () => validateLayoutFiles(current.directory), this.renameFile);
      await assertCurrentVersion(current);
      const source = await readProjectLayout(current.directory);
      if (source.layoutVersion === 2) {
        const files = encodePhysicalProject(project);
        const transactionId = await stageProjectTransaction(current.directory, project.id, source.files, files);
        await assertCurrentVersion(current);
        await validateProjectFiles(project, current.directory);
        const warnings = await commitProjectTransaction(current.directory, transactionId,
          () => validateLayoutFiles(current.directory), this.renameFile);
        const installed = await readProjectLayout(current.directory);
        current.snapshot = {
          project: installed.project,
          version: installed.version,
          layoutVersion: installed.layoutVersion
        };
        warnings.push(...await removeUnusedMedia(current.directory, source.project, project, this.unlinkFile, this.retainedProjects?.()));
        return { version: installed.version, warnings };
      }

      const oldProject = current.snapshot.project;
      const temporaryPath = siblingTempPath(current.filePath);
      let saved = false;
      try {
        await assertCurrentVersion(current);

        const contents = Buffer.from(stringifyProjectYaml(project), "utf8");
        await writeAndValidate(temporaryPath, contents, current.directory, project);
        await assertCurrentVersion(current);
        await this.renameFile(temporaryPath, current.filePath);
        saved = true;

        const version = hash(contents);
        current.snapshot = { project: structuredClone(project), version, layoutVersion: 1 };
        return {
          version,
          warnings: await removeUnusedMedia(current.directory, oldProject, project, this.unlinkFile, this.retainedProjects?.())
        };
      } finally {
        if (!saved) {
          await rm(temporaryPath, { force: true }).catch(() => undefined);
        }
      }
    });
  }

  private serializeSave<T>(action: () => Promise<T>): Promise<T> {
    const result = this.saveQueue.then(action, action);
    this.saveQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  private publishChange(
    kind: "opened" | "saved" | "closed",
    packDependenciesChanged = false
  ): void {
    if (kind !== "saved") this.stagedReferenceFiles.clear();
    for (const listener of this.changeListeners) {
      // Observers cannot turn a verified disk commit into a reported failure.
      try {
        listener(kind === "closed"
          ? { kind }
          : kind === "saved"
            ? {
                kind,
                context: this.getOpenProjectContext(),
                ...(packDependenciesChanged ? { packDependenciesChanged: true as const } : {})
              }
            : { kind, context: this.getOpenProjectContext() });
      } catch { /* observer only */ }
    }
  }

  private requireCurrent(): { filePath: string; directory: string; snapshot: ProjectSnapshot } {
    if (!this.current) {
      throw new Error("Create or open a project first.");
    }
    return this.current;
  }
}

function stagedBinding(project: DemoProject, value: DemoReference): { key: string; files: ProjectReferenceFile[] } {
  const reference = referenceSchema.parse(value);
  const auxiliaryUris = new Set([
    reference.preview?.thumbnail?.uri, reference.annotations?.recordUri, reference.annotations?.renderedUri
  ]);
  const files = projectReferenceFiles({ ...project, references: [reference] })
    .filter((file) => file.uri !== reference.uri && auxiliaryUris.has(file.uri) && file.sha256 !== undefined);
  return { key: JSON.stringify([reference.id, files]), files };
}

function samePackDependencies(
  actual: readonly ProjectPackDependency[],
  expected: readonly ProjectPackDependency[] | undefined,
): boolean {
  const exact = expected;
  if (!exact?.length) return false;
  return actual.length === exact.length &&
    actual.every((dependency, index) => {
      const match = exact[index];
      return Boolean(match) &&
        dependency.packId === match!.packId &&
        dependency.version === match!.version &&
        dependency.contentHash === match!.contentHash;
    });
}

function sameReferenceFile(left: ProjectReferenceFile, right: ProjectReferenceFile): boolean {
  return left.kind === right.kind && left.sha256 === right.sha256 && left.byteLength === right.byteLength &&
    left.mimeType === right.mimeType;
}

async function writeAndValidate(
  temporaryPath: string,
  contents: Buffer,
  directory: string,
  expectedProject: DemoProject
): Promise<void> {
  const handle = await open(temporaryPath, "wx", 0o600);
  try {
    await handle.writeFile(contents);
    await handle.sync();
  } finally {
    await handle.close();
  }

  const written = await readFile(temporaryPath);
  const parsed = parseProjectYaml(written.toString("utf8"));
  await validateProjectFiles(parsed, directory);
  if (hash(written) !== hash(contents) || JSON.stringify(parsed) !== JSON.stringify(expectedProject)) {
    throw new Error("The temporary project file did not match the validated project.");
  }
}

async function assertCurrentVersion(current: OpenProjectState): Promise<void> {
  let version;
  try {
    version = (await readProjectLayout(current.directory)).version;
  } catch {
    throw new ExternalProjectEditError();
  }
  if (version !== current.snapshot.version) {
    throw new ExternalProjectEditError();
  }
}

async function ensureReferencesDirectory(projectDirectory: string): Promise<string> {
  const referencesDirectory = path.join(projectDirectory, "references");
  try {
    const info = await lstat(referencesDirectory);
    if (!info.isDirectory() || info.isSymbolicLink()) {
      throw new Error("The project references path must be a regular folder.");
    }
  } catch (error) {
    if (code(error) !== "ENOENT") {
      throw error;
    }
    await mkdir(referencesDirectory, { recursive: false });
  }
  return referencesDirectory;
}

export async function validateProjectFiles(project: DemoProject, directory: string): Promise<void> {
  for (const file of projectReferenceFiles(project)) {
    await assertProjectReferenceFile(await resolveMediaPath(directory, file.uri), file);
  }
}

async function resolveMediaPath(projectDirectory: string, uri: string): Promise<string> {
  if (!isProjectReferencePath(uri)) {
    throw new Error(`Local reference path "${uri}" is outside references/.`);
  }
  const segments = uri.split("/");
  const referencesDirectory = path.join(projectDirectory, "references");
  const referencesInfo = await lstat(referencesDirectory);
  if (!referencesInfo.isDirectory() || referencesInfo.isSymbolicLink()) {
    throw new Error("The project references folder must be a regular folder.");
  }
  const canonicalReferences = await realpath(referencesDirectory);
  if (!isWithin(projectDirectory, canonicalReferences)) {
    throw new Error("The project references folder resolves outside the project.");
  }

  let candidate = referencesDirectory;
  for (const segment of segments.slice(1)) {
    candidate = path.join(candidate, segment);
    const info = await lstat(candidate);
    if (info.isSymbolicLink()) {
      throw new Error(`Local reference path "${uri}" cannot use symbolic links.`);
    }
    const isLast = candidate === path.join(referencesDirectory, ...segments.slice(1));
    if (!isLast && !info.isDirectory()) {
      throw new Error(`Local reference path "${uri}" is not a regular file path.`);
    }
    if (isLast && !info.isFile()) {
      throw new Error(`Local reference path "${uri}" is not a regular file.`);
    }
  }

  const canonicalFile = await realpath(candidate);
  if (!isWithin(canonicalReferences, canonicalFile)) {
    throw new Error(`Local reference path "${uri}" resolves outside references/.`);
  }
  return canonicalFile;
}

async function removeUnusedMedia(
  directory: string,
  previous: DemoProject,
  next: DemoProject,
  unlinkFile: typeof unlink,
  retained: DemoProject[] = []
): Promise<string[]> {
  const previousFiles = projectReferenceFiles(previous);
  const stillUsed = new Set(
    [next, ...retained].flatMap(projectReferenceFiles).map((reference) => mediaPathIdentity(directory, reference.uri))
  );
  const removed = new Map(
    previousFiles
      .map((reference) => [mediaPathIdentity(directory, reference.uri), reference.uri] as const)
      .filter(([identity]) => !stillUsed.has(identity))
  );
  const warnings: string[] = [];
  for (const uri of removed.values()) {
    try {
      const filePath = await resolveMediaPath(directory, uri);
      for (const file of previousFiles.filter((file) => mediaPathIdentity(directory, file.uri) === mediaPathIdentity(directory, uri))) {
        await assertProjectReferenceFile(filePath, file);
      }
      await unlinkFile(filePath);
    } catch (error) {
      if (code(error) !== "ENOENT") {
        warnings.push(`The project was saved, but ${path.basename(uri)} could not be deleted.`);
      }
    }
  }
  return warnings;
}

function mediaPathIdentity(directory: string, uri: string): string {
  const resolved = path.normalize(path.resolve(directory, ...uri.split("/")));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function pathIdentity(filePath: string): string {
  const resolved = path.normalize(path.resolve(filePath));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

async function validateLayoutFiles(directory: string): Promise<void> {
  const layout = await readProjectLayout(directory);
  await validateProjectFiles(layout.project, directory);
}

async function referenceBytesHash(project: DemoProject, directory: string): Promise<string> {
  const assets: Array<[string, string]> = [];
  for (const reference of projectReferenceFiles(project)) {
    assets.push([reference.uri, hash(await readFile(await resolveMediaPath(directory, reference.uri)))]);
  }
  return hash(Buffer.from(JSON.stringify(assets)));
}

function siblingTempPath(filePath: string): string {
  return path.join(path.dirname(filePath), `.demo-${randomUUID()}.tmp`);
}

function isWithin(parent: string, child: string): boolean {
  const relativePath = path.relative(parent, child);
  return relativePath !== "" && !relativePath.startsWith(`..${path.sep}`) &&
    relativePath !== ".." && !path.isAbsolute(relativePath);
}

function hash(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function code(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as NodeJS.ErrnoException).code)
    : undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
