import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, readFile, realpath, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import {
  workspaceFilesIpcChannels,
  type WorkspaceFileChangeKind,
  type WorkspaceFileDiffLine,
  type WorkspaceFileEntry,
  type WorkspaceFileListResult,
  type WorkspaceFileOwnerRef,
  type WorkspaceFilePreviewKind,
  type WorkspaceFileReadResult,
  type WorkspaceFileRefSpec,
  type WorkspaceFileSaveResult,
} from "../shared/workspace-files.js";
import { ExternalProjectEditError, type OpenProjectContext, type ProjectStore } from "./project-store.js";

const execFileAsync = promisify(execFile);

const MAX_FILES = 500;
const MAX_TEXT_BYTES = 512 * 1024;
const MAX_MEDIA_BYTES = 4 * 1024 * 1024;

const TEXT_EXTENSIONS = new Set([
  ".yaml",
  ".yml",
  ".json",
  ".md",
  ".txt",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".css",
  ".html",
  ".svg",
]);

const MEDIA_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
};

export interface WorkspaceFilesPackBinding {
  ownerId: string;
  lifecycle: "draft" | "intake" | "accepted";
  version?: string;
  rootDirectory: string;
  baseDirectory?: string;
  workspaceRevision: string;
  ownerEpoch: string;
  readOnly: boolean;
  saveTextFile?(relativePath: string, text: string, expectedRevision: string): Promise<{
    workspaceRevision: string;
  }>;
}

export interface WorkspaceFilesServiceOptions {
  projectStore: Pick<
    ProjectStore,
    "hasOpenProject" | "getOpenProjectContext" | "save" | "withProjectWriteLock"
  >;
  resolvePackOwner?(owner: Extract<WorkspaceFileOwnerRef, { kind: "pack" }>): Promise<WorkspaceFilesPackBinding | null>;
  getPullRequestStatus?(rootDirectory: string): Promise<{ available: boolean; label: string; url?: string }>;
}

interface ResolvedOwnerRoot {
  owner: WorkspaceFileOwnerRef;
  ownerKey: string;
  ownerEpoch: string;
  rootDirectory: string;
  baseDirectory?: string;
  workspaceRevision: string;
  readOnly: boolean;
  isGitBacked: boolean;
  gitPrefix?: string;
  projectContext?: OpenProjectContext;
  packBinding?: WorkspaceFilesPackBinding;
}

interface FileIdTarget {
  ownerKey: string;
  snapshotRef: string;
  relativePath: string;
}

export class WorkspaceFilesService {
  private readonly fileIdIndex = new Map<string, FileIdTarget>();
  private readonly packSaveLocks = new Map<string, Promise<void>>();

  constructor(private readonly options: WorkspaceFilesServiceOptions) {}

  async list(requestValue: unknown): Promise<WorkspaceFileListResult> {
    const req = parseListRequest(requestValue);
    const resolved = await this.resolveOwner(req.owner);
    const availableRefs = await this.buildAvailableRefs(resolved);
    const snapshotRef = req.snapshotRef && availableRefs.some((r) => r.id === req.snapshotRef)
      ? req.snapshotRef
      : resolved.readOnly && resolved.owner.kind === "pack" && resolved.owner.lifecycle === "accepted"
        ? "accepted"
        : "working";
    const baseRef = req.baseRef && availableRefs.some((r) => r.id === req.baseRef)
      ? req.baseRef
      : availableRefs.find((r) => r.kind === "git-ref" || r.kind === "base" || r.kind === "accepted")?.id ?? "base";

    const snapshotFiles = await this.collectSnapshotFiles(resolved, snapshotRef);
    const baseFiles = snapshotRef === baseRef
      ? snapshotFiles
      : await this.collectBaseFiles(resolved, baseRef);

    const allPaths = new Set([...snapshotFiles.keys(), ...baseFiles.keys()]);
    const sortedPaths = [...allPaths].sort((a, b) => a.localeCompare(b)).slice(0, MAX_FILES);

    const entries: WorkspaceFileEntry[] = sortedPaths.map((relPath) => {
      const current = snapshotFiles.get(relPath);
      const base = baseFiles.get(relPath);
      const changeKind: WorkspaceFileChangeKind = !current
        ? "deleted"
        : !base
          ? "added"
          : current.revision !== base.revision
            ? "modified"
            : "unchanged";
      const fileId = this.mintFileId(resolved.ownerKey, snapshotRef, relPath);
      const isImmutableRef = resolved.readOnly || snapshotRef !== "working";
      return {
        fileId,
        displayPath: relPath,
        changeKind,
        editable: !isImmutableRef && Boolean(current) && isEditablePathForOwner(resolved.owner.kind, relPath),
        sizeBytes: current?.sizeBytes ?? base?.sizeBytes ?? 0,
        fileRevision: current?.revision ?? `deleted:${base?.revision ?? "0"}`,
      };
    });

    const pullRequestStatus = this.options.getPullRequestStatus
      ? await this.options.getPullRequestStatus(resolved.rootDirectory).catch(() => ({
          available: false,
          label: "Unavailable",
        }))
      : { available: false, label: "Unavailable" };

    return {
      owner: resolved.owner,
      ownerEpoch: resolved.ownerEpoch,
      snapshotRef,
      baseRef,
      availableRefs,
      workspaceRevision: resolved.workspaceRevision,
      readOnly: resolved.readOnly || snapshotRef !== "working",
      pullRequestStatus,
      files: entries,
    };
  }

