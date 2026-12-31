import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  packUsesLocalPatternDiagnostics,
  packUsesLocalTextDiagnostics,
  type PackWorkspaceSnapshotV1,
} from "../shared/pack-creator.js";
import { isPackPatternTextPositionDifference, packComponentSnapshotRetentionCount, packComponentTextOnlyEvidenceV1 } from "../shared/pack-usability.js";
import { packFidelityPolicyDefaultsV1 } from "../shared/pack-usability.js";
import {
  directorPackCreationBindingSchemaV1,
  packIntakeStateSchemaV1,
  type DirectorPackCreationBindingV1,
  type PackIntakeStateV1,
} from "../shared/pack-intake.js";
import {
  createPackChatState,
  parseStoredPackChoiceCardV1,
  parseStoredPackChatStateV1,
  packChatStateSchemaV1,
  type PackChatStateV1,
} from "../shared/pack-chat.js";
import type { PackWorkspaceListItemV1 } from "../shared/pack-creator-api.js";
import { activeCaptureTuples, captureIdentityGroupsMatch, captureIdentitySelection } from "../shared/pack-capture-identity.js";
import { reviewedCaptureGroupIds } from "../shared/pack-component-coverage.js";
import {
  packHashSchema,
  packIdSchema,
  packLimitsV1,
  packLimitsDependencyV1,
  packPathSchema,
  packRevisionSchema,
  packRuntimeProfileV1,
  packEvidenceReceiptSchemaV1,
  type PackFileV1,
  type PackEvidenceReceiptV1,
  type PackComponentManifest,
} from "../shared/packs.js";
import {
  computePackCandidateHash,
  runPackControlChecksV1,
  stringifyPackManifestYamlForFormat,
  validatePackPackageBytes,
  validatePackPackageBytesForFormat,
  validatePackWorkspaceSnapshot,
  type PackSha256V1,
} from "../shared/pack-validation.js";

export interface PackDraftFileV1 {
  path: string;
  bytes: Uint8Array;
}

export interface PackDraftPackageV1 {
  manifest: PackComponentManifest;
  manifestYaml: string;
  files: PackDraftFileV1[];
}

export interface PackStoredWorkspaceV1 {
  snapshot: PackWorkspaceSnapshotV1;
  draftPackage: PackDraftPackageV1 | null;
  evidence?: PackStoredEvidenceV1[];
  directorCreation?: DirectorPackCreationBindingV1;
}

export interface PackStoredEvidenceV1 {
  receipt: PackEvidenceReceiptV1;
  mimeType: string;
  bytes: Uint8Array;
  licenseBytes?: Uint8Array;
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
    isFile?(): boolean;
  }>>;
  lstat(path: string): Promise<{
    isDirectory(): boolean;
    isFile(): boolean;
    isSymbolicLink(): boolean;
    size: number;
    mtimeMs?: number;
  }>;
  readFile(path: string): Promise<Buffer>;
  writeFile(path: string, data: Uint8Array, options: { flag: "wx"; mode?: number }): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  unlink(path: string): Promise<void>;
  rm?(path: string, options: { recursive: true; force: true }): Promise<void>;
  realpath?(path: string): Promise<string>;
}

const nodeFileSystem: PackStoreFileSystem = {
  mkdir: (directory, options) => mkdir(directory, options),
  readdir: (directory, options) => readdir(directory, options),
  lstat: (file) => lstat(file),
  readFile: (file) => readFile(file),
  writeFile: (file, bytes, options) => writeFile(file, bytes, options),
  rename: (from, to) => rename(from, to),
  unlink: (file) => unlink(file),
  rm: (file, options) => rm(file, options),
  realpath: (file) => realpath(file),
};

const storedEvidenceSchema = z.strictObject({
  receipt: packEvidenceReceiptSchemaV1,
  mimeType: z.string().min(1).max(128),
  bytesBase64: z.string().max(44_739_244),
  licenseBase64: z.string().max(1_398_104).nullable(),
});
type StoredEvidenceEnvelope = z.infer<typeof storedEvidenceSchema>;
const storedSnapshotSchema = z.strictObject({
  schemaVersion: z.literal(1),
  snapshot: z.unknown(),
  evidence: z.array(storedEvidenceSchema).max(
    128 + packLimitsDependencyV1.icons).optional(),
  directorCreation: directorPackCreationBindingSchemaV1.optional(),
});
const storedDraftSchema = z.strictObject({
  schemaVersion: z.literal(1),
  candidateId: packIdSchema,
  candidateRevision: packRevisionSchema,
  candidateHash: packHashSchema,
  workspaceRevision: packRevisionSchema.optional(),
  manifestYaml: z.string().min(1).max(packLimitsDependencyV1.manifestBytes),
  files: z.array(z.strictObject({
    path: packPathSchema,
    contentBase64: z.string().max(44_739_244),
  })).max(packLimitsV1.files),
});

function hash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function renameWithWindowsRetry(
  fileSystem: PackStoreFileSystem,
  stage: string,
  target: string,
  assertOwnerCurrent?: () => void,
): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await fileSystem.rename(stage, target);
      return;
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error
        ? error.code
        : null;
      if (!["EPERM", "EACCES", "EBUSY"].includes(String(code)) || attempt === 4) throw error;
      await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
      assertOwnerCurrent?.();
    }
  }
}

function candidateMime(path: string, role: PackFileV1["role"]): PackFileV1["mime"] {
  if (role === "source") return "text/typescript";
  if (role === "style") return "text/css";
  if (role === "design" && path.endsWith(".md")) return "text/plain";
  return "application/json";
}

function sameCandidate(
  candidate: PackWorkspaceSnapshotV1["candidate"],
  expected: PackStoreExpectedV1,
): boolean {
  if (!candidate) {
    return expected.candidateId === null &&
      expected.candidateRevision === null &&
      expected.candidateHash === null;
  }
  return candidate?.candidateId === expected.candidateId &&
    candidate?.revision === expected.candidateRevision &&
    candidate?.contentHash === expected.candidateHash;
}

export class PackStore {
  private readonly workspaceRoot: string;
  private readonly intakeRoot: string;
  private readonly savingWorkspaces = new Map<string, {
    completion: Promise<void>;
    resolve: () => void;
  }>();
  private readonly deletingWorkspaces = new Set<string>();
  private readonly savingIntakes = new Map<string, {
    completion: Promise<void>;
    resolve: () => void;
  }>();
  private readonly workspaceReaderCounts = new Map<string, number>();
  private readonly pendingCandidatePrunes = new Set<string>();
  private readonly pruningWorkspaces = new Map<string, Promise<void>>();

  constructor(
    private readonly userDataDirectory: string,
    private readonly fileSystem: PackStoreFileSystem = nodeFileSystem,
    private readonly sha256: PackSha256V1 = hash,
  ) {
    this.workspaceRoot = path.resolve(userDataDirectory, "pack-workspaces");
    this.intakeRoot = path.resolve(userDataDirectory, "pack-intakes");
  }

  async loadPackIntake(intakeId: string): Promise<PackIntakeStateV1 | null> {
    packIdSchema.parse(intakeId);
    const bytes = await this.readRegularFile(path.join(this.intakeDirectory(intakeId), "intake.json"));
    if (!bytes) return null;
    if (bytes.length > 4 * 1024 * 1024) throw new Error("The saved Pack intake is too large.");
    let raw: unknown;
    try { raw = JSON.parse(bytes.toString("utf8")); }
    catch { throw new Error("The saved Pack intake is not valid JSON."); }
    const state = this.parseStoredPackIntake(raw);
    if (state.intakeId !== intakeId) throw new Error("The saved Pack intake identity changed.");
    return state;
  }

  async listPackIntakes(): Promise<PackIntakeStateV1[]> {
    if (!await this.isRegularDirectory(this.intakeRoot)) return [];
    const entries = await this.fileSystem.readdir(this.intakeRoot, { withFileTypes: true });
    const intakes: PackIntakeStateV1[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const directory = path.join(this.intakeRoot, entry.name);
      const bytes = await this.readRegularFile(path.join(directory, "intake.json"));
      if (!bytes) continue;
      if (bytes.length > 4 * 1024 * 1024) throw new Error("A saved Pack intake is too large.");
      let raw: unknown;
      try { raw = JSON.parse(bytes.toString("utf8")); }
      catch { throw new Error("A saved Pack intake is not valid JSON."); }
      const state = this.parseStoredPackIntake(raw);
      if (entry.name !== path.basename(this.intakeDirectory(state.intakeId))) {
        throw new Error("The saved Pack intake folder does not match its record.");
      }
      intakes.push(state);
    }
    return intakes.sort((left, right) => right.revision - left.revision);
  }

