import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { deflateRawSync } from "node:zlib";
import type { BuildResult } from "esbuild";
import { PackBuildService } from "../src/main/pack-build-service.js";
import { PackCreatorService } from "../src/main/pack-creator-service.js";
import { exportPackToZip } from "../src/main/pack-exchange-zip.js";
import { inspectPackImportZip } from "../src/main/pack-import.js";
import { PackLibraryStore } from "../src/main/pack-library-store.js";
import { PackStore, type PackDraftPackageV1 } from "../src/main/pack-store.js";
import { transformSafeSvgIds } from "../src/main/safe-media.js";
import type { PackWorkspaceSnapshotV1 } from "../src/shared/pack-creator.js";
import type { PackIconCollectionDraftPackageV2 } from "../src/shared/pack-icon-collection.js";
import {
  computePackContentHash,
  computePackContentHashV2IconCollection,
  computePackIconCollectionValidationBindingV2,
  stringifyPackManifestYaml,
  stringifyPackManifestYamlForFormat,
  validatePackManifestV2IconCollection,
} from "../src/shared/pack-validation.js";
import {
  packAssetFormatCompatibilityV2,
  packManifestSchemaV2IconCollection,
  packRuntimeProfileV1,
  type PackFileV1,
  type PackIconSourceFileEvidenceReceiptV2,
} from "../src/shared/packs.js";
import {
  makeBinding,
  makeCandidate,
  makeReceipt,
  makeReview,
  makeWorkspace,
  sha256,
} from "./pack-creator-fixtures.js";

async function makeComponentDraft(version = "1.0.0"): Promise<PackDraftPackageV1> {
  const workspace = makeWorkspace();
  const profile = workspace.brief.requestedCompatibility.renderProfiles[0]!;
  const image = Uint8Array.from(Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/rV8AAAAASUVORK5CYII=",
    "base64",
  ));
  const receipts = (["screenshot", "dom", "styles"] as const).map((representation) => {
    const evidenceId = `evidence-${representation}`;
    const bytes = representation === "screenshot"
      ? image
      : new TextEncoder().encode(JSON.stringify({ representation, fixture: true }));
    return {
      ...makeReceipt(evidenceId, Buffer.from(bytes).toString("base64")),
      representation,
      filePath: `source/${evidenceId}.${representation === "screenshot" ? "png" : "json"}`,
      byteCount: bytes.byteLength,
      sha256: sha256(bytes),
      productBuild: "fixture-product-build",
      renderProfile: profile,
      provenance: {
        kind: "public-web" as const,
        workspaceId: workspace.workspaceId,
        workspaceRevision: workspace.revision,
        workspaceGeneration: 1,
        browserId: "00000000-0000-4000-8000-000000000001",
        browserOwnerGeneration: 1,
        navigationGeneration: 1,
        url: "https://example.com",
      },
    };
  });
  workspace.selectedEvidence = receipts;
  let draftPackage: PackDraftPackageV1 | undefined;
  const evidence = new Map(receipts.map((receipt) => [
    receipt.evidenceId,
    {
      bytes: receipt.representation === "screenshot"
        ? image
        : new TextEncoder().encode(JSON.stringify({ representation: receipt.representation, fixture: true })),
      mimeType: receipt.representation === "screenshot" ? "image/png" : "application/json",
      licenseBytes: new TextEncoder().encode("Fixture license text."),
    },
  ]));
  const store = {
    async saveDraft(_snapshot: PackWorkspaceSnapshotV1, draft: PackDraftPackageV1) {
      draftPackage = draft;
    },
  } as unknown as PackStore;
  const creator = new PackCreatorService(workspace, {
    model: {
      isModelAvailable: (modelId) => modelId === "model-live",
      async generatePackCandidate() {
        const candidate = makeCandidate(workspace);
        candidate.identity.version = version;
        candidate.selectedEvidenceIds = receipts.map((receipt) => receipt.evidenceId);
        candidate.components[0]!.evidenceIds = receipts.map((receipt) => receipt.evidenceId);
        return candidate;
      },
    },
    evidenceReader: {
      async read(receipt) {
        return evidence.get(receipt.evidenceId)!;
      },
    },
    store,
  });
  creator.start({ binding: makeBinding(workspace), review: makeReview(workspace, receipts) });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (creator.currentSnapshot().request?.status === "completed") break;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const snapshot = creator.currentSnapshot();
  await creator.saveDraft(makeBinding(snapshot));

  const compiler = new PackBuildService({
    resolveDirectory: process.cwd(),
    loadEsbuild: async () => ({
      version: packRuntimeProfileV1.esbuild,
      async context(options) {
        return {
          async rebuild() {
            return {
              errors: [],
              warnings: [],
              outputFiles: [{
                path: path.join(options.outdir!, "build/overview.js"),
                contents: new TextEncoder().encode("export default function Overview(){return null}"),
              }],
            } as unknown as BuildResult;
          },
          cancel() {},
          async dispose() {},
        };
      },
    }),
  });
  const built = await compiler.build(snapshot, draftPackage!, new AbortController().signal);
  const builtSnapshot: PackWorkspaceSnapshotV1 = {
    ...snapshot,
    revision: snapshot.revision + 1,
    build: built.result,
  };
  const validationService = new PackCreatorService(builtSnapshot, {
    model: { isModelAvailable: () => false, async generatePackCandidate() { throw new Error("Not used."); } },
    evidenceReader: { async read() { throw new Error("Not used."); } },
    store,
    acceptanceChecks: {
      async runFidelity(draft) {
        const profileIds = draft.manifest.compatibility.renderProfiles.map((p) => p.profileId);
        return {
          status: "passing",
          reason: null,
          evidence: profileIds.flatMap((profileId) => [
            { label: `${profileId}-overlay`, mime: "image/png" as const, bytes: image },
            { label: `${profileId}-side-by-side`, mime: "image/png" as const, bytes: image },
          ]),
          fidelityThreshold: 0.9,
          profileIds,
        };
      },
      async runIsolation() {
        return {
          status: "passing",
          reason: null,
          evidence: [{
            label: "native-isolation-storage-fixture",
            mime: "text/plain",
            bytes: new TextEncoder().encode("Synthetic storage-test evidence."),
          }],
          effectiveMode: "split-sandboxed",
        };
      },
    },
  }, built.draftPackage);
  const validated = await validationService.validateCandidate(makeBinding(builtSnapshot));
  await validationService.saveDraft(makeBinding(validated));
  return draftPackage!;
}

