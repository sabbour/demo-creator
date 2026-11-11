import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { PackWorkspaceSnapshotV1 } from "../shared/pack-creator.js";
import type { PackWorkspaceListItemV1 } from "../shared/pack-creator-api.js";
import {
  packHashSchema,
  packIdSchema,
  packLimitsV1,
  packPathSchema,
  packRevisionSchema,
  packRuntimeProfileV1,
  type PackFileV1,
  type PackManifestV1,
} from "../shared/packs.js";
import {
  computePackCandidateHash,
  validatePackPackageBytes,
  validatePackWorkspaceSnapshot,
  type PackSha256V1,
} from "../shared/pack-validation.js";

export interface PackDraftFileV1 {
  path: string;
  bytes: Uint8Array;
}

export interface PackDraftPackageV1 {
  manifest: PackManifestV1;
  manifestYaml: string;
  files: PackDraftFileV1[];
}

export interface PackStoredWorkspaceV1 {
  snapshot: PackWorkspaceSnapshotV1;
  draftPackage: PackDraftPackageV1 | null;
}

export interface PackStoreExpectedV1 {
  workspaceRevision: number;
  candidateId: string | null;
  candidateRevision: number | null;
  candidateHash: string | null;
}

export interface PackStoreFileSystem {
  mkdir(path: string, options: { recursive: true; mode?: number }): Promise<unknown>;
  readdir(path: string, options: { withFileTypes: true }): Promise<Array<{
    name: string;
    isDirectory(): boolean;
    isSymbolicLink(): boolean;
  }>>;
  lstat(path: string): Promise<{
    isDirectory(): boolean;
    isFile(): boolean;
    isSymbolicLink(): boolean;
    size: number;
  }>;
  readFile(path: string): Promise<Buffer>;
  writeFile(path: string, data: Uint8Array, options: { flag: "wx"; mode?: number }): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  unlink(path: string): Promise<void>;
}

const nodeFileSystem: PackStoreFileSystem = {
  mkdir: (directory, options) => mkdir(directory, options),
  readdir: (directory, options) => readdir(directory, options),
  lstat: (file) => lstat(file),
  readFile: (file) => readFile(file),
  writeFile: (file, bytes, options) => writeFile(file, bytes, options),
  rename: (from, to) => rename(from, to),
  unlink: (file) => unlink(file),
};

const storedSnapshotSchema = z.strictObject({
  schemaVersion: z.literal(1),
  snapshot: z.unknown(),
});
const storedDraftSchema = z.strictObject({
  schemaVersion: z.literal(1),
  candidateId: packIdSchema,
  candidateRevision: packRevisionSchema,
  candidateHash: packHashSchema,
  manifestYaml: z.string().min(1).max(packLimitsV1.sourceBytes),
  files: z.array(z.strictObject({
    path: packPathSchema,
    contentBase64: z.string().max(44_739_244),
  })).max(packLimitsV1.files),
});

function hash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function candidateMime(role: PackFileV1["role"]): PackFileV1["mime"] {
  if (role === "source") return "text/typescript";
  if (role === "style") return "text/css";
  return "application/json";
}

function sameCandidate(
  candidate: PackWorkspaceSnapshotV1["candidate"],
  expected: PackStoreExpectedV1,
): boolean {
  return candidate?.candidateId === expected.candidateId &&
    candidate?.revision === expected.candidateRevision &&
    candidate?.contentHash === expected.candidateHash;
}

export class PackStore {
  private readonly workspaceRoot: string;
  private readonly savingWorkspaces = new Set<string>();

  constructor(
    userDataDirectory: string,
    private readonly fileSystem: PackStoreFileSystem = nodeFileSystem,
    private readonly sha256: PackSha256V1 = hash,
  ) {
    this.workspaceRoot = path.resolve(userDataDirectory, "pack-workspaces");
  }