  async read(requestValue: unknown): Promise<WorkspaceFileReadResult> {
    const req = parseReadRequest(requestValue);
    const resolved = await this.resolveOwner(req.owner);
    const target = this.resolveFileId(req.fileId, resolved.ownerKey, req.snapshotRef);
    const availableRefs = await this.buildAvailableRefs(resolved);
    if (req.baseRef && req.baseRef !== "base" && !availableRefs.some((r) => r.id === req.baseRef)) {
      throw new Error("The requested base ref is not available for this workspace.");
    }
    const baseRef = req.baseRef ?? "base";
    const isImmutableRef = resolved.readOnly || req.snapshotRef !== "working";

    const currentBytes = await this.readSnapshotBytes(resolved, req.snapshotRef, target.relativePath);
    const baseBytes = await this.readBaseBytes(resolved, baseRef, target.relativePath);

    if (currentBytes === null && baseBytes === null) {
      return {
        owner: resolved.owner,
        ownerEpoch: resolved.ownerEpoch,
        snapshotRef: req.snapshotRef,
        baseRef,
        fileId: req.fileId,
        displayPath: target.relativePath,
        fileRevision: "missing",
        workspaceRevision: resolved.workspaceRevision,
        editable: false,
        previewKind: "missing",
        reason: "The file does not exist in this snapshot.",
      };
    }

    if (currentBytes === null && baseBytes !== null) {
      const baseText = decodeUtf8Text(baseBytes);
      return {
        owner: resolved.owner,
        ownerEpoch: resolved.ownerEpoch,
        snapshotRef: req.snapshotRef,
        baseRef,
        fileId: req.fileId,
        displayPath: target.relativePath,
        fileRevision: `deleted:${sha256Buffer(baseBytes)}`,
        workspaceRevision: resolved.workspaceRevision,
        editable: false,
        previewKind: "missing",
        reason: "Deleted in the working snapshot.",
        ...(baseText !== null ? { diff: computeLineDiff(baseText, "") } : {}),
      };
    }

    const bytes = currentBytes!;
    const fileRevision = sha256Buffer(bytes);
    const ext = path.extname(target.relativePath).toLowerCase();
    const mime = MEDIA_MIME_BY_EXT[ext];

    if (mime && ext !== ".svg") {
      if (bytes.byteLength > MAX_MEDIA_BYTES) {
        return {
          owner: resolved.owner,
          ownerEpoch: resolved.ownerEpoch,
          snapshotRef: req.snapshotRef,
          baseRef,
          fileId: req.fileId,
          displayPath: target.relativePath,
          fileRevision,
          workspaceRevision: resolved.workspaceRevision,
          editable: false,
          previewKind: "oversized",
          reason: `Media file exceeds ${MAX_MEDIA_BYTES} bytes.`,
        };
      }
      return {
        owner: resolved.owner,
        ownerEpoch: resolved.ownerEpoch,
        snapshotRef: req.snapshotRef,
        baseRef,
        fileId: req.fileId,
        displayPath: target.relativePath,
        fileRevision,
        workspaceRevision: resolved.workspaceRevision,
        editable: false,
        previewKind: "image",
        mediaDataUrl: `data:${mime};base64,${bytes.toString("base64")}`,
      };
    }

    if (bytes.byteLength > MAX_TEXT_BYTES) {
      return {
        owner: resolved.owner,
        ownerEpoch: resolved.ownerEpoch,
        snapshotRef: req.snapshotRef,
        baseRef,
        fileId: req.fileId,
        displayPath: target.relativePath,
        fileRevision,
        workspaceRevision: resolved.workspaceRevision,
        editable: false,
        previewKind: "oversized",
        reason: `File exceeds ${MAX_TEXT_BYTES} bytes.`,
      };
    }

    if (!TEXT_EXTENSIONS.has(ext) && !isProbablyText(bytes)) {
      return {
        owner: resolved.owner,
        ownerEpoch: resolved.ownerEpoch,
        snapshotRef: req.snapshotRef,
        baseRef,
        fileId: req.fileId,
        displayPath: target.relativePath,
        fileRevision,
        workspaceRevision: resolved.workspaceRevision,
        editable: false,
        previewKind: bytes.includes(0) ? "binary" : "unsupported",
        reason: bytes.includes(0) ? "Binary files cannot be previewed or edited." : "Unsupported file type.",
      };
    }

    const text = decodeUtf8Text(bytes);
    if (text === null) {
      return {
        owner: resolved.owner,
        ownerEpoch: resolved.ownerEpoch,
        snapshotRef: req.snapshotRef,
        baseRef,
        fileId: req.fileId,
        displayPath: target.relativePath,
        fileRevision,
        workspaceRevision: resolved.workspaceRevision,
        editable: false,
        previewKind: "binary",
        reason: "Binary content cannot be decoded as UTF-8 text.",
      };
    }

    const baseText = baseBytes ? decodeUtf8Text(baseBytes) ?? "" : "";
    const diff = computeLineDiff(baseText, text);

    return {
      owner: resolved.owner,
      ownerEpoch: resolved.ownerEpoch,
      snapshotRef: req.snapshotRef,
      baseRef,
      fileId: req.fileId,
      displayPath: target.relativePath,
      fileRevision,
      workspaceRevision: resolved.workspaceRevision,
      editable: !isImmutableRef && isEditablePathForOwner(resolved.owner.kind, target.relativePath),
      previewKind: "text",
      text,
      ...(ext === ".svg"
        ? { mediaDataUrl: `data:image/svg+xml;base64,${Buffer.from(text, "utf8").toString("base64")}` }
        : {}),
      diff,
    };
  }

