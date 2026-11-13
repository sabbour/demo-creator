import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  packIconCollectionWorkspaceSnapshotSchemaV2,
  type PackIconCollectionDraftListItemV2,
  type PackIconCollectionDraftPackageV2,
  type PackIconCollectionWorkspaceSnapshotV2,
} from "../shared/pack-icon-collection.js";
import { packLimitsV1, packIdSchema, packPathSchema } from "../shared/packs.js";
import { parsePackManifestYamlForFormat } from "../shared/pack-validation.js";

export interface PackIconStoredAssetV2 {
  assetId: string;
  original: Uint8Array;
  license: Uint8Array | null;
}

export interface PackIconCollectionStoredWorkspaceV2 {
  snapshot: PackIconCollectionWorkspaceSnapshotV2;
  assets: PackIconStoredAssetV2[];
  draftPackage: PackIconCollectionDraftPackageV2 | null;
}

const storedSchema = z.strictObject({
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
});

function hash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

export class PackIconCollectionStore {
  private readonly root: string;

  constructor(private readonly userDataDirectory: string) {
    this.root = path.resolve(userDataDirectory, "pack-icon-workspaces");
  }

  async load(workspaceId: string): Promise<PackIconCollectionStoredWorkspaceV2 | null> {
    packIdSchema.parse(workspaceId);
    const directory = this.workspaceDirectory(workspaceId);
    if (!await this.isRegularDirectory(directory)) return null;
    const bytes = await this.readRegularFile(path.join(directory, "workspace.json"));
    if (!bytes) return null;
    let raw: unknown;
    try { raw = JSON.parse(bytes.toString("utf8")); }
    catch { throw new Error("The saved icon Pack is not valid JSON."); }
    const stored = storedSchema.parse(raw);
    const snapshot = packIconCollectionWorkspaceSnapshotSchemaV2.parse(stored.snapshot);
    if (snapshot.workspaceId !== workspaceId) throw new Error("The saved icon Pack identity changed.");
    const assets = stored.assets.map((item) => {
      const original = Buffer.from(item.originalBase64, "base64");
      const license = item.licenseBase64 === null ? null : Buffer.from(item.licenseBase64, "base64");
      const asset = snapshot.assets.find((entry) => entry.assetId === item.assetId);
      if (!asset || original.toString("base64") !== item.originalBase64 ||
          original.byteLength !== asset.receipt.byteCount || hash(original) !== asset.receipt.sha256 ||
          (license && (license.toString("base64") !== item.licenseBase64 || !license.byteLength)) ||
          (asset.receipt.rights.status === "reviewed" &&
            (!license || hash(license) !== asset.rightsLicenseHash))) {
        throw new Error("The saved icon source or rights bytes changed.");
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

  async save(value: PackIconCollectionStoredWorkspaceV2): Promise<void> {
    const snapshot = packIconCollectionWorkspaceSnapshotSchemaV2.parse(value.snapshot);
    if (value.assets.length !== snapshot.assets.length) throw new Error("The icon source inventory is incomplete.");
    let totalBytes = 0;
    const assets = value.assets.map((item) => {
      const metadata = snapshot.assets.find((asset) => asset.assetId === item.assetId);
      if (!metadata || item.original.byteLength !== metadata.receipt.byteCount ||
          hash(item.original) !== metadata.receipt.sha256) {
        throw new Error("The icon source bytes do not match their receipt.");
      }
      if (metadata.receipt.rights.status === "reviewed" &&
          (!item.license?.byteLength || hash(item.license) !== metadata.rightsLicenseHash)) {
        throw new Error("The reviewed icon rights do not match their license bytes.");
      }
      totalBytes += item.original.byteLength + (item.license?.byteLength ?? 0);
      return {
        assetId: item.assetId,
        originalBase64: Buffer.from(item.original).toString("base64"),
        licenseBase64: item.license ? Buffer.from(item.license).toString("base64") : null,
      };
    });
    if (totalBytes > packLimitsV1.outputBytes) throw new Error("The icon workspace exceeds its storage limit.");
    const draftPackage = value.draftPackage
      ? {
          manifestYaml: value.draftPackage.manifestYaml,
          files: value.draftPackage.files.map((file) => ({
            path: file.path,
            contentBase64: Buffer.from(file.bytes).toString("base64"),
          })),
        }
      : null;
    const data = Buffer.from(JSON.stringify({ schemaVersion: 2, snapshot, assets, draftPackage }), "utf8");
    if (data.byteLength > 64 * 1024 * 1024) throw new Error("The saved icon Pack exceeds its storage limit.");
    const directory = this.workspaceDirectory(snapshot.workspaceId);
    await this.ensureDirectory(this.root);
    await this.ensureDirectory(directory);
    const target = path.join(directory, "workspace.json");
    const temporary = `${target}.${randomUUID()}.tmp`;
    await writeFile(temporary, data, { flag: "wx", mode: 0o600 });
    try {
      const staged = await this.readRegularFile(temporary);
      if (!staged?.equals(data)) throw new Error("The staged icon Pack save did not verify.");
      await rename(temporary, target);
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
  }

  async list(): Promise<PackIconCollectionDraftListItemV2[]> {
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
        if (!await this.load(snapshot.workspaceId)) throw new Error("The saved icon Pack could not be loaded.");
        items.push({
          workspaceId: snapshot.workspaceId,
          name: snapshot.brief.product.name,
          revision: snapshot.revision,
          candidateName: snapshot.candidate?.output.identity.name ?? null,
          status: "draft",
        });
      } catch (error) {
        items.push({
          workspaceId: entry.name,
          name: "Unreadable icon Pack",
          revision: 0,
          candidateName: null,
          status: "invalid",
          diagnostic: (error instanceof Error ? error.message : "The icon Pack is invalid.").slice(0, 4096),
        });
      }
    }
    return items.sort((left, right) => left.name.localeCompare(right.name));
  }

  workspaceDirectory(workspaceId: string): string {
    packIdSchema.parse(workspaceId);
    return path.join(this.root, hash(new TextEncoder().encode(workspaceId)));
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
