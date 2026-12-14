import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import * as fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import type { BuildResult } from "esbuild";
import { PackCreatorService } from "../src/main/pack-creator-service.js";
import { PackCreatorWorkspaceService } from "../src/main/pack-creator-workspace.js";
import { PackCreatorEvidenceStore } from "../src/main/pack-creator-evidence.js";
import { PackCreatorBrowserOwnerRegistry } from "../src/main/pack-creator-owner.js";
import { PackBuildService } from "../src/main/pack-build-service.js";
import { PackLibraryStore, type PackLibraryFileSystem } from "../src/main/pack-library-store.js";
import { inspectPackImportZip } from "../src/main/pack-import.js";
import { PackStore, type PackDraftPackageV1 } from "../src/main/pack-store.js";
import type { PackWorkspaceSnapshotV1 } from "../src/shared/pack-creator.js";
import { packRuntimeProfileV1 } from "../src/shared/packs.js";
import {
  computePackContentHash,
  computePackContentHashV2IconCollection,
  computePackIconCollectionValidationBindingV2,
  stringifyPackManifestYaml,
  stringifyPackManifestYamlForFormat,
  validatePackManifestV2IconCollection,
  validatePackPackageBytes,
} from "../src/shared/pack-validation.js";
import {
  makeBinding,
  makeCandidate,
  makeReview,
  makeReceipt,
  makeWorkspace,
  createPackIconCollectionManifestV2,
  sha256,
} from "./pack-creator-fixtures.js";

import { makeTestDirectory } from "./helpers.js";
class MemoryFileSystem implements PackLibraryFileSystem {
  private readonly directories = new Set<string>();
  private readonly files = new Map<string, Buffer>();
  private readonly symlinks = new Map<string, string | null>();
  readonly readPaths = new Set<string>();
  readonly readCounts = new Map<string, number>();
  failNextRecordRename = false;
  private extraOnNextManifestWrite: string | null = null;
  private tamperedWrite: { path: string; bytes: Buffer } | null = null;
  private symlinkOnNextManifestWrite: string | null = null;

  addSymlink(link: string, target?: string): void {
    this.symlinks.set(path.resolve(link), target ? path.resolve(target) : null);
  }

  addExtraOnNextManifestWrite(relativePath: string): void {
    this.extraOnNextManifestWrite = relativePath;
  }

  tamperNextWrite(relativePath: string, bytes: Uint8Array): void {
    this.tamperedWrite = { path: relativePath, bytes: Buffer.from(bytes) };
  }

  addSymlinkOnNextManifestWrite(relativePath: string): void {
    this.symlinkOnNextManifestWrite = relativePath;
  }

  seedFile(file: string, data: Uint8Array): void {
    const resolved = path.resolve(file);
    this.files.set(resolved, Buffer.from(data));
    let directory = path.dirname(resolved);
    for (;;) {
      this.directories.add(directory);
      const parent = path.dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
  }

  async mkdir(directory: string): Promise<void> {
    let current = path.resolve(directory);
    for (;;) {
      if (this.files.has(current)) throw new Error("Cannot create a directory over a file.");
      this.directories.add(current);
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }

  async readdir(directory: string) {
    const root = path.resolve(directory);
    if (!this.directories.has(root)) throw Object.assign(new Error("Missing directory."), { code: "ENOENT" });
    const names = new Set<string>();
    for (const candidate of this.directories) {
      if (path.dirname(candidate) === root) names.add(path.basename(candidate));
    }
    for (const candidate of this.files.keys()) {
      if (path.dirname(candidate) === root) names.add(path.basename(candidate));
    }
    for (const candidate of this.symlinks.keys()) {
      if (path.dirname(candidate) === root) names.add(path.basename(candidate));
    }
    return [...names].map((name) => {
      const entryPath = path.join(root, name);
      const symlinkEntry = this.symlinks.has(entryPath);
      const directoryEntry = !symlinkEntry && this.directories.has(entryPath);
      const fileEntry = !symlinkEntry && this.files.has(entryPath);
      return {
        name,
        isFile: () => fileEntry,
        isDirectory: () => directoryEntry,
        isSymbolicLink: () => symlinkEntry,
      };
    });
  }

  async lstat(file: string) {
    const key = path.resolve(file);
    if (this.symlinks.has(key)) {
      return { isDirectory: () => false, isFile: () => false, isSymbolicLink: () => true, size: 0 };
    }
    const contents = this.files.get(key);
    if (contents) {
      return { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false, size: contents.length };
    }
    if (this.directories.has(key)) {
      return { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false, size: 0 };
    }
    throw Object.assign(new Error("Missing file."), { code: "ENOENT" });
  }

  async readFile(file: string): Promise<Buffer> {
    const key = path.resolve(file);
    this.readPaths.add(key);
    this.readCounts.set(key, (this.readCounts.get(key) ?? 0) + 1);
    const linkTarget = this.symlinks.get(key);
    if (linkTarget) {
      this.readPaths.add(linkTarget);
      const targetContents = this.files.get(linkTarget);
      if (!targetContents) throw Object.assign(new Error("Missing file."), { code: "ENOENT" });
      return Buffer.from(targetContents);
    }
    const contents = this.files.get(key);
    if (!contents) throw Object.assign(new Error("Missing file."), { code: "ENOENT" });
    return Buffer.from(contents);
  }

  async writeFile(file: string, data: Uint8Array): Promise<void> {
    const key = path.resolve(file);
    if (this.files.has(key)) throw Object.assign(new Error("File exists."), { code: "EEXIST" });
    if (!this.directories.has(path.dirname(key))) throw new Error("Parent directory is missing.");
    if (this.tamperedWrite && key.endsWith(this.tamperedWrite.path.replaceAll("/", path.sep))) {
      this.files.set(key, this.tamperedWrite.bytes);
      this.tamperedWrite = null;
    } else {
      this.files.set(key, Buffer.from(data));
    }
    if (path.basename(key) === "manifest.yaml" && this.extraOnNextManifestWrite) {
      const extraPath = path.join(path.dirname(key), ...this.extraOnNextManifestWrite.split("/"));
      this.extraOnNextManifestWrite = null;
      this.seedFile(extraPath, Buffer.from("unexpected staging file"));
    }
    if (path.basename(key) === "manifest.yaml" && this.symlinkOnNextManifestWrite) {
      const linkPath = path.join(path.dirname(key), ...this.symlinkOnNextManifestWrite.split("/"));
      this.symlinkOnNextManifestWrite = null;
      this.addSymlink(linkPath);
    }
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    const from = path.resolve(oldPath);
    const to = path.resolve(newPath);
    if (this.failNextRecordRename && path.dirname(to).includes(`${path.sep}records`)) {
      this.failNextRecordRename = false;
      throw Object.assign(new Error("Synthetic record replacement failure."), { code: "EIO" });
    }
    if (!this.directories.has(path.dirname(to))) throw new Error("Target directory is missing.");
    const file = this.files.get(from);
    if (file) {
      this.files.delete(from);
      this.files.set(to, file);
      return;
    }
    if (!this.directories.has(from) || this.directories.has(to)) {
      throw Object.assign(new Error("Directory cannot be renamed."), { code: "EEXIST" });
    }
    const prefix = `${from}${path.sep}`;
    const directories = [...this.directories].filter((item) => item === from || item.startsWith(prefix));
    const files = [...this.files.entries()].filter(([item]) => item.startsWith(prefix));
    for (const directory of directories) {
      this.directories.delete(directory);
      this.directories.add(`${to}${directory.slice(from.length)}`);
    }
    for (const [filePath, contents] of files) {
      this.files.delete(filePath);
      this.files.set(`${to}${filePath.slice(from.length)}`, contents);
    }
  }

  async unlink(file: string): Promise<void> {
    if (!this.files.delete(path.resolve(file))) throw Object.assign(new Error("Missing file."), { code: "ENOENT" });
  }

  async rm(target: string): Promise<void> {
    const key = path.resolve(target);
    const prefix = `${key}${path.sep}`;
    this.directories.delete(key);
    for (const directory of [...this.directories]) if (directory.startsWith(prefix)) this.directories.delete(directory);
    for (const file of [...this.files.keys()]) if (file === key || file.startsWith(prefix)) this.files.delete(file);
  }
}

test("refuses to enumerate a Pack library record directory through a symbolic link", async () => {
  const root = "C:\\pack-library-symlink-test-root";
  const recordRoot = path.join(root, "pack-library", "records");
  const fileSystem = new MemoryFileSystem();
  await fileSystem.mkdir(path.dirname(recordRoot));
  fileSystem.addSymlink(recordRoot);
  const library = new PackLibraryStore(root, fileSystem);

  await assert.rejects(library.listRecords(), /not a regular directory/i);
});

test("loads accepted Pack metadata without reading icon assets and rejects unsafe identities and paths", async () => {
  const root = "C:\\pack-library-metadata-test-root";
  const fileSystem = new MemoryFileSystem();
  const library = new PackLibraryStore(root, fileSystem);
  const manifest = createPackIconCollectionManifestV2("metadata-icons", "1.0.0");
  const draft = {
    manifest,
    manifestYaml: stringifyPackManifestYamlForFormat(manifest, sha256),
    files: [
      { path: "icons/original.png", bytes: new Uint8Array(Buffer.from("offline icon bytes")) },
      {
        path: "validation/icons.txt",
        bytes: new Uint8Array(Buffer.from("offline icon validation evidence")),
      },
    ],
  };
  const contentHash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(draft.manifestYaml),
    manifest.files,
    sha256,
  );
  const record = await library.acceptIconCollection(
    draft,
    contentHash,
    "local-author",
    "2026-12-08T00:00:00.000Z",
  );
  const key = sha256(new TextEncoder().encode(JSON.stringify([
    manifest.identity.packId,
    manifest.identity.version,
  ])));
  const packageDirectory = path.join(root, "pack-library", "packages", key);
  const recordPath = path.join(root, "pack-library", "records", `${key}.json`);
  fileSystem.readPaths.clear();

  const metadata = await library.loadAcceptedPackMetadata(
    manifest.identity.packId,
    manifest.identity.version,
  );
  assert.deepEqual(metadata, {
    record,
    manifest: {
      identity: {
        packId: manifest.identity.packId,
        version: manifest.identity.version,
        name: manifest.identity.name,
      },
    },
  });
  assert.equal(fileSystem.readPaths.has(path.resolve(recordPath)), true);
  assert.equal(fileSystem.readPaths.has(path.resolve(packageDirectory, "manifest.yaml")), true);
  assert.equal(fileSystem.readPaths.has(path.resolve(packageDirectory, "icons", "original.png")), false);
  assert.equal(fileSystem.readPaths.has(path.resolve(packageDirectory, "validation", "icons.txt")), false);

  fileSystem.seedFile(recordPath, Buffer.from(JSON.stringify({
    ...record,
    packageLocator: "pack-tampered",
  })));
  await assert.rejects(
    library.loadAcceptedPackMetadata(manifest.identity.packId, manifest.identity.version),
    /identity is invalid/i,
  );

  fileSystem.seedFile(recordPath, Buffer.from(JSON.stringify(record)));
  await fileSystem.rm(packageDirectory);
  await assert.rejects(
    library.loadAcceptedPackMetadata(manifest.identity.packId, manifest.identity.version),
    /not a regular directory/i,
  );
});

test("loads and caches accepted icon summaries and safety evidence without loading package files", async () => {
  const root = "C:\\pack-library-summary-test-root";
  const fileSystem = new MemoryFileSystem();
  const library = new PackLibraryStore(root, fileSystem);
  const base = createPackIconCollectionManifestV2("summary-icons", "1.0.0");
  const safetyBytes = new TextEncoder().encode(JSON.stringify([
    { asset: "safe", result: "passing" },
    { asset: "unsafe", name: "Unsafe", result: "skipped", reason: "Unsafe SVG" },
  ]));
  let manifest = {
    ...base,
    files: [
      ...base.files,
      {
        path: "checks/asset-safety.json",
        role: "test-evidence" as const,
        mime: "application/json" as const,
        byteCount: safetyBytes.byteLength,
        sha256: sha256(safetyBytes),
      },
    ],
    validation: base.validation.map((item) => item.check === "asset-safety"
      ? { ...item, evidencePaths: ["checks/asset-safety.json"] }
      : item),
  };
  manifest = {
    ...manifest,
    validation: manifest.validation.map((item) => ({
      ...item,
      input: computePackIconCollectionValidationBindingV2(manifest, sha256),
    })),
  };
  const validated = validatePackManifestV2IconCollection(manifest, sha256);
  const draft = {
    manifest: validated,
    manifestYaml: stringifyPackManifestYamlForFormat(validated, sha256),
    files: [
      { path: "icons/original.png", bytes: new Uint8Array(Buffer.from("offline icon bytes")) },
      {
        path: "validation/icons.txt",
        bytes: new Uint8Array(Buffer.from("offline icon validation evidence")),
      },
      { path: "checks/asset-safety.json", bytes: safetyBytes },
    ],
  };
  const contentHash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(draft.manifestYaml),
    validated.files,
    sha256,
  );
  await library.acceptIconCollection(
    draft,
    contentHash,
    "local-author",
    "2026-12-09T00:00:00.000Z",
  );
  const key = sha256(new TextEncoder().encode(JSON.stringify([
    validated.identity.packId,
    validated.identity.version,
  ])));
  const packageDirectory = path.join(root, "pack-library", "packages", key);
  fileSystem.readPaths.clear();
  fileSystem.readCounts.clear();

  const first = await library.loadIconCollectionSummary(
    validated.identity.packId,
    validated.identity.version,
  );
  const second = await library.loadIconCollectionSummary(
    validated.identity.packId,
    validated.identity.version,
  );
  const firstSafety = await library.loadIconCollectionSafetyEntries(
    validated.identity.packId,
    validated.identity.version,
  );
  const secondSafety = await library.loadIconCollectionSafetyEntries(
    validated.identity.packId,
    validated.identity.version,
  );

  assert.deepEqual(first, second);
  assert.equal(first?.manifest.assets.length, 1);
  assert.equal(first?.record.contentHash, contentHash);
  assert.deepEqual(firstSafety, secondSafety);
  assert.equal(firstSafety?.filter((entry) => entry.result === "skipped").length, 1);
  assert.equal(fileSystem.readPaths.has(path.resolve(packageDirectory, "icons", "original.png")), false);
  assert.equal(fileSystem.readPaths.has(path.resolve(packageDirectory, "validation", "icons.txt")), false);
  assert.equal(fileSystem.readCounts.get(path.resolve(packageDirectory, "manifest.yaml")), 1);
  assert.equal(fileSystem.readCounts.get(path.resolve(packageDirectory, "checks", "asset-safety.json")), 1);
});