  async saveTextEdit(requestValue: unknown): Promise<WorkspaceFileSaveResult> {
    const req = parseSaveRequest(requestValue);
    let resolved: ResolvedOwnerRoot;
    let target: FileIdTarget;
    try {
      resolved = await this.resolveOwner(req.owner);
      target = this.resolveFileId(req.fileId, resolved.ownerKey, req.snapshotRef);
    } catch (error) {
      return {
        kind: "error",
        reason: error instanceof Error ? error.message : "Invalid file owner or target.",
      };
    }

    if (resolved.readOnly || req.snapshotRef !== "working") {
      return {
        kind: "error",
        reason: "Immutable base snapshots and accepted Pack versions are read-only.",
      };
    }
    if (!isEditablePathForOwner(resolved.owner.kind, target.relativePath)) {
      return {
        kind: "error",
        reason: "This file path or type is not editable.",
      };
    }
    if (Buffer.byteLength(req.text, "utf8") > MAX_TEXT_BYTES) {
      return {
        kind: "error",
        reason: `Text edit exceeds ${MAX_TEXT_BYTES} bytes.`,
      };
    }

    if (resolved.owner.kind === "project") {
      return this.saveProjectTextEdit(resolved, target, req);
    }
    return this.savePackTextEdit(resolved, target, req);
  }

