import { createHash } from "node:crypto";
import type {
  PackBriefV1,
  PackSendReviewV1,
  PackWorkspaceIntakeV1,
  PackWorkspaceBindingV1,
  PackWorkspaceSnapshotV1,
} from "../src/shared/pack-creator.js";
import {
  packRuntimeProfileV1,
  type PackCandidateOutputV1,
  type PackEvidenceReceiptV1,
} from "../src/shared/packs.js";
import { packBriefHash } from "../src/main/pack-creator-tools.js";

const encoder = new TextEncoder();

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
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
