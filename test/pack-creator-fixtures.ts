import { createHash } from "node:crypto";
import type {
  PackBriefV1,
  PackSendReviewV1,
  PackWorkspaceIntakeV1,
  PackWorkspaceBindingV1,
  PackWorkspaceSnapshotV1,
} from "../src/shared/pack-creator.js";
import {
  packAssetFormatCompatibilityV2,
  packManifestSchemaV2IconCollection,
  packRuntimeProfileV1,
  type PackCandidateOutputV1,
  type PackFileV1,
  type PackEvidenceReceiptV1,
  type PackIconSourceFileEvidenceReceiptV2,
  type PackManifestV2IconCollection,
} from "../src/shared/packs.js";
import {
  computePackIconCollectionValidationBindingV2,
  validatePackManifestV2IconCollection,
} from "../src/shared/pack-validation.js";
import { packBriefHash } from "../src/main/pack-creator-tools.js";

const encoder = new TextEncoder();

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function createPackIconCollectionManifestV2(
  packId = "icon-fixture",
  version = "0.1.0",
): PackManifestV2IconCollection {
  const iconBytes = Buffer.from("offline icon bytes");
  const licenseBytes = Buffer.from("offline license terms");
  const validationBytes = Buffer.from("offline icon validation evidence");
  const fixtureHash = sha256(new TextEncoder().encode("labelled offline icon fixture"));
  const files: PackFileV1[] = [
    { path: "icons/original.png", role: "icon-original", mime: "image/png", byteCount: iconBytes.length, sha256: sha256(iconBytes) },
    { path: "licenses/icon.txt", role: "license", mime: "text/plain", byteCount: licenseBytes.length, sha256: sha256(licenseBytes) },
    { path: "validation/icons.txt", role: "test-evidence", mime: "text/plain", byteCount: validationBytes.length, sha256: sha256(validationBytes) },
  ];
  const rights = {
    status: "reviewed" as const, licensePath: "licenses/icon.txt",
    restrictions: ["Offline fixture terms"], attribution: "Offline fixture source",
    sourceRevisionHash: sha256(iconBytes),
  };
  const input = {
    assetInventory: fixtureHash, originals: fixtureHash, evidenceRights: fixtureHash,
    transformVersion: "1.0.0", assetVerifierCompatibility: "1.0.0",
  };
  const references: PackIconSourceFileEvidenceReceiptV2[] = [{
    schemaVersion: 2, evidenceId: "icon-evidence", sourceId: "fixture-source", assetId: "icon-record",
    representation: "icon", filePath: "icons/original.png", byteCount: iconBytes.length, sha256: sha256(iconBytes),
    locator: { kind: "opaque", value: "fixture-source-revision" }, recordedAt: "2026-11-06T00:00:00Z",
    redaction: "not-required", review: "reviewed", rights, supplyPurposes: ["pack-asset"],
    provenance: { kind: "source-file", sourceRevisionHash: sha256(iconBytes) },
  }];
  const validation = ["schema", "asset-safety", "source-evidence", "rights", "icon-identity"].map((check) => ({
    validationId: `check-${check}`, check, testId: `offline-${check}`, testVersion: "1.0.0",
    status: "passing" as const, input: { ...input },
    evidencePaths: check === "schema" ? []
      : check === "source-evidence" ? ["icons/original.png"]
        : check === "rights" ? ["licenses/icon.txt"] : ["validation/icons.txt"],
    reason: null, decisionRecordId: null,
  }));
  const manifest = packManifestSchemaV2IconCollection.parse({
    schemaVersion: 2 as const, kind: "icon-collection" as const,
    status: "validated-candidate" as const,
    identity: {
      packId, version, name: "Offline icon collection",
      product: { productId: "fixture-product", name: "Fixture Product" },
    },
    assetFormatCompatibility: packAssetFormatCompatibilityV2,
    transformVersion: "1.0.0", assetVerifierCompatibility: "1.0.0",
    components: [], files, references,
    assets: [{ assetId: "icon-record", filePath: "icons/original.png", evidenceId: "icon-evidence" }],
    rights, validation, blockedReasons: [],
  });
  const inputBinding = computePackIconCollectionValidationBindingV2(manifest, sha256);
  return validatePackManifestV2IconCollection({
    ...manifest,
    validation: manifest.validation.map((record) => ({ ...record, input: { ...inputBinding } })),
  }, sha256);
}

export function evidenceBytes(text = "Selected evidence only."): Uint8Array {
  return encoder.encode(text);
}

