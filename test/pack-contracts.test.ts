import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import Ajv from "ajv";
import {
  packCandidateOutputJsonSchemaV1, packCandidateOutputSchemaV1, packRuntimeProfileV1, packStaticImportsV1,
  packRuntimePinsV1, packLimitsV1, packLimitsIconCollectionV2, packIconAcquisitionTimeoutMs,
  packLibraryRecordSchemaV1, packCandidateOutputSchemaV2IconCollection,
  packCandidateOutputJsonSchemaV2IconCollection,
  packManifestSchemaV2IconCollection, packAssetRefSchema, packValidationChecksV1,
  type PackCandidateOutputV1, type PackManifestV1, type PackLocalSchemaV1, type PackFileV1,
  type PackLibraryRecordV1, type PackEvidenceReceiptV1,
} from "../src/shared/packs.js";
import {
  PackContractError, validatePackCandidateOutput, validatePackLocalSchema, validatePackLocalValue,
  validatePackManifest, validatePackManifestV2IconCollection, validatePackManifestForFormat,
  validatePackCandidateOutputForFormat, validatePackCandidateOutputV2IconCollection,
  getPackValidationApplicability, parsePackManifestYaml, parsePackManifestYamlForFormat,
  stringifyPackManifestYaml, stringifyPackManifestYamlForFormat, validatePackPackageBytes as validateBytes,
  computePackContentHash as contentHash, computePackContentHashV2IconCollection as contentHashV2,
  computePackIconCollectionValidationBindingV2,
  validatePackLibraryRecord as validateLibrary, validatePackBuildResult,
  validatePackWorkspaceSnapshot as validateWorkspace, validatePackCreatorWorkflowOutput, validatePackSendReview,
  validatePackCreatorToolRequest, validatePackCreatorCommand, validatePackSurfaceSnapshot, validatePackLocalControlRequest,
  validatePackPreviewCommand, validatePackPreviewEvent, applyPackLocalControl, computePackCandidateHash as candidateHash,
  validatePackVersionChange,
  type PackSuppliedFileV1, type PackIntegrityResultV1,
} from "../src/shared/pack-validation.js";
import { type PackWorkspaceSnapshotV1 } from "../src/shared/pack-creator.js";
import { type PackPreviewBindingV1 } from "../src/shared/pack-runtime.js";
import { createPackIconCollectionManifestV2 } from "./pack-creator-fixtures.js";

function packSha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}
function computePackCandidateHash(candidate: PackCandidateOutputV1) {
  return candidateHash(candidate, packSha256);
}
function computePackContentHash(bytes: Uint8Array, files: readonly PackFileV1[]) {
  return contentHash(bytes, files, packSha256);
}

function largeWorkspaceEvidence(count: number, groupOffset = 0): PackEvidenceReceiptV1[] {
  return Array.from({ length: count }, (_, index) => ({
    schemaVersion: 1,
    evidenceId: `evidence-large-${index + groupOffset}`,
    sourceId: "source-main",
    assetId: null,
    representation: "document",
    filePath: `references/evidence-large-${index + groupOffset}.txt`,
    byteCount: 1,
    sha256: hash,
    sourceRevision: 0,
    captureRevision: 0,
    locator: { kind: "public-url", value: "https://example.test/reference" },
    capturedAt: "2026-01-01T00:00:00.000Z",
    productBuild: "Fixture build",
    renderProfile: null,
    redaction: "reviewed",
    review: "reviewed",
    supplyPurposes: ["local-review", "model-context"],
  }));
}

function largeWorkspace(count: number): PackWorkspaceSnapshotV1 {
  const workspace = createPackWorkspaceFixtureV1();
  const selectedEvidence = largeWorkspaceEvidence(count);
  const candidate = workspace.candidate!.output;
  candidate.selectedEvidenceIds = selectedEvidence.map((item) => item.evidenceId);
  candidate.components[0]!.evidenceIds = [];
  return {
    ...workspace,
    brief: { ...workspace.brief, sourceIds: ["source-main"] },
    selectedEvidence,
    candidate: {
      ...workspace.candidate!,
      contentHash: computePackCandidateHash(candidate),
      output: candidate,
    },
    build: {
      ...workspace.build!,
      binding: {
        ...workspace.build!.binding,
        candidateHash: computePackCandidateHash(candidate),
      },
    },
  } as PackWorkspaceSnapshotV1;
}
function validatePackPackageBytes(bytes: Uint8Array, files: readonly PackSuppliedFileV1[]) {
  return validateBytes(bytes, files, packSha256);
}
function validatePackLibraryRecord(value: unknown, inspected: PackIntegrityResultV1) {
  return validateLibrary(value, inspected, packSha256);
}
function validatePackWorkspaceSnapshot(value: unknown) {
  return validateWorkspace(value, packSha256);
}
const hash = packSha256("labelled offline contract fixture");
const selection = { evidenceIds: [], assetIds: [] };
const profile = { profileId: "test-light", width: 1280, height: 720, dpr: 1, uiScale: 100, theme: "light" } as const;
const stringSchema: PackLocalSchemaV1 = { type: "string", minLength: 1, maxLength: 80 };
const stateSchema: PackLocalSchemaV1 = {
  type: "object", properties: { query: stringSchema, expanded: { type: "boolean" } },
  required: ["query", "expanded"], additionalProperties: false,
};
const missingEvidence = {
  code: "required-evidence", severity: "warning", message: "This offline draft has no captured product evidence.",
  componentId: "custom-surface", path: null,
} as const;

// These strings are test data. No test imports, compiles, mounts, or evaluates them.
export function createPackCandidateFixtureV1(): PackCandidateOutputV1 {
  return {
    schemaVersion: 1,
    identity: { packId: "fixture-pack", version: "0.1.0", name: "Offline fixture Pack", product: { productId: "fixture-product", name: "Fixture Product" } },
    compatibility: { runtime: { ...packRuntimeProfileV1 }, renderProfiles: [{ ...profile }] },
    dependencies: [],
    components: [{
      componentId: "custom-surface", name: "Custom test surface",
      sourceEntry: "src/CustomSurface.tsx", stylePaths: ["src/CustomSurface.css"],
      fixtureSchema: {
        type: "object", properties: { heading: stringSchema }, required: ["heading"], additionalProperties: false,
      },
      stateSchema: structuredClone(stateSchema), initialState: { query: "test query", expanded: false },
      testFixtures: [{ fixtureId: "test-data", purpose: "test-data", values: { heading: "Labelled test heading" } }],
      controls: [{
        controlId: "set-query", targetId: "query", operation: "type",
        payloadSchema: { type: "object", properties: { value: stringSchema }, required: ["value"], additionalProperties: false },
        preconditions: [{ field: "expanded", equals: false }],
        assignments: [{ field: "query", from: { kind: "payload", field: "value" } }],
        visibleResult: { description: "Show the supplied test query.", stateFields: ["query"] },
        semanticTags: ["local-input"],
      }],
      targets: ["query", "heading"], supportedStates: [{ stateId: "initial", values: { query: "test query", expanded: false } }],
      dependencies: { shells: [], tokens: ["tokens/test.json"], themes: [], layouts: [], icons: [] },
      evidenceIds: [], assetIds: [],
    }],
    files: [
      {
        path: "src/CustomSurface.tsx", role: "source",
        content: 'import type { PackSurfacePropsV1 } from "@demo-creator/pack-runtime";\nimport "./CustomSurface.css";\nexport default function CustomSurface(props: PackSurfacePropsV1) { return <main className="custom-grid"><h1 data-demo-target="heading">{String((props.fixture as Record<string, unknown>).heading)}</h1><input data-demo-target="query" value={String((props.state as Record<string, unknown>).query)} onChange={event => props.requestControl({schemaVersion:1,componentId:"custom-surface",controlId:"set-query",targetId:"query",operation:"type",payload:{value:event.target.value}})} /></main>; }\n',
      },
      { path: "src/CustomSurface.css", role: "style", content: ".custom-grid { display: grid; grid-template-columns: 2fr 1fr; gap: 19px; }\n" },
      { path: "tokens/test.json", role: "tokens", content: '{"testGap":19}' },
    ],
    selectedEvidenceIds: [], selectedAssetIds: [], findings: [{ ...missingEvidence }],
  };
}

export function createPackDraftFixtureV1() {
  const candidate = validatePackCandidateOutput(createPackCandidateFixtureV1(), selection);
  const fileBytes = candidate.files.map((f) => ({ path: f.path, kind: "file" as const, bytes: Buffer.from(f.content, "utf8") }));
  const files: PackFileV1[] = candidate.files.map((f, i) => ({
    path: f.path, role: f.role, mime: f.role === "source" ? "text/typescript" : f.role === "style" ? "text/css" : "application/json",
    byteCount: fileBytes[i]!.bytes.byteLength, sha256: packSha256(fileBytes[i]!.bytes),
  }));
  const manifest: PackManifestV1 = {
    schemaVersion: 1, status: "draft", identity: candidate.identity, compatibility: candidate.compatibility,
    runtimeManifestHash: hash, productBuild: { status: "missing", reason: "Offline test data is not a product capture." },
    components: candidate.components.map((c) => ({ ...c, builtEntry: null, sourceHash: files[0]!.sha256, buildHash: null })),
    files, references: [], assets: [], dependencies: [], bundledDependencyIcons: [],
    rights: { status: "unresolved", reason: "No redistribution review in this fixture." },
    validation: ["schema", "build", "controls", "evidence", "rights", "fidelity", "isolation"].map((check) => ({
      validationId: `test-${check}`, check: check as PackManifestV1["validation"][number]["check"],
      testId: `offline-${check}`, testVersion: "1.0.0", status: check === "schema" ? "passing" : "not-run",
      inputHashes: { source: files[0]!.sha256, controls: hash, references: hash, profile: hash, runtime: hash },
      evidencePaths: [], scope: "offline", fidelityThreshold: null,
      reason: check === "schema" ? null : "This fixture did not run this acceptance check.", decisionRecordId: null,
    })),
    build: {
      schemaVersion: 1, status: "not-run",
      binding: {
        candidateId: "candidate-test", candidateRevision: 1, candidateHash: computePackCandidateHash(candidate),
        sourceHash: files[0]!.sha256, styleHash: files[1]!.sha256, assetHash: hash, runtimeManifestHash: hash,
      },
      runtime: { ...packRuntimeProfileV1 },
      options: { platform: "browser", format: "esm", target: "chrome132", jsx: "automatic", production: true, splitting: false },
      outputs: [], diagnostics: [], reason: "No source was built or executed.",
    },
    blockedReasons: ["Product evidence, rights, build, fidelity, and isolation checks are not complete."],
  };
  return { manifest, fileBytes, candidate };
}

