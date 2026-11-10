import { createHash, randomUUID } from "node:crypto";
import { mkdir, lstat, readFile, readdir, rename, rm, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  packLimitsV1,
  packLibraryRecordSchemaV1,
  type PackLibraryRecordV1,
  type PackManifestV1,
} from "../shared/packs.js";
import {
  parsePackManifestYaml,
  validatePackLibraryRecord,
  validatePackPackageBytes,
  type PackSha256V1,
} from "../shared/pack-validation.js";
import type { PackDraftPackageV1 } from "./pack-store.js";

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

interface PackLibraryPackageContents {
  manifest: PackManifestV1;
  manifestYaml: string;
  files: PackDraftPackageV1["files"];
}

const nodeFileSystem: PackLibraryFileSystem = {
  mkdir: (directory, options) => mkdir(directory, options),
  readdir: async (directory) => readdir(directory, { withFileTypes: true }),
  lstat: (file) => lstat(file),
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

function packageKey(packId: string, version: string, sha256: PackSha256V1): string {
  return sha256(new TextEncoder().encode(JSON.stringify([packId, version])));
}

function validationHashes(manifest: PackManifestV1, sha256: PackSha256V1) {
  return manifest.validation.map((validation) => ({
    validationId: validation.validationId,
    sha256: sha256(new TextEncoder().encode(JSON.stringify(validation))),
  }));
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
    if (this.writing.has(key)) throw new Error("Another library write is in progress for this Pack version.");
    this.writing.add(key);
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
          await this.fileSystem.rename(stage, packageDirectory);
        } catch (error) {
          await this.fileSystem.rm(stage, { recursive: true, force: true }).catch(() => undefined);
          throw error;
        }
      }

      if (signal?.aborted) throw new Error("Pack library acceptance was cancelled.");
      await this.atomicWrite(recordPath, Buffer.from(JSON.stringify(validatedRecord), "utf8"), signal);
      return validatedRecord;
    } finally {
      this.writing.delete(key);
    }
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
    const files: PackDraftPackageV1["files"] = [];
    for (const entry of manifest.files) {
      const bytes = await this.readRegularFile(path.join(directory, ...entry.path.split("/")));
      if (!bytes) throw new Error(`The accepted Pack file "${entry.path}" is missing.`);
      files.push({ path: entry.path, bytes });
    }
    return { manifest, manifestYaml, files };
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
    await this.fileSystem.writeFile(temporary, bytes, { flag: "wx", mode: 0o600 });
    try {
      const staged = await this.readRegularFile(temporary);
      if (!staged?.equals(bytes)) throw new Error("The staged Pack library record did not verify.");
      if (signal?.aborted) throw new Error("Pack library acceptance was cancelled.");
      await this.fileSystem.rename(temporary, target);
    } catch (error) {
      await this.fileSystem.unlink(temporary).catch(() => undefined);
      throw error;
    }
  }

  private async ensureDirectory(directory: string): Promise<void> {
    const absolute = path.resolve(directory);
    const root = path.parse(absolute).root;
    let current = root;
    for (const segment of absolute.slice(root.length).split(path.sep).filter(Boolean)) {
      current = path.join(current, segment);
      await this.fileSystem.mkdir(current, { recursive: true, mode: 0o700 });
      const info = await this.fileSystem.lstat(current);
      if (info.isSymbolicLink() || !info.isDirectory()) {
        throw new Error("The Pack library path is not a regular directory.");
      }
    }
  }

  private async isRegularDirectory(directory: string): Promise<boolean> {
    try {
      const absolute = path.resolve(directory);
      const root = path.parse(absolute).root;
      let current = root;
      for (const segment of absolute.slice(root.length).split(path.sep).filter(Boolean)) {
        current = path.join(current, segment);
        const info = await this.fileSystem.lstat(current);
        if (info.isSymbolicLink() || !info.isDirectory()) {
          throw new Error("The Pack library path is not a regular directory.");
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
      return await this.fileSystem.readFile(file);
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }
}
