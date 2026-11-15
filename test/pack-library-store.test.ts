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
  validatePackPackageBytes,
} from "../src/shared/pack-validation.js";
import {
  makeBinding,
  makeCandidate,
  makeReview,
  makeReceipt,
  makeWorkspace,
  sha256,
} from "./pack-creator-fixtures.js";

class MemoryFileSystem implements PackLibraryFileSystem {
  private readonly directories = new Set<string>();
  private readonly files = new Map<string, Buffer>();
  private readonly symlinks = new Set<string>();
  failNextRecordRename = false;

  addSymlink(target: string): void {
    this.symlinks.add(path.resolve(target));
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
    return [...names].map((name) => {
      const directoryEntry = this.directories.has(path.join(root, name));
      const fileEntry = this.files.has(path.join(root, name));
      return {
        name,
        isFile: () => fileEntry,
        isDirectory: () => directoryEntry,
        isSymbolicLink: () => false,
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
    const contents = this.files.get(path.resolve(file));
    if (!contents) throw Object.assign(new Error("Missing file."), { code: "ENOENT" });
    return Buffer.from(contents);
  }

  async writeFile(file: string, data: Uint8Array): Promise<void> {
    const key = path.resolve(file);
    if (this.files.has(key)) throw Object.assign(new Error("File exists."), { code: "EEXIST" });
    if (!this.directories.has(path.dirname(key))) throw new Error("Parent directory is missing.");
    this.files.set(key, Buffer.from(data));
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