test("icon Pack loading rejects linked and escaping assets", async () => {
  const root = "C:\\pack-library-icon-read-security-test-root";
  const fileSystem = new MemoryFileSystem();
  const library = new PackLibraryStore(root, fileSystem);
  const manifest = createPackIconCollectionManifestV2("secure-icons", "1.0.0");
  const draft = {
    manifest,
    manifestYaml: stringifyPackManifestYamlForFormat(manifest, sha256),
    files: [
      { path: "icons/original.png", bytes: new Uint8Array(Buffer.from("offline icon bytes")) },
      {
        path: "validation/icons.txt",
        bytes: new Uint8Array(Buffer.from("offline icon validation evidence")),
      },
    ],
  };
  const contentHash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(draft.manifestYaml),
    manifest.files,
    sha256,
  );
  await library.acceptIconCollection(
    draft,
    contentHash,
    "local-author",
    "2026-12-08T00:00:00.000Z",
  );
  const key = sha256(new TextEncoder().encode(JSON.stringify([
    manifest.identity.packId,
    manifest.identity.version,
  ])));
  const packageDirectory = path.join(root, "pack-library", "packages", key);
  fileSystem.addSymlink(path.join(packageDirectory, "icons", "original.png"));
  await assert.rejects(
    library.loadIconCollection(manifest.identity.packId, manifest.identity.version),
    /regular bounded file|unsafe file/i,
  );

  fileSystem.seedFile(
    path.join(packageDirectory, "manifest.yaml"),
    Buffer.from(draft.manifestYaml.replaceAll("icons/original.png", "../escape.png")),
  );
  await assert.rejects(
    library.loadIconCollection(manifest.identity.packId, manifest.identity.version),
    /path|escape/i,
  );
});

test("icon Pack acceptance reports ordered progress and rejects staged tampering and links", async () => {
  const manifest = createPackIconCollectionManifestV2("progress-icons", "1.0.0");
  const draft = {
    manifest,
    manifestYaml: stringifyPackManifestYamlForFormat(manifest, sha256),
    files: [
      { path: "icons/original.png", bytes: new Uint8Array(Buffer.from("offline icon bytes")) },
      {
        path: "validation/icons.txt",
        bytes: new Uint8Array(Buffer.from("offline icon validation evidence")),
      },
    ],
  };
  const contentHash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(draft.manifestYaml),
    manifest.files,
    sha256,
  );
  const root = "C:\\pack-library-progress-test-root";
  const progress: string[] = [];
  const fileSystem = new MemoryFileSystem();
  const library = new PackLibraryStore(root, fileSystem);
  fileSystem.tamperNextWrite("icons/original.png", Buffer.from("tampered"));

  await assert.rejects(library.acceptIconCollection(
    draft,
    contentHash,
    "local-author",
    "2026-12-08T00:00:00.000Z",
    undefined,
    (event) => progress.push(event.stage),
  ), /changed|verify/i);

  const cleanFileSystem = new MemoryFileSystem();
  const cleanLibrary = new PackLibraryStore(root, cleanFileSystem);
  await cleanLibrary.acceptIconCollection(
    draft,
    contentHash,
    "local-author",
    "2026-12-08T00:00:00.000Z",
    undefined,
    (event) => progress.push(event.stage),
  );
  const stages = progress.filter((stage, index) => stage !== progress[index - 1]);
  assert.deepEqual(stages, ["checking", "writing", "verifying", "checking", "writing", "verifying", "saving"]);

  const linkedFileSystem = new MemoryFileSystem();
  linkedFileSystem.addSymlinkOnNextManifestWrite("escape");
  const linkedLibrary = new PackLibraryStore(`${root}-linked`, linkedFileSystem);
  await assert.rejects(linkedLibrary.acceptIconCollection(
    draft,
    contentHash,
    "local-author",
    "2026-12-08T00:00:00.000Z",
  ), /link|reparse|inventory|unsafe/i);
});

test("dependency metadata resolution reads no icon or validation files and caches by exact pin", async () => {
  const root = "C:\\pack-library-metadata-search-test-root";
  const fileSystem = new MemoryFileSystem();
  const library = new PackLibraryStore(root, fileSystem);
  const manifest = createPackIconCollectionManifestV2("metadata-icons", "1.0.0");
  const draft = {
    manifest,
    manifestYaml: stringifyPackManifestYamlForFormat(manifest, sha256),
    files: [
      { path: "icons/original.png", bytes: new Uint8Array(Buffer.from("offline icon bytes")) },
      {
        path: "validation/icons.txt",
        bytes: new Uint8Array(Buffer.from("offline icon validation evidence")),
      },
    ],
  };
  const contentHash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(draft.manifestYaml),
    manifest.files,
    sha256,
  );
  const record = await library.acceptIconCollection(
    draft,
    contentHash,
    "local-author",
    "2026-12-09T00:00:00.000Z",
  );
  const key = sha256(new TextEncoder().encode(JSON.stringify([
    manifest.identity.packId,
    manifest.identity.version,
  ])));
  const packageDirectory = path.join(root, "pack-library", "packages", key);
  fileSystem.readPaths.clear();
  fileSystem.readCounts.clear();
  const pin = {
    packId: record.packId,
    version: record.version,
    contentHash: record.contentHash,
  };
  const first = await library.resolveDependencyPinMetadata([pin]);
  const second = await library.resolveDependencyPinMetadata([pin]);
  assert.deepEqual(first, second);
  assert.equal(first[0]?.iconId, "icon-record");
  assert.equal(fileSystem.readPaths.has(path.resolve(packageDirectory, "manifest.yaml")), true);
  assert.equal(fileSystem.readPaths.has(path.resolve(packageDirectory, "icons", "original.png")), false);
  assert.equal(fileSystem.readPaths.has(path.resolve(packageDirectory, "validation", "icons.txt")), false);
  assert.equal(fileSystem.readCounts.get(path.resolve(packageDirectory, "manifest.yaml")), 1);
});

