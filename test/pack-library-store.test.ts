import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import type { BuildResult } from "esbuild";
import { PackCreatorService } from "../src/main/pack-creator-service.js";
import { PackCreatorWorkspaceService } from "../src/main/pack-creator-workspace.js";
import { PackCreatorEvidenceStore } from "../src/main/pack-creator-evidence.js";
import { PackCreatorBrowserOwnerRegistry } from "../src/main/pack-creator-owner.js";
import { PackBuildService } from "../src/main/pack-build-service.js";
import { PackLibraryStore, type PackLibraryFileSystem } from "../src/main/pack-library-store.js";
import { PackStore, type PackDraftPackageV1 } from "../src/main/pack-store.js";
import type { PackWorkspaceSnapshotV1 } from "../src/shared/pack-creator.js";
import { packRuntimeProfileV1 } from "../src/shared/packs.js";
import {
  computePackContentHash,
  stringifyPackManifestYaml,
  stringifyPackManifestYamlForFormat,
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

class MemoryFileSystem implements PackLibraryFileSystem {
  private readonly directories = new Set<string>();
  private readonly files = new Map<string, Buffer>();
  private readonly symlinks = new Map<string, string | null>();
  readonly readPaths = new Set<string>();
  failNextRecordRename = false;
  private extraOnNextManifestWrite: string | null = null;

  addSymlink(link: string, target?: string): void {
    this.symlinks.set(path.resolve(link), target ? path.resolve(target) : null);
  }

  addExtraOnNextManifestWrite(relativePath: string): void {
    this.extraOnNextManifestWrite = relativePath;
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
    this.files.set(key, Buffer.from(data));
    if (path.basename(key) === "manifest.yaml" && this.extraOnNextManifestWrite) {
      const extraPath = path.join(path.dirname(key), ...this.extraOnNextManifestWrite.split("/"));
      this.extraOnNextManifestWrite = null;
      this.seedFile(extraPath, Buffer.from("unexpected staging file"));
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
          effectiveMode: "sandboxed",
        };
      },
    },
  }, built.draftPackage);
  const rightsReviewed = validationService.reviewPackRights({
    licenseText: "Synthetic persistence-test license.",
    restrictions: ["Fixture use only."],
    attribution: "Synthetic persistence-test evidence.",
    confirmRedistributionRights: true,
  }, makeBinding(builtSnapshot));
  const validatedSnapshot = await validationService.validateCandidate(makeBinding(rightsReviewed));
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

function withPackVersion(draft: PackDraftPackageV1, version: string): PackDraftPackageV1 {
  const manifest = structuredClone(draft.manifest);
  manifest.identity.version = version;
  return {
    ...draft,
    manifest,
    manifestYaml: stringifyPackManifestYaml(manifest, sha256),
  };
}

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