  async loadWorkspace(workspaceId: string): Promise<PackStoredWorkspaceV1 | null> {
    packIdSchema.parse(workspaceId);
    const directory = this.workspaceDirectory(workspaceId);
    if (!await this.isRegularDirectory(directory)) return null;
    const storedBytes = await this.readRegularFile(path.join(directory, "workspace.json"));
    if (!storedBytes) return null;
    let raw: unknown;
    try {
      raw = JSON.parse(storedBytes.toString("utf8"));
    } catch {
      throw new Error("The saved Pack workspace is not valid JSON.");
    }

    const stored = storedSnapshotSchema.parse(raw);
    const snapshot = validatePackWorkspaceSnapshot(stored.snapshot, this.sha256);
    if (snapshot.workspaceId !== workspaceId) throw new Error("The saved Pack workspace identity changed.");
    if (!snapshot.candidate) return { snapshot, draftPackage: null };
    const draftPath = path.join(directory, this.draftFileName(
      snapshot.revision,
      snapshot.candidate.candidateId,
      snapshot.candidate.revision,
      snapshot.candidate.contentHash,
    ));
    const draftBytes = await this.readRegularFile(draftPath) ?? await this.readRegularFile(path.join(
      directory,
      this.legacyDraftFileName(
        snapshot.candidate.candidateId,
        snapshot.candidate.revision,
        snapshot.candidate.contentHash,
      ),
    ));
    if (!draftBytes) throw new Error("The saved Pack candidate is missing.");
    const draft = this.parseDraft(draftBytes, snapshot);
    return { snapshot, draftPackage: draft };
  }

  async saveReference(workspaceId: string, referenceId: string, address: string): Promise<void> {
    packIdSchema.parse(workspaceId);
    packIdSchema.parse(referenceId);
    const url = parseReferenceAddress(address);
    const directory = this.workspaceDirectory(workspaceId);
    await this.ensureDirectory(this.workspaceRoot);
    await this.ensureDirectory(directory);
    const target = path.join(directory, `reference-${hash(Buffer.from(referenceId, "utf8"))}.json`);
    await this.atomicWrite(target, Buffer.from(JSON.stringify({ referenceId, url }), "utf8"), true);
  }

  async resolveReference(workspaceId: string, referenceId: string): Promise<string | null> {
    packIdSchema.parse(workspaceId);
    packIdSchema.parse(referenceId);
    const directory = this.workspaceDirectory(workspaceId);
    if (!await this.isRegularDirectory(directory)) return null;
    const target = path.join(directory, `reference-${hash(Buffer.from(referenceId, "utf8"))}.json`);
    const bytes = await this.readRegularFile(target);
    if (!bytes) return null;
    if (bytes.length > 16_384) throw new Error("The Pack reference is invalid.");
    const record = z.strictObject({
      referenceId: packIdSchema,
      url: z.string().max(8192)
    }).parse(JSON.parse(bytes.toString("utf8")));
    if (record.referenceId !== referenceId) throw new Error("The Pack reference changed.");
    return parseReferenceAddress(record.url);
  }

  async listReferences(workspaceId: string): Promise<Array<{ referenceId: string; url: string }>> {
    packIdSchema.parse(workspaceId);
    const directory = this.workspaceDirectory(workspaceId);
    if (!await this.isRegularDirectory(directory)) return [];
    const entries = await this.fileSystem.readdir(directory, { withFileTypes: true });
    const references: Array<{ referenceId: string; url: string }> = [];
    for (const entry of entries) {
      if (!/^reference-[a-f0-9]{64}\.json$/u.test(entry.name)) continue;
      const bytes = await this.readRegularFile(path.join(directory, entry.name));
      if (!bytes || bytes.length > 16_384) throw new Error("The Pack reference is invalid.");
      const record = z.strictObject({
        referenceId: packIdSchema,
        url: z.string().max(8192)
      }).parse(JSON.parse(bytes.toString("utf8")));
      if (entry.name !== `reference-${hash(Buffer.from(record.referenceId, "utf8"))}.json`) {
        throw new Error("The Pack reference changed.");
      }
      references.push({ referenceId: record.referenceId, url: parseReferenceAddress(record.url) });
    }
    return references;
  }

  async listWorkspaces(): Promise<PackWorkspaceListItemV1[]> {
    if (!await this.isRegularDirectory(this.workspaceRoot)) return [];
    const entries = await this.fileSystem.readdir(this.workspaceRoot, { withFileTypes: true });
    const workspaces: PackWorkspaceListItemV1[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const directory = path.join(this.workspaceRoot, entry.name);
      if (!await this.isRegularDirectory(directory)) continue;
      const bytes = await this.readRegularFile(path.join(directory, "workspace.json"));
      if (!bytes) continue;
      let raw: unknown;
      try { raw = JSON.parse(bytes.toString("utf8")); }
      catch { throw new Error("A saved Pack workspace is not valid JSON."); }
      const stored = storedSnapshotSchema.parse(raw);
      const snapshot = validatePackWorkspaceSnapshot(stored.snapshot, this.sha256);
      if (entry.name !== path.basename(this.workspaceDirectory(snapshot.workspaceId))) {
        throw new Error("A saved Pack workspace identity does not match its storage key.");
      }
      const candidate = snapshot.candidate;
      workspaces.push({
        workspaceId: snapshot.workspaceId,
        revision: snapshot.revision,
        brief: snapshot.brief,
        candidate: candidate ? {
          candidateId: candidate.candidateId,
          revision: candidate.revision,
          contentHash: candidate.contentHash,
          name: candidate.output.identity.name,
          version: candidate.output.identity.version,
        } : null,
      });
    }
    return workspaces.sort((left, right) => left.workspaceId.localeCompare(right.workspaceId));
  }

