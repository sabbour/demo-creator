import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  packIconCollectionWorkspaceSnapshotSchemaV2,
  selectPackIconPreviewAssets,
  type PackIconCollectionDraftListItemV2,
  type PackIconCollectionDraftPackageV2,
  type PackIconCollectionWorkspaceSnapshotV2,
} from "../shared/pack-icon-collection.js";
import {
  packHashSchema,
  packIdSchema,
  packLimitsIconCollectionV2,
  packLimitsV1,
  packPathSchema,
} from "../shared/packs.js";
import { parsePackManifestYamlForFormat } from "../shared/pack-validation.js";
import {
  directorPackCreationBindingSchemaV1,
  type DirectorPackCreationBindingV1,
} from "../shared/pack-intake.js";

export interface PackIconStoredAssetV2 {
  assetId: string;
  original: Uint8Array;
  license: Uint8Array | null;
}

export interface PackIconCollectionStoredWorkspaceV2 {
  snapshot: PackIconCollectionWorkspaceSnapshotV2;
  assets: PackIconStoredAssetV2[];
  draftPackage: PackIconCollectionDraftPackageV2 | null;
  directorCreation?: DirectorPackCreationBindingV1;
}

const storedLegacySchemaV2 = z.strictObject({
  schemaVersion: z.literal(2),
  snapshot: z.unknown(),
  assets: z.array(z.strictObject({
    assetId: packIdSchema,
    originalBase64: z.string().max(44_739_244),
    licenseBase64: z.string().max(1_398_104).nullable(),
  })).max(128),
  draftPackage: z.strictObject({
    manifestYaml: z.string().min(1).max(packLimitsV1.sourceBytes),
    files: z.array(z.strictObject({
      path: packPathSchema,
      contentBase64: z.string().max(44_739_244),
    })).max(packLimitsV1.files),
  }).nullable(),
  directorCreation: directorPackCreationBindingSchemaV1.optional(),
});

const storedBlobRefSchema = z.strictObject({
  sha256: packHashSchema,
  byteCount: z.number().int().nonnegative().max(packLimitsIconCollectionV2.fileBytes),
});

const storedStagedSchemaV3 = z.strictObject({
  schemaVersion: z.literal(3),
  snapshot: z.unknown(),
  assets: z.array(z.strictObject({
    assetId: packIdSchema,
    original: storedBlobRefSchema,
    license: storedBlobRefSchema.nullable(),
  })).max(packLimitsIconCollectionV2.assets),
  draftPackage: z.strictObject({
    manifestYaml: z.string().min(1).max(packLimitsIconCollectionV2.manifestBytes),
    files: z.array(z.strictObject({
      path: packPathSchema,
      blob: storedBlobRefSchema,
    })).max(packLimitsIconCollectionV2.files),
  }).nullable(),
  directorCreation: directorPackCreationBindingSchemaV1.optional(),
});

const storedSchema = z.union([storedLegacySchemaV2, storedStagedSchemaV3]);
const storageBatchSize = 32;

async function runBatched<T, R>(
  items: readonly T[],
  batchSize: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  for (let offset = 0; offset < items.length; offset += batchSize) {
    const chunk = items.slice(offset, offset + batchSize);
    results.push(...await Promise.all(chunk.map((item) => worker(item))));
  }
  return results;
}

function hash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

export class PackIconCollectionStore {
  private readonly savingWorkspaces = new Map<string, Promise<void>>();
  private readonly deletingWorkspaces = new Set<string>();
  private readonly root: string;
  private readonly loadCache = new Map<string, {
    indexHash: string;
    value: PackIconCollectionStoredWorkspaceV2;
  }>();
  private readonly previewCache = new Map<string, {
    indexHash: string;
    value: NonNullable<PackIconCollectionDraftListItemV2["previewIcons"]>;
  }>();

  constructor(private readonly userDataDirectory: string) {
    this.root = path.resolve(userDataDirectory, "pack-icon-workspaces");
  }