export function makeReceipt(
  evidenceId = "evidence-primary",
  text = "Selected evidence only.",
): PackEvidenceReceiptV1 {
  const bytes = evidenceBytes(text);
  return {
    schemaVersion: 1,
    evidenceId,
    sourceId: "source-main",
    assetId: null,
    representation: "document",
    filePath: `source/${evidenceId}.txt`,
    byteCount: bytes.byteLength,
    sha256: sha256(bytes),
    sourceRevision: 1,
    captureRevision: 1,
    locator: { kind: "opaque", value: `capture-${evidenceId}` },
    capturedAt: "2026-01-01T00:00:00.000Z",
    productBuild: "fixture-build",
    renderProfile: null,
    redaction: "reviewed",
    review: "reviewed",
    rights: {
      status: "reviewed",
      licensePath: `source/${evidenceId}-license.txt`,
      restrictions: ["Local authoring use."],
      attribution: "Fixture source.",
      sourceRevisionHash: null,
    },
    supplyPurposes: ["local-review", "model-context"],
  };
}

export function makeBrief(): PackBriefV1 {
  return {
    schemaVersion: 1,
    request: "Create an editable overview surface from the selected evidence.",
    product: { productId: "product-main", name: "Product Main" },
    surfaces: [{ surfaceId: "overview", description: "Overview surface" }],
    tasks: [],
    sourceIds: ["source-main"],
    requestedCompatibility: {
      runtime: packRuntimeProfileV1,
      renderProfiles: [{
        profileId: "desktop-light",
        width: 1280,
        height: 800,
        dpr: 1,
        uiScale: 100,
        theme: "light",
      }],
    },
  };
}

export function makeIntake(): PackWorkspaceIntakeV1 {
  return {
    schemaVersion: 1,
    productName: "Fixture Product",
    surfaces: ["Overview surface"],
    references: [],
    advanced: {
      request: "Create an editable overview surface from the selected evidence.",
      width: 1280,
      height: 800,
      theme: "light",
    },
  };
}

export function makeWorkspace(
  selectedEvidence: PackEvidenceReceiptV1[] = [makeReceipt()],
): PackWorkspaceSnapshotV1 {
  return {
    schemaVersion: 1,
    workspaceId: "workspace-main",
    revision: 0,
    request: null,
    brief: makeBrief(),
    selectedEvidence,
    plan: null,
    progress: [],
    candidate: null,
    runtime: packRuntimeProfileV1,
    build: null,
    preview: { schemaVersion: 1, status: "not-run" },
    findings: [],
    browser: null,
  };
}

export function makeBinding(snapshot: PackWorkspaceSnapshotV1): PackWorkspaceBindingV1 {
  return {
    workspaceId: snapshot.workspaceId,
    expectedWorkspaceRevision: snapshot.revision,
    requestId: snapshot.request?.requestId ?? null,
    candidateId: snapshot.candidate?.candidateId ?? null,
    expectedCandidateRevision: snapshot.candidate?.revision ?? null,
    candidateHash: snapshot.candidate?.contentHash ?? null,
    browserEpoch: null,
  };
}

export function makeReview(
  snapshot: PackWorkspaceSnapshotV1,
  receipts: readonly PackEvidenceReceiptV1[] = [snapshot.selectedEvidence[0]!],
): PackSendReviewV1 {
  return {
    schemaVersion: 1,
    binding: makeBinding(snapshot),
    briefHash: packBriefHash(snapshot.brief),
    evidence: receipts.map((receipt) => ({
      evidenceId: receipt.evidenceId,
      sha256: receipt.sha256,
      purpose: "model-context",
    })),
    modelId: "model-live",
  };
}

export function makeCandidate(
  snapshot: PackWorkspaceSnapshotV1,
  source = "export default function Overview() { return <main>Source candidate</main>; }",
  evidenceId = "evidence-primary",
): PackCandidateOutputV1 {
  return {
    schemaVersion: 1,
    identity: {
      packId: "sample-pack",
      version: "0.1.0",
      name: "Sample Pack",
      product: snapshot.brief.product,
    },
    compatibility: snapshot.brief.requestedCompatibility,
    components: [{
      componentId: "overview",
      name: "Overview",
      sourceEntry: "src/Overview.tsx",
      stylePaths: ["src/overview.css"],
      fixtureSchema: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      stateSchema: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      initialState: {},
      testFixtures: [],
      controls: [],
      targets: ["overview-root"],
      supportedStates: [{ stateId: "default", values: {} }],
      dependencies: { shells: [], tokens: [], themes: [], layouts: [] },
      evidenceIds: [evidenceId],
      assetIds: [],
    }],
    files: [
      { path: "src/Overview.tsx", role: "source", content: source },
      { path: "src/overview.css", role: "style", content: "main { display: block; }" },
    ],
    selectedEvidenceIds: [evidenceId],
    selectedAssetIds: [],
    findings: [],
  };
}

export function makeEvidenceMap(receipts: readonly PackEvidenceReceiptV1[]) {
  return new Map(receipts.map((receipt) => [receipt.evidenceId, {
    bytes: evidenceBytes(receipt.evidenceId === "evidence-primary" ? "Selected evidence only." : "UNSELECTED SECRET"),
    mimeType: "text/plain",
    licenseBytes: encoder.encode("Fixture license text."),
  }]));
}
