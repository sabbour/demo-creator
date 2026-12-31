import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  packBriefSchemaV1,
  packCreationTaskSchemaV1,
  packCoveragePlanSchemaV1,
  packComponentFidelityResultSchemaV1,
  packDescribeTextDifference,
  packSaveAcknowledgementSchemaV1,
  packUsesLocalPatternDiagnostics,
  packUsesLocalTextDiagnostics,
  type PackCreationTaskV1,
  type PackCoveragePlanV1,
  type PackBriefV1,
  type PackSaveAcknowledgementV1,
  type PackSendReviewV1,
  type PackWorkspaceBindingV1,
  type PackWorkspaceSnapshotV1,
  type PackComponentFidelityResultV1,
  type PackPatternFidelityResultV1,
} from "../shared/pack-creator.js";
import {
  componentCaptureGroup,
  componentCaptureLink,
  componentCoverageMessage,
  componentFidelityCaptureAction,
  componentFidelityInputKey,
  componentFidelityReason,
  componentPackCoverage,
  hasComponentFidelityEvidence,
  incompleteCaptureIds,
  isComponentFidelityEvidence,
  reviewedCaptureGroupIds,
} from "../shared/pack-component-coverage.js";
import { buildPackConsumerKit } from "../shared/pack-consumer.js";
import {
  packFindingSchemaV1,
  packLimitsV1,
  packCandidateOutputSchemaV1,
  packEvidenceReceiptSchemaV1,
  packRuntimeProfileV1,
  packValidationArtifactSchemaV1,
  packValidationChecksV1,
  packInventoryContainsCapturePixels,
  isAcceptedPackEvidenceReview,
  publicReceiptOrigin,
  type PackComponentV1,
  type PackCandidateOutputV1,
  type PackEvidenceReceiptV1,
  type PackFileV1,
  type PackJsonValue,
  type PackFindingV1,
  type PackComponentManifest,
  type PackManifestV1,
  type PackManifestV3ComponentPack,
  type PackLibraryRecordV1,
  type PackValidationArtifactV1,
  type PackValidationInputHashesV1,
} from "../shared/packs.js";
import {
  packLibraryAcceptancePreviewSchemaV1,
  type PackLibraryAcceptancePreviewV1,
} from "../shared/pack-creator-api.js";
import {
  applyPackLocalControl,
  runPackControlChecksV1,
  computePackCandidateHash,
  computePackValidationInputHashesV1,
  packEvidenceGapsV1,
  stringifyPackManifestYamlForFormat,
  validatePackCandidateOutput,
  validatePackPreviewCommand,
  validatePackPreviewEvent,
  validatePackManifestForFormat,
  validatePackManifestV3ComponentPack,
  validatePackPackageBytesForFormat,
  validatePackSendReview,
  validatePackWorkspaceSnapshot,
  type PackCandidateSelectionV1,
  type PackSha256V1,
} from "../shared/pack-validation.js";
import {
  packPreviewEventSchemaV1,
  packPreviewBindingSchemaV1,
  packSurfaceSnapshotSchemaV1,
  packPreviewStateSchemaV1,
  type PackPreviewBindingV1,
  type PackPreviewEventV1,
  type PackSurfaceSnapshotV1,
} from "../shared/pack-runtime.js";
import {
  packBriefHash,
  preparePackCreatorModelContext,
  type PackCreatorEvidenceReader,
  type PackEvidenceContentV1,
  type PreparedPackEvidenceV1,
} from "./pack-creator-tools.js";
import {
  type PackDraftPackageV1,
  type PackStore,
  type PackStoreExpectedV1,
} from "./pack-store.js";
import type { PackBuildService } from "./pack-build-service.js";
import type { PackChatToolWorkerStatusListenerV1 } from "./pack-build-worker.js";
import type { PackLibraryStore } from "./pack-library-store.js";
import type { ResourceBlob } from "../shared/resources.js";
import type { DirectorPackCreationBindingV1 } from "../shared/pack-intake.js";
import {
  PackPreviewIsolationError,
  type PackPreviewAssetV1,
  type PackPreviewHost,
  type PackPreviewHostHandle,
  type PackPreviewHostOpenV1,
  type PackPreviewResourceV1,
} from "./pack-preview-host.js";
import { selectPackPreviewBuildOutputs } from "./pack-preview-output-selection.js";
import {
  componentCaptureLimits,
  type ComponentScreenshotComparison,
} from "./component-capture-tools.js";
import { redactCandidateDesignFiles } from "./capture-redaction.js";
import {
  PackConsumerSmokeTest,
  buildStaticConsumerCheckRecipe,
  resolvedConsumerKitDigest,
  type PackConsumerSmokeAdapter,
} from "./pack-consumer-smoke-test.js";
import { packConsumerManifestSchemaV2 } from "../shared/pack-consumer.js";
import { captureIdentityDigest, captureIdentityGroupsMatch, captureIdentitySelection, sanitizedCaptureUrl,
  packCaptureIdentityMessage, type PackCaptureTuple, type PackCaptureSession, type PackCaptureResponseReason } from "../shared/pack-capture-identity.js";
import {
  isPackPatternTextPositionDifference,
  packComponentTextOnlyEvidenceV1,
  packConsumerCheckCheckerVersion,
  packFidelityPolicyDefaultsV1,
  packFidelityPolicyV1,
  packFullyMaskedComparisonReasonV1,
  packVisualFidelityOutcomeV1,
  type PackFidelityPolicyV1,
} from "../shared/pack-usability.js";

export interface PackCreatorModel {
  isModelAvailable(modelId: string): boolean;
  waitForRequestIdle?(signal?: AbortSignal): Promise<void>;
  getTaskInstructions?(taskName: "pack-candidate" | "pack-components-chat" | "pack-icons-chat" | "pack-intake"): string;
  generatePackCandidate(
    prompt: string,
    modelId: string,
    attachments: ResourceBlob[],
    signal: AbortSignal,
  ): Promise<unknown>;
  generatePackChatResponse?(
    prompt: string,
    modelId: string,
    attachments: ResourceBlob[],
    signal: AbortSignal,
    context?: string,
    onActivity?: (update: import("../shared/pack-chat-activity.js").PackChatActivityUpdate) => void,
    onMessageDelta?: (delta: string) => void,
    activityRequestId?: string,
    packId?: string,
  ): Promise<unknown>;
  generateConsumerSmokeResponse?(
    prompt: string,
    modelId: string,
    signal: AbortSignal,
    onActivity?: (update: import("../shared/pack-chat-activity.js").PackChatActivityUpdate) => void,
  ): Promise<unknown>;
  generateIconPackChatResponse?(
    prompt: string,
    modelId: string,
    signal: AbortSignal,
    context?: string,
    onActivity?: (update: import("../shared/pack-chat-activity.js").PackChatActivityUpdate) => void,
    onMessageDelta?: (delta: string) => void,
    activityRequestId?: string,
    packId?: string,
  ): Promise<unknown>;
  steerPackChatMessage?(
    packId: string,
    prompt: string,
    clientTurnId: string,
  ): {
    admitted: Promise<string>;
    consumed: Promise<{ delivery: "steering"; clientTurnId: string }>;
    cancel(): void;
  };
  generatePackIntakeResponse?(
    prompt: string,
    modelId: string,
    signal: AbortSignal,
    context?: string,
    onActivity?: (update: import("../shared/pack-chat-activity.js").PackChatActivityUpdate) => void,
    onMessageDelta?: (delta: string) => void,
    packId?: string,
  ): Promise<unknown>;
  generatePackLibraryChatResponse?(
    prompt: string,
    modelId: string,
    signal: AbortSignal,
    context?: string,
  ): Promise<unknown>;
}

function format3Reference(
  receipt: PackEvidenceReceiptV1,
): PackManifestV3ComponentPack["references"][number] {
  const { filePath: _filePath, ...metadata } = receipt;
  return { ...metadata, schemaVersion: 3 };
}

export interface PackCreatorStartV1 {
  binding: PackWorkspaceBindingV1;
  review: PackSendReviewV1;
}

export interface PackAcceptanceCheckEvidenceV1 {
  label: string;
  mime: "application/json" | "image/png" | "image/jpeg" | "image/webp" | "text/plain";
  bytes: Uint8Array;
}

export interface PackExternalAcceptanceCheckResultV1 {
  status: "passing" | "failing" | "blocked" | "not-run";
  reason: string | null;
  evidence: PackAcceptanceCheckEvidenceV1[];
  details?: Record<string, unknown>;
  fidelityThreshold?: number | null;
  profileIds?: string[];
  effectiveMode?: "sandboxed" | "split-sandboxed" | "non-sandboxed" | null;
}

export interface PackAcceptanceCheckRunnersV1 {
  runFidelity(
    draftPackage: PackDraftPackageV1,
    signal: AbortSignal,
  ): Promise<PackExternalAcceptanceCheckResultV1>;
  runIsolation(
    draftPackage: PackDraftPackageV1,
    signal: AbortSignal,
  ): Promise<PackExternalAcceptanceCheckResultV1>;
}

export interface PackCreatorServiceDependencies {
  model: PackCreatorModel;
  evidenceReader: PackCreatorEvidenceReader;
  store: Pick<PackStore, "saveDraft" | "saveBrief" | "saveReferenceAndBrief">;
  builder?: Pick<PackBuildService, "build">;
  acceptanceChecks?: Partial<PackAcceptanceCheckRunnersV1>;
  library?: Pick<PackLibraryStore, "accept"> &
    Partial<Pick<PackLibraryStore, "materializeComponentPackDependencies" | "resolveDependencyPins">>;
  previewHost?: Pick<PackPreviewHost, "open" | "closeBinding">;
  consumerCheckAdapter?: PackConsumerSmokeAdapter;
  sha256?: PackSha256V1;
}

export interface PackFidelityComparisonInputV1 {
  evidenceId: string;
  componentId: string;
  profileId: string;
  stateId: string;
  previewPng: Uint8Array;
  comparison: ComponentScreenshotComparison;
}

export class PackCreatorError extends Error {
  override name = "PackCreatorError";
  constructor(public readonly code: PackFindingV1["code"], message: string) {
    super(message);
  }
}

interface ActiveRequest {
  requestId: string;
  workspaceRevision: number;
  controller: AbortController;
  review: PackSendReviewV1;
  completion?: Promise<void>;
}

interface ActiveBuild {
  controller: AbortController;
  workspaceId: string;
  workspaceRevision: number;
  candidateId: string;
  candidateRevision: number;
  candidateHash: string;
}

interface ActiveAcceptance {
  controller: AbortController;
  workspaceId: string;
  workspaceRevision: number;
  candidateId: string;
  candidateRevision: number;
  candidateHash: string;
}

interface ActiveValidation extends ActiveAcceptance {}

interface ActivePreview {
  binding: PackPreviewBindingV1;
  component: PackComponentV1;
  profileId: string;
  stateId?: string;
  pattern?: { patternId: string; profileId: string; stateId: string };
  snapshot: PackSurfaceSnapshotV1;
  effectiveMode?: "sandboxed" | "split-sandboxed" | "non-sandboxed";
  preferenceRevision?: number;
  handle?: PackPreviewHostHandle;
  closingForWorkspace?: boolean;
}

function previewMode(active: ActivePreview): {
  effectiveMode?: "sandboxed" | "split-sandboxed" | "non-sandboxed";
  preferenceRevision?: number;
} {
  return active.effectiveMode && active.preferenceRevision !== undefined
    ? { effectiveMode: active.effectiveMode, preferenceRevision: active.preferenceRevision }
    : {};
}

function hash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function hashJson(value: unknown, sha256: PackSha256V1): string {
  return sha256(new TextEncoder().encode(JSON.stringify(value)));
}

