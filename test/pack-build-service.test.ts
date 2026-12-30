import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import type { BuildOptions, BuildResult, PluginBuild } from "esbuild";
import { PackCreatorService } from "../src/main/pack-creator-service.js";
import { PackBuildService } from "../src/main/pack-build-service.js";
import { PackLibraryStore } from "../src/main/pack-library-store.js";
import type { PackPreviewHostOpenV1 } from "../src/main/pack-preview-host.js";
import type { PackDraftPackageV1, PackStore } from "../src/main/pack-store.js";
import type { PackWorkspaceSnapshotV1 } from "../src/shared/pack-creator.js";
import { computePackContentHash } from "../src/shared/pack-validation.js";
import {
  makeBinding,
  makeCandidate,
  makeEvidenceMap,
  makeReceipt,
  makeReview,
  makeWorkspace,
  sha256,
} from "./pack-creator-fixtures.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

async function makeDraft(
  snapshotValue: PackWorkspaceSnapshotV1 = makeWorkspace(),
  candidateValue?: ReturnType<typeof makeCandidate>,
  evidenceValue?: ReturnType<typeof makeEvidenceMap>,
) {
  const snapshot = snapshotValue;
  let draftPackage: PackDraftPackageV1 | undefined;
  const evidence = evidenceValue ?? makeEvidenceMap(snapshot.selectedEvidence);
  const candidate = candidateValue ?? makeCandidate(snapshot);
  const store = {
    async saveDraft(_snapshot: PackWorkspaceSnapshotV1, draft: PackDraftPackageV1) {
      draftPackage = draft;
    },
  } as unknown as PackStore;
  const service = new PackCreatorService(snapshot, {
    model: {
      isModelAvailable: (modelId) => modelId === "model-live",
      async generatePackCandidate() {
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
  service.start({ binding: makeBinding(snapshot), review: makeReview(snapshot) });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (service.currentSnapshot().request?.status === "completed") break;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const generated = service.currentSnapshot();
  assert.equal(generated.request?.status, "completed", JSON.stringify(generated.findings));
  await service.saveDraft(makeBinding(generated));
  assert.ok(draftPackage);
  return { snapshot: generated, draftPackage: draftPackage! };
}

function fakeCompiler(
  outputFactory: (options: BuildOptions) => BuildResult,
  pluginChecks?: (options: BuildOptions) => void,
  onRebuildStarted?: () => void,
  rebuild?: () => Promise<BuildResult>,
  cancel?: () => void,
) {
  return {
    version: "0.28.2",
    async context(options: BuildOptions) {
      pluginChecks?.(options);
      return {
        async rebuild() {
          onRebuildStarted?.();
          return rebuild ? rebuild() : outputFactory(options);
        },
        cancel() { cancel?.(); },
        async dispose() {},
      };
    },
  };
}

function outputResult(options: BuildOptions): BuildResult {
  const outputRoot = options.outdir!;
  const file = (name: string, text: string) => ({
    path: path.join(outputRoot, name),
    contents: new TextEncoder().encode(text),
  });
  return {
    errors: [],
    warnings: [],
    outputFiles: [
      file("build/overview.js", "export default function Overview(){return null}"),
      file("build/overview.css", "main{display:block}"),
      file("build/overview.js.map", JSON.stringify({
        version: 3, sources: [], sourcesContent: [], names: [], mappings: "",
      })),
    ],
  } as unknown as BuildResult;
}

async function makeBuiltCreator() {
  const { snapshot, draftPackage } = await makeDraft();
  const compiler = new PackBuildService({
    resolveDirectory: "C:\\demo-creator",
    loadEsbuild: async () => fakeCompiler(outputResult),
  });
  const outcome = await compiler.build(snapshot, draftPackage, new AbortController().signal);
  assert.equal(outcome.result.status, "succeeded");

  const saved: Array<{ snapshot: PackWorkspaceSnapshotV1; draft: PackDraftPackageV1 }> = [];
  const creator = new PackCreatorService(snapshot, {
    model: {
      isModelAvailable: () => false,
      generatePackCandidate: async () => { throw new Error("No model request is expected."); },
    },
    evidenceReader: { read: async () => { throw new Error("No evidence read is expected."); } },
    store: {
      async saveDraft(savedSnapshot: PackWorkspaceSnapshotV1, draft: PackDraftPackageV1) {
        saved.push({ snapshot: savedSnapshot, draft });
      },
    } as unknown as PackStore,
    builder: { build: async () => outcome },
  }, draftPackage);
  const builtSnapshot = await creator.build(makeBinding(snapshot));
  assert.equal(builtSnapshot.build?.status, "succeeded");
  return { creator, builtSnapshot, saved };
}

function testPlugin(options: BuildOptions) {
  const plugin = options.plugins?.[0]!;
  const resolveHooks: Array<{ filter: RegExp; callback: (args: unknown) => unknown }> = [];
  plugin.setup({
    onResolve(filterOptions: { filter: RegExp }, callback: unknown) {
      resolveHooks.push({ filter: filterOptions.filter, callback: callback as (args: unknown) => unknown });
    },
    onLoad() {},
  } as unknown as PluginBuild);
  const resolve = (pathValue: string, namespace: string, importer: string, kind: string) => {
    const hook = resolveHooks.find((item) => item.filter.test(pathValue));
    assert.ok(hook);
    return hook.callback({
      path: pathValue,
      namespace,
      importer,
      kind,
      resolveDir: options.absWorkingDir,
      pluginData: undefined,
    });
  };
  assert.deepEqual(resolve("__pack_entry__/overview.tsx", "file", "", "entry-point"), {
    path: "__pack_entry__/overview.tsx",
    namespace: "pack-source",
  });
  assert.deepEqual(resolve("../src/Overview.tsx", "pack-source", "__pack_entry__/overview.tsx", "import-statement"), {
    path: "src/Overview.tsx",
    namespace: "pack-source",
  });
  assert.deepEqual(resolve("react-dom/client", "pack-source", "__pack_entry__/overview.tsx", "import-statement"), {
    path: "client.js", namespace: "pack-runtime",
  });
  assert.deepEqual(resolve("react-dom/client", "pack-source", "src/Overview.tsx", "import-statement"), {
    errors: [{ text: 'Pack import "react-dom/client" is not allowed.' }],
  });
  assert.deepEqual(resolve("node:fs", "pack-source", "src/Overview.tsx", "import-statement"), {
    errors: [{ text: 'Pack import "node:fs" is not allowed.' }],
  });
  assert.deepEqual(resolve("@demo-creator/pack-runtime", "pack-source", "src/Overview.tsx", "import-statement"), {
    errors: [{ text: 'Pack runtime import "@demo-creator/pack-runtime" is type-only; use import type.' }],
  });
  assert.deepEqual(resolve("./chunk-ABC123.js", "pack-runtime", "react.js", "import-statement"), {
    path: "chunk-ABC123.js", namespace: "pack-runtime",
  });
  assert.deepEqual(resolve("../chunk-ABC123.js", "pack-runtime", "react.js", "import-statement"), {
    errors: [{ text: "The Pack runtime import is invalid." }],
  });
  assert.deepEqual(resolve("@example/icons/Button", "pack-source", "src/Overview.tsx", "import-statement"), {
    errors: [{ text: 'Pack import "@example/icons/Button" is not allowed.' }],
  });
  assert.deepEqual(resolve("https://example.test/a.css", "pack-source", "src/overview.css", "url-token"), {
    errors: [{ text: "CSS URLs must reference a declared Pack asset." }],
  });
  assert.deepEqual(resolve("../evidence/missing.png", "pack-source", "src/overview.css", "url-token"), {
    errors: [{ text: "CSS URLs must reference a declared Pack asset." }],
  });
}

test("builds only declared Pack source with the closed production compiler profile", async () => {
  const { snapshot, draftPackage } = await makeDraft();
  const service = new PackBuildService({
    resolveDirectory: "C:\\demo-creator",
    loadEsbuild: async () => fakeCompiler(outputResult, testPlugin),
  });
  const outcome = await service.build(snapshot, draftPackage, new AbortController().signal);
  let savedBuildStatus: string | undefined;
  const saved: { draft?: PackDraftPackageV1 } = {};
  let libraryCalls = 0;
  const creator = new PackCreatorService(snapshot, {
    model: {
      isModelAvailable: () => false,
      generatePackCandidate: async () => { throw new Error("No model request is expected."); },
    },
    evidenceReader: { read: async () => { throw new Error("No evidence read is expected."); } },
    store: {
      async saveDraft(_snapshot: PackWorkspaceSnapshotV1, draft: PackDraftPackageV1) {
        savedBuildStatus = draft.manifest.build.status;
        saved.draft = draft;
      },
    } as unknown as PackStore,
    library: {
      async accept() {
        libraryCalls++;
        throw new Error("Unready Packs must not reach library storage.");
      },
    },
    builder: { build: async () => outcome },
  }, draftPackage);
  const builtSnapshot = await creator.build(makeBinding(snapshot));

  assert.equal(outcome.result.status, "succeeded", JSON.stringify(outcome.result));
  assert.equal(outcome.result.outputs.length, 3);
  assert.equal(outcome.result.outputs.find((file) => file.role === "built-js")?.path, "build/overview.js");
  assert.equal(outcome.draftPackage.manifest.build.status, "succeeded");
  assert.equal(outcome.draftPackage.manifest.components[0]?.builtEntry, "build/overview.js");
  assert.equal(outcome.draftPackage.manifest.components[0]?.buildHash, outcome.result.buildHash);
  assert.equal(outcome.draftPackage.manifest.validation.find((item) => item.check === "build")?.status, "passing");
  assert.equal(outcome.draftPackage.manifest.validation.some((item) => item.check === "rights"), false);
  assert.equal(outcome.draftPackage.manifest.status, "draft");
  assert.ok(outcome.draftPackage.files.some((file) => file.path === "build/overview.js"));
  assert.equal(builtSnapshot.revision, snapshot.revision + 1);
  assert.equal(builtSnapshot.build?.status, "succeeded");
  assert.equal(builtSnapshot.candidate?.contentHash, snapshot.candidate?.contentHash);
  await creator.saveDraft(makeBinding(builtSnapshot));
  assert.equal(savedBuildStatus, "succeeded");
  const acceptance = creator.libraryAcceptanceData(makeBinding(builtSnapshot));
  assert.equal(acceptance.canAccept, false);
  assert.ok(acceptance.blockers.some((blocker) => blocker.startsWith("controls: ")));
  await assert.rejects(
    creator.acceptLibrary(
      makeBinding(builtSnapshot),
      computePackContentHash(new TextEncoder().encode(outcome.draftPackage.manifestYaml),
        outcome.draftPackage.manifest.files, sha256),
    ),
    { code: "required-evidence", message: "Run candidate validation after the current build." },
  );
  assert.equal(libraryCalls, 0);
  const validatedSnapshot = await creator.validateCandidate(makeBinding(builtSnapshot));
  await creator.saveDraft(makeBinding(validatedSnapshot));
  assert.ok(saved.draft);
  const validatedAcceptance = creator.libraryAcceptanceData(makeBinding(validatedSnapshot));
  assert.equal(validatedAcceptance.canAccept, false);
  assert.ok(validatedAcceptance.packageContentHash);
  await assert.rejects(
    creator.acceptLibrary(makeBinding(validatedSnapshot), validatedAcceptance.packageContentHash),
    { code: "required-evidence" },
  );
  assert.equal(libraryCalls, 0);

  const blockedPreview = await creator.requestPreview(makeBinding(validatedSnapshot), "overview", "desktop-light");
  assert.equal(blockedPreview.preview.status, "blocked");
  if (blockedPreview.preview.status !== "blocked") assert.fail("Preview must stay blocked without an isolated runtime.");
  assert.equal(blockedPreview.preview.binding?.workspaceRevision, blockedPreview.revision);
  assert.equal(blockedPreview.preview.findings[0]?.code, "isolation-unavailable");
  assert.match(blockedPreview.preview.findings[0]!.message, /no Pack code was run/i);
});

test("validation after a blocked preview keeps the workspace usable", async () => {
  const { creator, builtSnapshot, saved } = await makeBuiltCreator();
  const blockedPreview = await creator.requestPreview(
    makeBinding(builtSnapshot),
    "overview",
    "desktop-light",
  );
  assert.equal(blockedPreview.preview.status, "blocked");
  if (blockedPreview.preview.status !== "blocked") assert.fail("Preview must be blocked without a host.");
  assert.equal(blockedPreview.preview.findings[0]?.code, "isolation-unavailable");

  const validated = await creator.validateCandidate(makeBinding(blockedPreview));
  assert.equal(validated.revision, blockedPreview.revision + 1);
  assert.equal(validated.preview.status, "blocked");
  if (validated.preview.status !== "blocked") assert.fail("Validation must preserve the blocked preview.");
  assert.equal(validated.preview.binding, null);
  assert.deepEqual(validated.preview.findings, blockedPreview.preview.findings);
  assert.deepEqual(creator.currentSnapshot(), validated);
  await creator.saveDraft(makeBinding(validated));
  const published = saved.at(-1)!;
  assert.equal(published.snapshot.revision, validated.revision);
  assert.equal(published.snapshot.preview.status, "blocked");
  assert.equal(published.draft.manifest.build.status, "succeeded");
});

test("requestPreview renders a comparison fixture override only when it matches the fixture schema", async () => {
  const { snapshot, draftPackage } = await makeDraft();
  const compiler = new PackBuildService({
    resolveDirectory: "C:\\demo-creator",
    loadEsbuild: async () => fakeCompiler(outputResult),
  });
  const outcome = await compiler.build(snapshot, draftPackage, new AbortController().signal);
  const opened: PackPreviewHostOpenV1[] = [];
  const creator = new PackCreatorService(snapshot, {
    model: {
      isModelAvailable: () => false,
      generatePackCandidate: async () => { throw new Error("No model request is expected."); },
    },
    evidenceReader: { read: async () => { throw new Error("No evidence read is expected."); } },
    store: { async saveDraft() {} } as unknown as PackStore,
    builder: { build: async () => outcome },
    previewHost: {
      async open(input: PackPreviewHostOpenV1) {
        opened.push(input);
        return { binding: input.binding, send() {}, async close() {} };
      },
      async closeBinding() {},
    },
  }, draftPackage);
  const built = await creator.build(makeBinding(snapshot));
  const blocked = await creator.requestPreview(makeBinding(built), "overview", "desktop-light", undefined,
    { title: "Resource groups" });
  assert.equal(blocked.preview.status, "blocked");
  assert.equal(opened.length, 0, "a fixture outside the schema runs no Pack code");
  const closed = await creator.closePreview(makeBinding(blocked));
  await creator.requestPreview(makeBinding(closed), "overview", "desktop-light", undefined, {});
  assert.equal(opened.length, 1);
  assert.deepEqual(opened[0]!.snapshot.fixture, {});
});

test("requestPreview passes only the selected hash-checked build and rejects stale owner events", async () => {
  const { snapshot, draftPackage } = await makeDraft();
  const compiler = new PackBuildService({
    resolveDirectory: "C:\\demo-creator",
    loadEsbuild: async () => fakeCompiler(outputResult),
  });
  const outcome = await compiler.build(snapshot, draftPackage, new AbortController().signal);
  const opened: PackPreviewHostOpenV1[] = [];
  let closeCount = 0;
  const previewHost = {
    async open(input: PackPreviewHostOpenV1) {
      opened.push(input);
      return {
        binding: input.binding,
        send() {},
        async close() { closeCount++; },
      };
    },
    async closeBinding() {},
  };
  const creator = new PackCreatorService(snapshot, {
    model: {
      isModelAvailable: () => false,
      generatePackCandidate: async () => { throw new Error("No model request is expected."); },
    },
    evidenceReader: { read: async () => { throw new Error("No evidence read is expected."); } },
    store: { async saveDraft() {} } as unknown as PackStore,
    builder: { build: async () => outcome },
    previewHost,
  }, draftPackage);
  const built = await creator.build(makeBinding(snapshot));
  const opening = await creator.requestPreview(makeBinding(built), "overview", "desktop-light");

  assert.equal(opening.preview.status, "initializing", JSON.stringify(opening.preview));
  assert.equal(opened.length, 1);
  if (built.build?.status !== "succeeded") assert.fail("The fixture build must succeed.");
  assert.equal(opened[0]!.binding.buildHash, built.build.buildHash);
  assert.equal(opened[0]!.entryPath, "build/overview.js");
  assert.ok(outcome.draftPackage.files.some((file) => file.path === "build/overview.js.map"));
  assert.deepEqual(opened[0]!.resources.map((resource) => resource.path).sort(), [
    "build/overview.css",
    "build/overview.js",
  ]);
  assert.equal(opened[0]!.assets.length, 0);
  assert.deepEqual(opened[0]!.snapshot.fixture, {});
  assert.deepEqual(opened[0]!.snapshot.state, {});

  const binding = opened[0]!.binding;
  const previewRevision = creator.currentSnapshot().revision;
  creator.handlePreviewEvent({
    schemaVersion: 1,
    binding,
    kind: "ready",
    componentId: "overview",
  });
  const readySnapshot = creator.currentSnapshot();
  assert.equal(readySnapshot.preview.status, "ready");
  assert.equal(readySnapshot.revision, previewRevision);
  assert.deepEqual(readySnapshot.preview.binding, binding);
  creator.handlePreviewEvent({
    schemaVersion: 1,
    binding: { ...binding, workspaceId: "workspace-other" },
    kind: "closed",
    reason: null,
  });
  creator.handlePreviewClosed({ ...binding, candidateHash: "f".repeat(64) }, "crash");
  assert.equal(creator.currentSnapshot().preview.status, "ready");
  const validated = await creator.validateCandidate(makeBinding(readySnapshot));
  assert.equal(validated.preview.status, "closed");
  if (validated.preview.status !== "closed") assert.fail("A changed Pack must close the active preview.");
  assert.equal(validated.preview.binding, null);
  assert.equal(validated.preview.findings[0]?.code, "stale-identity");
  assert.equal(closeCount, 1);
  creator.handlePreviewClosed(binding, "closed");
  assert.deepEqual(creator.currentSnapshot(), validated);
});

test("reports compiler errors as a failed draft with no built outputs", async () => {
  const { snapshot, draftPackage } = await makeDraft();
  const service = new PackBuildService({
    loadEsbuild: async () => fakeCompiler(() => ({
      errors: [{ text: "Unexpected token", location: { file: "src/Overview.tsx", line: 2, column: 3 } }],
      warnings: [],
      outputFiles: [],
    } as unknown as BuildResult)),
  });
  const outcome = await service.build(snapshot, draftPackage, new AbortController().signal);

  assert.equal(outcome.result.status, "failed");
  assert.equal(outcome.result.outputs.length, 0);
  assert.equal(outcome.result.diagnostics[0]?.path, "src/Overview.tsx");
  assert.equal(outcome.draftPackage.manifest.build.status, "failed");
  assert.equal(outcome.draftPackage.manifest.files.some((file) => file.role === "built-js"), false);
  assert.equal(outcome.draftPackage.manifest.validation.find((item) => item.check === "build")?.status, "failing");
});

test("returns actionable public-kit failures before invoking the compiler", async () => {
  const snapshot = makeWorkspace();
  const candidate = makeCandidate(
    snapshot,
    "export default function Overview({ labels }) { return <main>{labels[0]} {labels[22 + 3]}</main>; }",
  );
  candidate.components[0]!.fixtureSchema = {
    type: "object",
    properties: {
      labels: {
        type: "array",
        items: { type: "string", minLength: 1, maxLength: 80 },
        minItems: 26,
        maxItems: 26,
      },
    },
    required: ["labels"],
    additionalProperties: false,
  };
  candidate.components[0]!.testFixtures = [{
    fixtureId: "labels-first",
    purpose: "test-data",
    values: { labels: Array.from({ length: 26 }, (_, index) => `Label ${index}`) },
  }, {
    fixtureId: "labels-second",
    purpose: "test-data",
    values: { labels: Array.from({ length: 26 }, (_, index) => `Synthetic ${index}`) },
  }];
  const { snapshot: generated, draftPackage } = await makeDraft(snapshot, candidate);
  let compilerCalls = 0;
  const service = new PackBuildService({
    loadEsbuild: async () => {
      compilerCalls++;
      return fakeCompiler(outputResult);
    },
  });
  const outcome = await service.build(generated, draftPackage, new AbortController().signal);
  assert.equal(outcome.result.status, "failed");
  assert.equal(compilerCalls, 0);
  assert.ok(outcome.result.diagnostics.some((item) =>
    item.message.includes('Component "overview"') &&
    item.message.includes('field "labels"') &&
    item.message.includes("positional array values")));
});

test("rewrites a CSS URL only when it maps to a declared Pack asset", async () => {
  const image = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const receipt = makeReceipt();
  receipt.assetId = "asset-logo";
  receipt.representation = "icon";
  receipt.byteCount = image.byteLength;
  receipt.sha256 = sha256(image);
  receipt.supplyPurposes.push("pack-asset");
  const snapshot = makeWorkspace([receipt]);
  const candidate = makeCandidate(snapshot);
  const assetPath = `evidence/${sha256(new TextEncoder().encode(receipt.evidenceId))}.png`;
  candidate.selectedAssetIds = ["asset-logo"];
  candidate.components[0]!.assetIds = ["asset-logo"];
  candidate.files.find((file) => file.role === "style")!.content = `main{background:url("../${assetPath}")}`;
  const evidence = new Map([[receipt.evidenceId, {
    bytes: image,
    mimeType: "image/png",
    licenseBytes: new TextEncoder().encode("Fixture license."),
  }]]);
  const { snapshot: generated, draftPackage } = await makeDraft(
    snapshot,
    candidate,
    evidence as ReturnType<typeof makeEvidenceMap>,
  );
  const service = new PackBuildService({
    resolveDirectory: "C:\\demo-creator",
    loadEsbuild: async () => fakeCompiler(outputResult, (options) => {
      const plugin = options.plugins?.[0]!;
      let resolver: ((args: unknown) => unknown) | undefined;
      plugin.setup({
        onResolve(_filter: { filter: RegExp }, callback: unknown) {
          resolver = callback as (args: unknown) => unknown;
        },
        onLoad() {},
      } as unknown as PluginBuild);
      assert.ok(resolver);
      assert.deepEqual(resolver({
        path: `../${assetPath}`,
        namespace: "pack-source",
        importer: "src/overview.css",
        kind: "url-token",
        resolveDir: options.absWorkingDir,
      }), { path: "pack-asset://asset-logo", external: true });
    }),
  });

  const outcome = await service.build(generated, draftPackage, new AbortController().signal);
  assert.equal(outcome.result.status, "succeeded");
  assert.equal(outcome.draftPackage.manifest.assets[0]?.filePath, assetPath);
});

test("blocks when the packaged compiler is not available", async () => {
  const { snapshot, draftPackage } = await makeDraft();
  const service = new PackBuildService({
    loadEsbuild: async () => { throw new Error("module not found"); },
  });
  const outcome = await service.build(snapshot, draftPackage, new AbortController().signal);

  assert.equal(outcome.result.status, "blocked");
  assert.match(outcome.result.reason, /compiler is not available/i);
  assert.equal(outcome.draftPackage.manifest.build.status, "blocked");
  assert.equal(outcome.draftPackage.manifest.files.some((file) => file.role === "built-js"), false);
});

test("blocks a compiler that does not match the pinned Pack runtime", async () => {
  const { snapshot, draftPackage } = await makeDraft();
  const service = new PackBuildService({
    loadEsbuild: async () => ({ ...fakeCompiler(outputResult), version: "0.29.0" }),
  });
  const outcome = await service.build(snapshot, draftPackage, new AbortController().signal);

  assert.equal(outcome.result.status, "blocked");
  assert.match(outcome.result.reason, /version does not match/i);
  assert.equal(outcome.draftPackage.manifest.files.some((file) => file.role === "built-js"), false);
});

test("refuses library storage before touching disk when validation gates are incomplete", async () => {
  const { snapshot, draftPackage } = await makeDraft();
  const outcome = await new PackBuildService({
    loadEsbuild: async () => fakeCompiler(outputResult),
  }).build(snapshot, draftPackage, new AbortController().signal);
  let filesystemCalls = 0;
  const library = new PackLibraryStore("C:\\pack-library-test-root", {
    async mkdir() { filesystemCalls++; },
    async readdir() { filesystemCalls++; throw Object.assign(new Error("Missing directory."), { code: "ENOENT" }); },
    async lstat() { filesystemCalls++; throw Object.assign(new Error("Missing file."), { code: "ENOENT" }); },
    async readFile() { filesystemCalls++; throw new Error("Unexpected read."); },
    async writeFile() { filesystemCalls++; },
    async rename() { filesystemCalls++; },
    async unlink() { filesystemCalls++; },
    async rm() { filesystemCalls++; },
  });
  const contentHash = computePackContentHash(
    new TextEncoder().encode(outcome.draftPackage.manifestYaml),
    outcome.draftPackage.manifest.files,
    sha256,
  );

  await assert.rejects(
    library.accept(outcome.draftPackage, contentHash, "local-author", "2026-01-01T00:00:00.000Z"),
    /draft cannot enter the accepted library/i,
  );
  assert.equal(filesystemCalls, 0);
});

test("keeps a closed workspace unchanged when a late build result arrives", async () => {
  const { snapshot, draftPackage } = await makeDraft();
  const outcome = await new PackBuildService({
    resolveDirectory: "C:\\demo-creator",
    loadEsbuild: async () => fakeCompiler(outputResult),
  }).build(snapshot, draftPackage, new AbortController().signal);
  const buildStarted = deferred<void>();
  const finishBuild = deferred<typeof outcome>();
  const creator = new PackCreatorService(snapshot, {
    model: {
      isModelAvailable: () => false,
      generatePackCandidate: async () => { throw new Error("No model request is expected."); },
    },
    evidenceReader: { read: async () => { throw new Error("No evidence read is expected."); } },
    store: { saveDraft: async () => {} } as unknown as PackStore,
    builder: {
      async build() {
        buildStarted.resolve();
        return finishBuild.promise;
      },
    },
  }, draftPackage);
  const pending = creator.build(makeBinding(snapshot));
  await buildStarted.promise;
  assert.throws(
    () => creator.replaceCandidate(makeCandidate(snapshot), makeBinding(snapshot)),
    /current Pack operation before editing/i,
  );
  creator.cancelBuild();
  finishBuild.resolve(outcome);
  await pending;

  assert.equal(creator.currentSnapshot().candidate?.contentHash, snapshot.candidate?.contentHash);
  assert.equal(creator.currentSnapshot().build, null);
});

test("cancels a pending compiler session and ignores its late result", async () => {
  const { snapshot, draftPackage } = await makeDraft();
  const rebuildStarted = deferred<void>();
  const finishRebuild = deferred<BuildResult>();
  let cancelCalls = 0;
  const service = new PackBuildService({
    loadEsbuild: async () => fakeCompiler(
      outputResult,
      undefined,
      () => rebuildStarted.resolve(),
      () => finishRebuild.promise,
      () => { cancelCalls++; },
    ),
  });
  const controller = new AbortController();
  const pending = service.build(snapshot, draftPackage, controller.signal);
  await rebuildStarted.promise;
  controller.abort();
  const outcome = await pending;

  assert.equal(outcome.result.status, "cancelled");
  assert.equal(cancelCalls, 1);
  finishRebuild.resolve(outputResult({ outdir: "C:\\demo-creator\\.pack-build-output" } as BuildOptions));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(draftPackage.manifest.build.status, "not-run");
  assert.equal(draftPackage.files.some((file) => file.path.startsWith("build/")), false);
});