  async load(workspaceId: string): Promise<PackIconCollectionStoredWorkspaceV2 | null> {
    packIdSchema.parse(workspaceId);
    const directory = this.workspaceDirectory(workspaceId);
    if (!await this.isRegularDirectory(directory)) return null;
    const bytes = await this.readRegularFile(path.join(directory, "workspace.json"));
    if (!bytes) return null;
    const indexHash = hash(bytes);
    const cached = this.loadCache.get(workspaceId);
    if (cached?.indexHash === indexHash) return structuredClone(cached.value);
    let raw: unknown;
    try { raw = JSON.parse(bytes.toString("utf8")); }
    catch { throw new Error("The saved icon Pack is not valid JSON."); }
    const stored = storedSchema.parse(raw);
    const snapshot = packIconCollectionWorkspaceSnapshotSchemaV2.parse(stored.snapshot);
    if (snapshot.workspaceId !== workspaceId) throw new Error("The saved icon Pack identity changed.");
    let loaded: PackIconCollectionStoredWorkspaceV2;
    if (stored.schemaVersion === 2) {
      loaded = {
        ...this.loadLegacyV2(stored, snapshot),
        ...(stored.directorCreation ? { directorCreation: stored.directorCreation } : {}),
      };
    } else {
      const staged = await this.loadStagedV3(directory, stored, snapshot);
      loaded = {
        ...staged,
        ...(stored.directorCreation ? { directorCreation: stored.directorCreation } : {}),
      };
    }
    this.loadCache.set(workspaceId, { indexHash, value: loaded });
    return structuredClone(loaded);
  }

  private loadLegacyV2(
    stored: z.infer<typeof storedLegacySchemaV2>,
    snapshot: PackIconCollectionWorkspaceSnapshotV2,
  ): PackIconCollectionStoredWorkspaceV2 {
    const assets = stored.assets.map((item) => {
      const original = Buffer.from(item.originalBase64, "base64");
      const license = item.licenseBase64 === null ? null : Buffer.from(item.licenseBase64, "base64");
      const asset = snapshot.assets.find((entry) => entry.assetId === item.assetId);
      if (!asset || original.toString("base64") !== item.originalBase64 ||
          original.byteLength !== asset.receipt.byteCount || hash(original) !== asset.receipt.sha256 ||
          (license && (license.toString("base64") !== item.licenseBase64 || !license.byteLength))) {
        throw new Error("The saved icon source bytes changed.");
      }
      return {
        assetId: item.assetId,
        original: new Uint8Array(original),
        license: license ? new Uint8Array(license) : null,
      };
    });
    if (assets.length !== snapshot.assets.length) throw new Error("The saved icon source inventory is incomplete.");
    const draftPackage = stored.draftPackage
      ? {
          manifest: (() => {
            const parsed = parsePackManifestYamlForFormat(stored.draftPackage.manifestYaml, hash);
            if (parsed.schemaVersion !== 2 || parsed.kind !== "icon-collection") {
              throw new Error("The saved icon Pack candidate has an unsupported format.");
            }
            return parsed;
          })(),
          manifestYaml: stored.draftPackage.manifestYaml,
          files: stored.draftPackage.files.map((file) => {
            const content = Buffer.from(file.contentBase64, "base64");
            if (content.toString("base64") !== file.contentBase64) {
              throw new Error(`The saved Pack file "${file.path}" is not canonical base64.`);
            }
            return { path: file.path, bytes: new Uint8Array(content) };
          }),
        }
      : null;
    return { snapshot, assets, draftPackage };
  }

  private async loadStagedV3(
    directory: string,
    stored: z.infer<typeof storedStagedSchemaV3>,
    snapshot: PackIconCollectionWorkspaceSnapshotV2,
  ): Promise<PackIconCollectionStoredWorkspaceV2> {
    if (stored.assets.length !== snapshot.assets.length) {
      throw new Error("The saved icon source inventory is incomplete.");
    }
    const assetById = new Map(snapshot.assets.map((entry) => [entry.assetId, entry]));
    let totalAssetBytes = 0;
    const neededBlobs = new Map<string, number>();
    for (const item of stored.assets) {
      const asset = assetById.get(item.assetId);
      if (!asset || item.original.byteCount !== asset.receipt.byteCount ||
          item.original.sha256 !== asset.receipt.sha256) {
        throw new Error("The saved icon source index changed.");
      }
      totalAssetBytes += item.original.byteCount + (item.license?.byteCount ?? 0);
      if (totalAssetBytes > packLimitsIconCollectionV2.aggregateBytes) {
        throw new Error("The saved icon Pack exceeds its storage limit.");
      }
      neededBlobs.set(item.original.sha256, item.original.byteCount);
      if (item.license) neededBlobs.set(item.license.sha256, item.license.byteCount);
    }
    if (stored.draftPackage) {
      let draftBytes = 0;
      for (const file of stored.draftPackage.files) {
        draftBytes += file.blob.byteCount;
        if (draftBytes > packLimitsIconCollectionV2.aggregateBytes) {
          throw new Error("The saved icon Pack candidate exceeds its storage limit.");
        }
        neededBlobs.set(file.blob.sha256, file.blob.byteCount);
      }
    }

    const blobDir = path.join(directory, "staged", "blobs");
    const loadedBlobs = new Map<string, Uint8Array>();
    await runBatched([...neededBlobs.entries()], storageBatchSize, async ([sha, expectedBytes]) => {
      const bytes = await this.readRegularFile(path.join(blobDir, sha));
      if (!bytes || bytes.byteLength !== expectedBytes || hash(bytes) !== sha) {
        throw new Error("A staged icon Pack file is missing or changed.");
      }
      loadedBlobs.set(sha, new Uint8Array(bytes));
    });

    const assets = stored.assets.map((item) => ({
      assetId: item.assetId,
      original: new Uint8Array(loadedBlobs.get(item.original.sha256)!),
      license: item.license ? new Uint8Array(loadedBlobs.get(item.license.sha256)!) : null,
    }));
    const draftPackage = stored.draftPackage
      ? {
          manifest: (() => {
            const parsed = parsePackManifestYamlForFormat(stored.draftPackage.manifestYaml, hash);
            if (parsed.schemaVersion !== 2 || parsed.kind !== "icon-collection") {
              throw new Error("The saved icon Pack candidate has an unsupported format.");
            }
            return parsed;
          })(),
          manifestYaml: stored.draftPackage.manifestYaml,
          files: stored.draftPackage.files.map((file) => ({
            path: file.path,
            bytes: new Uint8Array(loadedBlobs.get(file.blob.sha256)!),
          })),
        }
      : null;
    return { snapshot, assets, draftPackage };
  }