test("prompt-authored component candidates allow empty evidence when no references exist", () => {
  const candidate = createPackCandidateFixtureV1();
  candidate.components[0]!.evidenceIds = [];
  candidate.selectedEvidenceIds = [];
  candidate.findings = [];
  assert.equal(validatePackCandidateOutput(candidate, selection).components[0]!.evidenceIds.length, 0);
});

test("Pack dependency pins are exact and component icon references use their pack IDs", () => {
  const candidate = createPackCandidateFixtureV1();
  candidate.dependencies = [{ packId: "azure-icons", version: "1.2.3", contentHash: "a".repeat(64) }];
  candidate.components[0]!.dependencies.icons = [{
    packId: "azure-icons", iconId: "add",
  }];
  const parsed = validatePackCandidateOutput(candidate, selection);
  assert.deepEqual(parsed.components[0]!.dependencies.icons,
    [{ packId: "azure-icons", iconId: "add" }]);
  assert.equal(candidateHash(parsed, packSha256).length, 64);
  candidate.components[0]!.dependencies.icons = [{
    packId: "fluent-icons", iconId: "add",
  }];
  assert.throws(() => validatePackCandidateOutput(candidate, selection), /not pinned/u);
  candidate.components[0]!.dependencies.icons = [{
    packId: "azure-icons", iconId: "add",
  }];
  candidate.dependencies = [...candidate.dependencies!, ...candidate.dependencies!];
  assert.throws(() => validatePackCandidateOutput(candidate, selection), /Duplicate/u);
});

function createPackIconCollectionCandidateV2() {
  return {
    schemaVersion: 2 as const,
    kind: "icon-collection" as const,
    identity: {
      packId: "icon-fixture", version: "0.1.0", name: "Offline icon collection",
      product: { productId: "fixture-product", name: "Fixture Product" },
    },
    components: [],
    files: [],
    selectedEvidenceIds: ["icon-evidence"],
    selectedAssetIds: ["icon-record"],
  };
}

export function createPackWorkspaceFixtureV1(): PackWorkspaceSnapshotV1 {
  const { manifest, candidate } = createPackDraftFixtureV1();
  return {
    schemaVersion: 1, workspaceId: "workspace-test", revision: 1,
    request: { requestId: "request-test", sessionId: null, modelId: "offline-model-placeholder", status: "idle" },
    brief: {
      schemaVersion: 1, request: "Create a custom test surface.",
      product: candidate.identity.product,
      surfaces: [{ surfaceId: "test-surface", description: "A labelled offline surface." }], tasks: [],
      sourceIds: [], requestedCompatibility: candidate.compatibility,
    },
    selectedEvidence: [], plan: null, progress: [],
    candidate: { candidateId: "candidate-test", revision: 1, contentHash: manifest.build.binding.candidateHash, output: candidate },
    runtime: { ...packRuntimeProfileV1 }, build: manifest.build,
    preview: { schemaVersion: 1, status: "not-run" }, findings: [{ ...missingEvidence }], browser: null,
  };
}

function rejectedCandidate(mutate: (candidate: PackCandidateOutputV1) => void, expected: RegExp) {
  const candidate = createPackCandidateFixtureV1();
  mutate(candidate);
  assert.throws(() => validatePackCandidateOutput(candidate, selection), expected);
}

test("custom TSX/CSS and an evidence-blocked draft share the canonical authorable fields", () => {
  const candidate = validatePackCandidateOutput(createPackCandidateFixtureV1(), selection);
  assert.match(candidate.files[0]!.content, /export default function CustomSurface/);
  assert.match(candidate.files[1]!.content, /grid-template-columns: 2fr 1fr/);
  assert.equal(candidate.findings[0]!.code, "required-evidence");
  const { manifest } = createPackDraftFixtureV1();
  assert.equal(validatePackManifest(manifest).status, "draft");
  assert.equal(manifest.components[0]!.builtEntry, null);
  assert.equal(manifest.validation.find((r) => r.check === "isolation")!.status, "not-run");
  assert.deepEqual(parsePackManifestYaml(stringifyPackManifestYaml(manifest)), manifest);
});

