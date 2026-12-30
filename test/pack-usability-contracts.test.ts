import assert from "node:assert/strict";
import { test } from "node:test";
import {
  computePackContentHashV3ComponentPack,
  validatePackManifestForFormat,
  validatePackPackageBytesForFormat,
} from "../src/shared/pack-validation.js";
import {
  classifyPackManifestCompatibility,
  packEvidenceMetadataSchemaV3,
  packFormat3ReferenceSchema,
  packManifestSchemaV3ComponentPack,
  packRuntimeProfileV1,
  type PackFileV1,
} from "../src/shared/packs.js";
import {
  packComponentBuildingBlockTaxonomy,
  packComponentCoverageEntrySchemaV1,
  packComponentFieldRoleSchemaV1,
  packComponentSnapshotRetentionCount,
  packConsumerCheckCheckerVersion,
  packConsumerCheckDefaultLimitsV1,
  packConsumerCheckRecipeSchemaV1,
  packConsumerCheckResultSchemaV1,
  packFidelityPolicyDefaultsV1,
  packFidelityPolicySchemaV1,
  packFidelityPolicyVersionV1,
  packRenderedIdentityMapRecordSchemaV1,
  packResolvedKitDigestSchemaV1,
} from "../src/shared/pack-usability.js";

const hash = "a".repeat(64);
const time = "2026-12-11T00:00:00.000Z";

test("component building block taxonomy is complete and unique", () => {
  assert.equal(packComponentBuildingBlockTaxonomy.length, 25);
  assert.equal(new Set(packComponentBuildingBlockTaxonomy).size, packComponentBuildingBlockTaxonomy.length);
  assert.deepEqual(packComponentBuildingBlockTaxonomy, [
    "app-shell", "top-bar", "side-navigation", "breadcrumb", "page-header",
    "toolbar-command-bar", "tabs", "table-list", "filters", "search",
    "detail-panel", "key-value-summary", "form-field", "form-section",
    "multi-step-flow", "confirmation-dialog", "status-badge", "toast-banner",
    "empty-state", "loading-state", "list-page", "detail-overview-page",
    "create-edit-flow-page", "settings-page", "dashboard-page",
  ]);
});

test("component usability schemas round-trip their contracts", () => {
  const coverage = {
    blockId: "table-list",
    status: "supported",
    componentIds: ["row-list"],
    patternIds: ["list-browse"],
    evidenceIds: ["reviewed-list"],
    reason: null,
  };
  assert.deepEqual(packComponentCoverageEntrySchemaV1.parse(coverage), coverage);
  const field = {
    field: "rows",
    role: "content",
    valueType: "array-record",
    required: true,
    itemFields: [{ field: "name", role: "content", valueType: "string", required: true }],
  };
  assert.deepEqual(packComponentFieldRoleSchemaV1.parse(field), field);
  const identity = {
    identityId: "list-row-1", templateId: "list-page", componentId: "row",
    placementId: "rows", regionId: "results", exportName: "Row",
  };
  assert.deepEqual(packRenderedIdentityMapRecordSchemaV1.parse(identity), identity);
  const policy = {
    policyVersion: packFidelityPolicyVersionV1,
    ...packFidelityPolicyDefaultsV1,
  };
  assert.deepEqual(packFidelityPolicySchemaV1.parse(policy), policy);
  const digest = {
    schemaVersion: 1, sha256: hash, packageContentHash: hash,
    dependencyContentHashes: [hash], runtimeHash: hash,
  };
  assert.deepEqual(packResolvedKitDigestSchemaV1.parse(digest), digest);

  const recipe = {
    schemaVersion: 1, kind: "static", recipeId: "two-datasets", seed: "seed-1",
    templateId: "list-page", profileId: "desktop-light", requiredComponentIds: ["row"],
    expectedVisibleResults: ["Synthetic row names are visible."],
    inputs: [
      { inputId: "first", values: { rows: [{ name: "Alpha" }] } },
      { inputId: "second", values: { rows: [{ name: "Beta" }] } },
    ],
    steps: [
      { kind: "render", inputId: "first" },
      { kind: "render", inputId: "second" },
    ],
  };
  const parsedRecipe = packConsumerCheckRecipeSchemaV1.parse(recipe);
  assert.deepEqual(parsedRecipe, recipe);
  const result = {
    schemaVersion: 1, recipe: parsedRecipe, status: "passed",
    limitsUsed: { elapsedMs: 12_000, modelRequests: 2, toolCalls: 5 },
    timings: { startedAt: time, completedAt: time, elapsedMs: 12_000 },
    failureReasons: [], checkerVersion: packConsumerCheckCheckerVersion, kitDigest: digest,
  };
  assert.deepEqual(packConsumerCheckResultSchemaV1.parse(result), result);
  assert.equal(packConsumerCheckResultSchemaV1.parse({ ...result, checkerVersion: "0.9.0" }).checkerVersion, "0.9.0");
  assert.equal(packConsumerCheckResultSchemaV1.safeParse({ ...result, checkerVersion: "" }).success, false);
});