  private async saveProjectTextEdit(
    resolved: ResolvedOwnerRoot,
    target: FileIdTarget,
    req: ReturnType<typeof parseSaveRequest>,
  ): Promise<WorkspaceFileSaveResult> {
    try {
      return await this.options.projectStore.withProjectWriteLock(async () => {
        const fresh = await this.resolveOwner(req.owner);
        if (fresh.ownerKey !== resolved.ownerKey || fresh.rootDirectory !== resolved.rootDirectory) {
          return { kind: "error" as const, reason: "The Project changed or closed during save." };
        }
        const safePath = await resolveSafeFilePath(fresh.rootDirectory, target.relativePath);
        const currentBytes = await readFile(safePath);
        const diskFileRevision = sha256Buffer(currentBytes);
        if (
          diskFileRevision !== req.expectedFileRevision ||
          fresh.workspaceRevision !== req.expectedWorkspaceRevision
        ) {
          return {
            kind: "conflict" as const,
            reason: "The file changed on disk before save.",
            diskText: decodeUtf8Text(currentBytes) ?? "",
            diskFileRevision,
            diskWorkspaceRevision: fresh.workspaceRevision,
          };
        }

        if (target.relativePath === "demo.yaml") {
          let parsed: unknown;
          try {
            parsed = parseYaml(req.text);
          } catch (error) {
            return {
              kind: "error" as const,
              reason: `YAML syntax error: ${error instanceof Error ? error.message : "invalid YAML"}`,
            };
          }
          try {
            const saveResult = await this.options.projectStore.save(
              parsed,
              req.expectedWorkspaceRevision,
            );
            const readAfter = await this.read({
              owner: req.owner,
              snapshotRef: req.snapshotRef,
              ...(req.baseRef ? { baseRef: req.baseRef } : {}),
              fileId: req.fileId,
            });
            return {
              kind: "saved" as const,
              read: readAfter,
              workspaceRevision: saveResult.version,
            };
          } catch (error) {
            if (error instanceof ExternalProjectEditError) {
              const freshAfter = await this.resolveOwner(req.owner).catch(() => null);
              if (
                !freshAfter ||
                freshAfter.ownerKey !== resolved.ownerKey ||
                freshAfter.rootDirectory !== resolved.rootDirectory
              ) {
                return { kind: "error" as const, reason: "The Project changed or closed during save." };
              }
              const latestBytes = await readFile(safePath);
              return {
                kind: "conflict" as const,
                reason: "The Project changed on disk before save.",
                diskText: decodeUtf8Text(latestBytes) ?? "",
                diskFileRevision: sha256Buffer(latestBytes),
                diskWorkspaceRevision: freshAfter.workspaceRevision,
              };
            }
            throw error;
          }
        }

        // Companion text file under project root: atomic replace inside write lock.
        await atomicWriteFile(safePath, req.text);
        const readAfter = await this.read({
          owner: req.owner,
          snapshotRef: req.snapshotRef,
          ...(req.baseRef ? { baseRef: req.baseRef } : {}),
          fileId: req.fileId,
        });
        return {
          kind: "saved" as const,
          read: readAfter,
          workspaceRevision: fresh.workspaceRevision,
        };
      });
    } catch (error) {
      return {
        kind: "error",
        reason: error instanceof Error ? error.message : "Could not save Project file.",
      };
    }
  }

  private async savePackTextEdit(
    resolved: ResolvedOwnerRoot,
    target: FileIdTarget,
    req: ReturnType<typeof parseSaveRequest>,
  ): Promise<WorkspaceFileSaveResult> {
    try {
      return await this.withPackSaveLock(resolved.ownerKey, async () => {
        const fresh = await this.resolveOwner(req.owner);
        if (fresh.ownerKey !== resolved.ownerKey || fresh.rootDirectory !== resolved.rootDirectory) {
          return { kind: "error" as const, reason: "The Pack workspace changed or closed during save." };
        }
        if (fresh.readOnly || !fresh.packBinding?.saveTextFile) {
          return { kind: "error" as const, reason: "This Pack workspace is read-only." };
        }
        const safePath = await resolveSafeFilePath(fresh.rootDirectory, target.relativePath);
        const currentBytes = await readFile(safePath);
        const diskFileRevision = sha256Buffer(currentBytes);
        if (
          diskFileRevision !== req.expectedFileRevision ||
          fresh.workspaceRevision !== req.expectedWorkspaceRevision
        ) {
          return {
            kind: "conflict" as const,
            reason: "The Pack file changed on disk before save.",
            diskText: decodeUtf8Text(currentBytes) ?? "",
            diskFileRevision,
            diskWorkspaceRevision: fresh.workspaceRevision,
          };
        }
        let saved: { workspaceRevision: string };
        try {
          saved = await fresh.packBinding.saveTextFile(
            target.relativePath,
            req.text,
            req.expectedWorkspaceRevision,
          );
        } catch (error) {
          const freshAfter = await this.resolveOwner(req.owner).catch(() => null);
          if (
            !freshAfter ||
            freshAfter.ownerKey !== resolved.ownerKey ||
            freshAfter.rootDirectory !== resolved.rootDirectory
          ) {
            return { kind: "error" as const, reason: "The Pack workspace changed or closed during save." };
          }
          const latestBytes = await readFile(safePath).catch(() => null);
          if (latestBytes) {
            const latestFileRevision = sha256Buffer(latestBytes);
            if (
              freshAfter.workspaceRevision !== req.expectedWorkspaceRevision ||
              latestFileRevision !== req.expectedFileRevision
            ) {
              return {
                kind: "conflict" as const,
                reason: "The Pack file changed on disk before save.",
                diskText: decodeUtf8Text(latestBytes) ?? "",
                diskFileRevision: latestFileRevision,
                diskWorkspaceRevision: freshAfter.workspaceRevision,
              };
            }
          }
          throw error;
        }
        const readAfter = await this.read({
          owner: req.owner,
          snapshotRef: req.snapshotRef,
          ...(req.baseRef ? { baseRef: req.baseRef } : {}),
          fileId: req.fileId,
        });
        return {
          kind: "saved" as const,
          read: readAfter,
          workspaceRevision: saved.workspaceRevision,
        };
      });
    } catch (error) {
      return {
        kind: "error",
        reason: error instanceof Error ? error.message : "Could not save Pack file.",
      };
    }
  }