  async savePackIntake(
    stateValue: PackIntakeStateV1,
    expectedRevision: number | null,
  ): Promise<PackIntakeStateV1> {
    const state = packIntakeStateSchemaV1.parse(stateValue);
    if (expectedRevision !== null) packRevisionSchema.parse(expectedRevision);
    const saveKey = this.beginIntakeSave(state.intakeId);
    try {
      const directory = this.intakeDirectory(state.intakeId);
      const target = path.join(directory, "intake.json");
      const bytes = await this.readRegularFile(target);
      const current = bytes ? this.parseStoredPackIntake(JSON.parse(bytes.toString("utf8"))) : null;
      const serialized = Buffer.from(JSON.stringify(state), "utf8");
      if (current?.revision === state.revision && isDeepStrictEqual(current, state)) return state;
      if ((current?.revision ?? null) !== expectedRevision) {
        throw new Error("The saved Pack intake changed. Reload it before saving.");
      }
      if (current && state.revision <= current.revision) {
        throw new Error("The Pack intake revision must increase before saving.");
      }
      await this.ensureDirectory(this.intakeRoot);
      await this.ensureDirectory(directory);
      await this.atomicWrite(target, serialized, true);
      return state;
    } finally {
      this.endSave(this.savingIntakes, saveKey);
    }
  }

  async deletePackIntake(intakeId: string, expectedRevision: number): Promise<void> {
    packIdSchema.parse(intakeId);
    packRevisionSchema.parse(expectedRevision);
    const state = await this.loadPackIntake(intakeId);
    if (!state) return;
    if (state.revision !== expectedRevision) throw new Error("The saved Pack intake changed before it could be removed.");
    await this.fileSystem.unlink(path.join(this.intakeDirectory(intakeId), "intake.json"));
  }

  async delete(id: string): Promise<boolean> {
    const parsed = z.union([packIdSchema, packHashSchema]).parse(id);
    const saveKey = this.workspaceSaveKey(parsed);
    this.deletingWorkspaces.add(saveKey);
    const rawStorageKey = packHashSchema.safeParse(parsed).success ? parsed : null;
    const workspaceKey = rawStorageKey
      ? path.join(this.workspaceRoot, rawStorageKey)
      : this.workspaceDirectory(parsed);
    try {
      await this.savingWorkspaces.get(saveKey)?.completion;
      await this.savingIntakes.get(saveKey)?.completion;
      const workspace =
        await this.removeDirectoryInside(this.workspaceRoot, workspaceKey);
      const intakeKey = rawStorageKey
        ? path.join(this.intakeRoot, rawStorageKey)
        : this.intakeDirectory(parsed);
      const intake =
        await this.removeDirectoryInside(this.intakeRoot, intakeKey);
      const deleted = workspace || intake;
      if (!deleted) this.deletingWorkspaces.delete(saveKey);
      return deleted;
    } catch (error) {
      this.deletingWorkspaces.delete(saveKey);
      throw error;
    }
  }

  async loadWorkspace(workspaceId: string): Promise<PackStoredWorkspaceV1 | null> {
    packIdSchema.parse(workspaceId);
    await this.beginWorkspaceRead(workspaceId);
    try {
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
      return await this.loadStoredWorkspace(directory, raw, workspaceId);
    } finally {
      await this.endWorkspaceRead(workspaceId);
    }
  }

  private async loadStoredWorkspace(
    directory: string,
    raw: unknown,
    workspaceId: string,
  ): Promise<PackStoredWorkspaceV1> {
    const stored = storedSnapshotSchema.parse(raw);
    let snapshot = validatePackWorkspaceSnapshot(stored.snapshot, this.sha256);
    if (snapshot.workspaceId !== workspaceId) throw new Error("The saved Pack workspace identity changed.");
    if (!snapshot.candidate) {
      const evidence = this.parseStoredEvidence(stored.evidence ?? [], snapshot.selectedEvidence
        .filter((receipt) => stored.evidence?.some((item) => item.receipt.evidenceId === receipt.evidenceId)));
      return {
        snapshot,
        draftPackage: null,
        evidence,
        ...(stored.directorCreation ? { directorCreation: stored.directorCreation } : {}),
      };
    }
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
    if (!draftBytes) {
      throw new Error(`The saved Pack candidate is missing (workspace revision ${snapshot.revision}, ` +
        `candidate revision ${snapshot.candidate.revision}).`);
    }
    let draft = this.parseDraft(draftBytes, snapshot);
    ({ snapshot, draftPackage: draft } = this.sanitizeLegacyFidelity(snapshot, draft));
    const packagedEvidenceIds = new Set(draft.manifest.references.flatMap((receipt) =>
      "filePath" in receipt ? [receipt.evidenceId] : []));
    const supplementalEvidence = this.parseStoredEvidence(
      stored.evidence ?? [],
      draft.manifest.schemaVersion === 3
        ? snapshot.selectedEvidence.filter((receipt) =>
          stored.evidence?.some((item) =>
            item.receipt.evidenceId === receipt.evidenceId))
        : snapshot.selectedEvidence.filter((receipt) =>
          !packagedEvidenceIds.has(receipt.evidenceId)),
    );
    return {
      snapshot,
      draftPackage: draft,
      evidence: supplementalEvidence,
      ...(stored.directorCreation ? { directorCreation: stored.directorCreation } : {}),
    };
  }

  async saveDraftTextFile(
    workspaceId: string,
    relativePath: string,
    text: string,
    expectedRevision: string,
  ): Promise<{ workspaceRevision: string }> {
    packIdSchema.parse(workspaceId);
    const saveKey = await this.beginWorkspaceSave(workspaceId);
    try {
      const directory = this.workspaceDirectory(workspaceId);
      if (!await this.isRegularDirectory(directory)) {
        throw new Error("The Pack workspace directory is missing.");
      }
      const workspacePath = path.join(directory, "workspace.json");
      const currentBytes = await this.readRegularFile(workspacePath);
      if (!currentBytes) {
        throw new Error("The saved Pack workspace is missing.");
      }
      let raw: unknown;
      try {
        raw = JSON.parse(currentBytes.toString("utf8"));
      } catch {
        throw new Error("The saved Pack workspace is not valid JSON.");
      }
      const currentEnvelope = storedSnapshotSchema.parse(raw);
      const current = validatePackWorkspaceSnapshot(currentEnvelope.snapshot, this.sha256);
      if (current.workspaceId !== workspaceId) {
        throw new Error("The saved Pack workspace identity changed.");
      }
      if (String(current.revision) !== expectedRevision) {
        throw new Error("The saved Pack workspace changed. Reload before saving.");
      }

      const targetPath = await this.resolveSafeDraftTargetPath(directory, relativePath);
      await this.atomicWrite(targetPath, Buffer.from(text, "utf8"), true);

      const nextSnapshot: PackWorkspaceSnapshotV1 = {
        ...current,
        revision: current.revision + 1,
        build: null,
        creationTask: null,
      };
      const nextEnvelope = Buffer.from(
        JSON.stringify({
          schemaVersion: 1,
          snapshot: nextSnapshot,
          ...(currentEnvelope.evidence?.length ? { evidence: currentEnvelope.evidence } : {}),
          ...(currentEnvelope.directorCreation ? {
            directorCreation: currentEnvelope.directorCreation,
          } : {}),
        }),
        "utf8",
      );
      await this.atomicWrite(workspacePath, nextEnvelope, true);
      return { workspaceRevision: String(nextSnapshot.revision) };
    } finally {
      await this.endWorkspaceSave(saveKey);
    }
  }

