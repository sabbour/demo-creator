import { createHash, randomUUID } from "node:crypto";
import { mkdir, lstat, readFile, readdir, realpath, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  packLimitsV1,
  packLimitsIconCollectionV2,
  packLibraryRecordSchemaV1,
  type PackLibraryRecordV1,
  type PackManifestV1,
} from "../shared/packs.js";
import {
  computePackContentHashV2IconCollection,
  comparePackVersionPrecedence,
  parsePackManifestYamlForFormat,
  parsePackManifestYaml,
  validatePackLibraryRecord,
  validatePackManifestV2IconCollection,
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
import type { PackDraftPackageV1 } from "./pack-store.js";
import { transformSafeSvgIds } from "./safe-media.js";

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
  manifest: PackManifestV1;
  manifestYaml: string;
  files: PackDraftPackageV1["files"];
}

export interface PackIconCollectionLibraryPackageV2 {
  record: PackLibraryRecordV1;
  manifest: PackManifestV2IconCollection;
  manifestYaml: string;
  files: PackDraftPackageV1["files"];
}

interface PackLibraryPackageContents {
  manifest: PackManifestV1;
  manifestYaml: string;
  files: PackDraftPackageV1["files"];
}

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

function validationHashes(manifest: PackManifestV1, sha256: PackSha256V1) {
  return manifest.validation.map((validation) => ({
    validationId: validation.validationId,
    sha256: sha256(new TextEncoder().encode(JSON.stringify(validation))),
  }));
}

