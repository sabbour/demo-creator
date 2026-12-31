import assert from "node:assert/strict";
import test from "node:test";
import * as esbuild from "esbuild";
import { EventEmitter } from "node:events";
import type { ReferenceBrowserWindow } from "../src/main/reference-browser.js";
import type { PackWorkspaceSnapshotV1 } from "../src/shared/pack-creator.js";
import type { PackEvidenceReceiptV1, PackValidationInputHashesV1 } from "../src/shared/packs.js";
import { PackCreatorService, type PackCreatorServiceDependencies } from "../src/main/pack-creator-service.js";
import { PackCreatorWorkspaceService } from "../src/main/pack-creator-workspace.js";
import { PackCreatorBrowserOwnerRegistry } from "../src/main/pack-creator-owner.js";
import { PackCreatorEvidenceStore } from "../src/main/pack-creator-evidence.js";
import { encodeRgbaPng } from "../src/main/component-capture-tools.js";
import { PackBuildService, type PackBuildOutcomeV1 } from "../src/main/pack-build-service.js";
import { PackPreviewIsolationError } from "../src/main/pack-preview-host.js";
import type { PackConsumerSmokeAdapter } from "../src/main/pack-consumer-smoke-test.js";
import { createPackConsumerSmokeAdapter } from "../src/main/pack-consumer-smoke-adapter.js";
import { computePackValidationInputHashesV1, packEvidenceGapsV1, validatePackPackageBytesForFormat } from "../src/shared/pack-validation.js";
import type { PackConsumerCheckRecipeV1 } from "../src/shared/pack-usability.js";
import {
  packCoveragePageTypes,
  packCoveragePlanSchemaV1,
  packCoverageStates,
} from "../src/shared/pack-creator.js";
import {
  componentCaptureLink,
  componentPackCoverage,
  requiredCaptureReviewEvidenceIds,
  componentFidelityInputKey,
} from "../src/shared/pack-component-coverage.js";
import { packComponentBuildingBlockTaxonomy } from "../src/shared/pack-usability.js";
import { captureIdentityDigest, captureIdentitySelection, captureIdentityTuple, packCaptureIdentityMessage } from "../src/shared/pack-capture-identity.js";
import { PackStore, type PackDraftPackageV1 } from "../src/main/pack-store.js";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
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
  evidence?: ReturnType<typeof makeEvidenceMap>;
  response?: unknown;
  responsePromise?: Promise<unknown>;
  store?: PackStore;
  builder?: Pick<PackBuildService, "build">;
  library?: PackCreatorServiceDependencies["library"];
  previewHost?: PackCreatorServiceDependencies["previewHost"];
  consumerCheckAdapter?: PackConsumerSmokeAdapter;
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
  const evidence = options.evidence ?? makeEvidenceMap(snapshot.selectedEvidence);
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
    ...(options.consumerCheckAdapter ? { consumerCheckAdapter: options.consumerCheckAdapter } : {}),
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

test("capture preflight is atomic at evidence and identity limits", () => {
  const base = makeReceipt();
  for (const existingCount of [510, 511]) {
    const existing = Array.from({ length: existingCount }, (_, index) => ({
      ...base,
      evidenceId: `evidence-existing-${index}`,
      filePath: `references/evidence-existing-${index}.txt`,
      sha256: sha256(evidenceBytes(`existing-${index}`)),
    }));
    const service = createService({ receipts: existing }).service;
    const before = service.currentSnapshot();
    const group = Array.from({ length: 513 - existingCount }, (_, index) => ({
      ...base,
      evidenceId: `evidence-overflow-${existingCount}-${index}`,
      groupId: "capture-overflow",
      representation: ["screenshot", "dom", "styles"][index] as PackEvidenceReceiptV1["representation"],
      filePath: `references/evidence-overflow-${existingCount}-${index}.${index === 0 ? "png" : "txt"}`,
    }));
    assert.throws(() => service.attachDraftEvidenceGroup(group.map((receipt) => ({
      receipt, bytes: evidenceBytes(), mimeType: "text/plain",
    })), makeBinding(before)), /Too big/u);
    assert.deepEqual(service.currentSnapshot(), before);
  }

  const session = {
    sessionId: "capture-session-full",
    origin: "https://example.test",
    tuples: Array.from({ length: 128 }, (_, index) => ({
      groupId: `capture-${index}`,
      documentUrl: `https://example.test/page-${index}`,
      documentHash: sha256(evidenceBytes(`document-${index}`)),
      resources: [],
    })),
    frozen: false,
    digest: null,
  };
  const identityService = createService({ snapshot: { ...makeWorkspace([]), captureSession: session } }).service;
  const identityBefore = identityService.currentSnapshot();
  assert.throws(() => identityService.recordCaptureIdentity(
    "capture-overflow",
    captureIdentityTuple("capture-overflow", {
      documentUrl: "https://example.test/overflow",
      documentHash: sha256(evidenceBytes("overflow")),
      resources: [],
    }),
    "https://example.test/overflow",
  ), /Too big/u);
  assert.deepEqual(identityService.currentSnapshot(), identityBefore);

  const fullBytes = new Uint8Array(32 * 1024 * 1024);
  const byteLimitReceipt = { ...base, byteCount: fullBytes.byteLength, sha256: sha256(fullBytes) };
  const byteLimitService = createService({ receipts: [] }).service;
  const byteLimitBefore = byteLimitService.attachDraftEvidence(byteLimitReceipt,
    { bytes: fullBytes, mimeType: "text/plain" }, makeBinding(byteLimitService.currentSnapshot()));
  assert.throws(() => byteLimitService.attachDraftEvidence(makeReceipt("overflow-bytes"),
    { bytes: evidenceBytes(), mimeType: "text/plain" }, makeBinding(byteLimitBefore)),
    /exceeds the workspace storage limit/u);
  assert.deepEqual(byteLimitService.currentSnapshot(), byteLimitBefore);
});

const componentComparisonPng = encodeRgbaPng(1, 1, new Uint8Array([0, 0, 0, 255]));

function makeComponentComparisonWorkspace() {
  const workspace = makeWorkspace();
  const profile = workspace.brief.requestedCompatibility.renderProfiles[0]!;
  workspace.selectedEvidence = [{
    ...workspace.selectedEvidence[0]!,
    representation: "screenshot",
    filePath: "source/evidence-primary.png",
    byteCount: componentComparisonPng.byteLength,
    sha256: sha256(componentComparisonPng),
    renderProfile: profile,
    captureGeometry: {
      cssWidth: profile.width, cssHeight: profile.height, pixelRatio: profile.dpr,
      crop: { x: 0, y: 0, width: 1, height: 1 },
    },
    provenance: {
      kind: "public-web", url: "https://example.test/", workspaceId: workspace.workspaceId,
      workspaceRevision: workspace.revision, workspaceGeneration: 1,
      browserId: "11111111-1111-4111-8111-111111111111", browserOwnerGeneration: 1, navigationGeneration: 1,
      captureContext: {
        referenceId: "source-main", surfaceId: "overview", profileId: profile.profileId,
        stateDescription: "Default overview",
      },
    },
  }];
  return workspace;
}

function createComponentComparisonService() {
  const snapshot = makeComponentComparisonWorkspace();
  const evidence = makeEvidenceMap(snapshot.selectedEvidence);
  evidence.set("evidence-primary", {
    ...evidence.get("evidence-primary")!,
    bytes: new Uint8Array(componentComparisonPng),
    mimeType: "image/png",
  });
  return createService({ snapshot, evidence, response: makeCandidate(snapshot) });
}

test("visual option keeps missing and stale fidelity cases blocked", async () => {
  const { service, snapshot: workspace } = createComponentComparisonService();
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const generated = await waitFor(service, "completed");
  const stale = {
    componentId: generated.candidate!.output.components[0]!.componentId,
    evidenceId: generated.selectedEvidence[0]!.evidenceId,
    profileId: generated.candidate!.output.compatibility.renderProfiles[0]!.profileId,
    stateId: generated.candidate!.output.components[0]!.supportedStates[0]!.stateId,
    status: "matched" as const,
    threshold: 0.05,
    differingPixelRatio: 0,
    differingPixels: 0,
    comparedPixels: 1,
    maskedPixelRatio: 0,
    dimensionDelta: { width: 0, height: 0 },
    evidencePaths: [],
    reason: null,
    comparedAt: "2026-01-01T00:00:00.000Z",
    inputKey: "stale",
  };
  (service as unknown as { snapshot: PackWorkspaceSnapshotV1 }).snapshot = {
    ...generated,
    fidelity: [stale],
  };

  const changed = service.setStrictVisual(makeBinding(generated), false);
  assert.equal(changed.strictVisual, false);
  assert.equal(changed.fidelity?.[0]?.status, "evidence-missing");
  assert.equal(changed.fidelity?.[0]?.inputKey, "stale");
  const draft = (service as unknown as { draftPackage: PackDraftPackageV1 }).draftPackage;
  const fidelity = draft.manifest.validation.find((record) => record.check === "fidelity");
  assert.equal(fidelity?.status, "blocked");
});

test("legacy component failures need structured text evidence before becoming warnings", async () => {
  const { service, snapshot: workspace } = createComponentComparisonService();
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const generated = await waitFor(service, "completed");
  const component = generated.candidate!.output.components[0]!;
  const result = {
    componentId: component.componentId,
    evidenceId: generated.selectedEvidence[0]!.evidenceId,
    profileId: generated.candidate!.output.compatibility.renderProfiles[0]!.profileId,
    stateId: component.supportedStates[0]!.stateId,
    status: "differences-found" as const,
    threshold: 0.05,
    differingPixelRatio: 0.08,
    differingPixels: 8,
    comparedPixels: 100,
    maskedPixelRatio: 0,
    dimensionDelta: { width: 0, height: 0 },
    evidencePaths: [],
    reason: "The text check found 1 difference: missing Name.",
    comparedAt: "2026-01-01T00:00:00.000Z",
  };
  const keyed = { ...result, inputKey: componentFidelityInputKey(generated, result) };
  (service as unknown as { snapshot: PackWorkspaceSnapshotV1 }).snapshot = {
    ...generated, fidelity: [keyed],
  };
  const changed = service.setStrictVisual(makeBinding(generated), false);
  assert.equal(changed.fidelity?.[0]?.status, "evidence-missing");
  const positionDifference = [{
    text: "$capture.text.0", property: "position" as const, source: "4,20", preview: "10,20",
  }];
  (service as unknown as { snapshot: PackWorkspaceSnapshotV1 }).snapshot = {
    ...changed, fidelity: [{
      ...keyed,
      reason: "The text check found 1 difference: $capture.text.0 position: source 4,20; preview 10,20.",
      textDifferences: positionDifference,
    }],
  };
  const strict = service.setStrictVisual(makeBinding(changed), true);
  assert.equal(strict.fidelity?.[0]?.status, "differences-found");
  const relaxed = service.setStrictVisual(makeBinding(strict), false);
  assert.equal(relaxed.fidelity?.[0]?.status, "warning");
  const relaxedDraft = (service as unknown as { draftPackage: PackDraftPackageV1 }).draftPackage;
  const relaxedJson = JSON.stringify([
    relaxed.fidelity,
    relaxedDraft.files.map((file) => new TextDecoder().decode(file.bytes)),
  ]);
  assert.match(relaxedJson, /\$capture\.text\.0/u);
  assert.doesNotMatch(relaxedJson, /missing Name|Private row/u);
});

