import { createHash, randomUUID } from "node:crypto";
import { mkdir, lstat, readFile, readdir, realpath, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  packIdSchema,
  packLimitsV1,
  packLimitsDependencyV1,
  packLimitsIconCollectionV2,
  packLibraryRecordSchemaV1,
  packPatternsSchemaV1,
  packVersionSchema,
  type PackLibraryRecordV1,
  type PackManifestV1,
  type PackComponentManifest,
  packDependencyPinSchemaV1,
  type PackDependencyPinV1,
  type PackBundledDependencyIconV1,
  type PackManifest,
} from "../shared/packs.js";
import type { AcceptedPackReferenceChoiceV1 } from "../shared/pack-creator-api.js";
import {
  computePackContentHashV2IconCollection,
  comparePackVersionPrecedence,
  parsePackManifestYamlForFormat,
  parsePackManifestYaml,
  stringifyPackManifestYamlForFormat,
  validatePackLibraryRecord,
  validatePackManifestV2IconCollection,
  validatePackManifest,
  validatePackManifestForFormat,
  validatePackPackageBytesForFormat,
  validatePackPackageBytes,
  validatePackVersionChange,
  validatePaths,
  type PackSha256V1,
} from "../shared/pack-validation.js";
import {
  packPathSchema,
  type PackManifestV2IconCollection,
} from "../shared/packs.js";
import type { PackIconCollectionDraftPackageV2 } from "../shared/pack-icon-collection.js";
import { selectPackIconPreviewAssets, type PackIconListPreviewV1 } from "../shared/pack-icon-collection.js";
import type { PackDraftPackageV1 } from "./pack-store.js";
import { packDependencyIconKey } from "../shared/pack-dependency.js";
import { transformSafeSvgIds } from "./safe-media.js";
import { packConsumerManifestSchemaV2, type PackConsumerManifestV2 } from "../shared/pack-consumer.js";
import type { ProjectPackDependencyInspection } from "../shared/project-ipc.js";
import {
  portablePackLibraryRecordSchemaV1,
  type PortablePackLibraryRecordV1,
} from "../shared/pack-exchange.js";

export interface PackLibraryFileSystem {
  mkdir(path: string, options: { recursive: true; mode?: number }): Promise<unknown>;
  readdir(path: string): Promise<Array<{
    name: string;
    isFile(): boolean;
    isDirectory(): boolean;
    isSymbolicLink(): boolean;
  }>>;
  lstat(path: string): Promise<{
    isDirectory(): boolean;
    isFile(): boolean;
    isSymbolicLink(): boolean;
    size: number;
  }>;
  stat?(path: string): Promise<{
    isDirectory(): boolean;
    isFile(): boolean;
    isSymbolicLink(): boolean;
    size: number;
  }>;
  realpath?(path: string): Promise<string>;
  readFile(path: string): Promise<Buffer>;
  writeFile(path: string, data: Uint8Array, options: { flag: "wx"; mode?: number }): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  unlink(path: string): Promise<void>;
  rm(path: string, options: { recursive: true; force: true }): Promise<void>;
}

export interface PackLibraryPackageV1 {
  record: PackLibraryRecordV1;
  manifest: PackComponentManifest;
  manifestYaml: string;
  files: PackDraftPackageV1["files"];
}

export interface PackIconCollectionLibraryPackageV2 {
  record: PackLibraryRecordV1;
  manifest: PackManifestV2IconCollection;
  manifestYaml: string;
  files: PackDraftPackageV1["files"];
}

export interface PackIconCollectionLibrarySummaryV2 {
  record: PackLibraryRecordV1;
  manifest: PackManifestV2IconCollection;
}

export interface PackIconCollectionSafetyEntryV2 {
  asset?: string;
  name?: string;
  reason?: string;
  result?: string;
}

export interface PackDependencyUseV1 {
  kind: "draft" | "accepted";
  packId: string;
  version: string;
}

export { portablePackLibraryRecordSchemaV1, type PortablePackLibraryRecordV1 };

export interface PackExchangeLoadedPackage {
  kind: "components" | "icons";
  record: PackLibraryRecordV1;
  manifest: PackManifest;
  manifestYaml: string;
  files: PackDraftPackageV1["files"];
  portableRecord: PortablePackLibraryRecordV1;
}

export type PackImportOutcome =
  | { kind: "imported"; record: PackLibraryRecordV1 }
  | { kind: "already-installed"; record: PackLibraryRecordV1 };

export interface PackResolvedDependencyIconV1 {
  packId: string;
  version: string;
  iconId: string;
  assetId: string;
  name?: string;
  category?: string;
  keywords?: string[];
  mime: "image/png" | "image/jpeg" | "image/webp" | "image/svg+xml";
  bytes: Uint8Array;
  originalPath: string;
  evidenceId: string;
  originalBytes: Uint8Array;
  acceptedAt: string;
  capturedAt: string;
}

export interface PackDependencyIconMetadataV1 {
  packId: string;
  version: string;
  iconId: string;
  assetId: string;
  name?: string;
  category?: string;
  keywords?: string[];
  mime: PackResolvedDependencyIconV1["mime"];
  filePath: string;
  fileByteCount: number;
  fileSha256: string;
  originalPath: string;
  originalByteCount: number;
  originalSha256: string;
  evidenceId: string;
  acceptedAt: string;
  capturedAt: string;
}

interface PackLibraryPackageContents {
  manifest: PackComponentManifest;
  manifestYaml: string;
  files: PackDraftPackageV1["files"];
}

export type PackIconCollectionAcceptanceInternalProgress = {
  stage: "checking" | "writing" | "verifying" | "saving";
  completed: number;
  total: number;
  message: string;
};

const nodeFileSystem: PackLibraryFileSystem = {
  mkdir: (directory, options) => mkdir(directory, options),
  readdir: async (directory) => readdir(directory, { withFileTypes: true }),
  lstat: (file) => lstat(file),
  stat: (file) => stat(file),
  realpath: (file) => realpath(file),
  readFile: (file) => readFile(file),
  writeFile: (file, bytes, options) => writeFile(file, bytes, options),
  rename: (from, to) => rename(from, to),
  unlink: (file) => unlink(file),
  rm: (target, options) => rm(target, options),
};

function hash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function createProgressReporter(
  stage: PackIconCollectionAcceptanceInternalProgress["stage"],
  total: number,
  label: string,
  onProgress?: (progress: PackIconCollectionAcceptanceInternalProgress) => void,
): (completed: number) => void {
  let lastSentAt = -Infinity;
  let lastCompleted = -1;
  return (completed) => {
    const now = Date.now();
    if (completed !== 0 && completed !== total &&
        (now - lastSentAt < 100 || completed === lastCompleted)) return;
    lastSentAt = now;
    lastCompleted = completed;
    onProgress?.({
      stage,
      completed,
      total,
      message: `${label} (${completed.toLocaleString("en-US")} of ${total.toLocaleString("en-US")})...`,
    });
  };
}

async function renameWithWindowsRetry(
  fileSystem: PackLibraryFileSystem,
  stage: string,
  packageDirectory: string,
): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await fileSystem.rename(stage, packageDirectory);
      return;
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error
        ? error.code
        : null;
      if (!["EPERM", "EACCES", "EBUSY"].includes(String(code)) || attempt === 4) throw error;
      await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
    }
  }
}

function packageKey(packId: string, version: string, sha256: PackSha256V1): string {
  return sha256(new TextEncoder().encode(JSON.stringify([packId, version])));
}

function validationHashes(manifest: PackComponentManifest, sha256: PackSha256V1) {
  return manifest.validation.map((validation) => ({
    validationId: validation.validationId,
    sha256: sha256(new TextEncoder().encode(JSON.stringify(validation))),
  }));
}

async function inspectIconDraft(
  draft: PackIconCollectionDraftPackageV2,
  sha256: PackSha256V1,
  onProgress?: (progress: PackIconCollectionAcceptanceInternalProgress) => void,
): Promise<{ manifest: PackManifestV2IconCollection; contentHash: string }> {
  const manifestBytes = new TextEncoder().encode(draft.manifestYaml);
  const parsed = parsePackManifestYamlForFormat(draft.manifestYaml, sha256);
  if (parsed.schemaVersion !== 2 || parsed.kind !== "icon-collection") {
    throw new Error("The Pack is not an icon collection.");
  }
  const manifest = validatePackManifestV2IconCollection(parsed, sha256);
  const reportChecking = createProgressReporter("checking", manifest.assets.length, "Checking icons", onProgress);
  reportChecking(0);
  if (JSON.stringify(manifest) !== JSON.stringify(draft.manifest)) {
    throw new Error("The icon Pack manifest changed during inspection.");
  }
  const files = new Map<string, Uint8Array>();
  for (let offset = 0; offset < draft.files.length; offset += 256) {
    const chunk = draft.files.slice(offset, offset + 256);
    for (const file of chunk) {
      const filePath = packPathSchema.parse(file.path);
      if (files.has(filePath)) throw new Error("The icon Pack contains a duplicate file.");
      files.set(filePath, file.bytes);
    }
    await yieldToEventLoop();
  }
  if (files.size !== manifest.files.length) throw new Error("The icon Pack file inventory is incomplete.");
  for (let offset = 0; offset < manifest.files.length; offset += 256) {
    const chunk = manifest.files.slice(offset, offset + 256);
    for (const file of chunk) {
      const bytes = files.get(file.path);
      if (!bytes || bytes.byteLength !== file.byteCount || sha256(bytes) !== file.sha256) {
        throw new Error(`The icon Pack file "${file.path}" changed.`);
      }
    }
    await yieldToEventLoop();
  }
  const originalFiles = new Map(manifest.files
    .filter((file) => file.role === "icon-original")
    .map((file) => [file.path, files.get(file.path)!]));
  const inventory = new Map(manifest.files.map((file) => [file.path, file]));
  const receiptByEvidenceId = new Map(manifest.references.map((entry) => [entry.evidenceId, entry]));
  for (let offset = 0; offset < manifest.assets.length; offset += 32) {
    const chunk = manifest.assets.slice(offset, offset + 32);
    for (const asset of chunk) {
      const receipt = receiptByEvidenceId.get(asset.evidenceId)!;
      const original = originalFiles.get(receipt.filePath);
      const packaged = files.get(asset.filePath);
      const originalMetadata = inventory.get(receipt.filePath);
      if (!original || !packaged) throw new Error("An icon Pack asset file is missing.");
      if (originalMetadata?.mime === "image/svg+xml") {
        const prefix = `icon-${sha256(new TextEncoder().encode(asset.assetId)).slice(0, 16)}`;
        if (!Buffer.from(transformSafeSvgIds(Buffer.from(original), prefix)).equals(Buffer.from(packaged))) {
          throw new Error(`The transformed SVG "${asset.filePath}" does not match its original.`);
        }
      } else if (!Buffer.from(original).equals(Buffer.from(packaged))) {
        throw new Error(`The packaged icon "${asset.filePath}" does not match its original.`);
      }
    }
    reportChecking(offset + chunk.length);
    await yieldToEventLoop();
  }
  reportChecking(manifest.assets.length);
  return {
    manifest,
    contentHash: computePackContentHashV2IconCollection(manifestBytes, manifest.files, sha256),
  };
}

function validateIconLibraryRecord(
  value: unknown,
  manifest: PackManifestV2IconCollection,
  contentHash: string,
  sha256: PackSha256V1,
): PackLibraryRecordV1 {
  const record = packLibraryRecordSchemaV1.parse(value);
  const applicableValidation = manifest.validation.filter((item) => item.check !== "rights");
  if (manifest.status !== "validated-candidate" ||
      record.packId !== manifest.identity.packId || record.version !== manifest.identity.version ||
      record.contentHash !== contentHash || record.acceptance.contentHash !== contentHash ||
      applicableValidation.some((item) => item.status !== "passing") ||
      record.inspectedValidationHashes.length < applicableValidation.length) {
    throw new Error("The accepted icon Pack does not match its exact passing version.");
  }
  for (const validation of applicableValidation) {
    if (!record.inspectedValidationHashes.some((item) =>
      item.validationId === validation.validationId &&
      item.sha256 === sha256(new TextEncoder().encode(JSON.stringify(validation))))) {
      throw new Error("The accepted icon Pack validation record changed.");
    }
  }
  return record;
}