  async save(value: PackIconCollectionStoredWorkspaceV2): Promise<void> {
    const workspaceId = packIdSchema.parse(value.snapshot.workspaceId);
    if (this.deletingWorkspaces.has(workspaceId)) {
      throw new Error("The icon Pack is being deleted.");
    }
    const previous = this.savingWorkspaces.get(workspaceId) ?? Promise.resolve();
    const operation = previous.then(async () => {
      if (this.deletingWorkspaces.has(workspaceId)) {
        throw new Error("The icon Pack is being deleted.");
      }
      await this.saveNow(value);
    });
    const settled = operation.then(() => undefined, () => undefined);
    this.savingWorkspaces.set(workspaceId, settled);
    try {
      await operation;
    } finally {
      if (this.savingWorkspaces.get(workspaceId) === settled) {
        this.savingWorkspaces.delete(workspaceId);
      }
    }
  }

  private async saveNow(value: PackIconCollectionStoredWorkspaceV2): Promise<void> {
    const snapshot = packIconCollectionWorkspaceSnapshotSchemaV2.parse(value.snapshot);
    if (value.assets.length !== snapshot.assets.length) throw new Error("The icon source inventory is incomplete.");
    const snapshotAssetById = new Map(snapshot.assets.map((asset) => [asset.assetId, asset]));
    const blobs = new Map<string, Uint8Array>();
    let totalBytes = 0;
    const assets = value.assets.map((item) => {
      const metadata = snapshotAssetById.get(item.assetId);
      const originalSha = hash(item.original);
      if (!metadata || item.original.byteLength !== metadata.receipt.byteCount ||
          originalSha !== metadata.receipt.sha256) {
        throw new Error("The icon source bytes do not match their receipt.");
      }
      let licenseRef: { sha256: string; byteCount: number } | null = null;
      if (item.license) {
        const licenseSha = hash(item.license);
        licenseRef = { sha256: licenseSha, byteCount: item.license.byteLength };
        if (!blobs.has(licenseSha)) blobs.set(licenseSha, item.license);
      }
      totalBytes += item.original.byteLength + (item.license?.byteLength ?? 0);
      if (totalBytes > packLimitsIconCollectionV2.aggregateBytes) {
        throw new Error("The icon workspace exceeds its storage limit.");
      }
      if (!blobs.has(originalSha)) blobs.set(originalSha, item.original);
      return {
        assetId: item.assetId,
        original: { sha256: originalSha, byteCount: item.original.byteLength },
        license: licenseRef,
      };
    });

    const draftPackage = value.draftPackage
      ? (() => {
          let draftBytes = 0;
          const files = value.draftPackage.files.map((file) => {
            draftBytes += file.bytes.byteLength;
            if (draftBytes > packLimitsIconCollectionV2.aggregateBytes) {
              throw new Error("The icon Pack candidate exceeds its storage limit.");
            }
            const fileSha = hash(file.bytes);
            if (!blobs.has(fileSha)) blobs.set(fileSha, file.bytes);
            return {
              path: file.path,
              blob: { sha256: fileSha, byteCount: file.bytes.byteLength },
            };
          });
          return { manifestYaml: value.draftPackage.manifestYaml, files };
        })()
      : null;

    const index = storedStagedSchemaV3.parse({
      schemaVersion: 3,
      snapshot,
      assets,
      draftPackage,
      ...(value.directorCreation ? {
        directorCreation: directorPackCreationBindingSchemaV1.parse(value.directorCreation),
      } : {}),
    });
    const data = Buffer.from(JSON.stringify(index), "utf8");
    if (data.byteLength > 64 * 1024 * 1024) throw new Error("The saved icon Pack index exceeds its storage limit.");
    const directory = this.workspaceDirectory(snapshot.workspaceId);
    const stagedDir = path.join(directory, "staged");
    const blobDir = path.join(stagedDir, "blobs");
    await this.ensureDirectory(this.root);
    await this.ensureDirectory(directory);
    await this.ensureDirectory(stagedDir);
    await this.ensureDirectory(blobDir);

    await runBatched([...blobs.entries()], storageBatchSize, async ([sha, bytes]) => {
      const targetBlob = path.join(blobDir, sha);
      const existing = await this.readRegularFile(targetBlob);
      if (existing && existing.byteLength === bytes.byteLength && hash(existing) === sha) return;
      const temporaryBlob = `${targetBlob}.${randomUUID()}.tmp`;
      await writeFile(temporaryBlob, bytes, { flag: "wx", mode: 0o600 });
      try {
        const verified = await this.readRegularFile(temporaryBlob);
        if (!verified || verified.byteLength !== bytes.byteLength || hash(verified) !== sha) {
          throw new Error("A staged icon Pack blob did not verify.");
        }
        await renameWithRetry(temporaryBlob, targetBlob);
      } catch (error) {
        await unlink(temporaryBlob).catch(() => undefined);
        throw error;
      }
    });

    const target = path.join(directory, "workspace.json");
    const temporary = `${target}.${randomUUID()}.tmp`;
    await writeFile(temporary, data, { flag: "wx", mode: 0o600 });
    try {
      const staged = await this.readRegularFile(temporary);
      if (!staged?.equals(data)) throw new Error("The staged icon Pack save did not verify.");
      await renameWithRetry(temporary, target);
      this.loadCache.delete(snapshot.workspaceId);
      this.previewCache.delete(snapshot.workspaceId);
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      throw error;
    }

    // Prune unreferenced blobs after workspace.json atomically points to the new revision.
    const existingEntries = await readdir(blobDir, { withFileTypes: true }).catch(() => []);
    for (const entry of existingEntries) {
      if (entry.isFile() && /^[a-f0-9]{64}$/u.test(entry.name) && !blobs.has(entry.name)) {
        await unlink(path.join(blobDir, entry.name)).catch(() => undefined);
      }
    }
  }