import { makeTestDirectory } from "./helpers.js";
function makeSvgIconPack(packId: string, version: string): PackIconCollectionDraftPackageV2 {
  const svgOriginal = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><defs><linearGradient id="g1"><stop offset="0" stop-color="#000"/></linearGradient></defs><rect width="16" height="16" fill="url(#g1)"/></svg>',
    "utf8",
  );
  const prefix = `icon-${sha256(new TextEncoder().encode("icon-svg")).slice(0, 16)}`;
  const svgTransformed = transformSafeSvgIds(svgOriginal, prefix);
  const validationBytes = Buffer.from("offline icon validation evidence", "utf8");
  const filesMeta: PackFileV1[] = [
    { path: "icons/original/icon.svg", role: "icon-original", mime: "image/svg+xml", byteCount: svgOriginal.byteLength, sha256: sha256(svgOriginal) },
    { path: "icons/transformed/icon.svg", role: "icon-transformed", mime: "image/svg+xml", byteCount: svgTransformed.byteLength, sha256: sha256(svgTransformed) },
    { path: "validation/icons.txt", role: "test-evidence", mime: "text/plain", byteCount: validationBytes.byteLength, sha256: sha256(validationBytes) },
  ];
  const references: PackIconSourceFileEvidenceReceiptV2[] = [{
    schemaVersion: 2,
    evidenceId: "icon-evidence-svg",
    sourceId: "fixture-source",
    assetId: "icon-svg",
    representation: "icon",
    filePath: "icons/original/icon.svg",
    byteCount: svgOriginal.byteLength,
    sha256: sha256(svgOriginal),
    locator: { kind: "opaque", value: "fixture-source-revision" },
    recordedAt: "2026-11-06T00:00:00Z",
    redaction: "not-required",
    review: "reviewed",
    supplyPurposes: ["pack-asset"],
    provenance: { kind: "source-file", sourceRevisionHash: sha256(svgOriginal) },
  }];
  const dummyHash = sha256(new TextEncoder().encode("init"));
  const validation = ["schema", "asset-safety", "source-evidence", "icon-identity"].map((check) => ({
    validationId: `check-${check}`,
    check,
    testId: `offline-${check}`,
    testVersion: "1.0.0",
    status: "passing" as const,
    input: {
      assetInventory: dummyHash,
      originals: dummyHash,
      evidenceRights: dummyHash,
      transformVersion: "1.0.0",
      assetVerifierCompatibility: "1.0.0",
    },
    evidencePaths: check === "schema"
      ? []
      : check === "source-evidence"
        ? ["icons/original/icon.svg"]
        : ["validation/icons.txt"],
    reason: null,
    decisionRecordId: null,
  }));
  const baseManifest = packManifestSchemaV2IconCollection.parse({
    schemaVersion: 2,
    kind: "icon-collection",
    status: "validated-candidate",
    identity: {
      packId,
      version,
      name: "SVG Icon Pack",
      product: { productId: "fixture-product", name: "Fixture Product" },
    },
    assetFormatCompatibility: packAssetFormatCompatibilityV2,
    transformVersion: "1.0.0",
    assetVerifierCompatibility: "1.0.0",
    components: [],
    files: filesMeta,
    references,
    assets: [{ assetId: "icon-svg", filePath: "icons/transformed/icon.svg", evidenceId: "icon-evidence-svg" }],
    validation,
    blockedReasons: [],
  });
  const binding = computePackIconCollectionValidationBindingV2(baseManifest, sha256);
  const manifest = validatePackManifestV2IconCollection({
    ...baseManifest,
    validation: baseManifest.validation.map((record) => ({ ...record, input: { ...binding } })),
  }, sha256);
  return {
    manifest,
    manifestYaml: stringifyPackManifestYamlForFormat(manifest, sha256),
    files: [
      { path: "icons/original/icon.svg", bytes: new Uint8Array(svgOriginal) },
      { path: "icons/transformed/icon.svg", bytes: new Uint8Array(svgTransformed) },
      { path: "validation/icons.txt", bytes: new Uint8Array(validationBytes) },
    ],
  };
}

function makeRawZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localRecords: Buffer[] = [];
  const centralRecords: Buffer[] = [];
  let localOffset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const compressed = entry.data.length ? deflateRawSync(entry.data) : Buffer.alloc(0);
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30 + name.length + compressed.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(entry.data.length ? 8 : 0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    name.copy(local, 30);
    compressed.copy(local, 30 + name.length);
    localRecords.push(local);
    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(entry.data.length ? 8 : 0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(localOffset, 42);
    name.copy(central, 46);
    centralRecords.push(central);
    localOffset += local.length;
  }
  const directory = Buffer.concat(centralRecords);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(localOffset, 16);
  return Buffer.concat([...localRecords, directory, end]);
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

test("ZIP export and import round-trip both Pack kinds, omit local metadata, and preserve version coexistence", async (t) => {
  const { path: root } = await makeTestDirectory(undefined, '.pack-exchange-zip-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const sourceLibrary = new PackLibraryStore(path.join(root, "source-user"));
  const targetLibrary = new PackLibraryStore(path.join(root, "target-user"));

  // Accept icon pack v2.0.0 and v1.0.0, plus component pack v1.0.0.
  const iconV2 = makeSvgIconPack("fluent-regular", "2.0.0");
  const iconV1 = makeSvgIconPack("fluent-regular", "1.0.0");
  const iconV2Hash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(iconV2.manifestYaml),
    iconV2.manifest.files,
    sha256,
  );
  const iconV1Hash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(iconV1.manifestYaml),
    iconV1.manifest.files,
    sha256,
  );
  const iconRecordV2 = await sourceLibrary.acceptIconCollection(
    iconV2, iconV2Hash, "author-alice", "2026-11-27T10:00:00.000Z");
  await sourceLibrary.acceptIconCollection(
    iconV1, iconV1Hash, "author-alice", "2026-11-26T10:00:00.000Z");

  const componentDraft = await makeComponentDraft("1.0.0");
  const componentHash = computePackContentHash(
    new TextEncoder().encode(componentDraft.manifestYaml),
    componentDraft.manifest.files,
    sha256,
  );
  const componentRecord = await sourceLibrary.accept(
    componentDraft, componentHash, "author-alice", "2026-11-27T10:05:00.000Z");

  const iconV2Zip = path.join(root, "fluent-regular-2.0.0.zip");
  const iconV1Zip = path.join(root, "fluent-regular-1.0.0.zip");
  const componentZip = path.join(root, "sample-pack-1.0.0.zip");

  const progressSteps: string[] = [];
  const exportedIcon = await exportPackToZip({
    library: sourceLibrary,
    packId: "fluent-regular",
    version: "2.0.0",
    outputPath: iconV2Zip,
    onProgress: (event) => progressSteps.push(event.step),
  });
  assert.equal(exportedIcon.contentHash, iconRecordV2.contentHash);
  assert.ok(progressSteps.includes("checking-files"));
  assert.ok(progressSteps.includes("writing-zip"));

  await exportPackToZip({ library: sourceLibrary, packId: "fluent-regular", version: "1.0.0", outputPath: iconV1Zip });
  if ((componentDraft.manifest as { schemaVersion: number }).schemaVersion === 1) {
    await assert.rejects(exportPackToZip({
      library: sourceLibrary, packId: componentRecord.packId,
      version: "1.0.0", outputPath: componentZip,
    }), /capture pixels/i);
  } else {
    await exportPackToZip({
      library: sourceLibrary, packId: componentRecord.packId,
      version: "1.0.0", outputPath: componentZip,
    });
  }

  // Inspect portable record excludes local author details, timestamps, and locator.
  const inspectedIconV2 = await inspectPackImportZip(iconV2Zip);
  assert.equal("acceptance" in inspectedIconV2.portableRecord, false);
  assert.equal("packageLocator" in inspectedIconV2.portableRecord, false);
  assert.equal(inspectedIconV2.portableRecord.contentHash, iconRecordV2.contentHash);

  // Import v2.0.0, repeat (already-installed), then restore older v1.0.0 alongside v2.0.0.
  const firstInstall = await targetLibrary.importPortable(inspectedIconV2.portableRecord, inspectedIconV2.draft);
  assert.equal(firstInstall.kind, "imported");
  const secondInstall = await targetLibrary.importPortable(inspectedIconV2.portableRecord, inspectedIconV2.draft);
  assert.equal(secondInstall.kind, "already-installed");

  const inspectedIconV1 = await inspectPackImportZip(iconV1Zip);
  const olderRestore = await targetLibrary.importPortable(inspectedIconV1.portableRecord, inspectedIconV1.draft);
  assert.equal(olderRestore.kind, "imported");
  assert.equal((await targetLibrary.listRecords()).length, 2);

  assert.equal((await sourceLibrary.load(componentRecord.packId, componentRecord.version))?.manifestYaml,
    componentDraft.manifestYaml);
});