  async saveBrief(
    snapshotValue: PackWorkspaceSnapshotV1,
    expected: PackStoreExpectedV1,
    assertOwnerCurrent?: () => void,
  ): Promise<void> {
    const snapshot = validatePackWorkspaceSnapshot(snapshotValue, this.sha256);
    if (snapshot.candidate || snapshot.selectedEvidence.length > 0) {
      throw new Error("Brief-only persistence cannot save a candidate or selected evidence.");
    }
    if (this.savingWorkspaces.has(snapshot.workspaceId)) {
      throw new Error("Another Pack save is in progress. Try again after it completes.");
    }
    this.savingWorkspaces.add(snapshot.workspaceId);
    try {
      await this.commitBrief(snapshot, expected, assertOwnerCurrent);
    } finally {
      this.savingWorkspaces.delete(snapshot.workspaceId);
    }
  }

  async saveDraft(
    snapshotValue: PackWorkspaceSnapshotV1,
    draftPackage: PackDraftPackageV1,
    expected: PackStoreExpectedV1,
    assertOwnerCurrent?: () => void,
  ): Promise<void> {
    const snapshot = validatePackWorkspaceSnapshot(snapshotValue, this.sha256);
    if (!snapshot.candidate) throw new Error("A current Pack candidate is required.");
    this.validateDraft(snapshot, draftPackage);
    if (this.savingWorkspaces.has(snapshot.workspaceId)) {
      throw new Error("Another Pack save is in progress. Try again after it completes.");
    }
    this.savingWorkspaces.add(snapshot.workspaceId);
    try {
      await this.commitDraft(snapshot, draftPackage, expected, assertOwnerCurrent);
    } finally {
      this.savingWorkspaces.delete(snapshot.workspaceId);
    }
  }

  private async commitDraft(
    snapshot: PackWorkspaceSnapshotV1,
    draftPackage: PackDraftPackageV1,
    expected: PackStoreExpectedV1,
    assertOwnerCurrent?: () => void,
  ): Promise<void> {
    assertOwnerCurrent?.();
    if (!snapshot.candidate) throw new Error("A current Pack candidate is required.");
    const directory = this.workspaceDirectory(snapshot.workspaceId);
    await this.ensureDirectory(this.workspaceRoot);
    await this.ensureDirectory(directory);

    const currentBytes = await this.readRegularFile(path.join(directory, "workspace.json"));
    if (currentBytes) {
      let raw: unknown;
      try { raw = JSON.parse(currentBytes.toString("utf8")); }
      catch { throw new Error("The saved Pack workspace is not valid JSON. No draft was changed."); }
      const currentEnvelope = storedSnapshotSchema.parse(raw);
      const current = validatePackWorkspaceSnapshot(currentEnvelope.snapshot, this.sha256);
      if (current.revision !== expected.workspaceRevision || !sameCandidate(current.candidate, expected)) {
        throw new Error("The saved Pack workspace or candidate changed. Reload before saving.");
      }
      if (current.workspaceId !== snapshot.workspaceId) throw new Error("The saved Pack workspace identity changed.");
    } else if (expected.workspaceRevision !== 0 || expected.candidateId !== null ||
        expected.candidateRevision !== null || expected.candidateHash !== null) {
      throw new Error("The saved Pack workspace changed. Reload before saving.");
    }

    const storedDraft = this.serializeDraft(snapshot, draftPackage);
    const draftPath = path.join(directory, this.draftFileName(
      snapshot.revision,
      snapshot.candidate.candidateId,
      snapshot.candidate.revision,
      snapshot.candidate.contentHash,
    ));
    const existingDraft = await this.readRegularFile(draftPath);
    if (existingDraft) {
      if (!existingDraft.equals(storedDraft)) throw new Error("A different Pack candidate already uses this revision.");
    } else {
      assertOwnerCurrent?.();
      await this.atomicWrite(draftPath, storedDraft, false, assertOwnerCurrent);
    }
    const envelope = Buffer.from(JSON.stringify({ schemaVersion: 1, snapshot }), "utf8");
    assertOwnerCurrent?.();
    await this.atomicWrite(path.join(directory, "workspace.json"), envelope, true, assertOwnerCurrent);
  }

