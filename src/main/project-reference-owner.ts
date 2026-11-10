import { randomUUID } from "node:crypto";
import { lstatSync, realpathSync, statSync } from "node:fs";
import { lstat, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { BrowserWindow } from "electron";
import type {
  ReferenceBrowserOwner,
  ReferenceBrowserOwnerPort,
  ReferenceBrowserProjectOwner,
  ReferenceBrowserWindow
} from "./reference-browser.js";
import type { OpenProjectContext, ProjectStore } from "./project-store.js";

export interface ProjectBrowserOwnerBindingV3 extends ReferenceBrowserProjectOwner {
  window: ReferenceBrowserWindow;
  projectId: string;
  ownerRequestId: string;
  ownerGeneration: number;
  fileDevice: number;
  fileInode: number;
  canonicalProjectDirectory: string;
  directoryDevice: number;
  directoryInode: number;
}

export interface ProjectFileIdentityV3 {
  projectFilePath: string;
  projectDirectory: string;
  device: number;
  inode: number;
  directoryDevice: number;
  directoryInode: number;
}

export type ProjectOwnerResolutionV3 =
  | { kind: "ready"; binding: ProjectBrowserOwnerBindingV3 }
  | { kind: "unavailable"; code: "unavailable" | "stale" };

interface ProjectAssociation {
  projectId: string;
  projectFilePath: string;
  projectVersion: string;
  generation: number;
}

export class ProjectReferenceOwnerResolverV3 implements ReferenceBrowserOwnerPort {
  private readonly associations = new WeakMap<ReferenceBrowserWindow, ProjectAssociation>();
  private readonly bindings = new WeakMap<ReferenceBrowserWindow, ProjectBrowserOwnerBindingV3>();
  private readonly pending = new WeakMap<ReferenceBrowserWindow, {
    association: ProjectAssociation;
    result: Promise<ProjectOwnerResolutionV3>;
  }>();
  private readonly generations = new WeakMap<ReferenceBrowserWindow, number>();
  private readonly exhausted = new WeakSet<ReferenceBrowserWindow>();
  private readonly listeners = new Set<(window: ReferenceBrowserWindow) => void>();

  constructor(
    private readonly projectStore: Pick<ProjectStore,
      "getOpenProjectContext" | "assertCurrentVersion">,
    private readonly identityReader: (filePath: string) => Promise<ProjectFileIdentityV3> =
      readProjectIdentity
  ) {}

  associate(window: ReferenceBrowserWindow, context: OpenProjectContext | null): void {
    if (window.isDestroyed()) return;
    this.bindings.delete(window);
    this.associations.delete(window);
    const generation = this.advanceGeneration(window);
    if (generation === null) {
      this.publish(window);
      return;
    }
    if (context) {
      this.associations.set(window, {
        projectId: context.project.id,
        projectFilePath: path.resolve(context.filePath),
        projectVersion: context.version,
        generation
      });
    }
    this.publish(window);
  }

  refreshSaved(
    binding: ProjectBrowserOwnerBindingV3,
    context: OpenProjectContext
  ): ProjectBrowserOwnerBindingV3 | null {
    const association = this.associations.get(binding.window);
    if (!association || !this.isCurrent(binding) ||
        context.project.id !== binding.projectId ||
        normalizePath(context.filePath) !== normalizePath(binding.projectFilePath)) return null;
    try {
      const identity = readProjectIdentitySync(context.filePath);
      if (identity.projectFilePath !== binding.projectFilePath ||
          identity.projectDirectory !== binding.canonicalProjectDirectory ||
          identity.directoryDevice !== binding.directoryDevice ||
          identity.directoryInode !== binding.directoryInode) return null;
      const next = {
        ...binding,
        projectVersion: context.version,
        fileDevice: identity.device,
        fileInode: identity.inode
      };
      this.associations.set(binding.window, { ...association, projectVersion: context.version });
      this.bindings.set(binding.window, next);
      return next;
    } catch {
      return null;
    }
  }

  invalidate(window: ReferenceBrowserWindow): void {
    if (window.isDestroyed()) return;
    this.bindings.delete(window);
    this.associations.delete(window);
    this.advanceGeneration(window);
    this.publish(window);
  }

  async resolve(window: ReferenceBrowserWindow): Promise<ProjectOwnerResolutionV3> {
    if (window.isDestroyed() || window.webContents.isDestroyed()) {
      return { kind: "unavailable", code: "unavailable" };
    }
    const association = this.associations.get(window);
    if (!association) return { kind: "unavailable", code: "unavailable" };
    const pending = this.pending.get(window);
    if (pending?.association === association) return pending.result;
    const result = this.resolveAssociation(window, association);
    this.pending.set(window, { association, result });
    try {
      return await result;
    } finally {
      if (this.pending.get(window)?.result === result) this.pending.delete(window);
    }
  }

  private async resolveAssociation(
    window: ReferenceBrowserWindow,
    association: ProjectAssociation
  ): Promise<ProjectOwnerResolutionV3> {
    const existing = this.bindings.get(window);
    if (existing && this.isCurrent(existing)) {
      try {
        await this.assertCurrent(existing);
        return { kind: "ready", binding: existing };
      } catch {
        if (this.isCurrent(existing)) this.invalidate(window);
        return { kind: "unavailable", code: "stale" };
      }
    }
    let context: OpenProjectContext;
    try {
      context = this.projectStore.getOpenProjectContext();
    } catch {
      if (this.isAssociationCurrent(window, association)) this.invalidate(window);
      return { kind: "unavailable", code: "unavailable" };
    }
    if (!matchesAssociation(association, context) ||
        !this.isAssociationCurrent(window, association)) {
      if (this.isAssociationCurrent(window, association)) this.invalidate(window);
      return { kind: "unavailable", code: "stale" };
    }
    let identity: ProjectFileIdentityV3;
    try {
      identity = await this.identityReader(association.projectFilePath);
    } catch {
      if (this.isAssociationCurrent(window, association)) this.invalidate(window);
      return { kind: "unavailable", code: "unavailable" };
    }
    if (!this.isAssociationCurrent(window, association)) {
      return { kind: "unavailable", code: "stale" };
    }
    try {
      await this.projectStore.assertCurrentVersion(association.projectVersion);
    } catch {
      if (this.isAssociationCurrent(window, association)) this.invalidate(window);
      return { kind: "unavailable", code: "stale" };
    }
    let current: OpenProjectContext;
    try {
      current = this.projectStore.getOpenProjectContext();
    } catch {
      if (this.isAssociationCurrent(window, association)) this.invalidate(window);
      return { kind: "unavailable", code: "stale" };
    }
    if (!this.isAssociationCurrent(window, association) ||
        !matchesAssociation(association, current)) {
      return { kind: "unavailable", code: "stale" };
    }
    const ownerGeneration = this.advanceGeneration(window);
    if (ownerGeneration === null) return { kind: "unavailable", code: "unavailable" };
    const ownerRequestId = randomUUID();
    const binding: ProjectBrowserOwnerBindingV3 = {
      kind: "project",
      window,
      projectId: association.projectId,
      projectFilePath: identity.projectFilePath,
      canonicalProjectDirectory: identity.projectDirectory,
      projectVersion: association.projectVersion,
      requestId: ownerRequestId,
      ownerRequestId,
      ownerGeneration,
      fileDevice: identity.device,
      fileInode: identity.inode,
      directoryDevice: identity.directoryDevice,
      directoryInode: identity.directoryInode
    };
    this.bindings.set(window, binding);
    return { kind: "ready", binding };
  }

  async assertCurrent(binding: ProjectBrowserOwnerBindingV3): Promise<void> {
    if (!this.isCurrent(binding)) throw new Error("The project browser owner is stale.");
    const association = this.associations.get(binding.window);
    if (!association) throw new Error("The project browser owner is unavailable.");
    let context: OpenProjectContext;
    try {
      context = this.projectStore.getOpenProjectContext();
    } catch {
      if (this.isCurrent(binding)) this.invalidate(binding.window);
      throw new Error("The project browser owner is stale.");
    }
    if (!matchesAssociation(association, context)) {
      if (this.isCurrent(binding)) this.invalidate(binding.window);
      throw new Error("The project browser owner is stale.");
    }
    try {
      await this.projectStore.assertCurrentVersion(binding.projectVersion);
    } catch {
      if (this.isCurrent(binding)) this.invalidate(binding.window);
      throw new Error("The project browser owner is stale.");
    }
    if (!this.isCurrent(binding)) throw new Error("The project browser owner is stale.");
    let identity: ProjectFileIdentityV3;
    try {
      identity = await this.identityReader(binding.projectFilePath);
    } catch {
      if (this.isCurrent(binding)) this.invalidate(binding.window);
      throw new Error("The project file identity changed.");
    }
    if (!this.isCurrent(binding) ||
        identity.projectFilePath !== binding.projectFilePath ||
        identity.projectDirectory !== binding.canonicalProjectDirectory ||
        identity.device !== binding.fileDevice ||
        identity.inode !== binding.fileInode ||
        identity.directoryDevice !== binding.directoryDevice ||
        identity.directoryInode !== binding.directoryInode) {
      if (this.isCurrent(binding)) this.invalidate(binding.window);
      throw new Error("The project file identity changed.");
    }
    let current: OpenProjectContext;
    try {
      current = this.projectStore.getOpenProjectContext();
    } catch {
      if (this.isCurrent(binding)) this.invalidate(binding.window);
      throw new Error("The project browser owner is stale.");
    }
    if (!this.isCurrent(binding) || !matchesAssociation(association, current)) {
      throw new Error("The project browser owner is stale.");
    }
  }

  getCurrentOwner(window: ReferenceBrowserWindow): ReferenceBrowserOwner | null {
    if (window.isDestroyed()) return null;
    const binding = this.bindings.get(window);
    return binding && this.isCurrent(binding)
      ? {
          kind: "project",
          projectFilePath: binding.projectFilePath,
          projectVersion: binding.projectVersion,
          requestId: binding.ownerRequestId
        }
      : null;
  }

  getBinding(window: ReferenceBrowserWindow): ProjectBrowserOwnerBindingV3 | null {
    const binding = this.bindings.get(window);
    return binding && this.isCurrent(binding) ? binding : null;
  }

  release(binding: ProjectBrowserOwnerBindingV3): void {
    if (this.bindings.get(binding.window) !== binding) return;
    this.bindings.delete(binding.window);
    this.advanceGeneration(binding.window);
  }

  onChanged(listener: (window: ReferenceBrowserWindow) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private isCurrent(binding: ProjectBrowserOwnerBindingV3): boolean {
    const association = this.associations.get(binding.window);
    return !binding.window.isDestroyed() &&
      !binding.window.webContents.isDestroyed() &&
      this.bindings.get(binding.window) === binding &&
      association?.generation === binding.ownerGeneration - 1 &&
      association.projectId === binding.projectId &&
      association.projectVersion === binding.projectVersion;
  }

  private isAssociationCurrent(
    window: ReferenceBrowserWindow,
    association: ProjectAssociation
  ): boolean {
    return     !window.isDestroyed() &&
    !window.webContents.isDestroyed() &&
    this.associations.get(window) === association;
  }

  private advanceGeneration(window: ReferenceBrowserWindow): number | null {
    if (this.exhausted.has(window)) return null;
    const current = this.generations.get(window) ?? 0;
    if (!Number.isSafeInteger(current) || current >= Number.MAX_SAFE_INTEGER) {
      this.generations.delete(window);
      this.exhausted.add(window);
      return null;
    }
    const next = current + 1;
    this.generations.set(window, next);
    return next;
  }

  private publish(window: ReferenceBrowserWindow): void {
    for (const listener of this.listeners) listener(window);
  }
}

async function readProjectIdentity(filePath: string): Promise<ProjectFileIdentityV3> {
  const expected = path.resolve(filePath);
  if (path.basename(expected).toLowerCase() !== "demo.yaml") {
    throw new Error("The project file identity is invalid.");
  }
  const projectDirectory = await realpath(path.dirname(expected));
  const directoryInfo = await lstat(projectDirectory);
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
    throw new Error("The project directory identity is invalid.");
  }
  const canonicalFile = path.join(projectDirectory, path.basename(expected));
  if (normalizePath(expected) !== normalizePath(canonicalFile)) {
    throw new Error("The project file resolves through a link.");
  }
  const fileInfo = await lstat(canonicalFile);
  if (!fileInfo.isFile() || fileInfo.isSymbolicLink()) {
    throw new Error("The project file is not a regular file.");
  }
  const resolvedFile = await realpath(canonicalFile);
  if (normalizePath(resolvedFile) !== normalizePath(canonicalFile)) {
    throw new Error("The project file resolves through a link.");
  }
  const identity = await stat(canonicalFile);
  return {
    projectFilePath: canonicalFile,
    projectDirectory,
    device: identity.dev,
    inode: identity.ino,
    directoryDevice: directoryInfo.dev,
    directoryInode: directoryInfo.ino
  };
}

function readProjectIdentitySync(filePath: string): ProjectFileIdentityV3 {
  const expected = path.resolve(filePath);
  if (path.basename(expected).toLowerCase() !== "demo.yaml") {
    throw new Error("The project file identity is invalid.");
  }
  const projectDirectory = realpathSync(path.dirname(expected));
  const directoryInfo = lstatSync(projectDirectory);
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
    throw new Error("The project directory identity is invalid.");
  }
  const canonicalFile = path.join(projectDirectory, path.basename(expected));
  if (normalizePath(expected) !== normalizePath(canonicalFile)) {
    throw new Error("The project file resolves through a link.");
  }
  const fileInfo = lstatSync(canonicalFile);
  if (!fileInfo.isFile() || fileInfo.isSymbolicLink()) {
    throw new Error("The project file is not a regular file.");
  }
  const resolvedFile = realpathSync(canonicalFile);
  if (normalizePath(resolvedFile) !== normalizePath(canonicalFile)) {
    throw new Error("The project file resolves through a link.");
  }
  const identity = statSync(canonicalFile);
  return {
    projectFilePath: canonicalFile,
    projectDirectory,
    device: identity.dev,
    inode: identity.ino,
    directoryDevice: directoryInfo.dev,
    directoryInode: directoryInfo.ino
  };
}

function matchesAssociation(
  association: ProjectAssociation,
  context: OpenProjectContext
): boolean {
  return association.projectId === context.project.id &&
    association.projectVersion === context.version &&
    normalizePath(association.projectFilePath) === normalizePath(path.resolve(context.filePath));
}

function normalizePath(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}