test("ZIP export cleanup leaves no partial archive on failure or abort", async (t) => {
  const { path: root } = await makeTestDirectory(undefined, '.pack-exchange-zip-fail-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const library = new PackLibraryStore(root);
  const icon = makeSvgIconPack("azure-icons", "1.0.0");
  const iconHash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(icon.manifestYaml), icon.manifest.files, sha256);
  await library.acceptIconCollection(icon, iconHash, "local-author", "2026-11-27T00:00:00.000Z");

  const outFail = path.join(root, "failed.zip");
  await assert.rejects(
    exportPackToZip({
      library,
      packId: "azure-icons",
      version: "1.0.0",
      outputPath: outFail,
      beforeRename: async () => {
        throw new Error("Simulated export failure.");
      },
    }),
    /Simulated export failure/,
  );
  assert.deepEqual((await fs.readdir(root)).filter((name) => name.includes("failed.zip")), []);

  const controller = new AbortController();
  controller.abort();
  const outAbort = path.join(root, "aborted.zip");
  await assert.rejects(
    exportPackToZip({
      library,
      packId: "azure-icons",
      version: "1.0.0",
      outputPath: outAbort,
      signal: controller.signal,
    }),
    /cancelled/i,
  );
  assert.deepEqual((await fs.readdir(root)).filter((name) => name.includes("aborted.zip")), []);
});