  async list(): Promise<PackIconCollectionDraftListItemV2[]> {
    return this.listDraftItems(true);
  }

  async listSummaries(): Promise<PackIconCollectionDraftListItemV2[]> {
    return this.listDraftItems(false);
  }

  private async listDraftItems(
    includePreviewIcons: boolean,
  ): Promise<PackIconCollectionDraftListItemV2[]> {
    if (!await this.isRegularDirectory(this.root)) return [];
    const entries = await readdir(this.root, { withFileTypes: true });
    const items: PackIconCollectionDraftListItemV2[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      try {
        const bytes = await this.readRegularFile(path.join(this.root, entry.name, "workspace.json"));
        if (!bytes) continue;
        const stored = storedSchema.parse(JSON.parse(bytes.toString("utf8")));
        const snapshot = packIconCollectionWorkspaceSnapshotSchemaV2.parse(stored.snapshot);
        if (entry.name !== path.basename(this.workspaceDirectory(snapshot.workspaceId))) {
          throw new Error("The saved icon Pack folder does not match its record.");
        }
        const previewIcons = includePreviewIcons
          ? await this.previewIcons(snapshot, hash(bytes))
          : [];
        items.push({
          workspaceId: snapshot.workspaceId,
          name: snapshot.brief.product.name,
          revision: snapshot.revision,
          packId: snapshot.candidate?.output.identity.packId ?? null,
          candidateName: snapshot.candidate?.output.identity.name ?? null,
          status: "draft",
          iconCount: snapshot.assets.length,
          ...(snapshot.creationTask?.updatedAt ? {
            creationTaskStatus: snapshot.creationTask.status,
            creationTaskUpdatedAt: snapshot.creationTask.updatedAt,
            creationTaskMessage: snapshot.creationTask.message,
          } : {}),
          ...(previewIcons.length ? { previewIcons } : {}),
        });
      } catch (error) {
        items.push({
          workspaceId: entry.name,
          name: "Unreadable icon Pack",
          revision: 0,
          packId: null,
          candidateName: null,
          iconCount: 0,
          status: "invalid",
          diagnostic: (error instanceof Error ? error.message : "The icon Pack is invalid.").slice(0, 4096),
        });
      }
    }
    return items.sort((left, right) => left.name.localeCompare(right.name));
  }