test("consumer smoke render identifies the synthetic component as missing evidence", async () => {
  const workspace = makeWorkspace();
  const { service, saved } = createService({
    snapshot: workspace,
    response: makeCandidate(workspace),
  });
  service.start({
    binding: makeBinding(service.currentSnapshot()),
    review: makeReview(service.currentSnapshot()),
  });
  const generated = await waitFor(service, "completed");
  await service.saveDraft(makeBinding(generated));
  const draftPackage = saved[0]!.draft as PackDraftPackageV1;
  let receivedSnapshot: PackWorkspaceSnapshotV1 | undefined;
  let receivedDraft: PackDraftPackageV1 | undefined;
  const builder = {
    async build(snapshot: PackWorkspaceSnapshotV1, draft: PackDraftPackageV1) {
      receivedSnapshot = snapshot;
      receivedDraft = draft;
      return {
        result: { status: "failed", reason: "stop" },
      } as PackBuildOutcomeV1;
    },
  };
  const adapter = createPackConsumerSmokeAdapter({
    model: {} as never,
    builder,
    renderer: {} as never,
    claimBinding: () => () => {},
    sha256,
  });
  const recipe: PackConsumerCheckRecipeV1 = {
    schemaVersion: 1,
    kind: "static",
    recipeId: "static",
    seed: "seed",
    templateId: "overview",
    profileId: "desktop-light",
    requiredComponentIds: ["overview"],
    expectedVisibleResults: ["one", "two"],
    inputs: [
      { inputId: "one", values: { title: "one" } },
      { inputId: "two", values: { title: "two" } },
    ],
    steps: [
      { kind: "render", inputId: "one" },
      { kind: "render", inputId: "two" },
    ],
  };

  await assert.rejects(
    adapter.render({
      kit: draftPackage,
      workspace: service.currentSnapshot(),
      recipe,
      output: {
        files: [{
          path: "consumer/smoke.tsx",
          content: "export default function Smoke() { return <main>Smoke</main>; }",
        }],
        usage: { modelRequests: 1, toolCalls: 0 },
      },
      inputIndex: 0,
      signal: new AbortController().signal,
    }),
    /The isolated consumer render could not build: stop/u,
  );

  assert.ok(receivedDraft);
  const component = receivedSnapshot?.candidate?.output.components.find(
    (item) => item.componentId === "consumer-smoke",
  );
  assert.deepEqual(component?.evidenceIds, []);
  assert.deepEqual(component?.assetIds, []);
  assert.deepEqual(
    receivedSnapshot?.candidate?.output.findings.filter(
      (finding) => finding.code === "required-evidence" &&
        finding.componentId === "consumer-smoke",
    ),
    [{
      code: "required-evidence",
      severity: "warning",
      message: "The consumer smoke composition has no reviewed capture evidence.",
      componentId: "consumer-smoke",
      path: null,
    }],
  );
});

test("consumer smoke adapter filters source maps and retries until preview inspection is ready", async () => {
  const workspace = makeWorkspace();
  const { service, saved } = createService({
    snapshot: workspace,
    response: makeCandidate(workspace),
  });
  service.start({
    binding: makeBinding(service.currentSnapshot()),
    review: makeReview(service.currentSnapshot()),
  });
  const generated = await waitFor(service, "completed");
  await service.saveDraft(makeBinding(generated));
  const draftPackage = saved[0]!.draft as PackDraftPackageV1;
  let previewResources: string[] = [];
  let inspections = 0;
  const adapter = createPackConsumerSmokeAdapter({
    model: {} as never,
    builder: new PackBuildService({
      resolveDirectory: process.cwd(),
      loadEsbuild: async () => esbuild,
    }),
    renderer: {
      async open(input) {
        previewResources = input.resources.map((resource) => resource.path);
        return {
          binding: input.binding,
          send() {},
          setLayout() {},
          async close() {},
        };
      },
      async inspectConsumer() {
        inspections++;
        if (inspections === 1) throw new Error("isolated consumer preview is unavailable");
        return { identities: [], visibleText: ["Smoke"] };
      },
      async driveConsumerControl() {},
    },
    claimBinding: () => () => {},
    sha256,
  });

  const recipe = {
    schemaVersion: 1,
    kind: "static",
    recipeId: "static",
    seed: "seed",
    templateId: "overview",
    profileId: "desktop-light",
    requiredComponentIds: ["overview"],
    expectedVisibleResults: ["Smoke"],
    inputs: [{ inputId: "one", values: { content: "Smoke" } }],
    steps: [{ kind: "render", inputId: "one" }],
  } satisfies PackConsumerCheckRecipeV1;
  const output = {
    files: [
      {
        path: "consumer/smoke.tsx",
        content: 'import "./smoke.css"; export default function Smoke() { return <main>Smoke</main>; }',
      },
      {
        path: "consumer/smoke.css",
        content: "main { display: block; }",
      },
    ],
    usage: { modelRequests: 1, toolCalls: 0 },
  };
  const rendered = await adapter.render({
    kit: draftPackage,
    workspace: generated,
    recipe,
    output,
    inputIndex: 0,
    signal: new AbortController().signal,
  });

  assert.deepEqual(rendered.visibleText, ["Smoke"]);
  assert.equal(inspections, 2);
  assert.ok(previewResources.includes("build/consumer-smoke.js"));
  assert.ok(previewResources.includes("build/consumer-smoke.css"));
  assert.ok(!previewResources.includes("build/consumer-smoke.js.map"));
});

test("consumer smoke adapter waits for the next dataset DOM after render", async () => {
  const workspace = makeWorkspace();
  const { service, saved } = createService({
    snapshot: workspace,
    response: makeCandidate(workspace),
  });
  service.start({
    binding: makeBinding(service.currentSnapshot()),
    review: makeReview(service.currentSnapshot()),
  });
  const generated = await waitFor(service, "completed");
  await service.saveDraft(makeBinding(generated));
  const draftPackage = saved[0]!.draft as PackDraftPackageV1;
  let requestedText = "";
  let renderedText = "one";
  let inspectionsSinceSend = 0;
  const adapter = createPackConsumerSmokeAdapter({
    model: {} as never,
    builder: new PackBuildService({
      resolveDirectory: process.cwd(),
      loadEsbuild: async () => esbuild,
    }),
    renderer: {
      async open(input) {
        return {
          binding: input.binding,
          send(command) {
            if (command.kind !== "render" || typeof command.snapshot.fixture !== "object" ||
                command.snapshot.fixture === null || Array.isArray(command.snapshot.fixture)) return;
            const content = command.snapshot.fixture.content;
            requestedText = typeof content === "string" ? content : "";
            inspectionsSinceSend = 0;
          },
          setLayout() {},
          async close() {},
        };
      },
      async inspectConsumer() {
        inspectionsSinceSend++;
        if (inspectionsSinceSend > 1) renderedText = requestedText;
        return { identities: [], visibleText: [renderedText] };
      },
      async driveConsumerControl() {},
    },
    claimBinding: () => () => {},
    sha256,
  });
  const recipe = {
    schemaVersion: 1,
    kind: "static",
    recipeId: "static",
    seed: "seed",
    templateId: "overview",
    profileId: "desktop-light",
    requiredComponentIds: ["overview"],
    expectedVisibleResults: ["one", "two"],
    inputs: [
      { inputId: "one", values: { content: "one" } },
      { inputId: "two", values: { content: "two" } },
    ],
    steps: [
      { kind: "render", inputId: "one" },
      { kind: "render", inputId: "two" },
    ],
  } satisfies PackConsumerCheckRecipeV1;
  const output = {
    files: [{
      path: "consumer/smoke.tsx",
      content: "export default function Smoke() { return <main>Smoke</main>; }",
    }],
    usage: { modelRequests: 1, toolCalls: 0 },
  };

  const first = await adapter.render({
    kit: draftPackage,
    workspace: generated,
    recipe,
    output,
    inputIndex: 0,
    signal: new AbortController().signal,
  });
  const renderedAgain = await adapter.render({
    kit: draftPackage,
    workspace: generated,
    recipe,
    output,
    inputIndex: 1,
    signal: new AbortController().signal,
  });

  assert.ok(first.visibleText.some((line) => line.includes("one")));
  assert.ok(renderedAgain.visibleText.some((line) => line.includes("two")));
});