export class PackLibraryStore {
  private readonly root: string;
  private readonly packageRoot: string;
  private readonly recordRoot: string;
  private readonly stagingRoot: string;
  private readonly writing = new Set<string>();
  private readonly resolvedPinCache = new Map<string, PackResolvedDependencyIconV1[]>();
  private readonly dependencyPinMetadataCache = new Map<
    string,
    Promise<PackDependencyIconMetadataV1[]>
  >();
  private readonly manifestCache = new Map<string, Promise<PackManifest>>();
  private readonly previewCache = new Map<string, Promise<PackIconListPreviewV1[]>>();
  private readonly safetyCache = new Map<string, Promise<PackIconCollectionSafetyEntryV2[]>>();
  private metadataCache: Promise<Array<{
    packId: string;
    version: string;
    name: string;
    kind: "components" | "icons";
    acceptedAt: string;
    previewIcons?: PackIconListPreviewV1[];
  }>> | undefined;
  private referenceCache = new Map<string, Promise<AcceptedPackReferenceChoiceV1[]>>();
  private dependencyChoiceCache = new Map<string, Promise<Array<{
    packId: string;
    version: string;
    contentHash: string;
    name: string;
    iconCount: number;
    kind: "icons" | "components";
  }>>>();

  constructor(
    userDataDirectory: string,
    private readonly fileSystem: PackLibraryFileSystem = nodeFileSystem,
    private readonly sha256: PackSha256V1 = hash,
  ) {
    this.root = path.resolve(userDataDirectory, "pack-library");
    this.packageRoot = path.join(this.root, "packages");
    this.recordRoot = path.join(this.root, "records");
    this.stagingRoot = path.join(this.root, "staging");
  }

  async accept(
    draft: PackDraftPackageV1,
    expectedContentHash: string,
    authorId: string,
    acceptedAt: string,
    signal?: AbortSignal,
  ): Promise<PackLibraryRecordV1> {
    this.invalidateMetadata(draft.manifest.identity.packId);
    const manifestBytes = new TextEncoder().encode(draft.manifestYaml);
    const inspected = validatePackPackageBytesForFormat(
      manifestBytes,
      draft.files.map((file) => ({ ...file, kind: "file" as const })),
      this.sha256,
    );
    if (inspected.contentHash !== expectedContentHash) {
      throw new Error("The Pack changed before library acceptance.");
    }

    const key = packageKey(inspected.manifest.identity.packId, inspected.manifest.identity.version, this.sha256);
    const lockKey = `pack:${inspected.manifest.identity.packId}`;
    if (this.writing.has(lockKey)) throw new Error("Another library write is in progress for this Pack.");
    this.writing.add(lockKey);
    try {
      const record = this.makeRecord(inspected, authorId, acceptedAt, key);
      const validatedRecord = validatePackLibraryRecord(record, inspected, this.sha256);
      await this.verifyComponentPackDependencies(inspected.manifest, draft.files);
      if (signal?.aborted) throw new Error("Pack library acceptance was cancelled.");
      const recordPath = path.join(this.recordRoot, `${key}.json`);
      const packageDirectory = path.join(this.packageRoot, key);
      const existingRecordBytes = await this.readRegularFile(recordPath);
      if (existingRecordBytes) {
        const existing = packLibraryRecordSchemaV1.parse(JSON.parse(existingRecordBytes.toString("utf8")));
        if (existing.packId !== inspected.manifest.identity.packId ||
            existing.version !== inspected.manifest.identity.version ||
            existing.packageLocator !== `pack-${key.slice(0, 48)}`) {
          throw new Error("The accepted Pack version identity changed.");
        }
        const stored = await this.readPackage(packageDirectory, existing);
        const storedInspected = validatePackPackageBytesForFormat(
          new TextEncoder().encode(stored.manifestYaml),
          stored.files.map((file) => ({ ...file, kind: "file" as const })),
          this.sha256,
        );
        const validated = validatePackLibraryRecord(existing, storedInspected, this.sha256);
        if (validated.contentHash !== inspected.contentHash) {
          throw new Error("A different Pack version is already accepted.");
        }
        return validated;
      }

      await this.validateNewVersion(inspected.manifest);
      await this.ensureDirectory(this.packageRoot);
      await this.ensureDirectory(this.recordRoot);
      await this.ensureDirectory(this.stagingRoot);
      const existingPackage = await this.readPackageIfPresent(packageDirectory);
      if (existingPackage) {
        const existingInspection = validatePackPackageBytesForFormat(
          new TextEncoder().encode(existingPackage.manifestYaml),
          existingPackage.files.map((file) => ({ ...file, kind: "file" as const })),
          this.sha256,
        );
        if (existingInspection.contentHash !== inspected.contentHash) {
          throw new Error("An incomplete Pack package already uses this library version.");
        }
      } else {
        const stage = path.join(this.stagingRoot, `${key}-${randomUUID()}`);
        await this.ensureDirectory(stage);
        try {
          await this.writePackage(stage, draft, signal);
          const staged = await this.readPackage(stage, validatedRecord);
          const stagedInspection = validatePackPackageBytesForFormat(
            new TextEncoder().encode(staged.manifestYaml),
            staged.files.map((file) => ({ ...file, kind: "file" as const })),
            this.sha256,
          );
          if (stagedInspection.contentHash !== inspected.contentHash) {
            throw new Error("The staged Pack package did not verify.");
          }
          if (signal?.aborted) throw new Error("Pack library acceptance was cancelled.");
          await renameWithWindowsRetry(this.fileSystem, stage, packageDirectory);
        } catch (error) {
          await this.fileSystem.rm(stage, { recursive: true, force: true }).catch(() => undefined);
          throw error;
        }
      }

      if (signal?.aborted) throw new Error("Pack library acceptance was cancelled.");
      await this.atomicWrite(recordPath, Buffer.from(JSON.stringify(validatedRecord), "utf8"), signal);
      return validatedRecord;
    } finally {
      this.writing.delete(lockKey);
    }
  }

  async importPortable(
    portableValue: unknown,
    draft: PackDraftPackageV1 | PackIconCollectionDraftPackageV2,
    signal?: AbortSignal,
  ): Promise<PackImportOutcome> {
      const parsedManifestId = parsePackManifestYamlForFormat(draft.manifestYaml, this.sha256).identity.packId;
      this.invalidateMetadata(parsedManifestId);
      if (signal?.aborted) throw new Error("Pack import was cancelled.");
      const portable = portablePackLibraryRecordSchemaV1.parse(portableValue);
      const manifestYaml = draft.manifestYaml;
      const parsedManifest = parsePackManifestYamlForFormat(manifestYaml, this.sha256);
      let contentHash: string;
      let inspectedValidationHashes: PackLibraryRecordV1["inspectedValidationHashes"];
      if (parsedManifest.schemaVersion !== 2) {
        const inspected = validatePackPackageBytesForFormat(
          new TextEncoder().encode(manifestYaml),
          (draft as PackDraftPackageV1).files.map((file) => ({ ...file, kind: "file" as const })),
          this.sha256,
        );
        if (JSON.stringify(inspected.manifest) !== JSON.stringify((draft as PackDraftPackageV1).manifest)) {
          throw new Error("The Pack manifest changed during inspection.");
        }
        contentHash = inspected.contentHash;
        inspectedValidationHashes = validationHashes(inspected.manifest, this.sha256);
        await this.verifyComponentPackDependencies(
          inspected.manifest,
          (draft as PackDraftPackageV1).files,
        );
      } else {
        const inspected = await inspectIconDraft(draft as PackIconCollectionDraftPackageV2, this.sha256);
        contentHash = inspected.contentHash;
        inspectedValidationHashes = inspected.manifest.validation.map((validation) => ({
          validationId: validation.validationId,
          sha256: this.sha256(new TextEncoder().encode(JSON.stringify(validation))),
        }));
  }
      const manifestIdentity = parsedManifest.identity;
      if (portable.packId !== manifestIdentity.packId ||
          portable.version !== manifestIdentity.version ||
          portable.contentHash !== contentHash ||
          JSON.stringify(portable.inspectedValidationHashes) !== JSON.stringify(inspectedValidationHashes)) {
        throw new Error("The portable Pack record does not match the package bytes.");
      }
      const key = packageKey(manifestIdentity.packId, manifestIdentity.version, this.sha256);
      const lockKey = `pack:${manifestIdentity.packId}`;
      if (this.writing.has(lockKey)) throw new Error("Another library write is in progress for this Pack.");
      this.writing.add(lockKey);
      let packagePromoted = false;
      try {
        const recordPath = path.join(this.recordRoot, `${key}.json`);
        const packageDirectory = path.join(this.packageRoot, key);
        const existingRecordBytes = await this.readRegularFile(recordPath);
        if (existingRecordBytes) {
          const existing = packLibraryRecordSchemaV1.parse(JSON.parse(existingRecordBytes.toString("utf8")));
          const stored = parsedManifest.schemaVersion !== 2
            ? await this.load(existing.packId, existing.version)
            : await this.loadIconCollection(existing.packId, existing.version);
          if (!stored) throw new Error("The installed Pack package is missing.");
          if (existing.contentHash === contentHash && stored.record.contentHash === contentHash) {
            return { kind: "already-installed", record: existing };
          }
          throw new Error("A different Pack version is already installed.");
        }

        await this.ensureDirectory(this.packageRoot);
        await this.ensureDirectory(this.recordRoot);
        await this.ensureDirectory(this.stagingRoot);
        const existingPackage = parsedManifest.schemaVersion !== 2
          ? await this.readPackageIfPresent(packageDirectory)
          : await this.readIconPackageIfPresent(packageDirectory);
        if (existingPackage) {
          throw new Error("An incomplete Pack package already uses this library version.");
        }
        const stage = path.join(this.stagingRoot, `${key}-${randomUUID()}`);
        await this.ensureDirectory(stage);
        try {
          if (parsedManifest.schemaVersion !== 2) {
            await this.writePackage(stage, draft as PackDraftPackageV1, signal);
          } else {
            await this.writeIconPackage(stage, draft as PackIconCollectionDraftPackageV2, signal);
          }
          if (signal?.aborted) throw new Error("Pack import was cancelled.");
          await renameWithWindowsRetry(this.fileSystem, stage, packageDirectory);
          packagePromoted = true;
        } catch (error) {
          await this.fileSystem.rm(stage, { recursive: true, force: true }).catch(() => undefined);
          throw error;
        }

        const acceptedAt = new Date().toISOString();
        const record = packLibraryRecordSchemaV1.parse({
          schemaVersion: 1,
          status: "accepted",
          packId: manifestIdentity.packId,
          version: manifestIdentity.version,
          contentHash,
          packageLocator: `pack-${key.slice(0, 48)}`,
          acceptance: {
            actor: "local-author",
            authorId: "pack-import",
            acceptedAt,
            contentHash,
          },
          inspectedValidationHashes,
        });
        if (parsedManifest.schemaVersion !== 2) {
          const installed = await this.readPackage(packageDirectory, record);
          const inspected = validatePackPackageBytesForFormat(
            new TextEncoder().encode(installed.manifestYaml),
            installed.files.map((file) => ({ ...file, kind: "file" as const })),
            this.sha256,
          );
          validatePackLibraryRecord(record, inspected, this.sha256);
        } else {
          const installed = await this.readIconPackage(packageDirectory);
          const inspected = await inspectIconDraft(installed, this.sha256);
          validateIconLibraryRecord(record, inspected.manifest, inspected.contentHash, this.sha256);
        }
        await this.atomicWrite(recordPath, Buffer.from(JSON.stringify(record), "utf8"), signal);
        return { kind: "imported", record };
      } catch (error) {
        if (packagePromoted) {
          await this.fileSystem.rm(path.join(this.packageRoot, key), { recursive: true, force: true })
            .catch(() => undefined);
        }
        throw error;
      } finally {
        this.writing.delete(lockKey);
      }
    }