  async loadChat(workspaceId: string, kind: "components" | "icons" = "components"): Promise<PackChatStateV1> {
    packIdSchema.parse(workspaceId);
    const directory = this.chatDirectory(workspaceId, kind);
    if (kind === "components") {
      if (!await this.loadWorkspace(workspaceId)) throw new Error("Save the Pack workspace before opening Pack Chat.");
    } else if (!await this.readRegularFile(path.join(directory, "workspace.json"))) {
      throw new Error("Save the icon Pack before opening Pack Chat.");
    }
    const bytes = await this.readRegularFile(path.join(directory, "chat.json"));
    if (!bytes) return createPackChatState(workspaceId);
    if (bytes.length > 8 * 1024 * 1024) throw new Error("The saved Pack Chat history is too large.");
    let raw: unknown;
    try { raw = JSON.parse(bytes.toString("utf8")); }
    catch { throw new Error("The saved Pack Chat history is not valid JSON."); }
    const state = parseStoredPackChatStateV1(raw);
    if (state.workspaceId !== workspaceId) throw new Error("The saved Pack Chat history belongs to another workspace.");
    return state;
  }

  async saveChat(
    stateValue: PackChatStateV1,
    expectedRevision: number,
    kind: "components" | "icons" = "components",
  ): Promise<PackChatStateV1> {
    const state = packChatStateSchemaV1.parse(stateValue);
    packRevisionSchema.parse(expectedRevision);
    const saveKey = await this.beginWorkspaceSave(state.workspaceId);
    try {
      const directory = this.chatDirectory(state.workspaceId, kind);
      if (kind === "components") {
        if (!await this.loadWorkspace(state.workspaceId)) throw new Error("Save the Pack workspace before saving Pack Chat.");
      } else if (!await this.readRegularFile(path.join(directory, "workspace.json"))) {
        throw new Error("Save the icon Pack before saving Pack Chat.");
      }
      const file = path.join(directory, "chat.json");
      const bytes = await this.readRegularFile(file);
      const current = bytes
        ? parseStoredPackChatStateV1(JSON.parse(bytes.toString("utf8")))
        : createPackChatState(state.workspaceId);
      if (current.workspaceId !== state.workspaceId || current.revision !== expectedRevision) {
        throw new Error("Pack Chat changed. Reload before saving.");
      }
      if (state.revision !== expectedRevision + 1) {
        throw new Error("Pack Chat revision is invalid.");
      }
      await this.atomicWrite(file, Buffer.from(JSON.stringify(state), "utf8"), true);
      return state;
    } finally {
      await this.endWorkspaceSave(saveKey);
    }
  }

  async saveReferenceAndBrief(
    snapshotValue: PackWorkspaceSnapshotV1,
    referenceId: string,
    address: string,
    expected: PackStoreExpectedV1,
    assertOwnerCurrent?: () => void,
    evidenceValue: readonly PackStoredEvidenceV1[] = [],
    draftPackage?: PackDraftPackageV1 | null,
  ): Promise<void> {
    const snapshot = validatePackWorkspaceSnapshot(snapshotValue, this.sha256);
    if (!snapshot.brief.sourceIds.includes(referenceId)) {
      throw new Error("The new Pack reference is not part of the saved brief.");
    }
    if (snapshot.candidate) {
      if (!draftPackage) throw new Error("A current Pack draft package is required.");
      this.validateDraft(snapshot, draftPackage);
    }
    packIdSchema.parse(referenceId);
    const url = parseReferenceAddress(address);
    const evidence = snapshot.candidate && draftPackage?.manifest.schemaVersion === 3 && !evidenceValue.length
      ? []
      : this.serializeEvidence(evidenceValue, snapshot.selectedEvidence, false);
    const saveKey = await this.beginWorkspaceSave(snapshot.workspaceId);
    let referenceCreated = false;
    const directory = this.workspaceDirectory(snapshot.workspaceId);
    const referencePath = path.join(directory, `reference-${hash(Buffer.from(referenceId, "utf8"))}.json`);
    try {
      assertOwnerCurrent?.();
      await this.ensureDirectory(this.workspaceRoot);
      await this.ensureDirectory(directory);
      await this.atomicWrite(referencePath, Buffer.from(JSON.stringify({ referenceId, url }), "utf8"), false, assertOwnerCurrent);
      referenceCreated = true;
      if (snapshot.candidate && draftPackage) {
        await this.commitDraft(snapshot, draftPackage, expected, evidence, assertOwnerCurrent);
      } else {
        await this.commitBrief(snapshot, expected, evidence, assertOwnerCurrent);
      }
    } catch (error) {
      if (referenceCreated) await this.fileSystem.unlink(referencePath).catch(() => undefined);
      throw error;
    } finally {
      await this.endWorkspaceSave(saveKey);
    }
  }