test("shared usability constants define the agreed budgets", () => {
  assert.deepEqual(packConsumerCheckDefaultLimitsV1, {
    elapsedMs: 180_000, modelRequests: 4, toolCalls: 24,
  });
  assert.equal(packComponentSnapshotRetentionCount, 2);
  assert.equal(packConsumerCheckCheckerVersion, "1.0.0");
});

function file(path: string, role: PackFileV1["role"], mime: PackFileV1["mime"]): PackFileV1 {
  return { path, role, mime, byteCount: 1, sha256: hash };
}

test("compatibility helper distinguishes legacy, format 3, and export safety", () => {
  const legacyCapture = { schemaVersion: 1, files: [file("evidence/page.png", "capture", "image/png")] };
  assert.deepEqual(classifyPackManifestCompatibility(legacyCapture), {
    format: "legacy-component-pack", canLoad: true, canRebuildDraft: true,
    metadataOnlyEvidenceImport: false, exportAllowed: false,
    exportReason: "capture-pixels",
  });

  const legacyClean = { schemaVersion: 1, files: [file("icons/add.png", "icon-original", "image/png")] };
  assert.equal(classifyPackManifestCompatibility(legacyClean).exportAllowed, true);

  const format3 = {
    schemaVersion: 3, kind: "component-pack", status: "draft",
    identity: {
      packId: "fixture-pack", version: "0.1.0", name: "Fixture Pack",
      product: { productId: "fixture-product", name: "Fixture Product" },
    },
    compatibility: {
      runtime: { ...packRuntimeProfileV1 },
      renderProfiles: [{
        profileId: "desktop", width: 1280, height: 720, dpr: 1,
        uiScale: 100, theme: "light",
      }],
    },
    runtimeManifestHash: hash,
    productBuild: { status: "missing", reason: "Synthetic fixture." },
    components: [],
    files: [file("src/component.tsx", "source", "text/typescript")],
    references: [],
    assets: [],
    dependencies: [],
    bundledDependencyIcons: [],
    validation: [{
      validationId: "schema", check: "schema", testId: "offline-schema",
      testVersion: "1.0.0", status: "passing",
      inputHashes: { source: hash, controls: hash, references: hash, profile: hash, runtime: hash },
      evidencePaths: [], scope: "offline", fidelityThreshold: null, reason: null, decisionRecordId: null,
    }],
    build: {
      schemaVersion: 1, status: "not-run",
      binding: {
        candidateId: "candidate", candidateRevision: 1, candidateHash: hash,
        sourceHash: hash, styleHash: hash, assetHash: hash, runtimeManifestHash: hash,
      },
      runtime: { ...packRuntimeProfileV1 },
      options: {
        platform: "browser", format: "esm", target: "chrome132",
        jsx: "automatic", production: true, splitting: false,
      },
      outputs: [], diagnostics: [], reason: "No build was requested.",
    },
    blockedReasons: ["Synthetic format 3 draft."],
  };
  assert.equal(packManifestSchemaV3ComponentPack.safeParse(format3).success, true);
  assert.equal(packManifestSchemaV3ComponentPack.safeParse({
    ...format3,
    files: [file("fixtures/copied.png", "test-fixture", "image/png")],
  }).success, false);
  assert.deepEqual(classifyPackManifestCompatibility(format3), {
    format: "component-pack-v3", canLoad: true, canRebuildDraft: true,
    metadataOnlyEvidenceImport: true, exportAllowed: true,
    exportReason: "allowed",
  });
  const metadata = {
    schemaVersion: 3, evidenceId: "reference", sourceId: "source",
    assetId: null, representation: "screenshot", byteCount: 1, sha256: hash,
    sourceRevision: 1, captureRevision: 1,
    locator: { kind: "opaque", value: "local-evidence" }, capturedAt: time,
    productBuild: "fixture-build", renderProfile: null, redaction: "reviewed",
    review: "reviewed", supplyPurposes: ["local-review"],
  };
  assert.deepEqual(packEvidenceMetadataSchemaV3.parse(metadata), metadata);
  assert.equal(packEvidenceMetadataSchemaV3.safeParse({ ...metadata, filePath: "capture.png" }).success, false);
  assert.equal(packFormat3ReferenceSchema.safeParse({
    ...metadata, schemaVersion: 1, filePath: "evidence/capture.png",
  }).success, false);
  assert.equal(packFormat3ReferenceSchema.safeParse({
    ...metadata, schemaVersion: 1, evidenceId: "icon-reference",
    representation: "icon", filePath: "icons/add.svg",
  }).success, true);
});

