import { createHash } from "node:crypto";
import path from "node:path";
import {
  createArchiveTreeBudget,
  indexZipArchive,
  readZipEntriesBytes,
  type IndexedArchiveEntry,
} from "./archive-reader.js";
import {
  parsePackManifestYamlForFormat,
  validatePackLibraryRecord,
  validatePackManifestV2IconCollection,
  validatePackPackageBytes,
  validatePackPackageBytesForFormat,
} from "../shared/pack-validation.js";
import {
  PACK_EXCHANGE_LIMITS,
  portablePackLibraryRecordSchemaV1,
  type PackExchangeStep,
  type PortablePackLibraryRecordV1,
} from "../shared/pack-exchange.js";
import { packLibraryRecordSchemaV1, type PackManifest } from "../shared/packs.js";
import type { PackDraftPackageV1 } from "./pack-store.js";
import type { PackIconCollectionDraftPackageV2 } from "../shared/pack-icon-collection.js";
import { transformSafeSvgIds } from "./safe-media.js";

export interface InspectedPackImport {
  portableRecord: PortablePackLibraryRecordV1;
  draft: PackDraftPackageV1 | PackIconCollectionDraftPackageV2;
}

export interface InspectPackImportOptions {
  signal?: AbortSignal;
  onProgress?: (progress: {
    step: PackExchangeStep;
    label: string;
    filesCompleted: number;
    filesTotal: number | null;
    bytesCompleted: number;
    bytesTotal: number | null;
  }) => void;
}

const READ_BATCH_SIZE = 64;

export function validatePackExchangeEnvelopeAndPayload(options: {
  portableRecord: unknown;
  manifestBytes: Uint8Array;
  files: ReadonlyArray<{ path: string; bytes: Uint8Array }>;
  signal?: AbortSignal;
}): InspectedPackImport {
  if (options.signal?.aborted) {
    throw new Error("Pack import was cancelled.");
  }
  const portableRecord = portablePackLibraryRecordSchemaV1.parse(options.portableRecord);
  if (options.manifestBytes.byteLength > PACK_EXCHANGE_LIMITS.maxComponentManifestBytes) {
    throw new Error("The Pack manifest exceeds the 64 MiB limit.");
  }
  const manifestYaml = new TextDecoder("utf-8", { fatal: true }).decode(options.manifestBytes);
  const manifest = parsePackManifestYamlForFormat(manifestYaml, sha256);
  if (portableRecord.packId !== manifest.identity.packId ||
      portableRecord.version !== manifest.identity.version) {
    throw new Error("The portable Pack record does not match the manifest identity.");
  }

  const fileMap = new Map<string, Uint8Array>();
  let totalPackageBytes = options.manifestBytes.byteLength;
  for (const file of options.files) {
    if (fileMap.has(file.path)) {
      throw new Error(`The Pack contains a duplicate file "${file.path}".`);
    }
    if (file.bytes.byteLength > PACK_EXCHANGE_LIMITS.maxFileBytes) {
      throw new Error(`The Pack file "${file.path}" exceeds the 32 MiB file limit.`);
    }
    totalPackageBytes += file.bytes.byteLength;
    if (totalPackageBytes > PACK_EXCHANGE_LIMITS.maxExpandedPackageBytes) {
      throw new Error("The Pack exceeds the 512 MiB expanded package limit.");
    }
    fileMap.set(file.path, file.bytes);
  }

  const expectedPaths = new Set(manifest.files.map((item) => item.path));
  if (fileMap.size !== expectedPaths.size ||
      [...fileMap.keys()].some((filePath) => !expectedPaths.has(filePath))) {
    throw new Error("The Pack contains missing or undeclared files.");
  }

  if (manifest.schemaVersion !== 2) {
    if (manifest.files.length > PACK_EXCHANGE_LIMITS.maxComponentFiles) {
      throw new Error("The Component Pack exceeds the 42,000-file limit.");
    }
    const inspected = validatePackPackageBytesForFormat(
      options.manifestBytes,
      manifest.files.map((item) => ({
        path: item.path,
        kind: "file" as const,
        bytes: fileMap.get(item.path)!,
      })),
      sha256,
    );
    const validationCheckRecord = packLibraryRecordSchemaV1.parse({
      schemaVersion: 1,
      status: "accepted",
      packId: portableRecord.packId,
      version: portableRecord.version,
      contentHash: portableRecord.contentHash,
      packageLocator: `pack-${"0".repeat(48)}`,
      acceptance: {
        actor: "local-author",
        authorId: "pack-import",
        acceptedAt: "2026-01-01T00:00:00.000Z",
        contentHash: portableRecord.contentHash,
      },
      inspectedValidationHashes: portableRecord.inspectedValidationHashes,
    });
    validatePackLibraryRecord(validationCheckRecord, inspected, sha256);
    const draft: PackDraftPackageV1 = {
      manifest: inspected.manifest,
      manifestYaml,
      files: manifest.files.map((item) => ({
        path: item.path,
        bytes: new Uint8Array(fileMap.get(item.path)!),
      })),
    };
    return { portableRecord, draft };
  }

  if (options.manifestBytes.byteLength > PACK_EXCHANGE_LIMITS.maxIconManifestBytes) {
    throw new Error("The icon Pack manifest exceeds the 32 MiB limit.");
  }
  if (manifest.files.length > PACK_EXCHANGE_LIMITS.maxIconFiles) {
    throw new Error("The icon Pack exceeds the 32,768-file limit.");
  }
  const validatedManifest = validatePackManifestV2IconCollection(manifest, sha256);
  if (validatedManifest.status !== "validated-candidate" ||
      validatedManifest.validation.filter((item) => item.check !== "rights")
        .some((item) => item.status !== "passing")) {
    throw new Error("The icon Pack does not match a passing candidate version.");
  }
  let listedBytes = 0;
  for (const item of validatedManifest.files) {
    const bytes = fileMap.get(item.path);
    if (!bytes || bytes.byteLength !== item.byteCount || sha256(bytes) !== item.sha256) {
      throw new Error(`The Pack file "${item.path}" changed.`);
    }
    listedBytes += bytes.byteLength;
    if (listedBytes > PACK_EXCHANGE_LIMITS.maxIconAggregateBytes) {
      throw new Error("The icon Pack exceeds the 256 MiB listed byte limit.");
    }
  }
  const inventoryByPath = new Map(validatedManifest.files.map((item) => [item.path, item]));
  const receiptById = new Map(validatedManifest.references.map((item) => [item.evidenceId, item]));
  for (const asset of validatedManifest.assets) {
    const receipt = receiptById.get(asset.evidenceId)!;
    const original = fileMap.get(receipt.filePath)!;
    const packaged = fileMap.get(asset.filePath)!;
    const originalMetadata = inventoryByPath.get(receipt.filePath);
    if (originalMetadata?.mime === "image/svg+xml") {
      const prefix = `icon-${sha256(new TextEncoder().encode(asset.assetId)).slice(0, 16)}`;
      if (!Buffer.from(transformSafeSvgIds(Buffer.from(original), prefix)).equals(Buffer.from(packaged))) {
        throw new Error(`The transformed SVG "${asset.filePath}" does not match its original.`);
      }
    } else if (!Buffer.from(original).equals(Buffer.from(packaged))) {
      throw new Error(`The packaged icon "${asset.filePath}" does not match its original.`);
    }
  }
  const draft: PackIconCollectionDraftPackageV2 = {
    manifest: validatedManifest,
    manifestYaml,
    files: validatedManifest.files.map((item) => ({
      path: item.path,
      bytes: new Uint8Array(fileMap.get(item.path)!),
    })),
  };
  return { portableRecord, draft };
}

