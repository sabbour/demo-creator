import { createHash } from "node:crypto";
import path from "node:path";
import {
  createArchiveTreeBudget,
  indexZipArchive,
  readZipEntriesBytes,
} from "./archive-reader.js";
import {
  parsePackManifestYamlForFormat,
  validatePackPackageBytes,
} from "../shared/pack-validation.js";
import type { PackDraftPackageV1 } from "./pack-store.js";
import type { PackIconCollectionDraftPackageV2 } from "../shared/pack-icon-collection.js";

export interface InspectedPackImport {
  portableRecord: unknown;
  draft: PackDraftPackageV1 | PackIconCollectionDraftPackageV2;
}

export async function inspectPackImportZip(
  filePath: string,
  signal?: AbortSignal,
): Promise<InspectedPackImport> {
  if (path.extname(filePath).toLowerCase() !== ".zip") {
    throw new Error("Choose a Pack ZIP file.");
  }
  const archive = await indexZipArchive({
    archiveId: "pack-import",
    filePath,
    depth: 1,
    treeBudget: createArchiveTreeBudget(),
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
  const bytes = new Map<string, Buffer>();
  await readZipEntriesBytes(archive, fileEntries, {
    ...(signal ? { signal } : {}),
    onEntry: (entry, value) => {
      bytes.set(entry.path, value);
    },
  });
  let portableRecord: unknown;
  try {
    portableRecord = JSON.parse(bytes.get("library-record.json")!.toString("utf8"));
  } catch {
    throw new Error("The portable Pack record is not valid JSON.");
  }
  const manifestBytes = bytes.get("package/manifest.yaml")!;
  const manifestYaml = new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes);
  const manifest = parsePackManifestYamlForFormat(manifestYaml, sha256);
  const files = manifest.files.map((item) => {
    const value = bytes.get(`package/${item.path}`);
    if (!value) throw new Error(`The Pack file "${item.path}" is missing.`);
    return { path: item.path, bytes: new Uint8Array(value), byteCount: value.byteLength };
  });
  const expected = new Set(manifest.files.map((item) => `package/${item.path}`));
  expected.add("package/manifest.yaml");
  expected.add("library-record.json");
  if (fileEntries.length !== expected.size ||
      fileEntries.some((entry) => !expected.has(entry.path))) {
    throw new Error("The Pack ZIP contains undeclared files.");
  }
  if (manifest.schemaVersion === 1) {
    validatePackPackageBytes(manifestBytes, files.map((file) => ({ ...file, kind: "file" as const })), sha256);
    const draft: PackDraftPackageV1 = {
      manifest,
      manifestYaml,
      files: files.map(({ byteCount: _byteCount, ...file }) => file),
    };
    return { portableRecord, draft };
  }
  const draft: PackIconCollectionDraftPackageV2 = {
    manifest,
    manifestYaml,
    files: files.map(({ byteCount: _byteCount, ...file }) => file),
  };
  return { portableRecord, draft };
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