test("format v2 accepts code-free icon collections and rejects invalid branch data", () => {
  const candidate = createPackIconCollectionCandidateV2();
  const selectionV2 = { assetEvidence: [{ assetId: "icon-record", evidenceId: "icon-evidence" }] };
  assert.equal(packCandidateOutputSchemaV2IconCollection.safeParse(candidate).success, true);
  const validateCandidateJson = new Ajv({ strict: false }).compile(packCandidateOutputJsonSchemaV2IconCollection);
  assert.equal(validateCandidateJson(candidate), true, JSON.stringify(validateCandidateJson.errors));
  assert.equal(validateCandidateJson({ ...candidate, files: [{ path: "src/entry.tsx" }] }), false);
  assert.deepEqual(validatePackCandidateOutputV2IconCollection(candidate, selectionV2), candidate);
  assert.deepEqual(validatePackCandidateOutputForFormat(candidate, selectionV2), candidate);
  assert.equal(validatePackCandidateOutputForFormat(createPackCandidateFixtureV1(), selection).schemaVersion, 1);
  assert.equal(packAssetRefSchema.safeParse({ packId: "icons", packVersion: "1.0.0", assetId: "icon-record" }).success, true);
  assert.equal(packAssetRefSchema.safeParse({ packId: "icons", packVersion: "1.0.0", assetId: "icon-record", componentId: "fake" }).success, false);

  assert.throws(() => validatePackCandidateOutputForFormat({ ...candidate, schemaVersion: 3 }, selectionV2), /kind/);
  assert.throws(() => validatePackCandidateOutputForFormat({ ...candidate, kind: "component" }, selectionV2), /kind/);
  assert.throws(() => validatePackCandidateOutputForFormat(
    Object.fromEntries(Object.entries(candidate).filter(([key]) => key !== "kind")), selectionV2,
  ), /kind/);
  assert.equal(packCandidateOutputSchemaV2IconCollection.safeParse({ ...candidate, selectedAssetIds: [] }).success, false);
  assert.equal(packCandidateOutputSchemaV2IconCollection.safeParse({ ...candidate, components: [{ componentId: "fake" }] }).success, false);
  assert.equal(packCandidateOutputSchemaV2IconCollection.safeParse({ ...candidate, files: [{ path: "src/entry.tsx" }] }).success, false);
  assert.equal(packCandidateOutputSchemaV2IconCollection.safeParse({ ...candidate, controls: [] }).success, false);
  assert.throws(() => validatePackCandidateOutputV2IconCollection({
    ...candidate, selectedEvidenceIds: ["different-evidence"],
  }, selectionV2), /selectedEvidenceIds/);

  const manifest = createPackIconCollectionManifestV2();
  assert.equal(packManifestSchemaV2IconCollection.safeParse(manifest).success, true);
  assert.equal("productBuild" in manifest.references[0]!, false);
  assert.equal(validatePackManifestForFormat(manifest, packSha256).status, "validated-candidate");
  assert.deepEqual(parsePackManifestYamlForFormat(
    stringifyPackManifestYamlForFormat(manifest, packSha256), packSha256,
  ), manifest);
  assert.equal(validatePackManifestV2IconCollection(manifest, packSha256).components.length, 0);
  const applicability = getPackValidationApplicability(manifest);
  assert.deepEqual(applicability.filter((item) => item.applicability === "required").map((item) => item.check),
    ["schema", "asset-safety", "source-evidence", "icon-identity"]);
  const notApplicable = applicability.filter((item) => item.applicability === "not-applicable");
  assert.deepEqual(notApplicable.map((item) => item.check),
    ["component-build", "controls", "runtime", "style", "image-diff", "generated-code-isolation"]);
  assert.ok(notApplicable.every((item) => item.reason && item.reason.length > 0));
  assert.ok(notApplicable.every((item) => !manifest.validation.some((record) => record.check === item.check)));

  assert.throws(() => validatePackManifestForFormat({ ...manifest, schemaVersion: 3 }), /kind/);
  assert.throws(() => validatePackManifestForFormat({ ...manifest, kind: "component" }), /kind/);
  assert.equal(packManifestSchemaV2IconCollection.safeParse({ ...manifest, assets: [] }).success, false);
  assert.equal(packManifestSchemaV2IconCollection.safeParse({ ...manifest, components: [{ componentId: "fake" }] }).success, false);
  assert.equal(packManifestSchemaV2IconCollection.safeParse({
    ...manifest,
    files: [...manifest.files, {
      path: "source/entry.tsx", role: "source", mime: "text/typescript", byteCount: 0, sha256: hash,
    }],
  }).success, false);
  const svgManifest = structuredClone(manifest);
  const originalSvg = svgManifest.files.find((file) => file.role === "icon-original");
  assert.ok(originalSvg);
  originalSvg.path = "icons/original.svg";
  originalSvg.mime = "image/svg+xml";
  originalSvg.byteCount = 6;
  originalSvg.sha256 = packSha256("<svg/>");
  const sourceReceipt = svgManifest.references[0]!;
  if (sourceReceipt.schemaVersion !== 2) throw new Error("Expected source-file evidence.");
  sourceReceipt.filePath = originalSvg.path;
  sourceReceipt.byteCount = originalSvg.byteCount;
  sourceReceipt.sha256 = originalSvg.sha256;
  sourceReceipt.provenance.sourceRevisionHash = originalSvg.sha256;
  const transformedSvg = {
    ...originalSvg, path: "icons/transformed.svg", role: "icon-transformed" as const,
    byteCount: 12, sha256: packSha256("<svg id='p'/>"),
  };
  svgManifest.files.push(transformedSvg);
  svgManifest.assets[0]!.filePath = transformedSvg.path;
  svgManifest.validation = svgManifest.validation.map((record) => ({
    ...record,
    evidencePaths: record.check === "source-evidence" ? [originalSvg.path] : record.evidencePaths,
  }));
  const parsedSvgManifest = packManifestSchemaV2IconCollection.parse(svgManifest);
  const svgBinding = computePackIconCollectionValidationBindingV2(parsedSvgManifest, packSha256);
  const boundSvgManifest = {
    ...parsedSvgManifest,
    validation: parsedSvgManifest.validation.map((record) => ({ ...record, input: { ...svgBinding } })),
  };
  assert.equal(validatePackManifestV2IconCollection(boundSvgManifest, packSha256).assets[0]!.filePath,
    "icons/transformed.svg");
  const directSvg = structuredClone(boundSvgManifest);
  directSvg.assets[0]!.filePath = originalSvg.path;
  assert.throws(() => validatePackManifestV2IconCollection(directSvg, packSha256), /SVG original must link/i);
  const brokenEvidenceLink = structuredClone(manifest);
  brokenEvidenceLink.assets[0]!.evidenceId = "missing-evidence";
  assert.throws(() => validatePackManifestV2IconCollection(brokenEvidenceLink, packSha256), /selected icon must link/i);
  const mismatchedOriginal = structuredClone(manifest);
  const mismatchedReceipt = mismatchedOriginal.references[0]!;
  mismatchedReceipt.sha256 = packSha256("different original bytes");
  assert.throws(() => validatePackManifestV2IconCollection(mismatchedOriginal, packSha256), /Original icon bytes must match/);
  const incomplete = structuredClone(manifest);
  incomplete.validation[0]!.status = "not-run";
  incomplete.validation[0]!.reason = "The check did not run.";
  assert.throws(() => validatePackManifestV2IconCollection(incomplete, packSha256), /every applicable check to pass/);
  const staleInput = structuredClone(manifest);
  staleInput.validation[0]!.input.assetInventory = packSha256("stale inventory");
  assert.throws(() => validatePackManifestV2IconCollection(staleInput, packSha256), /input hashes are stale/);
  assert.throws(() => validatePackManifestV2IconCollection(manifest), /hash verifier is required/);

  const manifestBytes = Buffer.from(stringifyPackManifestYamlForFormat(manifest, packSha256));
  const tuples = [...manifest.files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
    .map((file) => [file.path, file.byteCount, file.sha256]);
  assert.equal(contentHashV2(manifestBytes, manifest.files, packSha256),
    packSha256(JSON.stringify([2, packSha256(manifestBytes), tuples])));
  assert.equal(contentHash(manifestBytes, manifest.files, packSha256),
    packSha256(JSON.stringify([1, packSha256(manifestBytes), tuples])));
});

test("icon collections support 10,000 assets with capacity-scaled discovery and acquisition", () => {
  const base = createPackIconCollectionManifestV2();
  const baseFile = base.files.find((file) => file.role === "icon-original")!;
  const baseReference = base.references[0]!;
  const baseAsset = base.assets[0]!;
  const scaled = {
    ...base,
    files: [
      ...base.files.filter((file) => file.role !== "icon-original"),
      ...Array.from({ length: 10_000 }, (_, index) => ({
        ...baseFile,
        path: `icons/original-${index}.png`,
      })),
    ],
    references: Array.from({ length: 10_000 }, (_, index) => ({
      ...baseReference,
      evidenceId: `evidence-${index}`,
      assetId: `icon-${index}`,
      filePath: `icons/original-${index}.png`,
    })),
    assets: Array.from({ length: 10_000 }, (_, index) => ({
      ...baseAsset,
      assetId: `icon-${index}`,
      evidenceId: `evidence-${index}`,
      filePath: `icons/original-${index}.png`,
    })),
  };
  const binding = computePackIconCollectionValidationBindingV2(
    packManifestSchemaV2IconCollection.parse(scaled),
    packSha256,
  );
  scaled.validation = scaled.validation.map((record) => ({
    ...record,
    input: { ...binding },
    evidencePaths: record.check === "source-evidence"
      ? Array.from({ length: 10_000 }, (_, index) => `icons/original-${index}.png`)
      : record.evidencePaths,
  }));

  assert.equal(validatePackManifestV2IconCollection(scaled, packSha256).assets.length, 10_000);
  assert.equal(packManifestSchemaV2IconCollection.safeParse({
    ...scaled,
    assets: Array.from({ length: packLimitsIconCollectionV2.assets + 1 }, (_, index) => ({
      ...baseAsset,
      assetId: `icon-${index}`,
      evidenceId: `evidence-${index}`,
      filePath: `icons/original-${index}.png`,
    })),
  }).success, false);
  assert.ok(
    packLimitsIconCollectionV2.discoveryPageSize *
      packLimitsIconCollectionV2.discoveryMaxPages >= packLimitsIconCollectionV2.assets,
  );
  assert.ok(
    packIconAcquisitionTimeoutMs(10_000) > packIconAcquisitionTimeoutMs(1),
  );
  assert.equal(packIconAcquisitionTimeoutMs(6_600), 3_330_000);
  assert.equal(packIconAcquisitionTimeoutMs(10_000), 5_030_000);
  assert.equal(
    packIconAcquisitionTimeoutMs(17_219),
    packLimitsIconCollectionV2.acquisitionMaxTimeoutMs,
  );
  assert.equal(
    packIconAcquisitionTimeoutMs(100_000),
    packLimitsIconCollectionV2.acquisitionMaxTimeoutMs,
  );
});

test("SDK JSON schema derives from shared Zod fields and rejects authority claims", () => {
  const ajv = new Ajv({ strict: false });
  const validate = ajv.compile(packCandidateOutputJsonSchemaV1);
  const candidate = createPackCandidateFixtureV1();
  assert.equal(validate(candidate), true, JSON.stringify(validate.errors));
  assert.equal(validate({ ...candidate, acceptance: { actor: "model" } }), false);
  assert.equal(validate({ ...candidate, schemaVersion: 2 }), false);
  assert.equal(validate({ ...candidate, files: [{ ...candidate.files[0], sha256: hash }] }), false);
  assert.equal(validate({ ...candidate, components: [{ ...candidate.components[0], builtEntry: "built/entry.js" }] }), false);
  assert.equal(validate({ ...candidate, compatibility: { ...candidate.compatibility, runtime: { ...packRuntimeProfileV1, react: "^19" } } }), false);
  const fixtureSchema = candidate.components[0]!.fixtureSchema;
  candidate.components[0]!.fixtureSchema = { ...fixtureSchema, default: { heading: "Invented product fact" } } as unknown as PackLocalSchemaV1;
  assert.equal(validate(candidate), false);
});

test("exact runtime and build pins have no dependency fallback", () => {
  assert.deepEqual(packRuntimePinsV1, { react: "19.3.1", reactDom: "19.3.1", fluent: "9.75.1", esbuild: "0.28.2", controlApi: 1 });
  assert.equal(packStaticImportsV1.includes("react/jsx-runtime"), true);
  assert.equal((packStaticImportsV1 as readonly string[]).includes("react-dom"), false);
  assert.equal(packLimitsV1.buildDeadlineMs, 30_000);
  assert.equal(packLimitsV1.previewDeadlineMs, 10_000);
  rejectedCandidate((c) => { c.compatibility.runtime.reactDom = "19.3.0" as "19.3.1"; }, /reactDom/);
  rejectedCandidate((c) => { c.compatibility.runtime.esbuild = "0.29.0" as "0.28.2"; }, /esbuild/);
  rejectedCandidate((c) => { c.compatibility.runtime.importProfile = "unrestricted" as "pack-static-imports-v1"; }, /importProfile/);
});

test("unknown keys, future versions, semver ranges, and dishonest model bytes fail", () => {
  for (const field of ["acceptance", "build", "references", "runtimeManifestHash", "contentHash"]) {
    assert.throws(() => validatePackCandidateOutput({ ...createPackCandidateFixtureV1(), [field]: hash }, selection), /Unrecognized key/);
  }
  assert.throws(() => validatePackCandidateOutput({ ...createPackCandidateFixtureV1(), schemaVersion: 2 }, selection), /schemaVersion/);
  rejectedCandidate((c) => { c.identity.version = "^1.0.0"; }, /version/);
  rejectedCandidate((c) => { c.identity.version = "1.0.0-01"; }, /version/);
  rejectedCandidate((c) => { c.files[0] = { ...c.files[0]!, sha256: hash } as never; }, /Unrecognized key/);
});

test("accepted Pack version changes require patch, minor, or major bumps for their contract changes", () => {
  const previous = createPackDraftFixtureV1().manifest;

  const patch = structuredClone(previous);
  patch.identity.name = "Updated label";
  patch.components[0]!.controls[0]!.visibleResult.description = "Show the changed copy.";
  const initialState = patch.components[0]!.initialState;
  assert.ok(initialState && typeof initialState === "object" && !Array.isArray(initialState));
  if (!initialState || typeof initialState !== "object" || Array.isArray(initialState)) {
    throw new Error("The initial state must be an object.");
  }
  initialState.query = "updated initial query";
  patch.identity.version = "0.1.1";
  assert.doesNotThrow(() => validatePackVersionChange(previous, patch, packSha256));

  const additive = structuredClone(previous);
  const additionalControl = structuredClone(additive.components[0]!.controls[0]!);
  additionalControl.controlId = "set-query-again";
  additive.components[0]!.controls.push(additionalControl);
  additive.identity.version = "0.1.1";
  assert.throws(() => validatePackVersionChange(previous, additive, packSha256), /minor version bump/i);
  additive.identity.version = "0.2.0";
  assert.doesNotThrow(() => validatePackVersionChange(previous, additive, packSha256));

  const assertMinorBumpRequired = (change: (manifest: typeof previous) => void) => {
    const next = structuredClone(previous);
    change(next);
    next.identity.version = "0.1.1";
    assert.throws(() => validatePackVersionChange(previous, next, packSha256), /minor version bump/i);
    next.identity.version = "0.2.0";
    assert.doesNotThrow(() => validatePackVersionChange(previous, next, packSha256));
  };
  assertMinorBumpRequired((next) => {
    const state = next.components[0]!.stateSchema;
    assert.equal(state.type, "object");
    if (state.type !== "object") throw new Error("The state schema must be an object.");
    const query = state.properties.query;
    assert.ok(query && query.type === "string");
    if (!query || query.type !== "string") throw new Error("The query state must be a string.");
    query.maxLength = 100;
  });
  assertMinorBumpRequired((next) => {
    next.compatibility.renderProfiles.push({ ...next.compatibility.renderProfiles[0]!, profileId: "test-dark" });
  });
  assertMinorBumpRequired((next) => {
    next.components[0]!.targets.push("status");
  });

  const breaking = structuredClone(previous);
  const assignment = breaking.components[0]!.controls[0]!.assignments[0]!;
  assignment.from = { kind: "literal", value: "A different transition." };
  breaking.identity.version = "0.2.0";
  assert.throws(() => validatePackVersionChange(previous, breaking, packSha256), /major version bump/i);
  breaking.identity.version = "1.0.0";
  assert.doesNotThrow(() => validatePackVersionChange(previous, breaking, packSha256));

  const narrowed = structuredClone(previous);
  const payload = narrowed.components[0]!.controls[0]!.payloadSchema;
  assert.equal(payload.type, "object");
  if (payload.type !== "object") throw new Error("The control payload must be an object.");
  const value = payload.properties.value;
  assert.ok(value && value.type === "string");
  if (!value || value.type !== "string") throw new Error("The control value must be a string.");
  value.maxLength = 40;
  narrowed.identity.version = "0.2.0";
  assert.throws(() => validatePackVersionChange(previous, narrowed, packSha256), /major version bump/i);
  narrowed.identity.version = "1.0.0";
  assert.doesNotThrow(() => validatePackVersionChange(previous, narrowed, packSha256));

  patch.identity.version = "0.1.0+build.1";
  assert.throws(() => validatePackVersionChange(previous, patch, packSha256), /higher semantic precedence/i);

  const prerelease = structuredClone(previous);
  prerelease.identity.version = "0.1.1-alpha.1";
  const prereleaseNext = structuredClone(prerelease);
  prereleaseNext.identity.version = "0.1.1-alpha.2";
  assert.doesNotThrow(() => validatePackVersionChange(prerelease, prereleaseNext, packSha256));
  prereleaseNext.identity.version = "0.1.1";
  assert.doesNotThrow(() => validatePackVersionChange(prerelease, prereleaseNext, packSha256));
});

test("escaping, Windows devices, aliases, directory collisions, and unsafe config paths fail", () => {
  for (const path of ["../escape.tsx", "/root.tsx", "C:/outside.tsx", "\\\\server\\share.tsx", "src\\entry.tsx",
    "src/NUL.tsx", "src/COM1.tsx", "src/lpt².tsx", "src/file .tsx/../a.tsx", "src/trailing./x.tsx",
    "src/a:stream.tsx", "src/a\u0000.tsx", "src//entry.tsx", "manifest.yaml"]) {
    rejectedCandidate((c) => { c.files[0]!.path = path; }, /path|manifest/);
  }
  rejectedCandidate((c) => { c.files.push({ path: "SRC/helper.ts", role: "source", content: "export const a = 1;" }); }, /Windows path collision/);
  rejectedCandidate((c) => { c.files.push({ ...c.files[0]! }); }, /Duplicate/);
  rejectedCandidate((c) => { c.files.push({ path: "src/CustomSurface.tsx/helper.ts", role: "source", content: "" }); }, /File\/directory collision/);
  rejectedCandidate((c) => { c.files.push({ path: "tokens/package.json", role: "tokens", content: "{}" }); }, /configuration/);
  rejectedCandidate((c) => { c.files.push({ path: "src/cafe\u0301.ts", role: "source", content: "" }); }, /NFC/);
});

test("file extensions, declared files, IDs, targets, selected receipts, and asset links are enforced", () => {
  for (const [path, role] of [
    ["design/values.json", "design"],
    ["design/patterns.json", "design"],
  ] as const) {
    const candidate = createPackCandidateFixtureV1();
    candidate.files.push({
      path,
      role,
      content: path.endsWith("patterns.json")
        ? JSON.stringify({ schemaVersion: 1, patterns: [] })
        : JSON.stringify({ schemaVersion: 1, categories: {} }),
    });
    if (path.endsWith("patterns.json")) {
      candidate.files.push({
        path: "DESIGN.md",
        role: "design",
        content: "# Design\n\n## Page and form patterns\n",
      });
    }
    assert.doesNotThrow(() => validatePackCandidateOutput(candidate, selection));
    assert.equal(path.endsWith(".json"), true);
  }
  rejectedCandidate((c) => { c.files[0]!.path = "src/component.js"; }, /extension/);
  rejectedCandidate((c) => { c.components[0]!.sourceEntry = "src/missing.tsx"; }, /Missing source file/);
  rejectedCandidate((c) => { c.components[0]!.stylePaths = ["src/missing.css"]; }, /Missing style file/);
  rejectedCandidate((c) => { c.components.push(structuredClone(c.components[0]!)); }, /Duplicate/);
  rejectedCandidate((c) => { c.components[0]!.targets.push("query"); }, /Duplicate/);
  rejectedCandidate((c) => { c.components[0]!.controls[0]!.targetId = "arbitrary-selector"; }, /Unknown target/);
  rejectedCandidate((c) => { c.selectedEvidenceIds = ["invented-receipt"]; }, /selectedEvidenceIds.*Unknown link/);
  rejectedCandidate((c) => { c.components[0]!.assetIds = ["invented-icon"]; }, /assetIds.*Unknown link/);
  const missingFinding = createPackCandidateFixtureV1();
  missingFinding.findings = [];
  assert.throws(() => validatePackCandidateOutput(
    missingFinding,
    { evidenceIds: ["evidence-required"], assetIds: [] },
  ), /Missing evidence finding/);
  rejectedCandidate((c) => { c.findings[0]!.componentId = "missing"; }, /findings.componentId/);
  rejectedCandidate((c) => { c.components[0]!.dependencies.shells.push("custom-surface"); }, /itself/);
});

test("bounded local schemas reject defaults, remote references, invalid bounds, and missing required values", () => {
  assert.throws(() => validatePackLocalSchema({ ...stringSchema, $ref: "https://example.invalid/schema" }), /Invalid input|Unrecognized/);
  assert.throws(() => validatePackLocalSchema({ ...stringSchema, default: "Invented value" }), /Invalid input|Unrecognized/);
  assert.throws(() => validatePackLocalSchema({ type: "array", items: stringSchema }), /Invalid input/);
  assert.throws(() => validatePackLocalSchema({ type: "string", minLength: 10, maxLength: 2 }), /Invalid string bounds/);
  assert.throws(() => validatePackLocalSchema({ type: "number", minimum: 2, maximum: 1 }), /Invalid number bounds/);
  assert.throws(() => validatePackLocalSchema({ type: "array", items: stringSchema, minItems: 3, maxItems: 1 }), /Invalid array bounds/);
  assert.throws(() => validatePackLocalSchema({ type: "string", minLength: 1, maxLength: 2, enum: ["long"] }), /Enum exceeds/);
  assert.throws(() => validatePackLocalSchema({ type: "object", properties: {}, required: ["unknown"], additionalProperties: false }), /Unknown link/);
  assert.throws(() => validatePackLocalValue(stateSchema, { expanded: false }), /query.*Required/);
  assert.throws(() => validatePackLocalValue(stateSchema, { query: "test", expanded: false, serviceEndpoint: "https://example.invalid" }), /Unknown field/);
  assert.throws(() => validatePackLocalValue(stateSchema, { query: "test", expanded: "false" }), /Invalid boolean/);
  assert.deepEqual(validatePackLocalValue(stateSchema, { query: "test", expanded: false }), { query: "test", expanded: false });
  rejectedCandidate((c) => { c.components[0]!.initialState = { expanded: false }; }, /query.*Required/);
  rejectedCandidate((c) => { c.components[0]!.testFixtures[0]!.values = {}; }, /heading.*Required/);
});

test("source/text/JSON input budgets fail before recursive parsing or retention", () => {
  rejectedCandidate((c) => { c.files[0]!.content = "💡".repeat(300_000); }, /Text byte limit/);
  rejectedCandidate((c) => { c.files = Array.from({ length: 65 }, (_, i) => ({ path: `src/file${i}.ts`, role: "source", content: "" })); }, /files/);
  rejectedCandidate((c) => { c.files[2]!.content = "{broken"; }, /Invalid JSON file/);
  rejectedCandidate((c) => { c.files[0]!.content = "\ud800"; }, /valid Unicode/);
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;
  assert.throws(() => validatePackCandidateOutput(cycle, selection), /Cyclic/);
  let deep: unknown = "test";
  for (let i = 0; i < 30; i++) deep = [deep];
  assert.throws(() => validatePackLocalValue(stringSchema, deep), /JSON limit/);
  assert.throws(() => validatePackCandidateOutput(new Date(), selection), /Plain JSON/);
  assert.throws(() => validatePackCandidateOutput(JSON.parse('{"__proto__":{}}'), selection), /Reserved JSON key/);
});

test("local transitions are typed, atomic, and do not mutate snapshots on failure", () => {
  const component = createPackCandidateFixtureV1().components[0]!;
  const snapshot = { fixture: { heading: "Test heading" }, state: { query: "before", expanded: false } };
  const request = { schemaVersion: 1, componentId: component.componentId, controlId: "set-query", targetId: "query", operation: "type", payload: { value: "after" } };
  const next = applyPackLocalControl(component, snapshot, request);
  assert.deepEqual(next.state, { query: "after", expanded: false });
  assert.deepEqual(snapshot.state, { query: "before", expanded: false });
  assert.notEqual(next.fixture, snapshot.fixture);
  assert.throws(() => applyPackLocalControl(component, snapshot, { ...request, payload: { value: 100 } }), /value.*string/);
  assert.throws(() => applyPackLocalControl(component, snapshot, { ...request, operation: "shell" }), /operation/);
  assert.throws(() => applyPackLocalControl(component, { ...snapshot, state: { ...snapshot.state, expanded: true } }, request), /precondition/);
  assert.deepEqual(snapshot.state, { query: "before", expanded: false });
  rejectedCandidate((c) => { c.components[0]!.controls[0]!.assignments[0]!.field = "unknown"; }, /state field/);
  rejectedCandidate((c) => { c.components[0]!.controls[0]!.assignments[0]!.from = { kind: "payload", field: "missing" }; }, /Payload field/);
  rejectedCandidate((c) => {
    const payload = c.components[0]!.controls[0]!.payloadSchema;
    if (payload.type === "object") payload.properties.value = { type: "string", minLength: 0, maxLength: 200 };
  }, /incompatible/);
  rejectedCandidate((c) => { c.components[0]!.controls[0]!.visibleResult.stateFields = ["expanded"]; }, /visibleResult.*Unknown link/);
});

test("draft evidence and build status cannot masquerade as executable or accepted", () => {
  const { manifest } = createPackDraftFixtureV1();
  assert.throws(() => validatePackManifest({ ...manifest, status: "executable-candidate", blockedReasons: [] }), /Executable candidates/);
  const builtClaim = structuredClone(manifest);
  builtClaim.components[0]!.builtEntry = "built/fake.js";
  assert.throws(() => validatePackManifest(builtClaim), /unbuilt draft/);
  for (const check of ["build", "fidelity", "isolation", "evidence"] as const) {
    const claim = structuredClone(manifest);
    const record = claim.validation.find((r) => r.check === check)!;
    record.status = "passing"; record.reason = null;
    assert.throws(() => validatePackManifest(claim), /validation/);
  }
  const source = structuredClone(manifest);
  source.validation[0]!.inputHashes.runtime = packSha256("stale");
  assert.throws(() => validatePackManifest(source), /Stale runtime validation/);
  const omitted = structuredClone(manifest);
  omitted.validation = omitted.validation.filter((r) => r.check !== "isolation");
  assert.throws(() => validatePackManifest(omitted), /Each required check/);
  assert.throws(() => validatePackManifest({ ...manifest, blockedReasons: [] }), /blockedReasons/);
});

test("pure byte integrity rejects undeclared files, altered bytes, links, and stale library acceptance", () => {
  const { manifest, fileBytes } = createPackDraftFixtureV1();
  const manifestBytes = Buffer.from(stringifyPackManifestYaml(manifest));
  const inspected = validatePackPackageBytes(manifestBytes, fileBytes);
  assert.equal(inspected.manifest.status, "draft");
  assert.equal(inspected.manifestHash, packSha256(manifestBytes));
  assert.equal(inspected.contentHash, computePackContentHash(manifestBytes, manifest.files));
  assert.equal(computePackContentHash(manifestBytes, [...manifest.files].reverse()), inspected.contentHash);
  assert.notEqual(computePackContentHash(Buffer.concat([manifestBytes, Buffer.from("\n")]), manifest.files), inspected.contentHash);
  assert.throws(() => validatePackPackageBytes(manifestBytes, [{ ...fileBytes[0]!, bytes: Buffer.from("altered") }, ...fileBytes.slice(1)]), /CustomSurface.tsx.*SHA-256 mismatch/);
  assert.throws(() => validatePackPackageBytes(manifestBytes, [...fileBytes, { path: "extra.txt", kind: "file", bytes: Buffer.from("extra") }]), /Undeclared/);
  assert.throws(() => validatePackPackageBytes(manifestBytes, fileBytes.slice(1)), /missing/);
  assert.throws(() => validatePackPackageBytes(manifestBytes, [{ ...fileBytes[0]!, kind: "link" }, ...fileBytes.slice(1)]), /Links and reparse/);
  assert.throws(() => validatePackPackageBytes(manifestBytes, [{ ...fileBytes[0]!, kind: "reparse" }, ...fileBytes.slice(1)]), /Links and reparse/);
  assert.throws(() => validatePackPackageBytes(Uint8Array.of(0xff), fileBytes), /Invalid UTF-8/);
  const record: PackLibraryRecordV1 = {
    schemaVersion: 1, status: "accepted", packId: manifest.identity.packId, version: manifest.identity.version,
    contentHash: inspected.contentHash, packageLocator: "main-owned-package-handle",
    acceptance: { actor: "local-author", authorId: "offline-test-author", acceptedAt: "2026-11-06T00:00:00Z", contentHash: inspected.contentHash },
    inspectedValidationHashes: manifest.validation.map((v) => ({ validationId: v.validationId, sha256: packSha256(JSON.stringify(v)) })),
  };
  assert.equal(packLibraryRecordSchemaV1.safeParse(record).success, true);
  assert.throws(() => validatePackLibraryRecord(record, inspected), /draft cannot enter/);
  assert.equal(packLibraryRecordSchemaV1.safeParse({ ...record, packageLocator: "C:\\outside" }).success, false);
  assert.equal(packCandidateOutputSchemaV1.safeParse({ ...createPackCandidateFixtureV1(), libraryRecord: record }).success, false);
});

test("plain YAML rejects aliases, duplicate keys, multiple documents, tags, and unsupported versions", () => {
  assert.throws(() => parsePackManifestYaml("schemaVersion: 1\nschemaVersion: 1\n"), /unique|Duplicate|Map keys/);
  assert.throws(() => parsePackManifestYaml("schemaVersion: 1\nx: &value test\ny: *value\n"), /alias|anchor/i);
  assert.throws(() => parsePackManifestYaml("schemaVersion: 1\n---\nschemaVersion: 1\n"), /one YAML document/);
  assert.throws(() => parsePackManifestYaml("schemaVersion: !unsafe 1\n"), /tag|parse YAML/i);
  const { manifest } = createPackDraftFixtureV1();
  assert.throws(() => parsePackManifestYaml(stringifyPackManifestYaml(manifest).replace("schemaVersion: 1", "schemaVersion: 2")), /schemaVersion/);
});

test("main-produced build records are pinned, bounded, and separate from model output", () => {
  const { manifest } = createPackDraftFixtureV1();
  assert.equal(validatePackBuildResult(manifest.build).status, "not-run");
  const successful = {
    schemaVersion: 1, status: "succeeded", binding: manifest.build.binding, runtime: manifest.build.runtime,
    options: manifest.build.options, outputs: [{ path: "built/entry.js", role: "built-js", mime: "text/javascript", byteCount: 1, sha256: hash }],
    diagnostics: [], buildHash: hash,
  };
  assert.equal(validatePackBuildResult(successful).status, "succeeded");
  assert.throws(() => validatePackBuildResult({ ...successful, outputs: [] }), /outputs/);
  assert.throws(() => validatePackBuildResult({ ...successful, outputs: [{ ...successful.outputs[0], role: "source", path: "src/fake.ts", mime: "text/typescript" }] }), /Only emitted/);
  assert.equal(validatePackBuildResult({
    ...successful, options: { ...successful.options, splitting: true },
  }).status, "succeeded");
  assert.throws(() => validatePackBuildResult({ ...successful, diagnostics: [{ severity: "error", message: "Test error.", path: null, line: null, column: null }] }), /cannot contain errors/);
  assert.throws(() => validatePackBuildResult({ ...successful, diagnostics: Array.from({ length: 129 }, () => ({ severity: "info", message: "Test log.", path: null, line: null, column: null })) }), /diagnostics/);
});

test("component sourceHash must match the byte-verified sourceEntry inventory hash", () => {
  const { manifest, fileBytes } = createPackDraftFixtureV1();
  const component = manifest.components[0]!;
  const entry = manifest.files.find((file) => file.path === component.sourceEntry)!;
  const supplied = fileBytes.find((file) => file.path === component.sourceEntry)!;
  assert.equal(packSha256(supplied.bytes), entry.sha256);
  assert.equal(component.sourceHash, entry.sha256);
  const manifestBytes = Buffer.from(stringifyPackManifestYaml(manifest));
  assert.equal(validatePackPackageBytes(manifestBytes, fileBytes).manifest.components[0]!.sourceHash, entry.sha256);

  const mismatched = structuredClone(manifest);
  mismatched.components[0]!.sourceHash = packSha256("different component source");
  assert.notEqual(mismatched.components[0]!.sourceHash, entry.sha256);
  assert.throws(() => validatePackManifest(mismatched), (error: unknown) =>
    error instanceof PackContractError && error.field === "components.sourceHash" &&
    error.message.includes(component.sourceEntry));
});

test("built-entry bindings inspect supplied artifacts without clearing a draft's evidence blockers", () => {
  const { manifest } = createPackDraftFixtureV1();
  const output: PackFileV1 = {
    path: "built/fixture.js", role: "built-js", mime: "text/javascript", byteCount: Buffer.byteLength("synthetic-output-not-run"),
    sha256: packSha256("synthetic-output-not-run"),
  };
  manifest.build = {
    schemaVersion: 1, status: "succeeded", binding: manifest.build.binding, runtime: manifest.build.runtime,
    options: manifest.build.options, outputs: [output], buildHash: hash, diagnostics: [],
  };
  manifest.files.push({ ...output });
  manifest.components[0]!.builtEntry = output.path;
  manifest.components[0]!.buildHash = hash;
  assert.equal(validatePackManifest(manifest).status, "draft");
  assert.equal(manifest.validation.find((r) => r.check === "fidelity")!.status, "not-run");
  const missing = structuredClone(manifest);
  missing.components[0]!.builtEntry = null;
  assert.throws(() => validatePackManifest(missing), /current hashed built entry/);
  const stale = structuredClone(manifest);
  stale.components[0]!.buildHash = packSha256("old build");
  assert.throws(() => validatePackManifest(stale), /current hashed built entry/);
  const altered = structuredClone(manifest);
  altered.files.at(-1)!.sha256 = packSha256("altered bytes");
  assert.throws(() => validatePackManifest(altered), /Build inventory mismatch/);
  const extra = structuredClone(manifest);
  extra.files.push({ ...output, path: "built/unbound.js" });
  assert.throws(() => validatePackManifest(extra), /Unbound built files/);
  const mime = structuredClone(manifest);
  mime.files[0]!.mime = "text/plain";
  assert.throws(() => validatePackManifest(mime), /MIME mismatch/);
});

const previewBinding: PackPreviewBindingV1 = {
  workspaceId: "workspace-test", workspaceRevision: 1, requestId: "request-test",
  candidateId: "candidate-test", candidateRevision: 1, candidateHash: hash, buildHash: hash, epoch: 1,
};
test("preview messages expose only local data and reject privileges and stale bindings", () => {
  const component = createPackCandidateFixtureV1().components[0]!;
  const snapshot = { schemaVersion: 1, componentId: component.componentId, fixture: { heading: "Test heading" }, state: { query: "test", expanded: false }, assets: [] };
  const render = { schemaVersion: 1, kind: "render", binding: previewBinding, snapshot };
  assert.deepEqual(validatePackPreviewCommand(render, previewBinding, component).kind, "render");
  assert.equal(validatePackSurfaceSnapshot(snapshot, component).componentId, component.componentId);
  assert.throws(() => validatePackSurfaceSnapshot({ ...snapshot, fixture: {} }, component), /heading/);
  assert.throws(() => validatePackPreviewCommand({ ...render, browser: "capture-handle" }, previewBinding, component), /Unrecognized key/);
  for (const kind of ["eval", "send", "save", "accept", "navigate", "read-file"]) {
    assert.throws(() => validatePackPreviewCommand({ ...render, kind }, previewBinding, component), /kind/);
  }
  assert.throws(() => validatePackPreviewCommand({ ...render, binding: { ...previewBinding, epoch: 0 } }, previewBinding, component), /Stale preview/);
  assert.throws(() => validatePackPreviewCommand({ ...render, binding: { ...previewBinding, candidateHash: packSha256("old") } }, previewBinding, component), /Stale preview/);
  assert.equal(validatePackPreviewEvent({ schemaVersion: 1, kind: "heartbeat", binding: previewBinding, sequence: 1 }, previewBinding, component).kind, "heartbeat");
  assert.throws(() => validatePackPreviewEvent({ schemaVersion: 1, kind: "ready", binding: previewBinding, componentId: "unknown" }, previewBinding, component), /Unknown component/);
  assert.throws(() => validatePackPreviewEvent({ schemaVersion: 1, kind: "heartbeat", binding: previewBinding, sequence: 1, acceptance: true }, previewBinding, component), /Unrecognized key/);
  assert.throws(() => validatePackLocalControlRequest({ schemaVersion: 1, componentId: component.componentId, controlId: "new-control", targetId: "query", operation: "type", payload: {} }, component), /Unknown control/);
});

test("workspace, plan, browser acknowledgements, and builds cannot preserve stale authority", () => {
  const workspace = createPackWorkspaceFixtureV1();
  assert.deepEqual(validatePackWorkspaceSnapshot(workspace), workspace);
  for (const key of ["consentToken", "sendGrant", "browserActionQueue", "credential", "workspacePath"]) {
    assert.throws(() => validatePackWorkspaceSnapshot({ ...workspace, [key]: "forbidden" }), /Unrecognized key/);
  }
  const stale = structuredClone(workspace);
  stale.candidate!.revision++;
  assert.throws(() => validatePackWorkspaceSnapshot(stale), /Stale build/);
  const edited = structuredClone(workspace);
  edited.candidate!.output.files[0]!.content += "\n// Offline edit.";
  assert.throws(() => validatePackWorkspaceSnapshot(edited), /Candidate hash/);
  assert.throws(() => validatePackWorkspaceSnapshot({
    ...workspace, browser: { ownerId: "pack-owner", workspaceId: "workspace-test", workspaceRevision: 0,
      requestId: "request-test", lifecycleGeneration: 1, epoch: 1, status: "available" },
  }), /Stale browser/);
  assert.throws(() => validatePackWorkspaceSnapshot({
    ...workspace, plan: { schemaVersion: 1, requestId: "old-request", steps: [{ stepId: "step-test",
      surfaceId: "test-surface", description: "Test step.", evidenceIds: [], status: "planned" }] },
  }), /Stale request/);
  assert.throws(() => validatePackWorkspaceSnapshot({
    ...workspace, preview: { schemaVersion: 1, status: "ready", binding: previewBinding, findings: [] },
  }), /Stale preview/);
  const blocked = { ...workspace, preview: { schemaVersion: 1, status: "blocked", binding: null, findings: [{
    code: "isolation-unavailable", severity: "error", message: "No preview host is enabled.", componentId: null, path: null,
  }] } };
  assert.equal(validatePackWorkspaceSnapshot(blocked).preview.status, "blocked");
});

test("workspace evidence and candidate selection accept 512 records and reject 513", () => {
  assert.equal(validatePackWorkspaceSnapshot(largeWorkspace(512)).selectedEvidence.length, 512);
  assert.throws(() => validatePackWorkspaceSnapshot(largeWorkspace(513)), /Too big/u);

  const candidate = createPackCandidateFixtureV1();
  candidate.selectedEvidenceIds = largeWorkspaceEvidence(512).map((item) => item.evidenceId);
  assert.equal(packCandidateOutputSchemaV1.safeParse(candidate).success, true);
  candidate.selectedEvidenceIds.push("evidence-large-overflow");
  assert.equal(packCandidateOutputSchemaV1.safeParse(candidate).success, false);
  candidate.selectedEvidenceIds.pop();
  candidate.components[0]!.evidenceIds = candidate.selectedEvidenceIds.slice(0, 129);
  assert.equal(packCandidateOutputSchemaV1.safeParse(candidate).success, false);

  const receipts = largeWorkspaceEvidence(128);
  const review = {
    schemaVersion: 1,
    binding: {
      workspaceId: "workspace-test",
      expectedWorkspaceRevision: 1,
      requestId: "request-test",
      candidateId: "candidate-test",
      expectedCandidateRevision: 1,
      candidateHash: hash,
      browserEpoch: null,
    },
    briefHash: hash,
    evidence: receipts.map((item) => ({
      evidenceId: item.evidenceId, sha256: item.sha256, purpose: "model-context",
    })),
    modelId: "model-test",
  };
  assert.equal(validatePackSendReview(review, receipts).evidence.length, 128);
  assert.throws(() => validatePackSendReview({
    ...review,
    evidence: [...review.evidence, {
      evidenceId: "evidence-send-overflow", sha256: hash, purpose: "model-context",
    }],
  }, [...receipts, ...largeWorkspaceEvidence(1, 10_000)]), /Too big/u);
});

test("workspace validation accepts large capture identity graphs past the old JSON node limit", () => {
  const groupReceipts = Array.from({ length: 36 }, (_, group) =>
    ["screenshot", "dom", "styles"].map((representation, part) => ({
      ...largeWorkspaceEvidence(1, group * 3 + part)[0]!,
      groupId: `capture-group-${group}`,
      representation: representation as PackEvidenceReceiptV1["representation"],
      evidenceId: `evidence-capture-${group}-${representation}`,
    }))).flat();
  const other = largeWorkspaceEvidence(20, 1000);
  const workspace = largeWorkspace(0);
  workspace.selectedEvidence = [...groupReceipts, ...other];
  workspace.build = {
    schemaVersion: 1,
    status: "succeeded",
    binding: workspace.build!.binding,
    runtime: workspace.build!.runtime,
    options: workspace.build!.options,
    outputs: [{
      path: "dist/preview.js",
      role: "built-js",
      mime: "text/javascript",
      byteCount: 1,
      sha256: hash,
    }],
    buildHash: hash,
    diagnostics: Array.from({ length: 60 }, (_, index) => ({
      severity: "info" as const,
      message: `Diagnostic ${index}.`,
      path: "src/fixture.tsx",
      line: index + 1,
      column: 0,
    })),
  };
  workspace.captureSession = {
    sessionId: "capture-session-large",
    origin: "https://example.test",
    frozen: false,
    digest: null,
    tuples: Array.from({ length: 36 }, (_, group) => ({
      groupId: `capture-group-${group}`,
      documentUrl: `https://example.test/page-${group}`,
      documentHash: hash,
      resources: Array.from({ length: 260 }, (_, resource) => ({
        url: `https://example.test/resource-${group}-${resource}.js`,
        hash,
      })),
    })),
  };
  assert.equal(validatePackWorkspaceSnapshot(workspace).selectedEvidence.length, 128);
});

test("needs-evidence output and bounded tool requests are not Packs or authorization", () => {
  assert.equal(validatePackCreatorWorkflowOutput({ schemaVersion: 1, kind: "needs-evidence", findings: [{ ...missingEvidence }] }, selection).kind, "needs-evidence");
  assert.equal(validatePackCreatorWorkflowOutput({ schemaVersion: 1, kind: "candidate", candidate: createPackCandidateFixtureV1() }, selection).kind, "candidate");
  assert.throws(() => validatePackCandidateOutput({ schemaVersion: 1, kind: "needs-evidence", findings: [missingEvidence] }, selection), /identity/);
  const workspaceBinding = {
    workspaceId: "workspace-test", expectedWorkspaceRevision: 1, requestId: "request-test",
    candidateId: null, expectedCandidateRevision: null, candidateHash: null, browserEpoch: null,
  };
  assert.equal(validatePackCreatorToolRequest({
    schemaVersion: 1, kind: "read-selected-evidence", binding: workspaceBinding, evidenceId: "selected-test",
  }).kind, "read-selected-evidence");
  assert.throws(() => validatePackCreatorToolRequest({
    schemaVersion: 1, kind: "read-selected-evidence", binding: workspaceBinding, evidenceId: "selected-test", path: "C:\\private",
  }), /Unrecognized key/);
  assert.throws(() => validatePackCreatorToolRequest({ schemaVersion: 1, kind: "shell", command: "ignored", binding: workspaceBinding }), /kind/);
});

test("Send reviews require exact main-supplied receipt hashes and reviewed supply purpose", () => {
  const receipt: PackEvidenceReceiptV1 = {
    schemaVersion: 1, evidenceId: "receipt-test", sourceId: "source-test", assetId: null,
    representation: "document", filePath: "references/test.txt", byteCount: 10, sha256: hash,
    sourceRevision: 1, captureRevision: 1, locator: { kind: "opaque", value: "offline-test-only" },
    capturedAt: "2026-11-06T00:00:00Z", productBuild: "labelled-offline-test-build", renderProfile: null,
    redaction: "not-required", review: "reviewed",
    rights: { status: "reviewed", licensePath: "LICENSE.txt", restrictions: ["Offline test only."], attribution: "Synthetic test receipt.", sourceRevisionHash: null },
    supplyPurposes: ["model-context"],
  };
  const review = {
    schemaVersion: 1, binding: { workspaceId: "workspace-test", expectedWorkspaceRevision: 1, requestId: "request-test",
      candidateId: null, expectedCandidateRevision: null, candidateHash: null, browserEpoch: null },
    briefHash: hash, evidence: [{ evidenceId: receipt.evidenceId, sha256: hash, purpose: "model-context" }],
    modelId: "offline-model-placeholder",
  };
  assert.equal(validatePackSendReview(review, [receipt]).evidence[0]!.sha256, hash);
  assert.throws(() => validatePackSendReview(review, []), /Current reviewed/);
  assert.throws(() => validatePackSendReview(review, [{ ...receipt, sha256: packSha256("changed") }]), /Current reviewed/);
  assert.throws(() => validatePackSendReview(review, [{ ...receipt, supplyPurposes: ["local-review"] }]), /Current reviewed/);
  assert.throws(() => validatePackSendReview(review, [{ ...receipt, review: "pending" }]), /Current reviewed/);
  assert.throws(() => validatePackSendReview({ ...review, consentToken: "not-persisted" }, [receipt]), /Unrecognized key/);
});

test("contract errors name the offending field", () => {
  assert.throws(() => validatePackLocalValue(stateSchema, {}), (error: unknown) =>
    error instanceof PackContractError && error.field === "value.query");
});

test("references.locator accepts HTTPS and loopback HTTP without credentials, query, or fragment", () => {
  const receipt: PackEvidenceReceiptV1 = {
    schemaVersion: 1, evidenceId: "receipt-locator", sourceId: "source-test", assetId: null,
    representation: "screenshot", filePath: "references/test.png", byteCount: 10, sha256: hash,
    sourceRevision: 1, captureRevision: 1, locator: { kind: "public-url", value: "http://127.0.0.1:55997/items" },
    capturedAt: "2026-11-06T00:00:00Z", productBuild: "labelled-offline-test-build", renderProfile: null,
    redaction: "not-required", review: "reviewed",
    supplyPurposes: ["local-review"],
  };
  const review = {
    schemaVersion: 1, binding: { workspaceId: "workspace-test", expectedWorkspaceRevision: 1, requestId: "request-test",
      candidateId: null, expectedCandidateRevision: null, candidateHash: null, browserEpoch: null },
    briefHash: hash, evidence: [{ evidenceId: receipt.evidenceId, sha256: hash, purpose: "model-context" as const }],
    modelId: "offline-model-placeholder",
  };
  for (const valid of [
    "http://127.0.0.1:55997/items",
    "http://localhost:3000/items/bench",
    "https://example.test/items",
  ]) {
    assert.equal(
      validatePackSendReview(review, [{ ...receipt, review: "reviewed", supplyPurposes: ["model-context"], locator: { kind: "public-url", value: valid } }]).evidence[0]!.evidenceId,
      receipt.evidenceId,
    );
  }
  for (const invalid of [
    "http://example.test/items",
    "http://127.0.0.2:55997/items",
    "http://user:pass@127.0.0.1:55997/items",
    "http://127.0.0.1:55997/items?q=1",
    "http://127.0.0.1:55997/items#top",
  ]) {
    assert.throws(
      () => validatePackSendReview(review, [{ ...receipt, review: "reviewed", supplyPurposes: ["model-context"], locator: { kind: "public-url", value: invalid } }]),
      (error: unknown) => error instanceof PackContractError && error.field === "references.locator",
    );
  }
});

test("workspace edit/build/save/library requests retain exact expected revisions but grant no authority", () => {
  const workspace = createPackWorkspaceFixtureV1();
  const binding = {
    workspaceId: workspace.workspaceId, expectedWorkspaceRevision: workspace.revision,
    requestId: workspace.request!.requestId, candidateId: workspace.candidate!.candidateId,
    expectedCandidateRevision: workspace.candidate!.revision, candidateHash: workspace.candidate!.contentHash, browserEpoch: null,
  };
  for (const kind of ["build", "save-draft", "cancel", "close-preview"]) {
    assert.equal(validatePackCreatorCommand({ schemaVersion: 1, kind, binding }, binding, selection).kind, kind);
  }
  assert.equal(validatePackCreatorCommand({
    schemaVersion: 1, kind: "replace-source", binding, candidate: createPackCandidateFixtureV1(),
  }, binding, selection).kind, "replace-source");
  assert.throws(() => validatePackCreatorCommand({
    schemaVersion: 1, kind: "build", binding: { ...binding, expectedCandidateRevision: 0 },
  }, binding, selection), /Stale workspace/);
  assert.throws(() => validatePackCreatorCommand({
    schemaVersion: 1, kind: "build", binding, hostPath: "C:\\outside",
  }, binding, selection), /Unrecognized key/);
  const noCandidate = { ...binding, candidateId: null, expectedCandidateRevision: null, candidateHash: null };
  assert.throws(() => validatePackCreatorCommand({
    schemaVersion: 1, kind: "build", binding: noCandidate,
  }, noCandidate, selection), /current candidate/);
});

test("reset restores declared initial state and local JSON values have an explicit node budget", () => {
  const component = createPackCandidateFixtureV1().components[0]!;
  const snapshot = {
    schemaVersion: 1, componentId: component.componentId, fixture: { heading: "Test heading" },
    state: component.initialState, assets: [],
  };
  assert.equal(validatePackPreviewCommand({
    schemaVersion: 1, kind: "reset", binding: previewBinding, snapshot,
  }, previewBinding, component).kind, "reset");
  assert.throws(() => validatePackPreviewCommand({
    schemaVersion: 1, kind: "reset", binding: previewBinding, snapshot: { ...snapshot, state: { query: "not initial", expanded: false } },
  }, previewBinding, component), /Reset must restore/);
  const arraySchema: PackLocalSchemaV1 = {
    type: "array", minItems: 0, maxItems: 256,
    items: { type: "array", minItems: 0, maxItems: 256, items: { type: "boolean" } },
  };
  assert.throws(() => validatePackLocalValue(arraySchema, Array.from({ length: 64 }, () => Array(128).fill(true))), /JSON limit/);
});

test("an invalid Pack record names each problem, so one rewrite can fix all of them", async () => {
  const { validatePatternsRecord } = await import("../src/shared/pack-validation.js");
  assert.throws(() => validatePatternsRecord({
    schemaVersion: 1,
    patterns: [{
      patternId: "home", name: "Home", type: "dashboard", evidence: [], componentIds: [], tokenIds: [],
      layouts: [{ regions: [], placements: [], form: null }],
    }],
  }), (error: Error) => {
    assert.match(error.message, /^patterns\.0\.layouts\.0\.profileId: /u);
    assert.match(error.message, /Also: patterns\.0\.layouts\.0\.stateId: [^;]+; patterns\.0\.layouts\.0\.breakpoint: /u);
    return true;
  });
});

test("dependency-bearing v1 manifests above 32,768 nodes round-trip and preserve lower/upper JSON node bounds", () => {
  const { manifest, fileBytes } = createPackDraftFixtureV1();
  const iconCount = 1500;
  const iconHash = packSha256("<svg/>");
  const dependencyPin = { packId: "azure-icons", version: "1.0.0", contentHash: "a".repeat(64) } as const;
  const iconFiles: PackFileV1[] = [];
  const suppliedIconFiles: PackSuppliedFileV1[] = [];
  const references: PackEvidenceReceiptV1[] = [];
  const assets: PackManifestV1["assets"] = [];
  const bundledDependencyIcons: PackManifestV1["bundledDependencyIcons"] = [];

  for (let index = 0; index < iconCount; index += 1) {
    const iconId = `icon-${index}`;
    const assetId = `asset-${index}`;
    const evidenceId = `evidence-${index}`;
    const originalFilePath = `assets/icons/azure-icons/${iconId}.original.svg`;
    const filePath = `assets/icons/azure-icons/${iconId}.svg`;
    iconFiles.push(
      { path: originalFilePath, role: "icon-original", mime: "image/svg+xml", byteCount: 6, sha256: iconHash },
      { path: filePath, role: "icon-transformed", mime: "image/svg+xml", byteCount: 6, sha256: iconHash },
    );
    suppliedIconFiles.push(
      { path: originalFilePath, kind: "file", bytes: Buffer.from("<svg/>") },
      { path: filePath, kind: "file", bytes: Buffer.from("<svg/>") },
    );
    const receipt: PackEvidenceReceiptV1 = {
      schemaVersion: 1,
      evidenceId,
      sourceId: "azure-icons",
      assetId,
      representation: "icon",
      filePath: originalFilePath,
      byteCount: 6,
      sha256: iconHash,
      sourceRevision: 1,
      captureRevision: 1,
      locator: { kind: "opaque", value: `pack://azure-icons/1.0.0/${iconId}` },
      capturedAt: "2026-01-01T00:00:00.000Z",
      productBuild: "1.0.0",
      renderProfile: null,
      redaction: "not-required",
      review: "reviewed",
      supplyPurposes: ["pack-asset"],
    };
    references.push(receipt);
    assets.push({ assetId, evidenceId, filePath });
    bundledDependencyIcons.push({
      packId: dependencyPin.packId,
      iconId,
      assetId,
      filePath,
      originalFilePath,
      sourceEvidenceId: evidenceId,
      sourceReceiptHash: packSha256(JSON.stringify(receipt)),
    });
  }

  const consumerBytes = Buffer.from(JSON.stringify({
    schemaVersion: 2,
    packId: manifest.identity.packId,
    packVersion: manifest.identity.version,
    dependencies: [dependencyPin],
    dependencyIcons: bundledDependencyIcons.map((icon) => ({
      packId: icon.packId,
      iconId: icon.iconId,
      assetId: icon.assetId,
      filePath: icon.filePath,
    })),
    componentIconUsage: [],
    templateIconUsage: [],
  }));
  const consumerHash = packSha256(consumerBytes);
  const dependencyManifest: PackManifestV1 = {
    ...manifest,
    dependencies: [dependencyPin],
    consumerManifestPath: "consumer/manifest.json",
    files: [
      ...manifest.files,
      {
        path: "consumer/manifest.json",
        role: "layout",
        mime: "application/json",
        byteCount: consumerBytes.byteLength,
        sha256: consumerHash,
      },
      ...iconFiles,
    ],
    references,
    assets,
    bundledDependencyIcons,
  };

  const validated = validatePackManifestForFormat(dependencyManifest, packSha256);
  assert.equal(validated.schemaVersion, 1);
  assert.equal(validated.bundledDependencyIcons.length, iconCount);

  const applicability = getPackValidationApplicability(dependencyManifest);
  assert.deepEqual(
    applicability,
    packValidationChecksV1.map((check) => ({ check, applicability: "required", reason: null })),
  );

  const noDependencyOversized = {
    ...manifest,
    dependencies: [],
    extra: Array.from({ length: 33_000 }, (_, i) => i),
  };
  assert.throws(() => validatePackManifest(noDependencyOversized), /JSON limit reached/u);
  assert.throws(() => validatePackManifestForFormat(noDependencyOversized), /JSON limit reached/u);
  assert.throws(() => getPackValidationApplicability(noDependencyOversized), /JSON limit reached/u);
  assert.throws(() => stringifyPackManifestYamlForFormat(noDependencyOversized), /JSON limit reached/u);
  assert.throws(() => parsePackManifestYamlForFormat(
    `schemaVersion: 1\nextra:\n${Array.from({ length: 33_000 }, (_, i) => `  - ${i}`).join("\n")}\n`,
  ), /JSON limit reached/u);

  let candidateMarkerVisited = false;
  const candidateMarker = new Proxy({}, {
    ownKeys(target) {
      candidateMarkerVisited = true;
      return Reflect.ownKeys(target);
    },
  });
  const oversizedCandidateWithDependency = {
    ...createPackCandidateFixtureV1(),
    dependencies: [dependencyPin],
    extra: [...Array.from({ length: 33_000 }, (_, i) => i), candidateMarker],
  };
  assert.throws(() => validatePackCandidateOutputForFormat(oversizedCandidateWithDependency, selection), /JSON limit reached/u);
  assert.equal(candidateMarkerVisited, false);

  const dependencyOverUpperLimit = {
    ...manifest,
    dependencies: [dependencyPin],
    extra: Array.from({ length: packLimitsIconCollectionV2.jsonNodes + 1 }, (_, i) => i),
  };
  assert.throws(() => validatePackManifest(dependencyOverUpperLimit), /JSON limit reached/u);
  assert.throws(() => validatePackManifestForFormat(dependencyOverUpperLimit), /JSON limit reached/u);
  assert.throws(() => getPackValidationApplicability(dependencyOverUpperLimit), /JSON limit reached/u);
});

test("full-scale 18,685-icon three-library dependency manifest validates while preserving other text limits", () => {
  const { manifest, fileBytes } = createPackDraftFixtureV1();
  const libraries = [
    { packId: "azure-icons", count: 1_466 },
    { packId: "fluent-regular", count: 8_547 },
    { packId: "fluent-filled", count: 8_672 },
  ] as const;
  const totalIcons = libraries.reduce((sum, library) => sum + library.count, 0);
  assert.equal(totalIcons, 18_685);

  const svgBytes = Buffer.from("<svg/>");
  const svgHash = packSha256(svgBytes);
  const dependencyPins = libraries.map((library, index) => ({
    packId: library.packId,
    version: "1.0.0",
    contentHash: String(index + 1).repeat(64),
  }));

  const iconFiles: PackFileV1[] = [];
  const suppliedIconFiles: PackSuppliedFileV1[] = [];
  const references: PackEvidenceReceiptV1[] = [];
  const assets: PackManifestV1["assets"] = [];
  const bundledDependencyIcons: PackManifestV1["bundledDependencyIcons"] = [];

  for (const library of libraries) {
    for (let index = 0; index < library.count; index += 1) {
      // Intentionally overlap iconId values across all three libraries.
      const iconId = index === 0 ? "shared-home" : `icon-${index}`;
      const assetId = `${library.packId}-asset-${index}`;
      const evidenceId = `${library.packId}-ev-${index}`;
      const originalFilePath = `dependencies/${library.packId}/original/${iconId}.svg`;
      const filePath = `dependencies/${library.packId}/transformed/${iconId}.svg`;

      iconFiles.push(
        { path: originalFilePath, role: "icon-original", mime: "image/svg+xml", byteCount: svgBytes.byteLength, sha256: svgHash },
        { path: filePath, role: "icon-transformed", mime: "image/svg+xml", byteCount: svgBytes.byteLength, sha256: svgHash },
      );
      suppliedIconFiles.push(
        { path: originalFilePath, kind: "file", bytes: svgBytes },
        { path: filePath, kind: "file", bytes: svgBytes },
      );

      const receipt: PackEvidenceReceiptV1 = {
        schemaVersion: 1,
        evidenceId,
        sourceId: library.packId,
        assetId,
        representation: "icon",
        filePath: originalFilePath,
        byteCount: svgBytes.byteLength,
        sha256: svgHash,
        sourceRevision: 1,
        captureRevision: 1,
        locator: { kind: "opaque", value: `accepted-pack:${library.packId}@1.0.0` },
        capturedAt: "2026-01-01T00:00:00.000Z",
        productBuild: "dependency:1.0.0",
        renderProfile: null,
        redaction: "not-required",
        review: "reviewed",
        supplyPurposes: ["pack-asset"],
      };
      references.push(receipt);
      assets.push({ assetId, evidenceId, filePath });
      bundledDependencyIcons.push({
        packId: library.packId,
        iconId,
        assetId,
        filePath,
        originalFilePath,
        sourceEvidenceId: evidenceId,
        sourceReceiptHash: packSha256(JSON.stringify(receipt)),
      });
    }
  }

  // Only reference the overlapping "shared-home" icon from two libraries; leave the remaining 18,683 icons unreferenced.
  const referencedIcons = [
    { packId: "azure-icons", iconId: "shared-home" },
    { packId: "fluent-regular", iconId: "shared-home" },
  ];
  const consumerPayload = {
    schemaVersion: 2,
    packId: manifest.identity.packId,
    packVersion: manifest.identity.version,
    dependencies: dependencyPins,
    dependencyIcons: bundledDependencyIcons.map((icon) => ({
      packId: icon.packId,
      iconId: icon.iconId,
      assetId: icon.assetId,
      filePath: icon.filePath,
    })),
    componentIconUsage: referencedIcons.map((icon) => ({
      componentId: manifest.components[0]!.componentId,
      ...icon,
    })),
    templateIconUsage: [],
  };
  const consumerBytes = Buffer.from(JSON.stringify(consumerPayload, null, 2));
  assert.ok(consumerBytes.byteLength > 2.3 * 1024 * 1024,
    `Expected consumer manifest to exceed 2.3 MB, got ${consumerBytes.byteLength} bytes`);

  const fullManifest: PackManifestV1 = {
    ...manifest,
    dependencies: dependencyPins,
    consumerManifestPath: "consumer/manifest.json",
    components: [
      {
        ...manifest.components[0]!,
        dependencies: {
          ...manifest.components[0]!.dependencies,
          icons: referencedIcons,
        },
        assetIds: ["azure-icons-asset-0", "fluent-regular-asset-0"],
      },
    ],
    files: [
      ...manifest.files,
      {
        path: "consumer/manifest.json",
        role: "layout",
        mime: "application/json",
        byteCount: consumerBytes.byteLength,
        sha256: packSha256(consumerBytes),
      },
      ...iconFiles,
    ],
    references,
    assets,
    bundledDependencyIcons,
  };

  assert.doesNotThrow(() =>
    stringifyPackManifestYamlForFormat(fullManifest, packSha256));

  // Non-manifest text files remain capped at 1 MiB.
  const oversizedTextBytes = Buffer.from("x".repeat(packLimitsV1.textBytes + 1));
  const oversizedTextFileIndex = manifest.files.findIndex((file) => file.role === "source");
  assert.ok(oversizedTextFileIndex >= 0);
  const oversizedTextManifest: PackManifestV1 = {
    ...manifest,
    files: manifest.files.map((file, index) => index === oversizedTextFileIndex
      ? { ...file, byteCount: oversizedTextBytes.byteLength, sha256: packSha256(oversizedTextBytes) }
      : file),
    components: manifest.components.map((component, index) => index === 0
      ? { ...component, sourceHash: packSha256(oversizedTextBytes) }
      : component),
  };
  const oversizedTextSupplied = fileBytes.map((file, index) => index === oversizedTextFileIndex
    ? { ...file, bytes: oversizedTextBytes }
    : file);
  assert.throws(
    () => validatePackPackageBytes(Buffer.from(stringifyPackManifestYaml(oversizedTextManifest)), oversizedTextSupplied),
    /Text byte limit reached/u,
  );

  // Pointing consumerManifestPath at a non-JSON role does not bypass the 1 MiB text limit.
  const disguisedConsumerManifest: PackManifestV1 = {
    ...oversizedTextManifest,
    dependencies: [dependencyPins[0]!],
    consumerManifestPath: oversizedTextManifest.files[oversizedTextFileIndex]!.path,
  };
  assert.throws(
    () => validatePackPackageBytes(Buffer.from(stringifyPackManifestYaml(disguisedConsumerManifest)), oversizedTextSupplied),
    /Text byte limit reached/u,
  );

  // Consumer manifests exceeding the bounded manifest limit remain rejected.
  const oversizedConsumerBytes = Buffer.alloc(packLimitsIconCollectionV2.manifestBytes + 1, 0x20);
  const oversizedConsumerManifest: PackManifestV1 = {
    ...manifest,
    dependencies: [dependencyPins[0]!],
    consumerManifestPath: "consumer/manifest.json",
    files: [
      ...manifest.files,
      {
        path: "consumer/manifest.json",
        role: "layout",
        mime: "application/json",
        byteCount: oversizedConsumerBytes.byteLength,
        sha256: packSha256(oversizedConsumerBytes),
      },
    ],
  };
  assert.throws(
    () => validatePackPackageBytes(Buffer.from(stringifyPackManifestYaml(oversizedConsumerManifest)), [
      ...fileBytes,
      { path: "consumer/manifest.json", kind: "file", bytes: oversizedConsumerBytes },
    ]),
    /Too big: expected number to be <=33554432|Manifest byte limit reached/u,
  );
});