  private async commitBrief(
    snapshot: PackWorkspaceSnapshotV1,
    expected: PackStoreExpectedV1,
    assertOwnerCurrent?: () => void,
  ): Promise<void> {
    assertOwnerCurrent?.();
    const directory = this.workspaceDirectory(snapshot.workspaceId);
    await this.ensureDirectory(this.workspaceRoot);
    await this.ensureDirectory(directory);
    const workspacePath = path.join(directory, "workspace.json");
    const currentBytes = await this.readRegularFile(workspacePath);
    if (currentBytes) {
      let raw: unknown;
      try { raw = JSON.parse(currentBytes.toString("utf8")); }
      catch { throw new Error("The saved Pack workspace is not valid JSON. No brief was changed."); }
      const currentEnvelope = storedSnapshotSchema.parse(raw);
      const current = validatePackWorkspaceSnapshot(currentEnvelope.snapshot, this.sha256);
      if (current.workspaceId !== snapshot.workspaceId ||
          current.revision !== expected.workspaceRevision ||
          !sameCandidate(current.candidate, expected)) {
        throw new Error("The saved Pack workspace changed. Reload before saving the brief.");
      }
      if (current.candidate) throw new Error("A saved candidate requires draft persistence.");
    } else if (expected.workspaceRevision !== 0 || expected.candidateId !== null ||
        expected.candidateRevision !== null || expected.candidateHash !== null) {
      throw new Error("The saved Pack workspace changed. Reload before saving the brief.");
    }
    assertOwnerCurrent?.();
    await this.atomicWrite(
      workspacePath,
      Buffer.from(JSON.stringify({ schemaVersion: 1, snapshot }), "utf8"),
      true,
      assertOwnerCurrent,
    );
  }