  private async withPackSaveLock<T>(ownerKey: string, action: () => Promise<T>): Promise<T> {
    const previous = this.packSaveLocks.get(ownerKey) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => current, () => current);
    this.packSaveLocks.set(ownerKey, tail);
    await previous.catch(() => {});
    try {
      return await action();
    } finally {
      release();
      if (this.packSaveLocks.get(ownerKey) === tail) {
        this.packSaveLocks.delete(ownerKey);
      }
    }
  }

  private async resolveOwner(owner: WorkspaceFileOwnerRef): Promise<ResolvedOwnerRoot> {
    if (owner.kind === "project") {
      if (!this.options.projectStore.hasOpenProject()) {
        throw new Error("Open the Project before accessing its files.");
      }
      const context = this.options.projectStore.getOpenProjectContext();
      if (context.project.id !== owner.ownerId) {
        throw new Error("The requested file owner does not match the open Project.");
      }
      const rootDirectory = await realpath(path.dirname(context.filePath));
      const gitInfo = await resolveGitSubtree(rootDirectory);
      return {
        owner,
        ownerKey: `project:${context.project.id}`,
        ownerEpoch: `${context.project.id}:${context.version}`,
        rootDirectory,
        workspaceRevision: context.version,
        readOnly: false,
        isGitBacked: gitInfo.isGitBacked,
        ...(gitInfo.gitPrefix !== undefined ? { gitPrefix: gitInfo.gitPrefix } : {}),
        projectContext: context,
      };
    }

    const pack = await this.options.resolvePackOwner?.(owner);
    if (!pack) {
      throw new Error("The requested Pack workspace is unavailable.");
    }
    const rootDirectory = await realpath(pack.rootDirectory);
    return {
      owner,
      ownerKey: `pack:${pack.ownerId}:${pack.lifecycle}:${pack.version ?? "draft"}`,
      ownerEpoch: pack.ownerEpoch,
      rootDirectory,
      ...(pack.baseDirectory ? { baseDirectory: await realpath(pack.baseDirectory) } : {}),
      workspaceRevision: pack.workspaceRevision,
      readOnly: pack.readOnly || pack.lifecycle === "accepted",
      isGitBacked: false,
      packBinding: pack,
    };
  }

  private async buildAvailableRefs(resolved: ResolvedOwnerRoot): Promise<WorkspaceFileRefSpec[]> {
    const refs: WorkspaceFileRefSpec[] = [];
    if (resolved.owner.kind === "pack" && resolved.owner.lifecycle === "accepted") {
      refs.push({
        id: "accepted",
        label: `Accepted v${resolved.owner.version ?? "1"}`,
        kind: "accepted",
      });
      return refs;
    }
    refs.push({ id: "working", label: "Working snapshot", kind: "working" });
    if (resolved.isGitBacked) {
      refs.push({ id: "HEAD", label: "Git HEAD (read-only)", kind: "git-ref" });
    } else if (resolved.baseDirectory) {
      refs.push({ id: "base", label: "Immutable base", kind: "base" });
    }
    return refs;
  }

  private async collectSnapshotFiles(
    resolved: ResolvedOwnerRoot,
    snapshotRef: string,
  ): Promise<Map<string, { revision: string; sizeBytes: number }>> {
    if (snapshotRef !== "working" && snapshotRef !== "accepted" && resolved.isGitBacked) {
      return collectGitTree(resolved.rootDirectory, snapshotRef, resolved.gitPrefix ?? "");
    }
    const root = snapshotRef === "base" && resolved.baseDirectory
      ? resolved.baseDirectory
      : resolved.rootDirectory;
    return collectDirectoryFiles(root);
  }

  private async collectBaseFiles(
    resolved: ResolvedOwnerRoot,
    baseRef: string,
  ): Promise<Map<string, { revision: string; sizeBytes: number }>> {
    if (resolved.isGitBacked && baseRef !== "base" && baseRef !== "working") {
      return collectGitTree(resolved.rootDirectory, baseRef, resolved.gitPrefix ?? "").catch(() => new Map());
    }
    if (resolved.baseDirectory) {
      return collectDirectoryFiles(resolved.baseDirectory).catch(() => new Map());
    }
    return new Map();
  }

  private async readSnapshotBytes(
    resolved: ResolvedOwnerRoot,
    snapshotRef: string,
    relPath: string,
  ): Promise<Buffer | null> {
    if (snapshotRef !== "working" && snapshotRef !== "accepted" && resolved.isGitBacked) {
      return readGitBlob(resolved.rootDirectory, snapshotRef, resolved.gitPrefix ?? "", relPath);
    }
    const root = snapshotRef === "base" && resolved.baseDirectory
      ? resolved.baseDirectory
      : resolved.rootDirectory;
    try {
      const safe = await resolveSafeFilePath(root, relPath);
      return await readFile(safe);
    } catch {
      return null;
    }
  }

  private async readBaseBytes(
    resolved: ResolvedOwnerRoot,
    baseRef: string,
    relPath: string,
  ): Promise<Buffer | null> {
    if (resolved.isGitBacked && baseRef !== "base" && baseRef !== "working") {
      return readGitBlob(resolved.rootDirectory, baseRef, resolved.gitPrefix ?? "", relPath);
    }
    if (resolved.baseDirectory) {
      try {
        const safe = await resolveSafeFilePath(resolved.baseDirectory, relPath);
        return await readFile(safe);
      } catch {
        return null;
      }
    }
    return null;
  }

  private mintFileId(ownerKey: string, snapshotRef: string, relativePath: string): string {
    const fileId = createHash("sha256")
      .update(`${ownerKey}\0${snapshotRef}\0${relativePath}`)
      .digest("hex")
      .slice(0, 24);
    this.fileIdIndex.set(fileId, { ownerKey, snapshotRef, relativePath });
    return fileId;
  }

  private resolveFileId(fileId: string, ownerKey: string, snapshotRef: string): FileIdTarget {
    const target = this.fileIdIndex.get(fileId);
    if (!target || target.ownerKey !== ownerKey || target.snapshotRef !== snapshotRef) {
      throw new Error("The requested file ID does not belong to this workspace snapshot.");
    }
    assertSafeRelativePath(target.relativePath);
    return target;
  }
}