  async acceptIconCollection(
    draft: PackIconCollectionDraftPackageV2,
    expectedContentHash: string,
    authorId: string,
    acceptedAt: string,
    signal?: AbortSignal,
    onProgress?: (progress: PackIconCollectionAcceptanceInternalProgress) => void,
  ): Promise<PackLibraryRecordV1> {
    this.invalidateMetadata(draft.manifest.identity.packId);
    const inspected = await inspectIconDraft(draft, this.sha256, onProgress);
    if (inspected.contentHash !== expectedContentHash) {
      throw new Error("The icon Pack changed before library acceptance.");
    }
    const { manifest } = inspected;
    const key = packageKey(manifest.identity.packId, manifest.identity.version, this.sha256);
    const lockKey = `pack:${manifest.identity.packId}`;
    if (this.writing.has(lockKey)) throw new Error("Another library write is in progress for this Pack.");
    this.writing.add(lockKey);
    try {
      const record = packLibraryRecordSchemaV1.parse({
        schemaVersion: 1,
        status: "accepted",
        packId: manifest.identity.packId,
        version: manifest.identity.version,
        contentHash: inspected.contentHash,
        packageLocator: `pack-${key.slice(0, 48)}`,
        acceptance: {
          actor: "local-author",
          authorId,
          acceptedAt,
          contentHash: inspected.contentHash,
        },
        inspectedValidationHashes: manifest.validation.map((validation) => ({
          validationId: validation.validationId,
          sha256: this.sha256(new TextEncoder().encode(JSON.stringify(validation))),
        })),
      });
      const validatedRecord = validateIconLibraryRecord(record, manifest, inspected.contentHash, this.sha256);
      if (signal?.aborted) throw new Error("Pack library acceptance was cancelled.");
      const recordPath = path.join(this.recordRoot, `${key}.json`);
      const packageDirectory = path.join(this.packageRoot, key);
      const existingRecordBytes = await this.readRegularFile(recordPath);
      if (existingRecordBytes) {
        const existing = packLibraryRecordSchemaV1.parse(JSON.parse(existingRecordBytes.toString("utf8")));
        if (existing.contentHash !== inspected.contentHash) {
          throw new Error("A different Pack version is already accepted.");
        }
        await this.resolveRegularDirectory(packageDirectory);
        await this.verifyStagedIconPackage(packageDirectory, draft);
        validateIconLibraryRecord(existing, manifest, inspected.contentHash, this.sha256);
        return existing;
      }

      await this.ensureDirectory(this.packageRoot);
      await this.ensureDirectory(this.recordRoot);
      await this.ensureDirectory(this.stagingRoot);
      const existingPackage = await this.readIconPackageIfPresent(packageDirectory);
      if (existingPackage) {
        await this.resolveRegularDirectory(packageDirectory);
        try {
          await this.verifyStagedIconPackage(packageDirectory, draft);
        } catch {
          throw new Error("An incomplete icon Pack package already uses this version.");
        }
      } else {
        const stage = path.join(this.stagingRoot, `${key}-${randomUUID()}`);
        await this.ensureDirectory(stage);
        try {
          await this.resolveRegularDirectory(stage);
          await this.writeIconPackage(stage, draft, signal, onProgress, true);
          await this.verifyStagedIconPackage(stage, draft, signal, onProgress);
          if (signal?.aborted) throw new Error("Pack library acceptance was cancelled.");
          await renameWithWindowsRetry(this.fileSystem, stage, packageDirectory);
        } catch (error) {
          await this.fileSystem.rm(stage, { recursive: true, force: true }).catch(() => undefined);
          throw error;
        }
      }

      if (signal?.aborted) throw new Error("Pack library acceptance was cancelled.");
      onProgress?.({
        stage: "saving",
        completed: 0,
        total: 1,
        message: "Saving Pack to library...",
      });
      await this.atomicWrite(recordPath, Buffer.from(JSON.stringify(validatedRecord), "utf8"), signal);
      return validatedRecord;
    } finally {
      this.writing.delete(lockKey);
    }
  }

  async loadIconCollection(packId: string, version: string): Promise<PackIconCollectionLibraryPackageV2 | null> {
    const key = packageKey(packId, version, this.sha256);
    const recordPath = path.join(this.recordRoot, `${key}.json`);
    const recordBytes = await this.readRegularFile(recordPath);
    if (!recordBytes) return null;
    const record = packLibraryRecordSchemaV1.parse(JSON.parse(recordBytes.toString("utf8")));
    if (record.packId !== packId || record.version !== version ||
        record.packageLocator !== `pack-${key.slice(0, 48)}`) {
      throw new Error("The accepted icon Pack identity is invalid.");
    }
    const stored = await this.readIconPackage(path.join(this.packageRoot, key));
    const inspected = await inspectIconDraft(stored, this.sha256);
    const validated = validateIconLibraryRecord(record, inspected.manifest, inspected.contentHash, this.sha256);
    return { ...stored, manifest: inspected.manifest, record: validated };
  }

  async loadIconCollectionSummary(
    packId: string,
    version: string,
  ): Promise<PackIconCollectionLibrarySummaryV2 | null> {
    const key = packageKey(packId, version, this.sha256);
    const recordBytes = await this.readRegularFile(path.join(this.recordRoot, `${key}.json`));
    if (!recordBytes) return null;
    const record = packLibraryRecordSchemaV1.parse(JSON.parse(recordBytes.toString("utf8")));
    if (record.packId !== packId || record.version !== version ||
        record.packageLocator !== `pack-${key.slice(0, 48)}`) {
      throw new Error("The accepted icon Pack identity is invalid.");
    }
    await this.resolveRegularDirectory(path.join(this.packageRoot, key));
    const manifest = await this.readLibraryManifest(record);
    if (manifest.schemaVersion !== 2 || manifest.kind !== "icon-collection") {
      throw new Error("The accepted Pack is not an icon collection.");
    }
    return { record, manifest };
  }

  async loadIconCollectionSafetyEntries(
    packId: string,
    version: string,
  ): Promise<PackIconCollectionSafetyEntryV2[] | null> {
    const summary = await this.loadIconCollectionSummary(packId, version);
    if (!summary) return null;
    const cacheKey = `${summary.record.packId}@${summary.record.version}:${summary.record.contentHash}`;
    const cached = this.safetyCache.get(cacheKey);
    if (cached) return cached;
    const pending = this.readIconCollectionSafetyEntriesUncached(summary);
    this.safetyCache.set(cacheKey, pending);
    while (this.safetyCache.size > 16) {
      const oldest = this.safetyCache.keys().next().value as string | undefined;
      if (!oldest) break;
      this.safetyCache.delete(oldest);
    }
    try {
      return await pending;
    } catch (error) {
      this.safetyCache.delete(cacheKey);
      throw error;
    }
  }

  async loadAcceptedPackMetadata(packId: string, version: string): Promise<{
    record: PackLibraryRecordV1;
    manifest: { identity: { packId: string; version: string; name: string } };
  } | null> {
    const key = packageKey(packId, version, this.sha256);
    const recordPath = path.join(this.recordRoot, `${key}.json`);
    const recordBytes = await this.readRegularFile(recordPath);
    if (!recordBytes) return null;
    const record = packLibraryRecordSchemaV1.parse(JSON.parse(recordBytes.toString("utf8")));
    if (record.packId !== packId || record.version !== version ||
        record.packageLocator !== `pack-${key.slice(0, 48)}`) {
      throw new Error("The accepted Pack identity is invalid.");
    }
    const packageDirectory = path.join(this.packageRoot, key);
    await this.resolveRegularDirectory(packageDirectory);
    const manifest = await this.readLibraryManifestUncached(record);
    return {
      record,
      manifest: {
        identity: {
          packId: manifest.identity.packId,
          version: manifest.identity.version,
          name: manifest.identity.name,
        },
      },
    };
  }

  async load(packId: string, version: string): Promise<PackLibraryPackageV1 | null> {
    const key = packageKey(packId, version, this.sha256);
    const recordPath = path.join(this.recordRoot, `${key}.json`);
    const recordBytes = await this.readRegularFile(recordPath);
    if (!recordBytes) return null;
    let rawRecord: unknown;
    try {
      rawRecord = JSON.parse(recordBytes.toString("utf8"));
    } catch {
      throw new Error("The accepted Pack record is not valid JSON.");
    }
    const record = packLibraryRecordSchemaV1.parse(rawRecord);
    if (record.packId !== packId || record.version !== version) {
      throw new Error("The accepted Pack identity does not match the requested version.");
    }
    if (record.packageLocator !== `pack-${key.slice(0, 48)}`) {
      throw new Error("The accepted Pack locator is invalid.");
    }
    const stored = await this.readPackage(path.join(this.packageRoot, key), record);
    const inspected = validatePackPackageBytesForFormat(
      new TextEncoder().encode(stored.manifestYaml),
      stored.files.map((file) => ({ ...file, kind: "file" as const })),
      this.sha256,
    );
    const validated = validatePackLibraryRecord(record, inspected, this.sha256);
    await this.verifyComponentPackDependencies(inspected.manifest, stored.files);
    return { ...stored, record: validated };
  }

  async loadForExchange(packId: string, version: string): Promise<PackExchangeLoadedPackage> {
    const safePackId = packIdSchema.parse(packId);
    const safeVersion = packVersionSchema.parse(version);
    const key = packageKey(safePackId, safeVersion, this.sha256);
    const recordPath = path.join(this.recordRoot, `${key}.json`);
    const recordBytes = await this.readRegularFile(recordPath);
    if (!recordBytes) {
      throw new Error(`Accepted Pack "${safePackId}" version "${safeVersion}" was not found.`);
    }
    let rawRecord: unknown;
    try {
      rawRecord = JSON.parse(recordBytes.toString("utf8"));
    } catch {
      throw new Error("The accepted Pack record is not valid JSON.");
    }
    const record = packLibraryRecordSchemaV1.parse(rawRecord);
    if (record.packId !== safePackId || record.version !== safeVersion ||
        record.packageLocator !== `pack-${key.slice(0, 48)}`) {
      throw new Error("The accepted Pack identity is invalid.");
    }
    const manifestHeader = await this.readLibraryManifest(record);
    const kind = manifestHeader.schemaVersion === 2 && manifestHeader.kind === "icon-collection"
      ? "icons" as const
      : "components" as const;
    const loaded = kind === "icons"
      ? await this.loadIconCollection(safePackId, safeVersion)
      : await this.load(safePackId, safeVersion);
    if (!loaded) {
      throw new Error(`Accepted Pack "${safePackId}" version "${safeVersion}" is missing.`);
    }
    const portableRecord = portablePackLibraryRecordSchemaV1.parse({
      schemaVersion: 1,
      packId: loaded.record.packId,
      version: loaded.record.version,
      contentHash: loaded.record.contentHash,
      inspectedValidationHashes: loaded.record.inspectedValidationHashes,
    });
    return {
      kind,
      record: loaded.record,
      manifest: loaded.manifest,
      manifestYaml: loaded.manifestYaml,
      files: loaded.files,
      portableRecord,
    };
  }