function makeId(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function sameValidationInputHashes(
  left: PackValidationInputHashesV1,
  right: PackValidationInputHashesV1,
): boolean {
  const keys = Object.keys({ ...left, ...right }) as Array<keyof PackValidationInputHashesV1>;
  return keys.every((key) => left[key] === right[key]);
}

function finding(
  code: PackFindingV1["code"],
  message: string,
  severity: PackFindingV1["severity"] = "error",
): PackFindingV1 {
  return packFindingSchemaV1.parse({ code, severity, message, componentId: null, path: null });
}

function candidateSelection(
  review: PackSendReviewV1,
  receipts: readonly PackEvidenceReceiptV1[],
): PackCandidateSelectionV1 {
  const selectedIds = new Set(review.evidence.map((item) => item.evidenceId));
  const selected = receipts.filter((receipt) => selectedIds.has(receipt.evidenceId));
  return {
    evidenceIds: selected.map((receipt) => receipt.evidenceId),
    assetIds: selected.filter((receipt) => receipt.assetId !== null &&
      receipt.supplyPurposes.includes("pack-asset")).map((receipt) => receipt.assetId!),
  };
}

function mimeForRole(
  path: string,
  role: PackCandidateOutputV1["files"][number]["role"],
): PackFileV1["mime"] {
  if (role === "source") return "text/typescript";
  if (role === "style") return "text/css";
  if (role === "design" && path.endsWith(".md")) return "text/plain";
  return "application/json";
}

function evidenceFile(
  receipt: PackEvidenceReceiptV1,
  mimeType: string,
  sha256: PackSha256V1,
): {
  path: string;
  role: PackFileV1["role"];
  mime: PackFileV1["mime"];
} {
  const ext = mimeType === "text/plain" ? "txt"
    : mimeType === "application/json" ? "json"
    : mimeType === "image/png" ? "png"
    : mimeType === "image/jpeg" ? "jpg"
    : mimeType === "image/webp" ? "webp"
    : null;
  if (!ext) throw new PackCreatorError("required-evidence", "Selected Pack evidence has an unsupported file type.");
  const role: PackFileV1["role"] = receipt.representation === "icon"
    && ext !== "jpg" ? "icon-original"
    : "capture";
  return {
    path: `evidence/${sha256(new TextEncoder().encode(receipt.evidenceId))}.${ext}`,
    role,
    mime: mimeType as PackFileV1["mime"],
  };
}

function fileRecord(path: string, role: PackFileV1["role"], mime: PackFileV1["mime"], bytes: Uint8Array, sha256: PackSha256V1): PackFileV1 {
  return { path, role, mime, byteCount: bytes.byteLength, sha256: sha256(bytes) };
}

function isProductCapture(receipt: CaptureReference): boolean {
  return receipt.provenance?.kind === "public-web" &&
    ["screenshot", "dom", "styles"].includes(receipt.representation);
}

function linkCaptureComponents(
  snapshot: PackWorkspaceSnapshotV1,
  output: PackCandidateOutputV1,
  excludedIds: ReadonlySet<string>,
): PackComponentV1[] {
  const linkedIds = new Map<string, Set<string>>();
  for (const receipt of snapshot.selectedEvidence) {
    if (receipt.representation !== "screenshot" || excludedIds.has(receipt.evidenceId)) continue;
    const link = componentCaptureLink({ ...snapshot, candidate: { output } }, receipt.evidenceId);
    if (!link) continue;
    const { component, receipts } = link;
    const ids = linkedIds.get(component.componentId) ?? new Set(component.evidenceIds);
    for (const item of receipts) ids.add(item.evidenceId);
    if (ids.size > packLimitsV1.componentEvidence) {
      throw new PackCreatorError("limit-reached",
        `Component "${component.componentId}" can link at most ${packLimitsV1.componentEvidence} evidence records.`);
    }
    linkedIds.set(component.componentId, ids);
  }
  return output.components.map((component) => {
    const ids = linkedIds.get(component.componentId);
    return ids ? { ...component, evidenceIds: [...ids] } : component;
  });
}

function productBuildFromEvidence(
  references: readonly CaptureReference[],
  session: PackCaptureSession | undefined,
  sha256: PackSha256V1,
): PackComponentManifest["productBuild"] {
  const captures = references.filter(isProductCapture);
  if (!captures.every(isAcceptedPackEvidenceReview)) {
    return { status: "missing", reason: "Review the selected captures before validation." };
  }
  const builds = captures.map((receipt) => receipt.productBuild.trim());
  const origins = captures.map(publicReceiptOrigin).filter((origin) => origin !== null);
  const fingerprints = captures.map((receipt) => receipt.captureIdentity);
  if (fingerprints.some(Boolean)) {
    const identity = fingerprints[0];
    if (session && identity && fingerprints.every((item) =>
      item?.sessionId === session.sessionId && item.digest === session.digest) &&
      captureIdentityGroupsMatch(session, reviewedCaptureGroupIds(captures), sha256) &&
      builds.every((build) => !build || build === "Product build not recorded.") &&
      origins.length === captures.length && origins.every((origin) => origin === session.origin)) {
      return { status: "captured", value: identity.digest, kind: "fingerprint", sessionId: identity.sessionId };
    }
    return { status: "missing", reason: "Build not recorded. Capture the selected groups under one matching identity." };
  }
  if (builds.length > 0 && builds[0] &&
      builds[0] !== "Product build not recorded." &&
      builds.every((value) => value === builds[0]) &&
      (origins.length === 0 || (origins[0] !== "" && origins.every((value) => value === origins[0])))) {
    return { status: "captured", value: builds[0] };
  }
  return {
    status: "missing",
    reason: references.length
      ? "Build not recorded. Capture product evidence under one matching site build ID or session fingerprint."
      : "Build not recorded. Capture product reference evidence with a site build ID or session fingerprint.",
  };
}

export function stripEvidenceFromCandidateOutput(
  output: PackCandidateOutputV1,
  removeIds: ReadonlySet<string>,
): PackCandidateOutputV1 {
  if (removeIds.size === 0) return output;
  const selectedEvidenceIds = output.selectedEvidenceIds.filter((id) => !removeIds.has(id));
  const detachedComponents = new Set<string>();
  const components = output.components.map((component) => {
    const evidenceIds = component.evidenceIds.filter((id) => !removeIds.has(id));
    if (evidenceIds.length !== component.evidenceIds.length) detachedComponents.add(component.componentId);
    return evidenceIds.length === component.evidenceIds.length
      ? component
      : { ...component, evidenceIds };
  });
  const files = output.files.map((file) => {
    if (file.path === "design/values.json") {
      try {
        const parsed = JSON.parse(file.content) as {
          categories?: Record<string, Array<{ evidenceId?: string | null }>>;
        };
        if (!parsed.categories || typeof parsed.categories !== "object") return file;
        let changed = false;
        const categories = Object.fromEntries(Object.entries(parsed.categories).map(([key, values]) => [
          key, Array.isArray(values) ? values.map((value) => {
            if (typeof value?.evidenceId !== "string" || !removeIds.has(value.evidenceId)) return value;
            changed = true;
            return { ...value, evidenceId: null };
          }) : values,
        ]));
        return changed ? { ...file, content: JSON.stringify({ ...parsed, categories }, null, 2) } : file;
      } catch {
        return file;
      }
    }
    if (file.path !== "design/patterns.json") return file;
    try {
      const parsed = JSON.parse(file.content) as {
        patterns?: Array<{ evidence?: Array<{ evidenceId?: string }> }>;
      };
      if (!Array.isArray(parsed.patterns)) return file;
      let changed = false;
      const patterns = parsed.patterns.map((pattern) => {
        if (!Array.isArray(pattern.evidence)) return pattern;
        const nextEvidence = pattern.evidence.filter(
          (item) => typeof item?.evidenceId !== "string" || !removeIds.has(item.evidenceId),
        );
        if (nextEvidence.length === pattern.evidence.length) return pattern;
        changed = true;
        return { ...pattern, evidence: nextEvidence };
      });
      return changed ? { ...file, content: JSON.stringify({ ...parsed, patterns }, null, 2) } : file;
    } catch {
      return file;
    }
  });
  const findings = [...output.findings];
  for (const component of components) {
    if (component.evidenceIds.length > 0 || !detachedComponents.has(component.componentId)) continue;
    const hasFinding = findings.some((item) =>
      item.code === "required-evidence" &&
      item.severity !== "info" &&
      (item.componentId === null || item.componentId === component.componentId));
    if (!hasFinding) {
      findings.push({
        code: "required-evidence",
        severity: "warning",
        message: `Link reviewed evidence to the ${component.componentId} component.`,
        componentId: component.componentId,
        path: null,
      });
    }
  }
  return {
    ...output,
    files,
    components,
    selectedEvidenceIds,
    findings,
  };
}

function evidenceMaterial(receipt: PackEvidenceReceiptV1): PreparedPackEvidenceV1 {
  return {
    receipt,
    bytes: new Uint8Array(),
    mimeType: receipt.representation === "screenshot" ? "image/png" : "text/plain",
  };
}

function hasEvidenceBytes(material: PreparedPackEvidenceV1, sha256: PackSha256V1): boolean {
  return material.bytes.byteLength === material.receipt.byteCount &&
    sha256(material.bytes) === material.receipt.sha256;
}

function buildDraftPackage(
  output: PackCandidateOutputV1,
  candidateId: string,
  candidateRevision: number,
  evidence: ReadonlyMap<string, PreparedPackEvidenceV1>,
  sha256: PackSha256V1,
  session?: PackCaptureSession,
): PackDraftPackageV1 {
  const files: Array<{ path: string; bytes: Uint8Array }> = [];
  const inventory: PackFileV1[] = [];
  for (const source of output.files) {
    const bytes = new TextEncoder().encode(source.content);
    files.push({ path: source.path, bytes });
    inventory.push(fileRecord(source.path, source.role, mimeForRole(source.path, source.role), bytes, sha256));
  }
  if (output.components.length > 0) {
    const consumer = buildPackConsumerKit(output, {
      dependencies: output.dependencies,
      templateIconUsage: [],
    });
    for (const source of consumer.files) {
      const bytes = new TextEncoder().encode(source.content);
      files.push({ path: source.path, bytes });
      inventory.push(fileRecord(source.path, source.role, mimeForRole(source.path, source.role), bytes, sha256));
    }
    const consumerBytes = new TextEncoder().encode(JSON.stringify(consumer.manifest, null, 2));
    files.push({ path: "consumer/manifest.json", bytes: consumerBytes });
    inventory.push(fileRecord(
      "consumer/manifest.json", "layout", "application/json", consumerBytes, sha256,
    ));
  }

  const references: PackManifestV3ComponentPack["references"] = [];
  const assets: PackManifestV1["assets"] = [];
  const evidenceFilePaths = new Map<string, string>();
  for (const evidenceId of output.selectedEvidenceIds) {
    const prepared = evidence.get(evidenceId);
    if (!prepared) throw new PackCreatorError("required-evidence", "The candidate references evidence that was not selected for this request.");
    const entry = evidenceFile(prepared.receipt, prepared.mimeType, sha256);
    const shouldPackage = prepared.receipt.assetId !== null &&
      prepared.receipt.supplyPurposes.includes("pack-asset");
    const receipt = shouldPackage
      ? { ...prepared.receipt, filePath: entry.path }
      : format3Reference(prepared.receipt);
    references.push(receipt);
    if (shouldPackage) {
      const record = fileRecord(entry.path, entry.role, entry.mime, prepared.bytes, sha256);
      files.push({ path: entry.path, bytes: prepared.bytes });
      inventory.push(record);
      evidenceFilePaths.set(evidenceId, entry.path);
    }
  }
  for (const assetId of output.selectedAssetIds) {
    const receipt = references.find((item) => item.assetId === assetId);
    const filePath = receipt ? evidenceFilePaths.get(receipt.evidenceId) : undefined;
    if (!receipt || !filePath) {
      throw new PackCreatorError("required-evidence", "The candidate references an asset that was not selected for this request.");
    }
    assets.push({ assetId, filePath, evidenceId: receipt.evidenceId });
  }

  if (files.length > packLimitsV1.files) throw new PackCreatorError("limit-reached", "The Pack file-count limit was reached.");
  const inventoryByPath = new Map(inventory.map((file) => [file.path, file]));
  const sourceHashes = output.components.map((component) => {
    const source = inventoryByPath.get(component.sourceEntry);
    if (!source) throw new PackCreatorError("schema-failure", "A component source file is missing.");
    return [component.componentId, source.sha256];
  });
  const sourceHash = hashJson(sourceHashes, sha256);
  const styleHash = hashJson(inventory.filter((file) => file.role === "style")
    .map(({ path, byteCount, sha256: fileHash }) => [path, byteCount, fileHash]), sha256);
  const assetHash = hashJson(assets.map((asset) => [
    asset.assetId, asset.filePath, inventoryByPath.get(asset.filePath)?.sha256,
  ]), sha256);
  const runtimeManifestHash = hashJson(packRuntimeProfileV1, sha256);
  const candidateHash = computePackCandidateHash(output, sha256);
  const binding = {
    candidateId,
    candidateRevision,
    candidateHash,
    sourceHash,
    styleHash,
    assetHash,
    runtimeManifestHash,
  };
  const components: PackComponentManifest["components"] = output.components.map((component) => ({
    ...component,
    builtEntry: null,
    sourceHash: inventoryByPath.get(component.sourceEntry)!.sha256,
    buildHash: null,
  }));
  const build: PackComponentManifest["build"] = {
    schemaVersion: 1,
    status: "not-run",
    binding,
    runtime: packRuntimeProfileV1,
    options: {
      platform: "browser",
      format: "esm",
      target: "chrome132",
      jsx: "automatic",
      production: true,
      splitting: true,
    },
    diagnostics: [],
    outputs: [],
    reason: "A Pack build has not run.",
  };
  const inputHashes = computePackValidationInputHashesV1({
    components,
    files: inventory,
    references,
    compatibility: output.compatibility,
    dependencies: output.dependencies,
    runtimeManifestHash,
    build,
  }, sha256);
  const validation = [
    { check: "schema", status: "passing", reason: null },
    { check: "build", status: "not-run", reason: "A Pack build has not run." },
    { check: "controls", status: "not-run", reason: "Run the declared control contracts after the Pack build." },
    { check: "evidence", status: "blocked", reason: "Capture product evidence with a recorded product build for every supported profile." },
    { check: "fidelity", status: "blocked", reason: "Run a product-capture comparison for every supported profile." },
    { check: "isolation", status: "blocked", reason: "Run the packaged native isolation acceptance test." },
  ].map((check) => ({
    validationId: `validation-${check.check}`,
    check: check.check,
    testId: `pack-${check.check}-v1`,
    testVersion: "1.0.0",
    status: check.status,
    inputHashes,
    evidencePaths: [],
    scope: check.check === "fidelity" ? "product-capture" : check.check === "isolation" ? "native" : "offline",
    fidelityThreshold: null,
    reason: check.reason,
    decisionRecordId: null,
  })) as PackManifestV1["validation"];
  const manifest: PackManifestV3ComponentPack = validatePackManifestV3ComponentPack({
    schemaVersion: 3,
    kind: "component-pack",
    status: "draft",
    identity: output.identity,
    compatibility: output.compatibility,
    runtimeManifestHash,
    productBuild: productBuildFromEvidence(references, session, sha256),
    components,
    files: inventory,
    references,
    assets,
    dependencies: output.dependencies,
    bundledDependencyIcons: [],
    ...(output.components.length ? { consumerManifestPath: "consumer/manifest.json" } : {}),
    validation,
    build,
    blockedReasons: validation.flatMap((record) =>
      record.status === "passing" || !record.reason ? [] : [record.reason]),
  });
  const manifestYaml = stringifyPackManifestYamlForFormat(manifest);
  validatePackPackageBytesForFormat(
    new TextEncoder().encode(manifestYaml),
    files.map((file) => ({ ...file, kind: "file" as const })),
    sha256,
  );
  return { manifest, manifestYaml, files };
}

interface ProducedAcceptanceCheckV1 {
  status: "passing" | "failing" | "blocked" | "not-run";
  reason: string | null;
  scope: PackManifestV1["validation"][number]["scope"];
  fidelityThreshold: number | null;
  fidelityPolicy?: PackFidelityPolicyV1;
  effectiveMode: "sandboxed" | "split-sandboxed" | "non-sandboxed" | null;
  evidence: PackAcceptanceCheckEvidenceV1[];
  evidencePaths: string[];
  details: Record<string, unknown>;
}

function mimeExtension(mime: PackAcceptanceCheckEvidenceV1["mime"]): string {
  return mime === "application/json" ? "json"
    : mime === "image/png" ? "png"
    : mime === "image/jpeg" ? "jpg"
    : mime === "image/webp" ? "webp"
    : "txt";
}

function jsonEvidence(label: string, value: unknown): PackAcceptanceCheckEvidenceV1 {
  return { label, mime: "application/json", bytes: new TextEncoder().encode(JSON.stringify(value)) };
}

function validationEvidencePath(
  check: PackManifestV1["validation"][number]["check"],
  index: number,
  item: PackAcceptanceCheckEvidenceV1,
  sha256: PackSha256V1,
): string {
  const label = item.label.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "result";
  return `checks/${check}/${sha256(item.bytes).slice(0, 16)}-${index}-${label}.${mimeExtension(item.mime)}`;
}

type FidelityCase = { evidenceId: string; profileId: string; stateId: string } & (
  { componentId: string; patternId?: never } | { patternId: string; componentId?: never }
);

function sameFidelityCase(left: FidelityCase, right: FidelityCase): boolean {
  return left.componentId === right.componentId && left.patternId === right.patternId &&
    left.profileId === right.profileId && left.stateId === right.stateId &&
    (left.componentId !== undefined || left.evidenceId === right.evidenceId);
}

function fidelityCaseArtifact(path: string, bytes: Uint8Array): Record<string, unknown> | null {
  if (!/^checks\/fidelity\/[a-f0-9]{16}-\d+-(?:pattern-)?comparison\.json$/.test(path)) return null;
  const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function matchingFidelityCasePaths(
  current: PackDraftPackageV1,
  item: FidelityCase,
  matches?: (value: Record<string, unknown>) => boolean,
): string[] {
  return current.files.filter((file) => {
    const value = fidelityCaseArtifact(file.path, file.bytes);
    if (value) {
      const record = current.manifest.files.find((item) => item.path === file.path);
      if (!record || file.bytes.byteLength !== record.byteCount || !record.sha256) {
        throw new PackCreatorError("required-evidence", `Pack check evidence is missing or changed: ${file.path}.`);
      }
    }
    return value && (item.componentId ? value.componentId === item.componentId
      : value.patternId === item.patternId) &&
      (item.componentId !== undefined || value.evidenceId === item.evidenceId) && value.profileId === item.profileId &&
      value.stateId === item.stateId && (!matches || matches(value));
  }).map((file) => file.path);
}

function fidelityEvidenceFiles(current: PackDraftPackageV1, paths: Iterable<string>, sha256: PackSha256V1) {
  const files: PackDraftPackageV1["files"] = [];
  const records: PackComponentManifest["files"] = [];
  for (const path of paths) {
    const file = current.files.find((item) => item.path === path);
    const record = current.manifest.files.find((item) => item.path === path);
    if (!file || !record || file.bytes.byteLength !== record.byteCount || sha256(file.bytes) !== record.sha256) {
      throw new PackCreatorError("required-evidence", `Pack check evidence is missing or changed: ${path}.`);
    }
    files.push({ ...file, bytes: new Uint8Array(file.bytes) });
    records.push({ ...record });
  }
  return { files, records };
}

function currentFidelityEvidencePaths(
  current: PackDraftPackageV1,
  result: PackComponentFidelityResultV1 | PackPatternFidelityResultV1,
): string[] {
  const paths = new Set(result.evidencePaths);
  const matches = (value: Record<string, unknown>) => {
    if (value.evidenceId !== result.evidenceId || !same(value.dimensionDelta, result.dimensionDelta) ||
        value.differingPixelRatio !== result.differingPixelRatio) return false;
    if (value.threshold !== undefined && value.threshold !== result.threshold) return false;
    if ("patternId" in result && value.threshold === undefined &&
        result.threshold !== packFidelityPolicyDefaultsV1.maxDifferingPixelRatio) return false;
    if (value.fidelityPolicy !== undefined && !same(value.fidelityPolicy, result.fidelityPolicy)) return false;
    if ("componentId" in result && value.fidelityPolicy === undefined && result.fidelityPolicy?.strictVisual === false) {
      return false;
    }
    return "componentId" in result
      ? value.differingPixels === result.differingPixels &&
        value.comparedPixels === result.comparedPixels &&
        value.maskedPixelRatio === result.maskedPixelRatio &&
        (result.textCoversUnmaskedPixels === undefined || value.textCoversUnmaskedPixels === result.textCoversUnmaskedPixels) &&
        (!result.textDifferences || same(value.textDifferences ?? [], result.textDifferences))
      : same(value.structureDifferences, result.structureDifferences);
  };
  for (const path of paths) {
    const file = current.files.find((item) => item.path === path);
    const value = file && fidelityCaseArtifact(path, file.bytes);
    if (value && matches(value)) {
      return [...paths].filter((path) => path !== "checks/fidelity.json")
        .concat(paths.has("checks/fidelity.json") ? ["checks/fidelity.json"] : []);
    }
  }
  const matching = matchingFidelityCasePaths(current, result, matches);
  if (matching.length > 1) {
    throw new PackCreatorError("required-evidence", "The saved Pack has ambiguous fidelity comparison evidence.");
  }
  for (const path of matching) {
    if (current.manifest.validation.find((record) => record.check === "fidelity")?.evidencePaths.includes(path)) {
      paths.add(path);
    }
  }
  return [...paths].filter((path) => path !== "checks/fidelity.json")
    .concat(paths.has("checks/fidelity.json") ? ["checks/fidelity.json"] : []);
}

function normalizeFidelityResult<T extends PackComponentFidelityResultV1 | PackPatternFidelityResultV1>(
  snapshot: PackWorkspaceSnapshotV1, result: T,
): T | null {
  const key = componentFidelityInputKey(snapshot, result);
  if (result.inputKey === key) return result;
  if (result.inputKey === componentFidelityInputKey(snapshot, result, true)) return { ...result, inputKey: key };
  return null;
}

function fidelityEvidenceForComparison(
  current: PackDraftPackageV1,
  snapshot: PackWorkspaceSnapshotV1,
  item: FidelityCase,
  evidence: PackAcceptanceCheckEvidenceV1[],
  sha256: PackSha256V1,
): { files: PackDraftPackageV1["files"]; manifest: PackComponentManifest; evidencePaths: string[]; ownPaths: string[] } {
  const prior = current.manifest.validation.find((record) => record.check === "fidelity");
  const results = [...(snapshot.fidelity ?? []), ...(snapshot.patternFidelity ?? [])];
  const previous = results.find((result) => sameFidelityCase(result, item));
  const ownPaths = evidence.flatMap((entry, index) =>
    current.manifest.schemaVersion === 3 && ["image/png", "image/jpeg", "image/webp"].includes(entry.mime)
      ? [] : [validationEvidencePath("fidelity", index, entry, sha256)]);
  const retained = new Set(results.filter((result) => result !== previous)
    .flatMap((result) => currentFidelityEvidencePaths(current, result)));
  const casePaths = matchingFidelityCasePaths(current, item).filter((path) => {
    if (item.componentId === undefined || !previous) return true;
    const value = fidelityCaseArtifact(path, current.files.find((file) => file.path === path)!.bytes)!;
    return value.evidenceId === previous.evidenceId || value.evidenceId === item.evidenceId;
  });
  const superseded = new Set([
    ...(previous?.evidencePaths ?? []),
    ...casePaths,
  ].filter((path) => path !== "checks/fidelity.json" && !ownPaths.includes(path) && !retained.has(path)));
  const manifest = structuredClone(current.manifest);
  manifest.files = manifest.files.filter((file) => !superseded.has(file.path) && file.path !== "checks/fidelity.json");
  manifest.validation = manifest.validation.filter((record) => record.check !== "fidelity");
  const files = current.files.filter((file) => !superseded.has(file.path) && file.path !== "checks/fidelity.json");
  return {
    files,
    manifest,
    evidencePaths: (prior?.evidencePaths ?? []).filter((path) =>
      path !== "checks/fidelity.json" && !superseded.has(path)),
    ownPaths: [...ownPaths, "checks/fidelity.json"],
  };
}

function retainFidelityEvidence(
  current: PackDraftPackageV1 | null,
  next: PackDraftPackageV1,
  results: Array<PackComponentFidelityResultV1 | PackPatternFidelityResultV1>,
  sha256: PackSha256V1,
): PackDraftPackageV1 {
  const paths = [...new Set(results.flatMap((result) => current
    ? currentFidelityEvidencePaths(current, result) : result.evidencePaths))]
    .filter((path) => path !== "checks/fidelity.json" && (next.manifest.schemaVersion !== 3 ||
      !current?.manifest.files.some((record) => record.path === path && packInventoryContainsCapturePixels([record]))));
  if (!current || (!paths.length && !results.some((result) => result.evidencePaths.length))) return next;
  const copied = fidelityEvidenceFiles(current, paths, sha256);
  const existing = next.manifest.validation.find((record) => record.check === "fidelity")?.evidencePaths ?? [];
  const packagePaths = next.files.filter((file) => file.path.startsWith("checks/fidelity/")).map((file) => file.path);
  if (paths.length && paths.every((path) => packagePaths.includes(path) && existing.includes(path)) &&
      packagePaths.every((path) => paths.includes(path)) && copied.files.every((file) =>
        next.files.some((item) => item.path === file.path && Buffer.from(item.bytes).equals(Buffer.from(file.bytes))))) {
    return next;
  }
  const manifest = structuredClone(next.manifest);
  const files = next.files.filter((file) =>
    file.path !== "checks/fidelity.json" && !file.path.startsWith("checks/fidelity/"));
  manifest.files = manifest.files.filter((file) =>
    file.path !== "checks/fidelity.json" && !file.path.startsWith("checks/fidelity/"));
  files.push(...copied.files);
  manifest.files.push(...copied.records);
  const prior = manifest.validation.find((record) => record.check === "fidelity")!;
  const record = addValidationReport(manifest, files, "fidelity", {
    status: prior.status,
    reason: prior.reason,
    scope: prior.scope,
    fidelityThreshold: prior.fidelityThreshold,
    effectiveMode: null,
    evidence: [],
    evidencePaths: paths,
    details: {},
  }, sha256);
  manifest.validation = manifest.validation.map((item) => item.check === "fidelity" ? record : item);
  return finishDraftPackage(manifest, files, sha256);
}

function retainedFidelityResults<T extends PackComponentFidelityResultV1 | PackPatternFidelityResultV1>(
  current: PackDraftPackageV1 | null, next: PackDraftPackageV1, results: T[],
): T[] {
  const removed = new Set(current?.manifest.schemaVersion === 1 && next.manifest.schemaVersion === 3
    ? current.manifest.files.filter((record) => packInventoryContainsCapturePixels([record])).map((record) => record.path)
    : []);
  return results.map((result) => {
    const filtered = { ...result, evidencePaths: result.evidencePaths.filter((path) => !removed.has(path)) };
    return result.evidencePaths.length
      ? { ...filtered, evidencePaths: currentFidelityEvidencePaths(next, filtered) } : filtered;
  });
}

function componentFidelityStatus(
  strictVisual: boolean,
  result: Pick<PackComponentFidelityResultV1,
    "status" | "differingPixelRatio" | "dimensionDelta" | "textDifferences" | "comparedPixels" |
    "differingPixels" | "maskedPixelRatio" | "unmaskedShare" | "textExcludedPixels" | "textCoversUnmaskedPixels">,
): PackComponentFidelityResultV1["status"] {
  const textOnly = packComponentTextOnlyEvidenceV1(result);
  const differences = result.textDifferences ?? [];
  if (result.status === "differences-found" && result.differingPixelRatio === null && differences.length &&
      (strictVisual || differences.some((item) => item.property !== "position"))) {
    return "differences-found";
  }

  if (result.status === "differences-found" &&
      (result.differingPixelRatio === null || result.differingPixelRatio <=
        packFidelityPolicyDefaultsV1.maxDifferingPixelRatio) &&
      (result.textDifferences ?? []).length === 0) {
    return "evidence-missing";
  }
  if (result.status === "differences-found" && !result.textDifferences &&
      result.differingPixelRatio !== null &&
      result.differingPixelRatio > packFidelityPolicyDefaultsV1.maxDifferingPixelRatio) {
    return "evidence-missing";
  }
  return packVisualFidelityOutcomeV1({
    strictVisual,
    evidenceMissing: result.status === "evidence-missing" && !(textOnly && result.textDifferences?.length),
    differingPixelRatio: result.differingPixelRatio,
    dimensionDelta: result.dimensionDelta,
    textOnlyEvidence: textOnly,
    hasBlockingFailure: (result.textDifferences ?? []).some((item) => item.property !== "position"),
    hasPositionOrSizeDifference:
      (result.textDifferences ?? []).some((item) => item.property === "position"),
  });
}

function safeTextComparisonReason(comparison: {
  textDifferences?: PackComponentFidelityResultV1["textDifferences"];
  threshold: number;
  differingPixelRatio: number | null;
}): string | null {
  const differences = comparison.textDifferences ?? [];
  if (!differences.length) return null;
  const listed = differences.slice(0, 3).map(packDescribeTextDifference).join("; ");
  const textReason = `The text check found ${differences.length} difference${differences.length === 1 ? "" : "s"}: ${listed}.`;
  return comparison.differingPixelRatio !== null && comparison.differingPixelRatio > comparison.threshold
    ? `The source and isolated preview differ beyond the ${comparison.threshold * 100}% pixel limit. ${textReason}`
    : textReason;
}

function patternFidelityStatus(
  strictVisual: boolean,
  result: Pick<PackPatternFidelityResultV1,
    "status" | "differingPixelRatio" | "dimensionDelta" | "structureDifferences">,
): PackPatternFidelityResultV1["status"] {
  if (result.status === "differences-found" &&
      (result.differingPixelRatio ?? 0) <=
        packFidelityPolicyDefaultsV1.maxDifferingPixelRatio &&
      result.structureDifferences.length === 0) {
    return "evidence-missing";
  }
  return packVisualFidelityOutcomeV1({
    strictVisual,
    evidenceMissing: result.status === "evidence-missing",
    differingPixelRatio: result.differingPixelRatio,
    dimensionDelta: result.dimensionDelta ?? { width: null, height: null },
    hasBlockingFailure: result.structureDifferences.some((item) => !isPackPatternTextPositionDifference(item)),
    hasPositionOrSizeDifference: result.structureDifferences.some(isPackPatternTextPositionDifference),
  });
}

function addValidationReport(
  manifest: PackComponentManifest,
  files: Array<{ path: string; bytes: Uint8Array }>,
  check: PackManifestV1["validation"][number]["check"],
  input: ProducedAcceptanceCheckV1,
  sha256: PackSha256V1,
): PackManifestV1["validation"][number] {
  const fileMap = new Map(files.map((file) => [file.path, file.bytes]));
  const inventory = [...manifest.files];
  const evidence: PackValidationArtifactV1["evidence"] = [];
  const evidencePaths = manifest.schemaVersion === 3
    ? [...new Set(input.evidencePaths)].filter((path) =>
      manifest.files.some((file) => file.path === path))
    : [...new Set(input.evidencePaths)];
  for (const path of evidencePaths) {
    const bytes = fileMap.get(path);
    const record = inventory.find((file) => file.path === path);
    if (!bytes || !record || bytes.byteLength !== record.byteCount || sha256(bytes) !== record.sha256) {
      throw new PackCreatorError("required-evidence", `Pack check evidence is missing or changed: ${path}.`);
    }
    evidence.push({
      path,
      role: record.role,
      mime: record.mime as PackValidationArtifactV1["evidence"][number]["mime"],
      byteCount: bytes.byteLength,
      sha256: record.sha256,
    });
  }
  for (const [index, item] of input.evidence.entries()) {
    if (manifest.schemaVersion === 3 &&
        ["image/png", "image/jpeg", "image/webp"].includes(item.mime)) continue;
    if (!(item.bytes instanceof Uint8Array) || item.bytes.byteLength === 0 ||
        item.bytes.byteLength > packLimitsV1.outputBytes) {
      throw new PackCreatorError("required-evidence", "A Pack check returned an empty or oversized evidence file.");
    }
    const path = validationEvidencePath(check, index, item, sha256);
    const existingBytes = fileMap.get(path);
    const existingRecord = inventory.find((file) => file.path === path);
    if (existingBytes) {
      if (existingRecord?.role !== "test-evidence" ||
          existingRecord.mime !== item.mime ||
          !Buffer.from(existingBytes).equals(Buffer.from(item.bytes))) {
        throw new PackCreatorError("schema-failure", "A Pack check returned a conflicting evidence path.");
      }
      if (!evidence.some((entry) => entry.path === path)) {
        evidence.push({
          path,
          role: existingRecord.role,
          mime: existingRecord.mime as PackValidationArtifactV1["evidence"][number]["mime"],
          byteCount: existingRecord.byteCount,
          sha256: existingRecord.sha256,
        });
      }
      continue;
    }
    const bytes = new Uint8Array(item.bytes);
    const record = fileRecord(path, "test-evidence", item.mime, bytes, sha256);
    files.push({ path, bytes });
    inventory.push(record);
    fileMap.set(path, bytes);
    evidence.push({
      path,
      role: record.role,
      mime: record.mime as PackValidationArtifactV1["evidence"][number]["mime"],
      byteCount: record.byteCount,
      sha256: record.sha256,
    });
  }
  const reportPath = `checks/${check}.json`;
  const inputHashes: PackValidationInputHashesV1 = computePackValidationInputHashesV1(manifest, sha256);
  const validationId = `validation-${check}`;
  const testId = `pack-${check}-v1`;
  const artifact = packValidationArtifactSchemaV1.parse({
    schemaVersion: 1,
    validationId,
    check,
    testId,
    testVersion: "1.0.0",
    status: input.status,
    inputHashes,
    scope: input.scope,
    fidelityThreshold: input.fidelityThreshold,
    ...(input.fidelityPolicy ? { fidelityPolicy: input.fidelityPolicy } : {}),
    reason: input.reason,
    effectiveMode: input.effectiveMode,
    evidence,
    details: input.details,
  });
  const reportBytes = new TextEncoder().encode(JSON.stringify(artifact));
  const reportRecord = fileRecord(reportPath, "test-evidence", "application/json", reportBytes, sha256);
  files.push({ path: reportPath, bytes: reportBytes });
  inventory.push(reportRecord);
  manifest.files = inventory;
  return {
    validationId,
    check,
    testId,
    testVersion: "1.0.0",
    status: input.status,
    inputHashes,
    evidencePaths: [...evidence.map((item) => item.path), reportPath],
    scope: input.scope,
    fidelityThreshold: input.fidelityThreshold,
    ...(input.fidelityPolicy ? { fidelityPolicy: input.fidelityPolicy } : {}),
    reason: input.reason,
    decisionRecordId: null,
  };
}

function finishDraftPackage(
  manifestValue: PackComponentManifest,
  files: Array<{ path: string; bytes: Uint8Array }>,
  sha256: PackSha256V1,
): PackDraftPackageV1 {
  const manifest = validatePackManifestForFormat(manifestValue, sha256);
  if (manifest.schemaVersion === 2) throw new Error("A Component Pack is required.");
  const manifestYaml = stringifyPackManifestYamlForFormat(manifest, sha256);
  validatePackPackageBytesForFormat(
    new TextEncoder().encode(manifestYaml),
    files.map((file) => ({ ...file, kind: "file" as const })),
    sha256,
  );
  return { manifest, manifestYaml, files };
}

type CaptureReference = PackManifestV3ComponentPack["references"][number];

function updateCaptureReferences(
  manifest: PackComponentManifest,
  update: <T extends CaptureReference>(receipt: T) => T,
  session: PackCaptureSession | undefined,
  sha256: PackSha256V1,
): PackComponentManifest {
  if (manifest.schemaVersion === 3) {
    const references = manifest.references.map((receipt) => update(receipt));
    return { ...manifest, references,
      productBuild: productBuildFromEvidence(references, session, sha256) };
  }
  const references = manifest.references.map((receipt) => update(receipt));
  return { ...manifest, references,
    productBuild: productBuildFromEvidence(references, session, sha256) };
}

export class PackCreatorService {
  private snapshot: PackWorkspaceSnapshotV1;
  private draftPackage: PackDraftPackageV1 | null;
  private evidenceMaterials = new Map<string, PreparedPackEvidenceV1>();
  private readonly missingEvidence = new Set<string>();
  private readonly changedEvidence = new Set<string>();
  private activeRequest: ActiveRequest | undefined;
  private activeBuild: ActiveBuild | undefined;
  private activeAcceptance: ActiveAcceptance | undefined;
  private consumerCheck: PackConsumerSmokeTest | null = null;
  private activeValidation: ActiveValidation | undefined;
  private validationFingerprint: string | null = null;
  private lastValidationBinding: string | null = null;
  private activePreview: ActivePreview | undefined;
  private savingReference = false;
  private savingEvidenceReview = false;
  private persisted: PackStoreExpectedV1;
  private persistedConsumerCheck: PackWorkspaceSnapshotV1["consumerCheck"];
  /** A revision that differs from the saved files only in preview state. */
  private previewOnlyRevision: number | null = null;
  private workspaceSaved: boolean;
  private readonly sha256: PackSha256V1;
  private readonly snapshotListeners = new Set<(snapshot: PackWorkspaceSnapshotV1) => void>();
  private readonly persistedListeners = new Set<(snapshot: PackWorkspaceSnapshotV1) => void>();

  constructor(
    initialSnapshot: PackWorkspaceSnapshotV1,
    private readonly dependencies: PackCreatorServiceDependencies,
    initialDraftPackage: PackDraftPackageV1 | null = null,
    initiallySaved = true,
    initialEvidence: readonly PreparedPackEvidenceV1[] = [],
  ) {
    this.sha256 = dependencies.sha256 ?? hash;
    this.snapshot = validatePackWorkspaceSnapshot(initialSnapshot, this.sha256);
    this.draftPackage = initialDraftPackage;
    this.workspaceSaved = initiallySaved;
    this.persistedConsumerCheck = initiallySaved ? this.snapshot.consumerCheck ?? null : null;
    if (dependencies.consumerCheckAdapter) {
      this.consumerCheck = new PackConsumerSmokeTest(dependencies.consumerCheckAdapter);
    }
    this.persisted = {
      workspaceRevision: this.snapshot.revision,
      candidateId: this.snapshot.candidate?.candidateId ?? null,
      candidateRevision: this.snapshot.candidate?.revision ?? null,
      candidateHash: this.snapshot.candidate?.contentHash ?? null,
    };
    if (!!this.snapshot.candidate !== !!initialDraftPackage) {
      throw new Error("A saved Pack candidate needs its materialized package.");
    }
    if (initialDraftPackage) this.evidenceMaterials =
      this.packageEvidence(initialDraftPackage, initialSnapshot.selectedEvidence);
    for (const receipt of initialSnapshot.selectedEvidence) {
      if (!this.evidenceMaterials.has(receipt.evidenceId)) {
        this.evidenceMaterials.set(receipt.evidenceId, evidenceMaterial(receipt));
        if (initiallySaved) this.missingEvidence.add(receipt.evidenceId);
      }
    }
    for (const prepared of initialEvidence) {
      this.missingEvidence.delete(prepared.receipt.evidenceId);
      this.evidenceMaterials.set(prepared.receipt.evidenceId, {
        receipt: structuredClone(prepared.receipt),
        bytes: new Uint8Array(prepared.bytes),
        mimeType: prepared.mimeType,
        ...(prepared.licenseBytes ? { licenseBytes: new Uint8Array(prepared.licenseBytes) } : {}),
      });
    }
    if (initiallySaved) {
      for (const material of this.evidenceMaterials.values()) {
        if (!hasEvidenceBytes(material, this.sha256)) this.missingEvidence.add(material.receipt.evidenceId);
      }
    }
    if (this.snapshot.captureSession?.frozen &&
        productBuildFromEvidence(this.candidateCaptures(), this.snapshot.captureSession, this.sha256).status !== "captured") {
      const session = { ...this.snapshot.captureSession, frozen: false, digest: null, changed: true };
      const selectedEvidence = this.snapshot.selectedEvidence.map((receipt) => {
        const { captureIdentity: _identity, ...rest } = receipt;
        return rest;
      });
      for (const [id, item] of this.evidenceMaterials) {
        if (!item.receipt.captureIdentity) continue;
        const { captureIdentity: _identity, ...receipt } = item.receipt;
        this.evidenceMaterials.set(id, { ...item, receipt });
      }
      this.snapshot = { ...this.snapshot, captureSession: session, selectedEvidence, consumerCheck: null,
        fidelity: [], patternFidelity: [], build: null, findings: [finding("stale-identity", packCaptureIdentityMessage)] };
      if (initialDraftPackage && this.snapshot.candidate) {
        this.draftPackage = buildDraftPackage(this.snapshot.candidate.output, this.snapshot.candidate.candidateId,
          this.snapshot.candidate.revision, this.evidenceMaterials, this.sha256, session);
      }
    } else if (this.snapshot.captureSession && initialDraftPackage) {
      const manifest = initialDraftPackage.manifest;
      const productBuild = productBuildFromEvidence(manifest.references, this.snapshot.captureSession, this.sha256);
      if (JSON.stringify(productBuild) !== JSON.stringify(manifest.productBuild)) {
        this.draftPackage = finishDraftPackage({ ...manifest, productBuild }, initialDraftPackage.files, this.sha256);
      }
    }
    if (this.snapshot.fidelity || this.snapshot.patternFidelity) {
      this.snapshot = {
        ...this.snapshot,
        ...(this.snapshot.fidelity ? {
          fidelity: this.snapshot.fidelity.map((item) => normalizeFidelityResult(this.snapshot, item) ?? item),
        } : {}),
        ...(this.snapshot.patternFidelity ? {
          patternFidelity: this.snapshot.patternFidelity.map((item) => normalizeFidelityResult(this.snapshot, item) ?? item),
        } : {}),
      };
    }
  }

  currentSnapshot(): PackWorkspaceSnapshotV1 {
    const snapshot = structuredClone(this.snapshot);
    if (snapshot.fidelity) {
      // Keep old artifacts available for validation and cleanup, but do not show their scores.
      snapshot.fidelity = snapshot.fidelity.filter((item) => hasComponentFidelityEvidence(snapshot, item));
    }
    return snapshot;
  }

  private proposedCaptureIdentity(
    groupId: string, tuple: PackCaptureTuple | null, url: string, reason?: PackCaptureResponseReason | null,
  ): PackCaptureSession | undefined {
    const origin = sanitizedCaptureUrl(url);
    if (!origin) return undefined;
    const previous = this.snapshot.captureSession;
    const sessionOrigin = new URL(origin).origin;
    if (previous?.tuples.some((item) => item.groupId === groupId)) return previous;
    return {
      sessionId: previous?.sessionId ?? makeId("capture-session"),
      origin: previous?.origin ?? sessionOrigin,
      tuples: [...(previous?.tuples ?? []), {
        ...(tuple ?? { groupId, documentUrl: origin, documentHash: null, resources: [] }),
        ...(reason ? { reason } : {}),
      }],
      frozen: false, digest: null,
      ...(previous?.frozen ? { changed: true } : {}),
    };
  }

  preflightCaptureGroup(
    receiptsValue: readonly PackEvidenceReceiptV1[],
    identity?: {
      groupId: string;
      tuple: PackCaptureTuple | null;
      url: string;
      reason?: PackCaptureResponseReason | null;
    },
  ): void {
    const receipts = receiptsValue.map((value) => packEvidenceReceiptSchemaV1.parse(value));
    const receiptIds = new Set(receipts.map((receipt) => receipt.evidenceId));
    const selectedEvidence = [
      ...this.snapshot.selectedEvidence.filter((receipt) => !receiptIds.has(receipt.evidenceId)),
      ...receipts,
    ];
    if (receipts.length) {
      const totalBytes = selectedEvidence.reduce((total, receipt) => {
        const incoming = receiptIds.has(receipt.evidenceId);
        const known = this.evidenceMaterials.get(receipt.evidenceId);
        if (!incoming && (this.missingEvidence.has(receipt.evidenceId) ||
            (receipt.review === "rejected" && !known?.bytes.byteLength))) return total;
        return total + receipt.byteCount + (known?.licenseBytes?.byteLength ?? 0);
      }, 0);
      if (totalBytes > packLimitsV1.outputBytes) {
        throw new PackCreatorError("limit-reached", "Selected Pack evidence exceeds the workspace storage limit.");
      }
      this.validateEvidenceSelection(selectedEvidence);
    }
    const previous = this.snapshot.captureSession;
    const session = identity
      ? this.proposedCaptureIdentity(identity.groupId, identity.tuple, identity.url, identity.reason)
      : previous;
    if (!session || session === previous) return;
    validatePackWorkspaceSnapshot({
      ...this.snapshot,
      selectedEvidence: selectedEvidence.map((receipt) => {
        const { captureIdentity: _identity, ...rest } = receipt;
        return rest;
      }),
      captureSession: session,
    }, this.sha256);
  }

  recordCaptureIdentity(
    groupId: string, tuple: PackCaptureTuple | null, url: string, reason?: PackCaptureResponseReason | null,
  ): void {
    const previous = this.snapshot.captureSession;
    const session = this.proposedCaptureIdentity(groupId, tuple, url, reason);
    if (!session || session === previous) return;
    this.preflightCaptureGroup([], {
      groupId, tuple, url, ...(reason !== undefined && reason !== null ? { reason } : {}),
    });
    const clear = <T extends CaptureReference>(receipt: T): T => {
      if (!receipt.captureIdentity) return receipt;
      const { captureIdentity: _identity, ...rest } = receipt;
      return rest as T;
    };
    for (const [id, item] of this.evidenceMaterials) {
      if (item.receipt.captureIdentity) this.evidenceMaterials.set(id, { ...item, receipt: clear(item.receipt) });
    }
    if (previous?.frozen && this.draftPackage && this.snapshot.candidate) {
      const candidate = this.snapshot.candidate;
      this.draftPackage = buildDraftPackage(candidate.output, candidate.candidateId, candidate.revision,
        this.evidenceMaterials, this.sha256, session);
      this.validationFingerprint = null;
      this.lastValidationBinding = null;
    }
    this.workspaceSaved = false;
    this.setSnapshot({
      ...this.snapshot, revision: this.snapshot.revision + 1, captureSession: session,
      selectedEvidence: this.snapshot.selectedEvidence.map(clear),
      ...(previous?.frozen ? {
        build: null, consumerCheck: null, fidelity: [], patternFidelity: [],
        findings: [finding("stale-identity", packCaptureIdentityMessage)],
      } : {}),
    });
  }

  private retireCaptureIdentity(groupId: string): PackCaptureSession | undefined {
    const previous = this.snapshot.captureSession;
    if (!previous?.tuples.some((tuple) => tuple.groupId === groupId && !tuple.obsolete)) return previous;
    const session = { ...previous, tuples: previous.tuples.map((tuple) =>
      tuple.groupId === groupId ? { ...tuple, obsolete: true } : tuple),
      frozen: false, digest: null, ...(previous.frozen ? { changed: true } : {}) };
    if (previous.frozen) {
      this.validationFingerprint = null;
      this.lastValidationBinding = null;
      for (const [id, item] of this.evidenceMaterials) {
        if (!item.receipt.captureIdentity) continue;
        const { captureIdentity: _identity, ...receipt } = item.receipt;
        this.evidenceMaterials.set(id, { ...item, receipt });
      }
    }
    return session;
  }

  private candidateCaptures(): PackEvidenceReceiptV1[] {
    const ids = new Set(this.snapshot.candidate?.output.selectedEvidenceIds);
    return this.snapshot.selectedEvidence.filter((item) => ids.has(item.evidenceId) && isProductCapture(item));
  }

  private freezeCaptureIdentity(): void {
    const session = this.snapshot.captureSession;
    if (!session) return;
    const captures = this.candidateCaptures();
    const origin = captures[0] && publicReceiptOrigin(captures[0]);
    const selection = origin && captures.every((item) =>
      item.productBuild === "Product build not recorded." && publicReceiptOrigin(item) === origin)
      ? captureIdentitySelection({ ...session, origin }, reviewedCaptureGroupIds(captures))
      : null;
    const digest = selection && captureIdentityDigest(selection, this.sha256);
    if (session.digest === digest && session.frozen === Boolean(digest)) return;
    const frozen = { ...session, origin: selection?.origin ?? session.origin, frozen: Boolean(digest), digest, changed: !digest };
    const boundIds = new Set(captures.map((receipt) => receipt.evidenceId));
    const bind = <T extends CaptureReference>(receipt: T): T => {
      const next = { ...receipt };
      if (digest && boundIds.has(receipt.evidenceId)) next.captureIdentity = { sessionId: session.sessionId, digest };
      else delete next.captureIdentity;
      return next;
    };
    for (const item of this.evidenceMaterials.values()) item.receipt = bind(item.receipt);
    const selectedEvidence = this.snapshot.selectedEvidence.map(bind);
    if (this.draftPackage) {
      const manifest = this.draftPackage.manifest;
      this.draftPackage = finishDraftPackage(
        updateCaptureReferences(manifest, bind, frozen, this.sha256), this.draftPackage.files, this.sha256,
      );
    }
    this.workspaceSaved = false;
    this.setSnapshot({ ...this.snapshot, captureSession: frozen, selectedEvidence,
      ...(session.frozen ? { build: null, consumerCheck: null, fidelity: [], patternFidelity: [] } : {}) });
  }

  onSnapshot(listener: (snapshot: PackWorkspaceSnapshotV1) => void): () => void {
    this.snapshotListeners.add(listener);
    return () => this.snapshotListeners.delete(listener);
  }

  /** Notifies after a save writes the current revision to disk. Saves do not change the snapshot. */
  onPersisted(listener: (snapshot: PackWorkspaceSnapshotV1) => void): () => void {
    this.persistedListeners.add(listener);
    return () => this.persistedListeners.delete(listener);
  }

  /** True when the saved workspace on disk matches the current revision. */
  isPersisted(): boolean {
    return this.workspaceSaved && (this.persisted.workspaceRevision === this.snapshot.revision ||
      this.previewOnlyRevision === this.snapshot.revision) &&
      isDeepStrictEqual(this.persistedConsumerCheck, this.snapshot.consumerCheck ?? null);
  }

  /**
   * Applies a preview-state change. Preview state is not Pack content, so a saved workspace
   * stays saved and app exit does not ask to save it.
   */
  private setPreviewSnapshot(next: PackWorkspaceSnapshotV1): void {
    const wasPersisted = this.isPersisted();
    this.setSnapshot(next);
    if (wasPersisted && this.snapshot.revision === next.revision) {
      // The files on disk keep their revision; the next save compares against that revision.
      this.previewOnlyRevision = next.revision;
      this.notifyPersisted();
    }
  }

  private notifyPersisted(): void {
    if (!this.isPersisted()) return;
    for (const listener of this.persistedListeners) listener(this.currentSnapshot());
  }

  start(input: PackCreatorStartV1): string {
    this.assertNoOperation("Wait for the current Pack operation before starting another request.");
    const binding = this.currentBinding();
    if (!same(input.binding, binding)) throw new PackCreatorError("stale-identity", "The Pack workspace changed. Reload before sending.");
    if (this.activeRequest) throw new PackCreatorError("stale-identity", "A Pack request is already running.");
    if (!same(input.review.binding, binding)) throw new PackCreatorError("stale-identity", "The Pack Send review is stale.");
    if (input.review.modelId.length === 0 || input.review.briefHash !== packBriefHash(this.snapshot.brief)) {
      throw new PackCreatorError("stale-identity", "The Pack Send review does not match the current brief.");
    }
    if (!this.dependencies.model.isModelAvailable(input.review.modelId)) {
      throw new PackCreatorError("model-failure", "Check Copilot and select a current model before creating a Pack.");
    }
    validatePackSendReview(input.review, this.snapshot.selectedEvidence);
    const requestId = makeId("request");
    const controller = new AbortController();
    const workspaceRevision = this.snapshot.revision + 1;
    const active: ActiveRequest = {
      requestId,
      workspaceRevision,
      controller,
      review: structuredClone(input.review),
    };
    this.activeRequest = active;
    this.setSnapshot({
      ...this.snapshot,
      revision: workspaceRevision,
      request: {
        requestId,
        sessionId: null,
        modelId: input.review.modelId,
        status: "generating",
      },
      plan: null,
      progress: [{
        sequence: 0,
        requestId,
        stepId: null,
        status: "started",
        message: "Creating the Pack source candidate.",
      }],
      preview: packPreviewStateSchemaV1.parse({ schemaVersion: 1, status: "not-run" }),
      browser: null,
    });
    active.completion = this.generate(requestId, active);
    void active.completion;
    return requestId;
  }

  async waitForRequest(requestId: string): Promise<PackWorkspaceSnapshotV1> {
    const active = this.activeRequest;
    if (active?.requestId === requestId && active.completion) await active.completion;
    if (this.snapshot.request?.requestId !== requestId) {
      throw new PackCreatorError("stale-identity", "The Pack request changed before completion.");
    }
    return this.currentSnapshot();
  }

  attachDraftEvidence(
    receiptValue: PackEvidenceReceiptV1,
    content: PackEvidenceContentV1,
    binding: PackWorkspaceBindingV1,
  ): PackWorkspaceSnapshotV1 {
    return this.attachDraftEvidenceGroup([{ receipt: receiptValue, ...content }], binding);
  }

  attachDraftEvidenceGroup(
    group: readonly PreparedPackEvidenceV1[],
    binding: PackWorkspaceBindingV1,
  ): PackWorkspaceSnapshotV1 {
    this.assertNoOperation("Wait for the current Pack operation before attaching evidence.");
    if (this.activeRequest) throw new PackCreatorError("stale-identity", "Wait for Pack source generation before attaching evidence.");
    if (!same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Pack workspace changed before evidence attachment.");
    }
    const receipts = group.map((item) => packEvidenceReceiptSchemaV1.parse(item.receipt));
    const receiptIds = new Set(receipts.map((item) => item.evidenceId));
    if (receipts.some((receipt) => this.snapshot.selectedEvidence.some((item) =>
      item.evidenceId === receipt.evidenceId && item.review === "rejected" && receipt.review !== "rejected"))) {
      throw new PackCreatorError("required-evidence", "A rejected Pack evidence ID cannot be replaced.");
    }
    this.preflightCaptureGroup(receipts);
    for (const [index, receipt] of receipts.entries()) {
      const content = group[index]!;
      this.missingEvidence.delete(receipt.evidenceId);
      this.evidenceMaterials.set(receipt.evidenceId, {
        receipt,
        bytes: new Uint8Array(content.bytes),
        mimeType: content.mimeType,
        ...(content.licenseBytes ? { licenseBytes: new Uint8Array(content.licenseBytes) } : {}),
      });
    }
    return this.selectEvidence(
      [...this.snapshot.selectedEvidence.filter((item) => !receiptIds.has(item.evidenceId)), ...receipts],
      binding,
    );
  }

  /**
   * Records the author's decision on an agent capture. A changed review invalidates comparison
   * results that use the capture, because they were measured against the previous decision.
   */
  setDraftEvidenceReview(
    evidenceId: string,
    review: "reviewed" | "rejected",
    binding: PackWorkspaceBindingV1,
    options?: { groupTextReviewed?: boolean },
  ): PackWorkspaceSnapshotV1 {
    this.assertNoOperation("Wait for the current Pack operation before reviewing evidence.");
    if (this.activeRequest) throw new PackCreatorError("stale-identity", "Wait for the current Pack request before reviewing evidence.");
    if (!same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Pack workspace changed. Reload before reviewing evidence.");
    }
    const selectedIndex = this.snapshot.selectedEvidence.findIndex((item) => item.evidenceId === evidenceId);
    const current = this.snapshot.selectedEvidence[selectedIndex];
    if (!current || current.representation !== "screenshot" ||
        current.review === "rejected" || (review === "reviewed" && current.review === "reviewed" && !options?.groupTextReviewed)) {
      throw new PackCreatorError("required-evidence", "This Pack capture cannot take that review decision.");
    }
    const groupKey = current.groupId ?? current.evidenceId;
    const captureSession = review === "rejected" ? this.retireCaptureIdentity(groupKey) : this.snapshot.captureSession;
    const targetIds = new Set<string>([evidenceId]);
    if (review === "rejected" || options?.groupTextReviewed) {
      for (const item of this.snapshot.selectedEvidence) {
        if (item.groupId === groupKey && (item.representation === "dom" || item.representation === "styles")) {
          targetIds.add(item.evidenceId);
        }
      }
    }
    if (review === "reviewed") {
      const targets = [...targetIds].map((id) =>
        this.snapshot.selectedEvidence.find((item) => item.evidenceId === id)!);
      if (targets.some((item) => {
        return !this.availableEvidenceMaterial(item);
      })) {
        throw new PackCreatorError("required-evidence", "The Pack capture is not available.");
      }
    }
    const selectedEvidence = this.snapshot.selectedEvidence.map((item) => {
      if (!targetIds.has(item.evidenceId)) {
        if (captureSession?.frozen !== false || !item.captureIdentity) return item;
        const { captureIdentity: _identity, ...rest } = item;
        return rest;
      }
      if (item.review === "rejected") return item;
      const itemPrepared = this.evidenceMaterials.get(item.evidenceId) ?? evidenceMaterial(item);
      const { captureIdentity, ...rest } = item;
      const nextReceipt = packEvidenceReceiptSchemaV1.parse({
        ...rest, ...(captureSession?.frozen && captureIdentity ? { captureIdentity } : {}), review,
      });
      this.evidenceMaterials.set(item.evidenceId, { ...itemPrepared, receipt: nextReceipt });
      this.changedEvidence.add(item.evidenceId);
      return nextReceipt;
    });
    const fidelity = (this.snapshot.fidelity ?? []).filter((item) => !targetIds.has(item.evidenceId));
    const patternFidelity = (this.snapshot.patternFidelity ?? []).filter((item) => !targetIds.has(item.evidenceId));
    const candidate = this.snapshot.candidate;
    const nextCandidate = candidate
      ? (() => {
          const nextOutput = review === "rejected"
            ? stripEvidenceFromCandidateOutput(candidate.output, targetIds)
            : candidate.output;
          if (nextOutput === candidate.output) return candidate;
          return {
            ...candidate,
            revision: candidate.revision + 1,
            contentHash: computePackCandidateHash(nextOutput, this.sha256),
            output: nextOutput,
          };
        })()
      : null;
    if (nextCandidate && this.draftPackage) {
      const nextFidelity = captureSession && !captureSession.frozen && this.snapshot.captureSession?.frozen
        ? [] : fidelity;
      const nextPatternFidelity = captureSession && !captureSession.frozen && this.snapshot.captureSession?.frozen
        ? [] : patternFidelity;
      const priorFidelity = this.draftPackage.manifest.validation.find((item) => item.check === "fidelity");
      const resetFidelity = !nextFidelity.length && !nextPatternFidelity.length && !!priorFidelity?.evidencePaths.length;
      const next = nextCandidate === candidate && this.draftPackage.manifest.build.status === "not-run" && !resetFidelity
        ? finishDraftPackage(updateCaptureReferences(this.draftPackage.manifest, (receipt) => {
          const selected = selectedEvidence.find((item) => item.evidenceId === receipt.evidenceId);
          return selected ? (receipt.schemaVersion === 3
            ? format3Reference(selected)
            : { ...selected, schemaVersion: 1 }) as typeof receipt : receipt;
        }, captureSession, this.sha256), this.draftPackage.files, this.sha256)
        : buildDraftPackage(nextCandidate.output, nextCandidate.candidateId, nextCandidate.revision,
          this.evidenceMaterials, this.sha256, captureSession);
      this.draftPackage = retainFidelityEvidence(this.draftPackage, next,
        [...nextFidelity, ...nextPatternFidelity], this.sha256);
    }
    this.setSnapshot({
      ...this.snapshot,
      revision: this.snapshot.revision + 1,
      selectedEvidence,
      ...(captureSession ? { captureSession } : {}),
      ...(captureSession && !captureSession.frozen && this.snapshot.captureSession?.frozen ? {
        consumerCheck: null, build: null, findings: [finding("stale-identity", packCaptureIdentityMessage)],
      } : {}),
      ...(review === "rejected" && this.snapshot.plan ? {
        plan: {
          ...this.snapshot.plan,
          steps: this.snapshot.plan.steps.map((step) => ({
            ...step, evidenceIds: step.evidenceIds.filter((id) => !targetIds.has(id)),
          })),
        },
      } : {}),
      ...(review === "rejected" && this.snapshot.coveragePlan ? {
        coveragePlan: {
          ...this.snapshot.coveragePlan,
          ...(this.snapshot.coveragePlan.buildingBlocks ? {
            buildingBlocks: this.snapshot.coveragePlan.buildingBlocks.map((entry) => {
              if (!entry.evidenceIds.some((id) => targetIds.has(id))) return entry;
              const evidenceIds = entry.evidenceIds.filter((id) => !targetIds.has(id));
              return entry.status === "blocked" || evidenceIds.length
                ? { ...entry, evidenceIds }
                : { ...entry, ...(entry.status === "absent" ? { componentIds: [], patternIds: [] } : {}),
                    status: "blocked" as const, evidenceIds,
                    reason: "Capture replacement evidence for this building block." };
            }),
          } : {}),
          pages: Object.fromEntries(Object.entries(this.snapshot.coveragePlan.pages).map(([key, entry]) => [
            key, entry.status === "not-present"
              ? { ...entry, evidenceIds: entry.evidenceIds.filter((id) => !targetIds.has(id)) } : entry,
          ])),
          components: this.snapshot.coveragePlan.components.map((component) => ({
            ...component,
            states: Object.fromEntries(Object.entries(component.states).map(([key, entry]) => [
              key, entry.status === "capture" ? entry
                : { ...entry, evidenceIds: entry.evidenceIds.filter((id) => !targetIds.has(id)) },
            ])),
          })),
        },
      } : {}),
      ...(nextCandidate ? {
        candidate: nextCandidate,
        build: null,
        preview: packPreviewStateSchemaV1.parse({ schemaVersion: 1, status: "not-run" }),
      } : {}),
      fidelity: captureSession && !captureSession.frozen && this.snapshot.captureSession?.frozen ? [] : fidelity,
      patternFidelity: captureSession && !captureSession.frozen && this.snapshot.captureSession?.frozen ? [] : patternFidelity,
    });
    if (review === "reviewed") this.reconcileCaptureLinks();
    return this.currentSnapshot();
  }

  async saveDraftEvidenceReview(
    evidenceId: string,
    review: "reviewed" | "rejected",
    binding: PackWorkspaceBindingV1,
    options?: { groupTextReviewed?: boolean },
    assertOwnerCurrent?: () => void,
    onCommitted?: (snapshot: PackWorkspaceSnapshotV1) => void,
  ): Promise<PackWorkspaceSnapshotV1> {
    this.assertNoOperation("Wait for the current Pack operation before reviewing evidence.");
    if (this.activeRequest) throw new PackCreatorError("stale-identity", "Wait for the current Pack request before reviewing evidence.");
    if (!same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Pack workspace changed. Reload before reviewing evidence.");
    }
    this.savingEvidenceReview = true;
    try {
      let committed = false;
      const store = {
        saveDraft: async (...args: Parameters<PackCreatorServiceDependencies["store"]["saveDraft"]>) => {
          await this.dependencies.store.saveDraft(...args);
          committed = true;
        },
        saveBrief: async (...args: Parameters<PackCreatorServiceDependencies["store"]["saveBrief"]>) => {
          await this.dependencies.store.saveBrief(...args);
          committed = true;
        },
        saveReferenceAndBrief: (...args: Parameters<PackCreatorServiceDependencies["store"]["saveReferenceAndBrief"]>) =>
          this.dependencies.store.saveReferenceAndBrief(...args),
      };
      const staged = new PackCreatorService(this.snapshot, { ...this.dependencies, store },
        this.draftPackage, this.workspaceSaved, [...this.evidenceMaterials.values()]);
      staged.persisted = { ...this.persisted };
      staged.persistedConsumerCheck = this.persistedConsumerCheck;
      staged.missingEvidence.clear();
      for (const id of this.missingEvidence) staged.missingEvidence.add(id);
      for (const id of this.changedEvidence) staged.changedEvidence.add(id);
      const updated = staged.setDraftEvidenceReview(evidenceId, review, binding, options);
      const assertCurrent = () => {
        if (committed) return;
        if (!same(binding, this.currentBinding())) {
          throw new PackCreatorError("stale-identity", "The Pack workspace changed before saving the capture review.");
        }
        assertOwnerCurrent?.();
      };
      if (updated.candidate) await staged.saveDraft(staged.currentBinding(), assertCurrent);
      else await staged.saveBrief(staged.currentBinding(), assertCurrent);
      onCommitted?.(staged.currentSnapshot());
      this.snapshot = staged.snapshot;
      this.draftPackage = staged.draftPackage;
      this.evidenceMaterials = staged.evidenceMaterials;
      this.missingEvidence.clear();
      for (const id of staged.missingEvidence) this.missingEvidence.add(id);
      this.changedEvidence.clear();
      this.workspaceSaved = staged.workspaceSaved;
      this.persisted = staged.persisted;
      this.persistedConsumerCheck = staged.persistedConsumerCheck;
      this.publishSnapshot(this.snapshot);
      return this.currentSnapshot();
    } finally {
      this.savingEvidenceReview = false;
    }
  }

  updateCreationTask(taskValue: PackCreationTaskV1): PackWorkspaceSnapshotV1 {
    const task = packCreationTaskSchemaV1.parse(taskValue);
    if (task.binding.workspaceId !== this.snapshot.workspaceId) {
      throw new PackCreatorError("stale-identity", "The Pack task belongs to another workspace.");
    }
    const previous = this.snapshot.creationTask ?? null;
    if (previous?.taskId === task.taskId) {
      if (task.sequence !== previous.sequence + 1) {
        throw new PackCreatorError("stale-identity", "The Pack task sequence changed.");
      }
      const allowed: Record<PackCreationTaskV1["status"], PackCreationTaskV1["status"][]> = {
        running: ["running", "paused", "completed", "stopped", "failed"],
        paused: ["running", "stopped", "failed"],
        completed: [],
        stopped: [],
        failed: [],
      };
      if (!allowed[previous.status].includes(task.status)) {
        throw new PackCreatorError("stale-identity", "The Pack task state transition is invalid.");
      }
    } else if (previous && (previous.status === "running" || previous.status === "paused")) {
      throw new PackCreatorError("stale-identity", "Stop the current Pack task before starting another.");
    }
    this.setSnapshot({ ...this.snapshot, creationTask: task });
    return this.currentSnapshot();
  }

  cancel(requestId: string): boolean {
    const active = this.activeRequest;
    if (!active || active.requestId !== requestId || this.snapshot.request?.requestId !== requestId) return false;
    active.controller.abort();
    this.activeRequest = undefined;
    this.setSnapshot({
      ...this.snapshot,
      revision: this.snapshot.revision + 1,
      request: { ...this.snapshot.request!, status: "cancelled" },
      progress: [{
        sequence: 0,
        requestId,
        stepId: null,
        status: "started",
        message: "Creating the Pack source candidate.",
      }, {
        sequence: 1,
        requestId,
        stepId: null,
        status: "cancelled",
        message: "Pack source generation was cancelled.",
      }],
    });
    return true;
  }

  updateBrief(briefValue: PackBriefV1, binding: PackWorkspaceBindingV1): PackWorkspaceSnapshotV1 {
    const brief = packBriefSchemaV1.parse(briefValue);
    if (same(binding, this.currentBinding()) &&
        JSON.stringify(brief) === JSON.stringify(this.snapshot.brief)) {
      return this.currentSnapshot();
    }
    this.assertNoOperation("Wait for the current Pack operation before editing the brief.");
    if (this.activeRequest) throw new PackCreatorError("stale-identity", "Wait for the current Pack request before editing the brief.");
    if (!same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Pack workspace changed. Reload before editing the brief.");
    }
    if (this.snapshot.selectedEvidence.some((receipt) => !brief.sourceIds.includes(receipt.sourceId))) {
      throw new PackCreatorError("stale-identity", "Remove evidence from sources outside the updated brief first.");
    }
    const previousBrief = this.snapshot.brief;
    const keepsScope = same(previousBrief.product, brief.product) &&
      previousBrief.surfaces.every((surface) => brief.surfaces.some((entry) => same(entry, surface))) &&
      previousBrief.tasks.every((task) => brief.tasks.some((entry) => same(entry, task)));
    if (this.snapshot.candidate && this.draftPackage) {
      this.draftPackage = buildDraftPackage(
        this.snapshot.candidate.output,
        this.snapshot.candidate.candidateId,
        this.snapshot.candidate.revision,
        this.evidenceMaterials,
        this.sha256,
        this.snapshot.captureSession,
      );
    }
    this.setSnapshot({
      ...this.snapshot,
      revision: this.snapshot.revision + 1,
      request: null,
      brief,
      plan: null,
      coveragePlan: keepsScope ? this.snapshot.coveragePlan ?? null : null,
      progress: [],
      build: null,
      preview: packPreviewStateSchemaV1.parse({ schemaVersion: 1, status: "not-run" }),
      findings: [],
      browser: null,
      fidelity: [],
      patternFidelity: [],
      consumerCheck: null,
    });
    return this.currentSnapshot();
  }

  updateCoveragePlan(planValue: PackCoveragePlanV1, binding: PackWorkspaceBindingV1): PackWorkspaceSnapshotV1 {
    this.assertNoOperation("Wait for the current Pack operation before updating coverage.");
    if (this.activeRequest || !same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Pack workspace changed before the coverage update.");
    }
    const coveragePlan = packCoveragePlanSchemaV1.parse(planValue);
    const requiredIds = (plan: PackCoveragePlanV1 | null | undefined) =>
      Object.values(plan?.pages ?? {}).flatMap((entry) => entry?.status === "planned" ? entry.requiredPatternIds ?? [] : []);
    const nextRequiredIds = new Set(requiredIds(coveragePlan));
    const removed = requiredIds(this.snapshot.coveragePlan).filter((id) => !nextRequiredIds.has(id));
    if (removed.length) {
      throw new PackCreatorError("required-evidence", `Keep these required screens in the plan: ${removed.join(", ")}. Change the approved scope to remove them.`);
    }
    if (!same(coveragePlan, this.snapshot.coveragePlan)) {
      this.setSnapshot({ ...this.snapshotAfterDraftRevision(), coveragePlan });
    }
    return this.currentSnapshot();
  }

  setStrictVisual(binding: PackWorkspaceBindingV1, strictVisual: boolean): PackWorkspaceSnapshotV1 {
    this.assertNoOperation("Wait for the current Pack operation before changing the visual check.");
    if (this.activeRequest || !same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Pack workspace changed before the visual check update.");
    }
    if (typeof strictVisual !== "boolean") {
      throw new PackCreatorError("schema-failure", "The visual check option must be true or false.");
    }
    if ((this.snapshot.strictVisual ?? true) === strictVisual) return this.currentSnapshot();
    const policy = packFidelityPolicyV1(strictVisual);
    const unsafeEvidencePaths = new Set([
      ...(this.snapshot.fidelity ?? []).filter((result) => !packUsesLocalTextDiagnostics(result))
        .flatMap((result) => result.evidencePaths),
      ...(this.snapshot.patternFidelity ?? []).filter((result) => !packUsesLocalPatternDiagnostics(result))
        .flatMap((result) => result.evidencePaths),
    ]);
    const fidelity = (this.snapshot.fidelity ?? []).map((result) => {
      const safe = packUsesLocalTextDiagnostics(result);
      const current = safe && result.inputKey === componentFidelityInputKey(this.snapshot, result);
      const complete = (result.differingPixelRatio !== null || packComponentTextOnlyEvidenceV1(result) ||
        result.status === "differences-found" && Boolean(result.textDifferences?.length)) &&
        result.dimensionDelta.width !== null && result.dimensionDelta.height !== null;
      const textDifferences = safe ? result.textDifferences : undefined;
      const status = current && complete
        ? componentFidelityStatus(strictVisual, { ...result, textDifferences })
        : "evidence-missing";
      const { inputKey: _inputKey, textDifferences: _differences, ...base } = result;
      return {
        ...(safe && complete ? result : { ...base, evidencePaths: [] }),
        status,
        ...(current && complete && textDifferences?.length ? {
          reason: safeTextComparisonReason({
            textDifferences,
            threshold: result.threshold,
            differingPixelRatio: result.differingPixelRatio,
          }),
        } : {}),
        ...(!current || !complete
          ? { reason: "Run a current comparison for this component." }
          : {}),
        fidelityPolicy: policy,
      };
    });
    const patternFidelity = (this.snapshot.patternFidelity ?? []).map((result) => {
      const current = packUsesLocalPatternDiagnostics(result) &&
        result.inputKey === componentFidelityInputKey(this.snapshot, result);
      const complete = result.differingPixelRatio !== null &&
        result.dimensionDelta?.width !== null && result.dimensionDelta?.width !== undefined &&
        result.dimensionDelta?.height !== null && result.dimensionDelta?.height !== undefined;
      const { inputKey: _inputKey, ...base } = result;
      return {
        ...(current && complete ? result : { ...base, structureDifferences: [], evidencePaths: [] }),
        status: current && complete ? patternFidelityStatus(strictVisual, result) : "evidence-missing",
        ...(!current || !complete ? {
          reason: "Run a current comparison for this page.",
        } : {}),
        fidelityPolicy: policy,
      };
    });
    const nextSnapshot = {
      ...this.snapshotAfterDraftRevision(),
      strictVisual,
      fidelity,
      patternFidelity,
    };
    if (this.draftPackage) {
      this.draftPackage = this.reapplyFidelityPolicy(this.draftPackage, nextSnapshot, unsafeEvidencePaths);
    }
    this.setSnapshot(nextSnapshot);
    this.validationFingerprint = null;
    return this.currentSnapshot();
  }

  private reapplyFidelityPolicy(
    current: PackDraftPackageV1,
    snapshot: PackWorkspaceSnapshotV1,
    removedEvidencePaths: ReadonlySet<string> = new Set(),
  ): PackDraftPackageV1 {
    if (!current.manifest.validation.some((record) => record.check === "fidelity")) return current;
    const prior = current.manifest.validation.find((record) => record.check === "fidelity")!;
    const manifest = structuredClone(current.manifest);
    const files = current.files.filter((file) =>
      file.path !== "checks/fidelity.json" && !removedEvidencePaths.has(file.path));
    manifest.files = manifest.files.filter((file) =>
      file.path !== "checks/fidelity.json" && !removedEvidencePaths.has(file.path));
    manifest.validation = manifest.validation.filter((record) => record.check !== "fidelity");
    const results = [
      ...(snapshot.fidelity ?? []).filter((item) => hasComponentFidelityEvidence(snapshot, item)),
      ...(snapshot.patternFidelity ?? []),
    ];
    const coverage = componentPackCoverage(snapshot);
    const missing = !results.length || coverage.fidelityMissing.length > 0;
    const blocking = results.filter((result) =>
      result.status === "differences-found" || result.status === "evidence-missing");
    const status = missing || blocking.some((result) => result.status === "evidence-missing")
      ? "blocked"
      : blocking.length ? "failing" : "passing";
    const warnings = results.filter((result) => result.status === "warning");
    const policy = packFidelityPolicyV1(snapshot.strictVisual ?? true);
    const report = addValidationReport(manifest, files, "fidelity", {
      status,
      reason: status === "passing" ? null : missing
        ? coverage.fidelityMissing[0] ?? "Run every required fidelity comparison."
        : blocking[0]?.reason ?? "Run a current comparison for every unresolved case.",
      scope: "product-capture",
      fidelityThreshold: policy.maxDifferingPixelRatio,
      fidelityPolicy: policy,
      effectiveMode: null,
      evidence: [],
      evidencePaths: prior.evidencePaths.filter((path) =>
        path !== "checks/fidelity.json" && !removedEvidencePaths.has(path) &&
        manifest.files.some((file) => file.path === path)),
      details: {
        policy,
        warnings: warnings.map((result) => ({
          ...("componentId" in result ? { componentId: result.componentId } : {
            patternId: result.patternId,
          }),
          profileId: result.profileId,
          stateId: result.stateId,
          differingPixelRatio: result.differingPixelRatio,
          dimensionDelta: result.dimensionDelta,
        })),
        cases: results,
      },
    }, this.sha256);
    manifest.validation.push(report);
    manifest.status = manifest.validation.every((record) => record.status === "passing")
      ? "executable-candidate" : "draft";
    manifest.blockedReasons = manifest.validation.flatMap((record) =>
      record.status === "passing" || !record.reason ? [] : [record.reason]);
    return finishDraftPackage(manifest, files, this.sha256);
  }

  async saveDraft(
    binding: PackWorkspaceBindingV1,
    assertOwnerCurrent?: () => void,
  ): Promise<PackSaveAcknowledgementV1> {
    this.assertNoOperation("Wait for the current Pack operation before saving.");
    if (this.activeRequest) throw new PackCreatorError("stale-identity", "Wait for the current Pack request before saving.");
    if (!same(binding, this.currentBinding())) throw new PackCreatorError("stale-identity", "The Pack candidate changed. Reload before saving.");
    const savedSnapshot = this.snapshot;
    const savedPackage = this.draftPackage;
    const savedCandidate = savedSnapshot.candidate;
    if (!savedCandidate || !savedPackage) {
      throw new PackCreatorError("persistence-failure", "There is no materialized Pack candidate to save.");
    }
    const expected = this.persisted;
    assertOwnerCurrent?.();
    const evidence = savedPackage.manifest.schemaVersion === 3 && this.workspaceSaved &&
        this.persisted.candidateHash === savedCandidate.contentHash && this.changedEvidence.size === 0
      ? []
      : await Promise.all(savedSnapshot.selectedEvidence
      .map(async (receipt) => {
        const prepared = this.availableEvidenceMaterial(receipt);
        if (prepared) {
          return { receipt, bytes: new Uint8Array(prepared.bytes), mimeType: prepared.mimeType,
            ...(prepared.licenseBytes ? { licenseBytes: new Uint8Array(prepared.licenseBytes) } : {}) };
        }
        if (savedPackage.manifest.schemaVersion === 3) return null;
        return { receipt, ...await this.dependencies.evidenceReader.read(receipt) };
      }));
    const retainedEvidence = evidence.filter((item) => item !== null);
    try {
      if (!same(binding, this.currentBinding())) {
        throw new PackCreatorError("stale-identity", "The Pack candidate changed. Reload before saving.");
      }
      assertOwnerCurrent?.();
      await this.dependencies.store.saveDraft(
        savedSnapshot, savedPackage, expected, assertOwnerCurrent, retainedEvidence);
      this.workspaceSaved = true;
      this.changedEvidence.clear();
    } finally {
      for (const item of retainedEvidence) {
        item.bytes.fill(0);
        item.licenseBytes?.fill(0);
      }
    }
    // The store wrote the files, so record them before the owner check. Otherwise every later
    // save would compare against an older revision than the one on disk.
    this.persisted = {
      workspaceRevision: savedSnapshot.revision,
      candidateId: savedCandidate.candidateId,
      candidateRevision: savedCandidate.revision,
      candidateHash: savedCandidate.contentHash,
    };
    this.persistedConsumerCheck = savedSnapshot.consumerCheck ?? null;
    this.notifyPersisted();
    assertOwnerCurrent?.();
    return packSaveAcknowledgementSchemaV1.parse({
      schemaVersion: 1,
      workspaceId: savedSnapshot.workspaceId,
      workspaceRevision: savedSnapshot.revision,
      candidateId: savedCandidate.candidateId,
      candidateRevision: savedCandidate.revision,
      candidateHash: savedCandidate.contentHash,
    });
  }

  async saveBrief(
    binding: PackWorkspaceBindingV1,
    assertOwnerCurrent?: () => void,
    directorCreation?: DirectorPackCreationBindingV1,
  ): Promise<PackSaveAcknowledgementV1> {
    if (this.snapshot.candidate) {
      return this.saveDraft(binding, assertOwnerCurrent);
    }
    if (this.workspaceSaved && !this.snapshot.candidate &&
        same(binding, this.currentBinding()) &&
        this.isPersisted()) {
      assertOwnerCurrent?.();
      return packSaveAcknowledgementSchemaV1.parse({
        schemaVersion: 1,
        workspaceId: this.snapshot.workspaceId,
        workspaceRevision: this.snapshot.revision,
        candidateId: null,
        candidateRevision: null,
        candidateHash: null,
      });
    }
    this.assertNoOperation("Wait for the current Pack operation before saving the brief.");
    if (this.activeRequest) throw new PackCreatorError("stale-identity", "Wait for Pack source generation before saving the brief.");
    if (!same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Pack workspace changed. Reload before saving the brief.");
    }
    const savedSnapshot = this.snapshot;
    const expected = this.persisted;
    assertOwnerCurrent?.();
    const evidence = await this.selectedEvidenceForSave(savedSnapshot.selectedEvidence);
    try {
      if (!same(binding, this.currentBinding())) {
        throw new PackCreatorError("stale-identity", "The Pack workspace changed. Reload before saving the brief.");
      }
      assertOwnerCurrent?.();
      await this.dependencies.store.saveBrief(
        savedSnapshot,
        expected,
        assertOwnerCurrent,
        evidence,
        directorCreation,
      );
      this.workspaceSaved = true;
      this.changedEvidence.clear();
    } finally {
      for (const item of evidence) {
        item.bytes.fill(0);
        item.licenseBytes?.fill(0);
      }
    }
    this.persisted = {
      workspaceRevision: savedSnapshot.revision,
      candidateId: null,
      candidateRevision: null,
      candidateHash: null,
    };
    this.persistedConsumerCheck = savedSnapshot.consumerCheck ?? null;
    this.notifyPersisted();
    assertOwnerCurrent?.();
    return packSaveAcknowledgementSchemaV1.parse({
      schemaVersion: 1,
      workspaceId: savedSnapshot.workspaceId,
      workspaceRevision: savedSnapshot.revision,
      candidateId: null,
      candidateRevision: null,
      candidateHash: null,
    });
  }

  async saveReference(
    referenceId: string,
    address: string,
    binding: PackWorkspaceBindingV1,
    assertOwnerCurrent?: () => void,
  ): Promise<PackWorkspaceSnapshotV1> {
    this.assertNoOperation("Wait for the current Pack operation before saving a reference.");
    if (this.activeRequest) throw new PackCreatorError("stale-identity", "Wait for Pack source generation before saving a reference.");
    if (this.savingReference) {
      throw new PackCreatorError("stale-identity", "Wait for the current reference save to finish.");
    }
    if (!same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Pack workspace changed before saving the reference.");
    }
    if (this.snapshot.brief.sourceIds.includes(referenceId)) return this.currentSnapshot();
    const candidate = this.snapshot.candidate;
    const nextDraftPackage = candidate && this.draftPackage && this.draftPackage.manifest.build.status !== "not-run"
      ? buildDraftPackage(
        candidate.output,
        candidate.candidateId,
        candidate.revision,
        this.evidenceMaterials,
        this.sha256,
        this.snapshot.captureSession,
      )
      : this.draftPackage;
    const savedSnapshot = validatePackWorkspaceSnapshot({
      ...this.snapshot,
      revision: this.snapshot.revision + 1,
      brief: packBriefSchemaV1.parse({
        ...this.snapshot.brief,
        sourceIds: [...this.snapshot.brief.sourceIds, referenceId],
      }),
      ...(candidate ? {
        request: null,
        plan: null,
        progress: [],
        build: null,
        preview: packPreviewStateSchemaV1.parse({ schemaVersion: 1, status: "not-run" }),
        findings: [],
        browser: null,
        fidelity: [],
        patternFidelity: [],
        consumerCheck: null,
      } : {}),
    }, this.sha256);
    const expected = this.persisted;
    let evidence: Array<PreparedPackEvidenceV1 & { receipt: PackEvidenceReceiptV1 }> = [];
    this.savingReference = true;
    try {
      const skipExistingDraftEvidence = Boolean(
        candidate &&
        nextDraftPackage?.manifest.schemaVersion === 3 &&
        this.workspaceSaved &&
        this.persisted.candidateHash === candidate.contentHash &&
        this.changedEvidence.size === 0,
      );
      evidence = skipExistingDraftEvidence
        ? []
        : await this.selectedEvidenceForSave(savedSnapshot.selectedEvidence);
      if (!same(binding, this.currentBinding())) {
        throw new PackCreatorError("stale-identity", "The Pack workspace changed before saving the reference.");
      }
      assertOwnerCurrent?.();
      await this.dependencies.store.saveReferenceAndBrief(
        savedSnapshot,
        referenceId,
        address,
        expected,
        assertOwnerCurrent,
        evidence,
        nextDraftPackage,
      );
      this.workspaceSaved = true;
      this.changedEvidence.clear();
      assertOwnerCurrent?.();
      if (candidate && nextDraftPackage) this.draftPackage = nextDraftPackage;
      this.persisted = {
        workspaceRevision: savedSnapshot.revision,
        candidateId: candidate?.candidateId ?? null,
        candidateRevision: candidate?.revision ?? null,
        candidateHash: candidate?.contentHash ?? null,
      };
      this.persistedConsumerCheck = savedSnapshot.consumerCheck ?? null;
      this.setSnapshot(savedSnapshot);
      this.notifyPersisted();
      return this.currentSnapshot();
    } finally {
      for (const item of evidence) {
        item.bytes.fill(0);
        item.licenseBytes?.fill(0);
      }
      this.savingReference = false;
    }
  }

  selectEvidence(
    receiptsValue: readonly PackEvidenceReceiptV1[],
    binding: PackWorkspaceBindingV1,
  ): PackWorkspaceSnapshotV1 {
    this.assertNoOperation("Wait for the current Pack operation before selecting evidence.");
    if (this.activeRequest) throw new PackCreatorError("stale-identity", "Wait for candidate generation before changing evidence.");
    if (!same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Pack workspace changed. Reload before selecting evidence.");
    }
    const session = this.snapshot.captureSession;
    const receipts = receiptsValue.map((value) => {
      const receipt = packEvidenceReceiptSchemaV1.parse(value);
      const previous = this.snapshot.selectedEvidence.find((item) => item.evidenceId === receipt.evidenceId);
      delete receipt.captureIdentity;
      if (session?.frozen && previous?.captureIdentity && same(receipt, { ...previous, captureIdentity: undefined })) {
        receipt.captureIdentity = previous.captureIdentity;
      }
      return receipt;
    });
    const ids = receipts.map((receipt) => receipt.evidenceId);
    if (new Set(ids).size !== ids.length ||
        receipts.some((receipt) => !this.snapshot.brief.sourceIds.includes(receipt.sourceId))) {
      throw new PackCreatorError("required-evidence", "Selected Pack evidence must be unique and belong to the current brief.");
    }
    if (this.snapshot.candidate) {
      const requiredIds = this.snapshot.candidate.output.selectedEvidenceIds;
      if (requiredIds.some((id) => !ids.includes(id))) {
        throw new PackCreatorError(
          "required-evidence",
          "Evidence used by the current candidate must stay selected until a replacement candidate is saved.",
        );
      }
    }
    this.validateEvidenceSelection(receipts);
    for (const receipt of receipts) {
      if (!this.snapshot.selectedEvidence.some((item) => item.evidenceId === receipt.evidenceId &&
          JSON.stringify(item) === JSON.stringify(receipt))) {
        this.changedEvidence.add(receipt.evidenceId);
      }
      if (!this.evidenceMaterials.has(receipt.evidenceId)) {
        this.evidenceMaterials.set(receipt.evidenceId, evidenceMaterial(receipt));
      }
    }
    const candidate = this.snapshot.candidate;
    const nextInputs = { ...this.snapshot, selectedEvidence: receipts };
    const fidelity = (this.snapshot.fidelity ?? []).flatMap((item) => {
      const normalized = normalizeFidelityResult(this.snapshot, item);
      return ids.includes(item.evidenceId) && normalized &&
        normalized.inputKey === componentFidelityInputKey(nextInputs, item) ? [normalized] : [];
    });
    const patternFidelity = (this.snapshot.patternFidelity ?? []).flatMap((item) => {
      const normalized = normalizeFidelityResult(this.snapshot, item);
      return ids.includes(item.evidenceId) && normalized &&
        normalized.inputKey === componentFidelityInputKey(nextInputs, item) ? [normalized] : [];
    });
    // A new selection clears the build, so the materialized package must drop its build too.
    if (candidate && this.draftPackage && this.draftPackage.manifest.build.status !== "not-run") {
      const next = buildDraftPackage(
        candidate.output,
        candidate.candidateId,
        candidate.revision,
        this.evidenceMaterials,
        this.sha256,
        this.snapshot.captureSession,
      );
      this.draftPackage = retainFidelityEvidence(this.draftPackage, next, [...fidelity, ...patternFidelity], this.sha256);
    } else if (candidate && this.draftPackage) {
      const manifest = this.draftPackage.manifest;
      const update = <T extends CaptureReference>(receipt: T): T => {
        const selected = receipts.find((item) => item.evidenceId === receipt.evidenceId);
        if (!selected) return receipt;
        return receipt.schemaVersion === 3
          ? { ...receipt, ...(selected.captureIdentity ? { captureIdentity: selected.captureIdentity } : {}) }
          : { ...receipt, ...selected, schemaVersion: 1 } as T;
      };
      this.draftPackage = finishDraftPackage(
        updateCaptureReferences(manifest, update, session, this.sha256), this.draftPackage.files, this.sha256,
      );
    }
    this.setSnapshot({
      ...this.snapshot,
      revision: this.snapshot.revision + 1,
      selectedEvidence: receipts,
      request: null,
      plan: null,
      progress: [],
      build: null,
      preview: packPreviewStateSchemaV1.parse({ schemaVersion: 1, status: "not-run" }),
      findings: [],
      browser: null,
      fidelity,
      patternFidelity,
      consumerCheck: null,
    });
    if (this.snapshot.candidate) this.reconcileCaptureLinks();
    return this.currentSnapshot();
  }

  reconcileCaptureLinks(): boolean {
    const candidate = this.snapshot.candidate;
    if (!candidate || candidate.output.findings.some((item) => item.severity === "error" && item.code !== "required-evidence")) return false;
    const failed = incompleteCaptureIds(this.snapshot);
    const selected = new Set(candidate.output.selectedEvidenceIds);
    const missing = this.snapshot.selectedEvidence.some((receipt) => {
      if (failed.has(receipt.evidenceId)) return selected.has(receipt.evidenceId);
      if (receipt.representation !== "screenshot") return false;
      if (selected.has(receipt.evidenceId) && receipt.provenance?.kind === "public-web" &&
          componentCaptureGroup(this.snapshot.selectedEvidence, receipt)?.some((item) => !selected.has(item.evidenceId))) return true;
      const link = componentCaptureLink(this.snapshot, receipt.evidenceId);
      return link && link.receipts.some((item) => !link.component.evidenceIds.includes(item.evidenceId));
    });
    if (!missing) return false;
    this.replaceCandidate(candidate.output, this.currentBinding());
    return true;
  }

  private validateEvidenceSelection(selectedEvidence: PackEvidenceReceiptV1[]): void {
    const proposed = validatePackWorkspaceSnapshot({ ...this.snapshot, selectedEvidence }, this.sha256);
    const output = proposed.candidate?.output;
    if (output && !output.findings.some((item) => item.severity === "error" && item.code !== "required-evidence")) {
      const excluded = incompleteCaptureIds(proposed);
      for (const item of selectedEvidence) {
        if (item.review === "rejected") excluded.add(item.evidenceId);
      }
      for (const item of this.evidenceMaterials.values()) {
        if (item.receipt.review === "rejected") excluded.add(item.receipt.evidenceId);
      }
      linkCaptureComponents(proposed, stripEvidenceFromCandidateOutput(output, excluded), excluded);
    }
  }

  replaceCandidate(
    value: unknown,
    binding: PackWorkspaceBindingV1,
  ): PackWorkspaceSnapshotV1 {
    this.assertNoOperation("Wait for the current Pack operation before editing.");
    if (this.activeRequest) throw new PackCreatorError("stale-identity", "Wait for the current Pack request before editing.");
    if (!same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Pack candidate changed. Reload before editing.");
    }
    const availableEvidence = [...new Set([...this.evidenceMaterials.keys(),
      ...this.snapshot.selectedEvidence.map((receipt) => receipt.evidenceId)])];
    const availableAssets = [...this.evidenceMaterials.values()]
      .filter((item) => item.receipt.assetId !== null && item.receipt.supplyPurposes.includes("pack-asset"))
      .map((item) => item.receipt.assetId!);
    const availableAssetSet = new Set(availableAssets);
    const candidateInput = value && typeof value === "object" && !Array.isArray(value)
      ? (() => {
          const raw = value as Record<string, unknown>;
          const rawAssetIds = Array.isArray(raw.selectedAssetIds) ? raw.selectedAssetIds : [];
          const rawEvidenceIds = Array.isArray(raw.selectedEvidenceIds) ? raw.selectedEvidenceIds : [];
          const rawComponents = Array.isArray(raw.components) ? raw.components : [];
          const inferredAssets = new Set(rawAssetIds.filter((id): id is string => typeof id === "string"));
          for (const comp of rawComponents) {
            if (!comp || typeof comp !== "object") continue;
            const compAssets = (comp as { assetIds?: unknown }).assetIds;
            if (!Array.isArray(compAssets)) continue;
            for (const assetId of compAssets) {
              if (typeof assetId === "string" && availableAssetSet.has(assetId)) inferredAssets.add(assetId);
            }
          }
          const inferredEvidence = new Set(rawEvidenceIds.filter((id): id is string => typeof id === "string"));
          for (const item of this.evidenceMaterials.values()) {
            if (item.receipt.assetId !== null &&
                item.receipt.supplyPurposes.includes("pack-asset") &&
                inferredAssets.has(item.receipt.assetId)) {
              inferredEvidence.add(item.receipt.evidenceId);
            }
          }
          return {
            ...raw,
            selectedAssetIds: [...inferredAssets],
            selectedEvidenceIds: [...inferredEvidence],
          };
        })()
      : value;
    const excludedEvidenceIds = new Set([
      ...incompleteCaptureIds(this.snapshot),
      ...this.snapshot.selectedEvidence.filter((item) => item.review === "rejected").map((item) => item.evidenceId),
      ...[...this.evidenceMaterials.values()].filter((item) => item.receipt.review === "rejected")
        .map((item) => item.receipt.evidenceId),
    ]);
    const parsed = packCandidateOutputSchemaV1.safeParse(candidateInput);
    const cleanedOutput = validatePackCandidateOutput(parsed.success
      ? stripEvidenceFromCandidateOutput(parsed.data, excludedEvidenceIds)
      : candidateInput, {
      evidenceIds: availableEvidence,
      assetIds: availableAssets,
    });
    const selectedReceipts = this.snapshot.selectedEvidence;
    const linkedComponents = linkCaptureComponents(this.snapshot, cleanedOutput, excludedEvidenceIds);
    const linkedEvidenceIds = new Set(linkedComponents.flatMap((component) => component.evidenceIds));
    for (const shot of selectedReceipts) {
      if (shot.representation !== "screenshot" || shot.provenance?.kind !== "public-web" ||
          !cleanedOutput.selectedEvidenceIds.includes(shot.evidenceId)) continue;
      for (const item of componentCaptureGroup(selectedReceipts, shot) ?? []) linkedEvidenceIds.add(item.evidenceId);
    }
    const linkedAssetIds = new Set([
      ...cleanedOutput.selectedAssetIds,
      ...linkedComponents.flatMap((component) => component.assetIds.filter((id) => availableAssetSet.has(id))),
    ]);
    for (const item of this.evidenceMaterials.values()) {
      if (item.receipt.review === "rejected") continue;
      if (item.receipt.assetId !== null &&
          item.receipt.supplyPurposes.includes("pack-asset") &&
          linkedAssetIds.has(item.receipt.assetId)) {
        linkedEvidenceIds.add(item.receipt.evidenceId);
      }
    }
    const output = validatePackCandidateOutput({
      ...cleanedOutput,
      files: redactCandidateDesignFiles(cleanedOutput.files),
      components: linkedComponents,
      selectedEvidenceIds: [...new Set([...cleanedOutput.selectedEvidenceIds, ...linkedEvidenceIds])],
      selectedAssetIds: [...linkedAssetIds],
      findings: cleanedOutput.findings.filter((item) => item.code !== "required-evidence" ||
        (item.componentId === null
          ? linkedComponents.some((component) => component.evidenceIds.length === 0)
          : !linkedComponents.some((component) =>
            component.componentId === item.componentId && component.evidenceIds.length > 0))),
    }, {
      evidenceIds: availableEvidence,
      assetIds: availableAssets,
    });
    if (output.findings.some((item) => item.severity === "error")) {
      throw new PackCreatorError("model-failure", "A candidate with blocking findings cannot be saved.");
    }
    if (!same(output.identity.product, this.snapshot.brief.product) ||
        !same(output.compatibility, this.snapshot.brief.requestedCompatibility)) {
      throw new PackCreatorError("schema-failure", "The candidate changed the selected product or compatibility.");
    }
    const candidateId = this.snapshot.candidate?.candidateId ?? makeId("candidate");
    const candidateRevision = (this.snapshot.candidate?.revision ?? -1) + 1;
    const contentHash = computePackCandidateHash(output, this.sha256);
    const priorSnapshot = this.snapshot;
    const draftPackage = buildDraftPackage(
      output,
      candidateId,
      candidateRevision,
      this.evidenceMaterials,
      this.sha256,
      this.snapshot.captureSession,
    );
    const nextBase = {
      ...this.snapshot,
      revision: this.snapshot.revision + 1,
      candidate: { candidateId, revision: candidateRevision, contentHash, output },
    };
    const fidelity = (priorSnapshot.fidelity ?? []).filter((result) =>
      (normalizeFidelityResult(priorSnapshot, result)?.inputKey ?? null) === componentFidelityInputKey(nextBase, result))
      .map((result) => ({ ...result, inputKey: componentFidelityInputKey(nextBase, result) }));
    const patternFidelity = (priorSnapshot.patternFidelity ?? []).filter((result) =>
      (normalizeFidelityResult(priorSnapshot, result)?.inputKey ?? null) === componentFidelityInputKey(nextBase, result))
      .map((result) => ({ ...result, inputKey: componentFidelityInputKey(nextBase, result) }));
    const priorDraft = this.draftPackage;
    const nextDraft = retainFidelityEvidence(
      this.draftPackage, draftPackage, [...fidelity, ...patternFidelity], this.sha256,
    );
    this.publishDraftAndSnapshot(nextDraft, {
      ...this.snapshot,
      revision: nextBase.revision,
      candidate: nextBase.candidate,
      build: null,
      preview: packPreviewStateSchemaV1.parse({ schemaVersion: 1, status: "not-run" }),
      findings: output.findings,
      fidelity: retainedFidelityResults(priorDraft, nextDraft, fidelity),
      patternFidelity: retainedFidelityResults(priorDraft, nextDraft, patternFidelity),
      consumerCheck: this.snapshot.consumerCheck ?? null,
    });
    return this.currentSnapshot();
  }

  async build(
    binding: PackWorkspaceBindingV1,
    externalSignal?: AbortSignal,
    onToolStatus?: PackChatToolWorkerStatusListenerV1,
    onExecutionStarted?: () => void,
  ): Promise<PackWorkspaceSnapshotV1> {
    this.assertNoOperation("Wait for the current Pack operation before building.");
    if (!same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Pack candidate changed. Reload before building.");
    }
    if (this.activeRequest) throw new PackCreatorError("stale-identity", "Wait for Pack source generation before building.");
    if (this.activeBuild) throw new PackCreatorError("stale-identity", "A Pack build is already running.");
    const candidate = this.snapshot.candidate;
    const draftPackage = this.draftPackage;
    if (!candidate || !draftPackage) {
      throw new PackCreatorError("build-failure", "A materialized Pack candidate is required before build.");
    }
    if (!this.dependencies.builder) {
      throw new PackCreatorError("build-failure", "The Pack compiler is not available in this app build.");
    }
    if (draftPackage.manifest.dependencies.length &&
        !this.dependencies.library?.materializeComponentPackDependencies) {
      throw new PackCreatorError("build-failure", "The local Pack library is required to resolve dependency pins.");
    }
    const active: ActiveBuild = {
      controller: new AbortController(),
      workspaceId: this.snapshot.workspaceId,
      workspaceRevision: this.snapshot.revision,
      candidateId: candidate.candidateId,
      candidateRevision: candidate.revision,
      candidateHash: candidate.contentHash,
    };
    this.activeBuild = active;
    const cancelExternal = () => active.controller.abort();
    externalSignal?.addEventListener("abort", cancelExternal, { once: true });
    if (externalSignal?.aborted) active.controller.abort();
    try {
      const currentDraft = this.draftPackage;
      if (!currentDraft) throw new PackCreatorError("build-failure", "The Pack package is unavailable.");
      const materialized = currentDraft.manifest.dependencies.length
        ? await this.dependencies.library!.materializeComponentPackDependencies!(currentDraft)
        : currentDraft;
      const outcome = await this.dependencies.builder.build(
        this.currentSnapshot(),
        materialized,
        active.controller.signal,
        onToolStatus,
        onExecutionStarted,
      );
      if (materialized.manifest.dependencies.length &&
          outcome.draftPackage.manifest.bundledDependencyIcons.length !==
            materialized.manifest.bundledDependencyIcons.length) {
        throw new PackCreatorError("build-failure", "The Pack build changed the dependency icon inventory.");
      }
      if (!this.isCurrentBuild(active) &&
          (this.activeBuild !== active || !active.controller.signal.aborted || outcome.result.status !== "cancelled" ||
            !this.isCurrentBuildOwner(active))) {
        return this.currentSnapshot();
      }
      const priorDraft = this.draftPackage;
      const nextDraft = retainFidelityEvidence(
        this.draftPackage, outcome.draftPackage,
        [...(this.snapshot.fidelity ?? []), ...(this.snapshot.patternFidelity ?? [])], this.sha256,
      );
      const retained = retainedFidelityResults(priorDraft, nextDraft,
        [...(this.snapshot.fidelity ?? []), ...(this.snapshot.patternFidelity ?? [])]);
      const priorFindings = this.snapshot.findings.filter((item) => item.code !== "build-failure");
      this.publishDraftAndSnapshot(nextDraft, {
        ...this.snapshot,
        revision: this.snapshot.revision + 1,
        build: outcome.result,
        preview: packPreviewStateSchemaV1.parse({ schemaVersion: 1, status: "not-run" }),
        fidelity: retained.filter((result): result is PackComponentFidelityResultV1 => "componentId" in result),
        patternFidelity: retained.filter((result): result is PackPatternFidelityResultV1 => "patternId" in result),
        consumerCheck: this.snapshot.consumerCheck ?? null,
        findings: outcome.result.status === "succeeded"
          ? priorFindings
          : [...priorFindings, finding("build-failure", outcome.result.reason)].slice(-packLimitsV1.diagnostics),
      });
      return this.currentSnapshot();
    } finally {
      externalSignal?.removeEventListener("abort", cancelExternal);
      if (this.activeBuild === active) this.activeBuild = undefined;
    }
  }

  async buildForComponentAgent(
    binding: PackWorkspaceBindingV1,
    previewOnly: boolean,
    signal?: AbortSignal,
    onToolStatus?: PackChatToolWorkerStatusListenerV1,
    onExecutionStarted?: () => void,
    options?: { deferConsumerCheck?: boolean; modelId?: string },
  ): Promise<PackWorkspaceSnapshotV1> {
    if (signal?.aborted || !same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Component Pack build stopped or the workspace changed.");
    }
    if (previewOnly) {
      // Preview builds let the agent compare each component as it captures it.
      // Only the completing build checks full coverage.
      if (!this.snapshot.coveragePlan) {
        throw new PackCreatorError("required-evidence", "Save a Component Pack coverage plan first.");
      }
      if (!this.snapshot.candidate?.output.components.length) {
        throw new PackCreatorError("required-evidence",
          "Save at least one reusable component before you build a preview.");
      }
    } else {
      const coverage = componentPackCoverage(this.snapshot);
      const gaps = [...coverage.blockers, ...coverage.fidelityMissing];
      if (gaps.length) throw new PackCreatorError("required-evidence", componentCoverageMessage(gaps));
      if (this.snapshot.build?.status === "succeeded" && !options?.deferConsumerCheck) {
        if (!options?.modelId) {
          throw new PackCreatorError(
            "model-failure",
            "Select an available model before the consumer smoke test.",
          );
        }
        await this.requireConsumerCheck(binding, options.modelId, signal);
      }
    }
    // Exact comparison results are reusable across builds when their inputs did not change.
    if (this.snapshot.build?.status === "succeeded") return this.currentSnapshot();
    if (!previewOnly) {
      throw new PackCreatorError("build-failure", "Build the isolated preview and compare its fidelity before completing the Pack.");
    }
    return this.build(binding, signal, onToolStatus, onExecutionStarted);
  }

  cancelBuild(): void {
    const active = this.activeBuild;
    this.consumerCheck?.stop();
    if (!active) return;
    this.activeBuild = undefined;
    active.controller.abort();
  }

  cancelBuildForBinding(binding: PackWorkspaceBindingV1): void {
    if (!same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Pack build changed before cancellation.");
    }
    const active = this.activeBuild;
    this.consumerCheck?.stop();
    if (!active) return;
    if (!this.isCurrentBuildOwner(active)) {
      throw new PackCreatorError("stale-identity", "The Pack build belongs to an older candidate.");
    }
    active.controller.abort();
  }

  async validateCandidate(
    binding: PackWorkspaceBindingV1,
    externalSignal?: AbortSignal,
  ): Promise<PackWorkspaceSnapshotV1> {
    this.assertNoOperation("Wait for the current Pack operation before validating the candidate.");
    if (!same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Pack candidate changed before validation.");
    }

    if (!this.snapshot.candidate || !this.draftPackage) {
      throw new PackCreatorError("required-evidence", "Create and save a materialized Pack candidate before validation.");
    }
    this.reconcileCaptureLinks();
    this.freezeCaptureIdentity();
    const candidate = this.snapshot.candidate!;
    const current = this.draftPackage!;
    const active: ActiveValidation = {
      controller: new AbortController(),
      workspaceId: this.snapshot.workspaceId,
      workspaceRevision: this.snapshot.revision,
      candidateId: candidate.candidateId,
      candidateRevision: candidate.revision,
      candidateHash: candidate.contentHash,
    };
    this.activeValidation = active;
    const abort = () => active.controller.abort();
    externalSignal?.addEventListener("abort", abort, { once: true });
    if (externalSignal?.aborted) active.controller.abort();
    try {
      const currentFingerprint = this.sha256(new TextEncoder().encode(JSON.stringify([
        current.manifestYaml,
        current.files.map((file) => [file.path, this.sha256(file.bytes)]),
        (this.snapshot.fidelity ?? []).map((item) => item.inputKey),
        (this.snapshot.patternFidelity ?? []).map((item) => item.inputKey),
      ])));
      const bindingFingerprint = JSON.stringify(this.currentBinding());
      if (this.validationFingerprint === currentFingerprint &&
          this.lastValidationBinding === bindingFingerprint) return this.currentSnapshot();
      const priorFidelity = current.manifest.validation.find((record) =>
        record.check === "fidelity");
      const retainedFidelity = (this.snapshot.fidelity ?? []).filter((result) =>
        result.inputKey === componentFidelityInputKey(this.snapshot, result))
        .map((result) => ({ ...result, evidencePaths: currentFidelityEvidencePaths(current, result) }));
      const retainedPatternFidelity = (this.snapshot.patternFidelity ?? []).filter((result) =>
        result.inputKey === componentFidelityInputKey(this.snapshot, result))
        .map((result) => ({ ...result, evidencePaths: currentFidelityEvidencePaths(current, result) }));
      const retainedFidelityEvidencePaths = [...new Set([
        ...retainedFidelity.flatMap((result) => result.evidencePaths),
        ...retainedPatternFidelity.flatMap((result) => result.evidencePaths),
      ])];
      const reusableFidelityEvidencePaths = new Set([
        ...retainedFidelityEvidencePaths,
        "checks/fidelity.json",
      ]);
      const files = current.files.filter((file) => !file.path.startsWith("checks/"));
      const manifest = structuredClone(current.manifest);
      manifest.status = "draft";
      manifest.blockedReasons = ["Candidate validation is in progress."];
      manifest.files = manifest.files.filter((file) => !file.path.startsWith("checks/"));
      manifest.validation = manifest.validation.filter((record) => record.check !== "rights").map((record) => ({
        ...record,
        status: record.check === "schema" ? "passing" as const : "not-run" as const,
        evidencePaths: [],
        reason: record.check === "schema" ? null : "This check has not run.",
      }));
      const inputHashes = computePackValidationInputHashesV1(manifest, this.sha256);
      manifest.validation = manifest.validation.map((record) => ({ ...record, inputHashes }));
      const canReuseFidelity = priorFidelity?.status === "passing" &&
        sameValidationInputHashes(priorFidelity.inputHashes, inputHashes) &&
        retainedFidelity.length === (this.snapshot.fidelity?.length ?? 0) &&
        retainedFidelity.every((result) => result.status !== "matched" || result.differingPixelRatio !== null ||
          packComponentTextOnlyEvidenceV1(result) && !result.textDifferences?.length) &&
        retainedPatternFidelity.length === (this.snapshot.patternFidelity?.length ?? 0) &&
        priorFidelity.evidencePaths.length === reusableFidelityEvidencePaths.size &&
        priorFidelity.evidencePaths.every((path) => reusableFidelityEvidencePaths.has(path));
      fidelityEvidenceFiles(current, canReuseFidelity ? reusableFidelityEvidencePaths
        : retainedFidelityEvidencePaths.filter((path) => path !== "checks/fidelity.json"), this.sha256);
      if (canReuseFidelity) {
        for (const file of current.files) {
          if (reusableFidelityEvidencePaths.has(file.path)) {
            files.push({ ...file, bytes: new Uint8Array(file.bytes) });
          }
        }
        for (const path of reusableFidelityEvidencePaths) {
          const record = current.manifest.files.find((item) => item.path === path);
          if (record) manifest.files.push({ ...record });
        }
      } else {
        for (const path of retainedFidelityEvidencePaths) {
          if (path === "checks/fidelity.json") continue;
          const file = current.files.find((item) => item.path === path);
          const record = current.manifest.files.find((item) => item.path === path);
          if (file && record) {
            files.push({ ...file, bytes: new Uint8Array(file.bytes) });
            manifest.files.push({ ...record });
          }
        }
      }
      manifest.files = [...new Map(manifest.files.map((record) => [record.path, record])).values()];
      const outcomes = new Map<string, ProducedAcceptanceCheckV1>();
      const builtPaths = manifest.build.status === "succeeded"
        ? manifest.build.outputs.map((output) => output.path)
        : [];
      const references = manifest.references;
      const referencePaths = references.flatMap((receipt) =>
        "filePath" in receipt ? [receipt.filePath] : []);
      const schemaReason = (() => {
        try {
          validatePackManifestForFormat(manifest, this.sha256);
          validatePackCandidateOutput(candidate.output, {
            evidenceIds: references.map((receipt) => receipt.evidenceId),
            assetIds: manifest.assets.map((asset) => asset.assetId),
          });
          return null;
        } catch (error) {
          return error instanceof Error ? error.message : "The Pack schema check failed.";
        }
      })();
      outcomes.set("schema", {
        status: schemaReason ? "failing" : "passing",
        reason: schemaReason,
        scope: "offline",
        fidelityThreshold: null,
        effectiveMode: null,
        evidence: [],
        evidencePaths: [],
        details: { candidateHash: candidate.contentHash },
      });
      const buildPassing = manifest.build.status === "succeeded" &&
        manifest.build.binding.candidateHash === candidate.contentHash &&
        manifest.build.outputs.every((output) => files.some((file) =>
          file.path === output.path && this.sha256(file.bytes) === output.sha256));
      const buildReason = manifest.build.status === "succeeded"
        ? "The current Pack build output does not match the candidate."
        : manifest.build.reason;
      outcomes.set("build", {
        status: buildPassing ? "passing"
          : manifest.build.status === "failed" || manifest.build.status === "timed-out" ? "failing" : "blocked",
        reason: buildPassing ? null : buildReason,
        scope: "offline",
        fidelityThreshold: null,
        effectiveMode: null,
        evidence: [],
        evidencePaths: builtPaths,
        details: { buildHash: manifest.build.status === "succeeded" ? manifest.build.buildHash : null },
      });
      const controls = runPackControlChecksV1(manifest.components);
      const controlsReason = controls.reason;
      outcomes.set("controls", {
        status: controls.status === "failing" ? "failing" : buildPassing ? "passing" : "blocked",
        reason: controlsReason ?? (buildPassing ? null : "Build the current Pack candidate before running its controls."),
        scope: "offline",
        fidelityThreshold: null,
        effectiveMode: null,
        evidence: [jsonEvidence("control-results", controls.results)],
        evidencePaths: builtPaths,
        details: { controlCount: controls.results.length, controls: controls.results },
      });
      const profileIds = manifest.compatibility.renderProfiles.map((profile) => profile.profileId);
      const captureProfileIds = new Set(references.filter((receipt) =>
        receipt.representation === "screenshot" && receipt.renderProfile !== null &&
        isAcceptedPackEvidenceReview(receipt) && receipt.provenance?.kind === "public-web")
        .map((receipt) => receipt.renderProfile!.profileId));
      const evidenceGaps = packEvidenceGapsV1(manifest);
      const evidenceReason = evidenceGaps[0] ?? null;
      outcomes.set("evidence", {
        status: evidenceReason ? "blocked" : "passing",
        reason: evidenceReason,
        scope: "offline",
        fidelityThreshold: null,
        effectiveMode: null,
        evidence: [],
        evidencePaths: referencePaths,
        details: { productBuild: manifest.productBuild, profileIds, capturedProfileIds: [...captureProfileIds] },
      });
      for (const check of ["fidelity", "isolation"] as const) {
        if (check === "fidelity" && canReuseFidelity) {
          continue;
        }
        const runner = this.dependencies.acceptanceChecks?.[check === "fidelity" ? "runFidelity" : "runIsolation"];
        if (!runner) {
          outcomes.set(check, {
            status: "blocked",
            reason: check === "fidelity"
              ? "No product-capture fidelity runner is available. Add a real comparison runner and an approved threshold for each surface."
              : "No native isolation acceptance runner is available. Add a packaged-runtime test that records split-sandboxed mode.",
            scope: check === "fidelity" ? "product-capture" : "native",
            fidelityThreshold: null,
            effectiveMode: null,
            evidence: [],
            evidencePaths: check === "fidelity"
              ? [...referencePaths, ...retainedFidelityEvidencePaths.filter((path) =>
                path !== "checks/fidelity.json")]
              : builtPaths,
            details: {},
          });
          continue;
        }
        const result = await runner(current, active.controller.signal);
        if (!this.isCurrentValidation(active)) return this.currentSnapshot();
        const outputEvidence = Array.isArray(result.evidence) ? result.evidence : [];
        let status = result.status;
        let reason = status === "passing" ? null : result.reason || `The ${check} check did not pass.`;
        let threshold = check === "fidelity" && Number.isFinite(result.fidelityThreshold)
          ? result.fidelityThreshold! : null;
        let effectiveMode = check === "isolation" ? result.effectiveMode ?? null : null;
        const details = { ...(result.details ?? {}) };
        if (check === "fidelity") {
          details.profileIds = result.profileIds ?? [];
          const requiredImages = profileIds.length * 2;
          if (status === "passing" &&
              (!result.profileIds || !same([...result.profileIds].sort(), [...profileIds].sort()) ||
               threshold === null || outputEvidence.filter((item) => item.mime === "image/png").length < requiredImages)) {
            status = "blocked";
            reason = "The fidelity runner must return current image comparisons and an approved threshold for every supported profile.";
            threshold = null;
          }
        } else if (status === "passing" &&
            (effectiveMode !== "split-sandboxed" || !outputEvidence.length)) {
          status = "blocked";
          reason = "The isolation runner must return native evidence from split-sandboxed mode.";
          effectiveMode = null;
        }
        outcomes.set(check, {
          status,
          reason,
          scope: check === "fidelity" ? "product-capture" : "native",
          fidelityThreshold: threshold,
          effectiveMode,
          evidence: outputEvidence,
          evidencePaths: check === "fidelity"
            ? [...referencePaths, ...retainedFidelityEvidencePaths.filter((path) =>
              path !== "checks/fidelity.json")]
            : builtPaths,
          details,
        });
      }
      if (!this.isCurrentValidation(active)) return this.currentSnapshot();
      const validation = manifest.validation.map((record) => {
        if (record.check === "fidelity" && canReuseFidelity) return { ...priorFidelity };
        return addValidationReport(manifest, files, record.check, outcomes.get(record.check)!, this.sha256);
      });
      const allPassing = validation.every((record) => record.status === "passing");
      manifest.validation = validation;
      manifest.status = allPassing ? "executable-candidate" : "draft";
      manifest.blockedReasons = validation.flatMap((record) =>
        record.status === "passing" || !record.reason ? [] : [record.reason]);
      const draftPackage = finishDraftPackage(manifest, files, this.sha256);
      const unchanged = draftPackage.manifestYaml === current.manifestYaml &&
        same(draftPackage.files.map((file) => [file.path, this.sha256(file.bytes)]),
          current.files.map((file) => [file.path, this.sha256(file.bytes)])) &&
        same(this.snapshot.fidelity ?? [], retainedFidelity) &&
        same(this.snapshot.patternFidelity ?? [], retainedPatternFidelity);
      if (unchanged) return this.currentSnapshot();
      const nextSnapshot = this.snapshotAfterDraftRevision();
      const validatedSnapshot = validatePackWorkspaceSnapshot({
        ...nextSnapshot,
        fidelity: retainedFidelity,
        patternFidelity: retainedPatternFidelity,
      }, this.sha256);
      this.publishDraftAndSnapshot(draftPackage, {
        ...validatedSnapshot,
        fidelity: validatedSnapshot.fidelity?.map((result) => ({
          ...result,
          inputKey: componentFidelityInputKey(validatedSnapshot, result),
        })),
        patternFidelity: validatedSnapshot.patternFidelity?.map((result) => ({
          ...result,
          inputKey: componentFidelityInputKey(validatedSnapshot, result),
        })),
      });
      this.validationFingerprint = this.sha256(new TextEncoder().encode(JSON.stringify([
        draftPackage.manifestYaml,
        draftPackage.files.map((file) => [file.path, this.sha256(file.bytes)]),
        (this.snapshot.fidelity ?? []).map((item) => item.inputKey),
        (this.snapshot.patternFidelity ?? []).map((item) => item.inputKey),
      ])));
      this.lastValidationBinding = JSON.stringify(this.currentBinding());
      return this.currentSnapshot();
    } finally {
      externalSignal?.removeEventListener("abort", abort);
      if (this.activeValidation === active) this.activeValidation = undefined;
    }
  }

  async recordFidelityComparison(
    binding: PackWorkspaceBindingV1,
    input: PackFidelityComparisonInputV1,
  ): Promise<PackWorkspaceSnapshotV1> {
    if (!same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Pack candidate changed before fidelity comparison.");
    }
    const current = this.draftPackage;
    const candidate = this.snapshot.candidate;
    if (!current || !candidate) {
      throw new PackCreatorError("required-evidence", "Build a Pack candidate before fidelity comparison.");
    }
    const component = candidate.output.components.find((item) => item.componentId === input.componentId);
    if (!component || !component.evidenceIds.includes(input.evidenceId)) {
      throw new PackCreatorError("required-evidence", "The comparison evidence is not linked to this component.");
    }
    const profile = candidate.output.compatibility.renderProfiles.find((item) => item.profileId === input.profileId);
    if (!profile) {
      throw new PackCreatorError("required-evidence", "The comparison profile is not declared by the Pack.");
    }
    if (!component.supportedStates.some((state) => state.stateId === input.stateId)) {
      throw new PackCreatorError("required-evidence", "The comparison state is not declared by the component.");
    }
    if (!packUsesLocalTextDiagnostics(input.comparison)) {
      throw new PackCreatorError("required-evidence",
        "Run a new comparison. The saved text differences contain source or replay values.");
    }
    const receipt = current.manifest.references.find((item) => item.evidenceId === input.evidenceId);
    if (!isComponentFidelityEvidence(receipt, input, profile)) {
      throw new PackCreatorError("required-evidence", componentFidelityCaptureAction(input));
    }
    if (!(input.previewPng instanceof Uint8Array) || !input.previewPng.byteLength ||
        input.previewPng.byteLength > componentCaptureLimits.pngBytes) {
      throw new PackCreatorError("required-evidence", "The isolated preview screenshot is invalid.");
    }
    const fidelityPolicy = packFidelityPolicyV1(this.snapshot.strictVisual ?? true);
    const resultStatus = componentFidelityStatus(fidelityPolicy.strictVisual, {
      status: input.comparison.status,
      differingPixelRatio: input.comparison.differingPixelRatio,
      dimensionDelta: input.comparison.dimensionDelta,
      comparedPixels: input.comparison.comparedPixels,
      differingPixels: input.comparison.differingPixels,
      maskedPixelRatio: input.comparison.maskedPixelRatio,
      unmaskedShare: input.comparison.unmaskedShare,
      textExcludedPixels: input.comparison.textExcludedPixels,
      textCoversUnmaskedPixels: input.comparison.textCoversUnmaskedPixels,
      textDifferences: input.comparison.textDifferences,
    });
    const textReason = safeTextComparisonReason(input.comparison);
    const resultReason = componentFidelityReason({
      status: resultStatus,
      threshold: input.comparison.threshold,
      differingPixelRatio: input.comparison.differingPixelRatio,
      differingPixels: input.comparison.differingPixels,
      comparedPixels: input.comparison.comparedPixels,
    }, textReason ?? (resultStatus === "warning"
      ? "The visual comparison exceeds the strict visual limit."
      : resultStatus === "evidence-missing" && input.comparison.status !== "evidence-missing"
        ? "Run a current comparison for this component."
        : resultStatus === "evidence-missing" && input.comparison.gap === packFullyMaskedComparisonReasonV1
          ? packFullyMaskedComparisonReasonV1
        : resultStatus === "differences-found"
          ? input.comparison.differingPixelRatio === null ? "The text check found differences."
            : `The source and isolated preview differ beyond the ${input.comparison.threshold * 100}% pixel limit.`
          : resultStatus === "evidence-missing" ? "Run a current comparison for this component." : null),
    input.comparison.hotspots);

    const currentResults = (this.snapshot.fidelity ?? []).filter((entry) =>
      hasComponentFidelityEvidence(this.snapshot, entry));
    const comparisonResults = [
      ...currentResults.filter((entry) =>
        entry.componentId !== input.componentId ||
        entry.profileId !== input.profileId ||
        entry.stateId !== input.stateId),
      {
        status: resultStatus,
        componentId: input.componentId,
        profileId: input.profileId,
        stateId: input.stateId,
      },
    ];
    const declaredCases = candidate.output.components.flatMap((item) =>
      candidate.output.compatibility.renderProfiles.flatMap((profile) =>
        item.supportedStates.map((state) => ({
          componentId: item.componentId,
          profileId: profile.profileId,
          stateId: state.stateId,
        }))));
    const recordedCaseKeys = new Set(comparisonResults.map((entry) =>
      `${entry.componentId}\0${entry.profileId}\0${entry.stateId}`));
    const missingCases = declaredCases.filter((entry) =>
      !recordedCaseKeys.has(`${entry.componentId}\0${entry.profileId}\0${entry.stateId}`));
    const patternsFile = candidate.output.files.find((file) => file.path === "design/patterns.json");
    let missingPatternCases: Array<{ patternId: string; profileId: string; stateId: string; evidenceId: string }> = [];
    const patternResults = this.snapshot.patternFidelity ?? [];
    if (patternsFile) {
      const patterns = JSON.parse(patternsFile.content) as {
        patterns: Array<{
          patternId: string;
          evidence: Array<{ profileId: string; stateId: string; evidenceId: string }>;
        }>;
      };
      const declared = patterns.patterns.flatMap((pattern) => pattern.evidence.map((example) => ({
        patternId: pattern.patternId,
        profileId: example.profileId,
        stateId: example.stateId,
        evidenceId: example.evidenceId,
      })));
      const recorded = new Set(patternResults.map((result) =>
        `${result.patternId}\0${result.profileId}\0${result.stateId}\0${result.evidenceId}`));
      missingPatternCases = declared.filter((item) =>
        !recorded.has(`${item.patternId}\0${item.profileId}\0${item.stateId}\0${item.evidenceId}`));
    }
    const allResults = [...comparisonResults, ...patternResults];
    const aggregateStatus = missingCases.length > 0 || missingPatternCases.length > 0 ||
      allResults.some((entry) => entry.status === "evidence-missing")
      ? "evidence-missing"
      : allResults.some((entry) => entry.status === "differences-found")
        ? "differences-found"
        : "matched";
    const status = aggregateStatus === "matched"
      ? "passing"
      : aggregateStatus === "differences-found" ? "failing" : "blocked";
    const reason = status === "passing"
      ? null
      : status === "failing" && resultStatus === "differences-found"
        ? resultReason
        : textReason ?? (status === "failing"
          ? `The source and isolated preview differ beyond the ${input.comparison.threshold * 100}% pixel limit.`
          : "The fidelity case is missing evidence.");
    const evidence: PackAcceptanceCheckEvidenceV1[] = [
      {
        label: "preview",
        mime: "image/png",
        bytes: new Uint8Array(input.previewPng),
      },
      jsonEvidence("comparison", {
        componentId: input.componentId,
        evidenceId: input.evidenceId,
        profileId: input.profileId,
        stateId: input.stateId,
        status: input.comparison.status,
        threshold: input.comparison.threshold,
        fidelityPolicy,
        differingPixelRatio: input.comparison.differingPixelRatio,
        differingPixels: input.comparison.differingPixels,
        comparedPixels: input.comparison.comparedPixels,
        maskedPixelRatio: input.comparison.maskedPixelRatio,
        dimensionDelta: input.comparison.dimensionDelta,
        ...(input.comparison.unmaskedShare !== undefined ? { unmaskedShare: input.comparison.unmaskedShare } : {}),
        ...(input.comparison.countedShare !== undefined ? { countedShare: input.comparison.countedShare } : {}),
        ...(input.comparison.textExcludedPixels !== undefined ? { textExcludedPixels: input.comparison.textExcludedPixels } : {}),
        ...(input.comparison.textCoversUnmaskedPixels !== undefined ? { textCoversUnmaskedPixels: input.comparison.textCoversUnmaskedPixels } : {}),
        ...(input.comparison.textDifferences ? { textDifferences: input.comparison.textDifferences } : {}),
      }),
    ];
    if (input.comparison.overlayPng) {
      evidence.push({
        label: "difference-overlay",
        mime: "image/png",
        bytes: new Uint8Array(input.comparison.overlayPng),
      });
    }
    const { files, manifest, evidencePaths, ownPaths } =
      fidelityEvidenceForComparison(current, this.snapshot, input, evidence, this.sha256);
    const fidelityRecord = addValidationReport(manifest, files, "fidelity", {
      status,
      reason,
      scope: "product-capture",
      fidelityThreshold: componentCaptureLimits.differingPixelRatio,
      fidelityPolicy,
      effectiveMode: null,
      evidence,
      evidencePaths,
      details: {
        componentId: input.componentId,
        profileId: input.profileId,
        stateId: input.stateId,
        result: resultStatus,
        policy: fidelityPolicy,
        profileIds: candidate!.output.compatibility.renderProfiles.map((profile) => profile.profileId),
        differingPixelRatio: input.comparison.differingPixelRatio,
        differingPixels: input.comparison.differingPixels,
        comparedPixels: input.comparison.comparedPixels,
        maskedPixelRatio: input.comparison.maskedPixelRatio,
        dimensionDelta: input.comparison.dimensionDelta,
        cases: comparisonResults,
        missingCases,
        missingPatternCases,
      },
    }, this.sha256);
    manifest.validation = [...manifest.validation, fidelityRecord];
    manifest.status = manifest.validation.every((record) => record.status === "passing")
      ? "executable-candidate"
      : "draft";
    manifest.blockedReasons = manifest.validation
      .filter((record) => record.status !== "passing")
      .flatMap((record) => record.reason ? [record.reason] : []);
    const draftPackage = finishDraftPackage(manifest, files, this.sha256);
    const result: PackComponentFidelityResultV1 = {
      componentId: input.componentId,
      evidenceId: input.evidenceId,
      profileId: input.profileId,
      stateId: input.stateId,
      status: resultStatus,
      threshold: input.comparison.threshold,
      differingPixelRatio: input.comparison.differingPixelRatio,
      differingPixels: input.comparison.differingPixels,
      comparedPixels: input.comparison.comparedPixels,
      maskedPixelRatio: input.comparison.maskedPixelRatio,
      dimensionDelta: input.comparison.dimensionDelta,
      ...(input.comparison.unmaskedShare !== undefined ? { unmaskedShare: input.comparison.unmaskedShare } : {}),
      ...(input.comparison.textExcludedPixels !== undefined ? { textExcludedPixels: input.comparison.textExcludedPixels } : {}),
      ...(input.comparison.textCoversUnmaskedPixels !== undefined ? { textCoversUnmaskedPixels: input.comparison.textCoversUnmaskedPixels } : {}),
      ...(input.comparison.textDifferences ? { textDifferences: input.comparison.textDifferences } : {}),
      fidelityPolicy,
      evidencePaths: ownPaths,
      reason: resultReason,
      comparedAt: new Date().toISOString(),
      inputKey: componentFidelityInputKey(this.snapshot, input),
    };
    const nextFidelity = [
      ...(this.snapshot.fidelity ?? []).filter((entry) =>
        entry.componentId !== input.componentId ||
        entry.profileId !== input.profileId ||
        entry.stateId !== input.stateId),
      result,
    ];
    this.publishDraftAndSnapshot(draftPackage, {
      ...this.snapshotAfterDraftRevision(),
      fidelity: nextFidelity,
    });
    return this.currentSnapshot();
  }

  async recordPatternFidelityComparison(
    binding: PackWorkspaceBindingV1,
    input: {
      evidenceId: string;
      patternId: string;
      profileId: string;
      stateId: string;
      status: "matched" | "differences-found" | "evidence-missing";
      comparison: ComponentScreenshotComparison;
      previewPng: Uint8Array;
      structureDifferences: Array<{
        field: "region-order" | "component-placement" | "form-group" | "form-action" | "wizard-step" | "text";
        expected: string;
        actual: string;
      }>;
    },
  ): Promise<PackWorkspaceSnapshotV1> {
    if (!same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Pack candidate changed before pattern comparison.");
    }
    const candidate = this.snapshot.candidate;
    const file = candidate?.output.files.find((item) => item.path === "design/patterns.json");
    if (!file || !this.draftPackage) {
      throw new PackCreatorError("required-evidence", "Save design/patterns.json before pattern comparison.");
    }
    const record = JSON.parse(file.content) as {
      patterns: Array<{
        patternId: string;
        evidence: Array<{ evidenceId: string; profileId: string; stateId: string }>;
      }>;
    };
    const pattern = record.patterns.find((item) => item.patternId === input.patternId);
    if (!pattern?.evidence.some((item) =>
      item.evidenceId === input.evidenceId && item.profileId === input.profileId &&
      item.stateId === input.stateId)) {
      throw new PackCreatorError("required-evidence", "The pattern comparison case is not declared.");
    }
    if (input.comparison.threshold !== componentCaptureLimits.differingPixelRatio) {
      throw new PackCreatorError(
        "fidelity-unverified",
        "Pattern comparison must use the current shared fidelity policy.",
      );
    }
    const fidelityPolicy = packFidelityPolicyV1(this.snapshot.strictVisual ?? true);
    const derivedStatus = patternFidelityStatus(fidelityPolicy.strictVisual, {
      status: input.comparison.status,
      differingPixelRatio: input.comparison.differingPixelRatio,
      dimensionDelta: input.comparison.dimensionDelta,
      structureDifferences: input.structureDifferences,
    });
    const rawStatus = input.comparison.status === "evidence-missing"
      ? "evidence-missing"
      : input.comparison.status === "differences-found" || input.structureDifferences.length > 0
        ? "differences-found" : "matched";
    if (input.status !== rawStatus) {
      throw new PackCreatorError("fidelity-unverified", "The pattern pixel and structure results are inconsistent.");
    }
    if (!packUsesLocalPatternDiagnostics(input)) {
      throw new PackCreatorError("required-evidence",
        "Run a new comparison. The saved pattern text differences contain source or replay values.");
    }
    if (!(input.previewPng instanceof Uint8Array) || !input.previewPng.byteLength ||
        input.previewPng.byteLength > componentCaptureLimits.pngBytes) {
      throw new PackCreatorError("required-evidence", "The isolated page-pattern screenshot is invalid.");
    }
    const receipt = this.draftPackage.manifest.references.find((item) =>
      item.evidenceId === input.evidenceId);
    const capturedState = receipt?.provenance && receipt.provenance.kind !== "accepted-pack"
      ? receipt.provenance.captureContext?.stateId
      : undefined;
    if (!receipt || !isAcceptedPackEvidenceReview(receipt) || receipt.representation !== "screenshot" ||
      receipt.renderProfile?.profileId !== input.profileId ||
      (capturedState !== undefined && capturedState !== input.stateId)) {
      throw new PackCreatorError("required-evidence", "The page-pattern source screenshot is missing.");
    }
    const evidence: PackAcceptanceCheckEvidenceV1[] = [{
      label: "pattern-preview",
      mime: "image/png",
      bytes: new Uint8Array(input.previewPng),
    }, jsonEvidence("pattern-comparison", {
      patternId: input.patternId,
      evidenceId: input.evidenceId,
      profileId: input.profileId,
      stateId: input.stateId,
      status: input.status,
      rawComparisonStatus: input.comparison.status,
      result: derivedStatus,
      threshold: input.comparison.threshold,
      differingPixelRatio: input.comparison.differingPixelRatio,
      dimensionDelta: input.comparison.dimensionDelta,
      fidelityPolicy,
      structureDifferences: input.structureDifferences,
    })];
    if (input.comparison.overlayPng) {
      evidence.push({
        label: "pattern-difference-overlay",
        mime: "image/png",
        bytes: new Uint8Array(input.comparison.overlayPng),
      });
    }
    const { files, manifest, evidencePaths, ownPaths } =
      fidelityEvidenceForComparison(this.draftPackage, this.snapshot, input, evidence, this.sha256);
    const patternResults = [
      ...(this.snapshot.patternFidelity ?? []).filter((item) =>
        item.patternId !== input.patternId || item.profileId !== input.profileId ||
        item.stateId !== input.stateId || item.evidenceId !== input.evidenceId),
      {
        patternId: input.patternId,
        profileId: input.profileId,
        stateId: input.stateId,
        evidenceId: input.evidenceId,
        status: derivedStatus,
      },
    ];
    const declaredPatternCases = record.patterns.flatMap((item) =>
      item.evidence.map((example) => ({
        patternId: item.patternId,
        profileId: example.profileId,
        stateId: example.stateId,
        evidenceId: example.evidenceId,
      })));
    const recordedPatternKeys = new Set(patternResults.map((item) =>
      `${item.patternId}\0${item.profileId}\0${item.stateId}\0${item.evidenceId}`));
    const missingPatternCases = declaredPatternCases.filter((item) =>
      !recordedPatternKeys.has(`${item.patternId}\0${item.profileId}\0${item.stateId}\0${item.evidenceId}`));
    const componentCases = candidate!.output.components.flatMap((component) =>
      candidate!.output.compatibility.renderProfiles.flatMap((profile) =>
        component.supportedStates.map((state) =>
          `${component.componentId}\0${profile.profileId}\0${state.stateId}`)));
    const currentComponentResults = (this.snapshot.fidelity ?? []).filter((result) =>
      hasComponentFidelityEvidence(this.snapshot, result));
    const recordedComponentCases = new Set(currentComponentResults.map((result) =>
      `${result.componentId}\0${result.profileId}\0${result.stateId}`));
    const missingComponentCases = componentCases.filter((key) => !recordedComponentCases.has(key));
    const allResults = [...patternResults, ...currentComponentResults];
    const aggregateStatus = missingPatternCases.length > 0 || missingComponentCases.length > 0 ||
      allResults.some((item) => item.status === "evidence-missing")
      ? "evidence-missing"
      : allResults.some((item) => item.status === "differences-found")
        ? "differences-found" : "matched";
    const status = aggregateStatus === "matched" ? "passing"
      : aggregateStatus === "differences-found" ? "failing" : "blocked";
    const fidelityRecord = addValidationReport(manifest, files, "fidelity", {
      status,
      reason: status === "passing" ? null : status === "failing"
        ? "The page or form pattern differs in pixels or structure."
        : "The page-pattern fidelity case is missing evidence.",
      scope: "product-capture",
      fidelityThreshold: componentCaptureLimits.differingPixelRatio,
      fidelityPolicy,
      effectiveMode: null,
      evidence,
      evidencePaths,
      details: {
        patternId: input.patternId,
        profileId: input.profileId,
        stateId: input.stateId,
        result: derivedStatus,
        policy: fidelityPolicy,
        differingPixelRatio: input.comparison.differingPixelRatio,
        dimensionDelta: input.comparison.dimensionDelta,
        structureDifferences: input.structureDifferences,
        fidelityPolicy,
        profileIds: candidate!.output.compatibility.renderProfiles.map((profile) => profile.profileId),
        cases: patternResults,
        missingCases: missingPatternCases,
        missingComponentCases,
      },
    }, this.sha256);
    manifest.validation = [...manifest.validation, fidelityRecord];
    manifest.status = manifest.validation.every((record) => record.status === "passing")
      ? "executable-candidate" : "draft";
    manifest.blockedReasons = manifest.validation.flatMap((record) =>
      record.status === "passing" || !record.reason ? [] : [record.reason]);
    const draftPackage = finishDraftPackage(manifest, files, this.sha256);
    const result: PackPatternFidelityResultV1 = {
      patternId: input.patternId,
      evidenceId: input.evidenceId,
      profileId: input.profileId,
      stateId: input.stateId,
      status: derivedStatus,
      threshold: componentCaptureLimits.differingPixelRatio,
      differingPixelRatio: input.comparison.differingPixelRatio,
      dimensionDelta: input.comparison.dimensionDelta,
      structureDifferences: input.structureDifferences,
      fidelityPolicy,
      evidencePaths: ownPaths,
      reason: derivedStatus === "differences-found"
        ? (input.structureDifferences.length
          ? "The page or form structure differs from the captured pattern."
          : `The source and isolated preview differ beyond the ${input.comparison.threshold * 100}% pixel limit.`)
        : null,
      comparedAt: new Date().toISOString(),
      inputKey: componentFidelityInputKey(this.snapshot, input),
    };
    this.publishDraftAndSnapshot(draftPackage, {
      ...this.snapshotAfterDraftRevision(),
      patternFidelity: [
        ...(this.snapshot.patternFidelity ?? []).filter((item) =>
          item.patternId !== input.patternId || item.profileId !== input.profileId ||
          item.stateId !== input.stateId || item.evidenceId !== input.evidenceId),
        result,
      ],
    });
    return this.currentSnapshot();
  }

  currentPreviewBinding(componentId: string, profileId: string, stateId?: string): PackPreviewBindingV1 | null {
    const active = this.activePreview;
    if (!active || this.snapshot.preview.status !== "ready" ||
        active.component.componentId !== componentId || active.profileId !== profileId ||
        (stateId !== undefined && active.stateId !== stateId)) {
      return null;
    }

    return structuredClone(active.binding);
  }

  currentPatternPreviewBinding(
    patternId: string,
    profileId: string,
    stateId: string,
  ): PackPreviewBindingV1 | null {
    const active = this.activePreview;
    return active && this.snapshot.preview.status === "ready" &&
      active.pattern?.patternId === patternId &&
      active.pattern.profileId === profileId &&
      active.pattern.stateId === stateId
      ? structuredClone(active.binding)
      : null;
  }

  readDraftArtifact(filePath: string): { mimeType: string; bytes: Uint8Array } {
    const file = this.draftPackage?.manifest.files.find((item) =>
      item.path === filePath && item.role === "test-evidence");
    const bytes = this.draftPackage?.files.find((item) => item.path === filePath)?.bytes;
    if (!file || !bytes || !["image/png", "image/jpeg", "image/webp"].includes(file.mime)) {
      throw new PackCreatorError("required-evidence", "The saved Pack preview artifact is not available.");
    }
    return { mimeType: file.mime, bytes: new Uint8Array(bytes) };
  }

  private consumerManifest() {
    const path = this.draftPackage?.manifest.consumerManifestPath;
    const bytes = path ? this.draftPackage?.files.find((file) => file.path === path)?.bytes : undefined;
    if (!bytes) throw new PackCreatorError("required-evidence", "The resolved consumer kit is unavailable.");
    return packConsumerManifestSchemaV2.parse(JSON.parse(new TextDecoder().decode(bytes)));
  }

  private consumerCheckGap(): string | null {
    if (!this.draftPackage) return "Resolve the consumer kit before the usability check.";
    const result = this.snapshot.consumerCheck;
    if (!this.consumerCheck && !result) return "Run the bounded consumer smoke test before completion or acceptance.";
    if (!result || result.status !== "passed") {
      return "The bounded consumer smoke test must pass for the current kit.";
    }
    const digest = resolvedConsumerKitDigest(this.draftPackage, this.sha256);
    if (!isDeepStrictEqual(result.kitDigest, digest) ||
        result.checkerVersion !== packConsumerCheckCheckerVersion ||
        !isDeepStrictEqual(result.recipe, this.consumerRecipe(digest, result.recipe.seed))) {
      return "The resolved kit or consumer checker changed. Run a new consumer smoke test.";
    }
    return null;
  }

  private consumerRecipe(digest: ReturnType<typeof resolvedConsumerKitDigest>, seed = `pack-${digest.sha256.slice(0, 16)}`) {
    return buildStaticConsumerCheckRecipe(this.consumerManifest(), seed);
  }

  consumerCheckPending(): boolean {
    const coverage = componentPackCoverage(this.snapshot);
    return this.snapshot.build?.status === "succeeded" &&
      !coverage.blockers.length &&
      !coverage.fidelityMissing.length &&
      !coverage.residualGaps.length &&
      this.consumerCheckGap() !== null;
  }

  consumerKitDigest() {
    return this.draftPackage
      ? resolvedConsumerKitDigest(this.draftPackage, this.sha256)
      : null;
  }

  async runConsumerCheck(
    binding: PackWorkspaceBindingV1,
    modelId: string,
    signal?: AbortSignal,
  ): Promise<PackWorkspaceSnapshotV1> {
    await this.requireConsumerCheck(binding, modelId, signal);
    return this.currentSnapshot();
  }

  private async requireConsumerCheck(
    binding: PackWorkspaceBindingV1,
    modelId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    if (!this.draftPackage || !same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Pack kit changed before the usability check.");
    }
    const existing = this.snapshot.consumerCheck;
    const currentDigest = resolvedConsumerKitDigest(this.draftPackage, this.sha256);
    if (existing?.status === "passed" &&
        existing.checkerVersion === packConsumerCheckCheckerVersion &&
        isDeepStrictEqual(existing.kitDigest, currentDigest) &&
        isDeepStrictEqual(existing.recipe, this.consumerRecipe(currentDigest, existing.recipe.seed))) return;
    if (!modelId || !this.dependencies.model.isModelAvailable(modelId)) {
      throw new PackCreatorError(
        "model-failure",
        "Select an available model before the consumer smoke test.",
      );
    }
    if (!this.consumerCheck) {
      throw new PackCreatorError(
        "required-evidence",
        "The bounded consumer smoke-test runner is unavailable in this app build.",
      );
    }
    const recipe = this.consumerRecipe(currentDigest, existing?.recipe.seed);
    const result = await this.consumerCheck.run(
      this.draftPackage, recipe, this.sha256, modelId, this.currentSnapshot(), signal,
    );
    if (!same(binding, this.currentBinding())) return;
    if (result.status === "passed" &&
        !isDeepStrictEqual(result.kitDigest, resolvedConsumerKitDigest(this.draftPackage, this.sha256))) {
      return;
    }
    this.setSnapshot({ ...this.snapshot, consumerCheck: result });
    if (result.status !== "passed") {
      throw new PackCreatorError("required-evidence",
        `The consumer smoke test ${result.status}: ${result.failureReasons.join(" ")}`.trim());
    }
  }

  libraryAcceptanceData(binding: PackWorkspaceBindingV1): PackLibraryAcceptancePreviewV1 {
    if (!same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Pack candidate changed before acceptance review.");
    }
    const candidate = this.snapshot.candidate;
    const blockers: string[] = [];
    if (this.snapshot.coveragePlan) {
      const coverage = componentPackCoverage(this.snapshot);
      if (coverage.blockers.length || coverage.fidelityMissing.length || coverage.residualGaps.length) {
        blockers.push("Complete the Component Pack coverage checklist before library acceptance.");
      }
    }
    if (this.snapshot.fidelity?.some((result) => result.status === "matched" && result.differingPixelRatio === null &&
        (!packComponentTextOnlyEvidenceV1(result) || result.textDifferences?.length))) {
      blockers.push("Run a complete text check that covers every unmasked pixel before library acceptance.");
    }
    if (this.snapshot.fidelity?.some((result) => !packUsesLocalTextDiagnostics(result))) {
      blockers.push("Run a current comparison before library acceptance; the saved text result uses reference values.");
    }
    let packageContentHash: string | null = null;
    if (!candidate || !this.draftPackage) {
      blockers.push("A materialized Pack candidate is required.");
    } else {
      try {
        packageContentHash = validatePackPackageBytesForFormat(
          new TextEncoder().encode(this.draftPackage.manifestYaml),
          this.draftPackage.files.map((file) => ({ ...file, kind: "file" as const })),
          this.sha256,
        ).contentHash;
      } catch {
        blockers.push("The materialized Pack package did not pass byte validation.");
      }
      if (this.persisted.workspaceRevision !== this.snapshot.revision ||
          this.persisted.candidateId !== candidate.candidateId ||
          this.persisted.candidateRevision !== candidate.revision ||
          this.persisted.candidateHash !== candidate.contentHash) {
        blockers.push("Save the current Pack draft before library acceptance.");
      }
      if (this.snapshot.build?.status !== "succeeded" ||
          this.draftPackage.manifest.build.status !== "succeeded") {
        blockers.push("A successful Pack build is required.");
      }
      if (this.draftPackage.manifest.dependencies.length &&
          !this.draftPackage.manifest.consumerManifestPath) {
        blockers.push("Resolve and bundle every pinned Pack dependency before library acceptance.");
      }
      const consumerGap = this.consumerCheckGap();
      if (consumerGap) blockers.push(consumerGap);
      else if (this.snapshot.consumerCheck?.status === "passed" &&
          !isDeepStrictEqual(this.persistedConsumerCheck, this.snapshot.consumerCheck)) {
        blockers.push("Save the current consumer smoke result before library acceptance.");
      }
      if (this.draftPackage.manifest.status !== "executable-candidate") {
        blockers.push(...this.draftPackage.manifest.validation
          .filter((record) => record.check !== "rights" && record.status !== "passing")
          .map((record) => `${record.check}: ${record.reason ?? "Run this check on the current candidate."}`));
      }
    }
    if (!this.dependencies.library) blockers.push("The local Pack library is unavailable.");
    return packLibraryAcceptancePreviewSchemaV1.parse({
      schemaVersion: 1,
      binding,
      candidate: candidate ? {
        candidateId: candidate.candidateId,
        revision: candidate.revision,
        contentHash: candidate.contentHash,
      } : null,
      packageContentHash,
      canAccept: blockers.length === 0 && packageContentHash !== null,
      blockers,
    });
  }

  async acceptLibrary(
    binding: PackWorkspaceBindingV1,
    expectedContentHash: string,
  ): Promise<PackLibraryRecordV1> {
    this.assertNoOperation("Wait for the current Pack operation before accepting a library version.");
    if (!same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Pack candidate changed. Reload before acceptance.");
    }
    if (this.activeRequest) throw new PackCreatorError("stale-identity", "Wait for Pack source generation before acceptance.");
    const candidate = this.snapshot.candidate;
    const draftPackage = this.draftPackage;
    if (!candidate || !draftPackage) {
      throw new PackCreatorError("required-evidence", "A materialized Pack candidate is required before acceptance.");
    }
    if (this.snapshot.coveragePlan) {
      const coverage = componentPackCoverage(this.snapshot);
      const gaps = [...coverage.blockers, ...coverage.fidelityMissing, ...coverage.residualGaps];
      if (gaps.length) throw new PackCreatorError("required-evidence", componentCoverageMessage(gaps));
    }
    if (this.snapshot.fidelity?.some((result) => result.status === "matched" && result.differingPixelRatio === null &&
        (!packComponentTextOnlyEvidenceV1(result) || result.textDifferences?.length))) {
      throw new PackCreatorError("required-evidence",
        "Run a complete text check that covers every unmasked pixel before library acceptance.");
    }
    if (this.snapshot.fidelity?.some((result) => !packUsesLocalTextDiagnostics(result))) {
      throw new PackCreatorError("required-evidence",
        "Run a current comparison before library acceptance; the saved text result uses reference values.");
    }
    if (!this.dependencies.library) {
      throw new PackCreatorError("persistence-failure", "The local Pack library is not available in this app build.");
    }
    if (this.persisted.workspaceRevision !== this.snapshot.revision ||
        this.persisted.candidateId !== candidate.candidateId ||
        this.persisted.candidateRevision !== candidate.revision ||
        this.persisted.candidateHash !== candidate.contentHash) {
      throw new PackCreatorError("persistence-failure", "Save the current Pack draft before library acceptance.");
    }
    if (this.snapshot.consumerCheck?.status === "passed" &&
        !isDeepStrictEqual(this.persistedConsumerCheck, this.snapshot.consumerCheck)) {
      throw new PackCreatorError("persistence-failure", "Save the current consumer smoke result before library acceptance.");
    }
    if (this.snapshot.build?.status !== "succeeded" ||
        draftPackage.manifest.build.status !== "succeeded") {
      throw new PackCreatorError("build-failure", "A successful Pack build is required before library acceptance.");
    }
    const incomplete = draftPackage.manifest.validation.find((record) =>
      record.check !== "rights" && record.status !== "passing");
    if (draftPackage.manifest.status !== "executable-candidate" || incomplete) {
      const code: PackFindingV1["code"] = incomplete?.check === "isolation" ? "isolation-unavailable"
        : incomplete?.check === "fidelity" ? "fidelity-unverified"
        : incomplete?.check === "build" ? "build-failure"
        : "required-evidence";
      throw new PackCreatorError(
        code,
        incomplete?.reason ?? "Every Pack validation gate must pass for the current candidate.",
      );
    }
    const consumerGap = this.consumerCheckGap();
    if (consumerGap) throw new PackCreatorError("required-evidence", consumerGap);
    if (!isDeepStrictEqual(this.persistedConsumerCheck, this.snapshot.consumerCheck ?? null)) {
      throw new PackCreatorError("persistence-failure", "Save the current consumer smoke result before library acceptance.");
    }
    const actualContentHash = validatePackPackageBytesForFormat(
      new TextEncoder().encode(draftPackage.manifestYaml),
      draftPackage.files.map((file) => ({ ...file, kind: "file" as const })),
      this.sha256,
    ).contentHash;
    if (actualContentHash !== expectedContentHash) {
      throw new PackCreatorError("stale-identity", "The Pack package changed. Review the exact version again.");
    }

    const active: ActiveAcceptance = {
      controller: new AbortController(),
      workspaceId: this.snapshot.workspaceId,
      workspaceRevision: this.snapshot.revision,
      candidateId: candidate.candidateId,
      candidateRevision: candidate.revision,
      candidateHash: candidate.contentHash,
    };
    this.activeAcceptance = active;
    try {
      const record = await this.dependencies.library.accept(
        draftPackage,
        expectedContentHash,
        "local-author",
        new Date().toISOString(),
        active.controller.signal,
      );
      if (!this.isCurrentAcceptance(active)) {
        throw new PackCreatorError("stale-identity", "The Pack workspace changed before library acceptance completed.");
      }
      return record;
    } finally {
      if (this.activeAcceptance === active) this.activeAcceptance = undefined;
    }
  }

  async requestPreview(
    binding: PackWorkspaceBindingV1,
    componentId: string,
    profileId: string,
    stateId?: string,
    /** Fixture values for this preview only, such as a comparison fixture filled with captured text. */
    fixture?: unknown,
    consumerExample?: {
      index: number;
      componentFixtures: Record<string, PackJsonValue>;
      componentIds: string[];
      entryPath: string;
      patternId: string;
      profileId: string;
      stateId: string;
    },
  ): Promise<PackWorkspaceSnapshotV1> {
    this.assertNoOperation("Wait for the current Pack operation before opening preview.");
    if (!same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Pack candidate changed. Reload before preview.");
    }
    if (this.activeRequest) {
      throw new PackCreatorError("stale-identity", "Wait for Pack source generation before preview.");
    }
    if (this.activePreview) {
      throw new PackCreatorError("stale-identity", "Close the current Pack preview before opening another.");
    }
    const candidate = this.snapshot.candidate;
    const draftPackage = this.draftPackage;
    if (!candidate || !draftPackage) {
      throw new PackCreatorError("required-evidence", "A materialized Pack candidate is required before preview.");
    }
    const component = candidate.output.components.find((item) => item.componentId === componentId);
    const profile = candidate.output.compatibility.renderProfiles.find((item) => item.profileId === profileId);
    if (!component || !profile) {
      throw new PackCreatorError("schema-failure", "The selected Pack component or render profile does not exist.");
    }
    const build = this.snapshot.build;
    if (build?.status !== "succeeded") {
      return this.setPreviewTerminal(
        "blocked",
        finding("build-failure", "Build this Pack before preview. No Pack code was run.", "error"),
        null,
        componentId,
      );
    }
    const requestId = this.snapshot.request?.requestId ?? candidate.candidateId;
    const state = stateId === undefined ? undefined : component.supportedStates.find((item) => item.stateId === stateId);
    if (stateId !== undefined && !state) {
      throw new PackCreatorError("schema-failure", "The selected component does not support the requested preview state.");
    }
    const revision = this.snapshot.revision + 1;
    const previewBinding = packPreviewBindingSchemaV1.parse({
      workspaceId: this.snapshot.workspaceId,
      workspaceRevision: revision,
      requestId,
      candidateId: candidate.candidateId,
      candidateRevision: candidate.revision,
      candidateHash: candidate.contentHash,
      buildHash: build.buildHash,
      epoch: revision,
    });

    if (!this.dependencies.previewHost) {
      return this.setPreviewTerminal(
        "blocked",
        finding("isolation-unavailable", "The isolated Pack runtime is not available. No Pack code was run.", "error"),
        previewBinding,
        componentId,
      );
    }

    let input: PackPreviewHostOpenV1;
    try {
      input = this.createPreviewInput(
        previewBinding,
        component,
        profile,
        build,
        draftPackage,
        state,
        fixture,
        consumerExample,
      );
    } catch (error) {
      const code: PackFindingV1["code"] = error instanceof PackCreatorError
        ? error.code
        : error instanceof Error && error.name === "PackContractError"
          ? "schema-failure"
          : "build-failure";
      const message = error instanceof PackCreatorError
        ? error.message
        : code === "schema-failure"
          ? "The local Pack preview data does not match the candidate schema."
          : "The built Pack resources do not match the saved candidate.";
      return this.setPreviewTerminal(
        "blocked",
        finding(code, message, "error"),
        previewBinding,
        componentId,
      );
    }

    const active: ActivePreview = {
      binding: previewBinding,
      component,
      profileId: profile.profileId,
      ...(stateId !== undefined ? { stateId } : {}),
      ...(consumerExample ? { pattern: {
        patternId: consumerExample.patternId,
        profileId: consumerExample.profileId,
        stateId: consumerExample.stateId,
      } } : {}),
      snapshot: input.snapshot,
    };
    this.activePreview = active;
    this.setPreviewSnapshot({
      ...this.snapshot,
      revision,
      preview: packPreviewStateSchemaV1.parse({
        schemaVersion: 1,
        status: "initializing",
        binding: previewBinding,
        findings: [],
      }),
    });
    try {
      const handle = await this.dependencies.previewHost.open(input);
      if (this.activePreview !== active || !this.isCurrentPreviewBinding(previewBinding)) {
        await handle.close();
        return this.currentSnapshot();
      }
      active.handle = handle;
      if (!same(active.snapshot, input.snapshot)) {
        handle.send({
          schemaVersion: 1,
          binding: active.binding,
          kind: "render",
          snapshot: active.snapshot,
        });
      }
      return this.currentSnapshot();
    } catch (error) {
      if (this.activePreview !== active) return this.currentSnapshot();
      const code: PackFindingV1["code"] = error instanceof PackPreviewIsolationError
        ? "isolation-unavailable"
        : error instanceof PackCreatorError ? error.code : "build-failure";
      const candidateMayHaveRun = error instanceof PackPreviewIsolationError &&
        error.candidateMayHaveRun;
      const message = error instanceof PackPreviewIsolationError
        ? candidateMayHaveRun
          ? "The isolated preview stopped after the component load request. Pack code may have run."
          : `The isolated preview stopped before the component load request: ${error.message.replace(/\s+/gu, " ").slice(0, 300)}`
        : "The Pack preview did not start. The component did not receive a load request.";
      return this.finishPreview(
        active,
        candidateMayHaveRun ? "failed" : "blocked",
        finding(code, message, "error"),
      );
    }
  }

  async requestPatternPreview(
    binding: PackWorkspaceBindingV1,
    patternId: string,
    profileId: string,
    stateId: string,
    componentFixtures: Record<string, PackJsonValue>,
  ): Promise<PackWorkspaceSnapshotV1> {
    const manifest = this.consumerManifest();
    const templates = manifest.templates ?? [];
    const index = templates.findIndex((template) => template.patternId === patternId);
    const template = templates[index];
    const patternsFile = this.snapshot.candidate?.output.files.find((file) =>
      file.path === manifest.patterns);
    const pattern = patternsFile
      ? (JSON.parse(patternsFile.content) as {
          patterns?: Array<{
            patternId?: string;
            componentIds?: string[];
            layouts?: Array<{
              profileId?: string;
              stateId?: string;
              placements?: Array<{ componentId?: string }>;
            }>;
          }>;
        }).patterns?.find((item) => item.patternId === patternId)
      : undefined;
    const generatedLayout = pattern?.layouts?.find((layout) =>
      layout.profileId === profileId && layout.stateId === stateId);
    const componentIds = pattern?.componentIds;
    const hostComponentId = generatedLayout?.placements?.[0]?.componentId;
    const host = componentIds?.length
      ? this.snapshot.candidate?.output.components.find((item) =>
          item.componentId === hostComponentId)
      : undefined;
    if (!template || !componentIds?.length || !host) {
      throw new PackCreatorError(
        "required-evidence",
        "The saved pattern has no complete consumer template for full-layout preview.",
      );
    }
    if (!generatedLayout) {
      throw new PackCreatorError(
        "required-evidence",
        "The saved pattern does not contain the requested profile and state layout.",
      );
    }
    return this.requestPreview(
      binding,
      host.componentId,
      profileId,
      undefined,
      undefined,
      {
        index: (manifest.components?.length ?? 0) + index,
        componentFixtures,
        componentIds,
        patternId,
        entryPath: `build/pattern-${template.templateId}.js`,
        profileId,
        stateId,
      },
    );
  }

  async closePreview(binding: PackWorkspaceBindingV1): Promise<PackWorkspaceSnapshotV1> {
    if (!same(binding, this.currentBinding())) {
      throw new PackCreatorError("stale-identity", "The Pack workspace changed before preview close.");
    }
    const active = this.activePreview;
    if (!active) return this.currentSnapshot();
    if (active.handle) await active.handle.close();
    else await this.dependencies.previewHost?.closeBinding(active.binding);
    if (this.activePreview !== active) return this.currentSnapshot();
    return this.finishPreview(
      active,
      "closed",
      finding("stale-identity", "The Pack preview was closed.", "info"),
    );
  }

  isCurrentPreviewBinding(binding: PackPreviewBindingV1): boolean {
    const active = this.activePreview;
    const candidate = this.snapshot.candidate;
    const preview = this.snapshot.preview;
    return !!active &&
      !!candidate &&
      same(active.binding, binding) &&
      (preview.status === "initializing" || preview.status === "ready") &&
      same(preview.binding, binding) &&
      this.snapshot.workspaceId === binding.workspaceId &&
      (this.snapshot.request?.requestId ?? candidate.candidateId) === binding.requestId &&
      candidate?.candidateId === binding.candidateId &&
      candidate.revision === binding.candidateRevision &&
      candidate.contentHash === binding.candidateHash &&
      this.snapshot.build?.status === "succeeded" &&
      this.snapshot.build.buildHash === binding.buildHash;
  }

  handlePreviewLease(
    binding: PackPreviewBindingV1,
    effectiveMode: "sandboxed" | "split-sandboxed" | "non-sandboxed",
    preferenceRevision: number,
  ): void {
    const active = this.activePreview;
    if (!active || !same(active.binding, binding) || !this.isCurrentPreviewBinding(binding)) return;
    active.effectiveMode = effectiveMode;
    active.preferenceRevision = preferenceRevision;
    const preview = this.snapshot.preview;
    if (preview.status === "initializing" || preview.status === "ready") {
      this.setSnapshot({
        ...this.snapshot,
        preview: packPreviewStateSchemaV1.parse({
          ...preview,
          effectiveMode,
          preferenceRevision,
        }),
      });
    }
  }

  handlePreviewEvent(value: unknown): void {
    const raw = packPreviewEventSchemaV1.parse(value);
    const active = this.activePreview;
    if (!active || active.closingForWorkspace || !this.isCurrentPreviewBinding(raw.binding)) return;
    const event = validatePackPreviewEvent(raw, active.binding, active.component) as PackPreviewEventV1;
    if (event.kind === "ready") {
      this.setSnapshot({
        ...this.snapshot,
        preview: packPreviewStateSchemaV1.parse({
          schemaVersion: 1,
          status: "ready",
          binding: active.binding,
          findings: [],
          ...previewMode(active),
        }),
      });
    } else if (event.kind === "control-request") {
      try {
        active.snapshot = {
          ...active.snapshot,
          ...applyPackLocalControl(active.component, active.snapshot, event.request),
        };
        active.handle?.send({
          schemaVersion: 1,
          binding: active.binding,
          kind: "render",
          snapshot: active.snapshot,
        });
        if (this.snapshot.fidelity?.length || this.snapshot.patternFidelity?.length) {
          this.setSnapshot({ ...this.snapshot, fidelity: [], patternFidelity: [] });
        }
      } catch {
        active.handle?.send({
          schemaVersion: 1,
          binding: active.binding,
          kind: "render",
          snapshot: active.snapshot,
        });
      }
    } else if (event.kind === "state") {
      active.handle?.send({
        schemaVersion: 1,
        binding: active.binding,
        kind: "render",
        snapshot: active.snapshot,
      });
    } else if (event.kind === "findings") {
      const hasErrors = event.findings.some((item) => item.severity === "error");
      this.setSnapshot({
        ...this.snapshot,
        preview: packPreviewStateSchemaV1.parse(hasErrors
          ? {
            schemaVersion: 1,
            status: "failed",
            binding: active.binding,
            ...previewMode(active),
            findings: event.findings.length > 0
              ? event.findings
              : [finding("preview-crash", "The Pack preview reported a runtime error.")],
          }
          : {
            schemaVersion: 1,
            status: "ready",
            binding: active.binding,
            ...previewMode(active),
            findings: event.findings,
          }),
      });
      if (hasErrors) {
        this.activePreview = undefined;
        void this.dependencies.previewHost?.closeBinding(active.binding, "policy").catch(() => {
          console.error("Pack preview cleanup could not be confirmed.");
        });
      }
    } else if (event.kind === "closed") {
      this.finishPreview(
        active,
        event.reason?.severity === "error" ? "failed" : "closed",
        event.reason ?? finding("stale-identity", "The Pack preview was closed.", "info"),
      );
    }
  }

  handlePreviewClosed(
    binding: PackPreviewBindingV1,
    reason: "stale" | "timeout" | "crash" | "policy" | "closed",
  ): void {
    const active = this.activePreview;
    if (!active || active.closingForWorkspace || !same(active.binding, binding)) return;
    const code: PackFindingV1["code"] = reason === "stale" ? "stale-identity"
      : reason === "timeout" ? "preview-timeout"
      : reason === "crash" ? "preview-crash"
      : reason === "policy" ? "denied-permission"
      : "stale-identity";
    this.finishPreview(
      active,
      reason === "closed" ? "closed" : "failed",
      finding(code, reason === "closed" ? "The Pack preview was closed." : "The Pack preview stopped unexpectedly.",
        reason === "closed" ? "info" : "error"),
    );
  }

  async closePreviewForWorkspace(): Promise<void> {
    const active = this.activePreview;
    if (!active) return;
    active.closingForWorkspace = true;
    try {
      if (active.handle) await active.handle.close();
      else await this.dependencies.previewHost?.closeBinding(active.binding);
    } catch (error) {
      active.closingForWorkspace = false;
      throw error;
    }
    if (this.activePreview === active) this.activePreview = undefined;
  }

  private createPreviewInput(
    binding: PackPreviewBindingV1,
    component: PackComponentV1,
    profile: PackCandidateOutputV1["compatibility"]["renderProfiles"][number],
    build: Extract<PackWorkspaceSnapshotV1["build"], { status: "succeeded" }>,
    draftPackage: PackDraftPackageV1,
    state?: PackComponentV1["supportedStates"][number],
    fixture?: unknown,
    consumerExample?: {
      index: number;
      componentFixtures: Record<string, PackJsonValue>;
      componentIds: string[];
      entryPath: string;
      patternId: string;
      profileId: string;
      stateId: string;
    },
  ): PackPreviewHostOpenV1 {
    const packageFiles = draftPackage.files.map((file) => ({ ...file, kind: "file" as const }));
    const inspected = validatePackPackageBytesForFormat(
      new TextEncoder().encode(draftPackage.manifestYaml),
      packageFiles,
      this.sha256,
    );
    if (JSON.stringify(inspected.manifest) !== JSON.stringify(draftPackage.manifest) ||
        draftPackage.manifest.build.status !== "succeeded" ||
        draftPackage.manifest.build.buildHash !== build.buildHash ||
        build.binding.candidateId !== this.snapshot.candidate?.candidateId ||
        build.binding.candidateRevision !== this.snapshot.candidate?.revision ||
        build.binding.candidateHash !== this.snapshot.candidate?.contentHash) {
      throw new PackCreatorError("build-failure", "The saved Pack build does not match the current candidate.");
    }

    const packageFilesByPath = new Map(draftPackage.files.map((file) => [file.path, file]));
    const recordsByPath = new Map(draftPackage.manifest.files.map((record) => [record.path, record]));
    const entryPath = consumerExample?.entryPath ?? `build/${component.componentId}.js`;
    const selectedOutputs = selectPackPreviewBuildOutputs(build.outputs, entryPath);
    const resources: PackPreviewResourceV1[] = selectedOutputs.map((output) => {
      const file = packageFilesByPath.get(output.path);
      const record = recordsByPath.get(output.path);
      if (!file || !record ||
          record.role !== output.role ||
          record.mime !== output.mime ||
          record.byteCount !== output.byteCount ||
          record.sha256 !== output.sha256 ||
          file.bytes.byteLength !== output.byteCount ||
          this.sha256(file.bytes) !== output.sha256) {
        throw new PackCreatorError("build-failure", "A Pack preview build file failed its hash check.");
      }
      return {
        path: output.path,
        mimeType: output.mime,
        sha256: output.sha256,
        bytes: new Uint8Array(file.bytes),
      };
    });

    const previewComponents = consumerExample
      ? consumerExample.componentIds.map((componentId) =>
          this.snapshot.candidate?.output.components.find((item) => item.componentId === componentId))
        .filter((item): item is PackComponentV1 => item !== undefined)
      : [component];
    if (consumerExample && previewComponents.length !== consumerExample.componentIds.length) {
      throw new PackCreatorError("required-evidence", "A page-layout component is missing.");
    }
    const dependencyAssets = draftPackage.manifest.bundledDependencyIcons
      .filter((icon) => previewComponents.some((item) => item.dependencies.icons.some((reference) =>
        reference.packId === icon.packId && reference.iconId === icon.iconId))
      )
      .map((icon) => icon.assetId);
    const previewComponent = {
      ...component,
      assetIds: [...new Set([
        ...previewComponents.flatMap((item) => item.assetIds),
        ...dependencyAssets,
      ])],
    };
    const manifestAssets = new Map(draftPackage.manifest.assets.map((asset) => [asset.assetId, asset]));
    const receipts = new Map(draftPackage.manifest.references.map((receipt) => [receipt.evidenceId, receipt]));
    const assets: PackPreviewAssetV1[] = [];
    const surfaceAssets: PackSurfaceSnapshotV1["assets"] = [];
    for (const assetId of previewComponent.assetIds) {
      const asset = manifestAssets.get(assetId);
      const receipt = asset ? receipts.get(asset.evidenceId) : undefined;
      const file = asset ? packageFilesByPath.get(asset.filePath) : undefined;
      const record = asset ? recordsByPath.get(asset.filePath) : undefined;
      if (!asset || !receipt || !file || !record ||
          receipt.assetId !== assetId ||
          receipt.review !== "reviewed" ||
          !receipt.supplyPurposes.includes("pack-asset") ||
          file.bytes.byteLength !== record.byteCount ||
          this.sha256(file.bytes) !== record.sha256) {
        throw new PackCreatorError("required-evidence", "A Pack preview asset is missing Pack permission or has an invalid hash.");
      }
      const handle = makeId("asset-handle");
      assets.push({
        assetId,
        handle,
        mimeType: record.mime,
        sha256: record.sha256,
        bytes: new Uint8Array(file.bytes),
      });
      surfaceAssets.push({ assetId, handle, sha256: record.sha256 });
    }

    const surface = packSurfaceSnapshotSchemaV1.parse({
      schemaVersion: 1,
      componentId: component.componentId,
      fixture: fixture !== undefined ? fixture : component.testFixtures[0]?.values ?? {},
      state: state ? state.values : component.initialState,
      assets: surfaceAssets,
    });
    validatePackPreviewCommand({
      schemaVersion: 1,
      binding,
      kind: "render",
      snapshot: surface,
    }, binding, previewComponent);
    return {
      binding,
      component: previewComponent,
      profile,
      build,
      entryPath: consumerExample?.entryPath ?? `build/${component.componentId}.js`,
      snapshot: surface,
      resources,
      assets,
      ...(consumerExample ? {
        consumerExample: {
          index: consumerExample.index,
          componentFixtures: consumerExample.componentFixtures,
          profileId: consumerExample.profileId,
          stateId: consumerExample.stateId,
        },
      } : {}),
    };
  }

  private setPreviewTerminal(
    status: "blocked" | "failed" | "closed",
    issue: PackFindingV1,
    binding: PackPreviewBindingV1 | null,
    componentId: string,
  ): PackWorkspaceSnapshotV1 {
    const diagnostic = packFindingSchemaV1.parse({ ...issue, componentId, path: null });
    this.setPreviewSnapshot({
      ...this.snapshot,
      revision: this.snapshot.revision + 1,
      preview: packPreviewStateSchemaV1.parse({
        schemaVersion: 1,
        status,
        binding,
        findings: [diagnostic],
      }),
      findings: [...this.snapshot.findings, diagnostic].slice(-packLimitsV1.diagnostics),
    });
    return this.currentSnapshot();
  }

  private finishPreview(
    active: ActivePreview,
    status: "blocked" | "failed" | "closed",
    issue: PackFindingV1,
  ): PackWorkspaceSnapshotV1 {
    if (this.activePreview !== active) return this.currentSnapshot();
    this.activePreview = undefined;
    const diagnostic = packFindingSchemaV1.parse({
      ...issue,
      componentId: issue.componentId ?? active.component.componentId,
    });
    this.setSnapshot({
      ...this.snapshot,
      preview: packPreviewStateSchemaV1.parse({
        schemaVersion: 1,
        status,
        binding: active.binding,
        ...previewMode(active),
        findings: [diagnostic],
      }),
      findings: [...this.snapshot.findings, diagnostic].slice(-packLimitsV1.diagnostics),
    });
    return this.currentSnapshot();
  }

  cancelLibraryAcceptance(): void {
    const active = this.activeAcceptance;
    if (active) {
      this.activeAcceptance = undefined;
      active.controller.abort();
    }
    const validation = this.activeValidation;
    if (validation) {
      this.activeValidation = undefined;
      validation.controller.abort();
    }
  }

  private assertNoOperation(message: string): void {
    if (this.activeBuild || this.activeAcceptance || this.activeValidation || this.savingReference || this.savingEvidenceReview) {
      throw new PackCreatorError("stale-identity", message);
    }
  }

  private isCurrentBuild(active: ActiveBuild): boolean {
    return !active.controller.signal.aborted && this.isCurrentBuildOwner(active);
  }

  private isCurrentBuildOwner(active: ActiveBuild): boolean {
    const candidate = this.snapshot.candidate;
    return this.activeBuild === active &&
      this.snapshot.workspaceId === active.workspaceId &&
      this.snapshot.revision === active.workspaceRevision &&
      candidate?.candidateId === active.candidateId &&
      candidate.revision === active.candidateRevision &&
      candidate.contentHash === active.candidateHash;
  }

  private isCurrentAcceptance(active: ActiveAcceptance): boolean {
    const candidate = this.snapshot.candidate;
    return !active.controller.signal.aborted &&
      this.activeAcceptance === active &&
      this.snapshot.workspaceId === active.workspaceId &&
      this.snapshot.revision === active.workspaceRevision &&
      candidate?.candidateId === active.candidateId &&
      candidate.revision === active.candidateRevision &&
      candidate.contentHash === active.candidateHash;
  }

  private isCurrentValidation(active: ActiveValidation): boolean {
    const candidate = this.snapshot.candidate;
    return !active.controller.signal.aborted &&
      this.activeValidation === active &&
      this.snapshot.workspaceId === active.workspaceId &&
      this.snapshot.revision === active.workspaceRevision &&
      candidate?.candidateId === active.candidateId &&
      candidate.revision === active.candidateRevision &&
      candidate.contentHash === active.candidateHash;
  }

  private async generate(requestId: string, active: ActiveRequest): Promise<void> {
    let modelCalled = false;
    try {
      const context = await preparePackCreatorModelContext(
        this.snapshot.brief,
        active.review,
        active.review.binding,
        this.snapshot.selectedEvidence,
        this.dependencies.evidenceReader,
        active.controller.signal,
      );
      if (!this.isCurrent(active)) return;
      modelCalled = true;
      const raw = await this.dependencies.model.generatePackCandidate(
        context.prompt,
        active.review.modelId,
        context.attachments,
        active.controller.signal,
      );
      if (!this.isCurrent(active)) return;
      const selection = candidateSelection(active.review, this.snapshot.selectedEvidence);
      const parsedOutput = validatePackCandidateOutput(raw, selection);
      const output = validatePackCandidateOutput({
        ...parsedOutput,
        files: redactCandidateDesignFiles(parsedOutput.files),
      }, selection);
      if (output.findings.some((item) => item.severity === "error")) {
        throw new PackCreatorError("model-failure", "The model returned a candidate with blocking findings.");
      }
      if (!same(output.identity.product, this.snapshot.brief.product) ||
          !same(output.compatibility, this.snapshot.brief.requestedCompatibility)) {
        throw new PackCreatorError("schema-failure", "The candidate changed the selected product or compatibility.");
      }
      const candidateId = this.snapshot.candidate?.candidateId ?? makeId("candidate");
      const candidateRevision = (this.snapshot.candidate?.revision ?? -1) + 1;
      const contentHash = computePackCandidateHash(output, this.sha256);
      const draftPackage = buildDraftPackage(
        output,
        candidateId,
        candidateRevision,
        context.evidence,
        this.sha256,
        this.snapshot.captureSession,
      );
      if (!this.isCurrent(active)) return;
      const completed = validatePackWorkspaceSnapshot({
        ...this.snapshot,
        revision: this.snapshot.revision + 1,
        request: { ...this.snapshot.request!, status: "completed" },
        progress: [{
          sequence: 0,
          requestId,
          stepId: null,
          status: "started",
          message: "Creating the Pack source candidate.",
        }, {
          sequence: 1,
          requestId,
          stepId: null,
          status: "completed",
          message: "An editable Pack source candidate is ready to review.",
        }],
        candidate: { candidateId, revision: candidateRevision, contentHash, output },
        build: null,
        preview: packPreviewStateSchemaV1.parse({ schemaVersion: 1, status: "not-run" }),
        findings: output.findings,
      }, this.sha256);
      this.draftPackage = draftPackage;
      this.evidenceMaterials = context.evidence;
      this.setSnapshot(completed);
      if (this.activeRequest === active) this.activeRequest = undefined;
    } catch (error) {
      if (!this.isCurrent(active)) return;
      const code: PackFindingV1["code"] = error instanceof PackCreatorError ? error.code
        : error instanceof Error && error.name === "PackContractError" ? "schema-failure"
        : modelCalled ? "model-failure" : "required-evidence";
      const message = code === "schema-failure"
        ? error instanceof Error ? error.message : "The model output did not match the Pack candidate contract."
        : code === "required-evidence"
        ? "Selected evidence was not available for this Pack request."
        : code === "limit-reached"
        ? "The Pack candidate exceeded a configured limit."
        : "The Pack source request did not complete.";
      this.setSnapshot({
        ...this.snapshot,
        revision: this.snapshot.revision + 1,
        request: { ...this.snapshot.request!, status: "failed" },
        progress: [{
          sequence: 0,
          requestId,
          stepId: null,
          status: "started",
          message: "Creating the Pack source candidate.",
        }, {
          sequence: 1,
          requestId,
          stepId: null,
          status: "failed",
          message,
        }],
        findings: [...this.snapshot.findings, finding(code, message)].slice(-packLimitsV1.diagnostics),
      });
      if (this.activeRequest === active) this.activeRequest = undefined;
    }
  }

  private isCurrent(active: ActiveRequest): boolean {
    return !active.controller.signal.aborted &&
      this.activeRequest === active &&
      this.snapshot.request?.requestId === active.requestId &&
      this.snapshot.revision === active.workspaceRevision &&
      this.snapshot.request.status === "generating";
  }

  private currentBinding(): PackWorkspaceBindingV1 {
    return {
      workspaceId: this.snapshot.workspaceId,
      expectedWorkspaceRevision: this.snapshot.revision,
      requestId: this.snapshot.request?.requestId ?? null,
      candidateId: this.snapshot.candidate?.candidateId ?? null,
      expectedCandidateRevision: this.snapshot.candidate?.revision ?? null,
      candidateHash: this.snapshot.candidate?.contentHash ?? null,
      browserEpoch: null,
    };
  }

  private availableEvidenceMaterial(receipt: PackEvidenceReceiptV1): PreparedPackEvidenceV1 | undefined {
    const material = this.evidenceMaterials.get(receipt.evidenceId);
    if (material && hasEvidenceBytes(material, this.sha256)) return material;
    const content = this.dependencies.evidenceReader.peek?.(receipt);
    if (!content) return undefined;
    const prepared = { receipt, ...content };
    if (!hasEvidenceBytes(prepared, this.sha256)) return undefined;
    this.evidenceMaterials.set(receipt.evidenceId, prepared);
    this.missingEvidence.delete(receipt.evidenceId);
    return prepared;
  }

  private async selectedEvidenceForSave(
    receipts: readonly PackEvidenceReceiptV1[],
  ): Promise<PreparedPackEvidenceV1[]> {
    const evidence = await Promise.all(receipts.map(async (receipt) => {
      const material = this.availableEvidenceMaterial(receipt);
      if (material) return { receipt, bytes: new Uint8Array(material.bytes), mimeType: material.mimeType,
        ...(material.licenseBytes ? { licenseBytes: new Uint8Array(material.licenseBytes) } : {}) };
      if (this.missingEvidence.has(receipt.evidenceId) || receipt.review === "rejected") return null;
      return { receipt, ...await this.dependencies.evidenceReader.read(receipt) };
    }));
    return evidence.filter((item) => item !== null);
  }

  private publishDraftAndSnapshot(
    draftPackage: PackDraftPackageV1,
    value: unknown,
  ): void {
    const snapshot = validatePackWorkspaceSnapshot(value, this.sha256);
    this.draftPackage = draftPackage;
    this.publishSnapshot(snapshot);
  }

  private setSnapshot(value: unknown): void {
    this.publishSnapshot(validatePackWorkspaceSnapshot(value, this.sha256));
  }

  private publishSnapshot(snapshot: PackWorkspaceSnapshotV1): void {
    this.snapshot = snapshot;
    const active = this.activePreview;
    if (active && !active.closingForWorkspace && !this.isCurrentPreviewBinding(active.binding)) {
      active.closingForWorkspace = true;
      void (async () => {
        try {
          if (active.handle) await active.handle.close();
          else await this.dependencies.previewHost?.closeBinding(active.binding, "stale");
          if (this.activePreview === active) this.activePreview = undefined;
        } catch {
          active.closingForWorkspace = false;
          console.error("Pack preview cleanup could not be confirmed.");
        }
      })();
    }
    for (const listener of this.snapshotListeners) {
      try {
        listener(this.currentSnapshot());
      } catch (error) {
        console.error("Pack workspace snapshot listener failed:", error);
      }
    }
  }

  private snapshotAfterDraftRevision(): PackWorkspaceSnapshotV1 {
    const preview = this.snapshot.preview;
    let nextPreview = preview;
    if (preview.status === "initializing" || preview.status === "ready") {
      nextPreview = packPreviewStateSchemaV1.parse({
        schemaVersion: 1,
        status: "closed",
        binding: null,
        findings: [finding("stale-identity", "The Pack changed while the preview was open.", "info")],
      });
    } else if (preview.status !== "not-run" && preview.binding) {
      nextPreview = packPreviewStateSchemaV1.parse({ ...preview, binding: null });
    }
    return {
      ...this.snapshot,
      revision: this.snapshot.revision + 1,
      preview: nextPreview,
      browser: null,
    };
  }

  private packageEvidence(
    draftPackage: PackDraftPackageV1,
    sourceReceipts: readonly PackEvidenceReceiptV1[] = [],
  ): Map<string, PreparedPackEvidenceV1> {
    const files = new Map(draftPackage.files.map((file) => [file.path, file.bytes]));
    const inventory = new Map(draftPackage.manifest.files.map((file) => [file.path, file]));
    const result = new Map<string, PreparedPackEvidenceV1>();
    for (const receipt of sourceReceipts) {
      const reference = draftPackage.manifest.references.find((item) =>
        item.evidenceId === receipt.evidenceId);
      if (reference && !("filePath" in reference)) {
        result.set(receipt.evidenceId, {
          receipt,
          bytes: new Uint8Array(),
          mimeType: receipt.representation === "screenshot" ? "image/png" : "text/plain",
        });
      }
    }
    for (const receipt of draftPackage.manifest.references) {
      if (!("filePath" in receipt) || !receipt.filePath ||
          receipt.schemaVersion !== 1) continue;
      const bytes = files.get(receipt.filePath);
      const record = inventory.get(receipt.filePath);
      if (!bytes || !record) throw new Error("The saved Pack evidence file is missing.");
      result.set(receipt.evidenceId, {
        receipt,
        bytes,
        mimeType: record.mime,
      });
    }
    return result;
  }
}