  private validateDraft(snapshot: PackWorkspaceSnapshotV1, draftPackage: PackDraftPackageV1): void {
    const candidate = snapshot.candidate!;
    const manifest = draftPackage.manifest;
    const snapshotBuildMatches = snapshot.build === null
      ? manifest.build.status === "not-run"
      : JSON.stringify(snapshot.build) === JSON.stringify(manifest.build);
    if (computePackCandidateHash(candidate.output, this.sha256) !== candidate.contentHash ||
        !snapshotBuildMatches ||
        manifest.status !== "draft" ||
        manifest.productBuild.status !== "missing" || manifest.rights.status !== "unresolved" ||
        manifest.identity.packId !== candidate.output.identity.packId ||
        manifest.identity.version !== candidate.output.identity.version ||
        JSON.stringify(manifest.compatibility) !== JSON.stringify(candidate.output.compatibility) ||
        manifest.runtimeManifestHash !== hash(new TextEncoder().encode(JSON.stringify(packRuntimeProfileV1))) ||
        manifest.build.binding.candidateId !== candidate.candidateId ||
        manifest.build.binding.candidateRevision !== candidate.revision ||
        manifest.build.binding.candidateHash !== candidate.contentHash ||
        manifest.build.binding.runtimeManifestHash !== manifest.runtimeManifestHash ||
        manifest.components.some((component) => manifest.build.status === "succeeded"
          ? component.builtEntry === null || component.buildHash !== manifest.build.buildHash
          : component.builtEntry !== null || component.buildHash !== null) ||
        manifest.validation.some((record) => record.check !== "schema" && record.check !== "build" && record.status === "passing") ||
        (manifest.build.status === "succeeded"
          ? manifest.validation.find((record) => record.check === "build")?.status !== "passing"
          : manifest.validation.find((record) => record.check === "build")?.status === "passing") ||
        manifest.validation.find((record) => record.check === "schema")?.status !== "passing") {
      throw new Error("The saved Pack candidate does not match its materialized package.");
    }
    const result = validatePackPackageBytes(
      new TextEncoder().encode(draftPackage.manifestYaml),
      draftPackage.files.map((file) => ({ path: file.path, kind: "file" as const, bytes: file.bytes })),
      this.sha256,
    );
    if (JSON.stringify(result.manifest) !== JSON.stringify(draftPackage.manifest)) {
      throw new Error("The Pack manifest changed during materialization.");
    }
    const listed = new Map(draftPackage.files.map((file) => [file.path, file.bytes]));
    const inventory = new Map(manifest.files.map((file) => [file.path, file]));
    for (const source of candidate.output.files) {
      const bytes = listed.get(source.path);
      const file = inventory.get(source.path);
      if (!bytes || !file || file.role !== source.role || file.mime !== candidateMime(source.role) ||
          Buffer.from(bytes).toString("utf8") !== source.content) {
        throw new Error(`The Pack source file "${source.path}" does not match the editable candidate.`);
      }
    }
    const authorableComponents = manifest.components.map((component) =>
      Object.fromEntries(Object.entries(component).filter(([key]) =>
        !["builtEntry", "sourceHash", "buildHash"].includes(key))));
    const expectedFileCount = candidate.output.files.length + manifest.references.length +
      manifest.references.filter((receipt) => receipt.rights.status === "reviewed").length +
      manifest.build.outputs.length;
    if (JSON.stringify(authorableComponents) !== JSON.stringify(candidate.output.components) ||
        manifest.files.length !== expectedFileCount) {
      throw new Error("The Pack component or file inventory changed during materialization.");
    }
    if (manifest.references.length !== candidate.output.selectedEvidenceIds.length ||
        manifest.assets.length !== candidate.output.selectedAssetIds.length) {
      throw new Error("The Pack evidence inventory does not match the editable candidate.");
    }
    for (const evidenceId of candidate.output.selectedEvidenceIds) {
      const savedReceipt = manifest.references.find((receipt) => receipt.evidenceId === evidenceId);
      const sourceReceipt = snapshot.selectedEvidence.find((receipt) => receipt.evidenceId === evidenceId);
      if (!savedReceipt || !sourceReceipt) throw new Error("The Pack evidence receipt is missing.");
      if (savedReceipt.rights.status !== "reviewed" || sourceReceipt.rights.status !== "reviewed") {
        throw new Error("The Pack evidence rights changed during materialization.");
      }
      const { filePath: _savedPath, rights: savedRights, ...savedMetadata } = savedReceipt;
      const { filePath: _sourcePath, rights: sourceRights, ...sourceMetadata } = sourceReceipt;
      const { licensePath: _savedLicensePath, ...savedRightsMetadata } = savedRights;
      const { licensePath: _sourceLicensePath, ...sourceRightsMetadata } = sourceRights;
      if (JSON.stringify(savedMetadata) !== JSON.stringify(sourceMetadata) ||
          JSON.stringify(savedRightsMetadata) !== JSON.stringify(sourceRightsMetadata)) {
        throw new Error("A Pack evidence receipt changed during materialization.");
      }
    }
    for (const assetId of candidate.output.selectedAssetIds) {
      if (!manifest.assets.some((asset) =>
        asset.assetId === assetId && manifest.references.some((receipt) =>
          receipt.evidenceId === asset.evidenceId && receipt.assetId === assetId &&
          receipt.filePath === asset.filePath))) {
        throw new Error("A Pack asset is not backed by its selected receipt.");
      }
    }
    const sourceHash = hash(new TextEncoder().encode(JSON.stringify(manifest.components.map((component) => [
      component.componentId, inventory.get(component.sourceEntry)?.sha256,
    ]))));
    const styleHash = hash(new TextEncoder().encode(JSON.stringify(manifest.files
      .filter((file) => file.role === "style")
      .map((file) => [file.path, file.byteCount, file.sha256]))));
    const assetHash = hash(new TextEncoder().encode(JSON.stringify(manifest.assets.map((asset) => [
      asset.assetId, asset.filePath, inventory.get(asset.filePath)?.sha256,
    ]))));
    if (manifest.build.binding.sourceHash !== sourceHash ||
        manifest.build.binding.styleHash !== styleHash ||
        manifest.build.binding.assetHash !== assetHash) {
      throw new Error("The Pack source hashes do not match the inspected package files.");
    }
  }