  async saveReference(workspaceId: string, referenceId: string, address: string): Promise<void> {
    packIdSchema.parse(workspaceId);
    packIdSchema.parse(referenceId);
    const url = parseReferenceAddress(address);
    const directory = this.workspaceDirectory(workspaceId);
    const saveKey = await this.beginWorkspaceSave(workspaceId);
    try {
      await this.ensureDirectory(this.workspaceRoot);
      await this.ensureDirectory(directory);
      const target = path.join(directory, `reference-${hash(Buffer.from(referenceId, "utf8"))}.json`);
      await this.atomicWrite(target, Buffer.from(JSON.stringify({ referenceId, url }), "utf8"), true);
    } finally {
      await this.endWorkspaceSave(saveKey);
    }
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
      await this.beginWorkspaceRead(entry.name);
      let raw: unknown = null;
      try {
        const bytes = await this.readRegularFile(path.join(directory, "workspace.json"));
        if (!bytes) continue;
        raw = JSON.parse(bytes.toString("utf8"));
        const stored = storedSnapshotSchema.parse(raw);
        const snapshotIdentity = validatePackWorkspaceSnapshot(
          stored.snapshot,
          this.sha256,
        ).workspaceId;
        const loaded = await this.loadStoredWorkspace(directory, stored, snapshotIdentity);
        const snapshot = loaded.snapshot;
        if (entry.name !== path.basename(this.workspaceDirectory(snapshot.workspaceId))) {
          throw new Error("The saved workspace name does not match its record.");
        }
        const candidate = snapshot.candidate;
        workspaces.push({
          kind: "draft",
          workspaceId: snapshot.workspaceId,
          revision: snapshot.revision,
          name: snapshot.brief.product.name,
          brief: snapshot.brief,
          packId: candidate?.output.identity.packId ?? null,
          candidate: candidate ? {
            candidateId: candidate.candidateId,
            revision: candidate.revision,
            contentHash: candidate.contentHash,
            name: candidate.output.identity.name,
            version: candidate.output.identity.version,
          } : null,
        });
      } catch (error) {
        const candidate = raw && typeof raw === "object" && "snapshot" in raw
          ? raw.snapshot
          : null;
        const snapshot = candidate && typeof candidate === "object" && "brief" in candidate
          ? candidate.brief
          : null;
        const product = snapshot && typeof snapshot === "object" && "product" in snapshot
          ? snapshot.product
          : null;
        const name = product && typeof product === "object" && "name" in product &&
          typeof product.name === "string" && product.name.trim()
          ? product.name.slice(0, 4096)
          : null;
        const diagnostic = error instanceof Error ? error.message : "The saved workspace is invalid.";
        workspaces.push({
          kind: "invalid",
          workspaceId: entry.name,
          name,
          diagnostic: (diagnostic.trim() || "The saved workspace is invalid.").slice(0, 4096),
        });
      } finally {
        await this.endWorkspaceRead(entry.name);
      }
    }
    return workspaces.sort((left, right) =>
      (left.name ?? left.workspaceId).localeCompare(right.name ?? right.workspaceId));
  }

  async saveBrief(
    snapshotValue: PackWorkspaceSnapshotV1,
    expected: PackStoreExpectedV1,
    assertOwnerCurrent?: () => void,
    evidenceValue: readonly PackStoredEvidenceV1[] = [],
    directorCreation?: DirectorPackCreationBindingV1,
  ): Promise<void> {
    const snapshot = validatePackWorkspaceSnapshot(snapshotValue, this.sha256);
    if (snapshot.candidate) throw new Error("A candidate workspace requires candidate persistence.");
    const evidence = this.serializeEvidence(evidenceValue, snapshot.selectedEvidence, false);
    const saveKey = await this.beginWorkspaceSave(snapshot.workspaceId);
    try {
      await this.commitBrief(snapshot, expected, evidence, assertOwnerCurrent, directorCreation);
    } finally {
      await this.endWorkspaceSave(saveKey);
    }
  }

  async saveDraft(
    snapshotValue: PackWorkspaceSnapshotV1,
    draftPackage: PackDraftPackageV1,
    expected: PackStoreExpectedV1,
    assertOwnerCurrent?: () => void,
    evidenceValue: readonly PackStoredEvidenceV1[] = [],
  ): Promise<void> {
    const snapshot = validatePackWorkspaceSnapshot(snapshotValue, this.sha256);
    if (!snapshot.candidate) throw new Error("A current Pack candidate is required.");
    this.validateDraft(snapshot, draftPackage);
    const supplementalEvidence = snapshot.selectedEvidence;
    const shouldPersistLocalEvidence = draftPackage.manifest.schemaVersion === 3;
    const evidence = shouldPersistLocalEvidence && evidenceValue.length
      ? this.serializeEvidence(evidenceValue, supplementalEvidence, false)
      : [];
    const saveKey = await this.beginWorkspaceSave(snapshot.workspaceId);
    try {
      await this.commitDraft(snapshot, draftPackage, expected, evidence, assertOwnerCurrent);
    } finally {
      await this.endWorkspaceSave(saveKey);
    }
  }

  private async commitDraft(
    snapshot: PackWorkspaceSnapshotV1,
    draftPackage: PackDraftPackageV1,
    expected: PackStoreExpectedV1,
    evidence: StoredEvidenceEnvelope[],
    assertOwnerCurrent?: () => void,
  ): Promise<void> {
    assertOwnerCurrent?.();
    if (!snapshot.candidate) throw new Error("A current Pack candidate is required.");
    const directory = this.workspaceDirectory(snapshot.workspaceId);
    await this.ensureDirectory(this.workspaceRoot);
    await this.ensureDirectory(directory);

    const currentBytes = await this.readRegularFile(path.join(directory, "workspace.json"));
    let persistedDirectorCreation: DirectorPackCreationBindingV1 | undefined;
    if (currentBytes) {
      let raw: unknown;
      try { raw = JSON.parse(currentBytes.toString("utf8")); }
      catch { throw new Error("The saved Pack workspace is not valid JSON. No draft was changed."); }
      const currentEnvelope = storedSnapshotSchema.parse(raw);
      if (draftPackage.manifest.schemaVersion === 3 &&
          (evidence.length || currentEnvelope.evidence?.length)) {
        const stored = new Map(currentEnvelope.evidence?.map((item) =>
          [item.receipt.evidenceId, item]) ?? []);
        for (const item of evidence) stored.set(item.receipt.evidenceId, item);
        evidence = snapshot.selectedEvidence.flatMap((receipt) => {
          const item = stored.get(receipt.evidenceId);
          return item && JSON.stringify(item.receipt) === JSON.stringify(receipt) ? [item] : [];
        });
      }
      persistedDirectorCreation = currentEnvelope.directorCreation;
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
      if (!existingDraft.equals(storedDraft) &&
          !existingDraft.equals(this.serializeDraft(snapshot, draftPackage, false))) {
        throw new Error("A different Pack candidate already uses this revision.");
      }
    } else {
      assertOwnerCurrent?.();
      await this.atomicWrite(draftPath, storedDraft, false, assertOwnerCurrent);
    }
    const persistedSnapshot = { ...snapshot, creationTask: null };
    const envelope = Buffer.from(JSON.stringify({
      schemaVersion: 1,
      snapshot: persistedSnapshot,
      ...(evidence.length ? { evidence } : {}),
      ...(persistedDirectorCreation ? { directorCreation: persistedDirectorCreation } : {}),
    }), "utf8");
    try {
      assertOwnerCurrent?.();
      await this.atomicWrite(path.join(directory, "workspace.json"), envelope, true, assertOwnerCurrent);
    } catch (error) {
      if (!existingDraft) {
        try {
          const staged = await this.readRegularFile(draftPath);
          if (staged?.equals(storedDraft)) await this.fileSystem.unlink(draftPath);
        } catch (cleanupError) {
          console.error("Pack candidate staging cleanup failed:", cleanupError);
        }
      }
      throw error;
    }
    this.pendingCandidatePrunes.add(this.workspaceSaveKey(snapshot.workspaceId));
  }

  private async commitBrief(
    snapshot: PackWorkspaceSnapshotV1,
    expected: PackStoreExpectedV1,
    evidence: StoredEvidenceEnvelope[],
    assertOwnerCurrent?: () => void,
    directorCreation?: DirectorPackCreationBindingV1,
  ): Promise<void> {
    assertOwnerCurrent?.();
    const directory = this.workspaceDirectory(snapshot.workspaceId);
    await this.ensureDirectory(this.workspaceRoot);
    await this.ensureDirectory(directory);
    const workspacePath = path.join(directory, "workspace.json");
    const currentBytes = await this.readRegularFile(workspacePath);
    let persistedDirectorCreation: DirectorPackCreationBindingV1 | undefined;
    if (currentBytes) {
      let raw: unknown;
      try { raw = JSON.parse(currentBytes.toString("utf8")); }
      catch { throw new Error("The saved Pack workspace is not valid JSON. No brief was changed."); }
      const currentEnvelope = storedSnapshotSchema.parse(raw);
      persistedDirectorCreation = currentEnvelope.directorCreation;
      const current = validatePackWorkspaceSnapshot(currentEnvelope.snapshot, this.sha256);
      if (current.workspaceId !== snapshot.workspaceId ||
          current.revision !== expected.workspaceRevision ||
          !sameCandidate(current.candidate, expected)) {
        throw new Error("The saved Pack workspace changed. Reload before saving the brief.");
      }
      if (current.candidate) throw new Error("A saved candidate requires draft persistence.");
      if (directorCreation && currentEnvelope.directorCreation &&
          JSON.stringify(currentEnvelope.directorCreation) !== JSON.stringify(directorCreation)) {
        throw new Error("The saved Pack creation binding changed.");
      }
      if (currentEnvelope.evidence?.length) {
        const stored = new Map(currentEnvelope.evidence.map((item) => [item.receipt.evidenceId, item]));
        for (const item of evidence) stored.set(item.receipt.evidenceId, item);
        evidence = snapshot.selectedEvidence.flatMap((receipt) => {
          const item = stored.get(receipt.evidenceId);
          return item && JSON.stringify(item.receipt) === JSON.stringify(receipt) ? [item] : [];
        });
      }
    } else if (expected.workspaceRevision !== 0 || expected.candidateId !== null ||
        expected.candidateRevision !== null || expected.candidateHash !== null) {
      throw new Error("The saved Pack workspace changed. Reload before saving the brief.");
    }
    assertOwnerCurrent?.();
    await this.atomicWrite(
      workspacePath,
      Buffer.from(JSON.stringify({
        schemaVersion: 1,
        snapshot: { ...snapshot, creationTask: null },
        ...(evidence.length ? { evidence } : {}),
        ...(directorCreation || persistedDirectorCreation ? {
          directorCreation: directorPackCreationBindingSchemaV1.parse(
            directorCreation ?? persistedDirectorCreation,
          ),
        } : {}),
      }), "utf8"),
      true,
      assertOwnerCurrent,
    );
    this.pendingCandidatePrunes.add(this.workspaceSaveKey(snapshot.workspaceId));
  }

  private serializeEvidence(
    evidence: readonly PackStoredEvidenceV1[],
    selected: readonly PackEvidenceReceiptV1[],
    requireComplete = true,
  ): StoredEvidenceEnvelope[] {
    if (evidence.length > selected.length || requireComplete && evidence.length !== selected.length) {
      throw new Error("The saved Pack evidence bytes do not match the selected receipts.");
    }
    const byId = new Map(evidence.map((item) => [item.receipt.evidenceId, item]));
    if (byId.size !== evidence.length) {
      throw new Error("The saved Pack evidence bytes contain duplicate receipts.");
    }
    const unselected = evidence.find((item) =>
      !selected.some((receipt) => receipt.evidenceId === item.receipt.evidenceId));
    if (unselected) {
      throw new Error("The saved Pack evidence bytes contain an unselected receipt.");
    }
    const ordered = selected.flatMap((receipt) => {
      const item = byId.get(receipt.evidenceId);
      return item ? [{ receipt, item }] : [];
    });
    let totalBytes = 0;
    return ordered.map(({ receipt, item }) => {
      if (!item || JSON.stringify(item.receipt) !== JSON.stringify(receipt) ||
          !(item.bytes instanceof Uint8Array) || item.bytes.byteLength !== receipt.byteCount ||
          this.sha256(item.bytes) !== receipt.sha256) {
        throw new Error("The saved Pack evidence bytes do not match their receipt.");
      }
      const licenseBytes = item.licenseBytes;
      if (licenseBytes) {
        try {
          new TextDecoder("utf-8", { fatal: true }).decode(licenseBytes);
        } catch {
          throw new Error("The Pack evidence license is not valid UTF-8.");
        }
      }
      totalBytes += item.bytes.byteLength + (licenseBytes?.byteLength ?? 0);
      if (totalBytes > packLimitsV1.outputBytes) {
        throw new Error("Selected Pack evidence exceeds the workspace storage limit.");
      }
      return storedEvidenceSchema.parse({
        receipt,
        mimeType: item.mimeType,
        bytesBase64: Buffer.from(item.bytes).toString("base64"),
        licenseBase64: licenseBytes ? Buffer.from(licenseBytes).toString("base64") : null,
      });
    });
  }

  private parseStoredEvidence(
    values: readonly StoredEvidenceEnvelope[],
    selected: readonly PackEvidenceReceiptV1[],
  ): PackStoredEvidenceV1[] {
    if (values.length !== selected.length) {
      throw new Error("The saved Pack evidence inventory is incomplete.");
    }
    let totalBytes = 0;
    return values.map((value, index) => {
      const receipt = selected[index];
      if (!receipt || JSON.stringify(value.receipt) !== JSON.stringify(receipt)) {
        throw new Error("The saved Pack evidence inventory changed.");
      }
      const bytes = Buffer.from(value.bytesBase64, "base64");
      const licenseBytes = value.licenseBase64 === null
        ? undefined
        : Buffer.from(value.licenseBase64, "base64");
      if (bytes.toString("base64") !== value.bytesBase64 ||
          bytes.byteLength !== receipt.byteCount || this.sha256(bytes) !== receipt.sha256 ||
          (licenseBytes && licenseBytes.toString("base64") !== value.licenseBase64)) {
        throw new Error("The saved Pack evidence bytes do not match their receipt.");
      }
      totalBytes += bytes.byteLength + (licenseBytes?.byteLength ?? 0);
      if (totalBytes > packLimitsV1.outputBytes) {
        throw new Error("Selected Pack evidence exceeds the workspace storage limit.");
      }
      if (licenseBytes) {
        try {
          new TextDecoder("utf-8", { fatal: true }).decode(licenseBytes);
        } catch {
          throw new Error("The saved Pack evidence license is not valid UTF-8.");
        }
      }
      return {
        receipt,
        mimeType: value.mimeType,
        bytes: new Uint8Array(bytes),
        ...(licenseBytes ? { licenseBytes: new Uint8Array(licenseBytes) } : {}),
      };
    });
  }

  private validateDraft(snapshot: PackWorkspaceSnapshotV1, draftPackage: PackDraftPackageV1, loading = false): void {
    const candidate = snapshot.candidate!;
    const manifest = draftPackage.manifest;
    const snapshotBuildMatches = snapshot.build === null
      ? manifest.build.status === "not-run"
      : JSON.stringify(snapshot.build) === JSON.stringify(manifest.build);
    if (computePackCandidateHash(candidate.output, this.sha256) !== candidate.contentHash ||
        !snapshotBuildMatches ||
        (manifest.status !== "draft" && manifest.status !== "executable-candidate") ||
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
        (manifest.build.status === "succeeded"
          ? manifest.validation.find((record) => record.check === "build")?.status !== "passing"
          : manifest.validation.find((record) => record.check === "build")?.status === "passing") ||
        manifest.validation.find((record) => record.check === "schema")?.status !== "passing") {
      throw new Error("The saved Pack candidate does not match its materialized package.");
    }
    const result = validatePackPackageBytesForFormat(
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
      if (!bytes || !file || file.role !== source.role || file.mime !== candidateMime(source.path, source.role) ||
          Buffer.from(bytes).toString("utf8") !== source.content) {
        throw new Error(`The Pack source file "${source.path}" does not match the editable candidate.`);
      }
    }
    const authorableComponents = manifest.components.map((component) =>
      Object.fromEntries(Object.entries(component).filter(([key]) =>
        !["builtEntry", "sourceHash", "buildHash"].includes(key))));
    const expectedPaths = new Set([
      ...candidate.output.files.map((file) => file.path),
      ...manifest.references.flatMap((receipt) =>
        "filePath" in receipt ? [receipt.filePath] : []),
      ...manifest.files.filter((file) => file.role === "license").map((file) => file.path),
      ...manifest.build.outputs.map((output) => output.path),
      ...manifest.files.filter((file) => file.role === "test-evidence").map((file) => file.path),
      ...manifest.bundledDependencyIcons.flatMap((icon) =>
        [icon.filePath, icon.originalFilePath]),
      ...manifest.files.filter((file) => file.path.startsWith("consumer/")).map((file) => file.path),
    ]);
    if (JSON.stringify(authorableComponents) !== JSON.stringify(candidate.output.components) ||
        expectedPaths.size !== manifest.files.length ||
        manifest.files.some((file) => !expectedPaths.has(file.path))) {
      throw new Error("The Pack component or file inventory changed during materialization.");
    }
    const capturedProductBuild = manifest.productBuild.status === "captured"
      ? manifest.productBuild.value
      : null;
    if (capturedProductBuild) {
      const receipts = manifest.references.filter((receipt) =>
        ["screenshot", "dom", "styles"].includes(receipt.representation) && receipt.renderProfile !== null);
      if (manifest.productBuild.status === "captured" && manifest.productBuild.kind === "fingerprint") {
        const session = snapshot.captureSession;
        const sessionId = manifest.productBuild.sessionId;
        if (!session || !sessionId || session.sessionId !== sessionId || session.digest !== capturedProductBuild ||
            !receipts.length || receipts.some((receipt) =>
              receipt.captureIdentity?.sessionId !== sessionId || receipt.captureIdentity.digest !== capturedProductBuild)) {
          throw new Error("The Pack fingerprint does not match its capture session and reviewed references.");
        }
        if (!captureIdentityGroupsMatch(session, reviewedCaptureGroupIds(receipts), this.sha256)) {
          // Older drafts hashed all active groups. Open them for revalidation, but never save that binding.
          if (!loading || !captureIdentitySelection(session, receipts.map((item) => item.groupId ?? item.evidenceId)) ||
              !captureIdentityGroupsMatch(session, activeCaptureTuples(session).map((item) => item.groupId), this.sha256)) {
            throw new Error("The Pack fingerprint does not match the selected captures.");
          }
        }
      } else if (!receipts.length || receipts.some((receipt) =>
        receipt.productBuild.trim() !== capturedProductBuild || receipt.productBuild === "Product build not recorded.")) {
        throw new Error("The Pack product build does not match its reviewed references.");
      }
    }
    if (manifest.references.filter((receipt) => candidate.output.selectedEvidenceIds.includes(
      receipt.evidenceId)).length !== candidate.output.selectedEvidenceIds.length ||
        manifest.assets.filter((asset) => candidate.output.selectedAssetIds.includes(
          asset.assetId)).length !== candidate.output.selectedAssetIds.length) {
      throw new Error("The Pack evidence inventory does not match the editable candidate.");
    }
    for (const evidenceId of candidate.output.selectedEvidenceIds) {
      const savedReceipt = manifest.references.find((receipt) => receipt.evidenceId === evidenceId);
      const sourceReceipt = snapshot.selectedEvidence.find((receipt) => receipt.evidenceId === evidenceId);
      if (!savedReceipt || !sourceReceipt) throw new Error("The Pack evidence receipt is missing.");
      const { rights: _savedRights, ...savedWithPath } = savedReceipt;
      const { filePath: _sourcePath, rights: _sourceRights, ...sourceMetadata } = sourceReceipt;
      const savedMetadata: Record<string, unknown> = "filePath" in savedWithPath
        ? Object.fromEntries(Object.entries(savedWithPath).filter(([key]) => key !== "filePath"))
        : { ...savedWithPath };
      if (savedMetadata.schemaVersion === 3) savedMetadata.schemaVersion = 1;
      if (JSON.stringify(savedMetadata) !== JSON.stringify(sourceMetadata)) {
        throw new Error("A Pack evidence receipt changed during materialization.");
      }
    }
    for (const assetId of candidate.output.selectedAssetIds) {
      if (!manifest.assets.some((asset) =>
        asset.assetId === assetId && manifest.references.some((receipt) =>
          receipt.evidenceId === asset.evidenceId && receipt.assetId === assetId &&
          "filePath" in receipt && (
            receipt.filePath === asset.filePath ||
            manifest.bundledDependencyIcons.some((icon) =>
              icon.assetId === asset.assetId &&
              icon.filePath === asset.filePath &&
              icon.sourceEvidenceId === asset.evidenceId &&
              receipt.filePath === icon.originalFilePath))))) {
        throw new Error("A Pack asset is not backed by its selected receipt.");
      }
    }
    for (const icon of manifest.bundledDependencyIcons) {
      if (!manifest.dependencies.some((pin) => pin.packId === icon.packId) ||
          !manifest.assets.some((asset) => asset.assetId === icon.assetId &&
            asset.filePath === icon.filePath) ||
          !manifest.references.some((receipt) => receipt.evidenceId === icon.sourceEvidenceId &&
            "filePath" in receipt && receipt.filePath === icon.originalFilePath)) {
        throw new Error("The Pack dependency icon inventory changed during materialization.");
      }
    }
    const fidelityRecord = manifest.validation.find((record) => record.check === "fidelity");
    for (const result of snapshot.fidelity ?? []) {
      const component = candidate.output.components.find((item) =>
        item.componentId === result.componentId);
      if (!component || !component.evidenceIds.includes(result.evidenceId) ||
          !candidate.output.compatibility.renderProfiles.some((profile) =>
            profile.profileId === result.profileId) ||
          !component.supportedStates.some((state) => state.stateId === result.stateId) ||
          result.threshold !== packFidelityPolicyDefaultsV1.maxDifferingPixelRatio &&
          result.threshold !== 0.01 ||
          !fidelityRecord ||
          result.evidencePaths.some((filePath) => !listed.has(filePath))) {
        throw new Error("The Pack fidelity result does not match its current candidate and package.");
      }
      if (result.status === "matched" &&
          (result.differingPixelRatio === null ? !packComponentTextOnlyEvidenceV1(result)
            : result.differingPixelRatio > result.threshold) ||
          result.status === "matched" && (result.dimensionDelta.width !== 0 || result.dimensionDelta.height !== 0 ||
            result.textDifferences?.length)) {
        throw new Error("A Pack fidelity result exceeds its Matched threshold.");
      }
      if (!loading && !packUsesLocalTextDiagnostics(result)) {
        throw new Error("A Pack fidelity text result contains source or replay values. Run a new comparison.");
      }
      if (result.status === "differences-found" &&
          (result.differingPixelRatio === null ? !packComponentTextOnlyEvidenceV1(result)
            : result.differingPixelRatio <= result.threshold) &&
          !result.textDifferences?.length && !result.reason?.includes("The text check found")) {
        throw new Error("A Pack fidelity result does not contain a measured difference.");
      }
      if (result.status === "warning") {
        const positionOnly = (result.textDifferences ?? []).every((item) => item.property === "position");
        const visualOverLimit = result.differingPixelRatio !== null && result.differingPixelRatio > result.threshold ||
          Boolean(result.textDifferences?.length);
        if (result.fidelityPolicy?.strictVisual !== false || !positionOnly || !visualOverLimit ||
            result.differingPixelRatio === null && !packComponentTextOnlyEvidenceV1(result) ||
            result.dimensionDelta.width !== 0 || result.dimensionDelta.height !== 0) {
          throw new Error("A Pack fidelity warning does not match the saved visual policy.");
        }
      }
    }
    for (const result of snapshot.patternFidelity ?? []) {
      const patternsFile = candidate.output.files.find((file) =>
        file.path === "design/patterns.json");
      if (!patternsFile || (
        result.threshold !== packFidelityPolicyDefaultsV1.maxDifferingPixelRatio &&
        result.threshold !== 0.01
      ) ||
          result.evidencePaths.some((filePath) => !listed.has(filePath))) {
        throw new Error("The Pack pattern fidelity result is not linked to its design record.");
      }
      const patterns = JSON.parse(patternsFile.content) as {
        patterns: Array<{
          patternId: string;
          evidence: Array<{ evidenceId: string; profileId: string; stateId: string }>;
        }>;
      };
      const pattern = patterns.patterns.find((item) => item.patternId === result.patternId);
      if (!pattern?.evidence.some((item) =>
        item.evidenceId === result.evidenceId &&
        item.profileId === result.profileId &&
        item.stateId === result.stateId)) {
        throw new Error("The Pack pattern fidelity case is not declared by design/patterns.json.");
      }
      if (!loading && !packUsesLocalPatternDiagnostics(result)) {
        throw new Error("A Pack pattern fidelity result contains source or replay text. Run a new comparison.");
      }
      if (result.status === "matched" && (result.structureDifferences.length > 0 ||
          result.differingPixelRatio === null || result.differingPixelRatio > result.threshold ||
          result.dimensionDelta && (result.dimensionDelta.width !== 0 || result.dimensionDelta.height !== 0))) {
        throw new Error("A Pack pattern fidelity result exceeds the Matched limits.");
      }
      if (result.status === "differences-found" &&
          result.differingPixelRatio !== null && result.differingPixelRatio <= result.threshold &&
          result.structureDifferences.length === 0) {
        throw new Error("A Pack pattern fidelity result does not contain a measured difference.");
      }
      if (result.status === "warning" &&
          (result.fidelityPolicy?.strictVisual !== false ||
           result.structureDifferences.some((item) => !isPackPatternTextPositionDifference(item)) ||
           (result.differingPixelRatio === null ||
             result.differingPixelRatio <= result.threshold && result.structureDifferences.length === 0) ||
           result.dimensionDelta && (result.dimensionDelta.width !== 0 || result.dimensionDelta.height !== 0))) {
        throw new Error("A Pack pattern fidelity warning does not match the saved visual policy.");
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
    if (manifest.validation.find((record) => record.check === "controls")?.status === "passing" &&
        runPackControlChecksV1(manifest.components).status !== "passing") {
      throw new Error("The Pack controls report does not match its declared contracts.");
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
    const result = validatePackPackageBytesForFormat(
      new TextEncoder().encode(draft.manifestYaml),
      files.map((file) => ({ ...file, kind: "file" as const })),
      this.sha256,
    );
    const materialized = { manifest: result.manifest, manifestYaml: draft.manifestYaml, files };
    this.validateDraft(snapshot, materialized, true);
    return materialized;
  }

  private sanitizeLegacyFidelity(
    snapshot: PackWorkspaceSnapshotV1,
    draftPackage: PackDraftPackageV1,
  ): { snapshot: PackWorkspaceSnapshotV1; draftPackage: PackDraftPackageV1 } {
    const componentUnsafe = new Set<NonNullable<PackWorkspaceSnapshotV1["fidelity"]>[number]>();
    const patternUnsafe = new Set<NonNullable<PackWorkspaceSnapshotV1["patternFidelity"]>[number]>();
    const parse = (path: string) => {
      const file = draftPackage.files.find((item) => item.path === path);
      if (!file) return null;
      try { return JSON.parse(new TextDecoder().decode(file.bytes)) as Record<string, unknown>; }
      catch { return null; }
    };
    const unsafeComponentValue = (value: Record<string, unknown>) =>
      !packUsesLocalTextDiagnostics({
        textDifferences: Array.isArray(value.textDifferences)
          ? value.textDifferences as NonNullable<PackWorkspaceSnapshotV1["fidelity"]>[number]["textDifferences"]
          : undefined,
        reason: typeof value.reason === "string" ? value.reason : null,
      });
    const unsafePatternValue = (value: Record<string, unknown>) =>
      !packUsesLocalPatternDiagnostics({
        structureDifferences: Array.isArray(value.structureDifferences)
          ? value.structureDifferences as NonNullable<PackWorkspaceSnapshotV1["patternFidelity"]>[number]["structureDifferences"]
          : [],
      });
    for (const result of snapshot.fidelity ?? []) {
      if (!packUsesLocalTextDiagnostics(result) ||
          result.evidencePaths.some((path) => {
            if (path === "checks/fidelity.json") return false;
            const value = parse(path);
            return value ? unsafeComponentValue(value) : false;
          })) componentUnsafe.add(result);
    }
    for (const result of snapshot.patternFidelity ?? []) {
      if (!packUsesLocalPatternDiagnostics(result) ||
          result.evidencePaths.some((path) => {
            if (path === "checks/fidelity.json") return false;
            const value = parse(path);
            return value ? unsafePatternValue(value) : false;
          })) patternUnsafe.add(result);
    }
    const report = parse("checks/fidelity.json");
    const reportCases = report && typeof report.details === "object" && report.details !== null
      ? (report.details as { cases?: unknown }).cases
      : undefined;
    let unsafeReport = false;
    for (const raw of Array.isArray(reportCases) ? reportCases : []) {
      if (!raw || typeof raw !== "object") continue;
      const value = raw as Record<string, unknown>;
      if ("componentId" in value && unsafeComponentValue(value)) unsafeReport = true;
      if ("patternId" in value && unsafePatternValue(value)) unsafeReport = true;
    }
    if (!componentUnsafe.size && !patternUnsafe.size && !unsafeReport) {
      return { snapshot, draftPackage };
    }
    if (unsafeReport && !componentUnsafe.size && !patternUnsafe.size) {
      (snapshot.fidelity ?? []).forEach((item) => componentUnsafe.add(item));
      (snapshot.patternFidelity ?? []).forEach((item) => patternUnsafe.add(item));
    }
    const removedPaths = new Set([
      "checks/fidelity.json",
      ...[...componentUnsafe, ...patternUnsafe].flatMap((result) => result.evidencePaths),
    ]);
    const nextSnapshot: PackWorkspaceSnapshotV1 = {
      ...snapshot,
      fidelity: snapshot.fidelity?.map((result) => componentUnsafe.has(result) ? {
        ...result,
        status: "evidence-missing",
        textDifferences: undefined,
        reason: "Run a current comparison for this component.",
        evidencePaths: [],
        inputKey: undefined,
      } : result),
      patternFidelity: snapshot.patternFidelity?.map((result) => patternUnsafe.has(result) ? {
        ...result,
        status: "evidence-missing",
        structureDifferences: [],
        reason: "Run a current comparison for this page.",
        evidencePaths: [],
        inputKey: undefined,
      } : result),
    };
    const manifest = structuredClone(draftPackage.manifest);
    manifest.status = "draft";
    manifest.files = manifest.files.filter((file) => !removedPaths.has(file.path));
    manifest.validation = manifest.validation.map((record) => record.check !== "fidelity" ? record : {
      ...record,
      status: "blocked",
      reason: "Run a current comparison before reusing this fidelity result.",
      evidencePaths: record.evidencePaths.filter((path) => !removedPaths.has(path)),
    });
    manifest.blockedReasons = manifest.validation.flatMap((record) =>
      record.status === "passing" || !record.reason ? [] : [record.reason]);
    const files = draftPackage.files.filter((file) => !removedPaths.has(file.path));
    const manifestYaml = stringifyPackManifestYamlForFormat(manifest, this.sha256);
    const nextDraft = { manifest, manifestYaml, files };
    this.validateDraft(nextSnapshot, nextDraft, true);
    return { snapshot: nextSnapshot, draftPackage: nextDraft };
  }

  private serializeDraft(
    snapshot: PackWorkspaceSnapshotV1,
    draftPackage: PackDraftPackageV1,
    includeWorkspaceRevision = true,
  ): Buffer {
    const candidate = snapshot.candidate!;
    return Buffer.from(JSON.stringify({
      schemaVersion: 1,
      candidateId: candidate.candidateId,
      candidateRevision: candidate.revision,
      candidateHash: candidate.contentHash,
      ...(includeWorkspaceRevision ? { workspaceRevision: snapshot.revision } : {}),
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
      await renameWithWindowsRetry(this.fileSystem, temporary, target, assertOwnerCurrent);
    } catch (error) {
      await this.fileSystem.unlink(temporary).catch(() => undefined);
      throw error;
    }
  }

  private parseStoredPackIntake(value: unknown): PackIntakeStateV1 {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return packIntakeStateSchemaV1.parse(value);
    }
    const record = value as Record<string, unknown>;
    if (!Array.isArray(record.messages)) return packIntakeStateSchemaV1.parse(value);
    return packIntakeStateSchemaV1.parse({
      ...record,
      messages: record.messages.map((message) => {
        if (!message || typeof message !== "object" || Array.isArray(message)) return message;
        const stored = message as Record<string, unknown>;
        return "choice" in stored && stored.choice !== undefined
          ? { ...stored, choice: parseStoredPackChoiceCardV1(stored.choice) }
          : message;
      }),
      confirmedScopeFields: Array.isArray(record.confirmedScopeFields)
        ? record.confirmedScopeFields
        : [],
      admittedFromLibrary: record.admittedFromLibrary === true,
    });
  }

  private workspaceSaveKey(workspaceId: string): string {
    return packHashSchema.safeParse(workspaceId).success
      ? workspaceId
      : this.sha256(new TextEncoder().encode(workspaceId));
  }

  private async beginWorkspaceSave(workspaceId: string): Promise<string> {
    const key = this.workspaceSaveKey(workspaceId);
    if (this.deletingWorkspaces.has(key)) throw new Error("The Pack is being deleted.");
    while (this.pruningWorkspaces.has(key)) await this.pruningWorkspaces.get(key);
    if (this.deletingWorkspaces.has(key)) throw new Error("The Pack is being deleted.");
    return this.beginSave(
      this.savingWorkspaces,
      key,
      "Another Pack save is in progress. Try again after it completes.",
    );
  }

  private beginIntakeSave(intakeId: string): string {
    const key = this.workspaceSaveKey(intakeId);
    if (this.deletingWorkspaces.has(key)) throw new Error("The Pack is being deleted.");
    return this.beginSave(
      this.savingIntakes,
      key,
      "Another Pack intake save is in progress.",
    );
  }

  private beginSave(
    saves: Map<string, { completion: Promise<void>; resolve: () => void }>,
    key: string,
    busyMessage: string,
  ): string {
    if (saves.has(key)) throw new Error(busyMessage);
    let resolve!: () => void;
    saves.set(key, {
      completion: new Promise<void>((settle) => { resolve = settle; }),
      resolve,
    });
    return key;
  }

  private endSave(
    saves: Map<string, { completion: Promise<void>; resolve: () => void }>,
    key: string,
  ): void {
    const save = saves.get(key);
    if (!save) return;
    saves.delete(key);
    save.resolve();
  }

  private async endWorkspaceSave(saveKey: string): Promise<void> {
    this.endSave(this.savingWorkspaces, saveKey);
    if (this.pendingCandidatePrunes.has(saveKey)) {
      await this.pruneCandidateSnapshots(saveKey);
    }
  }

  workspaceDirectory(workspaceId: string): string {
    packIdSchema.parse(workspaceId);
    const key = this.sha256(new TextEncoder().encode(workspaceId));
    return path.join(this.workspaceRoot, key);
  }

  private async removeDirectoryInside(root: string, target: string): Promise<boolean> {
    const relative = path.relative(path.resolve(root), path.resolve(target));
    if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error("The Pack deletion path is outside its storage root.");
    }
    let info: Awaited<ReturnType<PackStoreFileSystem["lstat"]>>;
    try {
      info = await this.fileSystem.lstat(target);
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return false;
      throw error;
    }
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new Error("The Pack deletion target is not a regular directory.");
    }
    const canonicalRoot = this.fileSystem.realpath
      ? await this.fileSystem.realpath(root)
      : await realpath(root);
    const canonicalTarget = this.fileSystem.realpath
      ? await this.fileSystem.realpath(target)
      : await realpath(target);
    const canonicalRelative = path.relative(canonicalRoot, canonicalTarget);
    if (!canonicalRelative || canonicalRelative === ".." ||
        canonicalRelative.startsWith(`..${path.sep}`) || path.isAbsolute(canonicalRelative)) {
      throw new Error("The Pack deletion path escapes its storage root.");
    }
    if (this.fileSystem.rm) {
      await this.fileSystem.rm(target, { recursive: true, force: true });
    } else {
      await rm(target, { recursive: true, force: true });
    }
    return true;
  }

  inventoryDirectory(intakeOrWorkspaceId: string, kind: "intake" | "workspace"): string {
    packIdSchema.parse(intakeOrWorkspaceId);
    return path.join(
      kind === "intake" ? this.intakeDirectory(intakeOrWorkspaceId) : this.workspaceDirectory(intakeOrWorkspaceId),
      "inventory",
    );
  }

  private intakeDirectory(intakeId: string): string {
    packIdSchema.parse(intakeId);
    const key = this.sha256(new TextEncoder().encode(intakeId));
    return path.join(this.intakeRoot, key);
  }

  private chatDirectory(workspaceId: string, kind: "components" | "icons"): string {
    if (kind === "components") return this.workspaceDirectory(workspaceId);
    packIdSchema.parse(workspaceId);
    const key = this.sha256(new TextEncoder().encode(workspaceId));
    return path.join(path.resolve(this.userDataDirectory, "pack-icon-workspaces"), key);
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

  private async beginWorkspaceRead(workspaceId: string): Promise<void> {
    const key = this.workspaceSaveKey(workspaceId);
    while (this.pruningWorkspaces.has(key)) await this.pruningWorkspaces.get(key);
    this.workspaceReaderCounts.set(key, (this.workspaceReaderCounts.get(key) ?? 0) + 1);
  }

  private async endWorkspaceRead(workspaceId: string): Promise<void> {
    const key = this.workspaceSaveKey(workspaceId);
    const remaining = (this.workspaceReaderCounts.get(key) ?? 1) - 1;
    if (remaining > 0) {
      this.workspaceReaderCounts.set(key, remaining);
      return;
    }
    this.workspaceReaderCounts.delete(key);
    // A nested Chat read must not wait for the save that owns it.
    if (this.pendingCandidatePrunes.has(key) && !this.savingWorkspaces.has(key)) {
      await this.pruneCandidateSnapshots(key);
    }
  }

  private async pruneCandidateSnapshots(workspaceKey: string): Promise<void> {
    const running = this.pruningWorkspaces.get(workspaceKey);
    if (running) return running;
    if ((this.workspaceReaderCounts.get(workspaceKey) ?? 0) > 0 ||
        this.savingWorkspaces.has(workspaceKey)) {
      this.pendingCandidatePrunes.add(workspaceKey);
      return;
    }
    this.pendingCandidatePrunes.delete(workspaceKey);
    const pruning = Promise.resolve().then(() => this.pruneCandidateFiles(workspaceKey))
      .catch((error) => { console.error("Pack candidate snapshot pruning failed:", error); })
      .finally(() => {
        if (this.pruningWorkspaces.get(workspaceKey) === pruning) this.pruningWorkspaces.delete(workspaceKey);
      });
    this.pruningWorkspaces.set(workspaceKey, pruning);
    await pruning;
  }

  private async pruneCandidateFiles(workspaceKey: string): Promise<void> {
    const directory = path.join(this.workspaceRoot, workspaceKey);
    if (!await this.isRegularDirectory(directory)) return;
    const pointerBytes = await this.readRegularFile(path.join(directory, "workspace.json"));
    if (!pointerBytes) return;
    let snapshot: PackWorkspaceSnapshotV1;
    try {
      snapshot = validatePackWorkspaceSnapshot(
        storedSnapshotSchema.parse(JSON.parse(pointerBytes.toString("utf8"))).snapshot,
        this.sha256,
      );
    } catch {
      return;
    }
    const protectedNames = new Set<string>();
    if (snapshot.candidate) {
      protectedNames.add(this.draftFileName(
        snapshot.revision,
        snapshot.candidate.candidateId,
        snapshot.candidate.revision,
        snapshot.candidate.contentHash,
      ));
      protectedNames.add(this.legacyDraftFileName(
        snapshot.candidate.candidateId,
        snapshot.candidate.revision,
        snapshot.candidate.contentHash,
      ));
    }
    const entries = await this.fileSystem.readdir(directory, { withFileTypes: true });
    const snapshots: Array<{ name: string; revision: number; workspaceRevision: number; mtime: number }> = [];
    for (const entry of entries) {
      if (!/^candidate-[a-f0-9]{64}\.json$/u.test(entry.name) ||
          entry.isSymbolicLink() || entry.isDirectory()) continue;
      const bytes = await this.readRegularFile(path.join(directory, entry.name));
      if (!bytes) continue;
      try {
        const record = storedDraftSchema.parse(JSON.parse(bytes.toString("utf8")));
        const info = await this.lstatIfExists(path.join(directory, entry.name));
        snapshots.push({
          name: entry.name,
          revision: record.candidateRevision,
          workspaceRevision: record.workspaceRevision ?? -1,
          mtime: info?.mtimeMs ?? 0,
        });
      } catch {
        protectedNames.add(entry.name);
      }
    }
    const retained = snapshots
      .filter((entry) => !protectedNames.has(entry.name))
      .sort((left, right) => right.revision - left.revision ||
        right.workspaceRevision - left.workspaceRevision || right.mtime - left.mtime ||
        right.name.localeCompare(left.name))
      .slice(0, packComponentSnapshotRetentionCount)
      .map((entry) => entry.name);
    for (const entry of retained) protectedNames.add(entry);
    for (const entry of snapshots) {
      if (protectedNames.has(entry.name)) continue;
      try {
        await this.fileSystem.unlink(path.join(directory, entry.name));
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
    }
  }

  private async resolveCanonicalPath(target: string): Promise<string> {
    return this.fileSystem.realpath ? await this.fileSystem.realpath(target) : path.resolve(target);
  }

  private async lstatIfExists(target: string): Promise<Awaited<ReturnType<PackStoreFileSystem["lstat"]>> | null> {
    try {
      return await this.fileSystem.lstat(target);
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  private isInsideRoot(canonicalRoot: string, canonicalTarget: string, allowRoot: boolean): boolean {
    const relative = path.relative(canonicalRoot, canonicalTarget);
    if (relative === "") return allowRoot;
    return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  }

  private async resolveSafeDraftTargetPath(directory: string, relativePath: string): Promise<string> {
    if (!relativePath || relativePath.includes("\0") || relativePath.includes(":") || path.isAbsolute(relativePath)) {
      throw new Error("The Pack file path escapes the workspace root.");
    }
    const parts = relativePath.split(/[\\/]+/);
    for (const part of parts) {
      if (!part || part === "." || part === "..") {
        throw new Error("The Pack file path escapes the workspace root.");
      }
    }

    const canonicalRoot = await this.resolveCanonicalPath(directory);
    let currentPath = canonicalRoot;
    for (let i = 0; i < parts.length; i++) {
      currentPath = path.join(currentPath, parts[i]!);
      const isLast = i === parts.length - 1;
      const info = await this.lstatIfExists(currentPath);
      if (!info) continue;
      if (info.isSymbolicLink()) {
        throw new Error("Symbolic links and reparse points are not allowed.");
      }
      if (!isLast && !info.isDirectory()) {
        throw new Error("The Pack workspace path is not a regular directory.");
      }
      if (isLast && !info.isFile()) {
        throw new Error("A Pack workspace file is not a regular file.");
      }
      const canonicalEntry = await this.resolveCanonicalPath(currentPath);
      if (!this.isInsideRoot(canonicalRoot, canonicalEntry, false)) {
        throw new Error("The Pack file path escapes the workspace root.");
      }
    }

    const parentDirectory = path.dirname(currentPath);
    await this.ensureDirectory(parentDirectory);
    const canonicalParent = await this.resolveCanonicalPath(parentDirectory);
    if (!this.isInsideRoot(canonicalRoot, canonicalParent, true)) {
      throw new Error("The Pack file path escapes the workspace root.");
    }
    return currentPath;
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
      if (info.size > 64 * 1024 * 1024) throw new Error("A Pack workspace file exceeds its storage limit.");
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