export function registerWorkspaceFilesIpc(options: {
  ipcMain: Pick<IpcMain, "handle">;
  requireTrustedWindow(event: IpcMainInvokeEvent): unknown;
  service: WorkspaceFilesService;
}): void {
  options.ipcMain.handle(workspaceFilesIpcChannels.list, async (event, request) => {
    options.requireTrustedWindow(event);
    return options.service.list(request);
  });
  options.ipcMain.handle(workspaceFilesIpcChannels.read, async (event, request) => {
    options.requireTrustedWindow(event);
    return options.service.read(request);
  });
  options.ipcMain.handle(workspaceFilesIpcChannels.save, async (event, request) => {
    options.requireTrustedWindow(event);
    return options.service.saveTextEdit(request);
  });
}

function assertSafeRelativePath(relPath: string): void {
  if (!relPath || relPath.includes("\0") || relPath.includes(":") || path.isAbsolute(relPath)) {
    throw new Error("Unsafe file path.");
  }
  const parts = relPath.split(/[\\/]+/);
  for (const part of parts) {
    if (!part || part === "." || part === "..") {
      throw new Error("Path traversal is not allowed.");
    }
  }
}

async function resolveSafeFilePath(rootDirectory: string, relPath: string): Promise<string> {
  assertSafeRelativePath(relPath);
  const canonicalRoot = await realpath(rootDirectory);
  const parts = relPath.split(/[\\/]+/);
  let current = canonicalRoot;
  for (let i = 0; i < parts.length; i++) {
    current = path.join(current, parts[i]!);
    const info = await lstat(current);
    if (info.isSymbolicLink()) {
      throw new Error("Symbolic links and reparse points are not allowed.");
    }
    if (i === parts.length - 1 && !info.isFile()) {
      throw new Error("Target is not a regular file.");
    }
  }
  const resolved = await realpath(current);
  const relative = path.relative(canonicalRoot, resolved);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Resolved file escapes workspace root.");
  }
  return resolved;
}

