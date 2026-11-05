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
import type { DemoProject, DemoReference, ReferenceKind } from "../shared/model.js";
import { extension, isProjectReferencePath, parseProjectYaml, stringifyProjectYaml, validateProject } from "../shared/validation.js";
import { assertMediaFile, readMedia } from "./safe-media.js";

export interface ProjectSnapshot {
  project: DemoProject;
  version: string;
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

export class ExternalProjectEditError extends Error {
  constructor() {
    super("This project changed outside Demo Creator. Reload it before you save.");
    this.name = "ExternalProjectEditError";
  }
}

export class ProjectStore {
  private current: OpenProjectState | undefined;
  private saveQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly renameFile: typeof rename = rename,
    private readonly unlinkFile: typeof unlink = unlink,
    private readonly copyMediaFile: typeof copyFile = copyFile
  ) {}

  async create(directory: string, value: unknown): Promise<{ snapshot: ProjectSnapshot; warnings: string[] }> {
    let project = validateProject(value);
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
    const snapshot = { project: structuredClone(project), version };
    this.current = { filePath, directory: canonicalDirectory, snapshot };
    return { snapshot: structuredClone(snapshot), warnings };
  }

  async open(filePath: string): Promise<ProjectSnapshot> {
    if (path.basename(filePath).toLowerCase() !== "demo.yaml") {
      throw new Error("Open a project file named demo.yaml.");
    }
    const fileInfo = await lstat(filePath);
    if (!fileInfo.isFile() || fileInfo.isSymbolicLink()) {
      throw new Error("The project file must be a regular file, not a link.");
    }
    const canonicalFile = await realpath(filePath);
    const directory = await realpath(path.dirname(canonicalFile));
    const bytes = await readFile(canonicalFile);
    const project = parseProjectYaml(bytes.toString("utf8"));
    await validateProjectFiles(project, directory);
    const snapshot = { project, version: hash(bytes) };
    this.current = { filePath: canonicalFile, directory, snapshot };
    return structuredClone(snapshot);
  }

  async reload(): Promise<ProjectSnapshot> {
    const current = this.requireCurrent();
    return this.open(current.filePath);
  }

  async save(value: unknown, expectedVersion: string): Promise<SaveResult> {
    return this.serializeSave(async () => this.saveUnlocked(value, expectedVersion));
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
    if (!reference || reference.kind === "webPage" || reference.kind === "figma") {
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
    }
  }

  private async saveUnlocked(value: unknown, expectedVersion: string): Promise<SaveResult> {
    const current = this.requireCurrent();
    if (expectedVersion !== current.snapshot.version) {
      throw new ExternalProjectEditError();
    }
    const project = validateProject(value);
    await validateProjectFiles(project, current.directory);
    const lockPath = `${current.filePath}.lock`;
    let lock;
    try {
      lock = await open(lockPath, "wx", 0o600);
    } catch (error) {
      if (code(error) === "EEXIST") {
        throw new Error("Another save is in progress, or a previous save left a lock file. Close other editors before continuing.");
      }
      throw error;
    }

    const oldProject = current.snapshot.project;
    const temporaryPath = siblingTempPath(current.filePath);
    let saved = false;
    try {
      await lock.writeFile(`${process.pid}\n`, "utf8");
      await lock.sync();
      await assertCurrentVersion(current);

      const contents = Buffer.from(stringifyProjectYaml(project), "utf8");
      await writeAndValidate(temporaryPath, contents, current.directory, project);
      await assertCurrentVersion(current);
      await this.renameFile(temporaryPath, current.filePath);
      saved = true;

      const version = hash(contents);
      current.snapshot = { project: structuredClone(project), version };
      return {
        version,
        warnings: await removeUnusedMedia(current.directory, oldProject, project, this.unlinkFile)
      };
    } finally {
      if (!saved) {
        await rm(temporaryPath, { force: true }).catch(() => undefined);
      }
      await lock.close().catch(() => undefined);
      await unlink(lockPath).catch(() => undefined);
    }
  }

  private serializeSave<T>(action: () => Promise<T>): Promise<T> {
    const result = this.saveQueue.then(action, action);
    this.saveQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  private requireCurrent(): { filePath: string; directory: string; snapshot: ProjectSnapshot } {
    if (!this.current) {
      throw new Error("Create or open a project first.");
    }
    return this.current;
  }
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
  const bytes = await readFile(current.filePath);
  if (hash(bytes) !== current.snapshot.version) {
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
  for (const reference of project.references) {
    if (reference.kind === "webPage" || reference.kind === "figma") {
      continue;
    }
    const filePath = await resolveMediaPath(directory, reference.uri);
    await assertMediaFile(filePath, reference.kind);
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
  unlinkFile: typeof unlink
): Promise<string[]> {
  const stillUsed = new Set(
    localMediaReferences(next).map((reference) => mediaPathIdentity(directory, reference.uri))
  );
  const removed = new Map(
    localMediaReferences(previous)
      .map((reference) => [mediaPathIdentity(directory, reference.uri), reference.uri] as const)
      .filter(([identity]) => !stillUsed.has(identity))
  );
  const warnings: string[] = [];
  for (const uri of removed.values()) {
    try {
      const filePath = await resolveMediaPath(directory, uri);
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

function localMediaReferences(project: DemoProject): DemoReference[] {
  return project.references.filter((reference) =>
    reference.kind === "screenshot" || reference.kind === "walkthroughVideo"
  );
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