function inspectIconDraft(
  draft: PackIconCollectionDraftPackageV2,
  sha256: PackSha256V1,
): { manifest: PackManifestV2IconCollection; contentHash: string } {
  const manifestBytes = new TextEncoder().encode(draft.manifestYaml);
  const parsed = parsePackManifestYamlForFormat(draft.manifestYaml, sha256);
  if (parsed.schemaVersion !== 2 || parsed.kind !== "icon-collection") {
    throw new Error("The Pack is not an icon collection.");
  }
  const manifest = validatePackManifestV2IconCollection(parsed, sha256);
  if (JSON.stringify(manifest) !== JSON.stringify(draft.manifest)) {
    throw new Error("The icon Pack manifest changed during inspection.");
  }
  const files = new Map<string, Uint8Array>();
  for (const file of draft.files) {
    const filePath = packPathSchema.parse(file.path);
    if (files.has(filePath)) throw new Error("The icon Pack contains a duplicate file.");
    files.set(filePath, file.bytes);
  }
  if (files.size !== manifest.files.length) throw new Error("The icon Pack file inventory is incomplete.");
  for (const file of manifest.files) {
    const bytes = files.get(file.path);
    if (!bytes || bytes.byteLength !== file.byteCount || sha256(bytes) !== file.sha256) {
      throw new Error(`The icon Pack file "${file.path}" changed.`);
    }
  }
  const originalFiles = new Map(manifest.files
    .filter((file) => file.role === "icon-original")
    .map((file) => [file.path, files.get(file.path)!]));
  const inventory = new Map(manifest.files.map((file) => [file.path, file]));
  const receiptByEvidenceId = new Map(manifest.references.map((entry) => [entry.evidenceId, entry]));
  for (const asset of manifest.assets) {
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
    const manifestBytes = new TextEncoder().encode(draft.manifestYaml);
    const inspected = validatePackPackageBytes(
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
        const storedInspected = validatePackPackageBytes(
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
        const existingInspection = validatePackPackageBytes(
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
          const stagedInspection = validatePackPackageBytes(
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

  async acceptIconCollection(
    draft: PackIconCollectionDraftPackageV2,
    expectedContentHash: string,
    authorId: string,
    acceptedAt: string,
    signal?: AbortSignal,
  ): Promise<PackLibraryRecordV1> {
    const inspected = inspectIconDraft(draft, this.sha256);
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
        const stored = await this.readIconPackage(packageDirectory);
        const storedInspection = inspectIconDraft(stored, this.sha256);
        validateIconLibraryRecord(existing, storedInspection.manifest, storedInspection.contentHash, this.sha256);
        if (existing.contentHash !== inspected.contentHash) {
          throw new Error("A different Pack version is already accepted.");
        }
        return existing;
      }

      await this.ensureDirectory(this.packageRoot);
      await this.ensureDirectory(this.recordRoot);
      await this.ensureDirectory(this.stagingRoot);
      const existingPackage = await this.readIconPackageIfPresent(packageDirectory);
      if (existingPackage) {
        const existingInspection = inspectIconDraft(existingPackage, this.sha256);
        if (existingInspection.contentHash !== inspected.contentHash) {
          throw new Error("An incomplete icon Pack package already uses this version.");
        }
      } else {
        const stage = path.join(this.stagingRoot, `${key}-${randomUUID()}`);
        await this.ensureDirectory(stage);
        try {
          await this.writeIconPackage(stage, draft, signal);
          const staged = await this.readIconPackage(stage);
          const stagedInspection = inspectIconDraft(staged, this.sha256);
          if (stagedInspection.contentHash !== inspected.contentHash) {
            throw new Error("The staged icon Pack did not verify.");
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
    const inspected = inspectIconDraft(stored, this.sha256);
    const validated = validateIconLibraryRecord(record, inspected.manifest, inspected.contentHash, this.sha256);
    return { ...stored, manifest: inspected.manifest, record: validated };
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
    const inspected = validatePackPackageBytes(
      new TextEncoder().encode(stored.manifestYaml),
      stored.files.map((file) => ({ ...file, kind: "file" as const })),
      this.sha256,
    );
    const validated = validatePackLibraryRecord(record, inspected, this.sha256);
    return { ...stored, record: validated };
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

  async delete(packId: string): Promise<number> {
    const records = (await this.listRecords()).filter((record) => record.packId === packId);
    if (!records.length) return 0;
    const lockKey = `pack:${packId}`;
    if (this.writing.has(lockKey)) throw new Error("Another library write is in progress for this Pack.");
    this.writing.add(lockKey);
    try {
      for (const record of records) {
        const key = packageKey(record.packId, record.version, this.sha256);
        await this.removeInside(this.packageRoot, path.join(this.packageRoot, key), true);
        await this.removeInside(this.recordRoot, path.join(this.recordRoot, `${key}.json`), false);
      }
      return records.length;
    } finally {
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

  private async validateNewVersion(manifest: PackManifestV1): Promise<void> {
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
    if (latestManifest.schemaVersion !== 1) {
      throw new Error("A component Pack cannot follow an accepted icon collection.");
    }
    const previous = await this.load(manifest.identity.packId, latest.version);
    if (!previous) throw new Error("The latest accepted Pack version is missing.");
    validatePackVersionChange(previous.manifest, manifest, this.sha256);
  }

  private makeRecord(
    inspected: ReturnType<typeof validatePackPackageBytes>,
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
  ): Promise<void> {
    await this.writeRegularFile(path.join(directory, "manifest.yaml"), new TextEncoder().encode(draft.manifestYaml));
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
        await this.writeRegularFile(target, file.bytes);
      }));
    }
  }

  private async readIconPackage(directory: string): Promise<PackIconCollectionDraftPackageV2> {
    const manifestBytes = await this.readRegularFile(path.join(directory, "manifest.yaml"));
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
    const files: PackIconCollectionDraftPackageV2["files"] = [];
    for (let offset = 0; offset < manifest.files.length; offset += 32) {
      const chunk = manifest.files.slice(offset, offset + 32);
      const loaded = await Promise.all(chunk.map(async (entry) => {
        const filePath = packPathSchema.parse(entry.path);
        const bytes = await this.readRegularFile(path.join(directory, ...filePath.split("/")));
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
    const manifest = parsePackManifestYaml(manifestYaml);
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
    manifest: PackManifestV1,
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
    const manifest = parsePackManifestYaml(manifestYaml);
    return this.readPackage(directory, manifest.identity);
  }

  private async writeRegularFile(target: string, bytes: Uint8Array): Promise<void> {
    await this.fileSystem.writeFile(target, bytes, { flag: "wx", mode: 0o600 });
    const stored = await this.readRegularFile(target);
    if (!stored?.equals(Buffer.from(bytes))) throw new Error("The Pack library file did not verify.");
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