test("icon Pack acceptance preserves existing-record and incomplete-package errors", async (t) => {
  const { path: root } = await makeTestDirectory(undefined, '.pack-icon-existing-errors-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const manifest = createPackIconCollectionManifestV2("existing-error-icons", "1.0.0");
  const draft = {
    manifest,
    manifestYaml: stringifyPackManifestYamlForFormat(manifest, sha256),
    files: [
      { path: "icons/original.png", bytes: new Uint8Array(Buffer.from("offline icon bytes")) },
      {
        path: "validation/icons.txt",
        bytes: new Uint8Array(Buffer.from("offline icon validation evidence")),
      },
    ],
  };
  const contentHash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(draft.manifestYaml),
    manifest.files,
    sha256,
  );
  const library = new PackLibraryStore(root);
  await library.acceptIconCollection(
    draft,
    contentHash,
    "local-author",
    "2026-12-08T00:00:00.000Z",
  );
  const key = sha256(new TextEncoder().encode(JSON.stringify([manifest.identity.packId, manifest.identity.version])));
  const recordPath = path.join(root, "pack-library", "records", `${key}.json`);
  const record = JSON.parse(await fs.readFile(recordPath, "utf8"));
  record.contentHash = "f".repeat(64);
  await fs.writeFile(recordPath, JSON.stringify(record));
  await assert.rejects(
    library.acceptIconCollection(
      draft,
      contentHash,
      "local-author",
      "2026-12-08T00:00:00.000Z",
    ),
    /A different Pack version is already accepted/u,
  );

  await fs.rm(recordPath);
  await fs.writeFile(
    path.join(root, "pack-library", "packages", key, "icons", "original.png"),
    Buffer.alloc(draft.files[0]!.bytes.byteLength, 1),
  );
  await assert.rejects(
    library.acceptIconCollection(
      draft,
      contentHash,
      "local-author",
      "2026-12-08T00:00:00.000Z",
    ),
    /An incomplete icon Pack package already uses this version/u,
  );
});