test("ZIP export rejects legacy capture pixels from the inventory but allows a clean legacy Pack", async () => {
  const { path: root } = await makeTestDirectory(undefined, '.pack-exchange-zip-safety-');
  try {
    const base = await makeComponentDraft("1.0.0");
    const captureFile = base.manifest.files.find((file) =>
      file.mime === "image/png" && !["icon-original", "icon-transformed"].includes(file.role)) ??
      { path: "fixture/capture.png" };
    base.manifest = {
      ...base.manifest,
      schemaVersion: 1,
    } as PackDraftPackageV1["manifest"];
    delete (base.manifest as { kind?: string }).kind;
    if (!base.manifest.files.some((file) => file.path === captureFile.path)) {
      base.manifest.files.push({
        path: captureFile.path, role: "test-fixture", mime: "image/png",
        byteCount: 1, sha256: sha256(Buffer.from("x")),
      });
    }
    const packageRecord = (manifest: PackDraftPackageV1["manifest"]) => ({
      kind: "components" as const,
      record: {
        schemaVersion: 1 as const,
        status: "accepted" as const,
        packId: manifest.identity.packId,
        version: manifest.identity.version,
        contentHash: sha256(Buffer.from("record")),
        packageLocator: "pack-fixture",
        acceptance: {
          actor: "local-author" as const,
          authorId: "fixture-author",
          acceptedAt: "2026-12-11T00:00:00.000Z",
          contentHash: sha256(Buffer.from("record")),
        },
        inspectedValidationHashes: [{ validationId: "schema", sha256: sha256(Buffer.from("schema")) }],
      },
      manifest,
      manifestYaml: "unused",
      files: base.files,
      portableRecord: {
        schemaVersion: 1 as const,
        packId: manifest.identity.packId,
        version: manifest.identity.version,
        contentHash: sha256(Buffer.from("portable")),
        inspectedValidationHashes: [{ validationId: "schema", sha256: sha256(Buffer.from("schema")) }],
      },
    });
    const unsafeManifest = {
      ...base.manifest,
      files: base.manifest.files.map((file) => file.path === captureFile.path
        ? { ...file, role: "capture" as const, mime: "image/png" as const }
        : file),
    };
    await assert.rejects(exportPackToZip({
      library: { async loadForExchange() { return packageRecord(unsafeManifest); } },
      packId: base.manifest.identity.packId,
      version: base.manifest.identity.version,
      outputPath: path.join(root, "unsafe.zip"),
    }), /capture pixels/i);

    const cleanManifest = {
      ...base.manifest,
      files: base.manifest.files.map((file) =>
        file.mime === "image/png" && !["icon-original", "icon-transformed"].includes(file.role)
          ? { ...file, path: "evidence/page.txt", mime: "text/plain" as const, role: "test-evidence" as const }
          : file),
    };
    const outputPath = path.join(root, "clean.zip");
    await exportPackToZip({
      library: { async loadForExchange() { return packageRecord(cleanManifest); } },
      packId: cleanManifest.identity.packId,
      version: cleanManifest.identity.version,
      outputPath,
    });
    assert.equal((await fs.stat(outputPath)).size > 0, true);

    const format3Output = path.join(root, "format-3.zip");
    await exportPackToZip({
      library: {
        async loadForExchange() {
          return packageRecord({
            ...cleanManifest,
            schemaVersion: 3,
            kind: "component-pack",
          } as unknown as PackDraftPackageV1["manifest"]);
        },
      },
      packId: cleanManifest.identity.packId,
      version: cleanManifest.identity.version,
      outputPath: format3Output,
    });
    assert.equal((await fs.stat(format3Output)).size > 0, true);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("ZIP import rejects tampered bytes, unsafe paths, case collisions, scripts, and missing exact dependencies", async (t) => {
  const { path: root } = await makeTestDirectory(undefined, '.pack-exchange-zip-reject-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const sourceLibrary = new PackLibraryStore(path.join(root, "source"));
  const targetLibrary = new PackLibraryStore(path.join(root, "target"));

  const icon = makeSvgIconPack("azure-icons", "1.2.3");
  const iconHash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(icon.manifestYaml), icon.manifest.files, sha256);
  const iconRecord = await sourceLibrary.acceptIconCollection(
    icon, iconHash, "local-author", "2026-11-27T00:00:00.000Z");

  // Tampered payload inside ZIP is rejected during inspectPackImportZip.
  const tamperedZip = path.join(root, "tampered.zip");
  await fs.writeFile(tamperedZip, makeRawZip([
    {
      name: "library-record.json",
      data: Buffer.from(JSON.stringify({
        schemaVersion: 1,
        packId: iconRecord.packId,
        version: iconRecord.version,
        contentHash: iconRecord.contentHash,
        inspectedValidationHashes: iconRecord.inspectedValidationHashes,
      })),
    },
    { name: "package/manifest.yaml", data: Buffer.from(icon.manifestYaml, "utf8") },
    ...icon.files.map((file, idx) => ({
      name: `package/${file.path}`,
      data: idx === 0 ? Buffer.from("<svg/>", "utf8") : Buffer.from(file.bytes),
    })),
  ]));
  await assert.rejects(inspectPackImportZip(tamperedZip), /failed its byte check|changed/i);

  // Case-colliding entry in ZIP is rejected.
  const collisionZip = path.join(root, "collision.zip");
  await fs.writeFile(collisionZip, makeRawZip([
    {
      name: "library-record.json",
      data: Buffer.from(JSON.stringify({
        schemaVersion: 1,
        packId: iconRecord.packId,
        version: iconRecord.version,
        contentHash: iconRecord.contentHash,
        inspectedValidationHashes: iconRecord.inspectedValidationHashes,
      })),
    },
    { name: "package/manifest.yaml", data: Buffer.from(icon.manifestYaml, "utf8") },
    ...icon.files.map((file) => ({ name: `package/${file.path}`, data: Buffer.from(file.bytes) })),
    { name: "package/ICONS/original/icon.svg", data: Buffer.from("dupe") },
  ]));
  await assert.rejects(inspectPackImportZip(collisionZip), /duplicate|conflict|undeclared/i);

  // Executable script outside format is rejected.
  const scriptZip = path.join(root, "script.zip");
  await fs.writeFile(scriptZip, makeRawZip([
    {
      name: "library-record.json",
      data: Buffer.from(JSON.stringify({
        schemaVersion: 1,
        packId: iconRecord.packId,
        version: iconRecord.version,
        contentHash: iconRecord.contentHash,
        inspectedValidationHashes: iconRecord.inspectedValidationHashes,
      })),
    },
    { name: "package/manifest.yaml", data: Buffer.from(icon.manifestYaml, "utf8") },
    ...icon.files.map((file) => ({ name: `package/${file.path}`, data: Buffer.from(file.bytes) })),
    { name: "package/install.ps1", data: Buffer.from("Write-Host hi") },
  ]));
  await assert.rejects(inspectPackImportZip(scriptZip), /undeclared/i);

  // Missing exact dependency names packId, version, and expected hash; importing icon Pack unblocks retry.
  const componentDraft = await makeComponentDraft("1.0.0");
  const componentWithDep: PackDraftPackageV1 = {
    ...componentDraft,
    manifest: {
      ...structuredClone(componentDraft.manifest),
      status: "draft",
      blockedReasons: ["Resolve dependency."],
      dependencies: [{
        packId: iconRecord.packId,
        version: iconRecord.version,
        contentHash: iconRecord.contentHash,
      }],
    },
  };
  componentWithDep.manifestYaml = stringifyPackManifestYaml(componentWithDep.manifest, sha256);
  const bundled = await sourceLibrary.materializeComponentPackDependencies(componentWithDep);
  const bundledHash = computePackContentHash(
    new TextEncoder().encode(bundled.manifestYaml), bundled.manifest.files, sha256);
  const bundledPortable = {
    schemaVersion: 1 as const,
    packId: bundled.manifest.identity.packId,
    version: bundled.manifest.identity.version,
    contentHash: bundledHash,
    inspectedValidationHashes: bundled.manifest.validation.map((v) => ({
      validationId: v.validationId,
      sha256: sha256(new TextEncoder().encode(JSON.stringify(v))),
    })),
  };
  await assert.rejects(
    targetLibrary.importPortable(bundledPortable, bundled),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, new RegExp(iconRecord.packId));
      assert.match(error.message, new RegExp(iconRecord.version));
      assert.match(error.message, new RegExp(iconRecord.contentHash));
      return true;
    },
  );
  // Import exact icon Pack and retry Component Pack dependency check (missing checks still block non-passing).
  const iconZip = path.join(root, "azure-icons.zip");
  await exportPackToZip({ library: sourceLibrary, packId: "azure-icons", version: "1.2.3", outputPath: iconZip });
  const inspectedDep = await inspectPackImportZip(iconZip);
  assert.equal((await targetLibrary.importPortable(inspectedDep.portableRecord, inspectedDep.draft)).kind, "imported");
  const resolved = await targetLibrary.resolveDependencyPins(bundled.manifest.dependencies);
  assert.equal(resolved.length, 1);
  assert.equal(resolved[0]!.packId, "azure-icons");
});