export async function inspectPackImportZip(
  filePath: string,
  signalOrOptions?: AbortSignal | InspectPackImportOptions,
): Promise<InspectedPackImport> {
  const options: InspectPackImportOptions =
    signalOrOptions && "aborted" in signalOrOptions
      ? { signal: signalOrOptions }
      : signalOrOptions ?? {};
  const signal = options.signal;

  if (path.extname(filePath).toLowerCase() !== ".zip") {
    throw new Error("Choose a Pack ZIP file.");
  }
  options.onProgress?.({
    step: "checking-files",
    label: "Checking files",
    filesCompleted: 0,
    filesTotal: null,
    bytesCompleted: 0,
    bytesTotal: null,
  });

  const archive = await indexZipArchive({
    archiveId: "pack-import",
    filePath,
    depth: 1,
    treeBudget: createArchiveTreeBudget(),
    limits: {
      maxZipDownloadBytes: PACK_EXCHANGE_LIMITS.maxZipBytes,
      maxTreeEntries: PACK_EXCHANGE_LIMITS.maxEntries,
      maxTreeExpandedBytes:
        PACK_EXCHANGE_LIMITS.maxExpandedPackageBytes + PACK_EXCHANGE_LIMITS.maxPortableRecordBytes,
      maxEntryExpandedBytes: PACK_EXCHANGE_LIMITS.maxComponentManifestBytes,
      maxExpansionRatio: 200,
      maxArchiveLevels: 2,
    },
    mintEntryId: (() => {
      let next = 0;
      return () => `pack-import:${++next}`;
    })(),
    ...(signal ? { signal } : {}),
  });

  const fileEntries = archive.entries.filter((entry) => !entry.isDirectory);
  const recordEntry = archive.entriesByPath.get("library-record.json");
  const manifestEntry = archive.entriesByPath.get("package/manifest.yaml");
  if (!recordEntry || !manifestEntry || recordEntry.isDirectory || manifestEntry.isDirectory ||
      fileEntries.some((entry) =>
        entry.path !== "library-record.json" && !entry.path.startsWith("package/"))) {
    throw new Error("The Pack ZIP envelope is invalid.");
  }
  if (archive.entries.some((entry) => entry.isDirectory &&
      entry.path !== "package/" && !entry.path.startsWith("package/"))) {
    throw new Error("The Pack ZIP contains an unexpected directory.");
  }
  if (recordEntry.sizeBytes > PACK_EXCHANGE_LIMITS.maxPortableRecordBytes) {
    throw new Error("The portable Pack record exceeds the 1 MiB limit.");
  }

  let packageDeclaredBytes = 0;
  for (const entry of fileEntries) {
    if (!entry.path.startsWith("package/")) continue;
    packageDeclaredBytes += entry.sizeBytes;
    if (packageDeclaredBytes > PACK_EXCHANGE_LIMITS.maxExpandedPackageBytes) {
      throw new Error("The Pack ZIP package exceeds the 512 MiB expanded limit.");
    }
    if (entry.path !== "package/manifest.yaml" && entry.sizeBytes > PACK_EXCHANGE_LIMITS.maxFileBytes) {
      throw new Error(`The Pack file "${entry.path.slice("package/".length)}" exceeds the 32 MiB file limit.`);
    }
  }

  // Read the portable record and manifest before streaming payload files.
  const headerBytes = new Map<string, Buffer>();
  await readZipEntriesBytes(archive, [recordEntry, manifestEntry], {
    ...(signal ? { signal } : {}),
    onEntry: (entry, value) => {
      headerBytes.set(entry.path, value);
    },
  });

  let rawPortableRecord: unknown;
  try {
    rawPortableRecord = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(headerBytes.get("library-record.json")!),
    );
  } catch {
    throw new Error("The portable Pack record is not valid JSON.");
  }
  const portableRecord = portablePackLibraryRecordSchemaV1.parse(rawPortableRecord);

  const manifestBytes = headerBytes.get("package/manifest.yaml")!;
  let manifestYaml: string;
  try {
    manifestYaml = new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes);
  } catch {
    throw new Error("The Pack manifest is not valid UTF-8.");
  }
  const manifest: PackManifest = parsePackManifestYamlForFormat(manifestYaml, sha256);
  if (portableRecord.packId !== manifest.identity.packId ||
      portableRecord.version !== manifest.identity.version) {
    throw new Error("The portable Pack record does not match the manifest identity.");
  }

  const expected = new Set(manifest.files.map((item) => `package/${item.path}`));
  expected.add("package/manifest.yaml");
  expected.add("library-record.json");
  if (fileEntries.length !== expected.size ||
      fileEntries.some((entry) => !expected.has(entry.path))) {
    throw new Error("The Pack ZIP contains missing or undeclared files.");
  }

  const payloadTargets: IndexedArchiveEntry[] = [];
  const manifestItemByPath = new Map(manifest.files.map((item) => [`package/${item.path}`, item]));
  let totalPayloadBytes = 0;
  for (const item of manifest.files) {
    const entry = archive.entriesByPath.get(`package/${item.path}`);
    if (!entry) throw new Error(`The Pack file "${item.path}" is missing.`);
    if (entry.sizeBytes !== item.byteCount) {
      throw new Error(`The Pack file "${item.path}" size changed.`);
    }
    payloadTargets.push(entry);
    totalPayloadBytes += item.byteCount;
  }

  const payloadFiles = new Map<string, Uint8Array>();
  let bytesCompleted = 0;
  let filesCompleted = 0;
  for (let offset = 0; offset < payloadTargets.length; offset += READ_BATCH_SIZE) {
    if (signal?.aborted) {
      throw new Error("Pack import was cancelled.");
    }
    const batch = payloadTargets.slice(offset, offset + READ_BATCH_SIZE);
    await readZipEntriesBytes(archive, batch, {
      ...(signal ? { signal } : {}),
      onEntry: (entry, value) => {
        const expectedItem = manifestItemByPath.get(entry.path);
        if (!expectedItem) {
          throw new Error("The Pack ZIP contains an undeclared file.");
        }
        const bytes = new Uint8Array(value);
        if (bytes.byteLength !== expectedItem.byteCount || sha256(bytes) !== expectedItem.sha256) {
          throw new Error(`The Pack file "${expectedItem.path}" failed its byte check.`);
        }
        payloadFiles.set(expectedItem.path, bytes);
        bytesCompleted += bytes.byteLength;
        filesCompleted += 1;
      },
    });
    options.onProgress?.({
      step: "reading-zip",
      label: "Reading ZIP",
      filesCompleted,
      filesTotal: payloadTargets.length,
      bytesCompleted,
      bytesTotal: totalPayloadBytes,
    });
  }

  return validatePackExchangeEnvelopeAndPayload({
    portableRecord,
    manifestBytes,
    files: manifest.files.map((item) => ({
      path: item.path,
      bytes: payloadFiles.get(item.path)!,
    })),
    ...(signal ? { signal } : {}),
  });
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