async function collectDirectoryFiles(
  rootDirectory: string,
): Promise<Map<string, { revision: string; sizeBytes: number }>> {
  const result = new Map<string, { revision: string; sizeBytes: number }>();
  const canonicalRoot = await realpath(rootDirectory);

  const walk = async (dir: string, relPrefix: string): Promise<void> => {
    if (result.size >= MAX_FILES) return;
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (result.size >= MAX_FILES) break;
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const fullPath = path.join(dir, entry.name);
      const info = await lstat(fullPath).catch(() => null);
      if (!info || info.isSymbolicLink()) continue;
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (info.isDirectory()) {
        await walk(fullPath, rel);
      } else if (info.isFile()) {
        const bytes = await readFile(fullPath).catch(() => null);
        if (!bytes) continue;
        result.set(rel, {
          revision: sha256Buffer(bytes),
          sizeBytes: bytes.byteLength,
        });
      }
    }
  };

  await walk(canonicalRoot, "");
  return result;
}

async function resolveGitSubtree(
  rootDirectory: string,
): Promise<{ isGitBacked: boolean; gitPrefix?: string }> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["rev-parse", "--show-toplevel"],
      { cwd: rootDirectory },
    );
    const topLevel = await realpath(stdout.trim());
    const canonicalRoot = await realpath(rootDirectory);
    const rel = path.relative(topLevel, canonicalRoot);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      return { isGitBacked: false };
    }
    await execFileAsync("git", ["rev-parse", "--verify", "HEAD"], { cwd: rootDirectory });
    return {
      isGitBacked: true,
      gitPrefix: rel ? rel.split(path.sep).join("/") : "",
    };
  } catch {
    return { isGitBacked: false };
  }
}

function isValidGitRef(ref: string): boolean {
  if (!ref || ref.startsWith("-") || ref.startsWith("/") || ref.endsWith("/")) {
    return false;
  }
  if (ref.includes("..") || ref.includes("//")) {
    return false;
  }
  return /^[a-zA-Z0-9._/-]+$/.test(ref);
}

async function collectGitTree(
  rootDirectory: string,
  ref: string,
  _gitPrefix: string,
): Promise<Map<string, { revision: string; sizeBytes: number }>> {
  if (!isValidGitRef(ref)) {
    throw new Error("Invalid Git ref.");
  }
  const { stdout } = await execFileAsync(
    "git",
    ["ls-tree", "-r", "-l", "-z", ref, "--", "."],
    { cwd: rootDirectory, maxBuffer: 2 * 1024 * 1024 },
  );
  const result = new Map<string, { revision: string; sizeBytes: number }>();
  for (const record of stdout.split("\0")) {
    if (!record) continue;
    const tabIdx = record.indexOf("\t");
    if (tabIdx === -1) continue;
    const meta = record.slice(0, tabIdx).trim().split(/\s+/);
    if (meta[0] === "120000" || meta[1] !== "blob") continue;
    const relPath = record.slice(tabIdx + 1);
    if (!relPath || relPath.startsWith("..")) continue;
    const size = Number(meta[3] ?? 0);
    const blob = await readGitBlob(rootDirectory, ref, _gitPrefix, relPath);
    if (!blob) continue;
    result.set(relPath, {
      revision: sha256Buffer(blob),
      sizeBytes: Number.isFinite(size) ? size : blob.byteLength,
    });
    if (result.size >= MAX_FILES) break;
  }
  return result;
}

async function readGitBlob(
  rootDirectory: string,
  ref: string,
  gitPrefix: string,
  relPath: string,
): Promise<Buffer | null> {
  assertSafeRelativePath(relPath);
  if (!isValidGitRef(ref)) {
    return null;
  }
  const repoRelPath = gitPrefix ? `${gitPrefix}/${relPath}` : relPath;
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["show", `${ref}:${repoRelPath}`],
      { cwd: rootDirectory, encoding: "buffer", maxBuffer: MAX_MEDIA_BYTES + 1024 },
    );
    return stdout;
  } catch {
    return null;
  }
}

async function atomicWriteFile(filePath: string, text: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temp = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, text, "utf8");
    await rename(temp, filePath);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
}

function sha256Buffer(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

const PROJECT_COMPANION_TEXT_EXTS = new Set([".txt", ".md", ".json", ".yaml", ".yml"]);
const PACK_AUTHORABLE_TEXT_EXTS = new Set([
  ".json",
  ".yaml",
  ".yml",
  ".md",
  ".txt",
  ".css",
  ".html",
  ".svg",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
]);

function isEditablePathForOwner(ownerKind: "project" | "pack", relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, "/");
  const ext = path.extname(normalized).toLowerCase();
  if (ownerKind === "project") {
    if (normalized === "demo.yaml") return true;
    if (/^editions\/[^/]+\/edition\.yaml$/u.test(normalized)) return true;
    if (normalized.startsWith("references/") && PROJECT_COMPANION_TEXT_EXTS.has(ext)) {
      return true;
    }
    return false;
  }
  if (normalized === "workspace.json" || normalized.startsWith("out/")) {
    return false;
  }
  return PACK_AUTHORABLE_TEXT_EXTS.has(ext);
}