  async resolveAcceptedPackageDirectory(packId: string, version: string): Promise<string | null> {
    packIdSchema.parse(packId);
    if (!version || version.includes("/") || version.includes("\\") || version.includes("..")) {
      throw new Error("The accepted Pack version is invalid.");
    }
    const loaded = await this.load(packId, version);
    if (!loaded) return null;
    const key = packageKey(packId, version, this.sha256);
    const packageDirectory = path.resolve(this.packageRoot, key);
    const canonicalRoot = path.resolve(this.packageRoot);
    const relative = path.relative(canonicalRoot, packageDirectory);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
      throw new Error("The accepted Pack directory escapes the library root.");
    }
    return packageDirectory;
  }

  async inspectProjectDependency(
    dependencyValue: unknown,
  ): Promise<ProjectPackDependencyInspection> {
    const dependency = packDependencyPinSchemaV1.parse(dependencyValue);
    const key = packageKey(dependency.packId, dependency.version, this.sha256);
    const recordBytes = await this.readRegularFile(path.join(this.recordRoot, `${key}.json`));
    if (!recordBytes) {
      return {
        dependency,
        status: "missing",
        name: null,
        kind: null,
        reason: `Pack "${dependency.packId}" version "${dependency.version}" is not in the accepted library.`,
      };
    }
    let record: PackLibraryRecordV1;
    try {
      record = packLibraryRecordSchemaV1.parse(JSON.parse(recordBytes.toString("utf8")));
      if (record.packId !== dependency.packId || record.version !== dependency.version ||
          record.packageLocator !== `pack-${key.slice(0, 48)}`) {
        throw new Error("The accepted Pack identity changed.");
      }
    } catch (error) {
      return {
        dependency,
        status: "invalid",
        name: null,
        kind: null,
        reason: error instanceof Error ? error.message : "The accepted Pack record is invalid.",
      };
    }
    if (record.contentHash !== dependency.contentHash) {
      return {
        dependency,
        status: "hash-mismatch",
        name: null,
        kind: null,
        reason: `Pack "${dependency.packId}" version "${dependency.version}" no longer matches the linked content hash.`,
      };
    }
    try {
      const manifest = await this.readLibraryManifest(record);
      if (manifest.identity.packId !== record.packId ||
          manifest.identity.version !== record.version) {
        throw new Error("The accepted Pack manifest identity changed.");
      }
      const stored = manifest.schemaVersion === 2
        ? await this.loadIconCollection(dependency.packId, dependency.version)
        : await this.load(dependency.packId, dependency.version);
      if (!stored) throw new Error("The accepted Pack package is missing.");
      if (stored.record.contentHash !== dependency.contentHash) {
        return {
          dependency,
          status: "hash-mismatch",
          name: null,
          kind: null,
          reason: `Pack "${dependency.packId}" version "${dependency.version}" no longer matches the linked content hash.`,
        };
      }
      return {
        dependency,
        status: "available",
        name: manifest.identity.name,
        kind: manifest.schemaVersion === 2 ? "icons" : "components",
        reason: null,
      };
    } catch (error) {
      const missing = typeof error === "object" && error !== null &&
        "code" in error && error.code === "ENOENT";
      const message = error instanceof Error ? error.message : "The accepted Pack package is invalid.";
      return {
        dependency,
        status: missing || /manifest is missing|package is missing/iu.test(message) ? "missing" : "invalid",
        name: null,
        kind: null,
        reason: message,
      };
    }
  }

  async withVerifiedProjectDependency<T>(
    dependencyValue: unknown,
    action: (inspection: ProjectPackDependencyInspection) => Promise<T>,
  ): Promise<T> {
    const dependency = packDependencyPinSchemaV1.parse(dependencyValue);
    const lockKey = `pack:${dependency.packId}`;
    if (this.writing.has(lockKey)) {
      throw new Error("Another accepted Pack operation is in progress for this Pack.");
    }
    this.writing.add(lockKey);
    try {
      const inspection = await this.inspectProjectDependency(dependency);
      if (inspection.status !== "available") {
        throw new Error(inspection.reason ?? "That exact Pack version is unavailable.");
      }
      return await action(inspection);
    } finally {
      this.writing.delete(lockKey);
    }
  }

  private async verifyComponentPackDependencies(
    manifest: PackComponentManifest,
    files: readonly { path: string; bytes: Uint8Array }[],
  ): Promise<void> {
    if (!manifest.dependencies.length) return;
    const used = new Set(manifest.components.flatMap((component) =>
      component.dependencies.icons.map((icon) => packDependencyIconKey(icon))));
    const resolved = await this.resolveDependencyPins(manifest.dependencies, used);
    if (used.size !== resolved.length) {
      throw new Error("The Component Pack dependency inventory is incomplete.");
    }
    const expected = new Map(resolved.map((icon) => [
      `${icon.packId}\0${icon.iconId}`,
      icon,
    ]));
    if (manifest.bundledDependencyIcons.length !== expected.size) {
      throw new Error("The Component Pack dependency inventory is incomplete.");
    }
    for (const record of manifest.bundledDependencyIcons) {
      const source = expected.get(`${record.packId}\0${record.iconId}`);
      const original = files.find((file) => file.path === record.originalFilePath)?.bytes;
      const packaged = files.find((file) => file.path === record.filePath)?.bytes;
      if (!source) {
        throw new Error(`Bundled dependency icon "${record.packId}/${record.iconId}" is outside the pinned inventory.`);
      }
      if (!original || !packaged || this.sha256(original) !== this.sha256(source.originalBytes)) {
        throw new Error(`Bundled dependency icon "${record.packId}/${record.iconId}" changed original bytes.`);
      }
      const packagedExpected = source.mime === "image/svg+xml"
        ? transformSafeSvgIds(Buffer.from(source.originalBytes),
          `dep-${this.sha256(new TextEncoder().encode(`${record.packId}\0${record.iconId}`)).slice(0, 32)}`)
        : source.originalBytes;
      if (!Buffer.from(packaged).equals(Buffer.from(packagedExpected))) {
        throw new Error(`Bundled dependency icon "${record.packId}/${record.iconId}" changed packaged bytes.`);
      }
    }
  }

  async resolveDependencyPinMetadata(
    pins: readonly PackDependencyPinV1[],
  ): Promise<PackDependencyIconMetadataV1[]> {
    const resolved: PackDependencyIconMetadataV1[] = [];
    const seen = new Set<string>();
    if (new Set(pins.map((pin) => pin.packId)).size !== pins.length) {
      throw new Error("A Pack dependency appears more than once.");
    }
    for (const pin of pins) {
      const cacheKey = `${pin.packId}@${pin.version}:${pin.contentHash}`;
      let pending = this.dependencyPinMetadataCache.get(cacheKey);
      if (!pending) {
        pending = this.loadDependencyPinMetadata(pin);
        this.dependencyPinMetadataCache.set(cacheKey, pending);
        pending.catch(() => this.dependencyPinMetadataCache.delete(cacheKey));
      }
      const metadata = await pending;
      for (const icon of metadata) {
        const key = `${icon.packId}\0${icon.iconId}`;
        if (seen.has(key)) throw new Error(`Duplicate dependency icon "${icon.packId}/${icon.iconId}".`);
        seen.add(key);
        resolved.push({
          ...icon,
          ...(icon.keywords ? { keywords: [...icon.keywords] } : {}),
        });
      }
    }
    return resolved;
  }

  async resolveDependencyPins(
    pins: readonly PackDependencyPinV1[],
    iconKeys?: ReadonlySet<string>,
  ): Promise<PackResolvedDependencyIconV1[]> {
    if (pins.some((pin) => pin.kind === "components")) {
      if (pins.some((pin) => pin.kind !== "components")) {
        throw new Error("Resolve Component Pack and Icon Pack dependency pins separately.");
      }
      return [];
    }
    const resolved: PackResolvedDependencyIconV1[] = [];
    const seen = new Set<string>();
    if (new Set(pins.map((pin) => pin.packId)).size !== pins.length) {
      throw new Error("A Pack dependency appears more than once.");
    }

    for (const pin of pins) {
      const cacheKey = `${pin.packId}@${pin.version}:${pin.contentHash}`;
      const cached = this.resolvedPinCache.get(cacheKey);
      if (cached) {
        const selected = iconKeys
          ? cached.filter((icon) => iconKeys.has(`${icon.packId}\0${icon.iconId}`))
          : cached;
        resolved.push(...selected.map((icon) => ({
          ...icon,
          ...(icon.name !== undefined ? { name: icon.name } : {}),
          ...(icon.category !== undefined ? { category: icon.category } : {}),
          bytes: new Uint8Array(icon.bytes),
          ...(icon.keywords ? { keywords: [...icon.keywords] } : {}),
          originalBytes: new Uint8Array(icon.originalBytes),
        })));
        continue;
      }
      if (iconKeys) {
        const metadata = (await this.resolveDependencyPinMetadata([pin])).filter((icon) =>
          iconKeys.has(`${icon.packId}\0${icon.iconId}`));
        const packageDirectory = path.join(
          this.packageRoot,
          packageKey(pin.packId, pin.version, this.sha256),
        );
        await this.resolveRegularDirectory(packageDirectory);
        for (const icon of metadata) {
          const key = `${icon.packId}\0${icon.iconId}`;
          if (seen.has(key)) {
            throw new Error(`Duplicate dependency icon "${icon.packId}/${icon.iconId}".`);
          }
          seen.add(key);
          const file = await this.readRegularFileInside(
            packageDirectory,
            path.join(packageDirectory, ...packPathSchema.parse(icon.filePath).split("/")),
          );
          const original = await this.readRegularFileInside(
            packageDirectory,
            path.join(packageDirectory, ...packPathSchema.parse(icon.originalPath).split("/")),
          );
          if (!file || file.byteLength !== icon.fileByteCount ||
              this.sha256(file) !== icon.fileSha256) {
            throw new Error(`Dependency icon "${icon.packId}/${icon.iconId}" failed its byte check.`);
          }
          if (!original || original.byteLength !== icon.originalByteCount ||
              this.sha256(original) !== icon.originalSha256) {
            throw new Error(`Dependency icon "${icon.packId}/${icon.iconId}" failed its original byte check.`);
          }
          resolved.push({
            packId: icon.packId,
            version: icon.version,
            iconId: icon.iconId,
            assetId: icon.assetId,
            ...(icon.name !== undefined ? { name: icon.name } : {}),
            ...(icon.category !== undefined ? { category: icon.category } : {}),
            ...(icon.keywords ? { keywords: [...icon.keywords] } : {}),
            mime: icon.mime,
            bytes: new Uint8Array(file),
            originalPath: icon.originalPath,
            evidenceId: icon.evidenceId,
            originalBytes: new Uint8Array(original),
            acceptedAt: icon.acceptedAt,
            capturedAt: icon.capturedAt,
          });
        }
        continue;
      }
      const dependency = await this.loadIconCollection(pin.packId, pin.version);
      if (!dependency) {
        throw new Error(`Dependency Pack "${pin.packId}" version "${pin.version}" (expected hash ${pin.contentHash}) is missing.`);
      }
      if (dependency.record.contentHash !== pin.contentHash) {
        throw new Error(`Dependency Pack "${pin.packId}" version "${pin.version}" changed content (expected hash ${pin.contentHash}).`);
      }
      const files = new Map(dependency.files.map((file) => [file.path, file.bytes]));
      const receipts = new Map(dependency.manifest.references.map((receipt) => [receipt.evidenceId, receipt]));
      const inventory = new Map(dependency.manifest.files.map((file) => [file.path, file]));
      const pinIcons: PackResolvedDependencyIconV1[] = [];
      for (const asset of dependency.manifest.assets) {
        const key = `${pin.packId}\0${asset.assetId}`;
        if (seen.has(key)) throw new Error(`Duplicate dependency icon "${pin.packId}/${asset.assetId}".`);
        seen.add(key);
        const receipt = receipts.get(asset.evidenceId);
        const file = files.get(asset.filePath);
        const original = receipt ? files.get(receipt.filePath) : undefined;
        const record = inventory.get(asset.filePath);
        if (!receipt || !file || !original || !record || receipt.assetId !== asset.assetId) {
          throw new Error(`Dependency icon "${pin.packId}/${asset.assetId}" is missing or changed.`);
        }
        if (file.byteLength !== record.byteCount ||
            this.sha256(file) !== record.sha256 ||
            original.byteLength !== receipt.byteCount ||
            this.sha256(original) !== receipt.sha256) {
          throw new Error(`Dependency icon "${pin.packId}/${asset.assetId}" failed its byte check.`);
        }
        const receiptTimestamp = "capturedAt" in receipt
          ? receipt.capturedAt
          : receipt.recordedAt;
        const resolvedIcon: PackResolvedDependencyIconV1 = {
          packId: pin.packId,
          version: pin.version,
          iconId: asset.assetId,
          assetId: `dependency-${this.sha256(new TextEncoder().encode(key)).slice(0, 32)}`,
          ...(asset.name !== undefined ? { name: asset.name } : {}),
          ...(asset.category !== undefined ? { category: asset.category } : {}),
          ...(asset.keywords ? { keywords: [...asset.keywords] } : {}),
          mime: record.mime as PackResolvedDependencyIconV1["mime"],
          bytes: new Uint8Array(file),
          originalPath: receipt.filePath,
          evidenceId: receipt.evidenceId,
          originalBytes: new Uint8Array(original),
          acceptedAt: dependency.record.acceptance.acceptedAt,
          capturedAt: receiptTimestamp,
        };
        pinIcons.push(resolvedIcon);
        resolved.push({
          ...resolvedIcon,
          ...(resolvedIcon.name !== undefined ? { name: resolvedIcon.name } : {}),
          ...(resolvedIcon.category !== undefined ? { category: resolvedIcon.category } : {}),
          bytes: new Uint8Array(resolvedIcon.bytes),
          ...(resolvedIcon.keywords ? { keywords: [...resolvedIcon.keywords] } : {}),
          originalBytes: new Uint8Array(resolvedIcon.originalBytes),
        });
      }
      this.resolvedPinCache.set(cacheKey, pinIcons);
    }
    return resolved;
  }

  private async loadDependencyPinMetadata(
    pin: PackDependencyPinV1,
  ): Promise<PackDependencyIconMetadataV1[]> {
    packDependencyPinSchemaV1.parse(pin);
    const key = packageKey(pin.packId, pin.version, this.sha256);
    const recordBytes = await this.readRegularFile(path.join(this.recordRoot, `${key}.json`));
    if (!recordBytes) {
      throw new Error(
        `Dependency Pack "${pin.packId}" version "${pin.version}" (expected hash ${pin.contentHash}) is missing.`,
      );
    }
    const record = packLibraryRecordSchemaV1.parse(JSON.parse(recordBytes.toString("utf8")));
    if (record.packId !== pin.packId || record.version !== pin.version ||
        record.packageLocator !== `pack-${key.slice(0, 48)}`) {
      throw new Error("The accepted icon Pack identity is invalid.");
    }
    if (record.contentHash !== pin.contentHash) {
      throw new Error(
        `Dependency Pack "${pin.packId}" version "${pin.version}" changed content (expected hash ${pin.contentHash}).`,
      );
    }
    const packageDirectory = path.join(this.packageRoot, key);
    await this.resolveRegularDirectory(packageDirectory);
    const manifestBytes = await this.readRegularFileInside(
      packageDirectory,
      path.join(packageDirectory, "manifest.yaml"),
    );
    if (!manifestBytes) {
      throw new Error(`Accepted Pack ${pin.packId} version ${pin.version} is missing its manifest.`);
    }
    const manifest = parsePackManifestYamlForFormat(
      new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes),
      this.sha256,
    );
    if (manifest.schemaVersion !== 2 || manifest.kind !== "icon-collection") {
      throw new Error("The accepted Pack is not an icon collection.");
    }
    const contentHash = computePackContentHashV2IconCollection(
      manifestBytes,
      manifest.files,
      this.sha256,
    );
    validateIconLibraryRecord(record, manifest, contentHash, this.sha256);
    const receipts = new Map(manifest.references.map((receipt) => [receipt.evidenceId, receipt]));
    const inventory = new Map(manifest.files.map((file) => [file.path, file]));
    return manifest.assets.map((asset) => {
      const receipt = receipts.get(asset.evidenceId);
      const transformed = inventory.get(asset.filePath);
      const original = receipt ? inventory.get(receipt.filePath) : undefined;
      if (!receipt || !transformed || !original || receipt.assetId !== asset.assetId) {
        throw new Error(`Dependency icon "${pin.packId}/${asset.assetId}" is missing or changed.`);
      }
      const capturedAt = "capturedAt" in receipt ? receipt.capturedAt : receipt.recordedAt;
      return {
        packId: pin.packId,
        version: pin.version,
        iconId: asset.assetId,
        assetId: `dependency-${this.sha256(
          new TextEncoder().encode(`${pin.packId}\0${asset.assetId}`),
        ).slice(0, 32)}`,
        ...(asset.name !== undefined ? { name: asset.name } : {}),
        ...(asset.category !== undefined ? { category: asset.category } : {}),
        ...(asset.keywords ? { keywords: [...asset.keywords] } : {}),
        mime: transformed.mime as PackDependencyIconMetadataV1["mime"],
        filePath: asset.filePath,
        fileByteCount: transformed.byteCount,
        fileSha256: transformed.sha256,
        originalPath: receipt.filePath,
        originalByteCount: original.byteCount,
        originalSha256: original.sha256,
        evidenceId: receipt.evidenceId,
        acceptedAt: record.acceptance.acceptedAt,
        capturedAt,
      };
    });
  }

  async listDependencyChoices(query = ""): Promise<Array<{
    packId: string; version: string; contentHash: string; name: string; iconCount: number;
    kind: "icons" | "components";
  }>> {
    const cacheKey = query.trim().toLocaleLowerCase();
    const cached = this.dependencyChoiceCache.get(cacheKey);
    if (cached) return cached;
    const pending = this.buildDependencyChoices(cacheKey);
    this.dependencyChoiceCache.set(cacheKey, pending);
    return pending;
  }

  private async buildDependencyChoices(needle: string): Promise<Array<{
    packId: string; version: string; contentHash: string; name: string; iconCount: number;
    kind: "icons" | "components";
  }>> {
    const records = await this.listRecords();
    const result: Array<{
      packId: string; version: string; contentHash: string; name: string; iconCount: number;
      kind: "icons" | "components";
    }> = [];
    for (const record of records) {
      const manifest = await this.readLibraryManifest(record);
      const kind: "icons" | "components" | null =
        manifest.schemaVersion === 2 && manifest.kind === "icon-collection"
        ? "icons" : manifest.schemaVersion === 1 ||
          (manifest.schemaVersion === 3 && manifest.kind === "component-pack")
          ? "components" : null;
      if (!kind) continue;
      if (needle && !manifest.identity.name.toLocaleLowerCase().includes(needle) &&
          !manifest.identity.packId.toLocaleLowerCase().includes(needle)) continue;
      result.push({
        packId: record.packId,
        version: record.version,
        contentHash: record.contentHash,
        name: manifest.identity.name,
        iconCount: kind === "icons" ? manifest.assets.length : manifest.components.length,
        kind,
      });
    }
    return result;
  }

  async listAcceptedPackReferences(query = ""): Promise<AcceptedPackReferenceChoiceV1[]> {
    const cacheKey = query.trim().toLocaleLowerCase();
    const cached = this.referenceCache.get(cacheKey);
    if (cached) return cached;
    const pending = this.buildAcceptedPackReferences(cacheKey);
    this.referenceCache.set(cacheKey, pending);
    return pending;
  }

  private async buildAcceptedPackReferences(
    needle: string,
  ): Promise<AcceptedPackReferenceChoiceV1[]> {
    const result: AcceptedPackReferenceChoiceV1[] = [];
    for (const record of await this.listRecords()) {
      const manifest = await this.readLibraryManifest(record);
      const isIconCollection =
        manifest.schemaVersion === 2 && manifest.kind === "icon-collection";
      if (!isIconCollection && manifest.schemaVersion === 2) continue;
      if (needle && !manifest.identity.name.toLocaleLowerCase().includes(needle) &&
          !manifest.identity.packId.toLocaleLowerCase().includes(needle)) continue;
      result.push({
        packId: record.packId,
        version: record.version,
        contentHash: record.contentHash,
        name: manifest.identity.name,
        kind: isIconCollection ? "icon-collection" : "component-pack",
        itemCount: isIconCollection ? manifest.assets.length : manifest.components.length,
      });
    }
    return result;
  }

  async listDependents(packId: string): Promise<Array<{
    packId: string; version: string; dependencyVersion: string;
  }>> {
    const dependents = [];
    for (const record of await this.listRecords()) {
      const manifest = await this.readLibraryManifest(record);
      if (manifest.schemaVersion !== 2 &&
          manifest.dependencies.some((pin) => pin.packId === packId)) {
        const pin = manifest.dependencies.find((item) => item.packId === packId)!;
        dependents.push({
          packId: record.packId,
          version: record.version,
          dependencyVersion: pin.version,
        });
      }
    }
    return dependents;
  }

  private async readLibraryManifest(record: PackLibraryRecordV1): Promise<PackManifest> {
    const cacheKey = this.metadataKey(record);
    const cached = this.manifestCache.get(cacheKey);
    if (cached) return cached;
    const pending = this.readLibraryManifestUncached(record);
    this.manifestCache.set(cacheKey, pending);
    try {
      return await pending;
    } catch (error) {
      this.manifestCache.delete(cacheKey);
      throw error;
    }
  }

  private async readLibraryManifestUncached(record: PackLibraryRecordV1): Promise<PackManifest> {
    const key = packageKey(record.packId, record.version, this.sha256);
    const bytes = await this.readRegularFile(path.join(this.packageRoot, key, "manifest.yaml"));
    if (!bytes) throw new Error(`Accepted Pack ${record.packId} version ${record.version} is missing its manifest.`);
    const manifest = parsePackManifestYamlForFormat(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      this.sha256,
    );
    if (manifest.identity.packId !== record.packId ||
        manifest.identity.version !== record.version) {
      throw new Error("The accepted Pack manifest identity changed.");
    }
    return manifest;
  }

  private async readIconCollectionSafetyEntriesUncached(
    summary: PackIconCollectionLibrarySummaryV2,
  ): Promise<PackIconCollectionSafetyEntryV2[]> {
    const metadata = summary.manifest.files.find((file) =>
      file.path === "checks/asset-safety.json");
    if (!metadata) throw new Error("The accepted icon Pack safety details are unavailable.");
    const key = packageKey(summary.record.packId, summary.record.version, this.sha256);
    const packageDirectory = path.join(this.packageRoot, key);
    const bytes = await this.readRegularFileInside(
      packageDirectory,
      path.join(packageDirectory, ...metadata.path.split("/")),
    );
    if (!bytes || bytes.byteLength !== metadata.byteCount ||
        this.sha256(bytes) !== metadata.sha256) {
      throw new Error("The accepted icon Pack safety evidence changed.");
    }
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!Array.isArray(parsed)) {
      throw new Error("The accepted icon Pack safety evidence is invalid.");
    }
    return parsed.map((entry) => {
      if (typeof entry !== "object" || entry === null) {
        throw new Error("The accepted icon Pack safety evidence is invalid.");
      }
      const value = entry as Record<string, unknown>;
      for (const field of ["asset", "name", "reason", "result"]) {
        if (value[field] !== undefined && typeof value[field] !== "string") {
          throw new Error("The accepted icon Pack safety evidence is invalid.");
        }
      }
      return entry as PackIconCollectionSafetyEntryV2;
    });
  }

  async materializeComponentPackDependencies(
    draft: PackDraftPackageV1,
  ): Promise<PackDraftPackageV1> {
    const componentPins = draft.manifest.dependencies.filter((pin) => pin.kind === "components");
    const componentFiles = new Map<string, Uint8Array>();
    const componentExports: Array<{
      packId: string; componentId: string; sourcePath: string; exportName: string;
    }> = [];
    const dependencyTokens: Array<{
      packId: string; tokenId: string; cssProperty: string; values: Record<string, string>;
    }> = [];
    for (const pin of componentPins) {
      const dependency = await this.load(pin.packId, pin.version);
      if (!dependency || dependency.record.contentHash !== pin.contentHash) {
        throw new Error(
          `Dependency Component Pack "${pin.packId}" version "${pin.version}" is missing or changed.`,
        );
      }
      const manifestPath = dependency.manifest.consumerManifestPath;
      const manifestFile = manifestPath
        ? dependency.files.find((file) => file.path === manifestPath)
        : undefined;
      if (!manifestFile) {
        throw new Error(`Dependency Component Pack "${pin.packId}" has no consumer manifest.`);
      }
      const consumer = packConsumerManifestSchemaV2.parse(
        JSON.parse(new TextDecoder().decode(manifestFile.bytes)));
      for (const component of consumer.components ?? []) {
        const source = dependency.files.find((file) => file.path === component.sourcePath);
        if (!source) {
          throw new Error(
            `Dependency component "${pin.packId}/${component.componentId}" is missing its source.`,
          );
        }
        componentFiles.set(`dependencies/${pin.packId}/${component.sourcePath}`, source.bytes);
        componentExports.push({
          packId: pin.packId,
          componentId: component.componentId,
          sourcePath: `dependencies/${pin.packId}/${component.sourcePath}`,
          exportName: component.exportName,
        });
      }
      for (const dependency of componentExports) {
        const source = componentFiles.get(dependency.sourcePath);
        if (!source) {
          throw new Error(
            `Dependency component "${dependency.packId}/${dependency.componentId}" has no resolved bytes.`,
          );
        }
      }
      for (const token of consumer.tokens ?? []) {
        dependencyTokens.push({
          packId: pin.packId,
          tokenId: token.tokenId,
          cssProperty: token.cssProperty,
          values: token.values,
        });
      }
    }
    const componentsById = new Map(draft.manifest.components.map((component) =>
      [component.componentId, component]));
    const componentIconUsage = draft.manifest.components.flatMap((component) =>
      component.dependencies.icons.map((icon) => ({
        componentId: component.componentId,
        packId: icon.packId,
        iconId: icon.iconId,
      })));
    const patternsFile = draft.files.find((file) => file.path === "design/patterns.json");
    const patterns = patternsFile
      ? packPatternsSchemaV1.parse(JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(patternsFile.bytes)))
      : { patterns: [] };
    const consumerFile = draft.files.find((file) => file.path === "consumer/manifest.json");
    if (!consumerFile) throw new Error("The Component Pack consumer manifest is missing.");
    const parsedConsumer = packConsumerManifestSchemaV2.parse(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(consumerFile.bytes)));
    const templateIconUsage = (parsedConsumer.templates ?? []).flatMap((template) => {
      const pattern = patterns.patterns.find((item) => item.patternId === template.patternId);
      if (!pattern) throw new Error(`The template pattern "${template.patternId}" is missing.`);
      const componentIds = new Set([
        ...pattern.componentIds,
        ...pattern.layouts.flatMap((layout) =>
          layout.placements.map((placement) => placement.componentId)),
      ]);
      return [...componentIds].flatMap((componentId) => {
        const component = componentsById.get(componentId);
        if (!component) throw new Error(`Template "${template.templateId}" references an unknown component.`);
        return component.dependencies.icons.map((icon) => ({
          templateId: template.templateId,
          packId: icon.packId,
          iconId: icon.iconId,
        }));
      });
    });
    const usedIconKeys = new Set([
      ...componentIconUsage,
      ...templateIconUsage,
    ].map((icon) => `${icon.packId}\0${icon.iconId}`));
    const icons = await this.resolveDependencyPins(
      draft.manifest.dependencies.filter((pin) => pin.kind !== "components"),
      usedIconKeys,
    );
      if (icons.length > packLimitsDependencyV1.icons) {
        throw new Error("The Component Pack dependency icon limit was reached.");
      }
    const files = draft.files.filter((file) => !file.path.startsWith("dependencies/") &&
        file.path !== "consumer/manifest.json" && !file.path.startsWith("checks/"));
    for (const [filePath, bytes] of componentFiles) {
      files.push({ path: filePath, bytes: new Uint8Array(bytes) });
    }
    const inventory = draft.manifest.files.filter((file) => !file.path.startsWith("dependencies/") &&
        file.path !== "consumer/manifest.json" && !file.path.startsWith("checks/"));
    for (const file of files) {
      if (file.path.startsWith("dependencies/") &&
          !inventory.some((item) => item.path === file.path)) {
        inventory.push({
          path: file.path,
          role: "source",
          mime: file.path.endsWith(".tsx") ? "text/typescript" : "text/plain",
          byteCount: file.bytes.byteLength,
          sha256: this.sha256(file.bytes),
        });
      }
    }
    const references = draft.manifest.references.filter((receipt) =>
        !("filePath" in receipt) || !receipt.filePath?.startsWith("dependencies/"));
    const assets = draft.manifest.assets.filter((asset) =>
        !asset.filePath.startsWith("dependencies/"));
    const bundled: PackBundledDependencyIconV1[] = [];
    for (const icon of icons) {
        const directory = `dependencies/${icon.packId}`;
        const extension = icon.mime === "image/svg+xml" ? "svg"
          : icon.mime === "image/png" ? "png"
            : icon.mime === "image/jpeg" ? "jpg" : "webp";
        const originalPath = `${directory}/original/${icon.iconId}.${extension}`;
        let packagedBytes = icon.originalBytes;
        let filePath = originalPath;
        let role: "icon-original" | "icon-transformed" = "icon-original";
        if (icon.mime === "image/svg+xml") {
          packagedBytes = new Uint8Array(transformSafeSvgIds(
            Buffer.from(icon.originalBytes),
            `dep-${this.sha256(new TextEncoder().encode(`${icon.packId}\0${icon.iconId}`)).slice(0, 32)}`,
          ));
          filePath = `${directory}/transformed/${icon.iconId}.svg`;
          role = "icon-transformed";
        }
        files.push(
          { path: originalPath, bytes: new Uint8Array(icon.originalBytes) },
          ...(filePath === originalPath ? [] : [{ path: filePath, bytes: packagedBytes }]),
        );
        inventory.push(
          {
            path: originalPath,
            role: "icon-original",
            mime: icon.mime,
            byteCount: icon.originalBytes.byteLength,
            sha256: this.sha256(icon.originalBytes),
          },
          ...(filePath === originalPath ? [] : [{
            path: filePath,
            role,
            mime: "image/svg+xml" as const,
            byteCount: packagedBytes.byteLength,
            sha256: this.sha256(packagedBytes),
          }]),
        );
        const evidenceId = `dependency-evidence-${this.sha256(
          new TextEncoder().encode(`${icon.packId}\0${icon.iconId}\0${icon.evidenceId}`),
        ).slice(0, 32)}`;
        references.push({
          schemaVersion: 1,
          evidenceId,
          sourceId: icon.packId,
          assetId: icon.assetId,
          representation: "icon",
          filePath: originalPath,
          byteCount: icon.originalBytes.byteLength,
          sha256: this.sha256(icon.originalBytes),
          sourceRevision: 1,
          captureRevision: 1,
          locator: { kind: "opaque", value: `accepted-pack:${icon.packId}@${icon.version}` },
          capturedAt: icon.capturedAt,
          productBuild: `dependency:${icon.version}`,
          renderProfile: null,
          redaction: "not-required",
          review: "reviewed",
          supplyPurposes: ["pack-asset"],
          provenance: {
            kind: "accepted-pack",
            packId: icon.packId,
            version: icon.version,
            contentHash: draft.manifest.dependencies.find((pin) =>
              pin.packId === icon.packId && pin.version === icon.version)!.contentHash,
          },
        });
        assets.push({
          assetId: icon.assetId,
          filePath,
          evidenceId,
          ...(icon.name !== undefined ? { name: icon.name } : {}),
          ...(icon.category !== undefined ? { category: icon.category } : {}),
          ...(icon.keywords ? { keywords: icon.keywords } : {}),
        });
        bundled.push({
          packId: icon.packId,
          iconId: icon.iconId,
          assetId: icon.assetId,
          filePath,
          originalFilePath: originalPath,
          sourceEvidenceId: evidenceId,
          sourceReceiptHash: this.sha256(new TextEncoder().encode(JSON.stringify(
            references.find((receipt) => receipt.evidenceId === evidenceId)))),
          ...(icon.name !== undefined ? { name: icon.name } : {}),
          ...(icon.category !== undefined ? { category: icon.category } : {}),
          ...(icon.keywords ? { keywords: icon.keywords } : {}),
        });
      }
      const inventoryKeys = new Set(bundled.map((icon) => `${icon.packId}\0${icon.iconId}`));
      for (const usage of [...componentIconUsage, ...templateIconUsage]) {
        if (!inventoryKeys.has(`${usage.packId}\0${usage.iconId}`)) {
          throw new Error(`Dependency icon "${usage.packId}/${usage.iconId}" is missing from the pinned inventory.`);
        }
      }
      const consumer: PackConsumerManifestV2 = {
        ...parsedConsumer,
        schemaVersion: 2,
        packId: draft.manifest.identity.packId,
        packVersion: draft.manifest.identity.version,
        dependencies: draft.manifest.dependencies,
        dependencyIcons: bundled.map((icon) => ({
          packId: icon.packId,
          iconId: icon.iconId,
          assetId: icon.assetId,
          filePath: icon.filePath,
        })),
        componentIconUsage,
        templateIconUsage,
        dependencyComponents: componentExports,
        dependencyTokens,
        scopeId: parsedConsumer.scopeId,
      };
      const consumerBytes = new TextEncoder().encode(JSON.stringify(
        packConsumerManifestSchemaV2.parse(consumer), null, 2));
      files.push({ path: "consumer/manifest.json", bytes: consumerBytes });
      inventory.push({
        path: "consumer/manifest.json",
        role: "layout",
        mime: "application/json",
        byteCount: consumerBytes.byteLength,
        sha256: this.sha256(consumerBytes),
      });
      if (files.length > packLimitsV1.files ||
          files.reduce((sum, file) => sum + file.bytes.byteLength, 0) >
            packLimitsDependencyV1.packageBytes) {
        throw new Error("The Component Pack dependency package exceeds its package limit.");
      }
      const inventoryByPath = new Map(inventory.map((file) => [file.path, file]));
      const build = {
        ...draft.manifest.build,
        binding: {
          ...draft.manifest.build.binding,
          assetHash: this.sha256(new TextEncoder().encode(JSON.stringify(assets.map((asset) => [
            asset.assetId, asset.filePath, inventoryByPath.get(asset.filePath)?.sha256,
          ])))),
        },
      };
      const baseManifest = {
        ...draft.manifest,
        files: inventory,
        references,
        assets,
        build,
        bundledDependencyIcons: bundled,
        consumerManifestPath: "consumer/manifest.json",
      };
      const manifest = validatePackManifestForFormat({
        ...baseManifest,
        validation: baseManifest.validation.map((record) => ({
          ...record,
          status: "not-run" as const,
          evidencePaths: [],
          reason: "Rerun this check after resolving the Pack dependencies.",
          decisionRecordId: null,
        })),
      }, this.sha256);
      if (manifest.schemaVersion === 2) throw new Error("A Component Pack is required.");
      const manifestYaml = stringifyPackManifestYamlForFormat(manifest, this.sha256);
      validatePackPackageBytesForFormat(
        new TextEncoder().encode(manifestYaml),
        files.map((file) => ({ ...file, kind: "file" as const })),
        this.sha256,
      );
      return { manifest, manifestYaml, files };
    }

  async listRecords(): Promise<PackLibraryRecordV1[]> {
    if (!await this.isRegularDirectory(this.recordRoot)) return [];
    let entries: Awaited<ReturnType<PackLibraryFileSystem["readdir"]>>;
    try {
      entries = await this.fileSystem.readdir(this.recordRoot);
    } catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }

    const records: PackLibraryRecordV1[] = [];
    for (const entry of entries) {
      if (!entry.name.endsWith(".json")) continue;
      if (entry.isSymbolicLink() || !entry.isFile() || !/^[a-f0-9]{64}\.json$/u.test(entry.name)) {
        throw new Error("A Pack library record is not a regular named file.");
      }
      const bytes = await this.readRegularFile(path.join(this.recordRoot, entry.name));
      if (!bytes) continue;
      let rawRecord: unknown;
      try {
        rawRecord = JSON.parse(bytes.toString("utf8"));
      } catch {
        throw new Error("An accepted Pack record is not valid JSON.");
      }
      const record = packLibraryRecordSchemaV1.parse(rawRecord);
      const key = packageKey(record.packId, record.version, this.sha256);
      if (entry.name !== `${key}.json` || record.packageLocator !== `pack-${key.slice(0, 48)}`) {
        throw new Error("An accepted Pack record does not match its library key.");
      }
      records.push(record);
    }
    return records.sort((left, right) =>
      Date.parse(right.acceptance.acceptedAt) - Date.parse(left.acceptance.acceptedAt) ||
      left.packId.localeCompare(right.packId) ||
      left.version.localeCompare(right.version));
  }

  async listMetadata(): Promise<Array<{
    packId: string;
    version: string;
    name: string;
    kind: "components" | "icons";
    acceptedAt: string;
    previewIcons?: PackIconListPreviewV1[];
  }>> {
    if (!this.metadataCache) this.metadataCache = this.buildMetadata();
    return this.metadataCache;
  }

  private async buildMetadata(): Promise<Array<{
    packId: string;
    version: string;
    name: string;
    kind: "components" | "icons";
    acceptedAt: string;
    previewIcons?: PackIconListPreviewV1[];
  }>> {
    const records = await this.listRecords();
    const metadata = [];
    for (const record of records) {
      const manifest = await this.readLibraryManifest(record);
      const previewIcons = manifest.schemaVersion === 2 && manifest.kind === "icon-collection"
        ? await this.listIconPreviews(record, manifest)
        : [];
      metadata.push({
        packId: record.packId,
        version: record.version,
        name: manifest.identity.name,
        kind: manifest.schemaVersion === 2 && manifest.kind === "icon-collection"
          ? "icons" as const
          : "components" as const,
        acceptedAt: record.acceptance.acceptedAt,
        ...(previewIcons.length ? { previewIcons } : {}),
      });
    }
    return metadata;
  }

  async delete(packId: string): Promise<number> {
    const records = (await this.listRecords()).filter((record) => record.packId === packId);
    if (!records.length) return 0;
    const lockKey = `pack:${packId}`;
    if (this.writing.has(lockKey)) throw new Error("Another library write is in progress for this Pack.");
    this.writing.add(lockKey);
    try {
      const dependents = await this.listDependents(packId);
      if (dependents.length) {
        throw new Error(`Cannot delete ${packId}. These exact Pack versions depend on it: ` +
          dependents.map((item) =>
            `${item.packId}@${item.version} pins ${packId}@${item.dependencyVersion}`).join(", ") + ".");
      }
      for (const record of records) {
        const key = packageKey(record.packId, record.version, this.sha256);
        await this.removeInside(this.packageRoot, path.join(this.packageRoot, key), true);
        await this.removeInside(this.recordRoot, path.join(this.recordRoot, `${key}.json`), false);
      }
      return records.length;
    } finally {
      this.invalidateMetadata(packId);
      this.writing.delete(lockKey);
    }
  }

  private async removeInside(root: string, target: string, directory: boolean): Promise<void> {
    const relative = path.relative(path.resolve(root), path.resolve(target));
    if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error("The Pack library deletion path is outside its root.");
    }
    const info = await this.fileSystem.lstat(target);
    if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile())) {
      throw new Error("The Pack library deletion target is not a regular file or directory.");
    }
    if (this.fileSystem.realpath) {
      const canonicalRoot = await this.fileSystem.realpath(root);
      const canonicalTarget = await this.fileSystem.realpath(target);
      const canonicalRelative = path.relative(canonicalRoot, canonicalTarget);
      if (!canonicalRelative || canonicalRelative === ".." ||
          canonicalRelative.startsWith(`..${path.sep}`) || path.isAbsolute(canonicalRelative)) {
        throw new Error("The Pack library deletion path escapes its root.");
      }
    }
    await this.fileSystem.rm(target, { recursive: true, force: true });
  }

  private async listIconPreviews(
    record: PackLibraryRecordV1,
    manifest: PackManifestV2IconCollection,
  ): Promise<PackIconListPreviewV1[]> {
    const cacheKey = this.metadataKey(record);
    const cached = this.previewCache.get(cacheKey);
    if (cached) return cached;
    const pending = this.listIconPreviewsUncached(record, manifest);
    this.previewCache.set(cacheKey, pending);
    return pending;
  }

  private async listIconPreviewsUncached(
    record: PackLibraryRecordV1,
    manifest: PackManifestV2IconCollection,
  ): Promise<PackIconListPreviewV1[]> {
    const key = packageKey(record.packId, record.version, this.sha256);
    const packageDirectory = path.join(this.packageRoot, key);
    const metadataByPath = new Map(manifest.files.map((file) => [file.path, file]));
    const previews: PackIconListPreviewV1[] = [];
    for (const asset of selectPackIconPreviewAssets(manifest.assets)) {
      const metadata = metadataByPath.get(asset.filePath);
      if (!metadata) continue;
      const bytes = await this.readRegularFile(path.join(packageDirectory, ...asset.filePath.split("/")));
      if (!bytes || bytes.byteLength !== metadata.byteCount || this.sha256(bytes) !== metadata.sha256) {
        throw new Error(`The accepted icon Pack file "${asset.filePath}" changed.`);
      }
      previews.push({
        assetId: asset.assetId,
        name: asset.name ?? asset.assetId,
        mime: metadata.mime as PackIconListPreviewV1["mime"],
        dataBase64: Buffer.from(bytes).toString("base64"),
      });
    }
    return previews;
  }

  private metadataKey(
    record: Pick<PackLibraryRecordV1, "packId" | "version" | "contentHash">,
  ): string {
    return `${record.packId}\0${record.version}\0${record.contentHash}`;
  }

  private invalidateMetadata(packId: string): void {
    for (const key of [
      ...this.manifestCache.keys(),
      ...this.previewCache.keys(),
      ...this.safetyCache.keys(),
    ]) {
      if (key.startsWith(`${packId}\0`)) {
        this.manifestCache.delete(key);
        this.previewCache.delete(key);
      }
    }
    for (const key of this.safetyCache.keys()) {
      if (key.startsWith(`${packId}@`)) this.safetyCache.delete(key);
    }
    this.metadataCache = undefined;
    this.referenceCache.clear();
    this.dependencyChoiceCache.clear();
    for (const key of this.dependencyPinMetadataCache.keys()) {
      if (key.startsWith(`${packId}@`)) this.dependencyPinMetadataCache.delete(key);
    }
    for (const key of this.resolvedPinCache.keys()) {
      if (key.startsWith(`${packId}@`)) this.resolvedPinCache.delete(key);
    }
  }

  private async validateNewVersion(manifest: PackComponentManifest): Promise<void> {
    const records = (await this.listRecords()).filter((record) => record.packId === manifest.identity.packId);
    if (records.length === 0) return;
    const latest = records.reduce((current, record) =>
      comparePackVersionPrecedence(record.version, current.version) > 0 ? record : current);
    if (comparePackVersionPrecedence(manifest.identity.version, latest.version) <= 0) {
      throw new Error("A new Pack version must be higher than the latest accepted version.");
    }
    const latestKey = packageKey(latest.packId, latest.version, this.sha256);
    const latestManifestBytes = await this.readRegularFile(path.join(this.packageRoot, latestKey, "manifest.yaml"));
    if (!latestManifestBytes) throw new Error("The latest accepted Pack manifest is missing.");
    const latestManifest = parsePackManifestYamlForFormat(
      new TextDecoder("utf-8", { fatal: true }).decode(latestManifestBytes),
      this.sha256,
    );
    if (latestManifest.schemaVersion === 2) {
      throw new Error("A component Pack cannot follow an accepted icon collection.");
    }
    const previous = await this.load(manifest.identity.packId, latest.version);
    if (!previous) throw new Error("The latest accepted Pack version is missing.");
    validatePackVersionChange(previous.manifest, manifest, this.sha256);
  }

  private makeRecord(
    inspected: ReturnType<typeof validatePackPackageBytesForFormat>,
    authorId: string,
    acceptedAt: string,
    key: string,
  ): PackLibraryRecordV1 {
    const packId = inspected.manifest.identity.packId;
    const version = inspected.manifest.identity.version;
    return {
      schemaVersion: 1,
      status: "accepted",
      packId,
      version,
      contentHash: inspected.contentHash,
      packageLocator: `pack-${key.slice(0, 48)}`,
      acceptance: {
        actor: "local-author",
        authorId,
        acceptedAt,
        contentHash: inspected.contentHash,
      },
      inspectedValidationHashes: validationHashes(inspected.manifest, this.sha256),
    };
  }

  private async writePackage(
    directory: string,
    draft: PackDraftPackageV1,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.writeRegularFile(path.join(directory, "manifest.yaml"), new TextEncoder().encode(draft.manifestYaml));
    for (const file of draft.files) {
      if (signal?.aborted) throw new Error("Pack library acceptance was cancelled.");
      const target = path.join(directory, ...file.path.split("/"));
      await this.ensureDirectory(path.dirname(target));
      await this.writeRegularFile(target, file.bytes);
    }
  }

  private async writeIconPackage(
    directory: string,
    draft: PackIconCollectionDraftPackageV2,
    signal?: AbortSignal,
    onProgress?: (progress: PackIconCollectionAcceptanceInternalProgress) => void,
    skipReadBack = false,
  ): Promise<void> {
    const total = draft.files.length + 1;
    const reportWriting = createProgressReporter("writing", total, "Writing Pack files", onProgress);
    reportWriting(0);
    const manifestTarget = path.join(directory, "manifest.yaml");
    this.assertTargetInside(path.resolve(directory), manifestTarget);
    await this.writeRegularFile(
      manifestTarget,
      new TextEncoder().encode(draft.manifestYaml),
      !skipReadBack,
    );
    let completed = 1;
    reportWriting(completed);
    const directories = new Set<string>();
    for (const file of draft.files) {
      const filePath = packPathSchema.parse(file.path);
      directories.add(path.dirname(path.join(directory, ...filePath.split("/"))));
    }
    for (const dir of directories) {
      await this.ensureDirectory(dir);
    }
    for (let offset = 0; offset < draft.files.length; offset += 32) {
      if (signal?.aborted) throw new Error("Pack library acceptance was cancelled.");
      const chunk = draft.files.slice(offset, offset + 32);
      await Promise.all(chunk.map(async (file) => {
        const filePath = packPathSchema.parse(file.path);
        const target = path.join(directory, ...filePath.split("/"));
        this.assertTargetInside(path.resolve(directory), target);
        await this.writeRegularFile(target, file.bytes, !skipReadBack);
      }));
      completed += chunk.length;
      reportWriting(completed);
      await yieldToEventLoop();
    }
  }

  private async verifyStagedIconPackage(
    directory: string,
    draft: PackIconCollectionDraftPackageV2,
    signal?: AbortSignal,
    onProgress?: (progress: PackIconCollectionAcceptanceInternalProgress) => void,
  ): Promise<void> {
    const expected = new Map<string, Uint8Array>([
      ["manifest.yaml", new TextEncoder().encode(draft.manifestYaml)],
      ...draft.files.map((file) => [packPathSchema.parse(file.path), file.bytes] as const),
    ]);
    const directoryRoot = path.resolve(directory);
    const total = expected.size;
    const reportVerifying = createProgressReporter("verifying", total, "Verifying Pack files", onProgress);
    reportVerifying(0);
    const actual = await this.listRegularPackageFiles(directory);
    if (actual.length !== total || actual.some((file) => !expected.has(file))) {
      throw new Error("The staged icon Pack inventory did not verify.");
    }
    let completed = 0;
    for (let offset = 0; offset < actual.length; offset += 32) {
      if (signal?.aborted) throw new Error("Pack library acceptance was cancelled.");
      const chunk = actual.slice(offset, offset + 32);
      await Promise.all(chunk.map(async (relativePath) => {
        const target = path.join(directory, ...relativePath.split("/"));
        this.assertTargetInside(directoryRoot, target);
        const info = await this.fileSystem.lstat(target);
        if (info.isSymbolicLink() || !info.isFile()) {
          throw new Error("The staged icon Pack contains an unsafe file.");
        }
        const bytes = await this.fileSystem.readFile(target);
        if (!Buffer.from(bytes).equals(Buffer.from(expected.get(relativePath)!))) {
          throw new Error(`The staged icon Pack file "${relativePath}" changed.`);
        }
      }));
      completed += chunk.length;
      reportVerifying(completed);
      await yieldToEventLoop();
    }
  }

  private async listRegularPackageFiles(directory: string): Promise<string[]> {
    const files: string[] = [];
    const pending = [{ directory, relativePath: "" }];
    while (pending.length > 0) {
      const current = pending.pop()!;
      for (const entry of await this.fileSystem.readdir(current.directory)) {
        const relativePath = current.relativePath
          ? `${current.relativePath}/${entry.name}`
          : entry.name;
        const target = path.join(current.directory, entry.name);
        const info = await this.fileSystem.lstat(target);
        if (entry.isSymbolicLink() || info.isSymbolicLink()) {
          throw new Error("The staged icon Pack contains a link or reparse entry.");
        }
        if (entry.isDirectory() && info.isDirectory()) {
          pending.push({ directory: target, relativePath });
        } else if (entry.isFile() && info.isFile()) {
          if (relativePath !== "manifest.yaml") packPathSchema.parse(relativePath);
          files.push(relativePath);
        } else {
          throw new Error("The staged icon Pack contains an unsupported filesystem entry.");
        }
      }
    }
    return files;
  }

  private async readIconPackage(directory: string): Promise<PackIconCollectionDraftPackageV2> {
    await this.resolveRegularDirectory(directory);
    const directoryRoot = path.resolve(directory);
    const manifestBytes = await this.readRegularFileInside(
      directoryRoot,
      path.join(directoryRoot, "manifest.yaml"),
    );
    if (!manifestBytes) throw new Error("The accepted icon Pack manifest is missing.");
    const manifestYaml = new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes);
    const manifest = parsePackManifestYamlForFormat(manifestYaml, this.sha256);
    if (manifest.schemaVersion !== 2 || manifest.kind !== "icon-collection") {
      throw new Error("The accepted Pack is not an icon collection.");
    }
    let totalBytes = 0;
    for (const entry of manifest.files) {
      totalBytes += entry.byteCount;
      if (totalBytes > packLimitsIconCollectionV2.aggregateBytes) {
        throw new Error("The accepted icon Pack exceeds its aggregate byte limit.");
      }
    }
    const parentDirectories = new Set<string>();
    for (const entry of manifest.files) {
      const segments = packPathSchema.parse(entry.path).split("/");
      for (let count = 1; count < segments.length; count++) {
        parentDirectories.add(segments.slice(0, count).join(path.sep));
      }
    }
    for (const relativeDirectory of [...parentDirectories].sort(
      (left, right) => left.split(path.sep).length - right.split(path.sep).length,
    )) {
      const target = path.join(directoryRoot, relativeDirectory);
      this.assertTargetInside(directoryRoot, target);
      const info = await this.fileSystem.lstat(target);
      if (info.isSymbolicLink() || !info.isDirectory()) {
        throw new Error("The accepted icon Pack contains an unsafe directory.");
      }
    }
    const files: PackIconCollectionDraftPackageV2["files"] = [];
    for (let offset = 0; offset < manifest.files.length; offset += 32) {
      const chunk = manifest.files.slice(offset, offset + 32);
      const loaded = await Promise.all(chunk.map(async (entry) => {
        const filePath = packPathSchema.parse(entry.path);
        const bytes = await this.readRegularFileInside(
          directoryRoot,
          path.join(directoryRoot, ...filePath.split("/")),
        );
        if (!bytes) throw new Error(`The accepted icon Pack file "${filePath}" is missing.`);
        if (bytes.byteLength !== entry.byteCount) {
          throw new Error(`The accepted icon Pack file "${filePath}" size changed.`);
        }
        return { path: filePath, bytes: new Uint8Array(bytes) };
      }));
      files.push(...loaded);
    }
    return { manifest, manifestYaml, files };
  }

  private async readIconPackageIfPresent(directory: string): Promise<PackIconCollectionDraftPackageV2 | null> {
    if (!await this.isRegularDirectory(directory)) return null;
    return this.readIconPackage(directory);
  }

  private async readPackage(
    directory: string,
    record: Pick<PackLibraryRecordV1, "packId" | "version">,
  ): Promise<PackLibraryPackageContents> {
    const manifestBytes = await this.readRegularFile(path.join(directory, "manifest.yaml"));
    if (!manifestBytes) throw new Error("The accepted Pack manifest is missing.");
    const manifestYaml = new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes);
    const parsedManifest = parsePackManifestYamlForFormat(manifestYaml);
    if (parsedManifest.schemaVersion === 2) throw new Error("The accepted Pack is not a Component Pack.");
    const manifest = parsedManifest;
    if (manifest.identity.packId !== record.packId || manifest.identity.version !== record.version) {
      throw new Error("The accepted Pack manifest identity changed.");
    }
    await this.validatePackageInventory(directory, manifest);
    const files: PackDraftPackageV1["files"] = [];
    for (const entry of manifest.files) {
      const bytes = await this.readRegularFile(path.join(directory, ...entry.path.split("/")));
      if (!bytes) throw new Error(`The accepted Pack file "${entry.path}" is missing.`);
      files.push({ path: entry.path, bytes });
    }
    return { manifest, manifestYaml, files };
  }

  private async validatePackageInventory(
    directory: string,
    manifest: PackComponentManifest,
  ): Promise<void> {
    const expectedFiles = new Set(manifest.files.map((file) => packPathSchema.parse(file.path)));
    const expectedDirectories = new Set<string>();
    for (const filePath of expectedFiles) {
      const segments = filePath.split("/");
      for (let count = 1; count < segments.length; count++) {
        expectedDirectories.add(segments.slice(0, count).join("/"));
      }
    }

    const actualFiles: string[] = [];
    let manifestFound = false;
    let fileCount = 0;
    const pending = [{ directory, relativePath: "" }];
    while (pending.length > 0) {
      const current = pending.pop()!;
      for (const entry of await this.fileSystem.readdir(current.directory)) {
        const relativePath = current.relativePath
          ? `${current.relativePath}/${entry.name}`
          : entry.name;
        if (relativePath !== "manifest.yaml") packPathSchema.parse(relativePath);
        const entryPath = path.join(current.directory, entry.name);
        const info = await this.fileSystem.lstat(entryPath);
        if (entry.isSymbolicLink() || info.isSymbolicLink()) {
          throw new Error("The accepted Pack package contains a link or reparse entry.");
        }
        if (entry.isDirectory()) {
          if (!info.isDirectory() || !expectedDirectories.has(relativePath)) {
            throw new Error("The accepted Pack package contains an undeclared directory.");
          }
          pending.push({ directory: entryPath, relativePath });
          continue;
        }
        if (!entry.isFile() || !info.isFile()) {
          throw new Error("The accepted Pack package contains an unsupported filesystem entry.");
        }
        fileCount++;
        if (fileCount > packLimitsV1.files + 1) {
          throw new Error("The accepted Pack package exceeds its file limit.");
        }
        if (relativePath === "manifest.yaml") {
          manifestFound = true;
        } else {
          actualFiles.push(relativePath);
        }
      }
    }

    validatePaths(actualFiles.map((filePath) => ({ path: filePath })));
    if (!manifestFound || actualFiles.length !== expectedFiles.size ||
        actualFiles.some((filePath) => !expectedFiles.has(filePath))) {
      throw new Error("The accepted Pack package inventory does not match its manifest.");
    }
  }

  private async readPackageIfPresent(directory: string): Promise<PackLibraryPackageContents | null> {
    if (!await this.isRegularDirectory(directory)) return null;
    const manifestBytes = await this.readRegularFile(path.join(directory, "manifest.yaml"));
    if (!manifestBytes) throw new Error("An incomplete Pack package already uses this library version.");
    const manifestYaml = new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes);
    const manifest = parsePackManifestYamlForFormat(manifestYaml);
    if (manifest.schemaVersion === 2) throw new Error("The accepted Pack is not a Component Pack.");
    return this.readPackage(directory, manifest.identity);
  }

  private async writeRegularFile(
    target: string,
    bytes: Uint8Array,
    verifyReadBack = true,
  ): Promise<void> {
    await this.fileSystem.writeFile(target, bytes, { flag: "wx", mode: 0o600 });
    if (verifyReadBack) {
      const stored = await this.readRegularFile(target);
      if (!stored?.equals(Buffer.from(bytes))) {
        throw new Error("The Pack library file did not verify.");
      }
    }
  }

  private assertTargetInside(canonicalRoot: string, target: string): void {
    const relative = path.relative(path.resolve(canonicalRoot), path.resolve(target));
    if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error("The Pack library file path is outside its staging root.");
    }
  }

  private async resolveRegularDirectory(directory: string): Promise<void> {
    if (!await this.isRegularDirectory(directory)) {
      throw new Error("The Pack library staging path is not a regular directory.");
    }
    const canonicalRoot = await this.resolveLibraryRoot(false);
    if (this.fileSystem.realpath && this.fileSystem.stat) {
      const canonicalDirectory = await this.fileSystem.realpath(directory);
      if (!isWithinCanonicalRoot(canonicalRoot, canonicalDirectory)) {
        throw new Error("The Pack library staging path escapes its root.");
      }
      const info = await this.fileSystem.stat(canonicalDirectory);
      if (!info.isDirectory()) {
        throw new Error("The Pack library staging path is not a regular directory.");
      }
      return;
    }
  }

  private async atomicWrite(target: string, bytes: Buffer, signal?: AbortSignal): Promise<void> {
    if (await this.readRegularFile(target)) throw new Error("A Pack library record already exists.");
    const temporary = `${target}.${randomUUID()}.tmp`;
    let written = false;
    try {
      await this.fileSystem.writeFile(temporary, bytes, { flag: "wx", mode: 0o600 });
      written = true;
      const staged = await this.readRegularFile(temporary);
      if (!staged?.equals(bytes)) throw new Error("The staged Pack library record did not verify.");
      if (signal?.aborted) throw new Error("Pack library acceptance was cancelled.");
      await this.fileSystem.rename(temporary, target);
    } catch (error) {
      if (written || !(typeof error === "object" && error !== null && "code" in error && error.code === "EEXIST")) {
        await this.fileSystem.unlink(temporary).catch(() => undefined);
      }
      throw error;
    }
  }

  private async resolveLibraryRoot(createIfMissing: boolean): Promise<string> {
    if (createIfMissing) {
      await this.fileSystem.mkdir(this.root, { recursive: true, mode: 0o700 });
    }
    if (this.fileSystem.realpath && this.fileSystem.stat) {
      const canonicalRoot = await this.fileSystem.realpath(this.root);
      const info = await this.fileSystem.stat(canonicalRoot);
      if (!info.isDirectory()) {
        throw new Error("The Pack library path is not a regular directory.");
      }
      return canonicalRoot;
    }
    const info = await this.fileSystem.lstat(this.root);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new Error("The Pack library path is not a regular directory.");
    }
    return path.resolve(this.root);
  }

  private async ensureDirectory(directory: string): Promise<void> {
    const absolute = path.resolve(directory);
    const relative = path.relative(this.root, absolute);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      throw new Error("The Pack library path is outside the library root.");
    }
    const canonicalRoot = await this.resolveLibraryRoot(true);
    let current = this.root;
    for (const segment of relative.split(path.sep).filter(Boolean)) {
      current = path.join(current, segment);
      await this.fileSystem.mkdir(current, { recursive: true, mode: 0o700 });
      const info = await this.fileSystem.lstat(current);
      if (info.isSymbolicLink() || !info.isDirectory()) {
        throw new Error("The Pack library path is not a regular directory.");
      }
      if (this.fileSystem.realpath) {
        const canonicalChild = await this.fileSystem.realpath(current);
        if (!isWithinCanonicalRoot(canonicalRoot, canonicalChild)) {
          throw new Error("The Pack library path is not a regular directory.");
        }
      }
    }
  }

  private async isRegularDirectory(directory: string): Promise<boolean> {
    try {
      const absolute = path.resolve(directory);
      const relative = path.relative(this.root, absolute);
      if (relative.startsWith("..") || path.isAbsolute(relative)) {
        throw new Error("The Pack library path is outside the library root.");
      }
      const canonicalRoot = await this.resolveLibraryRoot(false);
      let current = this.root;
      for (const segment of relative.split(path.sep).filter(Boolean)) {
        current = path.join(current, segment);
        const info = await this.fileSystem.lstat(current);
        if (info.isSymbolicLink() || !info.isDirectory()) {
          throw new Error("The Pack library path is not a regular directory.");
        }
        if (this.fileSystem.realpath) {
          const canonicalChild = await this.fileSystem.realpath(current);
          if (!isWithinCanonicalRoot(canonicalRoot, canonicalChild)) {
            throw new Error("The Pack library path is not a regular directory.");
          }
        }
      }
      return true;
    } catch (error) {
      if (isMissing(error)) return false;
      throw error;
    }
  }

  private async readRegularFileInside(directory: string, file: string): Promise<Buffer | null> {
    const directoryRoot = path.resolve(directory);
    this.assertTargetInside(directoryRoot, file);
    try {
      const info = await this.fileSystem.lstat(file);
      if (info.isSymbolicLink() || !info.isFile() || info.size > packLimitsV1.outputBytes) {
        throw new Error("A Pack library file is not a regular bounded file.");
      }
      return await this.fileSystem.readFile(file);
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  private async readRegularFile(file: string): Promise<Buffer | null> {
    try {
      if (!await this.isRegularDirectory(path.dirname(file))) return null;
      const info = await this.fileSystem.lstat(file);
      if (info.isSymbolicLink() || !info.isFile() || info.size > packLimitsV1.outputBytes) {
        throw new Error("A Pack library file is not a regular bounded file.");
      }
      if (this.fileSystem.realpath && this.fileSystem.stat) {
        const canonicalRoot = await this.fileSystem.realpath(this.root);
        const canonicalFile = await this.fileSystem.realpath(file);
        if (!isWithinCanonicalRoot(canonicalRoot, canonicalFile)) {
          throw new Error("A Pack library file is not a regular bounded file.");
        }
      }
      return await this.fileSystem.readFile(file);
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }
}

function isWithinCanonicalRoot(canonicalRoot: string, canonicalTarget: string): boolean {
  const normalize = (value: string) =>
    process.platform === "win32" ? value.toLowerCase() : value;
  const root = normalize(path.resolve(canonicalRoot));
  const target = normalize(path.resolve(canonicalTarget));
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  return target === root || target.startsWith(prefix);
}