async function makeExecutableFixture(): Promise<{
  snapshot: PackWorkspaceSnapshotV1;
  sourceDraft: PackDraftPackageV1;
  builtSnapshot: PackWorkspaceSnapshotV1;
  builtDraft: PackDraftPackageV1;
  executableDraft: PackDraftPackageV1;
}> {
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
      mimeType: receipt.representation === "screenshot" ? "image/png"
        : "application/json",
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
        candidate.selectedEvidenceIds = receipts.map((receipt) => receipt.evidenceId);
        candidate.components[0]!.evidenceIds = receipts.map((receipt) => receipt.evidenceId);
        return candidate;
      },
    },
    evidenceReader: {
      async read(receipt) {
        const material = evidence.get(receipt.evidenceId);
        if (!material) throw new Error("Unselected evidence was requested.");
        return material;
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
  assert.equal(snapshot.request?.status, "completed");
  await creator.saveDraft(makeBinding(snapshot));
  assert.ok(draftPackage);
  const sourceDraft = draftPackage;

  const compiler = new PackBuildService({
    resolveDirectory: "C:\\pack-library-test",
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
  assert.equal(built.result.status, "succeeded");
  const builtSnapshot: PackWorkspaceSnapshotV1 = {
    ...snapshot,
    revision: snapshot.revision + 1,
    build: built.result,
  };

  // These synthetic check outputs exercise library storage only; they do not prove capture fidelity or runtime isolation.
  const validationService = new PackCreatorService(builtSnapshot, {
    model: {
      isModelAvailable: () => false,
      async generatePackCandidate() { throw new Error("Not used."); },
    },
    evidenceReader: { async read() { throw new Error("Not used."); } },
    store,
    acceptanceChecks: {
      async runFidelity(draft) {
        const profileIds = draft.manifest.compatibility.renderProfiles.map((profile) => profile.profileId);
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
  const validatedSnapshot = await validationService.validateCandidate(makeBinding(builtSnapshot));
  await validationService.saveDraft(makeBinding(validatedSnapshot));
  const executableDraft = draftPackage!;
  return {
    snapshot,
    sourceDraft,
    builtSnapshot,
    builtDraft: built.draftPackage,
    executableDraft,
  };
}

test("new isolation evidence requires split sandboxing and reads legacy sandboxed reports", async () => {
  const { builtSnapshot, builtDraft, executableDraft } = await makeExecutableFixture();
  let saved: PackDraftPackageV1 | undefined;
  const store = {
    async saveDraft(_snapshot: PackWorkspaceSnapshotV1, draft: PackDraftPackageV1) {
      saved = draft;
    },
  } as unknown as PackStore;
  const creator = new PackCreatorService(builtSnapshot, {
    model: {
      isModelAvailable: () => false,
      async generatePackCandidate() { throw new Error("Not used."); },
    },
    evidenceReader: { async read() { throw new Error("Not used."); } },
    store,
    acceptanceChecks: {
      async runIsolation() {
        return {
          status: "passing",
          reason: null,
          evidence: [{
            label: "legacy-isolation-result",
            mime: "text/plain",
            bytes: new TextEncoder().encode("Synthetic evidence."),
          }],
          effectiveMode: "sandboxed",
        };
      },
    },
  }, builtDraft);
  const validated = await creator.validateCandidate(makeBinding(builtSnapshot));
  await creator.saveDraft(makeBinding(validated));
  const isolationReport = JSON.parse(new TextDecoder().decode(
    saved!.files.find((file) => file.path === "checks/isolation.json")!.bytes,
  )) as { effectiveMode: string | null; status: string };
  assert.equal(isolationReport.status, "blocked");
  assert.equal(isolationReport.effectiveMode, null);

  const legacy = structuredClone(executableDraft);
  const legacyReport = legacy.files.find((file) => file.path === "checks/isolation.json")!;
  const legacyArtifact = JSON.parse(new TextDecoder().decode(legacyReport.bytes)) as { effectiveMode: string };
  legacyArtifact.effectiveMode = "sandboxed";
  legacyReport.bytes = new TextEncoder().encode(JSON.stringify(legacyArtifact));
  const legacyRecord = legacy.manifest.files.find((file) => file.path === legacyReport.path)!;
  legacyRecord.byteCount = legacyReport.bytes.byteLength;
  legacyRecord.sha256 = sha256(legacyReport.bytes);
  legacy.manifestYaml = stringifyPackManifestYaml(legacy.manifest, sha256);
  const parsed = validatePackPackageBytes(
    new TextEncoder().encode(legacy.manifestYaml),
    legacy.files.map((file) => ({ ...file, kind: "file" as const })),
    sha256,
  );
  assert.equal(parsed.manifest.validation.find((record) => record.check === "isolation")?.status, "passing");
});

function withPackVersion(draft: PackDraftPackageV1, version: string): PackDraftPackageV1 {
  const manifest = structuredClone(draft.manifest);
  manifest.identity.version = version;
  const consumerPath = manifest.consumerManifestPath;
  const files = draft.files.map((file) => ({ ...file, bytes: new Uint8Array(file.bytes) }));
  if (consumerPath) {
    const file = files.find((item) => item.path === consumerPath);
    const record = manifest.files.find((item) => item.path === consumerPath);
    if (!file || !record) throw new Error("Consumer manifest fixture is missing.");
    const consumer = JSON.parse(new TextDecoder().decode(file.bytes));
    consumer.packVersion = version;
    file.bytes = new TextEncoder().encode(JSON.stringify(consumer, null, 2));
    record.byteCount = file.bytes.byteLength;
    record.sha256 = sha256(file.bytes);
  }
  return {
    ...draft,
    manifest,
    manifestYaml: stringifyPackManifestYaml(manifest, sha256),
    files,
  };
}

function packageHash(draft: PackDraftPackageV1): string {
  return computePackContentHash(new TextEncoder().encode(draft.manifestYaml), draft.manifest.files, sha256);
}

function portableRecord(draft: PackDraftPackageV1) {
  const contentHash = packageHash(draft);
  return {
    schemaVersion: 1,
    packId: draft.manifest.identity.packId,
    version: draft.manifest.identity.version,
    contentHash,
    inspectedValidationHashes: draft.manifest.validation.map((validation) => ({
      validationId: validation.validationId,
      sha256: sha256(new TextEncoder().encode(JSON.stringify(validation))),
    })),
  };
}

function makeZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localRecords: Buffer[] = [];
  const centralRecords: Buffer[] = [];
  let localOffset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const compressed = entry.data.length ? deflateRawSync(entry.data) : Buffer.alloc(0);
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30 + name.length + compressed.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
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
    central.writeUInt16LE(8, 10);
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

function exchangeZip(draft: PackDraftPackageV1, extras: Array<{ name: string; data: Buffer }> = []): Buffer {
  return makeZip([
    { name: "library-record.json", data: Buffer.from(JSON.stringify(portableRecord(draft))) },
    { name: "package/manifest.yaml", data: Buffer.from(draft.manifestYaml) },
    ...draft.files.map((file) => ({ name: `package/${file.path}`, data: Buffer.from(file.bytes) })),
    ...extras,
  ]);
}

test("Pack import rejects unsafe ZIP paths, tampered bytes, and missing exact dependencies", async (t) => {
  const { executableDraft } = await makeExecutableFixture();
  const { path: root } = await makeTestDirectory(undefined, '.pack-import-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const unsafe = path.join(root, "unsafe.zip");
  await fs.writeFile(unsafe, exchangeZip(executableDraft, [
    { name: "../outside.txt", data: Buffer.from("unsafe") },
  ]));
  await assert.rejects(inspectPackImportZip(unsafe), /unsafe|traversal/i);

  const tamperedDraft = structuredClone(executableDraft);
  tamperedDraft.files[0]!.bytes = new Uint8Array([...tamperedDraft.files[0]!.bytes, 1]);
  const tampered = path.join(root, "tampered.zip");
  await fs.writeFile(tampered, exchangeZip(executableDraft).subarray());
  const tamperedInspection = await inspectPackImportZip(tampered);
  tamperedInspection.draft.files[0]!.bytes = tamperedDraft.files[0]!.bytes;
  await assert.rejects(new PackLibraryStore(root).importPortable(
    tamperedInspection.portableRecord,
    tamperedInspection.draft,
  ), /changed|inventory|mismatch/i);

  const iconManifest = createPackIconCollectionManifestV2("missing-icons", "1.0.0");
  const iconPackage = {
    manifest: iconManifest,
    manifestYaml: stringifyPackManifestYamlForFormat(iconManifest, sha256),
    files: [
      { path: "icons/original.png", bytes: new Uint8Array(Buffer.from("offline icon bytes")) },
      { path: "validation/icons.txt", bytes: new Uint8Array(Buffer.from("offline icon validation evidence")) },
    ],
  };
  const dependencyLibrary = new PackLibraryStore(path.join(root, "dependencies"));
  const dependencyHash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(iconPackage.manifestYaml), iconManifest.files, sha256);
  const dependencyRecord = await dependencyLibrary.acceptIconCollection(
    iconPackage, dependencyHash, "local-author", "2026-01-01T00:00:00.000Z");
  const dependencyDraft = {
    ...structuredClone(executableDraft),
    manifest: {
      ...structuredClone(executableDraft.manifest),
      status: "draft" as const,
      blockedReasons: ["Resolve dependencies."],
      dependencies: [{
        packId: dependencyRecord.packId,
        version: dependencyRecord.version,
        contentHash: dependencyRecord.contentHash,
      }],
    },
  };
  dependencyDraft.manifestYaml = stringifyPackManifestYaml(dependencyDraft.manifest, sha256);
  const bundled = await dependencyLibrary.materializeComponentPackDependencies(dependencyDraft);
  await assert.rejects(new PackLibraryStore(root).importPortable(
    portableRecord(bundled),
    bundled,
  ), /Pack|dependenc/i);
});

test("Pack import is idempotent, rejects conflicts, and removes a failed commit", async (t) => {
  const { executableDraft } = await makeExecutableFixture();
  const { path: root } = await makeTestDirectory(undefined, '.pack-import-atomic-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const fileSystem = new MemoryFileSystem();
  const library = new PackLibraryStore(root, fileSystem);
  const record = portableRecord(executableDraft);
  assert.equal((await library.importPortable(record, executableDraft)).kind, "imported");
  assert.equal((await library.importPortable(record, executableDraft)).kind, "already-installed");
  assert.equal((await library.listRecords()).length, 1);

  const changed = structuredClone(executableDraft);
  changed.manifest.identity.name = "Different display name";
  changed.manifestYaml = stringifyPackManifestYamlForFormat(changed.manifest, sha256);
  await assert.rejects(library.importPortable(portableRecord(changed), changed), /different Pack version/i);

  const cleanFs = new MemoryFileSystem();
  cleanFs.failNextRecordRename = true;
  const failedLibrary = new PackLibraryStore(path.join(root, "failed"), cleanFs);
  await assert.rejects(failedLibrary.importPortable(record, executableDraft), /record replacement failure/i);
  assert.deepEqual(await failedLibrary.listRecords(), []);
});

test("deletes an accepted Pack package and record and rejects paths outside storage", async (t) => {
  const { executableDraft } = await makeExecutableFixture();
  const { path: root } = await makeTestDirectory(undefined, '.pack-library-delete-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const library = new PackLibraryStore(root);
  const record = await library.accept(
    executableDraft,
    packageHash(executableDraft),
    "local-author",
    "2026-01-01T00:00:00.000Z",
  );
  assert.equal(await library.delete(record.packId), 1);
  assert.equal((await library.listRecords()).length, 0);
  assert.equal(await library.load(record.packId, record.version), null);
  await assert.rejects((library as unknown as {
    removeInside(root: string, target: string, directory: boolean): Promise<void>;
  }).removeInside(path.join(root, "pack-library"), path.join(root, "outside"), true),
  /outside its root/u);
});

test("resolves exact icon dependency pins and bundles only used icons", async (t) => {
  const { path: root } = await makeTestDirectory(undefined, '.pack-dependencies-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const library = new PackLibraryStore(root);
  const iconManifest = createPackIconCollectionManifestV2("azure-icons", "1.2.3");
  const iconBytes = Buffer.from("offline icon bytes");
  const validationBytes = Buffer.from("offline icon validation evidence");
  const iconPackage = {
    manifest: iconManifest,
    manifestYaml: stringifyPackManifestYamlForFormat(iconManifest, sha256),
    files: [
      { path: "icons/original.png", bytes: new Uint8Array(iconBytes) },
      { path: "validation/icons.txt", bytes: new Uint8Array(validationBytes) },
    ],
  };
  const iconInspection = await import("../src/shared/pack-validation.js")
    .then((module) => module.computePackContentHashV2IconCollection(
      new TextEncoder().encode(iconPackage.manifestYaml), iconManifest.files, sha256));
  const iconRecord = await library.acceptIconCollection(
    iconPackage, iconInspection, "local-author", "2026-11-27T00:00:00.000Z");
  const { executableDraft } = await makeExecutableFixture();
  const candidate = executableDraft.manifest.components[0]!;
  const manifest = {
    ...executableDraft.manifest,
    status: "draft" as const,
    blockedReasons: ["Resolve the pinned dependency inventory."],
    dependencies: [{
      packId: iconRecord.packId,
      version: iconRecord.version,
      contentHash: iconRecord.contentHash,
    }],
    components: [{ ...candidate, dependencies: {
      ...candidate.dependencies,
      icons: [{ packId: iconRecord.packId, iconId: "icon-record" }],
    } }],
  };
  const draft: PackDraftPackageV1 = {
    ...executableDraft,
    manifest: manifest as PackDraftPackageV1["manifest"],
    manifestYaml: stringifyPackManifestYaml(manifest as PackDraftPackageV1["manifest"], sha256),
  };
  const bundled = await library.materializeComponentPackDependencies(draft);
  assert.equal(bundled.manifest.dependencies[0]!.contentHash, iconRecord.contentHash);
  assert.equal(bundled.manifest.bundledDependencyIcons.length, 1);
  assert.equal(bundled.manifest.bundledDependencyIcons[0]!.packId, iconRecord.packId);
  assert.equal(bundled.manifest.bundledDependencyIcons[0]!.iconId, "icon-record");
  assert.match(bundled.manifest.consumerManifestPath!, /consumer\/manifest\.json/u);
  const consumer = JSON.parse(new TextDecoder().decode(
    bundled.files.find((file) => file.path === "consumer/manifest.json")!.bytes));
  assert.equal(consumer.dependencyIcons.length, 1);
  assert.equal(consumer.componentIconUsage.length, 1);
  assert.equal(bundled.manifest.validation.some((record) => record.status === "passing"), false);
  const dependencyReceipt = bundled.manifest.references.find((receipt) =>
    receipt.provenance?.kind === "accepted-pack");
  assert.equal(dependencyReceipt?.capturedAt, "2026-11-06T00:00:00Z");
  assert.deepEqual(await library.listDependents(iconRecord.packId), []);

  // Format 3 Component Pack with a transformed dependency icon (icon.filePath !== icon.originalFilePath)
  // must validate without failing assets.evidenceId, while unbundled transformed assets still fail.
  const {
    computePackIconCollectionValidationBindingV2,
    validatePackManifestForFormat,
  } = await import("../src/shared/pack-validation.js");
  const { transformSafeSvgIds } = await import("../src/main/safe-media.js");
  const originalSvg = Buffer.from("<svg viewBox=\"0 0 16 16\"><path id=\"shape\" d=\"M0 0\"/></svg>");
  const svgAssetId = iconManifest.assets[0]!.assetId;
  const transformedSvg = Buffer.from(transformSafeSvgIds(
    originalSvg,
    `icon-${sha256(new TextEncoder().encode(svgAssetId)).slice(0, 16)}`,
  ));
  const svgBase = {
    ...iconManifest,
    identity: { ...iconManifest.identity, packId: "azure-svg-icons", version: "1.0.0" },
    files: [
      { path: "icons/original.svg", role: "icon-original" as const, mime: "image/svg+xml" as const, byteCount: originalSvg.byteLength, sha256: sha256(originalSvg) },
      { path: "icons/transformed.svg", role: "icon-transformed" as const, mime: "image/svg+xml" as const, byteCount: transformedSvg.byteLength, sha256: sha256(transformedSvg) },
      { path: "validation/icons.txt", role: "test-evidence" as const, mime: "text/plain" as const, byteCount: validationBytes.byteLength, sha256: sha256(validationBytes) },
    ],
    references: [{
      ...iconManifest.references[0]!,
      evidenceId: "evidence-svg-icon-1",
      filePath: "icons/original.svg",
      byteCount: originalSvg.byteLength,
      sha256: sha256(originalSvg),
    }],
    assets: [{
      ...iconManifest.assets[0]!,
      filePath: "icons/transformed.svg",
      evidenceId: "evidence-svg-icon-1",
    }],
  };
  const svgInput = computePackIconCollectionValidationBindingV2(svgBase, sha256);
  const svgIconManifest = {
    ...svgBase,
    validation: svgBase.validation.map((record) => ({
      ...record,
      evidencePaths: record.evidencePaths.map((entry) =>
        entry === "icons/original.png" ? "icons/original.svg" : entry),
      input: svgInput,
    })),
  };
  const svgIconPackage = {
    manifest: svgIconManifest,
    manifestYaml: stringifyPackManifestYamlForFormat(svgIconManifest, sha256),
    files: [
      { path: "icons/original.svg", bytes: new Uint8Array(originalSvg) },
      { path: "icons/transformed.svg", bytes: new Uint8Array(transformedSvg) },
      { path: "validation/icons.txt", bytes: new Uint8Array(validationBytes) },
    ],
  };
  const svgInspection = await import("../src/shared/pack-validation.js")
    .then((module) => module.computePackContentHashV2IconCollection(
      new TextEncoder().encode(svgIconPackage.manifestYaml), svgIconManifest.files, sha256));
  const svgIconRecord = await library.acceptIconCollection(
    svgIconPackage, svgInspection, "local-author", "2026-11-27T00:00:00.000Z");
  const format3DraftManifest = {
    ...executableDraft.manifest,
    schemaVersion: 3 as const,
    kind: "component-pack" as const,
    status: "draft" as const,
    blockedReasons: ["Resolve the pinned dependency inventory."],
    files: executableDraft.manifest.files.filter((file) => file.role !== "capture"),
    references: [],
    dependencies: [{
      packId: svgIconRecord.packId,
      version: svgIconRecord.version,
      contentHash: svgIconRecord.contentHash,
    }],
    components: [{
      ...candidate,
      evidenceIds: [],
      dependencies: {
        ...candidate.dependencies,
        icons: [{ packId: svgIconRecord.packId, iconId: "icon-record" }],
      },
    }],
  };
  const format3Draft: PackDraftPackageV1 = {
    manifest: format3DraftManifest as PackDraftPackageV1["manifest"],
    manifestYaml: stringifyPackManifestYamlForFormat(format3DraftManifest as PackDraftPackageV1["manifest"], sha256),
    files: executableDraft.files.filter((file) => !file.path.startsWith("evidence/")),
  };
  const bundledFormat3 = await library.materializeComponentPackDependencies(format3Draft);
  assert.equal(bundledFormat3.manifest.bundledDependencyIcons.length, 1);
  assert.notEqual(
    bundledFormat3.manifest.bundledDependencyIcons[0]!.filePath,
    bundledFormat3.manifest.bundledDependencyIcons[0]!.originalFilePath,
  );
  assert.throws(
    () => validatePackManifestForFormat({
      ...bundledFormat3.manifest,
      bundledDependencyIcons: [],
    }, sha256),
    /assets\.evidenceId: An asset receipt is required\./u,
  );
  await assert.rejects(
    library.resolveDependencyPins([{
      ...bundled.manifest.dependencies[0]!,
      contentHash: "0".repeat(64),
    }]),
    /changed content/u,
  );
  await assert.rejects(
    library.materializeComponentPackDependencies({
      ...draft,
      manifest: {
        ...draft.manifest,
        components: draft.manifest.components.map((component) => ({
          ...component,
          dependencies: {
            ...component.dependencies,
            icons: [{ packId: iconRecord.packId, iconId: "removed-icon" }],
          },
        })),
      } as PackDraftPackageV1["manifest"],
    }),
    /missing from the pinned inventory/u,
  );
  const dependentRecord = {
    schemaVersion: 1 as const,
    status: "accepted" as const,
    packId: bundled.manifest.identity.packId,
    version: bundled.manifest.identity.version,
    contentHash: packageHash(bundled),
    packageLocator: "",
    acceptance: {
      actor: "local-author" as const,
      authorId: "local-author",
      acceptedAt: "2026-11-27T01:00:00.000Z",
      contentHash: packageHash(bundled),
    },
    inspectedValidationHashes: [{ validationId: "validation-schema", sha256: "a".repeat(64) }],
  };
  const dependentKey = sha256(new TextEncoder().encode(JSON.stringify([
    dependentRecord.packId, dependentRecord.version,
  ])));
  dependentRecord.packageLocator = `pack-${dependentKey.slice(0, 48)}`;
  const libraryRoot = path.join(root, "pack-library");
  await fs.mkdir(path.join(libraryRoot, "records"), { recursive: true });
  await fs.mkdir(path.join(libraryRoot, "packages", dependentKey), { recursive: true });
  await fs.writeFile(
    path.join(libraryRoot, "records", `${dependentKey}.json`),
    JSON.stringify(dependentRecord),
  );
  await fs.writeFile(
    path.join(libraryRoot, "packages", dependentKey, "manifest.yaml"),
    bundled.manifestYaml,
  );
  assert.deepEqual(await library.listDependents(iconRecord.packId),
    [{
      packId: dependentRecord.packId,
      version: dependentRecord.version,
      dependencyVersion: iconRecord.version,
    }]);
  await assert.rejects(library.delete(iconRecord.packId), /depend on it/u);
  const originalLoader = library.loadIconCollection.bind(library);
  await library.resolveDependencyPins(bundled.manifest.dependencies);
  (library as unknown as { loadIconCollection: typeof library.loadIconCollection })
    .loadIconCollection = async () => { throw new Error("cache missed"); };
  assert.equal((await library.resolveDependencyPins(bundled.manifest.dependencies)).length, 1);
  (library as unknown as { loadIconCollection: typeof library.loadIconCollection })
    .loadIconCollection = originalLoader;
  (library as unknown as { loadIconCollection: typeof library.loadIconCollection })
    .loadIconCollection = async () => { throw new Error("listing loaded package files"); };
  assert.equal((await library.listDependencyChoices("Azure"))[0]?.packId, iconRecord.packId);
  (library as unknown as { loadIconCollection: typeof library.loadIconCollection })
    .loadIconCollection = originalLoader;
  const originalComponentLoader = library.load.bind(library);
  (library as unknown as { load: typeof library.load })
    .load = async () => { throw new Error("dependent listing loaded package files"); };
  assert.equal((await library.listDependents(iconRecord.packId))[0]?.packId,
    dependentRecord.packId);
  (library as unknown as { load: typeof library.load }).load = originalComponentLoader;
});

test("component dependency retries replace stale materialized source bytes", async (t) => {
  const { path: root } = await makeTestDirectory(undefined, '.component-dependency-retry-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const library = new PackLibraryStore(root);
  const dependency = await makeExecutableFixture();
  const dependencyRecord = await library.accept(
    dependency.executableDraft,
    packageHash(dependency.executableDraft),
    "local-author",
    "2026-12-11T00:00:00.000Z",
  );
  const dependent = await makeExecutableFixture();
  const manifest = {
    ...dependent.executableDraft.manifest,
    status: "draft" as const,
    blockedReasons: ["Resolve component dependencies."],
    dependencies: [{
      packId: dependencyRecord.packId,
      version: dependencyRecord.version,
      contentHash: dependencyRecord.contentHash,
      kind: "components" as const,
    }],
  };
  const draft = {
    ...dependent.executableDraft,
    manifest,
    manifestYaml: stringifyPackManifestYaml(manifest, sha256),
  } as PackDraftPackageV1;
  const first = await library.materializeComponentPackDependencies(draft);
  const firstConsumer = JSON.parse(new TextDecoder().decode(
    first.files.find((file) => file.path === "consumer/manifest.json")!.bytes));
  const dependencySource = firstConsumer.dependencyComponents[0];
  assert.ok(dependencySource);
  assert.ok(first.files.some((file) => file.path === dependencySource.sourcePath));

  const failedBuildRetry = structuredClone(first);
  const stale = failedBuildRetry.files.find((file) => file.path === dependencySource.sourcePath)!;
  stale.bytes = new TextEncoder().encode("stale failed-build output");
  failedBuildRetry.manifest.status = "draft";
  failedBuildRetry.manifest.blockedReasons = ["Retry failed build."];
  failedBuildRetry.manifestYaml = stringifyPackManifestYaml(
    failedBuildRetry.manifest, sha256,
  );
  const second = await library.materializeComponentPackDependencies(failedBuildRetry);
  const acceptedSource = dependency.executableDraft.files.find((file) =>
    file.path === dependencySource.sourcePath.replace(
      `dependencies/${dependencyRecord.packId}/`, "",
    ))!;
  assert.deepEqual(
    second.files.find((file) => file.path === dependencySource.sourcePath)!.bytes,
    acceptedSource.bytes,
  );
  const secondConsumer = JSON.parse(new TextDecoder().decode(
    second.files.find((file) => file.path === "consumer/manifest.json")!.bytes));
  assert.ok(second.files.some((file) =>
    file.path === secondConsumer.dependencyComponents[0].sourcePath));
});

test("Project Pack inspection loads and verifies the exact accepted icon version", async (t) => {
  const { path: root } = await makeTestDirectory(undefined, '.project-pack-inspect-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const library = new PackLibraryStore(root);
  const iconManifest = createPackIconCollectionManifestV2("project-icons", "1.0.0");
  const iconPackage = {
    manifest: iconManifest,
    manifestYaml: stringifyPackManifestYamlForFormat(iconManifest, sha256),
    files: [
      { path: "icons/original.png", bytes: new Uint8Array(Buffer.from("offline icon bytes")) },
      {
        path: "validation/icons.txt",
        bytes: new Uint8Array(Buffer.from("offline icon validation evidence"))
      }
    ]
  };
  const contentHash = (await import("../src/shared/pack-validation.js"))
    .computePackContentHashV2IconCollection(
      new TextEncoder().encode(iconPackage.manifestYaml),
      iconManifest.files,
      sha256
    );
  const record = await library.acceptIconCollection(
    iconPackage,
    contentHash,
    "local-author",
    "2026-12-01T00:00:00.000Z"
  );
  assert.deepEqual(await library.inspectProjectDependency({
    packId: record.packId,
    version: record.version,
    contentHash: record.contentHash
  }), {
    dependency: {
      packId: record.packId,
      version: record.version,
      contentHash: record.contentHash
    },
    status: "available",
    name: iconManifest.identity.name,
    kind: "icons",
    reason: null
  });
  assert.equal((await library.inspectProjectDependency({
    packId: record.packId,
    version: record.version,
    contentHash: "f".repeat(64)
  })).status, "hash-mismatch");
  assert.equal((await library.inspectProjectDependency({
    packId: record.packId,
    version: "9.0.0",
    contentHash: record.contentHash
  })).status, "missing");

  const packageDirectory = path.join(
    root,
    "pack-library",
    "packages",
    sha256(new TextEncoder().encode(JSON.stringify([record.packId, record.version])))
  );
  await fs.writeFile(path.join(packageDirectory, "manifest.yaml"), "schemaVersion: 99\n");
  const invalid = await library.inspectProjectDependency({
    packId: record.packId,
    version: record.version,
    contentHash: record.contentHash
  });
  assert.equal(invalid.status, "invalid");
  assert.match(invalid.reason ?? "", /Unsupported Pack format version/u);
});

test("Project Pack inspection verifies the accepted Component Pack path", async (t) => {
  const { path: root } = await makeTestDirectory(undefined, '.project-component-inspect-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const { executableDraft } = await makeExecutableFixture();
  const library = new PackLibraryStore(root);
  const record = await library.accept(
    executableDraft,
    packageHash(executableDraft),
    "local-author",
    "2026-12-01T00:00:00.000Z"
  );
  const inspected = await library.inspectProjectDependency({
    packId: record.packId,
    version: record.version,
    contentHash: record.contentHash
  });
  assert.equal(inspected.status, "available");
  assert.equal(inspected.kind, "components");
  assert.equal(inspected.name, executableDraft.manifest.identity.name);
});

test("accepted Pack reference choices include Icon Packs and Component Packs", async (t) => {
    const { path: root } = await makeTestDirectory(undefined, '.pack-reference-choices-');
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const library = new PackLibraryStore(root);
    const iconManifest = createPackIconCollectionManifestV2("shared-icons", "1.0.0");
    const iconDraft = {
      manifest: iconManifest,
      manifestYaml: stringifyPackManifestYamlForFormat(iconManifest, sha256),
      files: [
        { path: "icons/original.png", bytes: new Uint8Array(Buffer.from("offline icon bytes")) },
        {
          path: "validation/icons.txt",
          bytes: new Uint8Array(Buffer.from("offline icon validation evidence")),
        },
      ],
    };
    await library.acceptIconCollection(
      iconDraft,
      computePackContentHashV2IconCollection(
        new TextEncoder().encode(iconDraft.manifestYaml),
        iconManifest.files,
        sha256,
      ),
      "local-author",
      "2026-12-01T00:00:00.000Z",
    );
    const { executableDraft } = await makeExecutableFixture();
    await library.accept(
      executableDraft,
      packageHash(executableDraft),
      "local-author",
      "2026-12-01T00:00:00.000Z",
    );

    const choices = await library.listAcceptedPackReferences("");
    assert.ok(choices.some((choice) =>
      choice.packId === iconManifest.identity.packId &&
      choice.kind === "icon-collection" &&
      choice.itemCount === iconManifest.assets.length));
    assert.ok(choices.some((choice) =>
      choice.packId === executableDraft.manifest.identity.packId &&
      choice.kind === "component-pack" &&
      choice.itemCount === executableDraft.manifest.components.length));
    assert.deepEqual(
      await library.listDependencyChoices(""),
      choices.map((choice) => ({
        packId: choice.packId,
        version: choice.version,
        contentHash: choice.contentHash,
        name: choice.name,
        iconCount: choice.itemCount,
        kind: choice.kind === "icon-collection" ? "icons" : "components",
      })),
    );
});

test("accepted Pack metadata reads are cached by exact version and content hash", async (t) => {
    const { path: root } = await makeTestDirectory(undefined, '.pack-metadata-cache-');
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const memory = new MemoryFileSystem();
    const library = new PackLibraryStore(root, memory);
    const manifest = createPackIconCollectionManifestV2("cached-icons", "1.0.0");
    const draft = {
      manifest,
      manifestYaml: stringifyPackManifestYamlForFormat(manifest, sha256),
      files: [
        { path: "icons/original.png", bytes: new Uint8Array(Buffer.from("offline icon bytes")) },
        {
          path: "validation/icons.txt",
          bytes: new Uint8Array(Buffer.from("offline icon validation evidence")),
        },
      ],
    };
    await library.acceptIconCollection(
      draft,
      computePackContentHashV2IconCollection(
        new TextEncoder().encode(draft.manifestYaml),
        manifest.files,
        sha256,
      ),
      "local-author",
      "2026-12-01T00:00:00.000Z",
    );
    memory.readCounts.clear();

    await library.listAcceptedPackReferences("");
    await library.listDependencyChoices("");
    await library.listMetadata();
    await library.listAcceptedPackReferences("cached");
    await library.listDependencyChoices("cached");
    await library.listMetadata();

    const manifestReads = [...memory.readCounts.entries()].filter(([file]) =>
      file.endsWith(`${path.sep}manifest.yaml`));
    const previewReads = [...memory.readCounts.entries()].filter(([file]) =>
      file.endsWith(`${path.sep}icons${path.sep}original.png`));
    assert.equal(manifestReads.reduce((sum, [, count]) => sum + count, 0), 1);
    assert.equal(previewReads.reduce((sum, [, count]) => sum + count, 0), 1);
});

test("saves incomplete fidelity results without installing them", async (t) => {
  const { builtSnapshot, builtDraft, executableDraft } = await makeExecutableFixture();
  const { path: root } = await makeTestDirectory(undefined, '.pack-library-test-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const library = new PackLibraryStore(root);
  const prior = await library.accept(executableDraft, packageHash(executableDraft), "local-author", "2026-01-01T00:00:00.000Z");
  const priorPackage = await library.load(prior.packId, prior.version);
  const store = new PackStore(root);
  await store.saveDraft(builtSnapshot, builtDraft, {
    workspaceRevision: 0, candidateId: null, candidateRevision: null, candidateHash: null,
  });

  const checkDraft = async (fidelityStatus: string) => {
    const saved = await store.loadWorkspace(builtSnapshot.workspaceId);
    assert.ok(saved?.draftPackage);
    assert.equal(saved.draftPackage.manifest.validation.find((result) => result.check === "fidelity")?.status, fidelityStatus);
    if (fidelityStatus === "passing") {
      for (const result of saved.draftPackage.manifest.validation) {
        if (result.check !== "fidelity") assert.equal(result.status, "passing", result.check);
      }
    }
    const nextVersion = withPackVersion(saved.draftPackage, "0.1.1");
    await assert.rejects(
      library.accept(nextVersion, packageHash(nextVersion), "local-author", "2026-01-02T00:00:00.000Z"),
      /draft cannot enter the accepted library/i,
    );
    assert.equal(await library.load(prior.packId, "0.1.1"), null);
    assert.deepEqual(await library.listRecords(), [prior]);
    assert.deepEqual(await library.load(prior.packId, prior.version), priorPackage);
  };
  await checkDraft("not-run");

  let fidelityStatus: "passing" | "blocked" | "not-run" = "passing";
  const imageReceipt = builtSnapshot.selectedEvidence.find((receipt) =>
    receipt.representation === "screenshot")!;
  const image = new Uint8Array(imageReceipt.byteCount);
  const creator = new PackCreatorService(builtSnapshot, {
    model: { isModelAvailable: () => false, async generatePackCandidate() { throw new Error("Not used."); } },
    evidenceReader: { async read() { throw new Error("Not used."); } },
    store,
    acceptanceChecks: {
      async runFidelity(draft) {
        const profileIds = draft.manifest.compatibility.renderProfiles.map((profile) => profile.profileId);
        return {
          status: fidelityStatus,
          reason: fidelityStatus === "passing" ? null : "Fidelity evidence is incomplete.",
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
            label: "storage-test-isolation",
            mime: "text/plain",
            bytes: new TextEncoder().encode("Synthetic storage-test evidence."),
          }],
          effectiveMode: "split-sandboxed",
        };
      },
    },
  }, builtDraft);
  const validated = await creator.validateCandidate(makeBinding(builtSnapshot));
  await creator.saveDraft(makeBinding(validated));
  fidelityStatus = "blocked";
  const fidelityBlocked = await creator.validateCandidate(makeBinding(validated));
  await creator.saveDraft(makeBinding(fidelityBlocked));
  await checkDraft("blocked");
  fidelityStatus = "not-run";
  const fidelityNotRun = await creator.validateCandidate(makeBinding(fidelityBlocked));
  await creator.saveDraft(makeBinding(fidelityNotRun));
  await checkDraft("not-run");
});

test("interrupted file writes leave prior acceptance intact and allow a verified retry", async (t) => {
  const { executableDraft } = await makeExecutableFixture();
  const { path: root } = await makeTestDirectory(undefined, '.pack-library-test-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  let failure: "package" | "record" | "rename" | "collision" | null = null;
  let collisionPath = "";
  const fileSystem: PackLibraryFileSystem = {
    mkdir: (directory, options) => fs.mkdir(directory, options),
    readdir: (directory) => fs.readdir(directory, { withFileTypes: true }),
    lstat: (file) => fs.lstat(file),
    readFile: (file) => fs.readFile(file),
    async writeFile(file, data, options) {
      if (failure === "collision" && file.includes(`${path.sep}records${path.sep}`) && file.endsWith(".tmp")) {
        failure = null;
        collisionPath = file;
        await fs.writeFile(file, "existing file", options);
        throw Object.assign(new Error("Record file already exists."), { code: "EEXIST" });
      }
      const interrupt = failure === "package" && file.includes(`${path.sep}staging${path.sep}`) ||
        failure === "record" && file.includes(`${path.sep}records${path.sep}`) && file.endsWith(".tmp");
      if (interrupt) {
        failure = null;
        await fs.writeFile(file, data.subarray(0, Math.max(1, Math.floor(data.byteLength / 2))), options);
        throw Object.assign(new Error("Interrupted write."), { code: "EIO" });
      }
      await fs.writeFile(file, data, options);
    },
    async rename(from, to) {
      if (failure === "rename" && path.dirname(to).endsWith(`${path.sep}records`)) {
        failure = null;
        throw Object.assign(new Error("Interrupted record rename."), { code: "EIO" });
      }
      await fs.rename(from, to);
    },
    unlink: (file) => fs.unlink(file),
    rm: (target, options) => fs.rm(target, options),
  };
  const library = new PackLibraryStore(root, fileSystem);
  const prior = await library.accept(executableDraft, packageHash(executableDraft), "local-author", "2026-01-01T00:00:00.000Z");
  const priorPackage = await library.load(prior.packId, prior.version);
  const records = path.join(root, "pack-library", "records");
  const priorFiles = await fs.readdir(records);
  for (const [index, interruption] of (["package", "record", "rename"] as const).entries()) {
    const next = withPackVersion(executableDraft, `0.1.${index + 1}`);
    failure = interruption;
    await assert.rejects(
      library.accept(next, packageHash(next), "local-author", "2026-01-02T00:00:00.000Z"),
      /Interrupted/i,
    );
    assert.equal(await library.load(prior.packId, next.manifest.identity.version), null);
    assert.deepEqual(await library.listRecords(), [prior]);
    assert.deepEqual(await fs.readdir(records), priorFiles);
    assert.deepEqual(await fs.readdir(path.join(root, "pack-library", "staging")), []);
    assert.deepEqual(await library.load(prior.packId, prior.version), priorPackage);
  }
  const collision = withPackVersion(executableDraft, "0.1.4");
  failure = "collision";
  await assert.rejects(
    library.accept(collision, packageHash(collision), "local-author", "2026-01-02T00:00:00.000Z"),
    /already exists/i,
  );
  assert.equal(await fs.readFile(collisionPath, "utf8"), "existing file");
  assert.equal(await library.load(prior.packId, "0.1.4"), null);
  assert.deepEqual(await library.listRecords(), [prior]);
  const retry = withPackVersion(executableDraft, "0.1.2");
  const accepted = await library.accept(retry, packageHash(retry), "local-author", "2026-01-03T00:00:00.000Z");
  assert.equal((await library.load(prior.packId, "0.1.2"))?.record.contentHash, accepted.contentHash);
  assert.deepEqual(await library.load(prior.packId, prior.version), priorPackage);
});

test("package promotion retries transient Windows lock errors and preserves other failures", async (t) => {
  const { executableDraft } = await makeExecutableFixture();
  const { path: root } = await makeTestDirectory(undefined, '.pack-library-rename-test-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  let packageRenameErrors: string[] = [];
  let packageRenameCalls = 0;
  const fileSystem: PackLibraryFileSystem = {
    mkdir: (directory, options) => fs.mkdir(directory, options),
    readdir: (directory) => fs.readdir(directory, { withFileTypes: true }),
    lstat: (file) => fs.lstat(file),
    readFile: (file) => fs.readFile(file),
    writeFile: async (file, data, options) => fs.writeFile(file, data, options),
    async rename(from, to) {
      if (path.dirname(to).endsWith(`${path.sep}pack-library${path.sep}packages`)) {
        packageRenameCalls++;
        const code = packageRenameErrors.shift();
        if (code) throw Object.assign(new Error(`Synthetic ${code}.`), { code });
      }
      await fs.rename(from, to);
    },
    unlink: (file) => fs.unlink(file),
    rm: (target, options) => fs.rm(target, options),
  };
  const library = new PackLibraryStore(root, fileSystem);

  packageRenameErrors = ["EPERM", "EACCES"];
  const recovered = await library.accept(
    executableDraft, packageHash(executableDraft), "local-author", "2026-01-01T00:00:00.000Z",
  );
  assert.equal(packageRenameCalls, 3);
  assert.equal((await library.load(recovered.packId, recovered.version))?.record.contentHash, recovered.contentHash);

  const next = withPackVersion(executableDraft, "0.1.1");
  packageRenameErrors = ["EIO"];
  await assert.rejects(
    library.accept(next, packageHash(next), "local-author", "2026-01-02T00:00:00.000Z"),
    /Synthetic EIO/u,
  );
  assert.equal(packageRenameCalls, 4);
});

test("rejects stale approval and changed same-version evidence bytes", async (t) => {
  const { executableDraft } = await makeExecutableFixture();
  const { path: root } = await makeTestDirectory(undefined, '.pack-library-test-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const library = new PackLibraryStore(root);
  const hash = packageHash(executableDraft);
  const prior = await library.accept(executableDraft, hash, "local-author", "2026-01-01T00:00:00.000Z");
  const priorPackage = await library.load(prior.packId, prior.version);
  const changed = structuredClone(executableDraft);
  const evidence = changed.files.find((file) => file.path.startsWith("checks/isolation/"))!;
  evidence.bytes = new TextEncoder().encode("Changed isolation evidence.");
  const evidenceInfo = changed.manifest.files.find((file) => file.path === evidence.path)!;
  evidenceInfo.byteCount = evidence.bytes.byteLength;
  evidenceInfo.sha256 = sha256(evidence.bytes);
  const report = changed.files.find((file) => file.path === "checks/isolation.json")!;
  const artifact = JSON.parse(new TextDecoder().decode(report.bytes));
  const reportEvidence = artifact.evidence.find((item: { path: string }) => item.path === evidence.path);
  reportEvidence.byteCount = evidenceInfo.byteCount;
  reportEvidence.sha256 = evidenceInfo.sha256;
  report.bytes = new TextEncoder().encode(JSON.stringify(artifact));
  const reportInfo = changed.manifest.files.find((file) => file.path === report.path)!;
  reportInfo.byteCount = report.bytes.byteLength;
  reportInfo.sha256 = sha256(report.bytes);
  changed.manifestYaml = stringifyPackManifestYaml(changed.manifest, sha256);
  const changedHash = packageHash(changed);
  assert.notEqual(changedHash, hash);
  validatePackPackageBytes(new TextEncoder().encode(changed.manifestYaml),
    changed.files.map((file) => ({ ...file, kind: "file" as const })), sha256);

  await assert.rejects(library.accept(changed, hash, "local-author", "2026-01-02T00:00:00.000Z"),
    /Pack changed before library acceptance/i);
  await assert.rejects(library.accept(changed, changedHash, "local-author", "2026-01-02T00:00:00.000Z"),
    /different Pack version is already accepted/i);
  assert.deepEqual(await library.listRecords(), [prior]);
  assert.deepEqual(await library.load(prior.packId, prior.version), priorPackage);
});

test("publishes the accepted record last and recovers a verified package after record-write failure", async () => {
  const { snapshot, sourceDraft, builtSnapshot, builtDraft, executableDraft: packageDraft } = await makeExecutableFixture();
  const workspaceStore = new PackStore("C:\\pack-draft-test-root", new MemoryFileSystem());
  await workspaceStore.saveDraft(snapshot, sourceDraft, {
    workspaceRevision: 0,
    candidateId: null,
    candidateRevision: null,
    candidateHash: null,
  });
  await workspaceStore.saveDraft(builtSnapshot, builtDraft, {
    workspaceRevision: snapshot.revision,
    candidateId: snapshot.candidate!.candidateId,
    candidateRevision: snapshot.candidate!.revision,
    candidateHash: snapshot.candidate!.contentHash,
  });
  const reloaded = await workspaceStore.loadWorkspace(snapshot.workspaceId);
  assert.equal(reloaded?.draftPackage?.manifest.build.status, "succeeded");
  assert.ok(reloaded?.draftPackage?.files.some((file) => file.path === "build/overview.js"));

  const contentHash = computePackContentHash(
    new TextEncoder().encode(packageDraft.manifestYaml),
    packageDraft.manifest.files,
    sha256,
  );
  const fileSystem = new MemoryFileSystem();
  const library = new PackLibraryStore("C:\\pack-library-test-root", fileSystem);
  assert.deepEqual(await library.listRecords(), []);
  fileSystem.failNextRecordRename = true;

  await assert.rejects(
    library.accept(packageDraft, contentHash, "local-author", "2026-01-01T00:00:00.000Z"),
    /synthetic record replacement failure/i,
  );
  assert.equal(await library.load("sample-pack", "0.1.0"), null);

  const record = await library.accept(packageDraft, contentHash, "local-author", "2026-01-01T00:00:00.000Z");
  assert.equal(record.status, "accepted");
  assert.equal(record.contentHash, contentHash);
  const loaded = await library.load("sample-pack", "0.1.0");
  assert.equal(loaded?.record.contentHash, contentHash);
  assert.equal(loaded?.manifest.status, "executable-candidate");
  assert.deepEqual(loaded?.files.map((file) => file.path), packageDraft.files.map((file) => file.path));
  assert.deepEqual(await library.listRecords(), [record]);

  const workspace = new PackCreatorWorkspaceService({
    store: {} as PackStore,
    model: {} as never,
    isCopilotReady: () => true,
    createEvidenceStore: () => new PackCreatorEvidenceStore(),
    browserOwners: new PackCreatorBrowserOwnerRegistry(),
    workspaceOwnerDirectory: process.cwd(),
    library,
    onSnapshot: () => {},
  });
  const reopened = await workspace.loadAcceptedPack("sample-pack", "0.1.0");
  assert.deepEqual(reopened, {
    record,
    name: packageDraft.manifest.identity.name,
    product: packageDraft.manifest.identity.product,
    components: packageDraft.manifest.components.map(({ componentId, name }) => ({ componentId, name })),
  });
});

test("accepted packages reject root, nested, and case-colliding extra files", async () => {
  const { executableDraft } = await makeExecutableFixture();
  const contentHash = computePackContentHash(
    new TextEncoder().encode(executableDraft.manifestYaml),
    executableDraft.manifest.files,
    sha256,
  );
  const cases = ["unlisted.txt", "build/unlisted.js", "build/OVERVIEW.js"];
  for (const [index, extraPath] of cases.entries()) {
    const root = `C:\\pack-library-inventory-test-${index}`;
    const fileSystem = new MemoryFileSystem();
    const library = new PackLibraryStore(root, fileSystem);
    const record = await library.accept(executableDraft, contentHash, "local-author", "2026-01-01T00:00:00.000Z");
    const key = sha256(new TextEncoder().encode(JSON.stringify([
      executableDraft.manifest.identity.packId,
      executableDraft.manifest.identity.version,
    ])));
    const packageDirectory = path.join(root, "pack-library", "packages", key);
    fileSystem.seedFile(
      path.join(packageDirectory, ...extraPath.split("/")),
      new TextEncoder().encode("unlisted package file"),
    );
    fileSystem.readPaths.clear();

    await assert.rejects(
      library.load(record.packId, record.version),
      /inventory|collision|undeclared/i,
    );
    for (const file of executableDraft.files) {
      assert.equal(
        fileSystem.readPaths.has(path.join(packageDirectory, ...file.path.split("/"))),
        false,
        `Payload "${file.path}" was read before inventory rejection.`,
      );
    }

    fileSystem.readPaths.clear();
    await assert.rejects(
      library.accept(executableDraft, contentHash, "local-author", "2026-01-02T00:00:00.000Z"),
      /inventory|collision|undeclared/i,
    );
    assert.deepEqual(await library.listRecords(), [record]);
    assert.deepEqual(
      await fileSystem.readFile(path.join(packageDirectory, ...executableDraft.files[0]!.path.split("/"))),
      Buffer.from(executableDraft.files[0]!.bytes),
    );
  }
});

test("interrupted packages with extra files do not publish an acceptance record", async () => {
  const { executableDraft } = await makeExecutableFixture();
  const root = "C:\\pack-library-interrupted-inventory-test";
  const fileSystem = new MemoryFileSystem();
  const library = new PackLibraryStore(root, fileSystem);
  const contentHash = computePackContentHash(
    new TextEncoder().encode(executableDraft.manifestYaml),
    executableDraft.manifest.files,
    sha256,
  );
  fileSystem.failNextRecordRename = true;
  await assert.rejects(
    library.accept(executableDraft, contentHash, "local-author", "2026-01-01T00:00:00.000Z"),
    /synthetic record replacement failure/i,
  );

  const key = sha256(new TextEncoder().encode(JSON.stringify([
    executableDraft.manifest.identity.packId,
    executableDraft.manifest.identity.version,
  ])));
  const packageDirectory = path.join(root, "pack-library", "packages", key);
  fileSystem.seedFile(
    path.join(packageDirectory, "build", "recovery-extra.js"),
    new TextEncoder().encode("unlisted recovery file"),
  );
  await assert.rejects(
    library.accept(executableDraft, contentHash, "local-author", "2026-01-02T00:00:00.000Z"),
    /inventory|collision|undeclared/i,
  );
  assert.deepEqual(await library.listRecords(), []);
  assert.equal(await library.load(
    executableDraft.manifest.identity.packId,
    executableDraft.manifest.identity.version,
  ), null);
});

test("contaminated staging is removed before an acceptance record is published", async () => {
  const { executableDraft } = await makeExecutableFixture();
  const root = "C:\\pack-library-staging-inventory-test";
  const fileSystem = new MemoryFileSystem();
  const library = new PackLibraryStore(root, fileSystem);
  const contentHash = computePackContentHash(
    new TextEncoder().encode(executableDraft.manifestYaml),
    executableDraft.manifest.files,
    sha256,
  );
  fileSystem.addExtraOnNextManifestWrite("staging-extra.js");

  await assert.rejects(
    library.accept(executableDraft, contentHash, "local-author", "2026-01-01T00:00:00.000Z"),
    /inventory|collision|undeclared/i,
  );
  assert.deepEqual(await library.listRecords(), []);
  assert.equal(await library.load(
    executableDraft.manifest.identity.packId,
    executableDraft.manifest.identity.version,
  ), null);
  assert.deepEqual(
    await fileSystem.readdir(path.join(root, "pack-library", "staging")),
    [],
  );
});

test("undeclared symbolic links are rejected before their targets are read", async () => {
  const { executableDraft } = await makeExecutableFixture();
  const root = "C:\\pack-library-link-inventory-test";
  const fileSystem = new MemoryFileSystem();
  const library = new PackLibraryStore(root, fileSystem);
  const contentHash = computePackContentHash(
    new TextEncoder().encode(executableDraft.manifestYaml),
    executableDraft.manifest.files,
    sha256,
  );
  const record = await library.accept(executableDraft, contentHash, "local-author", "2026-01-01T00:00:00.000Z");
  const key = sha256(new TextEncoder().encode(JSON.stringify([record.packId, record.version])));
  const packageDirectory = path.join(root, "pack-library", "packages", key);
  const linkPath = path.join(packageDirectory, "build", "outside.js");
  const targetPath = "C:\\outside-pack-inventory-test\\target.js";
  fileSystem.seedFile(targetPath, new TextEncoder().encode("outside package data"));
  fileSystem.addSymlink(linkPath, targetPath);
  fileSystem.readPaths.clear();

  await assert.rejects(library.load(record.packId, record.version), /link or reparse/i);
  assert.equal(fileSystem.readPaths.has(linkPath), false);
  assert.equal(fileSystem.readPaths.has(targetPath), false);
});

test("keeps accepted Pack bytes immutable and checks version order", async () => {
  const { executableDraft } = await makeExecutableFixture();
  const library = new PackLibraryStore("C:\\pack-library-version-test-root", new MemoryFileSystem());
  const packageHash = (draft: PackDraftPackageV1) => computePackContentHash(
    new TextEncoder().encode(draft.manifestYaml),
    draft.manifest.files,
    sha256,
  );
  const firstHash = packageHash(executableDraft);
  const first = await library.accept(executableDraft, firstHash, "local-author", "2026-01-01T00:00:00.000Z");
  assert.equal(first.version, "0.1.0");
  assert.equal(first.contentHash, firstHash);
  assert.equal(first.acceptance.contentHash, firstHash);

  const changedAtSameVersion = withPackVersion(executableDraft, "0.1.0");
  changedAtSameVersion.manifest.identity.name = "Changed under the accepted version";
  changedAtSameVersion.manifestYaml = stringifyPackManifestYaml(changedAtSameVersion.manifest, sha256);
  const changedHash = packageHash(changedAtSameVersion);
  assert.notEqual(changedHash, firstHash);
  await assert.rejects(
    library.accept(changedAtSameVersion, firstHash, "local-author", "2026-01-02T00:00:00.000Z"),
    /Pack changed before library acceptance/i,
  );
  await assert.rejects(
    library.accept(changedAtSameVersion, changedHash, "local-author", "2026-01-02T00:00:00.000Z"),
    /different Pack version is already accepted/i,
  );
  assert.equal((await library.load("sample-pack", "0.1.0"))?.record.contentHash, firstHash);

  const lowerVersion = withPackVersion(executableDraft, "0.0.9");
  await assert.rejects(
    library.accept(lowerVersion, packageHash(lowerVersion), "local-author", "2026-01-03T00:00:00.000Z"),
    /higher than the latest accepted version/i,
  );

  const patchVersion = withPackVersion(executableDraft, "0.1.1");
  const patchHash = packageHash(patchVersion);
  assert.notEqual(patchHash, firstHash);
  await assert.rejects(
    library.accept(patchVersion, firstHash, "local-author", "2026-01-04T00:00:00.000Z"),
    /Pack changed before library acceptance/i,
  );
  const patch = await library.accept(patchVersion, patchHash, "local-author", "2026-01-04T00:00:00.000Z");
  assert.equal(patch.version, "0.1.1");
  assert.equal(patch.contentHash, patchHash);
  assert.equal(patch.acceptance.contentHash, patchHash);
  const priorRecord = (await library.load("sample-pack", "0.1.0"))?.record;
  assert.equal(priorRecord?.contentHash, firstHash);
  assert.equal(priorRecord?.acceptance.contentHash, firstHash);

  const additiveVersion = withPackVersion(executableDraft, "0.1.2");
  additiveVersion.manifest.components[0]!.targets.push("additional-target");
  additiveVersion.manifestYaml = stringifyPackManifestYaml(additiveVersion.manifest, sha256);
  await assert.rejects(
    library.accept(additiveVersion, packageHash(additiveVersion), "local-author", "2026-01-05T00:00:00.000Z"),
    /minor version bump/i,
  );
  additiveVersion.manifest.identity.version = "0.2.0";
  const additiveConsumer = additiveVersion.files.find((file) =>
    file.path === additiveVersion.manifest.consumerManifestPath)!;
  const additiveConsumerJson = JSON.parse(new TextDecoder().decode(additiveConsumer.bytes));
  additiveConsumerJson.packVersion = "0.2.0";
  additiveConsumer.bytes = new TextEncoder().encode(JSON.stringify(additiveConsumerJson, null, 2));
  const additiveConsumerRecord = additiveVersion.manifest.files.find((file) =>
    file.path === additiveVersion.manifest.consumerManifestPath)!;
  additiveConsumerRecord.byteCount = additiveConsumer.bytes.byteLength;
  additiveConsumerRecord.sha256 = sha256(additiveConsumer.bytes);
  additiveVersion.manifestYaml = stringifyPackManifestYaml(additiveVersion.manifest, sha256);
  const minor = await library.accept(additiveVersion, packageHash(additiveVersion), "local-author", "2026-01-06T00:00:00.000Z");
  assert.equal(minor.version, "0.2.0");
  assert.deepEqual((await library.listRecords()).map((record) => record.version).sort(), ["0.1.0", "0.1.1", "0.2.0"]);
});

test("component Pack acceptance rejects a latest icon collection version", async () => {
  const { executableDraft } = await makeExecutableFixture();
  const fileSystem = new MemoryFileSystem();
  const userDataRoot = "C:\\pack-library-format-test-root";
  const library = new PackLibraryStore(userDataRoot, fileSystem);
  const packId = executableDraft.manifest.identity.packId;
  const iconManifest = createPackIconCollectionManifestV2(packId, "0.2.0");
  const manifestYaml = stringifyPackManifestYamlForFormat(iconManifest, sha256);
  const key = sha256(new TextEncoder().encode(JSON.stringify([packId, iconManifest.identity.version])));
  const contentHash = sha256(new TextEncoder().encode("icon package hash"));
  const record = {
    schemaVersion: 1,
    status: "accepted",
    packId,
    version: iconManifest.identity.version,
    contentHash,
    packageLocator: `pack-${key.slice(0, 48)}`,
    acceptance: {
      actor: "local-author",
      authorId: "local-author",
      acceptedAt: "2026-01-01T00:00:00.000Z",
      contentHash,
    },
    inspectedValidationHashes: [{ validationId: "icon-check", sha256: contentHash }],
  };
  const libraryRoot = path.join(userDataRoot, "pack-library");
  fileSystem.seedFile(path.join(libraryRoot, "records", `${key}.json`), Buffer.from(JSON.stringify(record)));
  fileSystem.seedFile(path.join(libraryRoot, "packages", key, "manifest.yaml"), Buffer.from(manifestYaml));

  const nextVersion = withPackVersion(executableDraft, "0.2.1");
  const packageHash = computePackContentHash(
    new TextEncoder().encode(nextVersion.manifestYaml),
    nextVersion.manifest.files,
    sha256,
  );
  await assert.rejects(
    library.accept(nextVersion, packageHash, "local-author", "2026-01-02T00:00:00.000Z"),
    /component Pack cannot follow an accepted icon collection/i,
  );
});

test("PackLibraryStore succeeds when userData sits beneath a junction while rejecting symlinks inside the library", async (t) => {
  const { executableDraft } = await makeExecutableFixture();
  const { path: base } = await makeTestDirectory(undefined, '.pack-library-junction-test-');
  const realParent = path.join(base, "real-root");
  const junctionParent = path.join(base, "junction-root");
  const userData = path.join(junctionParent, "userData");
  await fs.mkdir(realParent, { recursive: true });
  t.after(() => fs.rm(base, { recursive: true, force: true }));

  await fs.symlink(realParent, junctionParent, process.platform === "win32" ? "junction" : "dir");
  const library = new PackLibraryStore(userData);
  const contentHash = computePackContentHash(
    new TextEncoder().encode(executableDraft.manifestYaml),
    executableDraft.manifest.files,
    sha256,
  );
  const accepted = await library.accept(
    executableDraft,
    contentHash,
    "local-author",
    "2026-01-01T00:00:00.000Z",
  );
  assert.equal(accepted.packId, executableDraft.manifest.identity.packId);
  const listed = await library.listRecords();
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.contentHash, contentHash);
  const loaded = await library.load(accepted.packId, accepted.version);
  assert.equal(loaded?.record.contentHash, contentHash);

  // A symlink/junction placed *inside* the library root pointing outside is still rejected.
  const outsideDir = path.join(base, "outside");
  await fs.mkdir(outsideDir, { recursive: true });
  const key = sha256(new TextEncoder().encode(JSON.stringify([accepted.packId, accepted.version])));
  const escapingEntry = path.join(userData, "pack-library", "packages", key, "escape");
  await fs.symlink(outsideDir, escapingEntry, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(
    library.load(accepted.packId, accepted.version),
    /link or reparse|undeclared/i,
  );
});