test("format 3 validation accepts pathless capture metadata and checks version 3 package hashes", () => {
  const base = {
    schemaVersion: 3 as const, kind: "component-pack" as const, status: "draft" as const,
    identity: {
      packId: "metadata-pack", version: "0.1.0", name: "Metadata Pack",
      product: { productId: "metadata-product", name: "Metadata Product" },
    },
    compatibility: {
      runtime: { ...packRuntimeProfileV1 },
      renderProfiles: [{
        profileId: "desktop", width: 1280, height: 720, dpr: 1, uiScale: 100 as const, theme: "light" as const,
      }],
    },
    runtimeManifestHash: hash,
    productBuild: { status: "captured" as const, value: "fixture-build" },
    components: [],
    files: [file("src/component.tsx", "source", "text/typescript")],
    references: [{
      schemaVersion: 3 as const, evidenceId: "capture", sourceId: "source", assetId: null,
      representation: "screenshot" as const, byteCount: 1, sha256: hash,
      sourceRevision: 1, captureRevision: 1,
      locator: { kind: "opaque" as const, value: "local-evidence" },
      capturedAt: time, productBuild: "fixture-build", renderProfile: {
        profileId: "desktop", width: 1280, height: 720, dpr: 1, uiScale: 100 as const, theme: "light" as const,
      },
      redaction: "reviewed" as const, review: "reviewed" as const,
      supplyPurposes: ["local-review" as const],
    }],
    assets: [], dependencies: [], bundledDependencyIcons: [],
    validation: [{
      validationId: "schema", check: "schema" as const, testId: "offline-schema",
      testVersion: "1.0.0", status: "passing" as const,
      inputHashes: { source: hash, controls: hash, references: hash, profile: hash, runtime: hash },
      evidencePaths: [], scope: "offline" as const, fidelityThreshold: null,
      reason: null, decisionRecordId: null,
    }],
    build: {
      schemaVersion: 1 as const, status: "not-run" as const,
      binding: {
        candidateId: "candidate", candidateRevision: 1, candidateHash: hash,
        sourceHash: hash, styleHash: hash, assetHash: hash, runtimeManifestHash: hash,
      },
      runtime: { ...packRuntimeProfileV1 },
      options: {
        platform: "browser" as const, format: "esm" as const, target: "chrome132" as const,
        jsx: "automatic" as const, production: true, splitting: false,
      },
      outputs: [], diagnostics: [], reason: "No build was requested.",
    },
    blockedReasons: ["Synthetic format 3 draft."],
  };
  const allChecks = ["schema", "build", "controls", "evidence", "fidelity", "isolation"] as const;
  const manifest = {
    ...base,
    validation: allChecks.map((check) => ({
      ...base.validation[0]!,
      validationId: check,
      check,
      status: check === "schema" ? "passing" as const : "not-run" as const,
      reason: check === "schema" ? null : "Not run.",
    })),
  };
  assert.equal(validatePackManifestForFormat(manifest).schemaVersion, 3);
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
  const supplied = [{ path: "src/component.tsx", kind: "file" as const, bytes: Uint8Array.of(1) }];
  const checked = validatePackPackageBytesForFormat(manifestBytes, supplied, () => hash);
  assert.equal(checked.contentHash, computePackContentHashV3ComponentPack(
    manifestBytes, manifest.files, () => hash,
  ));
  assert.throws(() => validatePackManifestForFormat({
    ...manifest,
    references: [{ ...manifest.references[0], filePath: "evidence/capture.png" }],
  }), /filePath|unrecognized key/u);
});