  private async previewIcons(
    snapshot: PackIconCollectionWorkspaceSnapshotV2,
    indexHash: string,
  ): Promise<NonNullable<PackIconCollectionDraftListItemV2["previewIcons"]>> {
    const cached = this.previewCache.get(snapshot.workspaceId);
    if (cached?.indexHash === indexHash) return structuredClone(cached.value);
    const loaded = await this.load(snapshot.workspaceId);
    if (!loaded) throw new Error("The saved icon Pack could not be loaded.");
    const sourceById = new Map(loaded.assets.map((asset) => [asset.assetId, asset.original]));
    const previews = selectPackIconPreviewAssets(snapshot.assets.filter((asset) => asset.selected))
      .flatMap((asset) => {
        const bytes = sourceById.get(asset.assetId);
        return bytes ? [{
          assetId: asset.assetId,
          name: asset.name,
          mime: asset.mime,
          dataBase64: Buffer.from(bytes).toString("base64"),
        }] : [];
      });
    this.previewCache.set(snapshot.workspaceId, { indexHash, value: previews });
    return structuredClone(previews);
  }

  workspaceDirectory(workspaceId: string): string {
    packIdSchema.parse(workspaceId);
    return path.join(this.root, hash(new TextEncoder().encode(workspaceId)));
  }

  inventoryDirectory(workspaceId: string): string {
    return path.join(this.workspaceDirectory(workspaceId), "inventory");
  }

  async delete(workspaceId: string): Promise<boolean> {
    packIdSchema.parse(workspaceId);
    const target = this.workspaceDirectory(workspaceId);
    const relative = path.relative(this.root, target);
    if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error("The icon Pack deletion path is outside its storage root.");
    }
    this.deletingWorkspaces.add(workspaceId);
    try {
      let info;
      try {
        info = await lstat(target);
      } catch (error) {
        if (isMissing(error)) {
          this.deletingWorkspaces.delete(workspaceId);
          return false;
        }
        throw error;
      }
      if (info.isSymbolicLink() || !info.isDirectory()) {
        throw new Error("The icon Pack deletion target is not a regular directory.");
      }
      const canonicalRoot = await realpath(this.root);
      const canonicalTarget = await realpath(target);
      const canonicalRelative = path.relative(canonicalRoot, canonicalTarget);
      if (!canonicalRelative || canonicalRelative === ".." ||
          canonicalRelative.startsWith(`..${path.sep}`) || path.isAbsolute(canonicalRelative)) {
        throw new Error("The icon Pack deletion path escapes its storage root.");
      }
      await this.savingWorkspaces.get(workspaceId);
      await rm(target, { recursive: true, force: true });
      this.loadCache.delete(workspaceId);
      this.previewCache.delete(workspaceId);
      return true;
    } catch (error) {
      this.deletingWorkspaces.delete(workspaceId);
      throw error;
    }
  }

  private async ensureDirectory(directory: string): Promise<void> {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if (!await this.isRegularDirectory(directory)) throw new Error("The icon Pack path is not a regular directory.");
  }

  private async isRegularDirectory(directory: string): Promise<boolean> {
    try {
      const info = await lstat(directory);
      if (info.isSymbolicLink() || !info.isDirectory()) throw new Error("The icon Pack path is not a regular directory.");
      return true;
    } catch (error) {
      if (isMissing(error)) return false;
      throw error;
    }
  }

  private async readRegularFile(file: string): Promise<Buffer | null> {
    try {
      const info = await lstat(file);
      if (info.isSymbolicLink() || !info.isFile() || info.size > 64 * 1024 * 1024) {
        throw new Error("An icon Pack file is not a regular bounded file.");
      }
      return await readFile(file);
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }
}

/**
 * Replaces `target` with `temporary`. On Windows, a rename fails with EPERM, EACCES, or EBUSY
 * while another handle, such as a virus scanner or a concurrent read, holds the target open.
 * Those errors are brief, so the rename retries a few times before it fails.
 */
export async function renameWithRetry(
  temporary: string,
  target: string,
  renameFile: (from: string, to: string) => Promise<void> = rename,
  attempts = 6,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await renameFile(temporary, target);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code ?? "";
      if (!["EPERM", "EACCES", "EBUSY"].includes(code) || attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, 25 * attempt));
    }
  }
}