function isProbablyText(bytes: Buffer): boolean {
  return !bytes.includes(0);
}

function decodeUtf8Text(bytes: Buffer): string | null {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export function computeLineDiff(beforeText: string, afterText: string): WorkspaceFileDiffLine[] {
  const a = beforeText ? beforeText.split(/\r?\n/) : [];
  const b = afterText ? afterText.split(/\r?\n/) : [];
  const m = a.length;
  const n = b.length;
  if (m + n > 4000) {
    return [
      ...a.map((text, idx): WorkspaceFileDiffLine => ({ type: "del", text, oldLine: idx + 1 })),
      ...b.map((text, idx): WorkspaceFileDiffLine => ({ type: "add", text, newLine: idx + 1 })),
    ];
  }
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i]![j] = a[i] === b[j]
        ? dp[i + 1]![j + 1]! + 1
        : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const lines: WorkspaceFileDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      lines.push({ type: "context", text: a[i]!, oldLine: i + 1, newLine: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      lines.push({ type: "del", text: a[i]!, oldLine: i + 1 });
      i++;
    } else {
      lines.push({ type: "add", text: b[j]!, newLine: j + 1 });
      j++;
    }
  }
  while (i < m) {
    lines.push({ type: "del", text: a[i]!, oldLine: i + 1 });
    i++;
  }
  while (j < n) {
    lines.push({ type: "add", text: b[j]!, newLine: j + 1 });
    j++;
  }
  return lines;
}

const ownerSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("project"),
    ownerId: z.string().min(1),
  }),
  z.strictObject({
    kind: z.literal("pack"),
    ownerId: z.string().min(1),
    lifecycle: z.enum(["draft", "intake", "accepted"]),
    version: z.string().min(1).optional(),
  }),
]);

const listRequestSchema = z.strictObject({
  owner: ownerSchema,
  snapshotRef: z.string().min(1).optional(),
  baseRef: z.string().min(1).optional(),
});

const readRequestSchema = z.strictObject({
  owner: ownerSchema,
  snapshotRef: z.string().min(1),
  baseRef: z.string().min(1).optional(),
  fileId: z.string().min(1),
});

const saveRequestSchema = z.strictObject({
  owner: ownerSchema,
  snapshotRef: z.string().min(1),
  baseRef: z.string().min(1).optional(),
  fileId: z.string().min(1),
  expectedFileRevision: z.string().min(1),
  expectedWorkspaceRevision: z.string().min(1),
  text: z.string(),
});

function normalizeOwner(owner: z.infer<typeof ownerSchema>): WorkspaceFileOwnerRef {
  if (owner.kind === "project") {
    return { kind: "project", ownerId: owner.ownerId };
  }
  return {
    kind: "pack",
    ownerId: owner.ownerId,
    lifecycle: owner.lifecycle,
    ...(owner.version ? { version: owner.version } : {}),
  };
}

function parseListRequest(value: unknown) {
  const parsed = listRequestSchema.parse(value);
  return {
    owner: normalizeOwner(parsed.owner),
    ...(parsed.snapshotRef ? { snapshotRef: parsed.snapshotRef } : {}),
    ...(parsed.baseRef ? { baseRef: parsed.baseRef } : {}),
  };
}

function parseReadRequest(value: unknown) {
  const parsed = readRequestSchema.parse(value);
  return {
    owner: normalizeOwner(parsed.owner),
    snapshotRef: parsed.snapshotRef,
    ...(parsed.baseRef ? { baseRef: parsed.baseRef } : {}),
    fileId: parsed.fileId,
  };
}

function parseSaveRequest(value: unknown) {
  const parsed = saveRequestSchema.parse(value);
  return {
    owner: normalizeOwner(parsed.owner),
    snapshotRef: parsed.snapshotRef,
    ...(parsed.baseRef ? { baseRef: parsed.baseRef } : {}),
    fileId: parsed.fileId,
    expectedFileRevision: parsed.expectedFileRevision,
    expectedWorkspaceRevision: parsed.expectedWorkspaceRevision,
    text: parsed.text,
  };
}