  private parseDraft(bytes: Buffer, snapshot: PackWorkspaceSnapshotV1): PackDraftPackageV1 {
    let raw: unknown;
    try { raw = JSON.parse(bytes.toString("utf8")); }
    catch { throw new Error("The saved Pack candidate is not valid JSON."); }
    const draft = storedDraftSchema.parse(raw);
    const candidate = snapshot.candidate!;
    if (draft.candidateId !== candidate.candidateId || draft.candidateRevision !== candidate.revision ||
        draft.candidateHash !== candidate.contentHash) {
      throw new Error("The saved Pack candidate revision does not match the workspace.");
    }
    const files = draft.files.map((file) => {
      const content = Buffer.from(file.contentBase64, "base64");
      if (content.toString("base64") !== file.contentBase64) {
        throw new Error(`The saved Pack file "${file.path}" is not canonical base64.`);
      }
      return { path: file.path, bytes: content };
    });
    const result = validatePackPackageBytes(
      new TextEncoder().encode(draft.manifestYaml),
      files.map((file) => ({ ...file, kind: "file" as const })),
      this.sha256,
    );
    const materialized = { manifest: result.manifest, manifestYaml: draft.manifestYaml, files };
    this.validateDraft(snapshot, materialized);
    return materialized;
  }

  private serializeDraft(snapshot: PackWorkspaceSnapshotV1, draftPackage: PackDraftPackageV1): Buffer {
    const candidate = snapshot.candidate!;
    return Buffer.from(JSON.stringify({
      schemaVersion: 1,
      candidateId: candidate.candidateId,
      candidateRevision: candidate.revision,
      candidateHash: candidate.contentHash,
      manifestYaml: draftPackage.manifestYaml,
      files: draftPackage.files.map((file) => ({
        path: file.path,
        contentBase64: Buffer.from(file.bytes).toString("base64"),
      })),
    }), "utf8");
  }

  private async atomicWrite(
    target: string,
    bytes: Buffer,
    replace: boolean,
    assertOwnerCurrent?: () => void,
  ): Promise<void> {
    assertOwnerCurrent?.();
    const existing = await this.readRegularFile(target);
    if (existing && !replace) throw new Error("A Pack candidate revision already exists.");
    const temporary = `${target}.${randomUUID()}.tmp`;
    assertOwnerCurrent?.();
    await this.fileSystem.writeFile(temporary, bytes, { flag: "wx", mode: 0o600 });
    try {
      const staged = await this.readRegularFile(temporary);
      if (!staged?.equals(bytes)) throw new Error("The staged Pack save did not verify.");
      assertOwnerCurrent?.();
      await this.fileSystem.rename(temporary, target);
    } catch (error) {
      await this.fileSystem.unlink(temporary).catch(() => undefined);
      throw error;
    }
  }

  workspaceDirectory(workspaceId: string): string {
    packIdSchema.parse(workspaceId);
    const key = this.sha256(new TextEncoder().encode(workspaceId));
    return path.join(this.workspaceRoot, key);
  }

  private draftFileName(
    workspaceRevision: number,
    candidateId: string,
    candidateRevision: number,
    candidateHash: string,
  ): string {
    const key = this.sha256(new TextEncoder().encode(
      `${workspaceRevision}\0${candidateId}\0${candidateRevision}\0${candidateHash}`,
    ));
    return `candidate-${key}.json`;
  }

  private legacyDraftFileName(candidateId: string, revision: number, candidateHash: string): string {
    const key = this.sha256(new TextEncoder().encode(`${candidateId}\0${revision}\0${candidateHash}`));
    return `candidate-${key}.json`;
  }

  private async ensureDirectory(directory: string): Promise<void> {
    await this.fileSystem.mkdir(directory, { recursive: true, mode: 0o700 });
    if (!await this.isRegularDirectory(directory)) throw new Error("The Pack workspace path is not a regular directory.");
  }

  private async isRegularDirectory(directory: string): Promise<boolean> {
    try {
      const info = await this.fileSystem.lstat(directory);
      if (info.isSymbolicLink() || !info.isDirectory()) throw new Error("The Pack workspace path is not a regular directory.");
      return true;
    } catch (error) {
      if (isMissing(error)) return false;
      throw error;
    }
  }

  private async readRegularFile(file: string): Promise<Buffer | null> {
    try {
      const info = await this.fileSystem.lstat(file);
      if (info.isSymbolicLink() || !info.isFile()) throw new Error("A Pack workspace file is not a regular file.");
      return await this.fileSystem.readFile(file);
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }
}

function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function parseReferenceAddress(value: string): string {
  if (typeof value !== "string" || value.length > 8192) {
    throw new Error("Enter a valid website address.");
  }
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("Enter a valid website address."); }
  if ((url.protocol !== "http:" && url.protocol !== "https:") ||
      !url.hostname || url.username || url.password) {
    throw new Error("Enter an HTTP or HTTPS address without credentials.");
  }
  return url.toString();
}
