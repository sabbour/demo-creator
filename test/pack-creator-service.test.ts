import assert from "node:assert/strict";
import test from "node:test";
import type { PackWorkspaceSnapshotV1 } from "../src/shared/pack-creator.js";
import type { PackEvidenceReceiptV1 } from "../src/shared/packs.js";
import { PackCreatorService, type PackCreatorServiceDependencies } from "../src/main/pack-creator-service.js";
import type { PackBuildService, PackBuildOutcomeV1 } from "../src/main/pack-build-service.js";
import { PackPreviewIsolationError } from "../src/main/pack-preview-host.js";
import type { PackDraftPackageV1, PackStore } from "../src/main/pack-store.js";
import {
  makeBinding,
  makeCandidate,
  makeEvidenceMap,
  makeReceipt,
  makeReview,
  makeWorkspace,
  sha256,
  evidenceBytes,
} from "./pack-creator-fixtures.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

async function waitFor(
  service: PackCreatorService,
  status: "completed" | "failed" | "cancelled",
): Promise<PackWorkspaceSnapshotV1> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const snapshot = service.currentSnapshot();
    if (snapshot.request?.status === status) return snapshot;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.fail(`Pack request did not reach ${status}: ${service.currentSnapshot().findings.map((item) => item.message).join("; ")}`);
}

function createService(options: {
  snapshot?: PackWorkspaceSnapshotV1;
  receipts?: PackEvidenceReceiptV1[];
  response?: unknown;
  responsePromise?: Promise<unknown>;
  store?: PackStore;
  builder?: Pick<PackBuildService, "build">;
  library?: PackCreatorServiceDependencies["library"];
  previewHost?: PackCreatorServiceDependencies["previewHost"];
} = {}) {
  const snapshot = options.snapshot ?? makeWorkspace(options.receipts);
  const reads: string[] = [];
  const readSignals: Array<AbortSignal | undefined> = [];
  const saved: Array<{ snapshot: PackWorkspaceSnapshotV1; draft: unknown; expected: unknown }> = [];
  const modelStarted = deferred<AbortSignal>();
  let response = options.response;
  let resolveResponse = options.responsePromise;
  const model = {
    isModelAvailable: (modelId: string) => modelId === "model-live",
    async generatePackCandidate(prompt: string, modelId: string, _attachments: unknown[], signal: AbortSignal) {
      assert.equal(modelId, "model-live");
      assert.equal(signal.aborted, false);
      modelStarted.resolve(signal);
      (model as { prompt?: string }).prompt = prompt;
      if (resolveResponse) return resolveResponse;
      return response;
    },
    prompt: undefined as string | undefined,
  };
  const evidence = makeEvidenceMap(snapshot.selectedEvidence);
  const evidenceReader = {
    async read(receipt: PackEvidenceReceiptV1, signal?: AbortSignal) {
      reads.push(receipt.evidenceId);
      readSignals.push(signal);
      const result = evidence.get(receipt.evidenceId);
      if (!result) throw new Error("Unselected evidence was requested.");
      return result;
    },
  };
  const store = options.store ?? ({
    async saveDraft(next: PackWorkspaceSnapshotV1, draft: unknown, expected: unknown) {
      saved.push({ snapshot: next, draft, expected });
    },
    async saveReferenceAndBrief(
      next: PackWorkspaceSnapshotV1,
      _referenceId: string,
      _address: string,
      expected: unknown,
      _assertOwnerCurrent?: () => void,
      _evidence?: unknown,
      draft?: unknown,
    ) {
      saved.push({ snapshot: next, draft, expected });
    },
  } as unknown as PackStore);
  const service = new PackCreatorService(snapshot, {
    model,
    evidenceReader,
    store,
    ...(options.builder ? { builder: options.builder } : {}),
    ...(options.library ? { library: options.library } : {}),
    ...(options.previewHost ? { previewHost: options.previewHost } : {}),
  });
  return {
    service,
    snapshot,
    reads,
    readSignals,
    modelStarted: modelStarted.promise,
    saved,
    model,
    setResponse(value: unknown) { response = value; },
    setResponsePromise(value: Promise<unknown>) { resolveResponse = value; },
  };
}