test("a deferred component build skips the consumer model and saves a later host check", async () => {
  let agentCalls = 0;
  const adapter: PackConsumerSmokeAdapter = {
    async runAgent({ recipe }) {
      agentCalls++;
      return {
        files: [{
          path: "consumer/smoke.tsx",
          content: 'import Template from "kit-template"; export default () => <Template />;',
        }],
        usage: { modelRequests: 1, toolCalls: 1 },
      };
    },
    async render({ recipe, inputIndex, kit }) {
      const text = Object.values(recipe.inputs[inputIndex]!.values)
        .filter((value): value is string => typeof value === "string");
      const manifest = JSON.parse(new TextDecoder().decode(
        kit.files.find((file) => file.path === kit.manifest.consumerManifestPath)!.bytes,
      ));
      return { identities: manifest.identityMap, visibleText: text };
    },
  };
  const receipt = {
    ...makeReceipt(),
    representation: "screenshot" as const,
    renderProfile: makeWorkspace().brief.requestedCompatibility.renderProfiles[0]!,
    captureGeometry: { cssWidth: 1280, cssHeight: 800, pixelRatio: 1, crop: { x: 0, y: 0, width: 1, height: 1 } },
    provenance: {
      kind: "public-web" as const,
      url: "https://example.test/overview",
      workspaceId: "workspace-main",
      workspaceRevision: 0,
      workspaceGeneration: 1,
      browserId: "e6312725-7228-4a2d-bcb9-8485808d8432",
      browserOwnerGeneration: 1,
      navigationGeneration: 1,
      captureContext: {
        referenceId: "source-main",
        surfaceId: "overview",
        profileId: "desktop-light",
        stateId: "default",
        stateDescription: "Default view",
      },
    },
  };
  const workspace = makeWorkspace();
  const candidate = makeCandidate(workspace);
  candidate.files.push({
    path: "DESIGN.md",
    role: "design",
    content: "## Page and form patterns\n\n- Overview.",
  }, {
    path: "design/values.json",
    role: "tokens",
    content: JSON.stringify({
      schemaVersion: 1,
      categories: {
        spacing: [{
          role: "gap",
          value: "16px",
          evidenceId: receipt.evidenceId,
        }],
      },
    }),
  }, {
    path: "design/patterns.json",
    role: "layout",
    content: JSON.stringify({
      schemaVersion: 1,
      patterns: [{
        patternId: "overview-page",
        name: "Overview",
        type: "detail-overview",
        componentIds: ["overview"],
        tokenIds: [],
        evidence: [{
          sourceUrl: receipt.provenance.url,
          evidenceId: receipt.evidenceId,
          profileId: "desktop-light",
          stateId: "default",
        }],
        layouts: [{
          profileId: "desktop-light",
          stateId: "default",
          breakpoint: { minWidth: 320, maxWidth: 1280 },
          regions: [{
            regionId: "content",
            role: "content",
            parentRegionId: null,
            order: 0,
            bounds: { x: 0, y: 0, width: 320, height: 200 },
            columns: 1,
            alignment: "stretch",
            density: "comfortable",
            scroll: "none",
            sticky: false,
            spacingTokenIds: [],
            componentPlacementIds: ["overview-placement"],
          }],
          placements: [{
            placementId: "overview-placement",
            componentId: "overview",
            regionId: "content",
            variantId: null,
            stateId: "default",
            order: 0,
            bounds: { x: 0, y: 0, width: 320, height: 200 },
          }],
          form: null,
        }],
      }],
    }),
  });
  const { service } = createService({
    snapshot: workspace,
    response: candidate,
    consumerCheckAdapter: adapter,
  });
  service.start({
    binding: makeBinding(service.currentSnapshot()),
    review: makeReview(service.currentSnapshot()),
  });
  const generated = await waitFor(service, "completed");
  await service.saveDraft(makeBinding(generated));
  const internals = service as unknown as {
    snapshot: PackWorkspaceSnapshotV1;
    draftPackage: PackDraftPackageV1;
  };
  assert.equal(service.consumerKitDigest()?.packageContentHash, validatePackPackageBytesForFormat(
    new TextEncoder().encode(internals.draftPackage.manifestYaml),
    internals.draftPackage.files.map((file) => ({ ...file, kind: "file" as const })),
    sha256,
  ).contentHash);
  const build: NonNullable<PackWorkspaceSnapshotV1["build"]> = {
    schemaVersion: 1,
    status: "succeeded",
    binding: internals.draftPackage.manifest.build.binding,
    runtime: internals.draftPackage.manifest.build.runtime,
    options: internals.draftPackage.manifest.build.options,
    diagnostics: [],
    outputs: [{
      path: "build/overview.js",
      role: "built-js",
      mime: "text/javascript",
      sha256: "a".repeat(64),
      byteCount: 1,
    }],
    buildHash: "b".repeat(64),
  };
  internals.snapshot = { ...internals.snapshot, build };
  internals.draftPackage = {
    ...internals.draftPackage,
    manifest: {
      ...internals.draftPackage.manifest,
      consumerManifestPath: "consumer/manifest.json",
    },
    files: internals.draftPackage.files.map((file) => file.path === "consumer/manifest.json"
      ? {
          ...file,
          bytes: new TextEncoder().encode(JSON.stringify({
            schemaVersion: 2,
            packId: "sample-pack",
            packVersion: "0.1.0",
            dependencies: [],
            dependencyIcons: [],
            componentIconUsage: [],
            templateIconUsage: [],
            dependencyComponents: [],
            dependencyTokens: [],
            components: [{
              componentId: "overview",
              sourcePath: "src/Overview.tsx",
              exportName: "Overview",
              usage: "Overview",
              supportedProfiles: ["desktop-light"],
              api: { props: [], slots: [], events: [], variants: [], states: [] },
              examplePath: "consumer/example.tsx",
            }],
            templates: [{
              templateId: "overview",
              patternId: "overview",
              sourcePath: "consumer/overview.tsx",
              exportName: "OverviewTemplate",
              usage: "Overview template",
              supportedProfiles: ["desktop-light"],
              api: { props: [], slots: [], events: [], variants: [], states: [] },
              slots: [],
              examplePath: "consumer/example.tsx",
            }],
            identityMap: [{
              identityId: "overview-desktop-light-overview",
              templateId: "overview",
              componentId: "overview",
              placementId: "overview-placement",
              regionId: "content",
              exportName: "Overview",
            }],
            tokenFiles: { css: "consumer/tokens.css", json: "consumer/tokens.json" },
            tokens: [],
            patterns: "design/patterns.json",
            guide: "consumer/guide.md",
            readme: "consumer/README.md",
          })),
        }
      : file),
  };
  const plan = packCoveragePlanSchemaV1.parse({
    schemaVersion: 1,
    buildingBlocks: packComponentBuildingBlockTaxonomy.map((blockId) => blockId === "detail-overview-page"
      ? {
        blockId,
        status: "supported",
        componentIds: ["overview"],
        patternIds: ["overview-page"],
        evidenceIds: [receipt.evidenceId],
        reason: null,
      }
      : {
        blockId,
        status: "absent",
        componentIds: [],
        patternIds: [],
        evidenceIds: [receipt.evidenceId],
        reason: "Not present.",
      }),
    pages: Object.fromEntries(Object.keys(packCoveragePageTypes).map((page) => [
      page,
      page === "detail-overview"
        ? { status: "planned", patternIds: ["overview-page"] }
        : { status: "not-present", reason: "Not present.", evidenceIds: [receipt.evidenceId] },
    ])),
    components: [{
      componentId: "overview",
      states: Object.fromEntries(packCoverageStates.map((state) => [state, state === "default"
        ? { status: "capture", stateId: "default" }
        : { status: "not-applicable", reason: "Not applicable.", evidenceIds: [] }])),
    }],
  });
  const fidelityCase = {
    evidenceId: receipt.evidenceId,
    componentId: "overview",
    profileId: "desktop-light",
    stateId: "default",
  } as const;
  const patternCase = {
    evidenceId: receipt.evidenceId,
    patternId: "overview-page",
    profileId: "desktop-light",
    stateId: "default",
  } as const;
  const completeSnapshot = {
    ...internals.snapshot,
    selectedEvidence: [receipt],
    coveragePlan: plan,
  };
  internals.snapshot = {
    ...completeSnapshot,
    fidelity: [{
      ...fidelityCase,
      status: "matched",
      threshold: 0.05,
      differingPixelRatio: 0,
      differingPixels: 0,
      comparedPixels: 1,
      maskedPixelRatio: 0,
      dimensionDelta: { width: 0, height: 0 },
      evidencePaths: [],
      reason: null,
      comparedAt: new Date().toISOString(),
      inputKey: componentFidelityInputKey(completeSnapshot, fidelityCase),
    }],
    patternFidelity: [{
      ...patternCase,
      status: "matched",
      threshold: 0.05,
      differingPixelRatio: 0,
      evidencePaths: [],
      reason: null,
      comparedAt: new Date().toISOString(),
      inputKey: componentFidelityInputKey(completeSnapshot, patternCase),
      structureDifferences: [],
    }],
  };
  const current = internals.snapshot;
  const built = await service.buildForComponentAgent(
    makeBinding(current),
    false,
    undefined,
    undefined,
    undefined,
    { deferConsumerCheck: true },
  );
  assert.equal(built.build?.status, "succeeded");
  assert.equal(agentCalls, 0);
  await assert.rejects(
    service.runConsumerCheck(makeBinding(built), "unavailable-model"),
    (error: unknown) => error instanceof Error &&
      "code" in error && error.code === "model-failure" &&
      error.message === "Select an available model before the consumer smoke test.",
  );
  assert.equal(agentCalls, 0);
  const checked = await service.runConsumerCheck(makeBinding(built), "model-live");
  assert.equal(checked.consumerCheck?.status, "passed");
  assert.equal(agentCalls, 1);
  const checkedAgain = await service.runConsumerCheck(makeBinding(checked), "unavailable-model");
  assert.deepEqual(checkedAgain.consumerCheck, checked.consumerCheck);
  assert.equal(agentCalls, 1);
  (service as unknown as { snapshot: PackWorkspaceSnapshotV1 }).snapshot = {
    ...checkedAgain,
    consumerCheck: {
      ...checkedAgain.consumerCheck!,
      recipe: { ...checkedAgain.consumerCheck!.recipe, recipeId: "changed-recipe" },
    },
  };
  const changedRecipe = await service.runConsumerCheck(makeBinding(service.currentSnapshot()), "model-live");
  assert.equal(changedRecipe.consumerCheck?.status, "passed");
  assert.equal(changedRecipe.consumerCheck?.recipe.recipeId, checked.consumerCheck?.recipe.recipeId);
  assert.equal(agentCalls, 2);
  (service as unknown as { snapshot: PackWorkspaceSnapshotV1 }).snapshot = {
    ...changedRecipe,
    consumerCheck: {
      ...changedRecipe.consumerCheck!,
      kitDigest: {
        ...changedRecipe.consumerCheck!.kitDigest,
        dependencyContentHashes: ["c".repeat(64)],
      },
    },
  };
  assert.ok(service.libraryAcceptanceData(makeBinding(service.currentSnapshot())).blockers.some((blocker) =>
    blocker.includes("The resolved kit or consumer checker changed.")));
  const changedKit = await service.runConsumerCheck(makeBinding(service.currentSnapshot()), "model-live");
  assert.equal(changedKit.consumerCheck?.status, "passed");
  assert.deepEqual(changedKit.consumerCheck?.kitDigest.dependencyContentHashes, []);
  assert.equal(agentCalls, 3);
  (service as unknown as { snapshot: PackWorkspaceSnapshotV1 }).snapshot = {
    ...changedKit,
    consumerCheck: { ...changedKit.consumerCheck!, checkerVersion: "old-checker" },
  };
  assert.ok(service.libraryAcceptanceData(makeBinding(service.currentSnapshot())).blockers.some((blocker) =>
    blocker.includes("The resolved kit or consumer checker changed.")));
  const changedChecker = await service.runConsumerCheck(makeBinding(service.currentSnapshot()), "model-live");
  assert.equal(changedChecker.consumerCheck?.status, "passed");
  assert.equal(agentCalls, 4);
});