test("stale preview cleanup failures are reported without changing the new workspace", async () => {
  for (const hasHandle of [false, true]) {
    const workspace = makeWorkspace();
    const failure = Promise.reject(new Error("Synthetic cleanup failure."));
    void failure.catch(() => undefined);
    let cleanupCalls = 0;
    const previewHost = {
      async open() { throw new Error("The preview must not open."); },
      closeBinding() { cleanupCalls += 1; return failure; },
    };
    const { service } = createService({ snapshot: workspace, previewHost });
    const binding = {
      workspaceId: workspace.workspaceId,
      workspaceRevision: workspace.revision,
      requestId: "request-synthetic",
      candidateId: "candidate-synthetic",
      candidateRevision: 1,
      candidateHash: "a".repeat(64),
      buildHash: "b".repeat(64),
      epoch: 1,
    };
    (service as unknown as { activePreview: unknown }).activePreview = {
      binding,
      ...(hasHandle ? { handle: { close() { cleanupCalls += 1; return failure; } } } : {}),
    };
    const reports: unknown[] = [];
    const previousError = console.error;
    console.error = (message) => { reports.push(message); };
    try {
      const updated = service.updateBrief({
        ...workspace.brief,
        request: `${workspace.brief.request} Updated scope.`,
      }, makeBinding(workspace));
      for (let attempt = 0; attempt < 20 && cleanupCalls === 0; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      assert.equal(cleanupCalls, 1);
      for (let attempt = 0; attempt < 20 && reports.length === 0; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      assert.deepEqual(reports, ["Pack preview cleanup could not be confirmed."]);
      assert.equal(service.currentSnapshot().revision, updated.revision);
      assert.equal(service.currentSnapshot().preview.status, "not-run");
      assert.ok((service as unknown as { activePreview: unknown }).activePreview);
    } finally {
      console.error = previousError;
    }
  }
});

test("retries workspace preview cleanup after cleanup is unconfirmed", async () => {
  const workspace = makeWorkspace();
  let cleanupCalls = 0;
  let openCalls = 0;
  const previewHost = {
    async open() {
      openCalls += 1;
      throw new Error("The preview must not open.");
    },
    async closeBinding() {
      cleanupCalls += 1;
      if (cleanupCalls === 1) {
        throw new PackPreviewIsolationError("The Pack preview may still be running.", "cleanup-unconfirmed");
      }
    },
  };
  const { service } = createService({ snapshot: workspace, previewHost });
  const binding = {
    workspaceId: workspace.workspaceId,
    workspaceRevision: workspace.revision,
    requestId: "request-synthetic",
    candidateId: "candidate-synthetic",
    candidateRevision: 1,
    candidateHash: "a".repeat(64),
    buildHash: "b".repeat(64),
    epoch: 1,
  };
  (service as unknown as { activePreview: unknown }).activePreview = { binding };

  await assert.rejects(
    service.closePreviewForWorkspace(),
    (error: unknown) => error instanceof PackPreviewIsolationError && error.code === "cleanup-unconfirmed",
  );
  await assert.rejects(
    service.requestPreview(makeBinding(workspace), "overview", "desktop-light"),
    /Close the current Pack preview before opening another/,
  );
  assert.equal(openCalls, 0);

  await service.closePreviewForWorkspace();
  assert.equal(cleanupCalls, 2);
});

test("successful workspace preview close does not retry cleanup", async () => {
  const workspace = makeWorkspace();
  let cleanupCalls = 0;
  let service!: PackCreatorService;
  const binding = {
    workspaceId: workspace.workspaceId,
    workspaceRevision: workspace.revision,
    requestId: "request-synthetic",
    candidateId: "candidate-synthetic",
    candidateRevision: 1,
    candidateHash: "a".repeat(64),
    buildHash: "b".repeat(64),
    epoch: 1,
  };
  const previewHost = {
    async open() { throw new Error("The preview must not open."); },
    async closeBinding() {
      cleanupCalls += 1;
      service.handlePreviewEvent({ schemaVersion: 1, binding, kind: "closed", reason: null });
      service.handlePreviewClosed(binding, "closed");
    },
  };
  service = createService({ snapshot: workspace, previewHost }).service;
  (service as unknown as { activePreview: unknown }).activePreview = {
    binding,
    component: makeCandidate(workspace).components[0],
  };

  await service.closePreviewForWorkspace();
  await service.closePreviewForWorkspace();
  assert.equal(cleanupCalls, 1);
  assert.equal(service.currentSnapshot().preview.status, workspace.preview.status);
});

test("generates and materializes a validated editable draft from reviewed selected evidence", async () => {
  const receipts = [
    makeReceipt(),
    makeReceipt("evidence-secondary", "UNSELECTED SECRET"),
  ];
  const workspace = makeWorkspace(receipts);
  const { service, reads, readSignals, saved, model } = createService({
    snapshot: workspace,
    response: makeCandidate(workspace),
  });
  const review = makeReview(workspace, [receipts[0]!]);
  const requestId = service.start({ binding: makeBinding(workspace), review });
  const generated = await waitFor(service, "completed");
  assert.equal(generated.request?.requestId, requestId);
  assert.equal(generated.request.status, "completed");
  assert.equal(generated.candidate?.output.identity.packId, "sample-pack");
  assert.deepEqual(reads, ["evidence-primary"]);
  assert.equal(readSignals.length, 1);
  assert.ok(readSignals[0] instanceof AbortSignal);
  assert.equal(readSignals[0]?.aborted, false);
  assert.ok(model.prompt?.includes("Selected evidence only."));
  assert.ok(!model.prompt?.includes("UNSELECTED SECRET"));
  assert.equal(generated.build, null);

  await service.saveDraft(makeBinding(generated));
  assert.equal(saved.length, 1);
  const draft = saved[0]!.draft as {
    manifest: { schemaVersion: number; kind: string; status: string; build: { status: string }; components: Array<{ sourceHash: string }>; references: Array<{ schemaVersion: number }>; files: Array<{ path: string; sha256: string }> };
    files: Array<{ path: string; bytes: Uint8Array }>;
  };
  assert.equal(draft.manifest.status, "draft");
  assert.equal(draft.manifest.schemaVersion, 3);
  assert.equal(draft.manifest.kind, "component-pack");
  assert.equal(draft.manifest.build.status, "not-run");
  const source = draft.files.find((file) => file.path === "src/Overview.tsx")!;
  const sourceRecord = draft.manifest.files.find((file) => file.path === source.path)!;
  assert.equal(sourceRecord.sha256, sha256(source.bytes));
  assert.equal(draft.manifest.components[0]!.sourceHash, sourceRecord.sha256);
  const evidencePath = `evidence/${sha256(new TextEncoder().encode("evidence-primary"))}.txt`;
  assert.ok(!draft.files.some((file) => file.path === evidencePath));
  assert.equal(draft.manifest.references[0]?.schemaVersion, 3);
  assert.equal(generated.candidate!.contentHash.length, 64);
});

test("records named pinned icons in the generated consumer manifest", async () => {
  const workspace = makeWorkspace();
  const candidate = makeCandidate(workspace);
  candidate.dependencies = [{
    packId: "named-icons",
    version: "1.0.0",
    contentHash: "a".repeat(64),
    kind: "icons",
  }];
  candidate.components[0]!.dependencies.icons = [{
    packId: "named-icons",
    iconId: "status-ready",
  }];
  const { service, saved } = createService({ snapshot: workspace, response: candidate });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const generated = await waitFor(service, "completed");
  await service.saveDraft(makeBinding(generated));
  const draft = saved[0]!.draft as PackDraftPackageV1;
  const consumer = draft.files.find((file) =>
    file.path === "consumer/manifest.json")!;
  const manifest = JSON.parse(new TextDecoder().decode(consumer.bytes));
  assert.deepEqual(manifest.componentIconUsage, [{
    componentId: "overview",
    packId: "named-icons",
    iconId: "status-ready",
  }]);
});

test("rejects malformed candidate output and preserves the prior candidate", async () => {
  const workspace = makeWorkspace();
  const { service, saved, setResponse } = createService({
    snapshot: workspace,
    response: makeCandidate(workspace),
  });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const prior = await waitFor(service, "completed");
  await service.saveDraft(makeBinding(prior));
  setResponse({ ...makeCandidate(workspace), builtEntry: "dist/main.js" });
  const current = service.currentSnapshot();
  service.start({ binding: makeBinding(current), review: makeReview(current) });
  const failed = await waitFor(service, "failed");
  assert.equal(failed.candidate?.candidateId, prior.candidate?.candidateId);
  assert.equal(failed.candidate?.revision, prior.candidate?.revision);
  assert.equal(failed.candidate?.contentHash, prior.candidate?.contentHash);
  assert.equal(failed.request?.status, "failed");
  assert.equal(failed.findings.at(-1)?.code, "schema-failure");
  assert.equal(saved.length, 1);
});

test("ignores a late SDK result after cancellation", async () => {
  const workspace = makeWorkspace();
  const response = deferred<unknown>();
  const { service, saved, modelStarted } = createService({ snapshot: workspace, responsePromise: response.promise });
  const requestId = service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const signal = await modelStarted;
  assert.equal(signal.aborted, false);
  assert.equal(service.cancel(requestId), true);
  assert.equal(signal.aborted, true);
  assert.equal(service.currentSnapshot().request?.status, "cancelled");
  response.resolve(makeCandidate(workspace));
  await new Promise((resolve) => setTimeout(resolve, 0));
  const cancelled = service.currentSnapshot();
  assert.equal(cancelled.request?.status, "cancelled");
  assert.equal(cancelled.candidate, null);
  assert.equal(saved.length, 0);
});

test("publishes build cancellation only for the current full workspace binding", async () => {
  const workspace = makeWorkspace();
  const buildStarted = deferred<AbortSignal>();
  const buildOutcome = deferred<PackBuildOutcomeV1>();
  let inputDraft: PackBuildOutcomeV1["draftPackage"] | undefined;
  const { service } = createService({
    snapshot: workspace,
    response: makeCandidate(workspace),
    builder: {
      build: async (_snapshot, draftPackage, signal) => {
        inputDraft = draftPackage;
        buildStarted.resolve(signal);
        return buildOutcome.promise;
      },
    },
  });

  test("materializes exact dependency icons before the Component Pack build", async () => {
    const workspace = makeWorkspace();
    const candidate = makeCandidate(workspace);
    candidate.dependencies = [{
      packId: "azure-icons", version: "1.0.0", contentHash: "a".repeat(64),
    }];
    let materialized = 0;
    let builtDependencies = 0;
    const { service } = createService({
      snapshot: workspace,
      response: candidate,
      library: {
        accept: async () => { throw new Error("Not used."); },
        resolveDependencyPins: async () => [],
        materializeComponentPackDependencies: async (draft) => {
          materialized++;
          return draft;
        },
      },
      builder: {
        build: async (_snapshot, draft) => {
          builtDependencies = draft.manifest.dependencies.length;
          return {
            result: {
              schemaVersion: 1,
              status: "not-run",
              binding: draft.manifest.build.binding,
              runtime: draft.manifest.build.runtime,
              options: draft.manifest.build.options,
              diagnostics: [],
              outputs: [],
              reason: "Fixture build stopped.",
            },
            draftPackage: draft,
          };
        },
      },
    });
    service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
    const generated = await waitFor(service, "completed");
    await service.build(makeBinding(generated));
    assert.equal(materialized, 1);
    assert.equal(builtDependencies, 1);
  });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const candidate = await waitFor(service, "completed");
  const building = service.build(makeBinding(candidate));
  const signal = await buildStarted.promise;

  assert.throws(() => service.cancelBuildForBinding({
    ...makeBinding(candidate),
    expectedWorkspaceRevision: candidate.revision + 1,
  }), /build changed/i);
  service.cancelBuildForBinding(makeBinding(candidate));
  assert.equal(signal.aborted, true);

  const priorBuild = inputDraft!.manifest.build;
  buildOutcome.resolve({
    result: {
      schemaVersion: 1,
      status: "cancelled",
      binding: priorBuild.binding,
      runtime: priorBuild.runtime,
      options: priorBuild.options,
      diagnostics: [],
      outputs: [],
      reason: "Pack build was cancelled.",
    },
    draftPackage: inputDraft!,
  });
  const cancelled = await building;
  assert.equal(cancelled.build?.status, "cancelled");
  assert.equal(cancelled.candidate?.contentHash, candidate.candidate?.contentHash);
});

test("exposes the package hash and keeps acceptance blocked, then keeps preview unavailable", async () => {
  const workspace = makeWorkspace();
  const { service } = createService({
    snapshot: workspace,
    response: makeCandidate(workspace),
  });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const candidate = await waitFor(service, "completed");
  const acceptance = service.libraryAcceptanceData(makeBinding(candidate));
  assert.match(acceptance.packageContentHash ?? "", /^[a-f0-9]{64}$/);
  assert.equal(acceptance.canAccept, false);
  assert.ok(acceptance.blockers.some((blocker) => blocker.includes("successful Pack build")));

  const blockedPreview = await service.requestPreview(makeBinding(candidate), "overview", "desktop-light");
  assert.equal(blockedPreview.preview.status, "blocked");
  if (blockedPreview.preview.status === "blocked") {
    assert.equal(blockedPreview.preview.findings[0]?.code, "build-failure");
  }
  const closed = await service.closePreview(makeBinding(blockedPreview));
  assert.deepEqual(closed.preview, blockedPreview.preview);
});

test("keeps a newer edit when an older draft save finishes", async () => {
  const workspace = makeWorkspace();
  const writeStarted = deferred<void>();
  const finishFirstWrite = deferred<void>();
  let diskBinding = {
    workspaceRevision: 0,
    candidateId: null as string | null,
    candidateRevision: null as number | null,
    candidateHash: null as string | null,
  };
  const saves: Array<{
    snapshot: PackWorkspaceSnapshotV1;
    draft: { files: Array<{ path: string; bytes: Uint8Array }> };
    expected: typeof diskBinding;
  }> = [];
  const store = {
    async saveDraft(
      snapshot: PackWorkspaceSnapshotV1,
      draft: { files: Array<{ path: string; bytes: Uint8Array }> },
      expected: typeof diskBinding,
    ) {
      assert.deepEqual(expected, diskBinding);
      saves.push({ snapshot, draft, expected: { ...expected } });
      if (saves.length === 1) {
        writeStarted.resolve();
        await finishFirstWrite.promise;
      }
      diskBinding = {
        workspaceRevision: snapshot.revision,
        candidateId: snapshot.candidate?.candidateId ?? null,
        candidateRevision: snapshot.candidate?.revision ?? null,
        candidateHash: snapshot.candidate?.contentHash ?? null,
      };
    },
  } as unknown as PackStore;
  const { service } = createService({ snapshot: workspace, response: makeCandidate(workspace), store });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const generated = await waitFor(service, "completed");
  const oldSave = service.saveDraft(makeBinding(generated));
  await writeStarted.promise;

  const edited = service.replaceCandidate(
    makeCandidate(workspace, "export default function Overview() { return <main>Newer edit</main>; }"),
    makeBinding(generated),
  );
  assert.equal(edited.candidate?.revision, 1);
  finishFirstWrite.resolve();
  await oldSave;

  assert.equal(service.currentSnapshot().candidate?.contentHash, edited.candidate?.contentHash);
  assert.equal(diskBinding.candidateRevision, generated.candidate?.revision);
  await service.saveDraft(makeBinding(edited));

  assert.equal(saves.length, 2);
  assert.equal(saves[0]!.snapshot.candidate?.contentHash, generated.candidate?.contentHash);
  assert.equal(saves[1]!.expected.candidateHash, generated.candidate?.contentHash);
  assert.equal(saves[1]!.snapshot.candidate?.contentHash, edited.candidate?.contentHash);
  assert.match(
    Buffer.from(saves[1]!.draft.files.find((file) => file.path === "src/Overview.tsx")!.bytes).toString("utf8"),
    /Newer edit/,
  );
  assert.equal(service.currentSnapshot().candidate?.contentHash, edited.candidate?.contentHash);
});

test("rejects stale candidate-save identity before persistence", async () => {
  const workspace = makeWorkspace();
  const { service, saved } = createService({ snapshot: workspace, response: makeCandidate(workspace) });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const generated = await waitFor(service, "completed");
  const stale = makeBinding(generated);
  stale.expectedCandidateRevision = 1;
  await assert.rejects(service.saveDraft(stale), /candidate changed/i);
  assert.equal(saved.length, 0);
});

test("replaces editable source as a new candidate revision before draft save", async () => {
  const workspace = makeWorkspace();
  const { service, saved } = createService({ snapshot: workspace, response: makeCandidate(workspace) });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const generated = await waitFor(service, "completed");
  const edited = service.replaceCandidate(
    makeCandidate(workspace, "export default function Overview() { return <main>Author edit</main>; }"),
    makeBinding(generated),
  );
  assert.equal(edited.candidate?.revision, 1);
  assert.notEqual(edited.candidate?.contentHash, generated.candidate?.contentHash);
  assert.equal(edited.build, null);
  await service.saveDraft(makeBinding(edited));
  const draft = saved[0]!.draft as { files: Array<{ path: string; bytes: Uint8Array }> };
  assert.match(Buffer.from(draft.files.find((file) => file.path === "src/Overview.tsx")!.bytes).toString("utf8"), /Author edit/);
});

test("copies selected receipt-owned assets into the draft with main-derived file hashes", async () => {
  const image = new TextEncoder().encode("RIFFtestWEBP");
  const baseReceipt = makeReceipt();
  const receipt: PackEvidenceReceiptV1 = {
    ...baseReceipt,
    assetId: "asset-primary",
    representation: "icon",
    filePath: "source/evidence-primary.webp",
    byteCount: image.byteLength,
    sha256: sha256(image),
    supplyPurposes: ["local-review", "model-context", "pack-asset"],
  };
  const workspace = makeWorkspace([receipt]);
  const candidate = makeCandidate(workspace);
  candidate.selectedAssetIds = ["asset-primary"];
  candidate.components[0]!.assetIds = ["asset-primary"];
  const saved: Array<{ draft: unknown }> = [];
  const model = {
    isModelAvailable: () => true,
    async generatePackCandidate() { return candidate; },
  };
  const evidenceReader = {
    async read() {
      return { bytes: image, mimeType: "image/webp", licenseBytes: new TextEncoder().encode("Fixture license text.") };
    },
  };
  const store = {
    async saveDraft(_snapshot: unknown, draft: unknown) { saved.push({ draft }); },
  } as unknown as PackStore;
  const service = new PackCreatorService(workspace, { model, evidenceReader, store });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const generated = await waitFor(service, "completed");
  await service.saveDraft(makeBinding(generated));
  const draft = saved[0]!.draft as {
    manifest: { assets: Array<{ assetId: string; filePath: string }>; files: Array<{ path: string; sha256: string }> };
    files: Array<{ path: string; bytes: Uint8Array }>;
  };
  const asset = draft.manifest.assets[0]!;
  const assetBytes = draft.files.find((file) => file.path === asset.filePath)!.bytes;
  assert.equal(asset.assetId, "asset-primary");
  assert.deepEqual([...assetBytes], [...image]);
  assert.equal(draft.manifest.files.find((file) => file.path === asset.filePath)?.sha256, sha256(image));
});

test("an empty Component Pack draft saves, reports the save, and the build gate refuses it", async () => {
  const { componentPackStarterCandidate } = await import("../src/main/pack-creator-workspace.js");
  const workspace = makeWorkspace([]);
  const store = { async saveDraft() {} } as unknown as PackStore;
  const service = new PackCreatorService(workspace, {
    model: { isModelAvailable: () => true, async generatePackCandidate() { throw new Error("Not used."); } },
    evidenceReader: { async read() { throw new Error("Not used."); } },
    store,
  });

  const persisted: number[] = [];
  service.onPersisted((snapshot) => persisted.push(snapshot.revision));
  const draft = service.replaceCandidate(componentPackStarterCandidate(workspace), makeBinding(workspace));
  assert.deepEqual(draft.candidate?.output.components, []);
  assert.equal(service.isPersisted(), false, "a new revision is not saved yet");
  await service.saveDraft(makeBinding(draft));
  assert.equal(service.isPersisted(), true);
  assert.deepEqual(persisted, [draft.revision]);
  const { componentPackCoverage } = await import("../src/shared/pack-component-coverage.js");
  assert.ok(componentPackCoverage(draft).blockers.includes("Save a candidate with at least one reusable component."));
  await assert.rejects(service.buildForComponentAgent(makeBinding(draft), true),
    /Save a Component Pack coverage plan first/u);
});

test("fidelity reuse keeps only cases whose comparison inputs are unchanged", async () => {
  const { componentFidelityInputKey } = await import("../src/shared/pack-component-coverage.js");
  const { openFidelityCases } = await import("../src/main/pack-creator-workspace.js");
  const base = makeWorkspace();
  base.selectedEvidence = [{
    ...base.selectedEvidence[0]!,
    representation: "screenshot",
    renderProfile: base.brief.requestedCompatibility.renderProfiles[0]!,
    provenance: {
      kind: "public-web",
      url: "https://example.test/",
      workspaceId: base.workspaceId,
      workspaceRevision: base.revision,
      workspaceGeneration: 1,
      browserId: "11111111-1111-4111-8111-111111111111",
      browserOwnerGeneration: 1,
      navigationGeneration: 1,
      captureContext: {
        referenceId: "source-main",
        surfaceId: "overview",
        profileId: "desktop-light",
        stateId: "default",
        stateDescription: "Default overview",
      },
    },
  }];
  const candidate = makeCandidate(base);
  candidate.files[0]!.content =
    'import { shared } from "./shared";\nexport default function Overview() { return <main>{shared}</main>; }';
  candidate.files.push({
    path: "src/shared.ts",
    role: "source",
    content: 'export const shared = "overview";',
  });
  const snapshot = base;
  const item = {
    componentId: "overview",
    evidenceId: "evidence-primary",
    profileId: "desktop-light",
    stateId: "default",
  };
  const result = {
    ...item,
    status: "matched" as const,
    threshold: 0.01,
    differingPixelRatio: 0,
    differingPixels: 0,
    comparedPixels: 1,
    maskedPixelRatio: 0,
    dimensionDelta: { width: 0, height: 0 },
    evidencePaths: [],
    reason: null,
    comparedAt: "2026-01-01T00:00:00.000Z",
    inputKey: "",
  };
  const store = { async saveDraft() {} } as unknown as PackStore;
  const service = new PackCreatorService(snapshot, {
    model: { isModelAvailable: () => true, async generatePackCandidate() { throw new Error("Not used."); } },
    evidenceReader: { async read() { throw new Error("Not used."); } },
    store,
  });
  service.attachDraftEvidence(
    snapshot.selectedEvidence[0]!,
    { bytes: evidenceBytes(), mimeType: "text/plain" },
    makeBinding(snapshot),
  );
  const initial = service.replaceCandidate(candidate, makeBinding(service.currentSnapshot()));
  result.inputKey = componentFidelityInputKey(initial, item);
  (service as unknown as { snapshot: PackWorkspaceSnapshotV1 }).snapshot = {
    ...initial,
    fidelity: [result],
  };
  const unrelated = service.replaceCandidate({
    ...candidate,
    files: [...candidate.files, {
      path: "notes/reuse.md", role: "design", content: "Unrelated note.",
    }],
  }, makeBinding(service.currentSnapshot()));
  assert.equal(unrelated.fidelity?.length, 1);

  const changed = service.replaceCandidate({
    ...unrelated.candidate!.output,
    files: unrelated.candidate!.output.files.map((file) =>
      file.path === "src/shared.ts"
        ? { ...file, content: 'export const shared = "changed";' }
        : file),
  }, makeBinding(unrelated));
  assert.equal(changed.fidelity?.length, 0);
  assert.equal(openFidelityCases(changed).componentCases.length, 1);
  assert.notEqual(
    componentFidelityInputKey(snapshot, item),
    componentFidelityInputKey(changed, item),
  );
});

test("a blocked preview does not turn a saved draft into unsaved changes", async () => {
  const workspace = makeWorkspace();
  const { service, saved } = createService({ snapshot: workspace, response: makeCandidate(workspace) });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const generated = await waitFor(service, "completed");
  await service.saveDraft(makeBinding(generated));
  assert.equal(service.isPersisted(), true);
  const blocked = await service.requestPreview(
    makeBinding(generated),
    generated.candidate!.output.components[0]!.componentId,
    generated.brief.requestedCompatibility.renderProfiles[0]!.profileId,
  );
  assert.equal(blocked.preview.status, "blocked");
  assert.ok(blocked.revision > generated.revision);
  assert.equal(service.isPersisted(), true, "preview state is not Pack content");
  await service.saveDraft(makeBinding(blocked));
  assert.equal((saved.at(-1)!.expected as { workspaceRevision: number }).workspaceRevision, generated.revision,
    "the next save expects the revision that is on disk");
});

test("replaceCandidate infers selectedAssetIds and pack-asset receipt references from component.assetIds while rejecting unknown assets", async () => {
  const workspace = makeWorkspace();
  const assetReceipt = {
    ...workspace.selectedEvidence[0]!,
    evidenceId: "evidence-asset-1",
    assetId: "asset-icon-1",
    representation: "icon" as const,
    filePath: "references/icon-1.png",
    byteCount: 8,
    sha256: sha256(new Uint8Array(8)),
    renderProfile: null,
    supplyPurposes: ["local-review", "pack-asset"] as ("local-review" | "pack-asset")[],
  };
  const { service, saved } = createService({
    snapshot: workspace,
    response: makeCandidate(workspace),
  });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const generated = await waitFor(service, "completed");
  const withAsset = service.attachDraftEvidence(
    assetReceipt,
    { bytes: new Uint8Array(8), mimeType: "image/png" },
    makeBinding(generated),
  );
  const candidate = withAsset.candidate!.output;
  const updated = service.replaceCandidate({
    ...candidate,
    selectedAssetIds: [],
    selectedEvidenceIds: [workspace.selectedEvidence[0]!.evidenceId],
    components: candidate.components.map((component, index) =>
      index === 0 ? { ...component, assetIds: ["asset-icon-1"] } : component),
  }, makeBinding(withAsset));
  assert.deepEqual(updated.candidate!.output.selectedAssetIds, ["asset-icon-1"]);
  assert.ok(updated.candidate!.output.selectedEvidenceIds.includes("evidence-asset-1"));

  await service.saveDraft(makeBinding(updated));
  const savedDraft = saved.at(-1)!.draft as {
    manifest: { assets: Array<{ assetId: string; evidenceId: string }> };
  };
  assert.equal(savedDraft.manifest.assets.length, 1);
  assert.equal(savedDraft.manifest.assets[0]!.assetId, "asset-icon-1");
  assert.equal(savedDraft.manifest.assets[0]!.evidenceId, "evidence-asset-1");

  assert.throws(
    () => service.replaceCandidate({
      ...updated.candidate!.output,
      components: updated.candidate!.output.components.map((component, index) =>
        index === 0 ? { ...component, assetIds: ["fabricated-asset"] } : component),
    }, makeBinding(updated)),
    /Unknown link "fabricated-asset"/u,
  );
});

test("saveReference with an existing candidate adds the reference, clears stale build state, and preserves candidate output", async () => {
  const workspace = makeWorkspace();
  const { service, saved } = createService({
    snapshot: workspace,
    response: makeCandidate(workspace),
  });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const generated = await waitFor(service, "completed");
  const originalOutput = JSON.stringify(generated.candidate!.output);

  const updated = await service.saveReference(
    "reference-items",
    "http://127.0.0.1:55997/items",
    makeBinding(generated),
  );
  assert.ok(updated.brief.sourceIds.includes("reference-items"));
  assert.equal(updated.build, null);
  assert.equal(updated.preview.status, "not-run");
  assert.equal(JSON.stringify(updated.candidate!.output), originalOutput);
  assert.ok(saved.at(-1)?.draft, "saving a reference with a candidate persists through the draft path");
});