test("disk-backed reopen accepts an old checker version and requires a fresh consumer check", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "pack-consumer-checker-"));
  try {
    const store = new PackStore(directory);
    const workspace = makeWorkspace();
    const { service } = createService({ snapshot: workspace, store });
    const candidate = service.replaceCandidate(makeCandidate(workspace), makeBinding(workspace));
    await service.saveDraft(makeBinding(candidate));
    const stored = (await store.loadWorkspace(workspace.workspaceId))!;
    const digest = service.consumerKitDigest()!;
    const historical = {
      schemaVersion: 1 as const,
      recipe: {
        schemaVersion: 1 as const, kind: "static" as const, recipeId: "static-overview",
        seed: "historical-seed", templateId: "overview", profileId: "desktop-light",
        requiredComponentIds: ["overview"], expectedVisibleResults: ["alpha", "beta"],
        inputs: [{ inputId: "first", values: { content: "alpha" } }, { inputId: "second", values: { content: "beta" } }],
        steps: [{ kind: "render" as const, inputId: "first" }, { kind: "render" as const, inputId: "second" }],
      },
      status: "passed" as const,
      limitsUsed: { elapsedMs: 1, modelRequests: 1, toolCalls: 1 },
      timings: { startedAt: "2026-01-01T00:00:00.000Z", completedAt: "2026-01-01T00:00:00.000Z", elapsedMs: 1 },
      failureReasons: [], checkerVersion: "0.9.0", kitDigest: digest,
    };
    await store.saveDraft({ ...stored.snapshot, consumerCheck: historical }, stored.draftPackage!, {
      workspaceRevision: stored.snapshot.revision, candidateId: stored.snapshot.candidate!.candidateId,
      candidateRevision: stored.snapshot.candidate!.revision, candidateHash: stored.snapshot.candidate!.contentHash,
    });
    const reopened = (await new PackStore(directory).loadWorkspace(workspace.workspaceId))!;
    assert.deepEqual(reopened.snapshot.consumerCheck, historical);
    const reopenedService = new PackCreatorService(reopened.snapshot, {
      model: { isModelAvailable: () => true, generatePackCandidate: async () => null },
      evidenceReader: { read: async () => ({ mimeType: "text/plain", bytes: evidenceBytes() }) },
      store,
      consumerCheckAdapter: {
        async runAgent() { throw new Error("The old checker must not run on reopen."); },
        async render() { throw new Error("The old checker must not run on reopen."); },
      },
    }, reopened.draftPackage);
    assert.equal(reopenedService.isPersisted(), true);
    assert.deepEqual(reopenedService.consumerKitDigest(), digest);
    assert.ok(reopenedService.libraryAcceptanceData(makeBinding(reopened.snapshot)).blockers.some((blocker) =>
      blocker.includes("The resolved kit or consumer checker changed.")));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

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

test("adding a screen to the approved brief keeps earlier screen and state commitments", () => {
  const workspace = makeWorkspace();
  const { service } = createService({ snapshot: workspace });
  const coveragePlan = packCoveragePlanSchemaV1.parse({
    schemaVersion: 1,
    pages: { "detail-overview": {
      status: "planned", patternIds: ["overview"], requiredPatternIds: ["overview"],
    } },
    components: [{ componentId: "overview", states: {
      default: { status: "capture", stateId: "default" },
      "focus-visible": { status: "capture", stateId: "focus-visible" },
    } }],
  });
  const planned = service.updateCoveragePlan(coveragePlan, makeBinding(workspace));
  const updated = service.updateBrief({
    ...planned.brief,
    surfaces: [...planned.brief.surfaces, { surfaceId: "details", description: "Details" }],
  }, makeBinding(planned));
  assert.deepEqual(updated.coveragePlan, coveragePlan);
  assert.deepEqual(updated.selectedEvidence, planned.selectedEvidence);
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

test("restored selected evidence remains linkable before a new candidate is saved", async () => {
  const receipt = makeReceipt();
  const workspace = makeWorkspace([receipt]);
  const candidate = makeCandidate(workspace);
  candidate.selectedEvidenceIds = [receipt.evidenceId];
  candidate.components[0]!.evidenceIds = [receipt.evidenceId];
  const bytes = new Uint8Array(evidenceBytes());
  const service = new PackCreatorService(workspace, {
    model: {
      isModelAvailable: () => true,
      generatePackCandidate: async () => { throw new Error("Not used."); },
    },
    evidenceReader: {
      async read() { throw new Error("Not used."); },
    },
    store: { async saveDraft() {} } as unknown as PackStore,
  }, null, true, [{
    receipt,
    bytes,
    mimeType: "image/png",
  }]);

  const replaced = service.replaceCandidate(candidate, makeBinding(workspace));
  assert.deepEqual(
    replaced.candidate?.output.components[0]?.evidenceIds,
    [receipt.evidenceId],
  );
  assert.deepEqual(
    replaced.candidate?.output.selectedEvidenceIds,
    [receipt.evidenceId],
  );
});

test("fidelity reuse keeps only cases whose comparison inputs are unchanged", async () => {
  const { componentFidelityInputKey } = await import("../src/shared/pack-component-coverage.js");
  const { openFidelityCases } = await import("../src/main/pack-creator-workspace.js");
  const base = makeComponentComparisonWorkspace();
  const candidate = makeCandidate(base);
  candidate.files[0]!.content =
    'import { shared } from "./shared";\nexport default function Overview() { return <main>{shared}</main>; }';
  candidate.files.push({
    path: "src/shared.ts",
    role: "source",
    content: 'export const shared = "overview";',
  });

  test("candidate validation keeps matching passing fidelity results", async () => {
    const { service, snapshot: workspace } = createComponentComparisonService();
    service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
    const generated = await waitFor(service, "completed");
    const internals = service as unknown as {
      snapshot: PackWorkspaceSnapshotV1;
      draftPackage: PackDraftPackageV1;
    };
    const item = {
      evidenceId: "evidence-primary",
      componentId: "overview",
      profileId: "desktop-light",
      stateId: "default",
    } as const;
    const fidelity = [{
      ...item,
      status: "matched" as const,
      threshold: 0.05,
      differingPixelRatio: 0,
      differingPixels: 0,
      comparedPixels: 1,
      maskedPixelRatio: 0,
      dimensionDelta: { width: 0, height: 0 },
      evidencePaths: [],
      reason: null,
      comparedAt: new Date().toISOString(),
      inputKey: componentFidelityInputKey(generated, item),
    }];
    internals.snapshot = { ...generated, fidelity };
    const fidelityHashes = Object.fromEntries(
      Object.entries(computePackValidationInputHashesV1(internals.draftPackage.manifest, sha256)).reverse(),
    ) as PackValidationInputHashesV1;
    const report = new TextEncoder().encode(JSON.stringify({
      schemaVersion: 1,
      validationId: "validation-fidelity",
      check: "fidelity",
      testId: "pack-fidelity-v1",
      testVersion: "1.0.0",
      status: "passing",
      inputHashes: fidelityHashes,
      scope: "product-capture",
      fidelityThreshold: 0.05,
      reason: null,
      effectiveMode: null,
      evidence: [],
      details: {},
    }));
    internals.draftPackage.files.push(
      { path: "checks/fidelity.json", bytes: report },
    );
    internals.draftPackage.manifest.files.push(
      {
        path: "checks/fidelity.json", role: "test-evidence", mime: "application/json",
        byteCount: report.byteLength, sha256: sha256(report),
      },
    );
    internals.draftPackage.manifest.validation = internals.draftPackage.manifest.validation.map((record) =>
      record.check === "fidelity" ? {
        ...record,
        status: "passing",
        reason: null,
        evidencePaths: ["checks/fidelity.json"],
        inputHashes: fidelityHashes,
        fidelityThreshold: 0.05,
      } : record);
    const validated = await service.validateCandidate(makeBinding(internals.snapshot));
    assert.equal(validated.fidelity?.length, 1);
    assert.equal(validated.patternFidelity?.length ?? 0, 0);
    assert.equal(
      (service as unknown as { draftPackage: PackDraftPackageV1 }).draftPackage
        .manifest.validation.find((record) => record.check === "fidelity")?.status,
      "passing",
    );
    const nextPackage = (service as unknown as { draftPackage: PackDraftPackageV1 }).draftPackage;
    const retryRevision = validated.revision;
    const retryHash = sha256(new TextEncoder().encode(nextPackage.manifestYaml));
    const retryBytes = nextPackage.files.map((file) => [file.path, sha256(file.bytes)]);
    const retried = await service.validateCandidate(makeBinding(validated));
    assert.equal(retried.revision, retryRevision);
    const currentPackage = (service as unknown as { draftPackage: PackDraftPackageV1 }).draftPackage;
    assert.equal(sha256(new TextEncoder().encode(currentPackage.manifestYaml)), retryHash);
    assert.deepEqual(currentPackage.files.map((file) => [file.path, sha256(file.bytes)]), retryBytes);
    const reportFile = currentPackage.files.find((file) => file.path === "checks/fidelity.json")!;
    reportFile.bytes = new TextEncoder().encode("changed report bytes");
    await assert.rejects(service.validateCandidate(makeBinding(retried)), /missing|changed|inventory|mismatch/u);
  });

  test("legacy literal text differences require a new comparison", async () => {
    const { service, snapshot: workspace } = createComponentComparisonService();
    service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
    const generated = await waitFor(service, "completed");
    const item = {
      evidenceId: "evidence-primary",
      componentId: "overview",
      profileId: "desktop-light",
      stateId: "default",
    } as const;
    const legacy = {
      ...item,
      status: "differences-found" as const,
      threshold: 0.05,
      differingPixelRatio: 0,
      differingPixels: 0,
      comparedPixels: 1,
      maskedPixelRatio: 0,
      dimensionDelta: { width: 0, height: 0 },
      textDifferences: [{ text: "Private row", property: "missing" as const, source: "4,20", preview: null }],
      evidencePaths: ["checks/fidelity.json"],
      reason: 'The text check found "Private row".',
      comparedAt: new Date().toISOString(),
      inputKey: componentFidelityInputKey(generated, item),
    };
    (service as unknown as { snapshot: PackWorkspaceSnapshotV1 }).snapshot = {
      ...generated,
      fidelity: [legacy],
    };
    assert.equal(openFidelityCases(service.currentSnapshot()).componentCases.length, 1);
    assert.ok(service.libraryAcceptanceData(makeBinding(service.currentSnapshot())).blockers
      .some((blocker) => blocker.includes("comparison")));
    const sent = JSON.stringify(openFidelityCases(service.currentSnapshot()));
    assert.doesNotMatch(sent, /Private row/u);
    await assert.rejects(service.recordFidelityComparison(makeBinding(service.currentSnapshot()), {
      ...item,
      previewPng: new Uint8Array(componentComparisonPng),
      comparison: {
        status: "differences-found", threshold: 0.05, colorThreshold: 0.1,
        width: 1, height: 1, comparedPixels: 1, differingPixels: 0, differingPixelRatio: 0,
        maskedPixels: 0, maskedPixelRatio: 0, dimensionDelta: { width: 0, height: 0 },
        gap: 'The replay is missing "Private row".', textDifferences: legacy.textDifferences,
        overlayPng: null,
      },
    }), /Run a new comparison/u);
    await assert.rejects(
      service.acceptLibrary(makeBinding(service.currentSnapshot()), "a".repeat(64)),
      /current comparison before library acceptance/u,
    );
  });

  test("candidate validation keeps current comparison evidence when fidelity is rebuilt", async () => {
    const { service, snapshot: workspace, saved } = createComponentComparisonService();
    service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
    const generated = await waitFor(service, "completed");
    const internals = service as unknown as {
      snapshot: PackWorkspaceSnapshotV1;
      draftPackage: PackDraftPackageV1;
    };
    const item = {
      evidenceId: "evidence-primary",
      componentId: "overview",
      profileId: "desktop-light",
      stateId: "default",
    } as const;
    const comparisonPath = "checks/fidelity/retained-comparison.json";
    const comparisonBytes = new TextEncoder().encode(JSON.stringify({ result: "matched" }));
    internals.draftPackage.files.push({ path: comparisonPath, bytes: comparisonBytes });
    internals.draftPackage.manifest.files.push({
      path: comparisonPath,
      role: "test-evidence",
      mime: "application/json",
      byteCount: comparisonBytes.byteLength,
      sha256: sha256(comparisonBytes),
    });
    internals.snapshot = {
      ...generated,
      fidelity: [{
        ...item,
        status: "matched",
        threshold: 0.05,
        differingPixelRatio: 0,
        differingPixels: 0,
        comparedPixels: 1,
        maskedPixelRatio: 0,
        dimensionDelta: { width: 0, height: 0 },
        evidencePaths: [comparisonPath, "checks/fidelity.json"],
        reason: null,
        comparedAt: new Date().toISOString(),
        inputKey: componentFidelityInputKey(generated, item),
      }],
    };
    internals.draftPackage.manifest.validation = internals.draftPackage.manifest.validation.map((record) =>
      record.check === "fidelity" ? {
        ...record,
        status: "blocked",
        reason: "The aggregate fidelity check is incomplete.",
        evidencePaths: [comparisonPath],
      } : record);

    const validated = await service.validateCandidate(makeBinding(internals.snapshot));
    const packageAfterValidation =
      (service as unknown as { draftPackage: PackDraftPackageV1 }).draftPackage;
    assert.deepEqual(
      packageAfterValidation.files.find((file) => file.path === comparisonPath)?.bytes,
      comparisonBytes,
    );
    assert.ok(packageAfterValidation.manifest.files.some((file) => file.path === comparisonPath));
    const fidelityRecord = packageAfterValidation.manifest.validation.find((record) =>
      record.check === "fidelity");
    assert.equal(fidelityRecord?.status, "blocked");
    assert.ok(fidelityRecord?.evidencePaths.includes(comparisonPath));
    assert.ok(fidelityRecord?.evidencePaths.includes("checks/fidelity.json"));
    assert.deepEqual(fidelityRecord?.evidencePaths, [comparisonPath, "checks/fidelity.json"]);
    assert.match(fidelityRecord?.reason ?? "", /No product-capture fidelity runner is available/u);

    await service.saveDraft(makeBinding(validated));
    assert.equal(saved.length, 1);
    const savedPackage = saved[0]!.draft as PackDraftPackageV1;
    assert.ok(savedPackage.manifest.files.some((file) =>
      file.path === comparisonPath && file.sha256 === sha256(comparisonBytes)));
  });

  test("source edit after a successful build leaves validation and acceptance stale", async () => {
    const workspace = makeWorkspace();
    const { service } = createService({
      snapshot: workspace,
      response: makeCandidate(workspace),
      builder: new PackBuildService({
        resolveDirectory: process.cwd(),
        loadEsbuild: async () => esbuild,
      }),
    });
    service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
    const generated = await waitFor(service, "completed");
    const built = await service.build(makeBinding(generated));
    assert.equal(built.build?.status, "succeeded");
    const edited = service.replaceCandidate({
      ...built.candidate!.output,
      files: built.candidate!.output.files.map((file) =>
        file.path === "src/Overview.tsx"
          ? { ...file, content: 'export default function Overview() { return <main>Edited</main>; }' }
          : file),
    }, makeBinding(built));
    assert.equal(edited.build, null);

    const validated = await service.validateCandidate(makeBinding(edited));
    assert.equal(validated.build, null);
    const preview = service.libraryAcceptanceData(makeBinding(validated));
    assert.equal(preview.canAccept, false);
    assert.ok(preview.blockers.includes("A successful Pack build is required."));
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
    { bytes: new Uint8Array(componentComparisonPng), mimeType: "image/png" },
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

test("evidence check passes for complete reviewed capture groups with one site build ID and origin, and blocks on mismatch", async () => {
  const workspace = makeWorkspace();
  const profile = workspace.brief.requestedCompatibility.renderProfiles[0]!;
  const makeGroup = (groupId: string, url: string, buildId: string, review: "reviewed" | "pending" = "reviewed"): PackEvidenceReceiptV1[] => {
    const base = {
      sourceId: workspace.brief.sourceIds[0]!,
      assetId: null,
      groupId,
      sourceRevision: workspace.revision,
      captureRevision: 1,
      locator: { kind: "public-url" as const, value: url },
      capturedAt: "2026-12-15T00:00:00Z",
      productBuild: buildId,
      renderProfile: profile,
      provenance: {
        kind: "public-web" as const,
        url,
        workspaceId: workspace.workspaceId,
        workspaceRevision: workspace.revision,
        workspaceGeneration: 1,
        browserId: "44444444-4444-4444-8444-444444444444",
        browserOwnerGeneration: 1,
        navigationGeneration: 1,
      },
      supplyPurposes: ["local-review" as const],
    };
    return [
      { ...makeReceipt(groupId), ...base, representation: "screenshot", filePath: `references/${groupId}.png`, redaction: "not-required", review },
      { ...makeReceipt(`${groupId}-dom`), ...base, representation: "dom", filePath: `references/${groupId}.dom.json`, redaction: "reviewed", review },
      { ...makeReceipt(`${groupId}-styles`), ...base, representation: "styles", filePath: `references/${groupId}.styles.json`, redaction: "reviewed", review },
    ];
  };

  const passingGroup = makeGroup("evidence-group-1", "http://127.0.0.1:55997/items", "workshop-2026.12.15");
  const candidate = makeCandidate(workspace);
  const passingOutput = {
    ...candidate,
    selectedEvidenceIds: passingGroup.map((item) => item.evidenceId),
    components: candidate.components.map((component) => ({ ...component, evidenceIds: ["evidence-group-1"] })),
  };
  const passingWorkspace = {
    ...workspace,
    selectedEvidence: [],
  };
  const { service, saved } = createService({
    snapshot: passingWorkspace,
  });
  for (const receipt of passingGroup) {
    service.attachDraftEvidence(receipt, {
      bytes: evidenceBytes("Selected evidence only."),
      mimeType: receipt.representation === "screenshot" ? "image/png" : "application/json",
    }, makeBinding(service.currentSnapshot()));
  }
  service.replaceCandidate(passingOutput, makeBinding(service.currentSnapshot()));
  await service.saveDraft(makeBinding(service.currentSnapshot()));
  const passingManifest = (saved.at(-1)!.draft as { manifest: Parameters<typeof packEvidenceGapsV1>[0] }).manifest;
  assert.deepEqual(packEvidenceGapsV1(passingManifest), []);
  const mismatchedBuildGroup = makeGroup("evidence-group-2", "http://127.0.0.1:55997/items/new", "workshop-other");
  assert.ok(packEvidenceGapsV1({ ...passingManifest, references: [...passingGroup, ...mismatchedBuildGroup] }).length > 0);
  const mismatchedOriginGroup = makeGroup("evidence-group-3", "http://127.0.0.1:55998/items", "workshop-2026.12.15");
  assert.ok(packEvidenceGapsV1({ ...passingManifest, references: [...passingGroup, ...mismatchedOriginGroup] }).length > 0);
  const ungrouped = passingGroup.map(({ groupId: _groupId, ...rest }) => rest);
  assert.ok(packEvidenceGapsV1({ ...passingManifest, references: ungrouped }).length > 0);
});

test("local capture groups link to exact targets before and after component creation and recover on reopen without a site build", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "pack-target-links-"));
  try {
    const store = new PackStore(directory);
    const workspace = makeWorkspace([]);
    const profile = workspace.brief.requestedCompatibility.renderProfiles[0]!;
    const surfaceId = workspace.brief.surfaces[0]!.surfaceId;
    const url = "http://127.0.0.1:55997/items";
    const png = encodeRgbaPng(2, 2, new Uint8Array(16).fill(255));
    const group = (id: string, targetId: string, review: "reviewed" | "pending" | "rejected" = "reviewed") =>
      (["screenshot", "dom", "styles"] as const).map((representation) => {
        const evidenceId = representation === "screenshot" ? id : `${id}-${representation}`;
        const bytes = representation === "screenshot" ? png : evidenceBytes(JSON.stringify({
          schemaVersion: 1, ...(representation === "dom" ? { nodes: [{ parentIndex: null, tag: "div", text: "Public" }] } : { styles: [{ color: "black" }] }),
        }));
        return {
          ...makeReceipt(evidenceId), evidenceId, groupId: id, sourceId: workspace.brief.sourceIds[0]!, assetId: null,
          representation, filePath: `references/${evidenceId}.${representation === "screenshot" ? "png" : "json"}`,
          byteCount: bytes.byteLength, sha256: sha256(bytes), sourceRevision: 0, captureRevision: 1,
          locator: { kind: "public-url" as const, value: url }, capturedAt: "2026-12-15T00:00:00Z",
          productBuild: "Product build not recorded.", renderProfile: profile, redaction: "reviewed" as const,
          review, supplyPurposes: ["local-review" as const],
          provenance: { kind: "public-web" as const, url, workspaceId: workspace.workspaceId, workspaceRevision: 0,
            workspaceGeneration: 1, browserId: "44444444-4444-4444-8444-444444444444",
            browserOwnerGeneration: 1, navigationGeneration: 1,
            captureContext: { referenceId: workspace.brief.sourceIds[0]!, surfaceId, targetId,
              profileId: profile.profileId, stateDescription: "Default state" } },
          ...(representation === "screenshot" ? { captureGeometry: {
            cssWidth: profile.width, cssHeight: profile.height, pixelRatio: profile.dpr,
            crop: { x: 0, y: 0, width: 2, height: 2 },
          } } : {}),
        } satisfies PackEvidenceReceiptV1;
      });
    const bytes = (receipt: PackEvidenceReceiptV1) => receipt.representation === "screenshot" ? png
      : evidenceBytes(JSON.stringify({ schemaVersion: 1,
        ...(receipt.representation === "dom" ? { nodes: [{ parentIndex: null, tag: "div", text: "Public" }] } : { styles: [{ color: "black" }] }) }));
    const attach = (service: PackCreatorService, receipts: PackEvidenceReceiptV1[]) => {
      service.attachDraftEvidenceGroup(receipts.map((receipt) => ({
        receipt, bytes: bytes(receipt), mimeType: receipt.representation === "screenshot" ? "image/png" : "application/json",
      })), makeBinding(service.currentSnapshot()));
    };
    const base = makeCandidate(workspace);
    const components = ["component-one", "component-two", "component-three", "component-four", "component-five"]
      .map((componentId) => ({ ...structuredClone(base.components[0]!), componentId, name: componentId, targets: ["component-root"],
        evidenceIds: [] }));
    const output = { ...base, selectedEvidenceIds: [], components, findings: components.map((component) => ({
      code: "required-evidence" as const, severity: "warning" as const, componentId: component.componentId,
      path: null, message: `Link reviewed evidence to ${component.componentId}.`,
    })) };
    const groups = [group("capture-one", "component-one"), group("capture-two", "component-two")];
    const pending = group("capture-duplicate", "component-one", "pending");
    const rejected = group("capture-old", "component-one");
    const incomplete = group("capture-missing", "component-three");
    const dependencies = () => ({
      model: { isModelAvailable: () => true, async generatePackCandidate() { throw new Error("A model must not run."); } },
      evidenceReader: { async read() { throw new Error("Local evidence must come from disk."); } }, store,
      builder: new PackBuildService({ resolveDirectory: process.cwd(), loadEsbuild: async () => ({
        version: esbuild.version,
        async context(options) {
          return {
            async rebuild() {
              return { errors: [], warnings: [], outputFiles: components.map((component) => ({
                path: path.join(options.outdir!, "build", `${component.componentId}.js`),
                contents: evidenceBytes("export default function Component() { return null; }"),
                hash: sha256(evidenceBytes(component.componentId)),
                text: "export default function Component() { return null; }",
              })), metafile: undefined, mangleCache: undefined } satisfies esbuild.BuildResult;
            },
            cancel() {},
            async dispose() {},
          };
        },
      }) }),
    });
    const before = new PackCreatorService(workspace, dependencies(), null, false);
    groups.forEach((items) => attach(before, items));
    attach(before, pending);
    attach(before, rejected);
    attach(before, incomplete);
    for (const id of ["capture-one", "capture-two", "capture-duplicate", "capture-old", "capture-missing"]) {
      before.recordCaptureIdentity(id, captureIdentityTuple(id, {
        documentUrl: `${url}?private=1`, documentHash: sha256(evidenceBytes("document")),
        resources: Array.from({ length: id === "capture-two" ? 291 : 297 }, (_, index) =>
          ({ url: `http://127.0.0.1:55997/resource-${index}?private=1`, hash: sha256(evidenceBytes(`resource-${index}`)) })),
      }), url, id === "capture-missing" ? "resource-body-missing" :
        id === "capture-duplicate" ? "resource-pending" : null);
    }
    before.setDraftEvidenceReview("capture-old", "rejected", makeBinding(before.currentSnapshot()));
    const created = before.replaceCandidate(output, makeBinding(before.currentSnapshot()));
    assert.deepEqual(requiredCaptureReviewEvidenceIds(created), []);
    assert.deepEqual(created.candidate!.output.components.map((item) => item.evidenceIds), [
      groups[0]!.map((item) => item.evidenceId), groups[1]!.map((item) => item.evidenceId), [], [], [],
    ]);
    assert.deepEqual(created.candidate!.output.selectedEvidenceIds,
      [...groups[0]!, ...groups[1]!].map((item) => item.evidenceId));
    assert.equal(componentCaptureLink(created, "capture-duplicate"), null);
    assert.equal(componentCaptureLink(created, "capture-old"), null);
    const surfaceOnly = group("capture-surface-only", "component-three").map((item) => {
      const provenance = item.provenance!;
      assert.equal(provenance.kind, "public-web");
      if (provenance.kind !== "public-web") return item;
      return { ...item, provenance: { ...provenance, captureContext: {
        ...provenance.captureContext!, targetId: undefined,
      } } };
    });
    const wrongProfile = group("capture-wrong-profile", "component-three").map((item) => ({
      ...item, renderProfile: { ...profile, width: profile.width + 1 },
    }));
    const autoMasked = group("capture-auto-masked", "component-three").map((item) => item.representation === "screenshot"
      ? { ...item, review: "auto-masked" as const, autoMask: {
        version: 1 as const, status: "masked" as const, reason: null, framesChecked: 1, masks: [],
      } } : item);
    const ungrouped = group("capture-ungrouped", "component-three").map((item) => ({ ...item, groupId: undefined }));
    assert.equal(componentCaptureLink({ ...created, selectedEvidence: [...created.selectedEvidence, ...surfaceOnly] },
      "capture-surface-only"), null);
    assert.equal(componentCaptureLink({ ...created, selectedEvidence: [...created.selectedEvidence, ...wrongProfile] },
      "capture-wrong-profile"), null);
    assert.equal(componentCaptureLink({ ...created, selectedEvidence: [...created.selectedEvidence, ...autoMasked] },
      "capture-auto-masked"), null);
    assert.equal(componentCaptureLink({ ...created, selectedEvidence: [...created.selectedEvidence, ...ungrouped] },
      "capture-ungrouped"), null);

    const page = new PackCreatorService(workspace, dependencies(), null, false);
    const pageGroup = group("page-shot", "page-pattern", "pending");
    attach(page, pageGroup);
    page.recordCaptureIdentity("page-shot", captureIdentityTuple("page-shot", {
      documentUrl: url, documentHash: sha256(evidenceBytes("document")), resources: [],
    }), url);
    const awaitingReview = page.replaceCandidate({ ...output, selectedEvidenceIds: ["page-shot"] },
      makeBinding(page.currentSnapshot()));
    assert.deepEqual(awaitingReview.candidate!.output.selectedEvidenceIds, ["page-shot"]);
    const reviewed = page.setDraftEvidenceReview("page-shot", "reviewed", makeBinding(awaitingReview),
      { groupTextReviewed: true });
    assert.deepEqual(reviewed.candidate!.output.selectedEvidenceIds, pageGroup.map((item) => item.evidenceId));
    assert.ok((await page.validateCandidate(makeBinding(reviewed))).captureSession?.digest);

    const seed = new PackCreatorService(workspace, dependencies(), null, false);
    attach(seed, incomplete);
    const unlinked = seed.replaceCandidate(output, makeBinding(seed.currentSnapshot()));
    await seed.saveDraft(makeBinding(unlinked));
    const seedDisk = await store.loadWorkspace(workspace.workspaceId);
    assert.ok(seedDisk?.draftPackage);
    const stale = { ...unlinked, selectedEvidence: created.selectedEvidence, captureSession: created.captureSession };
    await store.saveDraft(stale, seedDisk.draftPackage, {
      workspaceRevision: unlinked.revision, candidateId: unlinked.candidate!.candidateId,
      candidateRevision: unlinked.candidate!.revision, candidateHash: unlinked.candidate!.contentHash,
    }, undefined, stale.selectedEvidence.map((receipt) => ({
      receipt, bytes: bytes(receipt), mimeType: receipt.representation === "screenshot" ? "image/png" : "application/json",
    })));
    const stored = await store.loadWorkspace(workspace.workspaceId);
    assert.ok(stored?.draftPackage);
    assert.deepEqual(stored.draftPackage.manifest.references.map((item) => item.evidenceId),
      incomplete.map((item) => item.evidenceId));
    const reopened = new PackCreatorService(stored.snapshot, dependencies(), stored.draftPackage, true, stored.evidence);
    const old = reopened.currentSnapshot();
    const plan = packCoveragePlanSchemaV1.parse({
      schemaVersion: 1, pages: {}, components: [{ componentId: "component-three",
        states: { default: { status: "capture", stateId: "default" } } }],
    });
    for (const candidate of [null, old.candidate]) {
      const recovery = componentPackCoverage({ ...old, candidate, coveragePlan: plan });
      const action = recovery.gaps.find((gap) => gap.itemId === "component-three")?.suggestedNextAction;
      assert.match(action!, /pack_capture_evidence.*new approved page load.*referenceId source-main.*surfaceId overview.*targetId component-three.*stateId default.*profileId desktop-light/u);
      assert.equal(recovery.states.count, 0);
    }
    assert.equal(componentCaptureLink(old, "capture-one")?.component.componentId, "component-one");
    assert.equal(componentCaptureLink(old, "capture-two")?.component.componentId, "component-two");
    assert.equal(componentCaptureLink(old, "capture-duplicate"), null);
    assert.equal(componentCaptureLink(old, "capture-old"), null);
    assert.ok(old.selectedEvidence.every((item) => !item.supplyPurposes.includes("model-context")));
    const linked = await reopened.validateCandidate(makeBinding(old));
    for (const [index, items] of groups.entries()) {
      assert.deepEqual(linked.candidate!.output.components[index]!.evidenceIds, items.map((item) => item.evidenceId));
    }
    assert.equal(linked.build, null);
    assert.equal(linked.preview.status, "not-run");
    assert.deepEqual(linked.fidelity, []);
    assert.deepEqual(linked.candidate!.output.components.slice(2).map((item) => item.evidenceIds), [[], [], []]);
    assert.equal(linked.candidate!.output.selectedEvidenceIds.includes("capture-duplicate"), false);
    assert.equal(linked.candidate!.output.selectedEvidenceIds.includes("capture-old"), false);
    assert.ok(linked.selectedEvidence.filter((item) => item.groupId === "capture-missing")
      .every((item) => item.review === "reviewed" && !item.captureIdentity));
    assert.equal(linked.captureSession?.tuples.find((item) => item.groupId === "capture-missing")?.reason,
      "resource-body-missing");
    assert.equal(linked.selectedEvidence.every((item) => !item.supplyPurposes.includes("model-context")), true);
    const validated = reopened.currentSnapshot();
    assert.equal(validated.captureSession?.frozen, true);
    assert.ok(validated.captureSession?.digest);
    assert.equal(validated.selectedEvidence.filter((item) =>
      ["capture-one", "capture-two"].includes(item.groupId ?? "")).every((item) =>
      item.captureIdentity?.digest === validated.captureSession!.digest), true);
    const window = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      webContents: Object.assign(new EventEmitter(), { isDestroyed: () => false, send() {} }),
    }) as unknown as ReferenceBrowserWindow;
    const workspaceService = new PackCreatorWorkspaceService({
      store, model: dependencies().model, isCopilotReady: () => false,
      createEvidenceStore: () => new PackCreatorEvidenceStore(),
      browserOwners: new PackCreatorBrowserOwnerRegistry(), workspaceOwnerDirectory: directory,
      onSnapshot() {},
    });
    const opened = await workspaceService.load(window, workspace.workspaceId);
    assert.deepEqual(opened!.candidate!.output.components.slice(0, 2).map((item) => item.evidenceIds),
      groups.map((items) => items.map((item) => item.evidenceId)));
    assert.ok(opened!.selectedEvidence.every((item) => !item.supplyPurposes.includes("model-context")));
    const repaired = await store.loadWorkspace(workspace.workspaceId);
    assert.deepEqual(repaired!.snapshot.candidate!.output.selectedEvidenceIds,
      groups.flat().map((item) => item.evidenceId));
    assert.deepEqual(repaired!.draftPackage!.manifest.references.map((item) => item.evidenceId),
      groups.flat().map((item) => item.evidenceId));
    workspaceService.close(window);
    const disk = await store.loadWorkspace(workspace.workspaceId);
    assert.ok(disk?.draftPackage);
    assert.equal(disk.draftPackage.manifest.productBuild.status, "missing");
    const again = new PackCreatorService(disk.snapshot, dependencies(), disk.draftPackage, true, disk.evidence);
    const repeated = await again.validateCandidate(makeBinding(disk.snapshot));
    assert.ok(repeated.captureSession?.digest);
    assert.equal(repeated.candidate!.contentHash, disk.snapshot.candidate!.contentHash);
    assert.deepEqual(packEvidenceGapsV1((await store.loadWorkspace(workspace.workspaceId))!.draftPackage!.manifest).slice(0, 1),
      ["Capture product evidence with one recorded product build."]);
    await again.saveDraft(makeBinding(repeated));
    assert.deepEqual(packEvidenceGapsV1((await store.loadWorkspace(workspace.workspaceId))!.draftPackage!.manifest), [
      'Link reviewed product evidence to component "component-three".',
      'Link reviewed product evidence to component "component-four".',
      'Link reviewed product evidence to component "component-five".',
    ]);
    assert.deepEqual(repeated.candidate!.output.components.map((item) => item.evidenceIds),
      linked.candidate!.output.components.map((item) => item.evidenceIds));
    await again.saveDraft(makeBinding(repeated));
    assert.deepEqual((await store.loadWorkspace(workspace.workspaceId))!.snapshot.candidate!.output.selectedEvidenceIds,
      linked.candidate!.output.selectedEvidenceIds);
    const third = group("capture-component-three", "component-three");
    attach(again, third);
    assert.deepEqual(again.currentSnapshot().candidate!.output.components[2]!.evidenceIds,
      third.map((item) => item.evidenceId), "an exact capture also links when its component already exists");
    const thirdIdentity = captureIdentityTuple(third[0]!.evidenceId, {
      documentUrl: `${url}?private=1`, documentHash: sha256(evidenceBytes("document")),
      resources: Array.from({ length: 297 }, (_, index) =>
        ({ url: `http://127.0.0.1:55997/resource-${index}?private=1`, hash: sha256(evidenceBytes(`resource-${index}`)) })),
    });
    again.recordCaptureIdentity(third[0]!.evidenceId, thirdIdentity, url);
    for (const componentId of ["component-four", "component-five"]) {
      const items = group(`capture-${componentId}`, componentId);
      attach(again, items);
      again.recordCaptureIdentity(items[0]!.evidenceId, captureIdentityTuple(items[0]!.evidenceId, {
        documentUrl: `${url}?private=1`, documentHash: sha256(evidenceBytes("document")),
        resources: Array.from({ length: 297 }, (_, index) =>
          ({ url: `http://127.0.0.1:55997/resource-${index}?private=1`, hash: sha256(evidenceBytes(`resource-${index}`)) })),
      }), url);
    }
    const full = await again.validateCandidate(makeBinding(again.currentSnapshot()));
    assert.ok(full.captureSession?.digest);
    assert.deepEqual(full.candidate!.output.components[2]!.evidenceIds, third.map((item) => item.evidenceId));
    assert.equal(full.candidate!.output.selectedEvidenceIds.includes("capture-missing"), false);
    await again.saveDraft(makeBinding(full));
    const complete = await store.loadWorkspace(workspace.workspaceId);
    assert.deepEqual(packEvidenceGapsV1(complete!.draftPackage!.manifest), []);
    const built = await again.build(makeBinding(full));
    assert.equal(built.build?.status, "succeeded");
    await again.saveDraft(makeBinding(built));
    const savedBuild = await store.loadWorkspace(workspace.workspaceId);
    const final = new PackCreatorService(savedBuild!.snapshot, dependencies(), savedBuild!.draftPackage, true, savedBuild!.evidence);
    const afterRepeat = await final.validateCandidate(makeBinding(savedBuild!.snapshot));
    assert.equal(afterRepeat.build?.status, "succeeded");
    assert.equal(afterRepeat.candidate!.contentHash, savedBuild!.snapshot.candidate!.contentHash);
    await final.saveDraft(makeBinding(afterRepeat));

    const overflow = Array.from({ length: 42 }, (_, index) => group(`capture-overflow-${index}`, "component-one")).flat();
    assert.throws(() => final.selectEvidence([...afterRepeat.selectedEvidence, ...overflow], makeBinding(afterRepeat)),
      /Component "component-one" can link at most 128 evidence records/u);
    assert.deepEqual(final.currentSnapshot(), afterRepeat);

    const more = Array.from({ length: 38 }, (_, index) =>
      group(`capture-expanded-${index}`, components[index % components.length]!.componentId));
    for (const items of more) {
      attach(final, items);
      const groupId = items[0]!.evidenceId;
      final.recordCaptureIdentity(groupId, captureIdentityTuple(groupId, {
        documentUrl: url, documentHash: sha256(evidenceBytes("document")),
        resources: Array.from({ length: 240 }, (_, index) =>
          ({ url: `http://127.0.0.1:55997/resource-${index}`, hash: sha256(evidenceBytes(`resource-${index}`)) })),
      }), url);
    }
    const expanded = await final.validateCandidate(makeBinding(final.currentSnapshot()));
    assert.equal(expanded.candidate!.output.selectedEvidenceIds.length, 129);
    const expandedBuilt = await final.build(makeBinding(expanded));
    assert.equal(expandedBuilt.build?.status, "succeeded");
    await final.saveDraft(makeBinding(expandedBuilt));
    const expandedDisk = await store.loadWorkspace(workspace.workspaceId);
    assert.ok(expandedDisk?.draftPackage);
    assert.deepEqual(expandedDisk.snapshot.selectedEvidence, expandedBuilt.selectedEvidence);
    assert.deepEqual(expandedDisk.draftPackage.manifest.references.map((item) => item.evidenceId),
      expandedBuilt.candidate!.output.selectedEvidenceIds);
    const continued = new PackCreatorService(expandedDisk.snapshot, dependencies(),
      expandedDisk.draftPackage, true, expandedDisk.evidence);
    const stillBuilt = await continued.validateCandidate(makeBinding(expandedDisk.snapshot));
    assert.equal(stillBuilt.build?.status, "succeeded");
    assert.equal(stillBuilt.candidate?.contentHash, expandedBuilt.candidate?.contentHash);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("capture sessions freeze, bind exact groups, persist and invalidate a prior smoke and validation result", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "pack-capture-identity-"));
    try {
    const workspace = makeWorkspace([]);
    const profile = workspace.brief.requestedCompatibility.renderProfiles[0]!;
    const origin = "http://127.0.0.1:55997";
    const url = `${origin}/items`;
    const store = new PackStore(directory);
    const { service } = createService({ snapshot: workspace, store });
    const group = (id: string) => {
      const base = {
        sourceId: workspace.brief.sourceIds[0]!, assetId: null, groupId: id,
        sourceRevision: 0, captureRevision: 1, locator: { kind: "public-url" as const, value: url },
        capturedAt: "2026-12-15T00:00:00Z", productBuild: "Product build not recorded.",
        renderProfile: profile, redaction: "reviewed" as const, review: "reviewed" as const,
        supplyPurposes: ["local-review" as const],
        provenance: { kind: "public-web" as const, url, workspaceId: workspace.workspaceId,
          workspaceRevision: 0, workspaceGeneration: 1, browserId: "44444444-4444-4444-8444-444444444444",
          browserOwnerGeneration: 1, navigationGeneration: 1 },
      };
      return (["screenshot", "dom", "styles"] as const).map((representation) =>
        ({ ...makeReceipt(representation === "screenshot" ? id : `${id}-${representation}`),
          ...base, representation }));
    };
    const add = (id: string) => {
      for (const receipt of group(id)) service.attachDraftEvidence(receipt, {
        bytes: evidenceBytes("Selected evidence only."), mimeType: "image/png",
      }, makeBinding(service.currentSnapshot()));
      service.recordCaptureIdentity(id, captureIdentityTuple(id, {
        documentUrl: `${url}?private=1`, documentHash: sha256(evidenceBytes("document")),
        resources: [{ url: `${origin}/app.js?private=2`, hash: sha256(evidenceBytes("script")) }],
      }), url);
    };
    service.recordCaptureIdentity("failed-first", null, "https://other.example.test/", "page-already-loaded");
    add("evidence-one");
    add("evidence-two");
    service.recordCaptureIdentity("evidence-unused-failed", captureIdentityTuple("evidence-unused-failed", {
      documentUrl: url,
      documentHash: sha256(evidenceBytes("different unused document")),
      resources: [{ url: `${origin}/unused.js`, hash: sha256(evidenceBytes("unused script")) }],
    }), url, "resource-body-missing");
    const candidate = makeCandidate(workspace);
    service.replaceCandidate({ ...candidate,
      selectedEvidenceIds: [...group("evidence-one"), ...group("evidence-two")].map((item) => item.evidenceId),
      components: candidate.components.map((component) => ({ ...component,
        evidenceIds: ["evidence-one", "evidence-two"] })),
    }, makeBinding(service.currentSnapshot()));
    await service.saveDraft(makeBinding(service.currentSnapshot()));
    const before = service.currentSnapshot();
    assert.equal(before.captureSession?.frozen, false);
    const selectedSession = captureIdentitySelection(before.captureSession!, ["evidence-one", "evidence-two"]);
    assert.ok(selectedSession);
    const digest = captureIdentityDigest({ ...selectedSession, origin }, sha256)!;
    assert.notEqual(digest, captureIdentityDigest(before.captureSession!, sha256));
    await service.validateCandidate(makeBinding(before));
    const frozen = service.currentSnapshot();
    assert.equal(frozen.captureSession?.origin, origin);
    assert.equal(frozen.captureSession?.digest, digest);
    assert.equal(frozen.captureSession?.frozen, true);
    assert.deepEqual(frozen.selectedEvidence.map((item) => item.captureIdentity), frozen.selectedEvidence.map(() => ({
      sessionId: frozen.captureSession!.sessionId, digest,
    })));
    await service.saveDraft(makeBinding(frozen));
    const stored = await store.loadWorkspace(workspace.workspaceId);
    assert.ok(stored);
    const draft = stored.draftPackage!;
    assert.deepEqual(draft.manifest.productBuild, { status: "captured", value: digest, kind: "fingerprint", sessionId: frozen.captureSession!.sessionId });
    assert.deepEqual(packEvidenceGapsV1(draft.manifest), []);
    // The previous format hashed every active observation, even when the candidate used fewer groups.
    const legacy = { ...frozen.captureSession!, tuples: [...selectedSession.tuples,
      { ...selectedSession.tuples[0]!, groupId: "unused-complete" }] };
    const legacyDigest = captureIdentityDigest(legacy, sha256)!;
    const folder = store.workspaceDirectory(workspace.workspaceId);
    for (const name of await readdir(folder)) {
      if (name !== "workspace.json" && !name.startsWith("candidate-")) continue;
      const file = path.join(folder, name);
      let text = await readFile(file, "utf8");
      if (name === "workspace.json") {
        const envelope = JSON.parse(text);
        envelope.snapshot.captureSession = legacy;
        text = JSON.stringify(envelope);
      }
      await writeFile(file, text.replaceAll(digest, legacyDigest));
    }
    const loadedLegacy = await store.loadWorkspace(workspace.workspaceId);
    assert.ok(loadedLegacy?.draftPackage);
    const upgraded = new PackCreatorService(loadedLegacy.snapshot, {
      model: { isModelAvailable: () => true, generatePackCandidate: async () => null },
      evidenceReader: { read: async () => ({ mimeType: "image/png", bytes: evidenceBytes() }) }, store,
    }, loadedLegacy.draftPackage, true, loadedLegacy.evidence);
    assert.equal(upgraded.currentSnapshot().captureSession?.digest, null);
    assert.equal((await upgraded.validateCandidate(makeBinding(upgraded.currentSnapshot()))).captureSession?.digest, digest);
    const tampered = new PackCreatorService({
      ...frozen, captureSession: { ...frozen.captureSession!, tuples: selectedSession.tuples.slice(0, 1) },
    }, {
      model: { isModelAvailable: () => true, generatePackCandidate: async () => null },
      evidenceReader: { read: async () => ({ mimeType: "image/png", bytes: evidenceBytes() }) },
      store,
    }, draft);
    assert.equal(tampered.currentSnapshot().captureSession?.frozen, false);
    assert.equal(tampered.currentSnapshot().captureSession?.digest, null);
    const reopened = new PackCreatorService(stored.snapshot, {
      model: { isModelAvailable: () => true, generatePackCandidate: async () => null },
      evidenceReader: { read: async () => ({ mimeType: "image/png", bytes: evidenceBytes() }) },
      store,
    }, draft);
    assert.equal(reopened.currentSnapshot().captureSession?.frozen, true);
    assert.deepEqual(reopened.consumerKitDigest(), service.consumerKitDigest());
    assert.deepEqual(reopened.consumerKitDigest()?.packageContentHash, validatePackPackageBytesForFormat(
      new TextEncoder().encode(draft.manifestYaml),
      draft.files.map((file) => ({ ...file, kind: "file" as const })),
      sha256,
    ).contentHash);
    const selectionChanged = new PackCreatorService(stored.snapshot, {
      model: { isModelAvailable: () => true, generatePackCandidate: async () => null },
      evidenceReader: { read: async () => ({ mimeType: "image/png", bytes: evidenceBytes() }) },
      store,
    }, stored.draftPackage);
    const oneGroupOutput = {
      ...selectionChanged.currentSnapshot().candidate!.output,
      selectedEvidenceIds: group("evidence-one").map((item) => item.evidenceId),
      components: selectionChanged.currentSnapshot().candidate!.output.components.map((component) => ({
        ...component, evidenceIds: ["evidence-one"],
      })),
    };
    selectionChanged.replaceCandidate(oneGroupOutput, makeBinding(selectionChanged.currentSnapshot()));
    const revalidated = await selectionChanged.validateCandidate(makeBinding(selectionChanged.currentSnapshot()));
    const oneGroupSession = captureIdentitySelection(revalidated.captureSession!, ["evidence-one"]);
    assert.ok(oneGroupSession);
    const oneGroupDigest = captureIdentityDigest(oneGroupSession, sha256);
    assert.equal(revalidated.captureSession?.digest, oneGroupDigest);
    assert.ok(revalidated.selectedEvidence.filter((receipt) => receipt.groupId === "evidence-two")
      .every((receipt) => !receipt.captureIdentity));
    const rejection = new PackCreatorService(frozen, {
      model: { isModelAvailable: () => true, generatePackCandidate: async () => null },
      evidenceReader: { read: async () => ({ mimeType: "image/png", bytes: evidenceBytes() }) },
      store,
    }, draft);
    const afterFrozenRejection = rejection.setDraftEvidenceReview("evidence-two", "rejected",
      makeBinding(rejection.currentSnapshot()));
    assert.equal(afterFrozenRejection.captureSession?.frozen, false);
    assert.equal(afterFrozenRejection.captureSession?.changed, true);
    assert.equal(afterFrozenRejection.captureSession?.digest, null);
    assert.ok(afterFrozenRejection.selectedEvidence.every((item) => !item.captureIdentity));
    assert.ok(afterFrozenRejection.findings.some((item) => item.message === packCaptureIdentityMessage));
    reopened.recordCaptureIdentity("evidence-three", captureIdentityTuple("evidence-three", {
      documentUrl: url, documentHash: sha256(evidenceBytes("document")),
      resources: [{ url: `${origin}/app.js`, hash: sha256(evidenceBytes("script")) }],
    }), url);
    const changed = reopened.currentSnapshot();
    assert.equal(changed.captureSession?.sessionId, frozen.captureSession!.sessionId);
    assert.equal(changed.captureSession?.frozen, false);
    assert.equal(changed.captureSession?.digest, null);
    assert.equal(changed.captureSession?.changed, true);
    assert.equal(changed.consumerCheck, null);
    assert.ok(changed.findings.some((item) => item.message === packCaptureIdentityMessage));
    assert.ok(changed.selectedEvidence.every((item) => !item.captureIdentity));
    const conflicted = captureIdentityTuple("evidence-three", {
      documentUrl: url, documentHash: sha256(evidenceBytes("different document")),
      resources: [],
    });
    const conflictService = new PackCreatorService({
      ...frozen, candidate: null, selectedEvidence: frozen.selectedEvidence.map((item) => {
        const { captureIdentity: _identity, ...rest } = item;
        return rest;
      }), captureSession: { ...frozen.captureSession!, frozen: false, digest: null,
        tuples: [selectedSession.tuples[0]!, conflicted!] },
    }, {
      model: { isModelAvailable: () => true, generatePackCandidate: async () => null },
      evidenceReader: { read: async () => ({ mimeType: "image/png", bytes: evidenceBytes() }) },
      store,
    });
    const old = group("evidence-three");
    for (const receipt of old) conflictService.attachDraftEvidence(receipt, {
      bytes: evidenceBytes("Selected evidence only."), mimeType: "image/png",
    }, makeBinding(conflictService.currentSnapshot()));
    const rejected = conflictService.setDraftEvidenceReview("evidence-three", "rejected",
      makeBinding(conflictService.currentSnapshot()));
    assert.equal(rejected.captureSession?.tuples.find((item) => item.groupId === "evidence-three")?.obsolete, true);
    assert.equal(captureIdentityDigest(rejected.captureSession!, sha256),
      captureIdentityDigest({ ...rejected.captureSession!, tuples: [rejected.captureSession!.tuples[0]!] }, sha256));
    assert.equal(rejected.captureSession?.sessionId, frozen.captureSession?.sessionId);
    assert.ok(rejected.selectedEvidence.filter((item) => item.groupId === "evidence-three")
      .every((item) => item.review === "rejected" && !item.captureIdentity));
    const replacement = "evidence-replacement";
    for (const receipt of group(replacement)) conflictService.attachDraftEvidence(receipt, {
      bytes: evidenceBytes("Selected evidence only."), mimeType: "image/png",
    }, makeBinding(conflictService.currentSnapshot()));
    conflictService.recordCaptureIdentity(replacement, captureIdentityTuple(replacement, {
      documentUrl: url, documentHash: sha256(evidenceBytes("document")),
      resources: [{ url: `${origin}/app.js`, hash: sha256(evidenceBytes("script")) }],
    }), url);
    assert.ok(captureIdentityDigest(conflictService.currentSnapshot().captureSession!, sha256));
  await reopened.saveDraft(makeBinding(changed));
  const invalidated = await store.loadWorkspace(workspace.workspaceId);
  assert.equal(invalidated?.snapshot.captureSession?.frozen, false);
  assert.equal(invalidated?.snapshot.captureSession?.digest, null);
  assert.equal(invalidated?.draftPackage?.manifest.build.status, "not-run");
  assert.equal(invalidated?.draftPackage?.manifest.validation.find((item) => item.check === "schema")?.status, "passing");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rejecting a capture removes it from component links and references, and replaceCandidate does not re-link it", async () => {
  const workspace = makeWorkspace();
  const profile = workspace.brief.requestedCompatibility.renderProfiles[0]!;
  const surfaceId = workspace.brief.surfaces[0]!.surfaceId;
  const url = "http://127.0.0.1:55997/items";
  const provenance = {
    kind: "public-web" as const,
    url,
    workspaceId: workspace.workspaceId,
    workspaceRevision: workspace.revision,
    workspaceGeneration: 1,
    browserId: "44444444-4444-4444-8444-444444444444",
    browserOwnerGeneration: 1,
    navigationGeneration: 1,
    captureContext: {
      referenceId: workspace.brief.sourceIds[0]!,
      surfaceId,
      profileId: profile.profileId,
      stateId: "default",
      stateDescription: "Default state",
    },
  };
  const oldNoBuildReceipt: PackEvidenceReceiptV1 = {
    ...makeReceipt("evidence-old-no-build"),
    sourceId: workspace.brief.sourceIds[0]!,
    assetId: null,
    representation: "screenshot",
    filePath: "references/evidence-old-no-build.png",
    sourceRevision: workspace.revision,
    captureRevision: 1,
    locator: { kind: "public-url", value: url },
    capturedAt: "2026-12-15T00:00:00Z",
    productBuild: "Product build not recorded.",
    renderProfile: profile,
    redaction: "not-required",
    review: "auto-masked",
    supplyPurposes: ["local-review"],
    provenance,
  };
  const passingGroup: PackEvidenceReceiptV1[] = [
    {
      ...makeReceipt("evidence-good"),
      sourceId: workspace.brief.sourceIds[0]!,
      assetId: null,
      groupId: "evidence-good",
      representation: "screenshot",
      captureGeometry: { cssWidth: profile.width, cssHeight: profile.height, pixelRatio: profile.dpr,
        crop: { x: 0, y: 0, width: 2, height: 2 } },
      filePath: "references/evidence-good.png",
      sourceRevision: workspace.revision,
      captureRevision: 2,
      locator: { kind: "public-url", value: url },
      capturedAt: "2026-12-15T00:01:00Z",
      productBuild: "workshop-2026.12.15",
      renderProfile: profile,
      redaction: "not-required",
      review: "pending",
      supplyPurposes: ["local-review"],
      provenance: { ...provenance, captureContext: { ...provenance.captureContext, targetId: "overview" } },
    },
    {
      ...makeReceipt("evidence-good-dom"),
      sourceId: workspace.brief.sourceIds[0]!,
      assetId: null,
      groupId: "evidence-good",
      representation: "dom",
      filePath: "references/evidence-good.dom.json",
      sourceRevision: workspace.revision,
      captureRevision: 2,
      locator: { kind: "public-url", value: url },
      capturedAt: "2026-12-15T00:01:00Z",
      productBuild: "workshop-2026.12.15",
      renderProfile: profile,
      redaction: "reviewed",
      review: "pending",
      supplyPurposes: ["local-review"],
      provenance: { ...provenance, captureContext: { ...provenance.captureContext, targetId: "overview" } },
    },
    {
      ...makeReceipt("evidence-good-styles"),
      sourceId: workspace.brief.sourceIds[0]!,
      assetId: null,
      groupId: "evidence-good",
      representation: "styles",
      filePath: "references/evidence-good.styles.json",
      sourceRevision: workspace.revision,
      captureRevision: 2,
      locator: { kind: "public-url", value: url },
      capturedAt: "2026-12-15T00:01:00Z",
      productBuild: "workshop-2026.12.15",
      renderProfile: profile,
      redaction: "reviewed",
      review: "pending",
      supplyPurposes: ["local-review"],
      provenance: { ...provenance, captureContext: { ...provenance.captureContext, targetId: "overview" } },
    },
  ];
  const { service, saved } = createService({
    snapshot: { ...workspace, selectedEvidence: [] },
  });
  for (const receipt of [oldNoBuildReceipt, ...passingGroup]) {
    service.attachDraftEvidence(receipt, {
      bytes: evidenceBytes(),
      mimeType: receipt.representation === "screenshot" ? "image/png" : "application/json",
    }, makeBinding(service.currentSnapshot()));
  }
  const baseCandidate = makeCandidate(service.currentSnapshot());
  const initialCandidate = {
    ...baseCandidate,
    selectedEvidenceIds: [oldNoBuildReceipt.evidenceId],
    components: baseCandidate.components.map((component) => ({
      ...component,
      evidenceIds: [oldNoBuildReceipt.evidenceId],
    })),
  };
  const linked = service.replaceCandidate(initialCandidate, makeBinding(service.currentSnapshot()));
  assert.ok(linked.candidate!.output.selectedEvidenceIds.includes(oldNoBuildReceipt.evidenceId));
  await service.saveDraft(makeBinding(service.currentSnapshot()));
  const blockedManifest = (saved.at(-1)!.draft as { manifest: Parameters<typeof packEvidenceGapsV1>[0] }).manifest;
  assert.ok(packEvidenceGapsV1(blockedManifest).includes("Capture product evidence with one recorded product build."));

  const afterReject = service.setDraftEvidenceReview(
    oldNoBuildReceipt.evidenceId,
    "rejected",
    makeBinding(service.currentSnapshot()),
  );
  assert.equal(afterReject.candidate!.output.selectedEvidenceIds.includes(oldNoBuildReceipt.evidenceId), false);
  assert.ok(afterReject.candidate!.output.components.every((c) => !c.evidenceIds.includes(oldNoBuildReceipt.evidenceId)));
  assert.equal(
    afterReject.selectedEvidence.find((r) => r.evidenceId === oldNoBuildReceipt.evidenceId)?.review,
    "rejected",
  );

  service.setDraftEvidenceReview(
    "evidence-good",
    "reviewed",
    makeBinding(service.currentSnapshot()),
    { groupTextReviewed: true },
  );
  const reLinked = service.replaceCandidate(linked.candidate!.output, makeBinding(service.currentSnapshot()));
  assert.equal(reLinked.candidate!.output.selectedEvidenceIds.includes(oldNoBuildReceipt.evidenceId), false);
  assert.ok(reLinked.candidate!.output.components.every((c) => !c.evidenceIds.includes(oldNoBuildReceipt.evidenceId)));

  await service.saveDraft(makeBinding(service.currentSnapshot()));
  const passingManifest = (saved.at(-1)!.draft as { manifest: Parameters<typeof packEvidenceGapsV1>[0] }).manifest;
  assert.deepEqual(packEvidenceGapsV1(passingManifest), []);
});
