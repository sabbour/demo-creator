import { isPendingOriginApprovalError } from "./copilot.js";
import { createHash, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { isDeepStrictEqual } from "node:util";
import type { Tool } from "@microsoft/copilot-sdk";
import { z } from "zod";
import { parse as parsePublicSuffix } from "tldts";
import type {
  DirectorDecisionRecord,
  DirectorDecisionState,
} from "../shared/director-decisions.js";
import {
  captureIdentityGap,
  type PackCaptureResponseBindingResult,
  type PackCaptureResponseRead,
  type PackCaptureTuple,
  captureIdentityReasonMessage,
  captureIdentityTupleReason,
} from "../shared/pack-capture-identity.js";
import {
  packDependencySearchRequestSchemaV1,
} from "../shared/pack-dependency.js";
import {
  packBriefSchemaV1,
  packCoveragePlanSchemaV1,
  packCreationTaskSchemaV1,
  packWorkspaceIntakeSchemaV1,
  packSendReviewSchemaV1,
  packDescribeTextDifference,
  packUsesLocalPatternDiagnostics,
  packUsesLocalTextDiagnostics,
  type PackSendReviewV1,
  type PackCreationTaskV1,
  type PackSaveAcknowledgementV1,
  packWorkspaceBindingSchemaV1,
  type PackWorkspaceIntakeV1,
  type PackCreatorCommandV1,
  type PackWorkspaceBindingV1,
  type PackWorkspaceSnapshotV1,
  packCoverageStates,
} from "../shared/pack-creator.js";
import {
  captureReviewBlocker,
  componentCaptureGroup,
  componentCoverageMessage,
  componentFidelityCaptureAction,
  componentFidelityInputKey,
  componentFidelityReason,
  componentFidelitySafeDiagnostic,
  componentPackCoverage,
  isComponentFidelityEvidence,
  isFullViewportCapture,
  packDesignValuesSchemaV1,
} from "../shared/pack-component-coverage.js";
import {
  packComponentFullyMaskedEvidenceV1,
  packFullyMaskedComparisonReasonV1,
  packFullyMaskedComparisonRecoveryV1,
} from "../shared/pack-usability.js";
import {
  packChatChangeSetRequestSchemaV1,
  packChatCanvasEditRequestSchemaV1,
  packChatPrepareRequestSchemaV1,
  packChatResponseSchemaV1,
  packIconChatChangeSchemaV2,
  packIconAcquisitionChangeSchemaV2,
  packIconChatResponseSchemaV2,
  packChatReviewSchemaV1,
  packChatPackReferenceSchemaV1,
  type PackChatPackReferenceV1,
  packChatSendRequestSchemaV1,
  packChatStateSchemaV1,
  packChatStopRequestSchemaV1,
  packChatWorkspaceChangeSchemaV1,
  packChoiceCardSchemaV1,
  packChoiceSpecSchemaV1,
  resolvePackChoiceRequestSchemaV1,
  type PackChatExecutionMode,
  type PackChoiceCardV1,
  type PackChoiceSpecV1,
  type ResolvePackChoiceResultV1,
  createPackChatState,
  samePackChatBinding,
  type PackChatChangeSetV1,
  type PackIconChatChangeV2,
  type PackIconChatChangeSetV2,
  type PackChatReviewV1,
  type ActivePackChatRequestV1,
  packChatSteerRequestSchemaV1,
  type PackChatSteerResultV1,
  type PackChatStateV1,
  type PackChatMessageV1,
  type PackChatWorkspaceChangeV1,
  type PackChatWorkspaceChangeSetV1,
} from "../shared/pack-chat.js";
import {
  sanitizePackChatActivityText,
  sanitizePackChatToolCallId,
  type PackChatActivityUpdate,
} from "../shared/pack-chat-activity.js";
import {
  PackDownloadSourceService,
  type PackDownloadWorkspaceContext,
} from "./pack-download-sources.js";
import {
  packChatToolStatusSchemaV1,
  type PackChatToolStatusV1,
} from "../shared/pack-chat-tool-status.js";
import {
  chatStreamChannel,
  chatStreamEventSchema,
  type ChatStreamPayload,
  type ChatStreamEvent,
  type ChatTaskBinding,
  type ChatToolExecutionContext,
} from "../shared/chat-stream.js";
import { copilotErrorMessage } from "../shared/copilot-errors.js";
import { agentStopMessage, isAgentStopCause } from "../shared/agent-stop-reasons.js";
import { isToolLoopStopError } from "./agent-tool-loop-guard.js";

const packScopeHandoffMessage = "Scope saved. The Pack stage continues with download tools.";
const componentScopeHandoffMessage = "Scope saved. The Component Pack stage continues with capture tools.";
const scopeHandoffMessage = (kind: PackIntakeStateV1["kind"] | undefined): string =>
  kind === "components" ? componentScopeHandoffMessage : packScopeHandoffMessage;
const componentCandidateContinuationMessage =
  "The first candidate is saved. Continue the screen-first coverage plan with the workspace tools: " +
  "build one representative working screen, reuse its evidence for the needed part and design values, " +
  "preview it, compare its required cases, and expand only for named screen, part, or state commitments. " +
  "Then run pack_build to complete the Pack.";

function packReferencePinIntent(
  message: string,
  reference: PackChatPackReferenceV1,
): "add" | "replace" | null {
  const before = message.slice(0, reference.start);
  const separators = [...before.matchAll(/[\n!?]|\.\s/gu)];
  const boundary = separators.at(-1)?.index ?? -1;
  const clause = before.slice(boundary + 1);
  const afterReference = message.slice(reference.end);
  const sentenceTail = afterReference.split(/[\n!]|\.\s/u, 1)[0]!;
  const sentence = clause + message.slice(reference.start, reference.end) + sentenceTail;
  if (sentence.includes("?")) return null;
  const seededHandoff = reference.kind === "icon-collection" &&
    reference.start === reference.end;
  const verbs = [...sentence.matchAll(
    /\b(use|using|reuse|add|pin|include|replace|upgrade|switch|change|update)\b/giu,
  )];
  const mentionOffset = clause.length;
  const nearest = verbs.reduce<typeof verbs[number] | undefined>((best, candidate) => {
    const candidateDistance = Math.abs(candidate.index! - mentionOffset);
    const bestDistance = best ? Math.abs(best.index! - mentionOffset) : Number.POSITIVE_INFINITY;
    return candidateDistance < bestDistance ? candidate : best;
  }, undefined);
  const verb = nearest?.[1]?.toLocaleLowerCase();
  const verbIndex = nearest?.index ?? -1;
  const localPrefix = verbIndex >= 0 ? sentence.slice(Math.max(0, verbIndex - 32), verbIndex) : "";
  const localVerb = `${localPrefix}${verb ?? ""}`.trim();
  const negated = /\b(?:avoid|ignore|do\s+not|don'?t|not)\s+(?:use|using|reuse|add|pin|include|replace|upgrade|switch|change|update)\b/iu.test(localVerb);
  if (negated) return null;
  if (seededHandoff) {
    const targetedNegation =
      /\b(?:do\s+not|don'?t|avoid|ignore)\s+(?:use|add|pin|include|reuse)\b[^.!?\n]*(?:pack|dependenc|reference)|\b(?:do\s+not|don'?t|avoid|ignore)\s+(?:replace|upgrade|switch|change|update)\b[^.!?\n]*\bdependenc(?:y|ies)\b/iu;
    return targetedNegation.test(message) ? null : "add";
  }
  if (!verb &&
      /\b(build|create|continue|rebuild)\b/iu.test(sentence) &&
      /\b(selected|attached|dependenc(?:y|ies)|references?)\b/iu.test(sentence)) {
    return "add";
  }
  if (!verb) return null;
  return ["replace", "upgrade", "switch", "change", "update"].includes(verb)
    ? "replace"
    : "add";
}

function isShortPackBuildReference(
  message: string,
  reference: PackChatPackReferenceV1,
): boolean {
  if (/\b(?:do\s+not|don'?t|avoid|ignore|not)\s+(?:use|reuse|add|pin|include)\b/iu.test(message) ||
      /\b(?:do\s+not|don'?t|avoid|ignore|not)\s+(?:replace|upgrade|switch|change|update)\b[^.!?\n]*\bdependenc(?:y|ies)\b/iu.test(message)) {
    return false;
  }
  const clause = message.slice(0, reference.start);
  const tail = message.slice(reference.end);
  return !/[?]/u.test(message) &&
    !/\b(add|pin|include|replace|upgrade|switch|change|update|use|reuse)\b/iu.test(clause) &&
    /\b(build|create|continue|rebuild)\b/iu.test(tail);
}

import {
  packEvidenceReceiptSchemaV1,
  packAuthorableFileRoleSchemaV1,
  packHashSchema,
  packIdSchema,
  packLimitsV1,
  packLimitsDependencyV1,
  packPathSchema,
  packCandidateOutputJsonSchemaV1,
  packComponentSchemaV1,
  type PackComponentV1,
  packPatternsSchemaV1,
  packRuntimeProfileV1,
  type PackCandidateOutputV1,
  type PackJsonValue,
  packVersionFieldError,
  packVersionSchema,
  packTextSchema,
  normalizePackVersion,
  isAcceptedPackEvidenceReview,
  sanitizeSiteBuildId,
  type PackEvidenceAutoMaskV1,
  type PackEvidenceReceiptV1,
  type PackLibraryRecordV1,
  type PackSourceFileV1,
} from "../shared/packs.js";
import {
  packBrowserCapturePreviewSchemaV1,
  packBrowserCaptureRequestSchemaV1,
  packBrowserCaptureDiscardSchemaV1,
  packBrowserEvidenceReviewSchemaV1,
  packAgentEvidenceDecisionSchemaV1,
  acceptedPackBrowserItemSchemaV1,
  packSendDisclosureSchemaV1,
  packCreationTaskStartResultSchemaV1,
  packEvidenceSelectionSchemaV1,
  type PackEvidenceDisclosureV1,
  type PackEvidenceReviewItemV1,
  type PackCreationTaskStartResultV1,
  type PackLibraryAcceptancePreviewV1,
  type PackBrowserCapturePreviewV1,
  type AcceptedPackBrowserItemV1,
  type PackSendDisclosureV1,
  type PackWorkspaceListItemV1,
} from "../shared/pack-creator-api.js";
import {
  isAllowedPublicReferenceUrl,
  type ReferenceBrowserCapture,
} from "../shared/reference-browser.js";
import { packPreviewStateSchemaV1 } from "../shared/pack-runtime.js";
import {
  validatePackCreatorCommand,
  validatePackCandidateOutput,
  validatePackWorkspaceSnapshot,
  validatePackLocalValue,
  computePackCandidateHash,
  type PackCandidateSelectionV1,
  type PackSha256V1,
} from "../shared/pack-validation.js";
import {
  assembleAgentTaskRuntime,
  formatAgentDisclosure,
  resolveAgentRuntimeDirectory,
} from "./agent-runtime.js";
import {
  packBriefHash,
  preparePackCreatorModelContext,
  readSelectedPackEvidence,
  type PreparedPackEvidenceV1,
} from "./pack-creator-tools.js";
import {
  PackCreatorError,
  PackCreatorService,
  stripEvidenceFromCandidateOutput,
  type PackCreatorModel,
  type PackAcceptanceCheckRunnersV1,
} from "./pack-creator-service.js";
import { PackCreatorEvidenceStore } from "./pack-creator-evidence.js";
import type { PackConsumerSmokeAdapter } from "./pack-consumer-smoke-test.js";
import {
  PackCreatorBrowserOwnerRegistry,
  type PackIntakeBrowserOwnerBinding,
  type PackWorkspaceBrowserOwnerBinding,
  type PackBrowserOwnerBinding,
} from "./pack-creator-owner.js";
import type { PackBuildService } from "./pack-build-service.js";
import type {
  MxcPackBuildWorkerService,
  PackWorkspaceOperationV1,
} from "./pack-build-worker.js";
import type { PackLibraryStore } from "./pack-library-store.js";
import type { DirectorPackInventory } from "./director-ipc.js";
import type { PackDraftPackageV1, PackStore } from "./pack-store.js";
import type { ReferenceBrowserWindow } from "./reference-browser.js";
import type { PackPreviewHost } from "./pack-preview-host.js";
import type { PackPreviewBindingV1, PackPreviewEventV1 } from "../shared/pack-runtime.js";
import type { PackWorkspaceOwner } from "../shared/pack-workspace-ipc.js";
import type {
  PackIconCollectionWorkspaceSnapshotV2,
} from "../shared/pack-icon-collection.js";
import {
  normalizePackIconDiscoveredInventoryV2,
  packIconCollectionIntakeSchemaV2,
} from "../shared/pack-icon-collection.js";
import type { PackIconCollectionWorkspaceService } from "./pack-icon-collection-workspace.js";
import type { PackBrowserIconInventorySummaryV2 } from "./browser-agent-control.js";
import {
  composePackAnswerDraft,
  createPackIntakeState,
  packIntakeAnswerRequestSchemaV1,
  packIntakeCreateRequestSchemaV1,
  packIntakePrepareRequestSchemaV1,
  packIntakeReferenceRequestSchemaV1,
  packIntakeScopeSchemaV1,
  packIntakeScopeUpdateRequestSchemaV1,
  packIntakeResponseSchemaV1,
  packIntakeReviewSchemaV1,
  packIntakeSendRequestSchemaV1,
  packIntakeStateSchemaV1,
  type PackIntakeScopeV1,
  packIntakeStopRequestSchemaV1,
  type PackIntakeReviewV1,
  type PackIntakeStateV1,
} from "../shared/pack-intake.js";
import {
  packLibraryChatDecisionSchemaV1,
  packLibraryChatPrepareRequestSchemaV1,
  packLibraryChatReviewSchemaV1,
  packLibraryChatSendRequestSchemaV1,
  packLibraryChatStateSchemaV1,
  packLibraryChatStopRequestSchemaV1,
  type PackLibraryChatReviewV1,
  type PackLibraryChatStateV1,
} from "../shared/pack-library-chat.js";
import {
  validateConversationRecord,
  type ConversationRecord,
} from "../shared/conversation.js";
import { validateA2UIMessageStrings } from "./a2ui.js";
import {
  alignPngPair,
  compareComponentPngs,
  componentCaptureLimits,
  comparePatternStructure,
  compareTextRuns,
  withTextCheck,
  type TextRun,
  decodeRgbaPng,
  encodeRgbaPng,
  pairedComponentStructureDataGap,
  type ComponentScreenshotComparison,
  type PairedComponentStructure,
  type PairedComponentTarget,
} from "./component-capture-tools.js";
import {
  redactCandidateDesignFiles,
  redactDesignFileContent,
  redactErrorText,
} from "./capture-redaction.js";
import {
  applyCaptureMasks,
  inwardPixelCrop,
  cropPng,
  planCaptureMasks,
  type CaptureMaskScan,
} from "./capture-auto-mask.js";
import { resolveCaptureSurface, resolveCaptureTarget } from "./capture-surface.js";
import { CaptureTargetFailures } from "./capture-target-failures.js";
import {
  captureFixtureFor,
  captureTextBoxes,
  capturedContentFromScan,
  resolveCaptureTokens,
  summarizeCapturedContent,
  type CapturedContent,
} from "./capture-content.js";
import { callPathOf } from "./call-path.js";
import { renderSafeSvg } from "./safe-media.js";
import { isPackCaptureTimeoutError, packCaptureCoordinator } from "./pack-capture-coordinator.js";
import { toolResultByteLimit } from "./agent-tool-loop-guard.js";

interface OpenPackWorkspace {
  service: PackCreatorService;
  evidenceStore: PackCreatorEvidenceStore;
  unsubscribe: () => void;
  owner: PackBrowserOwnerBinding | undefined;
  bindingOwner: boolean;
}

type PackChatWorkspace =
  | { kind: "component"; workspace: OpenPackWorkspace }
  | { kind: "icons"; service: PackIconCollectionWorkspaceService };

interface ActivePackCreationTask {
  taskId: string;
  workspace: OpenPackWorkspace;
  modelId: string;
  controller: AbortController;
  completion: Promise<void> | null;
  stopOperation: Promise<PackCreationTaskV1> | null;
}

interface PendingPackChatReview {
  workspace: PackChatWorkspace;
  review: PackChatReviewV1;
  stateRevision: number;
  context: string;
  preserveDraft: boolean;
  mode: PackChatExecutionMode;
  packReferences: PackChatPackReferenceV1[];
  attachments: import("../shared/resources.js").ResourceBlob[];
  evidence: Map<string, PreparedPackEvidenceV1>;
  /** The request that this host-made continuation extends. Its Stop also stops the continuation. */
  continuationOf?: string;
}

interface ActivePackChatRequest extends PendingPackChatReview {
  controller: AbortController;
  completion: Promise<PackChatStateV1> | null;
  canvasToolUpdated: boolean;
  startedAt: string;
  dependencyChangeSetId?: string;
  dependencyBaseline?: PackCandidateOutputV1["dependencies"];
  selfCommitDepth?: number;
  events: ChatStreamEvent[];
  pendingSteering?: {
    clientTurnId: string;
    messageId?: string;
    cancel?: () => void;
    interrupt(): void;
  };
  requestedDownload?: {
    inventory: PackBrowserIconInventorySummaryV2;
    change: z.infer<typeof packIconAcquisitionChangeSchemaV2>;
  };
}

interface ComponentPackContinuation {
  requestId: string;
  stopped: boolean;
  done: Promise<void>;
  running?: ActivePackChatRequestV1 | undefined;
  consumerCheckController?: AbortController | undefined;
  ownerGeneration?: number | undefined;
  waitingForReview?: {
    binding: PackWorkspaceBindingV1;
    startedAt: string;
    message: string;
    mode: "autopilot";
    events: ChatStreamEvent[];
    resolve(accepted: boolean): void;
    settled: boolean;
  } | undefined;
}

interface PendingPackIntakeReview {
  review: PackIntakeReviewV1;
  context: string;
  preserveDraft: boolean;
  mode: PackChatExecutionMode;
  automaticContinuation?: boolean;
}

interface ActivePackIntakeRequest extends PendingPackIntakeReview {
  controller: AbortController;
  completion: Promise<PackIntakeStateV1> | null;
  stateRevision: number;
  canvasToolUpdated: boolean;
  requestedDownload?: {
    inventory: PackBrowserIconInventorySummaryV2;
    change: z.infer<typeof packIconAcquisitionChangeSchemaV2>;
  };
  autoPromotion?: boolean;
  selfCommitDepth?: number;
  /** Set when an icon scope became complete; Main ends setup and continues in the Pack stage. */
  scopeHandoff?: boolean;
  /** Set when the setup agent called `pack_download_icons`; setup then finishes the download itself. */
  downloadCalled?: boolean;
}

interface PendingPackIntakeWorkspace {
  intakeId: string;
  revision: number;
  workspaceKind: "components" | "icons";
  snapshot: PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2;
  messages: PackChatStateV1["messages"];
  draft: string;
  state: PackIntakeStateV1;
  sourceOwner: PackIntakeBrowserOwnerBinding;
}

interface PendingPackLibraryChatReview {
  review: PackLibraryChatReviewV1;
  context: string;
  browser: {
    browserId: string;
    ownerGeneration: number;
    navigationGeneration: number;
    pageRevision: number;
    address: string;
  } | null;
}

interface ActivePackLibraryChatRequest extends PendingPackLibraryChatReview {
  controller: AbortController;
  completion: Promise<{
    state: PackLibraryChatStateV1;
    decision: z.infer<typeof packLibraryChatDecisionSchemaV1>;
    admittedIntake: PackIntakeStateV1 | null;
  }> | null;
  stateRevision: number;
}

interface ComponentCoverageProgress {
  bestCoverage: number[];
  matchedCases: Set<string>;
  turnsWithoutCoverage: number;
}

interface ComponentContinueApproval {
  choiceId: string;
  binding: PackWorkspaceBindingV1;
  ownerGeneration: number | undefined;
  workspace: OpenPackWorkspace;
  review: PackChatReviewV1;
  nextCount: number;
  autopilot: boolean;
  coverageProgress: ComponentCoverageProgress;
}

interface ActivePackChoiceRequest {
  controller: AbortController;
  requestId: string;
  owner: import("../shared/pack-chat.js").PackChoiceOwnerV1;
  completion: Promise<ResolvePackChoiceResultV1>;
}

const sha256: PackSha256V1 = (bytes) =>
  createHash("sha256").update(bytes).digest("hex");
const maxPendingBrowserCaptureBytes = 32 * 1024 * 1024;
const pairedCaptureSizeGap = "The page structure and styles reached their size limit. Capture the missing required parts in smaller child regions.";

function captureRead(value: PackCaptureResponseBindingResult | null | undefined): PackCaptureResponseRead {
  if (!value) return { tuple: null, reason: "observation-unavailable" };
  if ("tuple" in value) return value;
  return { tuple: value, reason: captureIdentityTupleReason(value) };
}

function captureBuildGap(value: PackCaptureResponseBindingResult | null | undefined): string | null {
  const { tuple, reason } = captureRead(value);
  if (reason) return captureIdentityReasonMessage(reason);
  if (!tuple?.documentHash) {
    return captureIdentityReasonMessage("document-body-missing");
  }
  return tuple.missingResources
    ? captureIdentityReasonMessage("resource-body-missing")
    : captureIdentityGap({ origin: new URL(tuple.documentUrl).origin, tuples: [tuple] });
}
const queuedIconDownloadNextStep =
  "Do not call any more tools. Return your final answer now. Demo Creator downloads and builds the icons after your response.";
const queuedIconDownloadToolError =
  "The download is queued. Do not call any more tools. Return your final answer now.";

function packPromotionError(error: unknown, cleanupFailures: Error[]): Error {
  const original = copilotErrorMessage(error);
  if (cleanupFailures.length === 0) {
    return error instanceof Error ? error : new Error(original);
  }
  return new Error(
    `${original} Cleanup also failed: ${cleanupFailures.map((item) => item.message).join(" ")}`,
    { cause: error },
  );
}
const pngSignature = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);

/**
 * Adds evidence that component records and design files link to the candidate's selected
 * evidence, so a link to a saved capture is never refused as unknown.
 */
function withReferencedEvidence(
  output: PackCandidateOutputV1,
  snapshot: PackWorkspaceSnapshotV1,
): PackCandidateOutputV1 {
  const rejected = new Set(
    snapshot.selectedEvidence
      .filter((receipt) => receipt.review === "rejected")
      .map((receipt) => receipt.evidenceId),
  );
  output = stripEvidenceFromCandidateOutput(output, rejected);
  const available = new Set(
    snapshot.selectedEvidence
      .filter((receipt) => receipt.review !== "rejected")
      .map((receipt) => receipt.evidenceId),
  );
  const assetEvidenceById = new Map(
    snapshot.selectedEvidence
      .filter((receipt) => receipt.review !== "rejected" && receipt.assetId !== null && receipt.supplyPurposes.includes("pack-asset"))
      .map((receipt) => [receipt.assetId!, receipt.evidenceId]),
  );
  const ids = new Set(output.selectedEvidenceIds.filter((id) => !rejected.has(id)));
  const assetIds = new Set(output.selectedAssetIds);
  const add = (value: unknown) => {
    if (typeof value === "string" && available.has(value)) ids.add(value);
  };
  for (const component of output.components) {
    component.evidenceIds.forEach(add);
    for (const assetId of component.assetIds) {
      if (assetEvidenceById.has(assetId)) assetIds.add(assetId);
    }
  }
  for (const assetId of assetIds) {
    add(assetEvidenceById.get(assetId));
  }
  const visit = (value: unknown, depth: number): void => {
    if (depth > 32 || !value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item, depth + 1));
      return;
    }
    for (const [key, child] of Object.entries(value)) {
      if (key === "evidenceId") add(child);
      else if (key === "evidenceIds" && Array.isArray(child)) child.forEach(add);
      else visit(child, depth + 1);
    }
  };
  for (const file of output.files) {
    if (file.path !== "design/values.json" && file.path !== "design/patterns.json") continue;
    try {
      visit(JSON.parse(file.content), 0);
    } catch {
      // Schema validation reports malformed design records.
    }
  }
  return ids.size === output.selectedEvidenceIds.length &&
      assetIds.size === output.selectedAssetIds.length
    ? output
    : {
        ...output,
        selectedEvidenceIds: [...ids],
        selectedAssetIds: [...assetIds],
      };
}

function modelPackCandidate(
  output: PackCandidateOutputV1, allowedEvidence: ReadonlySet<string>, privateEvidence: readonly string[],
): PackCandidateOutputV1 {
  const remove = new Set([
    ...privateEvidence,
    ...output.selectedEvidenceIds.filter((id) => !allowedEvidence.has(id)),
    ...output.components.flatMap((component) => component.evidenceIds.filter((id) => !allowedEvidence.has(id))),
  ]);
  const redacted = stripEvidenceFromCandidateOutput(output, remove);
  return {
    ...redacted,
    findings: output.findings,
    files: redactCandidateDesignFiles(redacted.files),
  };
}

function modelEvidence(snapshot: PackWorkspaceSnapshotV1): PackEvidenceReceiptV1[] {
  return snapshot.selectedEvidence.filter((receipt) =>
    receipt.review === "reviewed" && receipt.supplyPurposes.includes("model-context") &&
    receipt.provenance?.kind !== "synthetic-browser-fixture");
}

function assertPackChatEvidenceLimit(snapshot: PackWorkspaceSnapshotV1): void {
  if (modelEvidence(snapshot).length > packLimitsV1.modelEvidence) {
    throw new Error(`Pack Chat can send at most ${packLimitsV1.modelEvidence} reviewed evidence records.`);
  }
}

function modelCoveragePlan(plan: PackWorkspaceSnapshotV1["coveragePlan"], allowed: ReadonlySet<string>) {
  if (!plan) return null;
  return {
    ...plan,
    ...(plan.buildingBlocks ? { buildingBlocks: plan.buildingBlocks.map((entry) => ({
      ...entry, evidenceIds: entry.evidenceIds.filter((id) => allowed.has(id)),
    })) } : {}),
    pages: Object.fromEntries(Object.entries(plan.pages).map(([page, entry]) => [
      page, entry && "evidenceIds" in entry
        ? { ...entry, evidenceIds: entry.evidenceIds.filter((id) => allowed.has(id)) } : entry,
    ])),
    components: plan.components.map((component) => ({
      ...component,
      states: Object.fromEntries(Object.entries(component.states).map(([state, entry]) => [
        state, entry && "evidenceIds" in entry
          ? { ...entry, evidenceIds: entry.evidenceIds.filter((id) => allowed.has(id)) } : entry,
      ])),
    })),
  };
}

interface CaptureMasking {
  /** Masked PNG bytes, or null when the capture stays pending for author review. */
  bytes: Uint8Array | null;
  autoMask: PackEvidenceAutoMaskV1;
  /** The element crop in pixels of the full capture, when the capture was cropped. */
  crop?: { x: number; y: number; width: number; height: number };
}

/**
 * Crops a (masked) capture to an element box in CSS pixels and moves its masks into the crop.
 * The crop keeps only whole device pixels inside the element, so no neighbor pixel is compared.
 */
export function cropCaptureMasking(
  masking: CaptureMasking,
  capture: Pick<PackBrowserCapturePreviewV1, "width" | "height" | "bytes">,
  box: { x: number; y: number; width: number; height: number },
  pixelRatio: number,
): CaptureMasking {
  const crop = inwardPixelCrop(box, pixelRatio, capture);
  if (crop.width < 2 || crop.height < 2) {
    throw new Error("The element is not visible in the captured view. Scroll it into view first.");
  }
  const bytes = cropPng(masking.bytes ?? capture.bytes, crop);
  masking.bytes?.fill(0);
  const masks = masking.autoMask.masks.flatMap((mask) => {
    const x = Math.max(mask.x, crop.x);
    const y = Math.max(mask.y, crop.y);
    const maskRight = Math.min(mask.x + mask.width, crop.x + crop.width);
    const maskBottom = Math.min(mask.y + mask.height, crop.y + crop.height);
    return maskRight > x && maskBottom > y
      ? [{ ...mask, x: x - crop.x, y: y - crop.y, width: maskRight - x, height: maskBottom - y }]
      : [];
  });
  return { bytes, autoMask: { ...masking.autoMask, masks }, crop };
}

/** Masks an agent capture, or explains why it must wait for author review. */
function autoMaskCapture(
  capture: PackBrowserCapturePreviewV1,
  scans: ReadonlyArray<CaptureMaskScan | null>,
): CaptureMasking {
  const pending = (reason: string, framesChecked = 0): CaptureMasking => ({
    bytes: null,
    autoMask: { version: 1, status: "pending", reason, framesChecked, masks: [] },
  });
  if (capture.provenance.kind !== "public-web") {
    return pending("Synthetic fixture captures are not masked automatically.");
  }
  if (scans.some((scan) => scan === null)) {
    return pending("Automatic masking is not available for this browser.");
  }
  let address: string;
  try {
    address = new URL(capture.provenance.url).href;
  } catch {
    return pending("The capture address could not be read.");
  }
  const normalized = (scans as CaptureMaskScan[]).map((scan) => {
    try {
      return { ...scan, address: scan.address ? new URL(scan.address).href : "" };
    } catch {
      return { ...scan, address: "" };
    }
  });
  const plan = planCaptureMasks(normalized, { width: capture.width, height: capture.height, address });
  if (plan.status === "pending") return pending(plan.reason, plan.framesChecked);
  let bytes: Uint8Array;
  try {
    bytes = applyCaptureMasks(capture.bytes, plan.masks);
    assertCapturePng(bytes, capture.width, capture.height);
  } catch {
    return pending("The capture image could not be masked.", plan.framesChecked);
  }
  return {
    bytes,
    autoMask: { version: 1, status: "masked", reason: null, framesChecked: plan.framesChecked, masks: plan.masks },
  };
}

function assertCapturePng(
  bytes: Uint8Array,
  width: number,
  height: number,
  decodeImage?: (bytes: Uint8Array) => { width: number; height: number } | null,
): void {
  if (bytes.byteLength < 24 || !pngSignature.every((value, index) => bytes[index] === value)) {
    throw new Error("The redacted capture is not a PNG image.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(16, false) !== width || view.getUint32(20, false) !== height) {
    throw new Error("The redacted capture dimensions changed.");
  }
  const decoded = decodeImage?.(bytes);
  if (decodeImage && (!decoded || decoded.width !== width || decoded.height !== height)) {
    throw new Error("The redacted capture could not be decoded at its reviewed dimensions.");
  }
}

function workspaceBinding(snapshot: PackWorkspaceSnapshotV1): PackWorkspaceBindingV1 {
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

function iconWorkspaceBinding(snapshot: PackIconCollectionWorkspaceSnapshotV2): PackWorkspaceBindingV1 {
  return {
    workspaceId: snapshot.workspaceId,
    expectedWorkspaceRevision: snapshot.revision,
    requestId: null,
    candidateId: snapshot.candidate?.candidateId ?? null,
    expectedCandidateRevision: snapshot.candidate?.revision ?? null,
    candidateHash: snapshot.candidate?.contentHash ?? null,
    browserEpoch: null,
  };
}

export function packChatBinding(
  snapshot: PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2,
): PackWorkspaceBindingV1 {
  return "kind" in snapshot ? iconWorkspaceBinding(snapshot) : workspaceBinding(snapshot);
}

function packChatChangeHash(change: unknown): string {
  return sha256(new TextEncoder().encode(JSON.stringify(change)));
}

function packChatStoredContentHash(
  changeSet: PackChatStateV1["changeSets"][number],
): string {
  if ("change" in changeSet) return changeSet.changeHash;
  if ("brief" in changeSet) return changeSet.briefHash;
  return changeSet.candidateHash;
}

function uniquePackSourceUrls(urls: readonly string[]): string[] {
  const unique = new Map<string, string>();
  for (const value of urls) {
    const url = new URL(value).href;
    if (!unique.has(url)) unique.set(url, url);
  }
  return [...unique.values()].slice(-64);
}

function hasCurrentContentHash(request: unknown, expectedHash: string): boolean {
  const hash = (request as { contentHash?: unknown } | null)?.contentHash;
  return typeof hash === "string" && Boolean(hash.trim()) && hash === expectedHash;
}

const fillerPackResponseValues = new Set([
  "placeholder", "todo", "tbd", "n/a", "none", "null", "...", "filler", "summary",
]);

function inferPackProductName(
  userMessage: string,
  responseMessage: string,
  reference: string | undefined,
  kind: PackIntakeStateV1["kind"],
): string {
  const quoted = [...`${userMessage} ${responseMessage}`.matchAll(/(?:for|called|named)\s+["“']?([^"”'\n,.]{2,80})/giu)]
    .map((match) => match[1]!.trim())
    .find(Boolean);
  if (quoted) return quoted.replace(/\s+(?:with|including)\s.+$/iu, "").trim();
  if (reference) {
    try {
      const hostname = new URL(reference).hostname.replace(/^www\./u, "");
      const label = hostname.split(".")[0]!.replace(/[-_]+/gu, " ");
      return label.replace(/\b\w/gu, (letter) => letter.toLocaleUpperCase());
    } catch {}
  }
  return kind === "icons" ? "Icon collection" : "Component Pack";
}

function inferComponentSurfaces(
  userMessage: string,
  responseMessage: string,
  productName: string,
): string[] {
  const text = `${userMessage} ${responseMessage}`;
  const withMatch = text.match(/\b(?:with|surfaces?|screens?|pages?)\s+(.+?)(?:[.!?]|$)/iu);
  if (withMatch) {
    const surfaces = withMatch[1]!.split(/\s*(?:,|\band\b|;)\s*/iu)
      .map((item) => item.trim())
      .filter((item) => item.length > 0 && item.length <= 2048)
      .slice(0, 64);
    if (surfaces.length) return surfaces;
  }
  const named = ["Dashboard", "Settings"].filter((surface) =>
    new RegExp(`\\b${surface}\\b`, "iu").test(text));
  return named.length ? named : [`${productName || "Product"} main interface`];
}

function normalizedPackText(value: string): string {
  return value.trim().replace(/\s+/gu, " ").toLocaleLowerCase();
}

export function assertMeaningfulPackResponse(
  response: { message: string; changeSet?: { summary: string; change?: unknown } | null | undefined },
  current?: {
    sourceLabel?: string | null;
    brief?: {
      version: string;
      intendedContents: string;
      sourceLabel?: string | undefined;
      sourceIds: readonly string[];
    };
    references?: readonly { referenceId: string; url: string }[];
  },
): void {
  const message = normalizedPackText(response.message);
  if (!message || fillerPackResponseValues.has(message) ||
      fillerPackResponseValues.has(message.replace(/[.!]+$/u, ""))) {
    throw new Error("The response message is placeholder text.");
  }
  if (/\b(type|reply|respond|send|write)\s+(?:["“])?approved(?:["”])?\b/iu.test(message)) {
    throw new Error("The response must use the Pack approval card instead of asking for an Approved reply.");
  }
  if (!response.changeSet) return;
  const summary = normalizedPackText(response.changeSet.summary);
  const summaryWords = summary.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (summaryWords.length < 2 || fillerPackResponseValues.has(summary.replace(/[.!]+$/u, ""))) {
    throw new Error("The changeSet summary needs a real summary of at least two words.");
  }
  const change = response.changeSet.change as {
    kind?: string;
    sourceLabel?: string;
    version?: string;
    intendedContents?: string;
    references?: string[];
  } | undefined;
  if (!change) return;
  if (change.kind === "set-source-label" &&
      normalizedPackText(change.sourceLabel ?? "") ===
        normalizedPackText(current?.sourceLabel ?? "")) {
    throw new Error("The set-source-label proposal does not change the current source label.");
  }
  if (change.kind === "update-brief" && current?.brief) {
    const referenceUrls = (current.references ?? []).map((reference) => reference.url);
    if (change.version === current.brief.version &&
        change.intendedContents === current.brief.intendedContents &&
        normalizedPackText(change.sourceLabel ?? "") === normalizedPackText(current.brief.sourceLabel ?? "") &&
        JSON.stringify(change.references ?? []) === JSON.stringify(referenceUrls)) {
      throw new Error("The update-brief proposal does not change the current brief.");
    }
  }
}

function responseValidationCorrection(error: unknown): string {
  const reason = error instanceof Error ? error.message : String(error);
  return `\n\nYour previous JSON response was rejected: ${reason}. Return a real user-facing message and set changeSet to null when no workspace field changes.`;
}

function staleChoiceMessages<T extends { choice?: PackChoiceCardV1 | undefined }>(
  messages: readonly T[],
  reason: string,
): T[] {
  return messages.map((message) => message.choice?.status === "pending"
    ? { ...message, choice: { ...message.choice, status: "stale" as const, staleReason: reason } }
    : message);
}

const stalePackChoiceMessages = staleChoiceMessages;

function stalePackChoiceChangeSets<T extends { status: string }>(
  changeSets: readonly T[],
  _reason: string,
): T[] {
  return changeSets.map((changeSet) => changeSet.status === "proposed"
    ? { ...changeSet, status: "stale" }
    : changeSet);
}

function choiceCard(
  requestId: string,
  owner: PackChoiceCardV1["owner"],
  spec: PackChoiceSpecV1,
  options: {
    details: string[];
    changeSetId?: string;
    modelId?: string;
    target?: PackChoiceCardV1["target"];
    contentHash?: string;
  },
): PackChoiceCardV1 {
  return packChoiceCardSchemaV1.parse({
    choiceId: `choice-${randomUUID()}`,
    requestId,
    question: spec.question,
    details: options.details,
    options: spec.options.map(({ optionId, label, effect }) => ({ optionId, label, effect })),
    contentHash: options.contentHash ?? packChatChangeHash({
      question: spec.question,
      details: options.details,
      options: spec.options,
      ...(options.target ? { target: options.target } : {}),
    }),
    ...(options.changeSetId ? { changeSetId: options.changeSetId } : {}),
    ...(options.modelId ? { modelId: options.modelId } : {}),
    ...(options.target ? { target: options.target } : {}),
    status: "pending",
    owner,
  });
}

function acquisitionChoice(
  _kind: PackIntakeStateV1["kind"],
  change: z.infer<typeof packIconAcquisitionChangeSchemaV2>,
  workspace: boolean,
): PackChoiceSpecV1 {
  const count = change.kind === "acquire-browser-inventory"
    ? change.expectedCount
    : change.assets.length;
  const full = change.kind === "acquire-browser-assets" ||
    ((change.sourceTotal == null || change.sourceTotal <= count) &&
      !change.unresolved?.length);
  if (count === 0) {
    return packChoiceSpecSchemaV1.parse({
      question: "No icons were found. What should Pack Chat do next?",
      options: [
        { optionId: "retry-discovery", label: "Retry discovery", effect: "retry-discovery" },
        { optionId: "skip", label: "Skip download", effect: "skip" },
      ],
    });
  }
  return packChoiceSpecSchemaV1.parse({
    question: full ? "Download these icons?" : "Discovery found part of the icon library.",
    options: [
      ...(!full ? [{ optionId: "retry-discovery", label: "Retry discovery", effect: "retry-discovery" as const }] : []),
      {
        optionId: "approve-change",
        label: workspace
          ? full ? "Download icons" : `Download ${count} found icons`
          : full ? "Create icon collection and download" : `Create icon collection and download ${count} found icons`,
        effect: "approve-change",
      },
      { optionId: "skip", label: "Skip download", effect: "skip" },
    ],
  });
}

function acquisitionDetails(
  change: z.infer<typeof packIconAcquisitionChangeSchemaV2>,
): string[] {
  const count = change.kind === "acquire-browser-inventory"
    ? change.expectedCount
    : change.assets.length;
  const details = [`Source: ${change.sourceLabel}`, `Icons found: ${count}`];
  if (change.kind === "acquire-browser-inventory") {
    if (change.sourceTotal != null) details.push(`Source total: ${change.sourceTotal}`);
    if (change.sourceTotal != null) details.push(`Difference: ${Math.max(0, change.sourceTotal - count)}`);
    if (change.unresolved?.length) details.push(`Unresolved: ${change.unresolved.join("; ")}`);
  }
  return details;
}

function stateHasChangeSets(
  state: PackIntakeStateV1,
  changeSet: NonNullable<PackIntakeStateV1["changeSets"]>[number] | null,
): boolean {
  return Boolean(state.changeSets || changeSet);
}

// The full component JSON Schema is about 7,000 characters. Tool parameters share the request
// grammar budget with the response schema, so the tool describes the record and the host validates it.
const componentRecordParameter = {
  type: "object",
  description: "One PackComponentV1 record with these fields: componentId; name; sourceEntry (a .tsx path); " +
    "stylePaths (.css paths); fixtureSchema and stateSchema (local object schemas: type, properties, required, " +
    "additionalProperties false); initialState; testFixtures (fixtureId, purpose \"test-data\", values); " +
    "controls (controlId, targetId, operation, payloadSchema, preconditions, assignments, visibleResult, " +
    "semanticTags); targets (at least one ID); supportedStates (at least one: stateId, values); dependencies " +
    "(shells, tokens, themes, layouts, icons as {packId, iconId}); evidenceIds; assetIds.",
  additionalProperties: true,
};

/** Lists schema problems as `path: message`, so an agent can fix a record in one pass. */
export function readableSchemaIssues(error: z.ZodError, limit = 10): string {
  const describe = (issue: z.core.$ZodIssue): string => {
    const where = issue.path.map(String).join(".") || "record";
    if (issue.code === "invalid_union" && issue.errors.length) {
      const closest = issue.errors.reduce((best, branch) => branch.length < best.length ? branch : best);
      const nested = closest[0];
      if (nested) {
        const nestedWhere = [...issue.path, ...nested.path].map(String).join(".");
        return `${where}: no allowed shape matches (closest: ${nestedWhere}: ${nested.message})`;
      }
    }
    return `${where}: ${issue.message}`;
  };
  const listed = error.issues.slice(0, limit).map(describe);
  const remaining = error.issues.length - listed.length;
  return listed.join("; ") + (remaining > 0 ? `; ${remaining} more` : "");
}

function candidateSelection(snapshot: PackWorkspaceSnapshotV1): PackCandidateSelectionV1 {
  return {
    evidenceIds: snapshot.selectedEvidence.map((receipt) => receipt.evidenceId),
    assetIds: snapshot.selectedEvidence
      .filter((receipt) => receipt.assetId !== null && receipt.supplyPurposes.includes("pack-asset"))
      .map((receipt) => receipt.assetId!),
  };
}

type MissingComponentFidelityCase = {
  componentId: string; profileId: string; stateId: string;
  status: "evidence-missing"; nextStep: string;
};

/**
 * Lists the component and pattern fidelity cases that have matching accepted evidence and no
 * result for the current build. The other declared cases count as without evidence.
 */
export function openFidelityCases(start: PackWorkspaceSnapshotV1): {
  componentCases: Array<{ evidenceId: string; componentId: string; profileId: string; stateId: string }>;
  patternCases: Array<{ evidenceId: string; patternId: string; profileId: string; stateId: string }>;
  missingComponents: MissingComponentFidelityCase[];
  withoutEvidence: number;
  failures: string[];
} {
  const cases = {
    componentCases: [] as Array<{ evidenceId: string; componentId: string; profileId: string; stateId: string }>,
    patternCases: [] as Array<{ evidenceId: string; patternId: string; profileId: string; stateId: string }>,
    missingComponents: [] as MissingComponentFidelityCase[],
    withoutEvidence: 0,
    failures: [] as string[],
  };
  const output = start.candidate?.output;
  if (!output) return cases;
  const accepted = start.selectedEvidence.filter((receipt) =>
    receipt.representation === "screenshot" && isAcceptedPackEvidenceReview(receipt));
  for (const component of output.components) {
    for (const profile of output.compatibility.renderProfiles) {
      for (const state of component.supportedStates) {
        const item = { componentId: component.componentId, profileId: profile.profileId, stateId: state.stateId };
        const matches = component.evidenceIds.flatMap((evidenceId) =>
          accepted.filter((receipt) => receipt.evidenceId === evidenceId && isComponentFidelityEvidence(receipt, item, profile)));
        const existing = (start.fidelity ?? []).find((item) =>
          item.componentId === component.componentId &&
          item.profileId === profile.profileId &&
          item.stateId === state.stateId);
        // Re-run a recorded case with the evidence that the agent compared, not another linked capture.
        const receipt = matches.find((item) => item.evidenceId === existing?.evidenceId) ?? matches[0];
        if (!receipt) {
          cases.withoutEvidence++;
          cases.missingComponents.push({ ...item, status: "evidence-missing", nextStep: componentFidelityCaptureAction(item) });
          continue;
        }
        if (existing && packUsesLocalTextDiagnostics(existing) &&
            existing.inputKey === componentFidelityInputKey(start, existing) &&
            existing.evidenceId === receipt.evidenceId) continue;
        cases.componentCases.push({
          evidenceId: receipt.evidenceId,
          componentId: component.componentId,
          profileId: profile.profileId,
          stateId: state.stateId,
        });
      }
    }
  }
  const patternsFile = output.files.find((file) => file.path === "design/patterns.json");
  if (patternsFile) {
    try {
      const parsed = JSON.parse(patternsFile.content) as {
        patterns?: Array<{ patternId: string; evidence?: Array<{ evidenceId: string; profileId: string; stateId: string }> }>;
      };
      const done = new Set((start.patternFidelity ?? []).map((item) =>
        `${item.patternId}\0${item.profileId}\0${item.stateId}\0${item.evidenceId}`));
      for (const pattern of parsed.patterns ?? []) {
        for (const example of pattern.evidence ?? []) {
          if (!accepted.some((item) => item.evidenceId === example.evidenceId)) {
            cases.withoutEvidence++;
            continue;
          }
          const existing = (start.patternFidelity ?? []).find((item) =>
            item.patternId === pattern.patternId &&
            item.profileId === example.profileId &&
            item.stateId === example.stateId &&
            item.evidenceId === example.evidenceId);
          if (done.has(`${pattern.patternId}\0${example.profileId}\0${example.stateId}\0${example.evidenceId}`) &&
              existing && packUsesLocalPatternDiagnostics(existing) &&
              existing.inputKey === componentFidelityInputKey(start, existing)) continue;
          cases.patternCases.push({
            patternId: pattern.patternId,
            evidenceId: example.evidenceId,
            profileId: example.profileId,
            stateId: example.stateId,
          });
        }
      }
    } catch {
      cases.failures.push("design/patterns.json is not valid JSON.");
    }
  }
  return cases;
}

/** The reason that the last preview did not open, for a comparison error. */
function previewBlockReason(snapshot: PackWorkspaceSnapshotV1): string {
  const findings = (snapshot.preview as { findings?: Array<{ message: string }> }).findings ?? [];
  const reason = findings.at(-1)?.message;
  return reason ? ` ${reason}` : "";
}

/**
 * Plans how a component capture records its state: the linked components get the state in
 * supportedStates (starting from their initial state values), and their coverage plan entries
 * name it, so state coverage counts the capture.
 */
export function capturedStateChange(
  snapshot: PackWorkspaceSnapshotV1,
  evidenceId: string,
  stateId: string,
  interaction?: "hover" | "focus" | "open",
): {
  output?: NonNullable<PackWorkspaceSnapshotV1["candidate"]>["output"];
  plan?: NonNullable<PackWorkspaceSnapshotV1["coveragePlan"]>;
  statesAdded?: string[];
  nextStep?: string;
} {
  const output = snapshot.candidate?.output;
  const linked = output?.components.filter((component) => component.evidenceIds.includes(evidenceId)) ?? [];
  if (!output || !linked.length) {
    return {
      nextStep: `Link this capture to its component: list ${evidenceId} in the component's evidenceIds ` +
        `and add state "${stateId}" to its supportedStates with pack_component_write.`,
    };
  }
  const missing = linked.filter((component) =>
    !component.supportedStates.some((state) => state.stateId === stateId));
  const planKey = (packCoverageStates as readonly string[]).includes(stateId)
    ? stateId as (typeof packCoverageStates)[number]
    : interaction === "focus" ? "focus-visible" : interaction ?? null;
  const plan = snapshot.coveragePlan;
  const ids = new Set(linked.map((component) => component.componentId));
  const nextPlan = plan && planKey
    ? {
        ...plan,
        components: plan.components.map((entry) => {
          const current = entry.states[planKey];
          return ids.has(entry.componentId) &&
              !(current?.status === "capture" && current.stateId === stateId)
            ? { ...entry, states: { ...entry.states, [planKey]: { status: "capture" as const, stateId } } }
            : entry;
        }),
      }
    : null;
  return {
    ...(missing.length
      ? {
          output: {
            ...output,
            components: output.components.map((component) => missing.includes(component)
              ? {
                  ...component,
                  supportedStates: [...component.supportedStates,
                    { stateId, values: structuredClone(component.initialState) }],
                }
              : component),
          },
          statesAdded: missing.map((component) => `${component.componentId}:${stateId}`),
          nextStep: "Set the added state's values in the component record so the preview shows this state.",
        }
      : {}),
    ...(nextPlan && JSON.stringify(nextPlan) !== JSON.stringify(plan) ? { plan: nextPlan } : {}),
  };
}

/** Tells the agent to record a page capture in design/patterns.json when no pattern uses it yet. */
export function patternCaptureFollowUp(
  snapshot: PackWorkspaceSnapshotV1,
  evidenceId: string,
  profileId: string,
  stateId: string,
): { nextStep?: string } {
  const file = snapshot.candidate?.output.files.find((item) => item.path === "design/patterns.json");
  if (file?.content.includes(evidenceId)) return {};
  return {
    nextStep: `Before you leave this page, add its pattern to design/patterns.json with evidence ` +
      `{ evidenceId: "${evidenceId}", profileId: "${profileId}", stateId: "${stateId}" } and a layout for that ` +
      "profile and state. Read the shape with pack_record_schema (record: patterns) first.",
  };
}

/** Repair attempts that the agent makes for one failing fidelity case in one turn. */
export const fidelityRepairAttemptsPerTurn = 2;

export interface FidelityRepairNote {
  repaired: boolean;
  repairAttempt: number;
  attemptsLeft: number;
  nextStep: string;
}

export interface FidelityRepairEntry {
  failures: number;
  turn: string | null;
  attemptsThisTurn: number;
  repaired: boolean;
}

/**
 * Adds one comparison result to a case's history. A comparison after a failed one is a repair
 * attempt, and a match after a failure is a repair. Attempts count again in each new turn.
 */
export function advanceFidelityRepair(
  previous: FidelityRepairEntry | undefined,
  turn: string | null,
  matched: boolean,
  warning = false,
  recoveryNextStep?: string,
): { entry: FidelityRepairEntry; note: FidelityRepairNote } {
  const entry = previous
    ? { ...previous }
    : { failures: 0, turn, attemptsThisTurn: 0, repaired: false };
  if (entry.turn !== turn) {
    entry.turn = turn;
    entry.attemptsThisTurn = 0;
  }
  if (warning) {
    return { entry, note: {
      repaired: false, repairAttempt: 0,
      attemptsLeft: Math.max(0, fidelityRepairAttemptsPerTurn - entry.attemptsThisTurn),
      nextStep: "None.",
    } };
  }
  const repairAttempt = entry.failures > 0 && !entry.repaired;
  if (repairAttempt) entry.attemptsThisTurn++;
  const repaired = matched && repairAttempt;
  if (matched) entry.repaired = entry.repaired || repaired;
  else {
    entry.failures++;
    entry.repaired = false;
  }
  const attemptsLeft = Math.max(0, fidelityRepairAttemptsPerTurn - entry.attemptsThisTurn);
  return {
    entry,
    note: {
      repaired,
      repairAttempt: repairAttempt ? entry.attemptsThisTurn : 0,
      attemptsLeft,
      nextStep: matched
        ? "None."
        : recoveryNextStep ?? (attemptsLeft > 0
          ? "Fix the code with the differences above, run pack_build with previewOnly, and compare again."
          : "Leave this case for now and continue with the next page."),
    },
  };
}

/** Automatic continues of one Component Pack request, and of each batch the author approves. */
export const componentPackAutoContinueLimit = 5;
const componentContinueChoice: PackChoiceSpecV1 = {
  question: `The Pack is not complete yet. Continue for ${componentPackAutoContinueLimit} more turns?`,
  options: [
    { optionId: "continue-pack", label: "Continue", effect: "answer" },
    { optionId: "stop-pack", label: "Stop here", effect: "skip" },
  ],
};

function isStoredComponentContinueChoice(message: PackChatMessageV1 | undefined, card: PackChoiceCardV1): boolean {
  return message?.role === "assistant" && message.requestId === card.requestId &&
    /^Automatic continuation paused after \d+ continues\.$/u.test(message.text) &&
    !card.changeSetId && !card.target && card.question === componentContinueChoice.question &&
    card.details.length === 1 && card.details[0]!.startsWith("Remaining gaps: ") &&
    card.options.length === componentContinueChoice.options.length &&
    componentContinueChoice.options.every(({ optionId, label, effect }, index) => {
      const option = card.options[index]!;
      return option.optionId === optionId && option.label === label && option.effect === effect;
    });
}

/**
 * Track draft changes separately from completed coverage. Editing files alone can prepare a
 * later improvement, but must not keep Autopilot running indefinitely.
 */
export function componentPackProgress(snapshot: PackWorkspaceSnapshotV1): {
  fingerprint: string;
  coverage: number[];
  matchedCases: string[];
} {
  const output = snapshot.candidate?.output;
  const coverage = componentPackCoverage(snapshot);
  const milestones = [
    ...coverage.pages.map((item) => item.note !== null ? 1 : item.count),
    ...coverage.design.map((item) => Number(item.count > 0)),
    ...coverage.buildingBlocks.map((item) =>
      Number((item.status === "supported" || item.status === "absent") && !item.gap)),
    coverage.states.count,
    coverage.components.matchedCount,
    coverage.patterns.matchedCount,
  ];
  return {
    fingerprint: sha256(new TextEncoder().encode(JSON.stringify({
      files: (output?.files ?? []).map((file) => [file.path, sha256(new TextEncoder().encode(file.content))]),
      components: output?.components ?? [],
      dependencies: output?.dependencies ?? [],
      milestones,
      matchedCases: coverage.matchedCases,
      build: snapshot.build?.status ?? null,
      // A new gap gets a continuation. Repeating the same failed capture is not progress.
      captureGaps: snapshot.captureSession ? coverage.gaps.map((gap) => gap.suggestedNextAction) : [],
      states: coverage.states.count,
      design: coverage.design.map((item) => item.count),
      fidelity: (snapshot.fidelity ?? []).map((item) =>
        [item.componentId, item.profileId, item.stateId, item.status, item.differingPixelRatio]),
      patternFidelity: (snapshot.patternFidelity ?? []).map((item) =>
        [item.patternId, item.profileId, item.stateId, item.status, item.differingPixelRatio]),
      consumerCheck: snapshot.consumerCheck
        ? [snapshot.consumerCheck.status, snapshot.consumerCheck.kitDigest]
        : null,
    }))),
    coverage: milestones,
    matchedCases: coverage.matchedCases,
  };
}

function componentPackModelGap(snapshot: PackWorkspaceSnapshotV1, gap: string): string {
  for (const result of snapshot.fidelity ?? []) {
    if (result.status !== "differences-found" && result.status !== "evidence-missing") continue;
    if (!packUsesLocalTextDiagnostics(result)) continue;
    const component = snapshot.candidate?.output.components.find((item) => item.componentId === result.componentId);
    const label = `${component?.name ?? result.componentId}: (${result.profileId}, ${result.stateId})`;
    if (!gap.startsWith(`${label} `)) continue;
    if (packComponentFullyMaskedEvidenceV1(result)) {
      return `${label} ${packFullyMaskedComparisonReasonV1}`;
    }
    const diagnostic = componentFidelitySafeDiagnostic(result);
    return `${label} ${diagnostic ? componentFidelityReason(result, null, diagnostic.hotspots) :
      result.status === "differences-found" ? "The text check found differences." :
        "Run a current comparison for this component."}`;
  }
  for (const result of snapshot.patternFidelity ?? []) {
    if (result.status !== "differences-found" && result.status !== "evidence-missing") continue;
    if (!packUsesLocalPatternDiagnostics(result)) continue;
    const file = snapshot.candidate?.output.files.find((item) => item.path === "design/patterns.json");
    let pattern: { name: string } | undefined;
    if (file) {
      try {
        const parsed = JSON.parse(file.content) as { patterns?: Array<{ patternId: string; name: string }> };
        pattern = parsed.patterns?.find((item) => item.patternId === result.patternId);
      } catch {
        // Coverage already reports invalid pattern JSON; use the case ID for the model.
      }
    }
    const label = `${pattern?.name ?? result.patternId}: (${result.profileId}, ${result.stateId})`;
    if (!gap.startsWith(`${label} `)) continue;
    if (result.reason === packFullyMaskedComparisonReasonV1) {
      return `${label} ${packFullyMaskedComparisonReasonV1}`;
    }
    return `${label} ${result.status === "differences-found" ? "The page or form differs from the reviewed screenshot." :
      "Run a current comparison for this page."}`;
  }
  return gap;
}

/** The gaps that keep a Component Pack from completion. Empty when the Pack is complete. */
export function componentPackRemainingGaps(snapshot: PackWorkspaceSnapshotV1): string[] {
  const coverage = componentPackCoverage(snapshot);
  const gaps = [...coverage.blockers, ...coverage.fidelityMissing,
    ...coverage.residualGaps.map((gap) => componentPackModelGap(snapshot, gap))];
  if (!gaps.length && snapshot.build?.status !== "succeeded") gaps.push("Run pack_build to complete the Pack.");
  if (!gaps.length && snapshot.build?.status === "succeeded" &&
      snapshot.consumerCheck?.status !== "passed") {
    gaps.push("Run and pass the bounded consumer smoke test.");
  }
  return gaps;
}

export interface ComponentPackCurrentRepair {
  itemId: string;
  missing: string;
  suggestedNextAction: string;
}

type ComponentPackRepairCandidate = ComponentPackCurrentRepair & {
  repairKey: string;
  repairable: boolean;
};

const componentPackDeferredRepairAction =
  "Leave this case for now and continue with independent Coverage work.";

function componentPackRepairCandidates(
  snapshot: PackWorkspaceSnapshotV1,
): ComponentPackRepairCandidate[] {
  const candidates: ComponentPackRepairCandidate[] = [];
  for (const result of snapshot.fidelity ?? []) {
    if ((result.status !== "differences-found" && result.status !== "evidence-missing") ||
        result.inputKey !== componentFidelityInputKey(snapshot, result)) {
      continue;
    }
    const component = snapshot.candidate?.output.components.find((item) =>
      item.componentId === result.componentId);
    const label = `${component?.name ?? result.componentId}: (${result.profileId}, ${result.stateId})`;
    const fullyMasked = packComponentFullyMaskedEvidenceV1(result);
    const diagnostic = componentFidelitySafeDiagnostic(result);
    candidates.push({
      itemId: `component:${result.componentId}:${result.profileId}:${result.stateId}`,
      missing: fullyMasked
        ? `${label} ${packFullyMaskedComparisonReasonV1}`
        : `${label} ${diagnostic
          ? componentFidelityReason(result, null, diagnostic.hotspots)
          : result.status === "differences-found"
            ? "The text check found differences."
            : "Run a current comparison for this component."}`,
      suggestedNextAction: fullyMasked
        ? packFullyMaskedComparisonRecoveryV1
        : result.status === "evidence-missing"
          ? "Restore the missing comparison evidence, then run a preview comparison again."
          : "Repair the mismatch, then run a preview comparison again.",
      repairKey: `component ${result.componentId} ${result.profileId} ${result.stateId}`,
      repairable: result.status === "differences-found" && !fullyMasked,
    });
  }
  let patterns: Array<{ patternId: string; name: string }> = [];
  const patternsFile = snapshot.candidate?.output.files.find((item) =>
    item.path === "design/patterns.json");
  if (patternsFile) {
    try {
      const parsed = JSON.parse(patternsFile.content) as {
        patterns?: Array<{ patternId: string; name: string }>;
      };
      if (Array.isArray(parsed.patterns)) patterns = parsed.patterns;
    } catch {
      // Current coverage reports invalid pattern JSON. The case ID remains a stable repair target.
    }
  }
  for (const result of snapshot.patternFidelity ?? []) {
    if ((result.status !== "differences-found" && result.status !== "evidence-missing") ||
        result.inputKey !== componentFidelityInputKey(snapshot, result)) {
      continue;
    }
    const label = `${patterns.find((item) => item.patternId === result.patternId)?.name ??
      result.patternId}: (${result.profileId}, ${result.stateId})`;
    const fullyMasked = result.reason === packFullyMaskedComparisonReasonV1;
    candidates.push({
      itemId: `pattern:${result.patternId}:${result.profileId}:${result.stateId}:${result.evidenceId}`,
      missing: fullyMasked
        ? `${label} ${packFullyMaskedComparisonReasonV1}`
        : `${label} ${result.status === "differences-found"
          ? "The page or form differs from the reviewed screenshot."
          : "Run a current comparison for this page."}`,
      suggestedNextAction: fullyMasked
        ? packFullyMaskedComparisonRecoveryV1
        : result.status === "evidence-missing"
          ? "Restore the missing page comparison evidence, then run a preview comparison again."
          : "Repair the mismatch, then run a preview comparison again.",
      repairKey: `pattern ${result.patternId} ${result.profileId} ${result.stateId} ${result.evidenceId}`,
      repairable: result.status === "differences-found" && !fullyMasked,
    });
  }
  return candidates;
}

/** Selects one current repair without treating coverage blockers as author-only work. */
export function componentPackCurrentRepair(
  snapshot: PackWorkspaceSnapshotV1,
  attemptsThisTurn: (repairKey: string) => number = () => 0,
): ComponentPackCurrentRepair | null {
  const candidates = componentPackRepairCandidates(snapshot);
  if (!candidates.length) return null;
  const eligible = candidates.filter((candidate) =>
    attemptsThisTurn(candidate.repairKey) < fidelityRepairAttemptsPerTurn);
  const pool = eligible.length ? eligible : candidates;
  const selected = pool.find((candidate) => candidate.repairable) ?? pool[0]!;
  const deferred = eligible.length === 0;
  return {
    itemId: selected.itemId,
    missing: selected.missing,
    suggestedNextAction: deferred
      ? componentPackDeferredRepairAction
      : selected.suggestedNextAction,
  };
}

export function componentPackModelCoverageGap(
  snapshot: PackWorkspaceSnapshotV1,
  gap: ReturnType<typeof componentPackCoverage>["gaps"][number] | undefined,
) {
  return gap
    ? { ...gap, missing: componentPackModelGap(snapshot, gap.missing) }
    : null;
}

export function componentPackGuidance(
  gaps: readonly string[],
  actions: readonly string[],
  currentRepair: ComponentPackCurrentRepair | null,
  gapLimit = 8,
  actionLimit = 3,
): { gaps: string[]; actions: string[] } {
  const visibleLimit = Math.max(1, gapLimit);
  let visibleGaps = gaps.slice(0, visibleLimit);
  if (currentRepair && !visibleGaps.includes(currentRepair.missing)) {
    visibleGaps = [
      ...gaps.slice(0, Math.max(0, visibleLimit - 1)),
      currentRepair.missing,
    ];
  }
  const uniqueActions = [...new Set(actions)];
  let visibleActions = uniqueActions.slice(0, actionLimit);
  if (currentRepair?.suggestedNextAction) {
    const regularActions = uniqueActions.filter((action) =>
      action !== currentRepair.suggestedNextAction);
    visibleActions = [
      ...regularActions.slice(0, Math.max(0, actionLimit - 1)),
      currentRepair.suggestedNextAction,
    ];
  }
  return {
    gaps: visibleGaps,
    actions: visibleActions,
  };
}

function unpinnedPackReferencesForContinuation(
  state: PackChatStateV1,
  snapshot: PackWorkspaceSnapshotV1,
): PackChatPackReferenceV1[] {
  const pinned = snapshot.candidate?.output.dependencies ?? [];
  const proposedOrAcceptedPins = state.changeSets
    .filter((changeSet): changeSet is PackChatChangeSetV1 =>
      (changeSet.status === "proposed" || changeSet.status === "accepted") &&
      "candidate" in changeSet)
    .flatMap((changeSet) => changeSet.candidate.dependencies);
  const matchesPin = (reference: PackChatPackReferenceV1, pin: { packId: string; version: string; contentHash: string }) =>
    reference.packId === pin.packId &&
    reference.version === pin.version &&
    reference.contentHash === pin.contentHash;
  const byPack = new Map<string, PackChatPackReferenceV1>();
  for (const message of state.messages) {
    if (message.role !== "user") continue;
    for (const reference of message.packReferences ?? []) {
      if (pinned.some((pin) => matchesPin(reference, pin)) ||
          proposedOrAcceptedPins.some((pin) => matchesPin(reference, pin))) {
        continue;
      }
      byPack.set(reference.packId, { ...reference, start: 0, end: 0 });
    }
  }
  return [...byPack.values()];
}

function listedGaps(
  gaps: readonly string[],
  limit: number,
  currentRepair: ComponentPackCurrentRepair | null,
  maxCharacters = Number.POSITIVE_INFINITY,
): string {
  const visible = componentPackGuidance(gaps, [], currentRepair, limit).gaps;
  const visibleCount = visible.filter((gap) => gaps.includes(gap)).length;
  const suffix = gaps.length > visibleCount
    ? ` ${gaps.length - visibleCount} more gaps are listed in Coverage.`
    : "";
  const shown = visible.join(" ");
  if (shown.length + suffix.length <= maxCharacters) return shown + suffix;
  const breadth = visible[0] ?? "";
  if (!currentRepair || currentRepair.missing === breadth) {
    return `${breadth.slice(0, Math.max(0, maxCharacters - suffix.length))}${suffix}`;
  }
  const fixedSuffix = " More gaps are listed in Coverage.";
  const repair = currentRepair.missing;
  const available = Math.max(0, maxCharacters - fixedSuffix.length - 1);
  const breadthLength = Math.min(breadth.length, Math.max(128, Math.floor(available / 3)));
  const boundedBreadth = breadth.slice(0, breadthLength);
  const repairLength = Math.max(0, available - boundedBreadth.length);
  return `${boundedBreadth} ${repair.slice(0, repairLength)}${fixedSuffix}`;
}

function listedCoverageActions(
  snapshot: PackWorkspaceSnapshotV1,
  gaps: readonly string[],
  currentRepair: ComponentPackCurrentRepair | null,
): string {
  const checks = componentPackCoverage(snapshot).gaps;
  const actionsByGap = new Map<string, string[]>();
  for (const check of checks) {
    const gap = componentPackModelGap(snapshot, check.missing);
    const actions = actionsByGap.get(gap) ?? [];
    actions.push(check.suggestedNextAction);
    actionsByGap.set(gap, actions);
  }
  const visible = componentPackGuidance(gaps, [], currentRepair);
  const actions = visible.gaps.flatMap((gap) => actionsByGap.get(gap) ?? []);
  const guidance = componentPackGuidance(gaps, actions, currentRepair);
  return guidance.actions.length ? ` Next actions: ${guidance.actions.join(" ")}` : "";
}

function samePackDependencyPin(
  left: PackCandidateOutputV1["dependencies"][number] | undefined,
  right: PackCandidateOutputV1["dependencies"][number] | undefined,
): boolean {
  return left?.packId === right?.packId &&
    left?.version === right?.version &&
    left?.contentHash === right?.contentHash &&
    (left?.kind ?? "icons") === (right?.kind ?? "icons");
}

/**
 * Autopilot accepts a pinned dependency edit and a capture setup without the author. A capture
 * setup only records which page state to capture; the capture itself still follows site access.
 * Scope, brief, and unpinned candidate edits stay with the author.
 */
function autopilotAcceptsComponentChangeSet(changeSet: object): boolean {
  if ("candidate" in changeSet) {
    return Boolean((changeSet as PackChatChangeSetV1).packReferences?.length);
  }
  return "change" in changeSet &&
    (changeSet as PackChatWorkspaceChangeSetV1).change.kind === "capture-setup";
}

export function fitIconPng(
  input: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const image = decodeRgbaPng(input);
  const scale = Math.min(width / image.width, height / image.height);
  const targetWidth = Math.max(1, Math.round(image.width * scale));
  const targetHeight = Math.max(1, Math.round(image.height * scale));
  const output = new Uint8Array(width * height * 4);
  const offsetX = Math.floor((width - targetWidth) / 2);
  const offsetY = Math.floor((height - targetHeight) / 2);
  for (let y = 0; y < targetHeight; y++) {
    const sourceY = Math.min(image.height - 1,
      Math.floor(y * image.height / targetHeight));
    for (let x = 0; x < targetWidth; x++) {
      const sourceX = Math.min(image.width - 1,
        Math.floor(x * image.width / targetWidth));
      output.set(
        image.rgba.subarray(
          (sourceY * image.width + sourceX) * 4,
          (sourceY * image.width + sourceX + 1) * 4,
        ),
        ((y + offsetY) * width + x + offsetX) * 4,
      );
    }
  }
  return encodeRgbaPng(width, height, output);
}

/**
 * The empty draft that the host saves when a Component Pack workspace opens. The agent then writes
 * files and component records into it one at a time instead of returning one large candidate.
 */
export function componentPackStarterCandidate(snapshot: PackWorkspaceSnapshotV1): PackCandidateOutputV1 {
  const product = snapshot.brief.product;
  return {
    schemaVersion: 1,
    identity: {
      packId: `${product.productId}-components`.slice(0, 128),
      version: "0.1.0",
      name: product.name.slice(0, 4096),
      product,
    },
    compatibility: snapshot.brief.requestedCompatibility,
    dependencies: [],
    components: [],
    files: [{
      path: "DESIGN.md",
      role: "design",
      content: `# ${product.name} design system\n\nThe Component Pack agent records the measured design system here.\n`,
    }],
    selectedEvidenceIds: [],
    selectedAssetIds: [],
    findings: [],
  };
}

export function componentPackIdFromProductName(productName: string): string {
  return `${derivedId("product", productName)}-components`.slice(0, 128);
}

/** Evidence locators hold origin and path only; the provenance keeps the full address. */
function referenceLocatorUrl(value: string): string {
  const url = new URL(value);
  return `${url.origin}${url.pathname}`;
}

function sameBinding(left: PackWorkspaceBindingV1, right: PackWorkspaceBindingV1): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function derivedId(prefix: string, value: string, suffix = ""): string {
  const slug = value.normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "") || "item";
  const tail = suffix ? `-${suffix}` : "";
  return `${prefix}-${slug.slice(0, 128 - prefix.length - tail.length - 1)}${tail}`;
}

function briefFromIntake(value: unknown): {
  brief: PackWorkspaceSnapshotV1["brief"];
  references: Array<{ referenceId: string; url: string }>;
} {
  const intake = packWorkspaceIntakeSchemaV1.parse(value);
  for (const [index, address] of intake.references.entries()) {
    if (!isAllowedPublicReferenceUrl(address)) {
      throw new Error(`Reference ${index + 1} must be a public HTTPS URL.`);
    }
  }
  const product = {
    productId: derivedId("product", intake.productName),
    name: intake.productName.trim(),
  };
  const surfaceCounts = new Map<string, number>();
  const surfaces = intake.surfaces.map((description) => {
    const slug = description.normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, "-")
      .replace(/^-+|-+$/gu, "") || "item";
    const count = (surfaceCounts.get(slug) ?? 0) + 1;
    surfaceCounts.set(slug, count);
    return { surfaceId: derivedId("surface", description, count > 1 ? String(count) : ""), description: description.trim() };
  });
  const references = intake.references.map((url) => ({
    referenceId: `source-${randomUUID()}`,
    url,
  }));
  const request = intake.advanced?.request?.trim() || [
    `Create a reusable Pack for ${product.name}.`,
    `Intended surfaces: ${surfaces.map((surface) => surface.description).join("; ")}.`,
  ].join("\n");
  return {
    brief: packBriefSchemaV1.parse({
      schemaVersion: 1,
      request,
      product,
      surfaces,
      tasks: [],
      sourceIds: references.map((reference) => reference.referenceId),
      requestedCompatibility: {
        runtime: packRuntimeProfileV1,
        renderProfiles: [100].map((uiScale) => ({
          profileId: `desktop-${uiScale}`,
          width: intake.advanced?.width ?? 1280,
          height: intake.advanced?.height ?? 800,
          dpr: 1,
          uiScale,
          theme: intake.advanced?.theme ?? "light",
        })),
      },
    }),
    references,
  };
}

export interface PackCreatorWorkspaceOptions {
  store: PackStore;
  model: PackCreatorModel;
  isCopilotReady(): boolean;
  createEvidenceStore(window: ReferenceBrowserWindow): PackCreatorEvidenceStore;
  browserOwners: PackCreatorBrowserOwnerRegistry;
  workspaceOwnerDirectory: string | ((workspaceId: string) => string);
  iconWorkspaceOwnerDirectory?: string | ((workspaceId: string) => string);
  getDiscoveredInventory?(
    window: ReferenceBrowserWindow,
    inventoryHash?: string,
    packScopeKey?: string,
  ): Promise<PackBrowserIconInventorySummaryV2 | null>;
  rediscoverIconInventory?(
    window: ReferenceBrowserWindow,
    packScopeKey?: string,
  ): Promise<PackBrowserIconInventorySummaryV2 | null>;
  isOriginApprovedForPack?(
    window: ReferenceBrowserWindow,
    targetUrl: string,
    packScopeKey?: string,
  ): boolean;
  promotePackScope?(
    window: ReferenceBrowserWindow,
    fromScopeKey: string,
    toScopeKey: string,
  ): Promise<void>;
  ensureOriginApprovedForPack?(
    window: ReferenceBrowserWindow,
    targetUrl: string,
    packScopeKey?: string,
  ): Promise<void>;
  cancelPendingOriginApprovals?(
    window: ReferenceBrowserWindow,
    packScopeKey?: string,
  ): void;
  captureBrowser?(window: ReferenceBrowserWindow, browserId: string): Promise<ReferenceBrowserCapture>;
  cancelPackCapture?(window: ReferenceBrowserWindow, browserId: string): Promise<void>;
  /** Reads mask regions from the shared Pack page. Without it, agent captures stay pending. */
  scanCaptureMasks?(window: ReferenceBrowserWindow): Promise<CaptureMaskScan>;
  /** Returns one element's box in top-page CSS pixels, for an element-cropped capture. */
  captureElementBox?(
    window: ReferenceBrowserWindow,
    selector?: string,
    elementId?: string,
    frame?: string,
  ): Promise<{ x: number; y: number; width: number; height: number }>;
  captureTargetState?(
    window: ReferenceBrowserWindow,
    target: { selector?: string; elementId?: string; frame?: string },
  ): Promise<string>;
  prepareCaptureNavigation?(window: ReferenceBrowserWindow): Promise<boolean>;
  capturePairedComponentStructure?<T>(
    window: ReferenceBrowserWindow,
    target: PairedComponentTarget,
    operation: () => Promise<T>,
    readTimeoutMs?: number,
  ): Promise<{ capture: T; structure: PairedComponentStructure }>;
  readSiteBuildId?(window: ReferenceBrowserWindow): Promise<string | null>;
  bindCaptureResponseIdentity?(window: ReferenceBrowserWindow, browserId: string):
    ((groupId: string, url: string) => Promise<PackCaptureResponseBindingResult | null>) | null;
  /** Captures the isolated preview at a source capture's CSS viewport. */
  capturePreviewAt?(
    window: ReferenceBrowserWindow,
    binding: PackPreviewBindingV1,
    target: {
      cssWidth: number;
      cssHeight: number;
      crop: "root" | "viewport" | "frame";
      pixelRatio?: number;
      frame?: boolean;
      /** The CSS box of the frame; the capture keeps the whole pixels inside it. */
      frameBox?: { x: number; y: number; width: number; height: number };
      structure?: boolean;
      textRuns?: boolean;
    },
  ): Promise<{ png: Uint8Array; pixelRatio: number; structure?: Record<string, unknown>; textRuns?: TextRun[]; textScanComplete?: boolean }>;
  /** Shows a hover, focus, or open state on one element while the operation runs, then restores it. */
  withComponentState?<T>(
    window: ReferenceBrowserWindow,
    selector: string,
    state: "hover" | "focus" | "open",
    operation: () => Promise<T>,
    options?: {
      actionSelector?: string | undefined;
      frame?: string | undefined;
      mode?: "interactive" | "autopilot" | "plan" | undefined;
      signal?: AbortSignal | undefined;
      onManualOpenRequested?: (() => Promise<void> | void) | undefined;
      onStateObserved?: ((observedOpen: boolean) => void) | undefined;
    },
  ): Promise<T>;
  /** Read-only check for whether a component open state is already visible on the shared Pack tab. */
  observeComponentOpenState?(
    window: ReferenceBrowserWindow,
    selector: string,
    actionSelector?: string,
    frame?: string,
  ): Promise<{ observedOpen: boolean; signal: string | null }>;
  /** Shows the shared Pack page at a render profile; returns a function that restores the view. */
  applyCaptureProfile?(
    window: ReferenceBrowserWindow,
    profile: { profileId: string; width: number; height: number; uiScale: number },
    signal?: AbortSignal,
  ): Promise<() => Promise<void>>;
  /** Records lifecycle diagnostics such as a chat stopped by a workspace change. */
  recordLifecycle?(event: string, details: Record<string, string | number | boolean | null>): void;
  capturePreview?(window: ReferenceBrowserWindow, binding: PackPreviewBindingV1): Promise<Uint8Array>;
  capturePreviewStructure?(window: ReferenceBrowserWindow, binding: PackPreviewBindingV1): Promise<Record<string, unknown>>;
  getSharedBrowserId?(window: ReferenceBrowserWindow): string | null;
  getSharedBrowserTabId?(window: ReferenceBrowserWindow): string | null;
  decodeImage?(bytes: Uint8Array): { width: number; height: number } | null;
  builder?: Pick<PackBuildService, "build">;
  workspaceAgent?: Pick<MxcPackBuildWorkerService, "operateWorkspace"> &
    Partial<Pick<MxcPackBuildWorkerService, "operateIconWorkspace" | "runIconWorkspace">>;
  acceptanceChecks?: Partial<PackAcceptanceCheckRunnersV1>;
  library?: Pick<PackLibraryStore,
    "accept" | "listRecords" | "listMetadata" | "load" | "loadIconCollection" | "delete" |
    "resolveDependencyPins" | "resolveDependencyPinMetadata" |
    "materializeComponentPackDependencies" | "listDependencyChoices" |
    "listAcceptedPackReferences" | "listDependents"> & {
      loadAcceptedPackMetadata?(
        packId: string,
        version: string,
      ): Promise<{
        record: { contentHash: string };
        manifest: { identity: { packId: string; version: string; name: string } };
      } | null>;
    };
  previewHost?: Pick<PackPreviewHost, "open" | "closeBinding">;
  consumerCheckAdapter?: PackConsumerSmokeAdapter;
  getIconCollections?(): PackIconCollectionWorkspaceService | null;
  adoptBrowserIntake?(
    window: ReferenceBrowserWindow,
    input: {
      source: PackIntakeBrowserOwnerBinding;
      target: PackWorkspaceBrowserOwnerBinding;
      expectedInventory?: {
        pageUrl: string;
        inventoryHash: string;
        expectedCount: number;
      };
      expectedAssetSelectors?: ReadonlyArray<{ selector: string; tabId?: string }>;
    },
  ): { ok: true } | { ok: false; reason: string };
  /** `persisted` is true when the saved workspace on disk matches this revision. */
  onSnapshot(window: ReferenceBrowserWindow, snapshot: PackWorkspaceSnapshotV1, persisted?: boolean): void;
  onPackChatToolStatus?(
    window: ReferenceBrowserWindow,
    status: PackChatToolStatusV1,
  ): void;
  onActivePackChatRequest?(
    window: ReferenceBrowserWindow,
    request: ActivePackChatRequestV1 | null,
  ): void;
  onChatStream?(event: ChatStreamEvent): void;
  onToolProgress?(toolCallId: string, completed: number, total?: number, unit?: "bytes"): void;
  onToolStatus?(requestId: string, toolCallId: string, message: string): void;
  onToolExecutionContext?(
    requestId: string,
    toolCallId: string,
    executionContext: ChatToolExecutionContext,
  ): void;
  onIntakeSnapshot?(window: ReferenceBrowserWindow, state: PackIntakeStateV1, rolledBackWorkspaceId?: string): void;
  isDirectorPackBusy?(workspaceId: string): boolean;
  forgetPackSiteApprovals?(scopeKey: string): Promise<void>;
  countPackProjectUses?(packId: string): number;
  downloadSources?: PackDownloadSourceService;
}

export class PackCreatorWorkspaceService {
  private readonly captureTargetFailures = new CaptureTargetFailures();
  private readonly deletingPackIds = new Set<string>();
  private readonly openWorkspaces = new WeakMap<ReferenceBrowserWindow, OpenPackWorkspace>();
  private readonly workspacesById = new Map<string, {
    window: ReferenceBrowserWindow;
    workspace: OpenPackWorkspace;
  }>();
  private readonly pendingOpens = new WeakMap<ReferenceBrowserWindow, { unsubscribe(): void }>();
  private readonly pendingBrowserCaptures = new WeakMap<ReferenceBrowserWindow, Map<string, {
    binding: PackWorkspaceBindingV1;
    capture: PackBrowserCapturePreviewV1;
    structure?: PairedComponentStructure;
    identityRead?: PackCaptureResponseRead;
  }>>();
  private readonly creationTasks = new WeakMap<ReferenceBrowserWindow, ActivePackCreationTask>();
  private readonly pendingPackChatReviews = new WeakMap<ReferenceBrowserWindow, PendingPackChatReview>();
  private readonly activePackChatRequests = new Map<ReferenceBrowserWindow, ActivePackChatRequest>();
  private readonly packChatAdmissionFences = new WeakMap<
    ReferenceBrowserWindow,
    Map<string, Promise<void>>
  >();
  private readonly acceptingPackChatChangeSets = new WeakMap<
    ReferenceBrowserWindow,
    Promise<PackChatStateV1>
  >();
  private readonly packChatMutations = new WeakMap<ReferenceBrowserWindow, Promise<void>>();
  private readonly packIntakes = new WeakMap<ReferenceBrowserWindow, PackIntakeStateV1>();
  private readonly pendingPackIntakeReviews = new WeakMap<ReferenceBrowserWindow, PendingPackIntakeReview>();
  private readonly activePackIntakeRequests = new WeakMap<ReferenceBrowserWindow, ActivePackIntakeRequest>();
  private readonly pendingPackIntakeWorkspaces = new WeakMap<ReferenceBrowserWindow, PendingPackIntakeWorkspace>();
  private readonly creatingPackIntakes = new WeakSet<ReferenceBrowserWindow>();
  private readonly autoPromotingPackIntakes = new WeakSet<ReferenceBrowserWindow>();
  private readonly persistedPackIntakeRevisions = new WeakMap<ReferenceBrowserWindow, number>();
  private readonly packLibraryChatStates = new WeakMap<ReferenceBrowserWindow, PackLibraryChatStateV1>();
  private readonly pendingPackLibraryChatReviews =
    new WeakMap<ReferenceBrowserWindow, PendingPackLibraryChatReview>();
  private readonly activePackLibraryChatRequests =
    new WeakMap<ReferenceBrowserWindow, ActivePackLibraryChatRequest>();
  private readonly packChatToolStatuses = new WeakMap<
    ReferenceBrowserWindow,
    PackChatToolStatusV1
  >();
  private readonly workspaceToolQueues = new WeakMap<ReferenceBrowserWindow, Promise<void>>();
  private readonly workspaceMutationQueues = new WeakMap<ReferenceBrowserWindow, Promise<void>>();
  private readonly packComparisonQueues = new WeakMap<ReferenceBrowserWindow, Promise<void>>();
  private readonly componentContinuations = new WeakMap<ReferenceBrowserWindow, ComponentPackContinuation>();
  /** Turns that the tool loop guard stopped, by request ID, with the guard's message. */
  private readonly loopGuardStops = new Map<string, string>();
  /** Comparison history per case, so the agent sees its repair attempts and the run counts repairs. */
  private readonly fidelityRepairs = new WeakMap<ReferenceBrowserWindow, Map<string, FidelityRepairEntry>>();
  /** Captured text and icons by evidence ID, kept in memory for comparison fixtures. */
  private readonly capturedContent = new Map<string, CapturedContent>();
  private readonly componentContinueApprovals = new WeakMap<ReferenceBrowserWindow, ComponentContinueApproval>();
  private readonly iconWorkspaceTaskFiles = new WeakMap<
    ReferenceBrowserWindow,
    { key: string; files: PackSourceFileV1[] }
  >();
  private readonly activePackChoiceRequests = new WeakMap<ReferenceBrowserWindow, ActivePackChoiceRequest>();
  private readonly activeIconDownloads = new WeakMap<ReferenceBrowserWindow, number>();
  private readonly activeIconDownloadJobs = new WeakMap<
    ReferenceBrowserWindow,
    { taskId: string; inventoryHash: string }
  >();
  private readonly lastIconOwnerIds = new WeakMap<ReferenceBrowserWindow, string>();

  constructor(private readonly options: PackCreatorWorkspaceOptions) {
    this.options.browserOwners.onChanged((changedWindow) => {
      const current = this.options.browserOwners.getCurrentOwner(changedWindow);
      const continuation = this.componentContinuations.get(changedWindow);
      if (continuation?.waitingForReview &&
          (this.options.browserOwners.getBinding(changedWindow)?.ownerGeneration !==
            continuation.ownerGeneration ||
           !this.openWorkspaces.has(changedWindow))) {
        this.clearComponentReviewPause(changedWindow);
      }
      if (current) {
        this.lastIconOwnerIds.set(changedWindow, current.workspaceId);
      } else {
        const icons = this.options.getIconCollections?.();
        const openId = icons?.currentSnapshot(changedWindow)?.workspaceId;
        if (icons && openId && openId === this.lastIconOwnerIds.get(changedWindow)) {
          this.lastIconOwnerIds.delete(changedWindow);
          void icons.close(changedWindow).catch(() => undefined);
        }
      }
      const entry = this.iconWorkspaceTaskFiles.get(changedWindow);
      if (!entry) return;
      const owner = this.options.browserOwners.getBrowserBinding(changedWindow);
      if (!owner || owner.kind !== "pack-workspace" ||
          `${owner.workspaceId}:${owner.ownerGeneration}` !== entry.key) {
        this.iconWorkspaceTaskFiles.delete(changedWindow);
      }
    });
  }

  /**
   * A capture belongs to a saved reference when it has the same origin and path.
   * Hash and query changes are SPA routes of the same reference. A host in the same
   * registrable domain also matches when this Pack already approved it, as after a
   * same-site sign-in redirect. The capture keeps its full address as provenance.
   */
  private isSameReferencePage(
    window: ReferenceBrowserWindow,
    savedUrl: string,
    capturedUrl: string,
  ): boolean {
    let saved: URL;
    let current: URL;
    try {
      saved = new URL(savedUrl);
      current = new URL(capturedUrl);
    } catch {
      return false;
    }
    const trimPath = (value: string) => value.replace(/\/+$/u, "") || "/";
    if (trimPath(saved.pathname) !== trimPath(current.pathname)) return false;
    if (saved.origin === current.origin) return true;
    if (saved.protocol !== current.protocol || saved.port !== current.port) return false;
    const savedSite = parsePublicSuffix(saved.hostname, { allowPrivateDomains: true });
    const currentSite = parsePublicSuffix(current.hostname, { allowPrivateDomains: true });
    if (savedSite.isIp || currentSite.isIp || !savedSite.domain ||
        savedSite.domain !== currentSite.domain) {
      return false;
    }
    const owner = this.options.browserOwners.getBrowserBinding(window);
    const scopeKey = owner?.packScopeKey ??
      (owner?.kind === "pack-workspace" ? `pack:${owner.workspaceId}` : undefined);
    return this.isPackOriginApproved(window, current.origin, scopeKey);
  }

  private isPackOriginApproved(
    window: ReferenceBrowserWindow,
    targetUrl: string,
    packScopeKey?: string,
  ): boolean {
    const check = this.options.isOriginApprovedForPack;
    if (!check) return false;
    return check.length >= 3
      ? check(window, targetUrl, packScopeKey)
      : (check as unknown as (targetUrl: string, packScopeKey?: string) => boolean)(
          targetUrl, packScopeKey);
  }

  private async promotePackBrowserScope(
    window: ReferenceBrowserWindow,
    fromScopeKey: string,
    toScopeKey: string,
  ): Promise<void> {
    const promote = this.options.promotePackScope;
    if (!promote) return;
    if (promote.length >= 3) {
      await promote(window, fromScopeKey, toScopeKey);
      return;
    }
    await (promote as unknown as (
      fromScopeKey: string,
      toScopeKey: string,
    ) => Promise<void>)(fromScopeKey, toScopeKey);
  }

  isPlanModeRequestActive(window: ReferenceBrowserWindow): boolean {
    return this.activePackChatRequests.get(window)?.mode === "plan" ||
      this.activePackIntakeRequests.get(window)?.mode === "plan";
  }

  private async withActivePackToolWrite<T>(
    window: ReferenceBrowserWindow,
    operation: () => Promise<T>,
  ): Promise<T> {
    if (this.isPlanModeRequestActive(window)) {
      throw new Error("Plan mode is active. Return a plan without executing workspace changes.");
    }
    const activeChat = this.activePackChatRequests.get(window);
    const activeIntake = this.activePackIntakeRequests.get(window);
    if (activeChat) activeChat.selfCommitDepth = (activeChat.selfCommitDepth ?? 0) + 1;
    if (activeIntake) activeIntake.selfCommitDepth = (activeIntake.selfCommitDepth ?? 0) + 1;
    try {
      return await operation();
    } finally {
      if (activeChat) {
        activeChat.selfCommitDepth = Math.max(0, (activeChat.selfCommitDepth ?? 1) - 1);
        const workspace = this.currentPackChatWorkspace(window);
        if (workspace && this.samePackChatWorkspace(activeChat.workspace, workspace)) {
          this.refreshActivePackChatBinding(window, workspace);
        }
      }
      if (activeIntake) {
        activeIntake.selfCommitDepth = Math.max(0, (activeIntake.selfCommitDepth ?? 1) - 1);
        const intake = this.packIntakes.get(window);
        if (intake?.intakeId === activeIntake.review.intakeId) {
          activeIntake.stateRevision = intake.revision;
          activeIntake.review.revision = intake.revision;
        }
      }
    }
  }

  private async beginIconPackDownloadJob(
    window: ReferenceBrowserWindow,
    service: PackIconCollectionWorkspaceService,
    snapshot: PackIconCollectionWorkspaceSnapshotV2,
    download: {
      sourceLabel: string;
      pageUrl: string;
      inventoryHash: string;
      expectedCount: number;
      inventory: PackBrowserIconInventorySummaryV2;
    },
    signal?: AbortSignal,
  ): Promise<{
    taskId: string;
    completion: Promise<PackIconCollectionWorkspaceSnapshotV2>;
  }> {
    this.activeIconDownloads.set(window, (this.activeIconDownloads.get(window) ?? 0) + 1);
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) controller.abort();
    let current: PackIconCollectionWorkspaceSnapshotV2;
    try {
      current = await service.startPackChatDownloadTask(
        window,
        iconWorkspaceBinding(snapshot),
        "Downloading and checking the icon library.",
        controller,
      );
    } catch (error) {
      signal?.removeEventListener("abort", cancel);
      const remaining = (this.activeIconDownloads.get(window) ?? 1) - 1;
      if (remaining > 0) this.activeIconDownloads.set(window, remaining);
      else this.activeIconDownloads.delete(window);
      throw error;
    }
    const taskId = current.creationTask!.taskId;
    this.activeIconDownloadJobs.set(window, {
      taskId,
      inventoryHash: download.inventoryHash,
    });
    const completion = (async () => {
      try {
        if (current.discoveredInventory?.inventoryHash !== download.inventoryHash ||
            current.assets.length + current.findings.filter((finding) =>
              finding.message.startsWith("Skipped unsafe SVG ")).length !== download.expectedCount) {
          current = await service.addBrowserInventory(window, {
            binding: iconWorkspaceBinding(current),
            sourceLabel: download.sourceLabel,
            pageUrl: download.pageUrl,
            inventoryHash: download.inventoryHash,
            expectedCount: download.expectedCount,
          }, { signal: controller.signal });
          current = await service.setDiscoveredInventory(window, download.inventory);
        }
        return await service.buildForAgent(window, iconWorkspaceBinding(current), controller.signal);
      } catch (error) {
        const task = service.currentSnapshot(window)?.creationTask;
        await service.settlePackChatDownloadTask(
          window,
          task?.status === "failed" ? task.message : copilotErrorMessage(error),
          controller.signal.aborted ? "stopped" : "failed",
        );
        throw error;
      } finally {
        signal?.removeEventListener("abort", cancel);
        const remaining = (this.activeIconDownloads.get(window) ?? 1) - 1;
        if (remaining > 0) this.activeIconDownloads.set(window, remaining);
        else this.activeIconDownloads.delete(window);
        if (this.activeIconDownloadJobs.get(window)?.taskId === taskId) {
          this.activeIconDownloadJobs.delete(window);
        }
        service.finishPackChatDownloadTask(window);
      }
    })();
    return { taskId, completion };
  }

  private async acquireAndBuildIconPack(
    window: ReferenceBrowserWindow,
    service: PackIconCollectionWorkspaceService,
    snapshot: PackIconCollectionWorkspaceSnapshotV2,
    download: {
      sourceLabel: string;
      pageUrl: string;
      inventoryHash: string;
      expectedCount: number;
      inventory: PackBrowserIconInventorySummaryV2;
    },
    signal?: AbortSignal,
  ): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    return (await this.beginIconPackDownloadJob(
      window, service, snapshot, download, signal,
    )).completion;
  }

  private hasActivePackRun(window: ReferenceBrowserWindow): boolean {
    return this.activePackChatRequests.has(window) ||
      this.activePackIntakeRequests.has(window) ||
      this.activePackChoiceRequests.has(window) ||
      this.activeIconDownloads.has(window);
  }

  /**
   * Returns the library Chat state for display. Showing the Pack screen must not close an
   * open Pack workspace or its browser, so this binds the library only when nothing else
   * owns the window.
   */
  viewPackLibraryChat(window: ReferenceBrowserWindow): PackLibraryChatStateV1 {
    const current = this.currentPackLibraryChat(window);
    if (current) return current;
    if (this.hasActivePackRun(window) || this.openWorkspaces.has(window) ||
        this.packIntakes.has(window) ||
        this.options.getIconCollections?.()?.currentSnapshot(window)) {
      return packLibraryChatStateSchemaV1.parse({
        schemaVersion: 1,
        revision: 0,
        draft: "",
        messages: [],
      });
    }
    return this.bindPackLibrary(window);
  }

  bindPackLibrary(window: ReferenceBrowserWindow): PackLibraryChatStateV1 {
    if (window.isDestroyed()) throw new Error("The Pack library is unavailable.");
    if (this.hasActivePackRun(window)) {
      throw new Error("A Pack run is still using the browser. Stop the run or wait for it to finish.");
    }
    if (this.openWorkspaces.has(window)) this.close(window);
    const icons = this.options.getIconCollections?.();
    icons?.releaseWindow?.(window);
    this.packIntakes.delete(window);
    this.options.browserOwners.clear(window);
    this.options.browserOwners.bindLibrary(window);
    const state = this.packLibraryChatStates.get(window) ??
      packLibraryChatStateSchemaV1.parse({
        schemaVersion: 1,
        revision: 0,
        draft: "",
        messages: [],
      });
    this.packLibraryChatStates.set(window, state);
    return structuredClone(state);
  }

    currentPackLibraryChat(window: ReferenceBrowserWindow): PackLibraryChatStateV1 | null {
      const state = this.packLibraryChatStates.get(window);
      return state ? structuredClone(state) : null;
    }

    savePackLibraryChatDraft(window: ReferenceBrowserWindow, draftValue: unknown): PackLibraryChatStateV1 {
      const state = this.packLibraryChatStates.get(window) ?? this.bindPackLibrary(window);
      const draft = z.string().max(16_384).parse(draftValue);
      this.activePackLibraryChatRequests.get(window)?.controller.abort("library-edited");
      const updated = packLibraryChatStateSchemaV1.parse({
        ...state,
        revision: state.revision + (draft === state.draft ? 0 : 1),
        draft,
      });
      this.packLibraryChatStates.set(window, updated);
      this.pendingPackLibraryChatReviews.delete(window);
      return structuredClone(updated);
    }

    async preparePackLibraryChat(
      window: ReferenceBrowserWindow,
      requestValue: unknown,
    ): Promise<PackLibraryChatReviewV1> {
      const request = packLibraryChatPrepareRequestSchemaV1.parse(requestValue);
      const state = this.packLibraryChatStates.get(window) ?? this.bindPackLibrary(window);
      if (request.revision !== state.revision) {
        throw new Error("The Pack library conversation changed. Review it again before sending.");
      }
      if (!this.options.isCopilotReady() ||
          !this.options.model.isModelAvailable(request.modelId) ||
          !this.options.model.generatePackLibraryChatResponse) {
        throw new Error("Select a current available model before sending Pack Chat.");
      }
      const browser = request.browser ?? null;
      const inventory = await this.readPackLibraryInventory();
      const updated = packLibraryChatStateSchemaV1.parse({
        ...state,
        revision: state.revision + (state.draft === request.message ? 0 : 1),
        draft: request.message,
      });
      this.packLibraryChatStates.set(window, updated);
      const review = packLibraryChatReviewSchemaV1.parse({
        schemaVersion: 1,
        reviewId: `request-${randomUUID()}`,
        revision: updated.revision,
        message: request.message,
        modelId: request.modelId,
        mode: request.mode ?? "interactive",
        contextSummary: `${inventory.acceptedPacks.length} accepted Pack metadata records; local read-only inventory`,
        prompt: request.message,
      });
      const context = JSON.stringify({
        conversation: state.messages.filter((message) => message.status === "complete").slice(-40)
          .map(({ role, text }) => ({ role, text })),
        inventory,
        sharedBrowser: browser ? { address: browser.address } : null,
        message: request.message,
        mode: review.mode,
      });
      this.pendingPackLibraryChatReviews.set(window, { review, context, browser });
      return review;
    }

    async sendPackLibraryChat(
      window: ReferenceBrowserWindow,
      requestValue: unknown,
    ): Promise<{
      state: PackLibraryChatStateV1;
      decision: z.infer<typeof packLibraryChatDecisionSchemaV1>;
      admittedIntake: PackIntakeStateV1 | null;
    }> {
      const request = packLibraryChatSendRequestSchemaV1.parse(requestValue);
      const pending = this.pendingPackLibraryChatReviews.get(window);
      const state = this.packLibraryChatStates.get(window);
      if (!pending || !state || pending.review.reviewId !== request.reviewId ||
          pending.review.revision !== request.revision || state.revision !== request.revision) {
        throw new Error("Review the current Pack library message before sending.");
      }
      if (this.activePackLibraryChatRequests.has(window)) {
        throw new Error("A Pack library request is already running.");
      }
      const active: ActivePackLibraryChatRequest = {
        ...pending,
        controller: new AbortController(),
        completion: null,
        stateRevision: state.revision + 1,
      };
      this.pendingPackLibraryChatReviews.delete(window);
      this.activePackLibraryChatRequests.set(window, active);
      const userMessage = {
        messageId: `message-${randomUUID()}`,
        requestId: pending.review.reviewId,
        role: "user" as const,
        text: pending.review.message,
        status: "sending" as const,
        createdAt: new Date().toISOString(),
      };
      const sending = packLibraryChatStateSchemaV1.parse({
        ...state,
        revision: state.revision + 1,
        draft: "",
        messages: [...state.messages, userMessage].slice(-200),
      });
      this.packLibraryChatStates.set(window, sending);
      active.completion = this.runPackLibraryChat(window, active, userMessage.messageId);
      return active.completion;
    }

    async stopPackLibraryChat(
      window: ReferenceBrowserWindow,
      requestValue: unknown,
    ): Promise<PackLibraryChatStateV1> {
      const request = packLibraryChatStopRequestSchemaV1.parse(requestValue);
      const active = this.activePackLibraryChatRequests.get(window);
      if (!active || active.review.reviewId !== request.reviewId) {
        throw new Error("The Pack library request changed before it could stop.");
      }
      active.controller.abort("user");
      if (active.completion) await active.completion.catch(() => undefined);
      return structuredClone(this.packLibraryChatStates.get(window)!);
    }

    private async readPackLibraryInventory(): Promise<{
      acceptedPacks: Array<{
        packId: string;
        version: string;
        name: string;
        kind: "components" | "icons";
        acceptedAt: string;
      }>;
      componentWorkspaces: Array<{ workspaceId: string; name: string }>;
      iconDrafts: Array<{ workspaceId: string; name: string }>;
      intakes: Array<{ intakeId: string; kind: "components" | "icons"; name: string }>;
    }> {
      if (!this.options.library) throw new Error("The Pack library inventory is unavailable.");
      const iconCollections = this.options.getIconCollections?.();
      const [acceptedPacks, componentItems, iconItems, intakes] = await Promise.all([
        this.options.library.listMetadata(),
        this.options.store.listWorkspaces(),
        iconCollections?.list() ?? Promise.resolve([]),
        this.options.store.listPackIntakes(),
      ]);
      return {
        acceptedPacks,
        componentWorkspaces: componentItems
          .filter((item) => item.kind === "draft")
          .map((item) => ({ workspaceId: item.workspaceId, name: item.name })),
        iconDrafts: iconItems
          .filter((item) => item.status === "draft")
          .map((item) => ({ workspaceId: item.workspaceId, name: item.name })),
        intakes: intakes.map((intake) => ({
          intakeId: intake.intakeId,
          kind: intake.kind,
          name: intake.scope.productName.trim() ||
            (intake.kind === "icons" ? "Icon collection setup" : "Pack setup"),
        })),
      };
    }

    private async runPackLibraryChat(
      window: ReferenceBrowserWindow,
      active: ActivePackLibraryChatRequest,
      userMessageId: string,
    ): Promise<{
      state: PackLibraryChatStateV1;
      decision: z.infer<typeof packLibraryChatDecisionSchemaV1>;
      admittedIntake: PackIntakeStateV1 | null;
    }> {
      const review = active.review;
      try {
        const generate = this.options.model.generatePackLibraryChatResponse;
        if (!generate) throw new Error("Pack library Chat is unavailable.");
        const raw = await generate(
          review.message,
          review.modelId,
          active.controller.signal,
          active.context,
        );
        if (active.controller.signal.aborted) throw new Error("Pack library Chat stopped.");
        const decision = packLibraryChatDecisionSchemaV1.parse(raw);
        const owner = this.options.browserOwners.getBrowserBinding(window);
        if (!owner || owner.kind !== "pack-library" ||
            this.activePackLibraryChatRequests.get(window) !== active ||
            review.revision + 1 !== active.stateRevision) {
          throw new Error("The Pack library owner changed.");
        }
        if (active.browser) {
          const current = owner.ownerGeneration;
          if (active.browser.ownerGeneration !== current) {
            throw new Error("The shared browser tab changed.");
          }
        }
        const state = this.packLibraryChatStates.get(window);
        if (!state || state.revision !== active.stateRevision) {
          throw new Error("The Pack library conversation changed.");
        }
        const completed = packLibraryChatStateSchemaV1.parse({
          ...state,
          messages: [
            ...state.messages.map((message) => message.messageId === userMessageId
              ? { ...message, status: "complete" as const }
              : message),
            {
              messageId: `message-${randomUUID()}`,
              requestId: review.reviewId,
              role: "assistant" as const,
              text: decision.message,
              status: "complete" as const,
              createdAt: new Date().toISOString(),
            },
          ].slice(-200),
        });
        if (this.options.browserOwners.getBrowserBinding(window) !== owner ||
            this.activePackLibraryChatRequests.get(window) !== active ||
            this.packLibraryChatStates.get(window)?.revision !== active.stateRevision) {
          throw new Error("The Pack library owner changed.");
        }
        this.packLibraryChatStates.set(window, completed);
        let admittedIntake: PackIntakeStateV1 | null = null;
        if (decision.kind === "request-creation" && active.review.mode !== "plan") {
          if (this.options.browserOwners.getBrowserBinding(window) !== owner ||
              this.activePackLibraryChatRequests.get(window) !== active) {
            throw new Error("The Pack library owner changed.");
          }
          const intakeId = `intake-${randomUUID()}`;
          this.options.browserOwners.admitLibraryToIntake(window, intakeId);
          const intake = packIntakeStateSchemaV1.parse({
            ...createPackIntakeState(intakeId, decision.packKind),
            draft: review.message,
            admittedFromLibrary: true,
            messages: [],
          });
          this.setPackIntake(window, intake);
          admittedIntake = structuredClone(intake);
        }
        return { state: completed, decision, admittedIntake };
      } catch (error) {
        const state = this.packLibraryChatStates.get(window);
        if (state?.revision === active.stateRevision &&
            this.activePackLibraryChatRequests.get(window) === active) {
          const stopped = active.controller.signal.aborted;
          const failed = packLibraryChatStateSchemaV1.parse({
            ...state,
            draft: state.messages.find((message) => message.messageId === userMessageId)?.text ?? state.draft,
            messages: [
              ...state.messages.map((message) => message.messageId === userMessageId
                ? { ...message, status: stopped ? "stopped" as const : "failed" as const }
                : message),
              {
                messageId: `message-${randomUUID()}`,
                requestId: review.reviewId,
                role: "assistant" as const,
                text: stopped ? agentStopMessage("user") : copilotErrorMessage(error),
                status: stopped ? "stopped" as const : "failed" as const,
                createdAt: new Date().toISOString(),
              },
            ].slice(-200),
          });
          this.packLibraryChatStates.set(window, failed);
        }
        throw error;
      } finally {
        if (this.activePackLibraryChatRequests.get(window) === active) {
          this.activePackLibraryChatRequests.delete(window);
        }
      }
    }
  startPackIntake(
    window: ReferenceBrowserWindow,
    intakeIdValue: unknown,
    kind: PackIntakeStateV1["kind"] = "components",
  ): PackIntakeStateV1 {
    const intakeId = packIdSchema.parse(intakeIdValue);
    if (!this.options.isCopilotReady()) throw new Error("Connect Copilot to continue setup.");
    if (window.isDestroyed()) {
      throw new Error("Close the current Pack workspace before starting a new Pack.");
    }
    if (this.activePackChatRequests.has(window)) {
      throw new Error("A Pack run is still using the browser. Stop the run or wait for it to finish.");
    }
    if (this.activePackIntakeRequests.has(window) || this.creatingPackIntakes.has(window) ||
        this.pendingPackIntakeWorkspaces.has(window)) {
      throw new Error("A Pack run is still using the browser. Stop the run or wait for it to finish.");
    }
    if (this.openWorkspaces.has(window)) this.close(window);
    this.options.getIconCollections?.()?.releaseWindow?.(window);
    this.options.browserOwners.clear(window);
    this.clearPackIntake(window);
    this.options.browserOwners.clear(window);
    const state = createPackIntakeState(intakeId, kind);
    this.setPackIntake(window, state);
    return structuredClone(state);
  }

  async openPackIntake(window: ReferenceBrowserWindow, intakeIdValue: unknown): Promise<PackIntakeStateV1> {
    const intakeId = packIdSchema.parse(intakeIdValue);
    if (window.isDestroyed()) {
      throw new Error("Close the current Pack workspace before opening a Pack intake.");
    }
    const current = this.packIntakes.get(window);
    if (current?.intakeId === intakeId) return structuredClone(current);
    if (this.activePackChatRequests.has(window)) {
      throw new Error("A Pack run is still using the browser. Stop the run or wait for it to finish.");
    }
    if (this.activePackIntakeRequests.has(window) || this.creatingPackIntakes.has(window) ||
        this.pendingPackIntakeWorkspaces.has(window)) {
      throw new Error("A Pack run is still using the browser. Stop the run or wait for it to finish.");
    }
    if (this.openWorkspaces.has(window)) this.close(window);
    this.options.getIconCollections?.()?.releaseWindow?.(window);
    this.options.browserOwners.clear(window);
    if (this.openWorkspaces.has(window)) {
      throw new Error("Close the current Pack workspace before opening a Pack intake.");
    }
    const state = await this.options.store.loadPackIntake(intakeId);
    if (!state) throw new Error("The saved Pack intake is no longer available.");
    this.setPackIntake(window, state);
    this.persistedPackIntakeRevisions.set(window, state.revision);
    return structuredClone(state);
  }

  async savePackIntake(window: ReferenceBrowserWindow, intakeIdValue: unknown): Promise<PackIntakeStateV1> {
    const intakeId = packIdSchema.parse(intakeIdValue);
    this.assertPackIntakeEditable(window);
    const state = this.requirePackIntake(window, intakeId);
    const saved = await this.options.store.savePackIntake(
      state,
      this.persistedPackIntakeRevisions.get(window) ?? null,
    );
    this.persistedPackIntakeRevisions.set(window, saved.revision);
    return structuredClone(saved);
  }

  currentPackIntake(window: ReferenceBrowserWindow): PackIntakeStateV1 | null {
    const state = this.packIntakes.get(window);
    return state ? structuredClone(state) : null;
  }

  async updatePackIntakeScope(
    window: ReferenceBrowserWindow,
    requestValue: unknown,
  ): Promise<PackIntakeStateV1> {
    const request = packIntakeScopeUpdateRequestSchemaV1.parse(requestValue);
    this.assertPackIntakeEditable(window);
    let state = this.requirePackIntake(window, request.intakeId);
    if (state.revision !== request.revision) throw new Error("The Pack intake changed. Review it again before editing.");
    const scope = packIntakeScopeSchemaV1.parse(request.scope);
    if (scope.version?.trim()) {
      const version = normalizePackVersion(scope.version);
      if (!version) throw new Error(packVersionFieldError);
      scope.version = version;
    }
    const references = scope.references.map((reference) => {
      if (!isAllowedPublicReferenceUrl(reference)) throw new Error("Enter an HTTP or HTTPS reference URL.");
      return new URL(reference).toString();
    });
    const normalizedScope = { ...scope, references: uniquePackSourceUrls(references) };
    if (JSON.stringify(normalizedScope) === JSON.stringify(state.scope)) {
      return structuredClone(state);
    }
    const active = this.activePackIntakeRequests.get(window);
    if (active) {
      active.controller.abort("setup-edited");
      if (active.completion) await active.completion;
      state = this.requirePackIntake(window, request.intakeId);
      if (JSON.stringify(normalizedScope) === JSON.stringify(state.scope)) {
        return structuredClone(state);
      }
      if (state.revision !== request.revision + 1) {
        throw new Error("The Pack intake changed while the current request stopped. Review it again before editing.");
      }
    }
    const updated = packIntakeStateSchemaV1.parse({
      ...state,
      revision: state.revision + 1,
      scope: normalizedScope,
      confirmedScopeFields: [...new Set([
        ...(state.confirmedScopeFields ?? []),
        ...(request.confirmedFields ?? []),
      ])],
      messages: stalePackChoiceMessages(state.messages, "The Pack scope changed."),
      ...(state.changeSets
        ? { changeSets: stalePackChoiceChangeSets(state.changeSets, "The Pack scope changed.") }
        : {}),
    });
    this.setPackIntake(window, updated);
    this.pendingPackIntakeReviews.delete(window);
    return structuredClone(updated);
  }

  savePackIntakeDraft(
    window: ReferenceBrowserWindow,
    intakeIdValue: unknown,
    draftValue: unknown,
    referencesValue: unknown = undefined,
  ): PackIntakeStateV1 {
    const intakeId = packIdSchema.parse(intakeIdValue);
    const draft = z.string().max(16_384).parse(draftValue);
    this.assertPackIntakeEditable(window);
    const state = this.requirePackIntake(window, intakeId);
    const packReferences = referencesValue === undefined
      ? state.packReferences ?? []
      : z.array(packChatPackReferenceSchemaV1).max(32).parse(referencesValue);
    if (draft === state.draft &&
        JSON.stringify(packReferences) === JSON.stringify(state.packReferences ?? [])) {
      return structuredClone(state);
    }
    this.activePackIntakeRequests.get(window)?.controller.abort("setup-edited");
    const updated = packIntakeStateSchemaV1.parse({
      ...state,
      revision: state.revision + 1,
      draft,
      packReferences,
    });
    this.setPackIntake(window, updated);
    this.pendingPackIntakeReviews.delete(window);
    return structuredClone(updated);
  }

  async preparePackIntake(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackIntakeReviewV1> {
    const request = packIntakePrepareRequestSchemaV1.parse(requestValue);
    this.assertPackIntakeEditable(window);
    const state = this.requirePackIntake(window, request.intakeId);
    if (request.revision !== state.revision) throw new Error("The Pack intake changed. Review it again before sending.");
    if (!this.options.isCopilotReady()) throw new Error("Connect Copilot to continue setup.");
    if (!this.options.model.isModelAvailable(request.modelId) || !this.options.model.generatePackIntakeResponse) {
      throw new Error("Select a current available model before sending Pack Chat.");
    }
    const updated = packIntakeStateSchemaV1.parse({
      ...state,
      revision: state.revision + (request.preserveDraft || state.draft === request.message ? 0 : 1),
      draft: request.preserveDraft ? state.draft : request.message,
      packReferences: request.packReferences ?? state.packReferences ?? [],
    });
    this.setPackIntake(window, updated);
    const contextSummary = (state.kind === "icons"
      ? [
          `Collection: ${state.scope.productName || "missing"}`,
          `Version: ${state.scope.version || "missing"}`,
          `Intended contents: ${state.scope.intendedContents || "missing"}`,
          `Reference URLs: ${state.scope.references.length}`,
        ]
      : [
          `Product: ${state.scope.productName || "missing"}`,
          `Intended surfaces: ${state.scope.surfaces.length ? state.scope.surfaces.join("; ") : "missing"}`,
          `Reference URLs: ${state.scope.references.length}`,
        ]).join("\n");
    const discoveredInventory = await this.options.getDiscoveredInventory?.(
      window, undefined, `intake:${state.intakeId}`);
    const previousAttempt = previousFailedAttempt(state.messages);
    const mode = request.mode ?? "interactive";
    const prompt = JSON.stringify({
      kind: state.kind,
      executionMode: mode,
      ...(mode === "plan" ? {
        executionModeDirective:
          state.kind === "components"
            ? "PLAN MODE: Return a concise screen-first plan for one representative working screen. Name any explicitly requested pattern IDs, the one reusable part, default state, requested states, and one reviewed design value needed before expansion. Do not open browser tabs, navigate, write files, or start execution."
            : "PLAN MODE: Return a concise step-by-step plan for the user to review. Do not open browser tabs, navigate, write files, or start execution until the user switches out of Plan mode or asks you to execute.",
      } : mode === "autopilot" ? {
        executionModeDirective:
          "AUTOPILOT MODE: Work end-to-end until the Pack is built and validated. Do not ask the author to choose, confirm, or approve a next step; set choice to null and continue with the next Coverage gap. Stop only when a sign-in, rights declaration, or safety decision blocks every remaining path, and name that blocker in message.",
      } : {}),
      conversation: state.messages.filter((message) => message.status === "complete").slice(-40)
        .map(({ role, text }) => ({ role, text })),
      ...(previousAttempt ? { previousAttempt } : {}),
      currentScope: state.scope,
      discoveredInventory,
      message: request.message,
    });
    const review = packIntakeReviewSchemaV1.parse({
      schemaVersion: 1,
      reviewId: `request-${randomUUID()}`,
      intakeId: state.intakeId,
      revision: updated.revision,
      message: request.message,
      modelId: request.modelId,
      contextSummary,
      prompt: request.message,
      packReferences: request.packReferences ?? updated.packReferences ?? [],
    });
    this.pendingPackIntakeReviews.set(window, {
      review,
      context: prompt,
      preserveDraft: request.preserveDraft ?? false,
      mode,
    });
    return review;
  }

  async sendPackIntake(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackIntakeStateV1> {
    const request = packIntakeSendRequestSchemaV1.parse(requestValue);
    this.assertPackIntakeEditable(window);
    const pending = this.pendingPackIntakeReviews.get(window);
    const state = this.requirePackIntake(window, request.intakeId);
    if (!pending || pending.review.reviewId !== request.reviewId ||
        pending.review.revision !== state.revision ||
        (!pending.preserveDraft && state.draft !== pending.review.message)) {
      throw new Error("Review the current Pack Chat message before sending.");
    }
    if (this.activePackIntakeRequests.has(window)) throw new Error("A Pack Chat request is already running.");
    const active: ActivePackIntakeRequest = {
      ...pending,
      controller: new AbortController(),
      completion: null,
      stateRevision: state.revision + 1,
      canvasToolUpdated: false,
    };
    this.pendingPackIntakeReviews.delete(window);
    this.activePackIntakeRequests.set(window, active);
    const userMessage = {
      messageId: `message-${randomUUID()}`,
      requestId: pending.review.reviewId,
      role: "user" as const,
      text: pending.review.message,
      status: "sending" as const,
      createdAt: new Date().toISOString(),
      ...(pending.review.packReferences.length ? { packReferences: pending.review.packReferences } : {}),
    };
    const sending = packIntakeStateSchemaV1.parse({
      ...state,
      revision: state.revision + 1,
      draft: pending.preserveDraft ? state.draft : "",
      packReferences: state.packReferences ?? [],
      messages: [
        ...state.messages.map((message) => message.choice?.status === "pending"
          ? { ...message, choice: { ...message.choice, status: "superseded" as const } }
          : message),
        userMessage,
      ].slice(-200),
      ...(state.changeSets ? {
        changeSets: !pending.automaticContinuation
          ? state.changeSets.map((changeSet) => changeSet.status === "proposed"
          ? { ...changeSet, status: "superseded" as const }
          : changeSet)
          : state.changeSets,
      } : {}),
    });
    this.setPackIntake(window, sending);
    active.stateRevision = sending.revision;
    active.completion = this.runPackIntakeRequest(window, active, userMessage.messageId);
    return active.completion;
  }

  async stopPackIntake(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackIntakeStateV1> {
    const request = packIntakeStopRequestSchemaV1.parse(requestValue);
    const choice = this.activePackChoiceRequests.get(window);
    if (choice?.owner.kind === "pack-intake" &&
        choice.owner.intakeId === request.intakeId &&
        choice.requestId === request.requestId) {
      choice.controller.abort();
      await choice.completion.catch(() => undefined);
      return this.requirePackIntake(window, request.intakeId);
    }
    const active = this.activePackIntakeRequests.get(window);
    if (!active || active.review.intakeId !== request.intakeId ||
        active.review.reviewId !== request.requestId) {
      throw new Error("The Pack Chat request changed before it could stop.");
    }
    active.controller.abort("user");
    return active.completion ? active.completion : this.requirePackIntake(window, request.intakeId);
  }

  answerPackIntakeQuestion(window: ReferenceBrowserWindow, requestValue: unknown): PackIntakeStateV1 {
    const request = packIntakeAnswerRequestSchemaV1.parse(requestValue);
    this.assertPackIntakeEditable(window);
    if (!this.options.isCopilotReady()) throw new Error("Connect Copilot to continue setup.");
    const state = this.requirePackIntake(window, request.intakeId);
    if (this.activePackIntakeRequests.has(window)) {
      throw new Error("This Pack Chat question is no longer current.");
    }
    const messageIndex = state.messages.findIndex((item) =>
      item.requestId === request.requestId && item.a2uiSurface?.surfaceId === request.surfaceId);
    const message = state.messages[messageIndex];
    if (!message?.a2uiSurface || state.messages.slice(messageIndex + 1).some((item) => item.role === "user")) {
      throw new Error("This Pack Chat question is no longer current.");
    }
    const draft = composePackAnswerDraft(state.draft, message.a2uiSurface.components, request.buttonId);
    if (draft === null) throw new Error("This Pack Chat answer is unavailable.");
    const updated = packIntakeStateSchemaV1.parse({
      ...state,
      revision: state.revision + 1,
      draft,
    });
    this.setPackIntake(window, updated);
    return structuredClone(updated);
  }

  addPackIntakeReference(window: ReferenceBrowserWindow, requestValue: unknown): PackIntakeStateV1 {
    const request = packIntakeReferenceRequestSchemaV1.parse(requestValue);
    this.assertPackIntakeEditable(window);
    if (!this.options.isCopilotReady()) throw new Error("Connect Copilot to continue setup.");
    const state = this.requirePackIntake(window, request.intakeId);
    if (!isAllowedPublicReferenceUrl(request.url)) throw new Error("Enter an HTTP or HTTPS reference URL.");
    const url = new URL(request.url).toString();
    if (uniquePackSourceUrls(state.scope.references).includes(url)) return structuredClone(state);
    const updated = packIntakeStateSchemaV1.parse({
      ...state,
      revision: state.revision + 1,
      scope: { ...state.scope, references: [...state.scope.references, url].slice(-64) },
      messages: stalePackChoiceMessages(state.messages, "The Pack scope changed."),
      ...(state.changeSets
        ? { changeSets: stalePackChoiceChangeSets(state.changeSets, "The Pack scope changed.") }
        : {}),
    });
    this.setPackIntake(window, updated);
    this.pendingPackIntakeReviews.delete(window);
    return structuredClone(updated);
  }

  async cancelPackIntake(window: ReferenceBrowserWindow, intakeIdValue: unknown): Promise<void> {
    const intakeId = packIdSchema.parse(intakeIdValue);
    this.assertPackIntakeEditable(window);
    const state = this.packIntakes.get(window);
    if (!state || state.intakeId !== intakeId) return;
    const active = this.activePackIntakeRequests.get(window);
    if (active) {
      active.controller.abort();
      if (active.completion) await active.completion;
    }
    this.clearPackIntake(window);
  }

  async listPackIntakes(): Promise<PackWorkspaceListItemV1[]> {
    return (await this.options.store.listPackIntakes()).map((state) => ({
      kind: "intake",
      workspaceId: state.intakeId,
      intakeId: state.intakeId,
      revision: state.revision,
      intakeKind: state.kind,
      name: state.scope.productName.trim() || (state.kind === "icons" ? "Icon collection setup" : "Pack setup"),
    }));
  }
  private requirePackIntake(window: ReferenceBrowserWindow, intakeId: string): PackIntakeStateV1 {
    const state = this.packIntakes.get(window);
    if (window.isDestroyed() || !state || state.intakeId !== intakeId) {
      throw new Error("The Pack intake changed.");
    }
    return state;
  }

  private assertPackIntakeEditable(window: ReferenceBrowserWindow): void {
    if (this.creatingPackIntakes.has(window) || this.pendingPackIntakeWorkspaces.has(window)) {
      throw new Error("Pack Chat history is being saved. Retry the save before editing the intake.");
    }
  }

  private async runPackIntakeRequest(
    window: ReferenceBrowserWindow,
    active: ActivePackIntakeRequest,
    messageId: string,
  ): Promise<PackIntakeStateV1> {
    const review = active.review;
    const activity = this.createPackChatActivityEmitter(window, review.reviewId, {
      kind: "pack-intake",
      intakeId: review.intakeId,
      intakeRevision: review.revision,
    });
    activity.emitStart();
    let promotedIntake: PackIntakeStateV1 | null = null;
    try {
      if (!this.options.isCopilotReady()) throw new Error("Connect Copilot to continue setup.");
      if (!this.options.model.generatePackIntakeResponse ||
          !this.options.model.isModelAvailable(review.modelId)) {
        throw new Error("Select a current available model before sending Pack Chat.");
      }
      let raw = await this.options.model.generatePackIntakeResponse(
        review.prompt,
        review.modelId,
        active.controller.signal,
        active.context,
        (update) => activity.emitUpdate(update),
        (delta) => activity.emitDelta(delta),
        review.intakeId,
      );
      if (active.controller.signal.aborted) throw new Error("Pack Chat request stopped.");
      let response: ReturnType<typeof packIntakeResponseSchemaV1.parse>;
      try {
        response = packIntakeResponseSchemaV1.parse(raw);
        assertMeaningfulPackResponse(response);
      } catch (error) {
        raw = await this.options.model.generatePackIntakeResponse(
          review.prompt + responseValidationCorrection(error),
          review.modelId,
          active.controller.signal,
          active.context + responseValidationCorrection(error),
          (update) => activity.emitUpdate(update),
          (delta) => activity.emitDelta(delta),
          review.intakeId,
        );
        if (active.controller.signal.aborted) throw new Error("Pack Chat request stopped.");
        response = packIntakeResponseSchemaV1.parse(raw);
        assertMeaningfulPackResponse(response);
      }
      let a2uiSurface: PackIntakeStateV1["messages"][number]["a2uiSurface"];
      let a2uiUnavailable = false;
      if (response.a2uiMessages.length) {
        const validated = validateA2UIMessageStrings(
          response.a2uiMessages,
          review.reviewId,
          String(review.revision),
        );
        if (validated?.surface) {
          a2uiSurface = {
            requestId: review.reviewId,
            intakeId: review.intakeId,
            intakeRevision: review.revision,
            sequence: validated.surface.sequence,
            surfaceId: validated.surface.surfaceId,
            root: "root",
            components: validated.surface.components,
          };
        } else if (!validated) {
          a2uiUnavailable = true;
        }
      }
      const current = this.requirePackIntake(window, review.intakeId);
      if (current.revision !== active.stateRevision ||
          !current.messages.some((message) => message.messageId === messageId && message.status === "sending")) {
        throw new Error("The Pack intake changed before the response arrived.");
      }
      const explicitReferences = this.extractPackIntakeReferences(review.message);
      const inferredReferences = (response.scope.references ?? [])
        .flatMap((reference) => this.extractPackIntakeReferences(reference));
      const references = active.canvasToolUpdated
        ? current.scope.references
        : uniquePackSourceUrls([
            ...current.scope.references,
            ...explicitReferences,
            ...inferredReferences,
          ]);
      let productName = active.canvasToolUpdated
        ? current.scope.productName
        : response.scope.productName ?? current.scope.productName;
      let surfaces = active.canvasToolUpdated
        ? current.scope.surfaces
        : response.scope.surfaces ?? current.scope.surfaces;
      let version = active.canvasToolUpdated
        ? current.scope.version ?? ""
        : normalizePackVersion(response.scope.version) ?? current.scope.version ?? "";
      let intendedContents = active.canvasToolUpdated
        ? current.scope.intendedContents ?? ""
        : response.scope.intendedContents ?? current.scope.intendedContents ?? "";
      if (!active.canvasToolUpdated &&
          response.kind && response.scope.kind && response.kind !== response.scope.kind) {
        throw new Error("Pack Chat returned conflicting content types.");
      }
      const responseKind = active.canvasToolUpdated ? current.kind : response.scope.kind ?? response.kind;
      const inferredKind = responseKind ?? (
        /\bpack\b/iu.test(review.message) && /\bicons?\b/iu.test(review.message)
          ? "icons"
          : current.kind
      );
      const referenceForName = references[0];
      if (!productName.trim()) {
        productName = inferPackProductName(review.message, response.message, referenceForName, inferredKind);
      }
      if (inferredKind === "icons") {
        if (!version.trim()) version = "0.1.0";
        if (!intendedContents.trim()) {
          intendedContents = `${productName || "Icon collection"} icons from ${referenceForName ??
            "the requested source"}.`;
        }
      } else if (!surfaces.length) {
        surfaces = inferComponentSurfaces(review.message, response.message, productName);
      }
      if (a2uiSurface) {
        a2uiSurface.intakeRevision = current.revision + 1;
      }
      const proposedChange = response.changeSet
        ? packIconAcquisitionChangeSchemaV2.parse(response.changeSet.change)
        : null;
      const isAcquisitionProposal = proposedChange &&
        (proposedChange.kind === "acquire-browser-assets" ||
          proposedChange.kind === "acquire-browser-inventory");
      const changeSet = active.requestedDownload || isAcquisitionProposal ? null : response.changeSet
        ? {
            changeSetId: `change-${randomUUID()}`,
            requestId: review.reviewId,
            owner: {
              kind: "pack-intake" as const,
              intakeId: current.intakeId,
              revision: current.revision + 1,
            },
            summary: response.changeSet.summary,
            change: proposedChange!,
            changeHash: packChatChangeHash(response.changeSet.change),
            status: "proposed" as const,
          }
        : null;
      let choiceSpec = active.requestedDownload || isAcquisitionProposal ? null
        : response.choice ? packChoiceSpecSchemaV1.parse(response.choice) : null;
      if (changeSet) {
        choiceSpec ??= acquisitionChoice(
          inferredKind,
          changeSet.change,
          false,
        );
      }
      if (choiceSpec?.options.some((option) => option.effect === "approve-change") && !changeSet) {
        throw new Error("The approval choice has no validated Pack change.");
      }
      const choice = choiceSpec
        ? choiceCard(
            review.reviewId,
            {
              kind: "pack-intake",
              intakeId: current.intakeId,
              revision: current.revision + 1,
            },
            choiceSpec,
            {
              details: changeSet ? acquisitionDetails(changeSet.change) : [response.message],
              ...(changeSet ? { contentHash: changeSet.changeHash } : {}),
              ...(changeSet ? { changeSetId: changeSet.changeSetId } : {}),
              modelId: review.modelId,
            },
          )
        : undefined;
      const assistantMessage: PackIntakeStateV1["messages"][number] = {
        messageId: `message-${randomUUID()}`,
        requestId: review.reviewId,
        role: "assistant",
        text: response.message,
        status: active.requestedDownload ? "sending" : "complete",
        createdAt: new Date().toISOString(),
        ...(a2uiSurface ? { a2uiSurface } : {}),
        ...(a2uiUnavailable ? { a2uiUnavailable: true } : {}),
        ...(choice ? { choice } : {}),
      };
      let updated = packIntakeStateSchemaV1.parse({
        ...current,
        kind: inferredKind,
        revision: current.revision + 1,
        draft: active.preserveDraft ? current.draft : "",
        scope: { productName, surfaces, references, version, intendedContents },
        confirmedScopeFields: [...new Set([
          ...(current.confirmedScopeFields ?? []),
          ...(response.confirmedScopeFields ?? []),
        ])],
        messages: [
          ...(choice ? staleChoiceMessages(current.messages, "A replacement Pack proposal arrived.")
            : current.messages).map((message) => message.messageId === messageId
            ? { ...message, status: "complete" as const }
            : message),
          assistantMessage,
        ].slice(-200),
        ...(stateHasChangeSets(current, changeSet)
          ? { changeSets: [...(current.changeSets ?? []), ...(changeSet ? [changeSet] : [])].slice(-50) }
          : {}),
      });
      this.setPackIntake(window, updated);
      promotedIntake = updated;
      const canContinueWorkspace = updated.kind === "icons"
        ? Boolean(this.options.getIconCollections?.() &&
          this.options.model.generateIconPackChatResponse)
        : Boolean(this.options.model.generatePackChatResponse);
      const creationContinuation = response.continuation === "request-creation";
      if (active.mode === "plan") {
        // Plan mode stops after presenting the plan without executing downloads or workspace promotion.
      } else if (active.requestedDownload) {
        await this.runRequestedIntakeDownload(window, active, updated);
      } else if (
        updated.kind === "icons" &&
        this.packIntakeReadyForWorkspace(updated) &&
        canContinueWorkspace &&
        !a2uiSurface &&
        await this.options.getDiscoveredInventory?.(
          window,
          undefined,
          `intake:${updated.intakeId}`,
        )
      ) {
        active.autoPromotion = true;
        this.autoPromotingPackIntakes.add(window);
        try {
          await this.createPackWorkspaceFromIntake(window, {
            intakeId: updated.intakeId,
            revision: updated.revision,
          });
        } finally {
          active.autoPromotion = false;
          this.autoPromotingPackIntakes.delete(window);
        }
      } else if (creationContinuation && this.packIntakeReadyForWorkspace(updated) &&
          canContinueWorkspace && !a2uiSurface) {
        active.autoPromotion = true;
        this.autoPromotingPackIntakes.add(window);
        try {
          await this.promoteAndContinuePackIntake(window, updated, active);
        } finally {
          active.autoPromotion = false;
          this.autoPromotingPackIntakes.delete(window);
        }
      }
      activity.emitTerminal("complete", updated.messages.at(-1)?.text);
      return structuredClone(updated);
    } catch (error) {
      const handoffState = this.packIntakes.get(window);
      const handoffReason = active.controller.signal.aborted ? active.controller.signal.reason : null;
      if (!promotedIntake && handoffState?.intakeId === review.intakeId &&
          handoffReason === "scope-complete" &&
          this.intakeScopeReadyForHandoff(handoffState)) {
        return await this.handOffIntakeToPackStage(window, active, messageId, handoffState, activity);
      }
      const stopped = active.controller.signal.aborted;
      activity.emitTerminal(stopped ? "stopped" : "error", stopped ? undefined : copilotErrorMessage(error));
      const current = this.packIntakes.get(window);
      if (current && current.intakeId !== review.intakeId) throw error;
      if (!current || current.intakeId !== review.intakeId) {
        const workspace = this.currentPackChatWorkspace(window);
        const snapshot = workspace?.kind === "icons"
          ? workspace.service.currentSnapshot(window)
          : null;
        if (snapshot && promotedIntake) {
          // The intake already became this Pack. Report the failure in its chat
          // instead of rejecting the IPC call with a raw error.
          const text = stopped
            ? "The icon download stopped."
            : snapshot.creationTask?.status === "failed"
              ? snapshot.creationTask.message
              : copilotErrorMessage(error);
          const status = stopped ? "stopped" as const : "failed" as const;
          await this.mutatePackChat(window, snapshot.workspaceId, (state) => {
            const pending = active.requestedDownload && state.messages.some((message) =>
              message.requestId === review.reviewId &&
              message.role === "assistant" && message.status === "sending");
            return {
              ...state,
              messages: (pending
                ? state.messages.map((message) =>
                    message.requestId === review.reviewId &&
                      message.role === "assistant" && message.status === "sending"
                      ? { ...message, text, status }
                      : message)
                : [...state.messages, {
                    messageId: `message-${randomUUID()}`,
                    requestId: review.reviewId,
                    role: "assistant" as const,
                    text,
                    status,
                    createdAt: new Date().toISOString(),
                  }]).slice(-200),
            };
          });
          return structuredClone(promotedIntake);
        }
        throw error;
      }
      const message = stopped
        ? agentStopMessage(isAgentStopCause(active.controller.signal.reason)
          ? active.controller.signal.reason : "user")
        : error instanceof Error ? error.message : "Pack Chat request failed.";
      const updated = packIntakeStateSchemaV1.parse({
        ...current,
        revision: current.revision + 1,
        draft: active.preserveDraft
          ? current.draft
          : current.draft === review.message ? "" : current.draft,
        messages: [
          ...current.messages.map((entry) =>
            entry.messageId === messageId ||
              (active.requestedDownload && entry.requestId === review.reviewId &&
                entry.role === "assistant" && entry.status === "sending")
              ? {
                  ...entry,
                  ...(entry.role === "assistant" ? { text: message } : {}),
                  status: stopped ? "stopped" as const : "failed" as const,
                }
              : entry),
          ...(active.requestedDownload ? [] : [
          {
            messageId: `message-${randomUUID()}`,
            requestId: review.reviewId,
            role: "assistant",
            text: message,
            status: stopped ? "stopped" : "failed",
            createdAt: new Date().toISOString(),
          },
          ]),
        ].slice(-200),
      });
      this.setPackIntake(window, updated);
      return structuredClone(updated);
    } finally {
      this.options.cancelPendingOriginApprovals?.(window, `intake:${review.intakeId}`);
      if (this.activePackIntakeRequests.get(window) === active) this.activePackIntakeRequests.delete(window);
    }
  }

  private extractPackIntakeReferences(text: string): string[] {
    const references = Array.from(text.matchAll(/https?:\/\/[^\s<>"']+/giu), ([match]) => {
      const candidate = match.replace(/[),.;\]}]+$/u, "");
      if (!isAllowedPublicReferenceUrl(candidate)) return "";
      try { return new URL(candidate).toString(); }
      catch { return ""; }
    }).filter(Boolean);
    return uniquePackSourceUrls(references);
  }

  private clearPackIntake(window: ReferenceBrowserWindow): void {
    const active = this.activePackIntakeRequests.get(window);
    if (active && !this.autoPromotingPackIntakes.has(window)) {
      active.controller.abort();
    }
    const state = this.packIntakes.get(window);
    const owner = this.options.browserOwners.getBrowserBinding(window);
    if (state && owner?.kind === "pack-intake" && owner.intakeId === state.intakeId) {
      this.options.browserOwners.clear(window);
    }
    this.pendingPackIntakeReviews.delete(window);
    this.packIntakes.delete(window);
    this.persistedPackIntakeRevisions.delete(window);
  }

  private setPackIntake(
    window: ReferenceBrowserWindow,
    state: PackIntakeStateV1,
    rolledBackWorkspaceId?: string,
  ): void {
    this.packIntakes.set(window, state);
    if (!this.options.browserOwners.getBinding(window)) {
      this.options.browserOwners.bindIntake(window, state.intakeId, state.revision);
    }
    this.options.onIntakeSnapshot?.(window, structuredClone(state), rolledBackWorkspaceId);
  }

  private packIntakeReadyForWorkspace(state: PackIntakeStateV1): boolean {
    const confirmed = new Set(state.confirmedScopeFields ?? []);
    return state.kind === "icons"
      ? Boolean(state.scope.productName.trim() &&
        state.scope.version?.trim() &&
        state.scope.intendedContents?.trim() &&
        state.scope.references.length &&
        confirmed.has("productName") &&
        confirmed.has("intendedContents") &&
        confirmed.has("references"))
      : Boolean(state.scope.productName.trim() &&
        state.scope.surfaces.length &&
        confirmed.has("productName") &&
        confirmed.has("surfaces"));
  }

  private async promoteAndContinuePackIntake(
    window: ReferenceBrowserWindow,
    state: PackIntakeStateV1,
    active: ActivePackIntakeRequest,
    forceContinue = false,
  ): Promise<PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2> {
    const snapshot = await this.createPackWorkspaceFromIntake(window, {
      intakeId: state.intakeId,
      revision: state.revision,
    });
    let binding = packChatBinding(snapshot);
    if (state.kind === "icons") {
      const icons = this.options.getIconCollections?.();
      if (!icons) throw new Error("The icon Pack workspace is unavailable.");
      const inventory = await this.options.getDiscoveredInventory?.(
        window, undefined, `pack:${snapshot.workspaceId}`);
      // A cached inventory is not a download request. The agent calls
      // pack_download_icons when it accepts the inventory; when it does not,
      // its reply already explains why, so the host must not download anyway.
      // A scope handoff ends setup before the agent replies, so the Pack stage always continues.
      if ((!inventory || forceContinue) && state.scope.references.length) {
        await this.continuePromotedPackChat(
          window, binding, active.review.modelId,
          "Get the full icon library from the source and build the Pack. If the source offers the icons " +
            "as download files, such as a ZIP archive, use those files." +
            (inventory ? " A discovered inventory exists; check it with pack_inventory_status." : ""),
          active.controller.signal,
          active.mode);
      }
    } else {
      const opened = this.currentPackChatWorkspace(window);
      if (opened?.kind === "component") {
        await this.saveComponentStarterDraft(window, opened.workspace);
        binding = this.bindingForPackChatWorkspace(window, opened);
      }
      const continued = await this.continuePromotedPackChat(
        window, binding, active.review.modelId,
        active.review.message, active.controller.signal, active.mode);
      const proposed = [...continued.changeSets].reverse()
        .find((item) => item.status === "proposed" && "candidate" in item &&
          !(active.mode === "interactive" && item.packReferences?.length));
      if (proposed) {
        await this.acceptPackChatChangeSetCore(window, {
          binding: this.bindingForPackChatWorkspace(
            window, this.currentPackChatWorkspace(window)!),
          changeSetId: proposed.changeSetId,
          contentHash: packChatStoredContentHash(proposed),
        });
      }
      const workspace = this.currentPackChatWorkspace(window);
      // The workspace tools build comparison previews after the agent links the captures.
      if (proposed && !active.controller.signal.aborted && workspace?.kind === "component" &&
          workspace.workspace.service.currentSnapshot().candidate?.output.components.length) {
        await this.continuePromotedPackChat(
          window,
          this.bindingForPackChatWorkspace(window, workspace),
          active.review.modelId,
          componentCandidateContinuationMessage,
          active.controller.signal,
          active.mode,
        );
      }
    }
    const current = this.currentPackChatWorkspace(window);
    if (!current) throw new Error("The promoted Pack workspace is unavailable.");
    return current.kind === "icons"
      ? current.service.currentSnapshot(window)!
      : current.workspace.service.currentSnapshot();
  }

  /** Promotes the intake and downloads and builds the inventory that the setup agent queued. */
  private async runRequestedIntakeDownload(
    window: ReferenceBrowserWindow,
    active: ActivePackIntakeRequest,
    updated: PackIntakeStateV1,
  ): Promise<void> {
    const requested = active.requestedDownload;
    if (!requested) throw new Error("No icon download is queued.");
    const review = active.review;
    active.autoPromotion = true;
    this.autoPromotingPackIntakes.add(window);
    try {
      const workspaceSnapshot = await this.createPackWorkspaceFromIntake(window, {
        intakeId: updated.intakeId,
        revision: updated.revision,
      }, false);
      if (!("assets" in workspaceSnapshot)) {
        throw new Error("The icon Pack workspace is unavailable.");
      }
      const icons = this.options.getIconCollections?.();
      if (!icons) throw new Error("The icon Pack workspace is unavailable.");
      await this.withActivePackToolWrite(window, async () => {
        const inventory = requested.inventory;
        const built = await this.acquireAndBuildIconPack(window, icons, workspaceSnapshot, {
          sourceLabel: requested.change.sourceLabel,
          pageUrl: inventory.pageUrl,
          inventoryHash: inventory.inventoryHash,
          expectedCount: inventory.totalCount,
          inventory,
        }, active.controller.signal);
        const previewAsset = built.assets.find((asset) =>
          asset.selected && asset.safety.status === "passing");
        if (!previewAsset || !built.candidate) {
          throw new Error("The icon Pack preview is unavailable.");
        }
        const binding = iconWorkspaceBinding(built);
        const preview = await icons.preview(window, {
          binding,
          assetId: previewAsset.assetId,
          variant: "packaged",
        });
        icons.readPreview(window, { binding, handleId: preview.handleId });
        await this.mutatePackChat(window, built.workspaceId, (state) => ({
          ...state,
          messages: state.messages.map((message) =>
            message.requestId === review.reviewId &&
              message.role === "assistant" && message.status === "sending"
              ? {
                  ...message,
                  text: `Downloaded and built ${built.assets.length.toLocaleString()} icons. They are on the Editor canvas.`,
                  status: "complete" as const,
                }
              : message,
          ).slice(-200),
        }));
        const pending = this.pendingPackIntakeWorkspaces.get(window);
        if (pending) await this.finishPackIntakeWorkspaceMigration(window, pending);
      });
    } catch (error) {
      const pending = this.pendingPackIntakeWorkspaces.get(window);
      const pendingIdentity = pending && {
        intakeId: pending.intakeId,
        workspaceId: pending.snapshot.workspaceId,
        revision: pending.revision,
      };
      this.options.recordLifecycle?.("pack-intake-download-failed", {
        intakeId: updated.intakeId,
        intakeRevision: updated.revision,
        workspaceId: pendingIdentity?.workspaceId ?? null,
        errorName: error instanceof Error ? error.name : typeof error,
        errorMessage: sanitizePackChatActivityText(copilotErrorMessage(error)) ?? null,
        aborted: active.controller.signal.aborted,
        abortReason: active.controller.signal.aborted
          ? sanitizePackChatActivityText(String(active.controller.signal.reason ?? "")) ?? null
          : null,
        hasSharedBrowser: Boolean(this.options.getSharedBrowserId?.(window)),
      });
      let cleanupFailures: Error[] = [];
      if (pending) {
        const failedIconSnapshot = pending.workspaceKind === "icons"
          ? this.options.getIconCollections?.()?.currentSnapshot(window)
          : null;
        const failedTaskMessage = failedIconSnapshot?.creationTask?.message ?? "";
        const failedTaskPersists = failedIconSnapshot?.workspaceId === pending.snapshot.workspaceId &&
          ["failed", "stopped"].includes(failedIconSnapshot.creationTask?.status ?? "") &&
          (failedTaskMessage.includes("Pack build failed") ||
            failedTaskMessage.includes("Icon identity changed"));
        if (failedTaskPersists) {
          await this.finishPackIntakeWorkspaceMigration(window, pending);
        } else {
          cleanupFailures = await this.rollbackCreatedIntakeWorkspace(
            window, updated, pending.sourceOwner, pending.workspaceKind, pending.snapshot.workspaceId);
        }
        if (cleanupFailures.length === 0 &&
            this.pendingPackIntakeWorkspaces.get(window)?.intakeId === pendingIdentity!.intakeId &&
            this.pendingPackIntakeWorkspaces.get(window)?.snapshot.workspaceId === pendingIdentity!.workspaceId &&
            this.pendingPackIntakeWorkspaces.get(window)?.revision === pendingIdentity!.revision) {
          this.pendingPackIntakeWorkspaces.delete(window);
        }
      }
      throw packPromotionError(error, cleanupFailures);
    } finally {
      active.autoPromotion = false;
      this.autoPromotingPackIntakes.delete(window);
    }
  }

  /** Completes setup without an agent reply and continues in the Pack stage, which has the download tools. */
  private async handOffIntakeToPackStage(
    window: ReferenceBrowserWindow,
    active: ActivePackIntakeRequest,
    messageId: string,
    current: PackIntakeStateV1,
    activity: { emitTerminal(type: "complete" | "error" | "stopped", message?: string): void },
  ): Promise<PackIntakeStateV1> {
    const queuedDownload = Boolean(active.requestedDownload);
    const handoffText = queuedDownload
      ? "Scope saved. Downloading the discovered icons and building the Pack."
      : scopeHandoffMessage(current.kind);
    let updated = packIntakeStateSchemaV1.parse({
      ...current,
      revision: current.revision + 1,
      draft: active.preserveDraft ? current.draft : "",
      messages: [
        ...current.messages.map((message) => message.messageId === messageId
          ? { ...message, status: "complete" as const }
          : message),
        {
          messageId: `message-${randomUUID()}`,
          requestId: active.review.reviewId,
          role: "assistant" as const,
          text: handoffText,
          status: queuedDownload ? "sending" as const : "complete" as const,
          createdAt: new Date().toISOString(),
        },
      ].slice(-200),
    });
    this.setPackIntake(window, updated);
    active.controller = new AbortController();
    active.autoPromotion = true;
    this.autoPromotingPackIntakes.add(window);
    try {
      if (queuedDownload) {
        await this.runRequestedIntakeDownload(window, active, updated);
      } else {
        await this.promoteAndContinuePackIntake(window, updated, active, true);
      }
      activity.emitTerminal("complete", handoffText);
    } catch (error) {
      const stopped = active.controller.signal.aborted;
      const message = stopped ? agentStopMessage("user") : copilotErrorMessage(error);
      activity.emitTerminal(stopped ? "stopped" : "error", stopped ? undefined : message);
      const preservedIntake = this.packIntakes.get(window);
      if (preservedIntake?.intakeId === current.intakeId) {
        updated = packIntakeStateSchemaV1.parse({
          ...preservedIntake,
          revision: preservedIntake.revision + 1,
          messages: [
            ...preservedIntake.messages.map((entry) =>
              entry.requestId === active.review.reviewId &&
                entry.role === "assistant" && entry.status === "sending"
                ? {
                    ...entry,
                    text: message,
                    status: stopped ? "stopped" as const : "failed" as const,
                  }
                : entry),
          ].slice(-200),
        });
        this.setPackIntake(window, updated);
        return structuredClone(updated);
      }
      const workspace = this.currentPackChatWorkspace(window);
      const workspaceId = workspace?.kind === "icons"
        ? workspace.service.currentSnapshot(window)?.workspaceId
        : workspace?.workspace.service.currentSnapshot().workspaceId;
      if (!workspaceId) throw error;
      await this.mutatePackChat(window, workspaceId, (state) => ({
        ...state,
        messages: [...state.messages, {
          messageId: `message-${randomUUID()}`,
          requestId: active.review.reviewId,
          role: "assistant" as const,
          text: message,
          status: stopped ? "stopped" as const : "failed" as const,
          createdAt: new Date().toISOString(),
        }].slice(-200),
      }));
    } finally {
      active.autoPromotion = false;
      this.autoPromotingPackIntakes.delete(window);
    }
    return structuredClone(updated);
  }

  private async continuePromotedPackChat(
    window: ReferenceBrowserWindow,
    binding: PackWorkspaceBindingV1,
    modelId: string,
    message: string,
    signal: AbortSignal,
    mode: PackChatExecutionMode = "interactive",
  ): Promise<PackChatStateV1> {
    const references = this.activePackIntakeRequests.get(window)?.review.packReferences ?? [];
    const review = await this.preparePackChat(window, {
      binding, message, modelId, preserveDraft: true, mode, packReferences: references,
    });
    const operation = this.sendPackChat(window, {
      binding, reviewId: review.reviewId,
    });
    const stop = () => this.stopActivePackChat(window);
    signal.addEventListener("abort", stop, { once: true });
    try {
      return await operation;
    } finally {
      signal.removeEventListener("abort", stop);
    }
  }

  create(window: ReferenceBrowserWindow, briefValue: unknown): PackWorkspaceSnapshotV1 {
    return this.createWorkspace(window, briefValue, true);
  }

  private createWorkspace(
    window: ReferenceBrowserWindow,
    briefValue: unknown,
    publishInitial: boolean,
    workspaceId = `workspace-${randomUUID()}`,
  ): PackWorkspaceSnapshotV1 {
    this.assertNoOpenWorkspace(window);
    const brief = packBriefSchemaV1.parse(briefValue);
    const snapshot = validatePackWorkspaceSnapshot({
      schemaVersion: 1,
      workspaceId,
      revision: 0,
      request: null,
      brief,
      selectedEvidence: [],
      plan: null,
      progress: [],
      candidate: null,
      runtime: packRuntimeProfileV1,
      build: null,
      preview: packPreviewStateSchemaV1.parse({ schemaVersion: 1, status: "not-run" }),
      findings: [],
      browser: null,
      creationTask: null,
    }, sha256);
    const evidenceStore = this.options.createEvidenceStore(window);
    try {
      return this.attach(window, snapshot, null, evidenceStore, publishInitial, false);
    } catch (error) {
      evidenceStore.clear();
      throw error;
    }
  }

  async createPackWorkspaceFromIntake(
    window: ReferenceBrowserWindow,
    requestValue: unknown,
    commitPromotion = true,
    directorCreation?: import("../shared/pack-intake.js").DirectorPackCreationBindingV1,
    isDirectorCurrent?: () => boolean,
  ): Promise<PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2> {
    const request = packIntakeCreateRequestSchemaV1.parse(requestValue);
    if (!this.packIntakes.has(window)) {
      const existing = this.currentPackChatWorkspace(window);
      if (existing) {
        const existingId = existing.kind === "icons"
          ? existing.service.currentSnapshot(window)?.workspaceId
          : existing.workspace.service.currentSnapshot().workspaceId;
        if (directorCreation && existingId !== directorCreation.workspaceId) {
          throw new Error("The active Pack does not match this Director creation attempt.");
        }
        return existing.kind === "icons"
          ? existing.service.currentSnapshot(window)!
          : existing.workspace.service.currentSnapshot();
      }
    }
    const state = this.requirePackIntake(window, request.intakeId);
    if (directorCreation) {
      if (directorCreation.intakeId !== state.intakeId ||
          directorCreation.packKind !== state.kind) {
        throw new Error("The Pack creation binding does not match this intake.");
      }
      const existingComponent = await this.options.store.loadWorkspace(directorCreation.workspaceId);
      const iconCollections = this.options.getIconCollections?.();
      const existingIcon = iconCollections
        ? await iconCollections.list()
          .then((items) => items.find((item) => item.workspaceId === directorCreation.workspaceId) ?? null)
        : null;
      if (existingComponent) {
        if (JSON.stringify(existingComponent.directorCreation) !== JSON.stringify(directorCreation)) {
          throw new Error("The saved Pack creation binding changed.");
        }
        return this.attachRecoveredPackWorkspace(window, existingComponent.snapshot);
      }
      if (existingIcon) {
        const recovered = await this.attachRecoveredIconWorkspace(window, existingIcon);
        const savedBinding = iconCollections?.currentDirectorCreationBinding(window);
        if (JSON.stringify(savedBinding) !== JSON.stringify(directorCreation)) {
          throw new Error("The saved icon Pack creation binding changed.");
        }
        return recovered;
      }
    }
    const pending = this.pendingPackIntakeWorkspaces.get(window);
    const sourceOwner = pending?.sourceOwner ?? this.options.browserOwners.getBrowserBinding(window);
    if (sourceOwner?.kind !== "pack-intake" || sourceOwner.intakeId !== state.intakeId) {
      throw new Error("The Pack intake browser owner changed.");
    }

    if (pending) {
      if (pending.intakeId !== request.intakeId || pending.revision !== request.revision ||
          state.revision !== request.revision) {
        throw new Error("The Pack scope changed. Review it again before creating the Pack.");
      }
      return this.finishPackIntakeWorkspaceMigration(window, pending);
    }
    if (!this.options.isCopilotReady()) throw new Error("Connect Copilot to continue setup.");
    if (state.revision < request.revision ||
        (this.activePackIntakeRequests.has(window) &&
          !this.autoPromotingPackIntakes.has(window)) ||
        this.pendingPackIntakeReviews.has(window) || this.openWorkspaces.has(window) ||
        this.creatingPackIntakes.has(window) || this.pendingPackIntakeWorkspaces.has(window)) {
      throw new Error("The Pack scope changed. Review it again before creating the Pack.");
    }

    this.creatingPackIntakes.add(window);
    let workspaceKind: "components" | "icons" = state.kind === "icons" ? "icons" : "components";
    let snapshot: PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2;
    let createdWorkspaceId: string | null = null;
    try {
      if (state.kind === "icons") {
        const iconCollections = this.options.getIconCollections?.();
        if (!iconCollections) throw new Error("The icon Pack workspace is unavailable.");
        if (!state.scope.productName.trim() || !state.scope.version?.trim() || !state.scope.intendedContents?.trim()) {
          throw new Error("Confirm the collection name, version, and intended contents in Pack Chat before creating it.");
        }
        const version = normalizePackVersion(state.scope.version);
        if (!version) throw new Error(packVersionFieldError);
        const inventory = await this.options.getDiscoveredInventory?.(
          window,
          undefined,
          `intake:${state.intakeId}`,
        );
        if (inventory) normalizePackIconDiscoveredInventoryV2(inventory);
        if (isDirectorCurrent && !isDirectorCurrent()) {
          throw new Error("The Director Pack creation stopped before the owner write.");
        }
        snapshot = await iconCollections.create(window, packIconCollectionIntakeSchemaV2.parse({
          schemaVersion: 2,
          productName: state.scope.productName.trim(),
          version,
          intendedContents: state.scope.intendedContents.trim(),
          references: state.scope.references,
        }), directorCreation, isDirectorCurrent);
        createdWorkspaceId = snapshot.workspaceId;
        workspaceKind = "icons";
        if (inventory) {
          snapshot = await iconCollections.setDiscoveredInventory(window, inventory);
        }
      } else {
        if (!state.scope.productName.trim() || !state.scope.surfaces.length) {
          throw new Error("Confirm a product name and at least one intended surface in Pack Chat before creating the Pack.");
        }
        const intake = packWorkspaceIntakeSchemaV1.parse({
          schemaVersion: 1,
          productName: state.scope.productName,
          surfaces: state.scope.surfaces,
          references: state.scope.references,
        });
        snapshot = await this.createSaved(
          window,
          intake,
          directorCreation,
          isDirectorCurrent,
        );
        createdWorkspaceId = snapshot.workspaceId;
        workspaceKind = "components";
      }
    } catch (error) {
      this.creatingPackIntakes.delete(window);
      let cleanupFailures: Error[] = [];
      if (createdWorkspaceId) {
        cleanupFailures = await this.rollbackCreatedIntakeWorkspace(
          window, state, sourceOwner, workspaceKind, createdWorkspaceId);
      }
      throw packPromotionError(error, cleanupFailures);
    }
    const messages = state.messages
      .map(({ messageId, requestId, role, text, status, createdAt, packReferences }) => ({
        messageId,
        requestId,
        role,
        text,
        status,
        createdAt,
        ...(packReferences?.length ? { packReferences } : {}),
      }));
    const migration: PendingPackIntakeWorkspace = {
      intakeId: request.intakeId,
      revision: state.revision,
      workspaceKind,
      snapshot,
      messages,
      draft: state.draft,
      state,
      sourceOwner,
    };
    this.creatingPackIntakes.delete(window);
    this.pendingPackIntakeWorkspaces.set(window, migration);
    try {
      await this.promotePackBrowserScope(
        window,
        `intake:${request.intakeId}`,
        `pack:${snapshot.workspaceId}`,
      );
      return await this.finishPackIntakeWorkspaceMigration(window, migration, !commitPromotion);
    } catch (error) {
      if (commitPromotion) {
        throw error;
      }
      const cleanupFailures = await this.rollbackCreatedIntakeWorkspace(
        window, state, sourceOwner, workspaceKind, snapshot.workspaceId);
      if (cleanupFailures.length === 0 &&
          this.pendingPackIntakeWorkspaces.get(window) === migration) {
        this.pendingPackIntakeWorkspaces.delete(window);
      }
      throw packPromotionError(error, cleanupFailures);
    }
  }

  private async attachRecoveredPackWorkspace(
    window: ReferenceBrowserWindow,
    snapshot: PackWorkspaceSnapshotV1,
  ): Promise<PackWorkspaceSnapshotV1> {
    const current = this.currentSnapshot(window);
    return current?.workspaceId === snapshot.workspaceId
      ? current
      : (await this.load(window, snapshot.workspaceId))!;
  }

  private async attachRecoveredIconWorkspace(
    window: ReferenceBrowserWindow,
    item: { workspaceId: string },
  ): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    const icons = this.options.getIconCollections?.();
    if (!icons) throw new Error("The icon Pack workspace is unavailable.");
    const current = icons.currentSnapshot(window);
    return current?.workspaceId === item.workspaceId
      ? current
      : (await icons.load(window, item.workspaceId))!;
  }

  private async rollbackCreatedIntakeWorkspace(
    window: ReferenceBrowserWindow,
    state: PackIntakeStateV1,
    sourceOwner: PackIntakeBrowserOwnerBinding,
    workspaceKind: "components" | "icons",
    workspaceId: string,
  ): Promise<Error[]> {
    const initialOwner = this.options.browserOwners.getCurrentOwner(window);
    if (initialOwner?.kind !== "pack-workspace" || initialOwner.workspaceId !== workspaceId) {
      return [new Error("The Pack workspace owner changed before cleanup. The new owner and workspace were preserved.")];
    }
    const ownerIsCurrent = () => {
      const owner = this.options.browserOwners.getCurrentOwner(window);
      return owner?.kind === "pack-workspace" &&
        owner.workspaceId === workspaceId &&
        owner.ownerRequestId === initialOwner.ownerRequestId &&
        owner.ownerGeneration === initialOwner.ownerGeneration;
    };
    if (!ownerIsCurrent()) {
      return [new Error("The Pack workspace owner changed before cleanup. The new owner and workspace were preserved.")];
    }
    try {
      await this.promotePackBrowserScope(
        window,
        `pack:${workspaceId}`,
        `intake:${state.intakeId}`,
      );
    } catch (error) {
      return [new Error(`The Pack browser scope could not be restored: ${copilotErrorMessage(error)}`)];
    }
    if (!ownerIsCurrent()) {
      const owner = this.options.browserOwners.getBrowserBinding(window);
      const ownerScope = owner?.packScopeKey ??
        (owner?.kind === "pack-workspace"
          ? `pack:${owner.workspaceId}`
          : owner?.kind === "pack-intake"
            ? `intake:${owner.intakeId}`
            : undefined);
      if (ownerScope) {
        try {
          await this.promotePackBrowserScope(
            window,
            `intake:${state.intakeId}`,
            ownerScope,
          );
        } catch (scopeError) {
          return [
            new Error("The Pack workspace owner changed during scope restoration. The new owner and workspace were preserved."),
            new Error(`The new Pack owner's browser scope could not be restored: ${copilotErrorMessage(scopeError)}`),
          ];
        }
      }
      return [new Error("The Pack workspace owner changed during scope restoration. The new owner and workspace were preserved.")];
    }
    let ownerClearedByClose = false;
    let ownerRestoredBeforeDelete = false;
    try {
      if (workspaceKind === "icons") {
        const icons = this.options.getIconCollections?.();
        if (!icons) throw new Error("The icon Pack workspace is unavailable.");
        await icons.rollbackCreated(window, workspaceId, ownerIsCurrent, () => {
          const currentIntake = this.packIntakes.get(window);
          if (!currentIntake || currentIntake.intakeId !== state.intakeId ||
              currentIntake.revision !== state.revision) {
            throw new Error("The Pack intake changed during cleanup. The newer intake was preserved.");
          }
          // Restore intake ownership before deleting the workspace directory so owner checks never
          // see a missing directory or publish an empty owner that closes the shared browser.
          this.options.browserOwners.restoreIntake(window, sourceOwner, state.revision, initialOwner);
          ownerRestoredBeforeDelete = true;
        });
      } else {
        const workspace = this.openWorkspaces.get(window);
        if (!workspace || workspace.service.currentSnapshot().workspaceId !== workspaceId) {
          throw new Error("The Pack workspace changed before it could be removed.");
        }
        if (!this.close(window)) throw new Error("The incomplete Pack workspace could not be closed.");
        ownerClearedByClose = true;
        const deleted = await this.options.store.delete(workspaceId);
        if (!deleted) throw new Error("The incomplete Pack workspace could not be removed.");
      }
    } catch (error) {
      const failures = [
        new Error(`The incomplete Pack workspace could not be removed: ${copilotErrorMessage(error)}`),
      ];
      let owner = this.options.browserOwners.getBrowserBinding(window);
      const closed = workspaceKind === "icons"
        ? this.options.getIconCollections?.()?.currentSnapshot(window)?.workspaceId !== workspaceId
        : this.openWorkspaces.get(window)?.service.currentSnapshot().workspaceId !== workspaceId;
      if (owner?.kind === "pack-workspace" && closed &&
          owner.workspaceId === workspaceId &&
          owner.ownerRequestId === initialOwner.ownerRequestId &&
          owner.ownerGeneration === initialOwner.ownerGeneration) {
        this.options.browserOwners.clear(window);
        owner = null;
      }
      const ownerScope = owner?.packScopeKey ??
        (owner?.kind === "pack-workspace"
          ? `pack:${owner.workspaceId}`
          : owner?.kind === "pack-intake"
            ? `intake:${owner.intakeId}`
            : undefined);
      if (ownerScope) {
        try {
          await this.promotePackBrowserScope(
            window,
            `intake:${state.intakeId}`,
            ownerScope,
          );
        } catch (scopeError) {
          failures.push(new Error(
            `The remaining workspace's browser scope could not be restored: ${copilotErrorMessage(scopeError)}`,
          ));
        }
      } else {
        const currentIntake = this.packIntakes.get(window);
        if (currentIntake?.intakeId === state.intakeId &&
            currentIntake.revision === state.revision) {
          try {
            this.options.browserOwners.restoreIntake(window, sourceOwner, state.revision);
          } catch (ownerError) {
            failures.push(new Error(
              `The Pack intake owner could not be restored: ${copilotErrorMessage(ownerError)}`,
            ));
          }
        }
      }
      return failures;
    }
    if (!ownerRestoredBeforeDelete) {
      if (!ownerClearedByClose && !ownerIsCurrent()) {
        return [new Error("The Pack workspace owner changed after cleanup. The current owner was preserved.")];
      }
      const currentIntake = this.packIntakes.get(window);
      if (!currentIntake || currentIntake.intakeId !== state.intakeId ||
          currentIntake.revision !== state.revision) {
        return [new Error("The Pack intake changed during cleanup. The newer intake was preserved.")];
      }
      if (!ownerClearedByClose) this.options.browserOwners.clear(window);
      if (this.options.browserOwners.getBrowserBinding(window)) {
        return [new Error("A newer Pack owner appeared during cleanup and was preserved.")];
      }
      try {
        this.options.browserOwners.restoreIntake(window, sourceOwner, state.revision);
      } catch (error) {
        return [new Error(`The Pack intake owner could not be restored: ${copilotErrorMessage(error)}`)];
      }
    }
    const restoredOwner = this.options.browserOwners.getBrowserBinding(window);
    if (!restoredOwner || !("intakeId" in restoredOwner) ||
        restoredOwner.ownerRequestId !== sourceOwner.ownerRequestId) {
      return [new Error("The Pack intake owner could not be restored. The current owner was preserved.")];
    }
    this.setPackIntake(window, structuredClone(state), workspaceKind === "icons" ? workspaceId : undefined);
    return [];
  }

  private async finishPackIntakeWorkspaceMigration(
    window: ReferenceBrowserWindow,
    pending: PendingPackIntakeWorkspace,
    preserveIntake = false,
  ): Promise<PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2> {
    const targetOwner = this.options.browserOwners.getBinding(window);
    if (targetOwner &&
        targetOwner.workspaceId === pending.snapshot.workspaceId) {
      const adopted = this.options.adoptBrowserIntake?.(window, {
        source: pending.sourceOwner,
        target: targetOwner,
        ...this.expectedBrowserAdoption(pending.state),
      }) ?? { ok: true as const };
      if (!adopted.ok) {
        pending.state = packIntakeStateSchemaV1.parse({
          ...pending.state,
          messages: pending.state.messages.map((message) =>
            message.choice && ["pending", "resolving"].includes(message.choice.status)
              ? {
                  ...message,
                  choice: {
                    ...message.choice,
                    owner: { kind: "pack-workspace", binding: packChatBinding(pending.snapshot) },
                    status: "stale",
                    staleReason: adopted.reason,
                  },
                }
              : message),
          changeSets: pending.state.changeSets?.map((changeSet) =>
            changeSet.status === "proposed" ? { ...changeSet, status: "stale" } : changeSet),
        });
        await this.commitPackIntakeWorkspaceMigration(window, pending, preserveIntake);
        return pending.snapshot;
      }
    }
    const binding = packChatBinding(pending.snapshot);
    pending.state = packIntakeStateSchemaV1.parse({
      ...pending.state,
      messages: pending.state.messages.map((message) => {
        if (!message.choice || !["pending", "resolving"].includes(message.choice.status)) return message;
        const change = pending.state.changeSets?.find((item) =>
          item.changeSetId === message.choice?.changeSetId);
        const options = change
          ? acquisitionChoice("icons", change.change, true).options
          : message.choice.options;
        return {
          ...message,
          choice: {
            ...message.choice,
            owner: { kind: "pack-workspace", binding },
            options,
          },
        };
      }),
    });
    return this.commitPackIntakeWorkspaceMigration(window, pending, preserveIntake);
  }

  private async commitPackIntakeWorkspaceMigration(
    window: ReferenceBrowserWindow,
    pending: PendingPackIntakeWorkspace,
    preserveIntake = false,
  ): Promise<PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2> {
    const currentChat = await this.options.store.loadChat(pending.snapshot.workspaceId, pending.workspaceKind);
    const existingIds = new Set(currentChat.messages.map((message) => message.messageId));
    const additions = pending.state.messages
      .filter((message) => !existingIds.has(message.messageId))
      .map(({ messageId, requestId, role, text, status, createdAt, choice }) => ({
        messageId,
        requestId,
        role,
        text,
        status,
        createdAt,
        ...(choice ? { choice } : {}),
      }));
    const hasMigration = additions.length > 0 || currentChat.draft !== pending.draft ||
      Boolean(pending.state.changeSets?.some((item) => item.status === "proposed"));
    if (hasMigration) {
      await this.options.store.saveChat({
        ...currentChat,
        revision: currentChat.revision + 1,
        messages: [...currentChat.messages, ...additions].slice(-200),
        changeSets: [
          ...currentChat.changeSets,
          ...(pending.state.changeSets?.filter((item) => item.status === "proposed").map((item) => ({
            changeSetId: item.changeSetId,
            requestId: item.requestId,
            binding: packChatBinding(pending.snapshot),
            summary: item.summary,
            change: item.change,
            changeHash: item.changeHash,
            status: item.status,
          })) ?? []),
        ].slice(-50),
        draft: pending.draft,
        packReferences: pending.state.packReferences ?? [],
      }, currentChat.revision, pending.workspaceKind);
    }
    if (this.pendingPackIntakeWorkspaces.get(window) !== pending ||
        this.requirePackIntake(window, pending.intakeId).revision !== pending.revision) {
      throw new Error("The Pack scope changed before Chat history was saved.");
    }
    if (preserveIntake) return pending.snapshot;
    const persistedRevision = this.persistedPackIntakeRevisions.get(window);
    if (persistedRevision !== undefined) {
      await this.options.store.deletePackIntake(pending.intakeId, persistedRevision);
    }
    const intakeAfterSave = this.packIntakes.get(window);
    if (this.pendingPackIntakeWorkspaces.get(window) !== pending ||
        intakeAfterSave?.intakeId !== pending.intakeId ||
        intakeAfterSave.revision !== pending.state.revision) {
      throw new Error("The Pack intake changed while migration state was being saved.");
    }
    this.pendingPackIntakeWorkspaces.delete(window);
    this.clearPackIntake(window);
    return pending.snapshot;
  }

  private expectedBrowserAdoption(state: PackIntakeStateV1): {
    expectedInventory?: {
      pageUrl: string;
      inventoryHash: string;
      expectedCount: number;
    };
    expectedAssetSelectors?: ReadonlyArray<{ selector: string; tabId?: string }>;
  } {
    const change = [...(state.changeSets ?? [])].reverse()
      .find((item) => item.status === "proposed")?.change;
    if (!change) return {};
    return change.kind === "acquire-browser-inventory"
      ? {
          expectedInventory: {
            pageUrl: change.pageUrl,
            inventoryHash: change.inventoryHash,
            expectedCount: change.expectedCount,
          },
        }
      : { expectedAssetSelectors: change.assets.map(({ selector, tabId }) => ({
          selector,
          ...(tabId ? { tabId } : {}),
        })) };
  }

  async createSaved(
    window: ReferenceBrowserWindow,
    intakeValue: unknown,
    directorCreation?: import("../shared/pack-intake.js").DirectorPackCreationBindingV1,
    isDirectorCurrent?: () => boolean,
  ): Promise<PackWorkspaceSnapshotV1> {
    const intake = briefFromIntake(intakeValue);
    const snapshot = this.createWorkspace(
      window,
      intake.brief,
      false,
      directorCreation?.workspaceId,
    );
    const workspace = this.openWorkspaces.get(window);
    if (!workspace) throw new Error("The Pack workspace owner changed.");
    const binding = workspaceBinding(snapshot);
    const assertWorkspaceCurrent = () => {
      if (window.isDestroyed() || this.openWorkspaces.get(window) !== workspace) {
        throw new Error("The Pack workspace owner changed.");
      }
      if (isDirectorCurrent && !isDirectorCurrent()) {
        throw new Error("The Director Pack creation stopped before the owner write.");
      }
    };
    try {
      for (const reference of intake.references) {
        assertWorkspaceCurrent();
        await this.options.store.saveReference(snapshot.workspaceId, reference.referenceId, reference.url);
      }
      if (isDirectorCurrent && !isDirectorCurrent()) {
        throw new Error("The Director Pack creation stopped before the owner write.");
      }
      await workspace.service.saveBrief(binding, assertWorkspaceCurrent, directorCreation);
      assertWorkspaceCurrent();
      const saved = workspace.service.currentSnapshot();
      this.publish(window, saved, workspace.service);
      return saved;
    } catch (error) {
      if (this.openWorkspaces.get(window) === workspace) this.close(window);
      throw error;
    }
  }

  async pinComponentPackReferences(
    window: ReferenceBrowserWindow,
    references: Array<{
      packId: string;
      version: string;
      contentHash: string;
      name: string;
      kind: "icon-collection" | "component-pack";
    }>,
  ): Promise<PackWorkspaceSnapshotV1> {
    const workspace = this.openWorkspaces.get(window);
    if (!workspace) throw new Error("Open the Component Pack before pinning its References.");
    if (!references.length) return workspace.service.currentSnapshot();
    const choices = await this.listPackDependencies("");
    for (const reference of references) {
      if (!choices.some((choice) =>
        choice.packId === reference.packId &&
        choice.version === reference.version &&
        choice.contentHash === reference.contentHash &&
        (choice.kind ?? "icons") ===
          (reference.kind === "component-pack" ? "components" : "icons"))) {
        throw new Error("Only exact accepted Pack references can be pinned.");
      }
    }
    const snapshot = workspace.service.currentSnapshot();
    const candidate = snapshot.candidate?.output ?? componentPackStarterCandidate(snapshot);
    const requested = new Map(references.map((reference) =>
      [reference.packId, {
        packId: reference.packId,
        version: reference.version,
        contentHash: reference.contentHash,
        ...(reference.kind === "component-pack" ? { kind: "components" as const } : {}),
      }]));
    const dependencies = [
      ...candidate.dependencies.filter((pin) => !requested.has(pin.packId)),
      ...requested.values(),
    ];
    if (JSON.stringify(dependencies) === JSON.stringify(candidate.dependencies)) {
      return snapshot;
    }
    return this.withActivePackToolWrite(window, async () => {
      const updated = workspace.service.replaceCandidate({
        ...candidate,
        dependencies,
      }, workspaceBinding(snapshot));
      await workspace.service.saveDraft(
        workspaceBinding(updated),
        () => this.assertSaveOwnerCurrent(window, workspace, workspaceBinding(updated)),
      );
      return updated;
    });
  }

  async load(window: ReferenceBrowserWindow, workspaceId: string): Promise<PackWorkspaceSnapshotV1 | null> {
    const current = this.currentSnapshot(window);
    if (current?.workspaceId === workspaceId) return current;
    if (this.activePackChatRequests.has(window) || this.activePackIntakeRequests.has(window)) {
      throw new Error("A Pack run is still using the browser. Stop the run or wait for it to finish.");
    }
    if (current) this.close(window);
    const icons = this.options.getIconCollections?.();
    const openIcon = icons?.currentSnapshot(window);
    if (openIcon && openIcon.workspaceId !== workspaceId) {
      await icons?.close(window);
      this.options.browserOwners.clear(window);
    }
    const operation = this.reserveOpen(window);
    try {
      const loaded = await this.options.store.loadWorkspace(workspaceId);
      this.assertCurrentOpen(window, operation);
      if (!loaded) return null;
      const evidenceStore = this.options.createEvidenceStore(window);
      try {
        if (loaded.draftPackage) {
          if (loaded.evidence?.length) {
            evidenceStore.restoreEvidence(loaded.evidence);
          } else {
            evidenceStore.restoreDraft(loaded.draftPackage, loaded.snapshot.selectedEvidence);
          }
        }
        if (loaded.evidence?.length) evidenceStore.restoreEvidence(loaded.evidence);
        evidenceStore.restoreReceipts(loaded.snapshot.selectedEvidence);
        const snapshot = this.attach(
          window,
          loaded.snapshot,
          loaded.draftPackage,
          evidenceStore,
          true,
          true,
          loaded.evidence ?? [],
        );
        const workspace = this.requireWorkspace(window);
        if (workspace.service.reconcileCaptureLinks()) {
          const binding = workspaceBinding(workspace.service.currentSnapshot());
          await workspace.service.saveDraft(binding, () =>
            this.assertSaveOwnerCurrent(window, workspace, binding));
          return workspace.service.currentSnapshot();
        }
        return snapshot;
      } catch (error) {
        evidenceStore.clear();
        throw error;
      } finally {
        for (const item of loaded.evidence ?? []) {
          item.bytes.fill(0);
          item.licenseBytes?.fill(0);
        }
      }
    } finally {
      if (this.pendingOpens.get(window) === operation) this.pendingOpens.delete(window);
      operation.unsubscribe();
    }
  }

  currentSnapshot(window: ReferenceBrowserWindow): PackWorkspaceSnapshotV1 | null {
    const workspace = this.openWorkspaces.get(window);
    return workspace ? workspace.service.currentSnapshot() : null;
  }

  currentPackChatToolStatus(
    window: ReferenceBrowserWindow,
  ): PackChatToolStatusV1 | null {
    const status = this.packChatToolStatuses.get(window);
    return status ? structuredClone(status) : null;
  }

  currentActivePackChatRequest(
    window: ReferenceBrowserWindow,
  ): ActivePackChatRequestV1 | null {
    const active = this.activePackChatRequests.get(window);
    if (!active) {
      const continuation = this.componentContinuations.get(window);
      const pause = continuation?.waitingForReview;
      if (!pause) return continuation?.running ? structuredClone(continuation.running) : null;
      return {
        workspaceId: pause.binding.workspaceId,
        workspaceKind: "components",
        requestId: continuation!.requestId,
        startedAt: pause.startedAt,
        binding: structuredClone(pause.binding),
        message: pause.message,
        mode: pause.mode,
        status: "waiting-for-review",
        events: structuredClone(pause.events),
      };
    }
    const workspaceId = active.review.binding.workspaceId;
    const workspace = active.workspace;
    return {
      workspaceId,
      workspaceKind: this.packChatKind(workspace),
      requestId: active.review.reviewId,
      startedAt: active.startedAt,
      binding: structuredClone(active.review.binding),
      message: active.review.message,
      mode: active.mode,
      status: "running",
      events: structuredClone(active.events),
    };
  }

  workspaceTools(window: ReferenceBrowserWindow): Tool[] {
    if (!this.options.workspaceAgent || !this.options.builder) return [];
    const initialOwner = this.options.browserOwners.getBrowserBinding(window);
    const initialWorkspace = this.openWorkspaces.get(window);
    const initialCandidate = initialWorkspace?.service.currentSnapshot().candidate;
    if (!initialOwner || initialOwner.kind !== "pack-workspace" ||
        !initialWorkspace || !initialCandidate) {
      return [];
    }
    const owner = {
      workspaceId: initialOwner.workspaceId,
      generation: initialOwner.ownerGeneration,
    };
    const assertCurrent = () => {
      const current = this.options.browserOwners.getBrowserBinding(window);
      const workspace = this.openWorkspaces.get(window);
      if (!current || current.kind !== "pack-workspace" ||
          current.workspaceId !== owner.workspaceId ||
          current.ownerGeneration !== owner.generation ||
          workspace !== initialWorkspace) {
        throw new Error("The Pack workspace owner changed.");
      }
      const snapshot = workspace.service.currentSnapshot();
      if (!snapshot.candidate) throw new Error("The Pack candidate is unavailable.");
      return { workspace, snapshot, binding: workspaceBinding(snapshot) };
    };
    const execute = async (
      operation: PackWorkspaceOperationV1,
      signal?: AbortSignal,
      onExecutionStarted?: () => void,
    ) => {
      const current = assertCurrent();
      const task = this.activePackChatRequests.get(window);
      const publish = task
        ? (status: "running" | "idle" | "unavailable") =>
            this.publishPackChatToolStatus(window, {
              workspaceId: current.snapshot.workspaceId,
              workspaceKind: "components",
              taskId: task.review.reviewId,
              status,
            })
        : undefined;
      const result = await this.options.workspaceAgent!.operateWorkspace(
          current.snapshot,
          operation,
          signal ?? new AbortController().signal,
          publish,
          onExecutionStarted,
        );
      const after = assertCurrent();
      if (JSON.stringify(current.binding) !== JSON.stringify(after.binding)) {
        throw new Error("The Pack workspace changed while its MXC operation was running.");
      }
      if (operation.kind !== "write") {
        const active = this.activePackChatRequests.get(window);
        if (active) active.selfCommitDepth = (active.selfCommitDepth ?? 0) + 1;
        this.refreshActivePackChatBinding(window, {
          kind: "component",
          workspace: after.workspace,
        });
        if (active) active.selfCommitDepth = Math.max(0, (active.selfCommitDepth ?? 1) - 1);
        return { result, workspace: after.workspace };
      }
      const output = validatePackCandidateOutput(withReferencedEvidence({
        ...after.snapshot.candidate!.output,
        files: redactCandidateDesignFiles(result.files),
      }, after.snapshot), candidateSelection(after.snapshot));
      await this.withActivePackToolWrite(window, async () => {
        after.workspace.service.replaceCandidate(output, after.binding);
        const chat = this.currentPackChatWorkspace(window);
        if (chat?.kind === "component" && chat.workspace === after.workspace) {
          this.refreshActivePackChatBinding(window, chat);
        }
      });
      return { result, workspace: after.workspace };
    };
    const saveDraft = async () => {
      const { workspace, binding } = assertCurrent();
      await this.withActivePackToolWrite(window, () => workspace.service.saveDraft(
        binding, () => this.assertSaveOwnerCurrent(window, workspace, binding)));
    };
    const candidateMutationTools = new Set([
      "pack_workspace_write",
      "pack_workspace_write_many",
      "pack_component_write",
      "pack_component_remove",
    ]);
    const tool = (
      name: string,
      description: string,
      properties: Record<string, unknown>,
      required: string[],
      handler: (args: unknown, signal?: AbortSignal, onExecutionStarted?: () => void) => Promise<string>,
      schema: Record<string, unknown> = {},
      ordered = true,
    ): Tool => ({
      name,
      description,
      parameters: {
        type: "object",
        properties,
        required,
        additionalProperties: false,
        ...schema,
      },
      defer: "never",
      skipPermission: true,
      handler: async (args, invocation) => {
        const requestedAt = performance.now();
        const capturedRequest = this.activePackChatRequests.get(window);
        const capturedToolCallId = sanitizePackChatToolCallId(invocation.toolCallId);
        const execution = this.bindSandboxExecutionCallback(
          window,
          capturedRequest,
          capturedToolCallId,
        );
        let queueWaitMs = 0;
        try {
          const run = () => {
            queueWaitMs = Math.round(performance.now() - requestedAt);
            return handler(args, invocation.signal, execution.onExecutionStarted);
          };
          const pendingMutation = !ordered &&
            (name === "pack_workspace_list" || name === "pack_workspace_read")
            ? this.workspaceMutationQueues.get(window)
            : undefined;
          if (ordered) {
            const result = this.runWorkspaceToolInOrder(window, run);
            if (candidateMutationTools.has(name)) {
              const settled = result.then(() => undefined, () => undefined);
              this.workspaceMutationQueues.set(window, settled);
              void settled.then(() => {
                if (this.workspaceMutationQueues.get(window) === settled) {
                  this.workspaceMutationQueues.delete(window);
                }
              });
            }
            return await result;
          }
          await pendingMutation;
          return await run();
        } catch (error) {
          return {
            textResultForLlm: redactErrorText(error instanceof Error ? error.message : String(error)),
            resultType: "failure",
          };
        } finally {
          this.recordWorkspaceToolTiming(name, queueWaitMs, performance.now() - requestedAt - queueWaitMs);
          execution.close();
        }
      },
    });
    return [
      tool(
        "pack_list_dependency_choices",
        "List accepted local icon Pack versions that can be pinned. Filter by name or Pack ID.",
        { query: { type: "string" } },
        [],
        async (raw) => {
          const { query = "" } = z.strictObject({ query: z.string().max(256).optional() }).parse(raw);
          return JSON.stringify({ choices: await this.listPackDependencies(query) });
        },
      ),
      tool(
        "pack_propose_dependency_pin",
        "Propose one explicit add or replacement approval card for all exact accepted Pack references " +
          "the author selected to use as dependencies. Call this on the first turn when a create or build " +
          "request says to use selected or attached Packs. Pass packIds with every requested Pack ID in one call; " +
          "packId remains supported for one Pack.",
        {
          action: { type: "string", enum: ["add", "replace"] },
          packId: { type: "string" },
          packIds: {
            type: "array",
            items: { type: "string" },
            minItems: 1,
            maxItems: 32,
          },
        },
        ["action"],
        async (raw, signal) => {
          const { action, packId, packIds } = z.strictObject({
            action: z.enum(["add", "replace"]),
            packId: packIdSchema.optional(),
            packIds: z.array(packIdSchema).min(1).max(32).optional(),
          }).refine((value) => value.packId !== undefined || value.packIds !== undefined, {
            message: "Provide packId or packIds.",
          }).parse(raw);
          const requestedPackIds = [...new Set([
            ...(packIds ?? []),
            ...(packId ? [packId] : []),
          ])];
          if (requestedPackIds.length > 32) {
            throw new Error("Propose at most 32 exact icon Pack dependency pins in one call.");
          }
          const active = this.activePackChatRequests.get(window);
          if (!active || active.workspace.kind !== "component") {
            throw new Error("Pin an icon Pack only from the active Component Pack Chat request.");
          }
          if (active.mode === "plan") {
            throw new Error("Plan mode cannot propose or save dependency pins.");
          }
          const references = await this.validatePackChatReferences(
            active.review.message,
            active.packReferences,
            signal,
          );
          const requestedReferences = requestedPackIds.map((requestedPackId) => {
            const reference = references.find((item) => item.packId === requestedPackId);
            if (!reference) {
              throw new Error("Choose every exact accepted Pack with @ before proposing a pin.");
            }
            return reference;
          });
          const dependencyChoices = await this.listPackDependencies("");
          for (const reference of requestedReferences) {
            const dependencyChoice = dependencyChoices.find((choice) =>
              choice.packId === reference.packId &&
              choice.version === reference.version &&
              choice.contentHash === reference.contentHash &&
              (choice.kind ?? "icons") ===
                (reference.kind === "component-pack" ? "components" : "icons"));
            if (!dependencyChoice) {
              throw new Error("Only exact accepted Packs can become Component Pack dependency pins.");
            }
            const intent = packReferencePinIntent(active.review.message, reference);
            if (intent !== action && !isShortPackBuildReference(active.review.message, reference)) {
              throw new Error(
                "The message only references the Pack. Ask explicitly to add or replace every exact pin.",
              );
            }
          }
          const { workspace, snapshot, binding } = assertCurrent();
          if (signal?.aborted) throw new Error("Pack Chat request stopped.");
          const stored = await this.options.store.loadChat(snapshot.workspaceId, "components");
          const previousChange = active.dependencyChangeSetId
            ? stored.changeSets.find((item) =>
                item.changeSetId === active.dependencyChangeSetId &&
                item.status === "proposed" && item.requestId === active.review.reviewId &&
                "candidate" in item)
            : undefined;
          if (active.dependencyChangeSetId && !previousChange) {
            throw new Error("The pending dependency pin changed. Send a new request.");
          }
          const previousCandidate = previousChange && "candidate" in previousChange
            ? previousChange.candidate
            : snapshot.candidate!.output;
          for (const reference of requestedReferences) {
            const existingProposedPin = previousChange
              ? previousCandidate.dependencies.find((pin) => pin.packId === reference.packId)
              : undefined;
            if (existingProposedPin?.version === reference.version &&
                existingProposedPin.contentHash === reference.contentHash &&
                (existingProposedPin.kind ?? "icons") ===
                  (reference.kind === "component-pack" ? "components" : "icons")) {
              throw new Error("This request already proposed one of these exact dependency pins.");
            }
            if (existingProposedPin &&
                (existingProposedPin.version !== reference.version ||
                  existingProposedPin.contentHash !== reference.contentHash ||
                  (existingProposedPin.kind ?? "icons") !==
                    (reference.kind === "component-pack" ? "components" : "icons"))) {
              throw new Error("This request already proposed a conflicting version of this dependency.");
            }
            const currentPin = snapshot.candidate!.output.dependencies.find(
              (pin) => pin.packId === reference.packId);
            if (action === "add" && currentPin) {
              throw new Error("The Pack already has one of these dependencies. Use replace to change it.");
            }
            if (action === "replace" && !currentPin) {
              throw new Error("The Pack has no dependency to replace. Use add for a new pin.");
            }
          }
          const requestedPackIdSet = new Set(requestedPackIds);
          const candidate = validatePackCandidateOutput({
            ...snapshot.candidate!.output,
            dependencies: [
              ...previousCandidate.dependencies.filter((pin) => !requestedPackIdSet.has(pin.packId)),
              ...requestedReferences.map((reference) => ({
                packId: reference.packId,
                version: reference.version,
                contentHash: reference.contentHash,
                ...(reference.kind === "component-pack" ? { kind: "components" as const } : {}),
              })),
            ],
          }, candidateSelection(snapshot));
          const previousReferences = previousChange && "packReferences" in previousChange
            ? previousChange.packReferences ?? []
            : [];
          const nextReferences = [
            ...previousReferences.filter((item) => !requestedPackIdSet.has(item.packId)),
            ...requestedReferences,
          ];
          const changeSet: PackChatChangeSetV1 = {
            changeSetId: active.dependencyChangeSetId ?? `change-${randomUUID()}`,
            requestId: active.review.reviewId,
            binding,
            summary: `${action === "add" ? "Pin" : "Replace with"} ${nextReferences
              .map((reference) => `${reference.name} version ${reference.version}`)
              .join(", ")}.`,
            candidate,
            candidateHash: computePackCandidateHash(candidate, sha256),
            contentHash: computePackCandidateHash(candidate, sha256),
            status: "proposed",
            mode: active.mode,
            packReferences: nextReferences,
          };
          if (active.dependencyBaseline === undefined) {
            active.dependencyBaseline = snapshot.candidate!.output.dependencies;
          }
          changeSet.dependencyBaseline = active.dependencyBaseline;
          await this.mutatePackChat(window, snapshot.workspaceId, (state) => {
            this.assertPackChatWorkspaceCurrent(window, {
              kind: "component",
              workspace,
            }, active.review.binding);
            if (signal?.aborted) throw new Error("Pack Chat request stopped.");
            return {
              ...state,
              changeSets: [
                ...state.changeSets.map((item) => {
                  if (item.changeSetId === changeSet.changeSetId) return item;
                  return item.status === "proposed" ? { ...item, status: "stale" as const } : item;
                }).filter((item) => item.changeSetId !== changeSet.changeSetId),
                changeSet,
              ].slice(-50),
            };
          });
          active.dependencyChangeSetId = changeSet.changeSetId;
          return JSON.stringify({
            status: "proposed",
            action,
            pin: requestedReferences.length === 1 ? {
              packId: requestedReferences[0]!.packId,
              version: requestedReferences[0]!.version,
              contentHash: requestedReferences[0]!.contentHash,
            } : undefined,
            pins: requestedReferences.map((reference) => ({
              packId: reference.packId,
              version: reference.version,
              contentHash: reference.contentHash,
            })),
            changeSetId: changeSet.changeSetId,
          });
        },
        {
          anyOf: [
            { required: ["packId"] },
            { required: ["packIds"] },
          ],
        },
      ),
      tool(
        "pack_search_dependency_icons",
        "Search the exact pinned icon Pack dependencies by saved name, category, or keyword. " +
          "Use visual-match with current reviewed Pack evidence to rank safe SVG and PNG candidates.",
        {
          mode: { type: "string", enum: ["search", "visual-match"] },
          query: { type: "string" },
          category: { type: "string" },
          evidenceId: { type: "string" },
          region: {
            type: "object",
            properties: {
              x: { type: "integer" }, y: { type: "integer" },
              width: { type: "integer" }, height: { type: "integer" },
            },
            required: ["x", "y", "width", "height"],
            additionalProperties: false,
          },
          limit: { type: "integer", minimum: 1, maximum: 64 },
        },
        ["mode"],
        async (raw, signal) => this.searchPackDependencyIcons(window, raw, signal),
      ),
      tool(
        "pack_workspace_list",
        "List files in the current Pack task workspace.",
        {},
        [],
        async () => {
          const files = assertCurrent().snapshot.candidate!.output.files.slice()
            .sort((left, right) => left.path.localeCompare(right.path));
          return JSON.stringify({
            files: files.map((file) => ({
              path: file.path,
              role: file.role,
              byteCount: Buffer.byteLength(file.content, "utf8"),
            })),
          });
        },
        {},
        false,
      ),
      tool(
        "pack_workspace_read",
        "Read one relative file from the current Pack task workspace.",
        { path: { type: "string" } },
        ["path"],
        async (raw) => {
          const input = z.strictObject({ path: packPathSchema }).parse(raw);
          const file = assertCurrent().snapshot.candidate!.output.files.find(
            (candidate) => candidate.path === input.path);
          if (!file) throw new Error("The Pack workspace file does not exist.");
          return JSON.stringify({
            path: file.path,
            content: redactDesignFileContent(file.path, file.role, file.content).content,
          });
        },
        {},
        false,
      ),
      tool(
        "pack_workspace_write",
        "Write one bounded relative file in the current Pack task workspace.",
        {
          path: { type: "string" },
          role: {
            type: "string",
            enum: packAuthorableFileRoleSchemaV1.options,
          },
          content: { type: "string", maxLength: packLimitsV1.textBytes },
        },
        ["path", "content"],
        async (raw, signal, onExecutionStarted) => {
          const input = z.strictObject({
            path: z.string(),
            role: packAuthorableFileRoleSchemaV1.optional(),
            content: z.string().max(packLimitsV1.textBytes),
          }).parse(raw);
          const { snapshot } = assertCurrent();
          const existing = snapshot.candidate!.output.files.find((file) => file.path === input.path);
          const role = input.role ?? existing?.role;
          if (!role) throw new Error("Set a role when the Pack workspace file is new.");
          if (existing && role !== existing.role) {
            throw new Error("The Pack workspace file role cannot change.");
          }
          const safeContent = redactDesignFileContent(input.path, role, input.content).content;
          const { result } = await this.withActivePackToolWrite(window, () =>
            execute({
              kind: "write",
              path: input.path,
              role,
              content: safeContent,
            }, signal, onExecutionStarted));
          await saveDraft();
          return JSON.stringify({
            path: input.path,
            role,
            revision: assertCurrent().snapshot.revision,
            files: result.files.map((file) => file.path),
            ...this.componentPackGuidanceFields(window, assertCurrent().snapshot),
          });
        },
      ),
      tool(
        "pack_workspace_write_many",
        "Validate and save a batch of related Pack workspace files atomically. " +
          "The draft changes only after every entry passes validation.",
        {
          expectedRevision: { type: "integer", minimum: 0 },
          files: {
            type: "array",
            minItems: 1,
            maxItems: packLimitsV1.sourceFiles,
            items: {
              type: "object",
              properties: {
                path: { type: "string" },
                role: { type: "string", enum: packAuthorableFileRoleSchemaV1.options },
                content: { type: "string", maxLength: packLimitsV1.textBytes },
              },
              required: ["path", "content"],
              additionalProperties: false,
            },
          },
        },
        ["expectedRevision", "files"],
        async (raw) => {
          const input = z.strictObject({
            expectedRevision: z.number().int().nonnegative(),
            files: z.array(z.strictObject({
              path: z.string(),
              role: packAuthorableFileRoleSchemaV1.optional(),
              content: z.string().max(packLimitsV1.textBytes),
            })).min(1).max(packLimitsV1.sourceFiles),
          }).parse(raw);
          const { workspace, snapshot, binding } = assertCurrent();
          if (input.expectedRevision !== snapshot.revision) {
            throw new Error(`The Pack workspace revision is stale. Current revision: ${snapshot.revision}. ` +
              "Read the saved revision with canvas_get_state before retrying.");
          }
          const existing = new Map(snapshot.candidate!.output.files.map((file) => [file.path, file]));
          const staged = new Map<string, PackSourceFileV1>();
          for (const entry of input.files) {
            const role = entry.role ?? existing.get(entry.path)?.role ?? staged.get(entry.path)?.role;
            if (!role) throw new Error(`Batch entry "${entry.path}" is missing a role for its new file.`);
            const priorRole = existing.get(entry.path)?.role ?? staged.get(entry.path)?.role;
            if (priorRole && priorRole !== role) {
              throw new Error(`Batch entry "${entry.path}" cannot change the file role.`);
            }
            staged.set(entry.path, {
              path: entry.path,
              role,
              content: redactDesignFileContent(entry.path, role, entry.content).content,
            });
          }
          const files = [
            ...snapshot.candidate!.output.files.filter((file) => !staged.has(file.path)),
            ...staged.values(),
          ];
          const output = validatePackCandidateOutput(withReferencedEvidence({
            ...snapshot.candidate!.output,
            files: redactCandidateDesignFiles(files),
          }, snapshot), candidateSelection(snapshot));
          await this.withActivePackToolWrite(window, async () => {
            workspace.service.replaceCandidate(output, binding);
            const after = workspace.service.currentSnapshot();
            await workspace.service.saveDraft(
              workspaceBinding(after),
              () => this.assertSaveOwnerCurrent(
                window,
                workspace,
                workspaceBinding(after),
              ),
            );
          });
          this.refreshActivePackChatBinding(window, { kind: "component", workspace });
          return JSON.stringify({
            status: "applied",
            revision: assertCurrent().snapshot.revision,
            changedPaths: [...staged.keys()],
            ...this.componentPackGuidanceFields(window, assertCurrent().snapshot),
          });
        },
      ),
      tool(
        "pack_component_write",
        "Add or replace one component record in the current Component Pack draft. Write the files " +
          "named in sourceEntry and stylePaths with pack_workspace_write first. The draft is saved after each write.",
        { component: componentRecordParameter },
        ["component"],
        async (raw) => {
          const parsed = z.strictObject({ component: packComponentSchemaV1 }).safeParse(raw);
          if (!parsed.success) {
            throw new Error(`The component record is invalid: ${readableSchemaIssues(parsed.error)}. ` +
              "Call pack_record_schema with record \"component\" for the exact shape.");
          }
          const { component } = parsed.data;
          const { workspace, snapshot, binding } = assertCurrent();
          const output = snapshot.candidate!.output;
          const exists = output.components.some((item) => item.componentId === component.componentId);
          const components = exists
            ? output.components.map((item) => item.componentId === component.componentId ? component : item)
            : [...output.components, component];
          // A record without linked evidence carries a required-evidence finding, as the
          // candidate contract asks. Linking evidence later removes the finding.
          const findings = [
            ...output.findings.filter((item) =>
              item.code !== "required-evidence" || item.componentId !== component.componentId),
            ...(component.evidenceIds.length ? [] : [{
              code: "required-evidence" as const,
              severity: "warning" as const,
              message: `Link reviewed evidence to the ${component.componentId} component.`,
              componentId: component.componentId,
              path: null,
            }]),
          ];
          await this.withActivePackToolWrite(window, async () => {
            workspace.service.replaceCandidate(
              withReferencedEvidence({ ...output, components, findings }, snapshot), binding);
          });
          await saveDraft();
          const after = assertCurrent().snapshot;
          const savedComponent = after.candidate!.output.components.find(
            (item) => item.componentId === component.componentId,
          );
          return JSON.stringify({
            componentId: component.componentId,
            status: exists ? "replaced" : "added",
            revision: after.revision,
            components: after.candidate!.output.components.map((item) => item.componentId),
            evidenceIds: savedComponent?.evidenceIds.filter((id) => component.evidenceIds.includes(id)) ?? [],
            ...this.componentPackGuidanceFields(window, after),
          });
        },
      ),
      tool(
        "pack_record_schema",
        "Read the JSON Schema of one Component Pack record before you write it: \"component\" for " +
          "pack_component_write, \"patterns\" for design/patterns.json, or \"values\" for design/values.json.",
        { record: { type: "string", enum: ["component", "patterns", "values"] } },
        ["record"],
        async (raw) => {
          const { record } = z.strictObject({ record: z.enum(["component", "patterns", "values"]) }).parse(raw);
          const schema = record === "component" ? packComponentSchemaV1
            : record === "patterns" ? packPatternsSchemaV1 : packDesignValuesSchemaV1;
          return JSON.stringify({ record, schema: z.toJSONSchema(schema) });
        },
        {},
        false,
      ),
      tool(
        "pack_component_remove",
        "Remove one component record from the current Component Pack draft. Its files stay in the workspace.",
        { componentId: { type: "string" } },
        ["componentId"],
        async (raw) => {
          const { componentId } = z.strictObject({ componentId: packIdSchema }).parse(raw);
          const { workspace, snapshot, binding } = assertCurrent();
          const output = snapshot.candidate!.output;
          if (!output.components.some((item) => item.componentId === componentId)) {
            throw new Error(`The draft has no component "${componentId}". Call pack_workspace_list or ` +
              "read the Canvas coverage to see the saved components.");
          }
          await this.withActivePackToolWrite(window, async () => {
            workspace.service.replaceCandidate({
              ...output,
              components: output.components.filter((item) => item.componentId !== componentId),
              findings: output.findings.filter((item) => item.componentId !== componentId),
            }, binding);
          });
          await saveDraft();
          const after = assertCurrent().snapshot;
          return JSON.stringify({
            componentId,
            status: "removed",
            revision: after.revision,
            components: after.candidate!.output.components.map((item) => item.componentId),
            ...this.componentPackGuidanceFields(window, after),
          });
        },
      ),
      tool(
        "pack_build",
        "Complete the Component Pack after the required screen, fidelity, safety, and consumer checks. " +
          "Set previewOnly to compile one working screen after its first reusable part exists. " +
          "The host compares exact cases and lists missing regions with a next step.",
        { previewOnly: { type: "boolean" } },
        [],
        async (raw, signal, onExecutionStarted) => {
          if (this.isPlanModeRequestActive(window)) {
            throw new Error("Plan mode is active. Return a plan without running the consumer check.");
          }
          const { previewOnly = false } = z.strictObject({ previewOnly: z.boolean().optional() }).parse(raw);
          const { workspace, binding } = assertCurrent();
          if (!previewOnly) {
            const coverage = componentPackCoverage(workspace.service.currentSnapshot());
            if (coverage.gaps.length) {
              const current = workspace.service.currentSnapshot();
              throw new Error(JSON.stringify({
                status: "blocked",
                revision: assertCurrent().snapshot.revision,
                remainingGaps: coverage.gaps.length,
                nextGap: componentPackModelCoverageGap(current, coverage.gaps[0]),
                currentRepair: this.componentPackCurrentRepair(window, current),
              }));
            }
          }
          const task = this.activePackChatRequests.get(window);
          const publish = task
            ? (status: "running" | "idle" | "unavailable") =>
                this.publishPackChatToolStatus(window, {
                  workspaceId: binding.workspaceId,
                  workspaceKind: "components",
                  taskId: task.review.reviewId,
                  status,
                })
            : undefined;
          if (task) task.selfCommitDepth = (task.selfCommitDepth ?? 0) + 1;
          let snapshot;
          try {
            snapshot = await workspace.service.buildForComponentAgent(
              binding,
              previewOnly,
              signal,
              publish,
              onExecutionStarted,
              { deferConsumerCheck: true },
            );
          } finally {
            if (task) task.selfCommitDepth = (task.selfCommitDepth ?? 1) - 1;
          }
          const chat = this.currentPackChatWorkspace(window);
          if (chat?.kind === "component" && chat.workspace === workspace) {
            this.refreshActivePackChatBinding(window, chat);
          }
          // Keep the build result on disk for app exit and reopen. A save failure does not undo the build.
          await saveDraft().catch(() => undefined);
          const comparisons = previewOnly && snapshot.build?.status === "succeeded"
            ? await this.compareOpenFidelityCases(window, signal)
            : null;
          const nextCoverage = componentPackCoverage(workspace.service.currentSnapshot());
          const consumerCheckPending = !previewOnly &&
            workspace.service.consumerCheckPending();
          return JSON.stringify({
            status: consumerCheckPending
              ? "consumer-check-pending"
              : snapshot.build?.status === "succeeded"
                ? (previewOnly ? "preview-built" : "complete")
              : snapshot.build?.status ?? "not-run",
            buildHash: snapshot.build?.status === "succeeded"
              ? snapshot.build.buildHash
              : null,
            diagnostics: snapshot.build?.diagnostics ?? [],
            residualGaps: previewOnly ? [] : componentPackCoverage(snapshot).residualGaps
              .map((gap) => componentPackModelGap(snapshot, gap)),
            nextGap: componentPackModelCoverageGap(
              workspace.service.currentSnapshot(),
              nextCoverage.gaps[0],
            ),
            currentRepair: this.componentPackCurrentRepair(
              window,
              workspace.service.currentSnapshot(),
            ),
            ...(comparisons ? { comparisons } : {}),
            ...(consumerCheckPending ? {
              message: "The app runs the consumer smoke test after this turn ends. End the turn now.",
            } : {}),
          });
        },
      ),
      tool(
        "pack_consumer_check",
        "Run the bounded fresh-consumer usability check for the current resolved kit.",
        {},
        [],
        async (_raw, signal) => {
          if (this.isPlanModeRequestActive(window)) {
            throw new Error("Plan mode is active. Return a plan without running the consumer check.");
          }
          const { workspace, binding } = assertCurrent();
          if (this.activePackChatRequests.has(window)) {
            return JSON.stringify({
              status: "pending",
              message: "The app runs the consumer smoke test after this turn ends. End the turn now.",
              failureReasons: [],
              kitDigest: workspace.service.currentSnapshot().consumerCheck?.kitDigest ?? null,
            });
          }
          const modelId = this.activePackChatRequests.get(window)?.review.modelId;
          if (!modelId) {
            throw new Error("Select an available model before the consumer smoke test.");
          }
          const snapshot = await workspace.service.runConsumerCheck(binding, modelId, signal);
          return JSON.stringify({
            status: snapshot.consumerCheck?.status ?? "unavailable",
            failureReasons: snapshot.consumerCheck?.failureReasons ?? [],
            kitDigest: snapshot.consumerCheck?.kitDigest ?? null,
          });
        },
      ),
    ];
  }

  iconWorkspaceTools(window: ReferenceBrowserWindow): Tool[] {
    const service = this.options.getIconCollections?.();
    const snapshot = service?.currentSnapshot(window);
    const owner = this.options.browserOwners.getBrowserBinding(window);
    if (!service || !snapshot || !owner ||
        owner.kind !== "pack-workspace" || owner.workspaceId !== snapshot.workspaceId) {
      return [];
    }
    const expected = {
      workspaceId: snapshot.workspaceId,
      generation: owner.ownerGeneration,
    };
    const assertCurrent = () => {
      const currentOwner = this.options.browserOwners.getBrowserBinding(window);
      const current = service.currentSnapshot(window);
      if (!currentOwner || currentOwner.kind !== "pack-workspace" ||
          currentOwner.workspaceId !== expected.workspaceId ||
          currentOwner.ownerGeneration !== expected.generation ||
          !current || current.workspaceId !== expected.workspaceId) {
        throw new Error("The icon Pack workspace owner changed.");
      }
      return { owner: currentOwner, snapshot: current };
    };
    const taskFilesKey = `${expected.workspaceId}:${expected.generation}`;
    const currentTaskFiles = () => {
      const entry = this.iconWorkspaceTaskFiles.get(window);
      return entry?.key === taskFilesKey ? entry.files : [];
    };
    const executeWorkspace = async (
      operation: PackWorkspaceOperationV1,
      signal?: AbortSignal,
      onExecutionStarted?: () => void,
    ) => {
      const operate = this.options.workspaceAgent?.operateIconWorkspace;
      if (!operate) throw new Error("The isolated icon Pack workspace is unavailable.");
      const current = assertCurrent();
      const baseline = structuredClone(currentTaskFiles());
      const task = this.activePackChatRequests.get(window);
      const publish = task
        ? (status: "running" | "idle" | "unavailable") =>
            this.publishPackChatToolStatus(window, {
              workspaceId: current.snapshot.workspaceId,
              workspaceKind: "icons",
              taskId: task.review.reviewId,
              status,
            })
        : undefined;
      const result = await operate.call(
        this.options.workspaceAgent,
        current.snapshot,
        baseline,
        operation,
        signal ?? new AbortController().signal,
        publish,
        onExecutionStarted,
      );
      const after = assertCurrent();
      if (after.snapshot.revision !== current.snapshot.revision) {
        throw new Error("The icon Pack workspace changed while its MXC operation was running.");
      }
      if (operation.kind === "write") {
        this.iconWorkspaceTaskFiles.set(window, {
          key: taskFilesKey,
          files: structuredClone(result.files),
        });
      }
      return { result, snapshot: after.snapshot };
    };
    const makeTool = (
      name: string,
      description: string,
      properties: Record<string, unknown>,
      required: string[],
      handler: (
        args: unknown,
        signal?: AbortSignal,
        toolCallId?: string,
        onExecutionStarted?: () => void,
      ) => Promise<string>,
    ): Tool => ({
      name,
      description,
      parameters: {
        type: "object",
        properties,
        required,
        additionalProperties: false,
      },
      defer: "never",
      skipPermission: true,
      handler: async (args, invocation) => {
        const capturedRequest = this.activePackChatRequests.get(window);
        const capturedToolCallId = sanitizePackChatToolCallId(invocation.toolCallId);
        const execution = this.bindSandboxExecutionCallback(
          window,
          capturedRequest,
          capturedToolCallId,
        );
        try {
          return await handler(args, invocation.signal, invocation.toolCallId, execution.onExecutionStarted);
        } catch (error) {
          return {
            textResultForLlm: redactErrorText(error instanceof Error ? error.message : String(error)),
            resultType: "failure",
          };
        } finally {
          execution.close();
        }
      },
    });
    const buildTool: Tool = {
      name: "pack_build",
      description: "Package the current reviewed icon collection with the fixed isolated builder.",
      parameters: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      defer: "never",
      skipPermission: true,
      handler: async (_args, invocation) => {
        const capturedRequest = this.activePackChatRequests.get(window);
        const capturedToolCallId = sanitizePackChatToolCallId(invocation.toolCallId);
        const execution = this.bindSandboxExecutionCallback(
          window,
          capturedRequest,
          capturedToolCallId,
        );
        try {
          if (this.isPlanModeRequestActive(window)) {
            throw new Error("Plan mode is active. Return a plan without executing workspace builds.");
          }
          const current = assertCurrent();
          if (invocation.signal?.aborted) throw new Error("The icon Pack build was cancelled.");
          const task = this.activePackChatRequests.get(window);
          const publish = task
            ? (status: "running" | "idle" | "unavailable") =>
                this.publishPackChatToolStatus(window, {
                  workspaceId: current.snapshot.workspaceId,
                  workspaceKind: "icons",
                  taskId: task.review.reviewId,
                  status,
                })
            : undefined;
          if (task) task.selfCommitDepth = (task.selfCommitDepth ?? 0) + 1;
          let result;
          try {
            result = await service.buildForAgent(
              window,
              iconWorkspaceBinding(current.snapshot),
              invocation.signal,
              publish,
              execution.onExecutionStarted,
            );
          } finally {
            if (task) task.selfCommitDepth = (task.selfCommitDepth ?? 1) - 1;
          }
          this.refreshActivePackChatBinding(window, {
            kind: "icons",
            service,
          });
          return JSON.stringify({
            status: result.candidate?.status ?? "draft",
            packageContentHash: result.candidate?.packageContentHash ?? null,
            diagnostics: result.candidate?.validation ?? result.findings,
          });
        } catch (error) {
          return {
            textResultForLlm: redactErrorText(error instanceof Error ? error.message : String(error)),
            resultType: "failure",
          };
        } finally {
          execution.close();
        }
      },
    };
    const downloadTools = this.options.downloadSources
      ? this.options.downloadSources.toolsForWindow(window)
      : [];
    if (!this.options.workspaceAgent?.operateIconWorkspace) {
      return [...downloadTools, buildTool];
    }
    const runTools: Tool[] = this.options.workspaceAgent.runIconWorkspace
      ? [
          makeTool(
            "pack_workspace_run",
            "Run a task-authored .js, .mjs, or .cjs entrypoint inside the isolated MXC scratch workspace and return bounded outputs from out/. Long-running scripts can report progress milestones by writing newline-delimited JSON {\"completed\":N,\"total\":M} (1 <= N <= M <= 10000, constant M, increasing N) to fd Number(process.env.PACK_TASK_PROGRESS_FD).",
            { entrypoint: { type: "string" } },
            ["entrypoint"],
            async (raw, signal, toolCallId, onExecutionStarted) => {
              const input = z.strictObject({ entrypoint: packPathSchema }).parse(raw);
              if (input.entrypoint === "out" || input.entrypoint.startsWith("out/") ||
                  !/\.(?:mjs|cjs|js)$/u.test(input.entrypoint)) {
                throw new Error("Pack workspace runner requires a relative .js, .mjs, or .cjs entrypoint outside out/.");
              }
              const run = this.options.workspaceAgent?.runIconWorkspace;
              if (!run) throw new Error("The isolated icon Pack workspace runner is unavailable.");
              const current = assertCurrent();
              const baseline = structuredClone(currentTaskFiles());
              const task = this.activePackChatRequests.get(window);
              const publish = task
                ? (status: "running" | "idle" | "unavailable") =>
                    this.publishPackChatToolStatus(window, {
                      workspaceId: current.snapshot.workspaceId,
                      workspaceKind: "icons",
                      taskId: task.review.reviewId,
                      status,
                    })
                : undefined;
              const onProgress = toolCallId && this.options.onToolProgress
                ? (completed: number, total: number) =>
                    this.options.onToolProgress?.(toolCallId, completed, total)
                : undefined;
              const result = await run.call(
                this.options.workspaceAgent,
                current.snapshot,
                baseline,
                input.entrypoint,
                signal ?? new AbortController().signal,
                publish,
                onProgress,
                onExecutionStarted,
              );
              const after = assertCurrent();
              if (after.snapshot.revision !== current.snapshot.revision) {
                throw new Error("The icon Pack workspace changed while its MXC runner was active.");
              }
              return JSON.stringify(result);
            },
          ),
        ]
      : [];
    return [
      makeTool(
        "pack_workspace_list",
        "List task files in the current icon Pack task workspace.",
        {},
        [],
        async (_raw, signal, _toolCallId, onExecutionStarted) => {
          const { result } = await executeWorkspace({ kind: "list" }, signal, onExecutionStarted);
          return JSON.stringify({
            files: result.files.map((file) => ({
              path: file.path,
              role: file.role,
              byteCount: Buffer.byteLength(file.content, "utf8"),
            })),
          });
        },
      ),
      makeTool(
        "pack_workspace_read",
        "Read one relative task file from the current icon Pack task workspace.",
        { path: { type: "string" } },
        ["path"],
        async (raw, signal, _toolCallId, onExecutionStarted) => {
          const input = z.strictObject({ path: packPathSchema }).parse(raw);
          const { result } = await executeWorkspace({ kind: "read", path: input.path }, signal, onExecutionStarted);
          const readResult = result.result;
          if (readResult.kind !== "read") throw new Error("The icon Pack workspace read did not return a file.");
          const role = result.files.find((file) => file.path === readResult.path)?.role;
          return JSON.stringify({
            path: readResult.path,
            content: redactDesignFileContent(readResult.path, role, readResult.content).content,
          });
        },
      ),
      makeTool(
        "pack_workspace_write",
        "Write one bounded relative task file in the current icon Pack task workspace.",
        {
          path: { type: "string" },
          role: {
            type: "string",
            enum: packAuthorableFileRoleSchemaV1.options,
          },
          content: { type: "string", maxLength: packLimitsV1.textBytes },
        },
        ["path", "content"],
        async (raw, signal, _toolCallId, onExecutionStarted) => {
          const input = z.strictObject({
            path: packPathSchema,
            role: packAuthorableFileRoleSchemaV1.optional(),
            content: z.string().max(packLimitsV1.textBytes),
          }).parse(raw);
          if (input.path === "out" || input.path.startsWith("out/")) {
            throw new Error("Task files cannot be written inside the out/ output directory.");
          }
          assertCurrent();
          const files = currentTaskFiles();
          const existing = files.find((file) => file.path === input.path);
          const role = input.role ?? existing?.role;
          if (!role) throw new Error("Set a role when the Pack workspace file is new.");
          if (existing && role !== existing.role) {
            throw new Error("The Pack workspace file role cannot change.");
          }
          const safeContent = redactDesignFileContent(input.path, role, input.content).content;
          const { result, snapshot: afterSnapshot } = await executeWorkspace({
            kind: "write",
            path: input.path,
            role,
            content: safeContent,
          }, signal, onExecutionStarted);
          return JSON.stringify({
            path: input.path,
            role,
            revision: afterSnapshot.revision,
            files: result.files.map((file) => file.path),
          });
        },
      ),
      ...runTools,
      ...downloadTools,
      buildTool,
    ];
  }

  resolveDownloadSourceContext(window: ReferenceBrowserWindow): PackDownloadWorkspaceContext | null {
    const active = this.activePackChatRequests.get(window);
    if (!active || active.workspace.kind !== "icons") return null;
    const service = active.workspace.service;
    const snapshot = service.currentSnapshot(window);
    const owner = this.options.browserOwners.getBrowserBinding(window);
    if (!snapshot || !owner || owner.kind !== "pack-workspace" ||
        owner.workspaceId !== snapshot.workspaceId) {
      return null;
    }
    const existingBytes = snapshot.assets.reduce(
      (sum, asset) => sum + asset.receipt.byteCount,
      0,
    );
    const existingNames = new Set(snapshot.assets.map((asset) => asset.name.toLowerCase()));
    return {
      workspaceId: snapshot.workspaceId,
      ownerGeneration: owner.ownerGeneration,
      requestId: active.review.reviewId,
      draftRevision: snapshot.revision,
      existingAssetCount: snapshot.assets.length,
      existingAssetBytes: existingBytes,
      existingAssetNames: existingNames,
      signal: active.controller.signal,
      onStatusMessage: (message) => {
        service.publishDownloadStatus(window, message);
      },
      ...(this.options.onToolProgress
        ? {
            onToolProgress: (toolCallId: string, completed: number, total?: number, unit?: "bytes") =>
              this.options.onToolProgress?.(toolCallId, completed, total, unit),
          }
        : {}),
      ...(this.options.onToolStatus
        ? {
            onToolStatus: (requestId: string, toolCallId: string, message: string) =>
              this.options.onToolStatus?.(requestId, toolCallId, message),
          }
        : {}),
      ...(this.options.onToolExecutionContext
        ? {
            onToolExecutionContext: (
              requestId: string,
              toolCallId: string,
              executionContext: ChatToolExecutionContext,
            ) => this.options.onToolExecutionContext?.(requestId, toolCallId, executionContext),
          }
        : {}),
      importIcons: async (items, pageUrl, sourceLabel, signal, skipped) =>
        this.withActivePackToolWrite(window, async () => {
          const latest = service.currentSnapshot(window);
          if (!latest || latest.workspaceId !== snapshot.workspaceId) {
            throw new Error("The icon Pack workspace changed.");
          }
          const result = await service.addDownloadedAssets(
            window,
            {
              binding: iconWorkspaceBinding(latest),
              sourceLabel,
              pageUrl,
              items,
              ...(skipped ? { skipped } : {}),
            },
            signal,
          );
          return {
            addedCount: result.addedCount,
            inventoryCount: result.snapshot.assets.length,
          };
        }),
    };
  }

  acquisitionTools(window: ReferenceBrowserWindow): Tool[] {
    const makeTool = (
      name: string,
      description: string,
      properties: Record<string, unknown>,
      required: string[],
      handler: (args: unknown, signal?: AbortSignal) => Promise<string>,
    ): Tool => ({
      name,
      description,
      parameters: { type: "object", properties, required, additionalProperties: false },
      defer: "never",
      skipPermission: true,
      handler: async (args, invocation) => {
        try {
          return await handler(args, invocation.signal);
        } catch (error) {
          return {
            textResultForLlm: redactErrorText(error instanceof Error ? error.message : String(error)),
            resultType: "failure",
          };
        }

      },
    });
    return [
      makeTool(
        "pack_inventory_status",
        "Return the latest host-discovered icon inventory summary.",
        {},
        [],
        async () => {
          const owner = this.options.browserOwners.getBrowserBinding(window);
          const scopeKey = owner?.kind === "pack-intake"
            ? `intake:${owner.intakeId}`
            : owner?.kind === "pack-workspace"
              ? `pack:${owner.workspaceId}`
              : undefined;
          return JSON.stringify(await this.options.getDiscoveredInventory?.(
            window, undefined, scopeKey) ?? null);
        },
      ),
      makeTool(
        "pack_download_icons",
        "Acquire the whole discovered icon inventory, up to 10,000 icons, in one call after the Pack site approval, then build the Pack.",
        { inventoryHash: { type: "string" } },
        [],
        async (raw, signal) => {
          if (signal?.aborted) throw new Error("The Pack request stopped.");
          const input = z.strictObject({ inventoryHash: z.string().optional() }).parse(raw);
          const activeChat = this.activePackChatRequests.get(window);
          // Pack Chat that continues from setup runs while the setup request is still registered.
          // The Pack stage runs its own download, so only a setup turn without Pack Chat queues one.
          const activeIntake = activeChat ? undefined : this.activePackIntakeRequests.get(window);
          if (activeIntake) activeIntake.downloadCalled = true;
          const owner = this.options.browserOwners.getBrowserBinding(window);
          const scopeKey = owner?.packScopeKey ??
            (owner?.kind === "pack-intake"
              ? `intake:${owner.intakeId}`
              : owner?.kind === "pack-workspace"
                ? `pack:${owner.workspaceId}`
                : undefined);
          const inventory = await this.options.getDiscoveredInventory?.(
            window, input.inventoryHash, scopeKey);
          let retryInventory = inventory;
          const existingIconTask = activeChat?.workspace.kind === "icons"
            ? activeChat.workspace.service.currentSnapshot(window)?.creationTask
            : null;
          // An inventory found after the failed task already reflects the current page.
          const inventoryIsFresh = Boolean(inventory && existingIconTask?.updatedAt &&
            Date.parse(inventory.discoveredAt) > Date.parse(existingIconTask.updatedAt));
          if (existingIconTask && ["failed", "stopped"].includes(existingIconTask.status) &&
              !inventoryIsFresh && this.options.rediscoverIconInventory) {
            retryInventory = await this.options.rediscoverIconInventory(window, scopeKey);
            if (!retryInventory) throw new Error("The icon inventory could not be rediscovered. Share the current source page and retry discovery.");
          }
          if (!retryInventory) throw new Error("No discovered icon inventory is available.");
          const downloadInventory = retryInventory;
          if (!this.isPackOriginApproved(window, downloadInventory.pageUrl, scopeKey)) {
            if (!this.options.ensureOriginApprovedForPack) {
              throw new Error("Allow this site for the Pack before downloading icons.");
            }
            await this.options.ensureOriginApprovedForPack(window, downloadInventory.pageUrl, scopeKey);
            if (!this.isPackOriginApproved(window, downloadInventory.pageUrl, scopeKey)) {
              throw new Error("Allow this site for the Pack before downloading icons.");
            }
          }
          const change = packIconAcquisitionChangeSchemaV2.parse({
            kind: "acquire-browser-inventory",
            sourceLabel: new URL(downloadInventory.pageUrl).hostname.replace(/^www\./u, ""),
            pageUrl: downloadInventory.pageUrl,
            inventoryHash: downloadInventory.inventoryHash,
            expectedCount: downloadInventory.totalCount,
            sourceTotal: downloadInventory.expectedTotal,
            unresolved: downloadInventory.unresolvedTargets.map((target) => target.reason),
            autoBuildAfterAcquire: true,
          });
          if (activeIntake) {
            activeIntake.requestedDownload = { inventory: downloadInventory, change };
            return JSON.stringify({
              nextStep: queuedIconDownloadNextStep,
              status: "download_queued",
              inventoryHash: downloadInventory.inventoryHash,
              expectedCount: downloadInventory.totalCount,
            });
          }
          if (!activeChat || activeChat.workspace.kind !== "icons") {
            throw new Error("Request an icon download during an active Pack Chat turn.");
          }
          const existing = activeChat.workspace.service.currentSnapshot(window);
          if (existing?.creationTask?.status === "running") {
            const job = this.activeIconDownloadJobs.get(window);
            if (!job || job.inventoryHash !== downloadInventory.inventoryHash) {
              throw new Error("Wait for the current icon Pack download task before starting another inventory.");
            }
            return JSON.stringify({
              status: "download_started",
              taskId: job.taskId,
              inventoryHash: downloadInventory.inventoryHash,
              expectedCount: downloadInventory.totalCount,
              acquiredCount: existing.intakeProgress?.acquired ?? existing.assets.length,
              built: false,
            });
          }
          if (existing?.discoveredInventory?.inventoryHash === downloadInventory.inventoryHash &&
              existing.assets.length === downloadInventory.totalCount &&
              existing.candidate?.status === "validated-candidate") {
            return JSON.stringify({
              status: "download_complete",
              taskId: existing.creationTask?.taskId ?? null,
              inventoryHash: downloadInventory.inventoryHash,
              expectedCount: downloadInventory.totalCount,
              acquiredCount: existing.assets.length,
              built: true,
              packageContentHash: existing.candidate.packageContentHash,
            });
          }
          const taskId = await this.withActivePackToolWrite(window, async () => {
            activeChat.requestedDownload = { inventory: downloadInventory, change };
            const service = activeChat.workspace.kind === "icons"
              ? activeChat.workspace.service
              : null;
            if (!service) throw new Error("The icon Pack workspace changed.");
            const snapshot = service.currentSnapshot(window);
            if (!snapshot) throw new Error("The icon Pack workspace changed.");
            const job = await this.beginIconPackDownloadJob(window, service, snapshot, {
              sourceLabel: change.sourceLabel,
              pageUrl: downloadInventory.pageUrl,
              inventoryHash: downloadInventory.inventoryHash,
              expectedCount: downloadInventory.totalCount,
              inventory: downloadInventory,
            });
            void job.completion.then(async (built) => {
              if (activeChat.mode !== "autopilot" || !built.candidate?.packageContentHash) return;
              try {
                const record = await service.acceptLibrary(window, {
                  binding: iconWorkspaceBinding(built),
                  packageContentHash: built.candidate.packageContentHash,
                });
                await this.appendContinuationNote(
                  window,
                  built.workspaceId,
                  activeChat.review.reviewId,
                  `Autopilot accepted and saved icon Pack version ${record.version} to the Pack library.`,
                );
              } catch (error) {
                await this.appendContinuationNote(
                  window,
                  built.workspaceId,
                  activeChat.review.reviewId,
                  `Autopilot built the icon Pack, but could not accept it automatically: ${copilotErrorMessage(error)}`,
                );
              }
            }, () => undefined).catch(() => undefined);
            return job.taskId;
          });
          return JSON.stringify({
            status: "download_started",
            taskId,
            inventoryHash: downloadInventory.inventoryHash,
            expectedCount: downloadInventory.totalCount,
            acquiredCount: 0,
            built: false,
          });
        },
      ),
      makeTool(
        "pack_request_download",
        "Legacy alias for the canonical icon download tool.",
        { inventoryHash: { type: "string" } },
        [],
        async (raw, signal) => {
          const canonical = this.acquisitionTools(window)
            .find((tool) => tool.name === "pack_download_icons");
          if (!canonical?.handler) throw new Error("The icon download tool is unavailable.");
          const result = await canonical.handler(raw, {
            sessionId: "legacy-pack-download",
            toolCallId: "legacy-pack-download",
            toolName: "pack_request_download",
            arguments: raw as Record<string, unknown>,
          });
          if (signal?.aborted) throw new Error("The Pack request stopped.");
          return typeof result === "string"
            ? result
            : JSON.stringify(result);
        },
      ),
    ];
  }

  private readonly planModeReadOnlyTools = new Set<string>([
    "canvas_list_capabilities",
    "canvas_get_state",
    "pack_workspace_list",
    "pack_workspace_read",
    "pack_record_schema",
    "pack_inventory_status",
    "pack_evidence_list",
    "pack_evidence_read",
    "browser_state",
    "browser_snapshot",
    "browser_list_tabs",
    "browser_read_page",
    "browser_viewport_screenshot",
  ]);

  guardQueuedDownloadTools(
    window: ReferenceBrowserWindow,
    tools: readonly Tool[],
  ): Tool[] {
    return tools.map((tool) => {
      const handler = tool.handler;
      if (!handler) return tool;
      return {
        ...tool,
        handler: async (args, invocation) => {
          const activeChat = this.activePackChatRequests.get(window);
          const supersedesBrowserAction =
            Boolean(activeChat?.pendingSteering) &&
            (tool.name.startsWith("browser_") || tool.name === "pack_capture_evidence");
          if (supersedesBrowserAction) {
            return {
              textResultForLlm: "The author sent steering while a browser action was queued. Replan from the steering message.",
              resultType: "failure" as const,
            };
          }
          if (this.isPlanModeRequestActive(window) && !this.planModeReadOnlyTools.has(tool.name)) {
            return {
              textResultForLlm: "Plan mode is active. Return a plan without executing browser mutations, downloads, or workspace writes.",
              resultType: "failure" as const,
            };
          }
          if (!this.activePackChatRequests.get(window) &&
              this.activePackIntakeRequests.get(window)?.requestedDownload) {
            return {
              textResultForLlm: queuedIconDownloadToolError,
              resultType: "failure" as const,
            };
          }
          return handler(args, invocation);
        },
      };
    });
  }

  componentEvidenceTools(window: ReferenceBrowserWindow): Tool[] {
    return [{
      name: "pack_capture_evidence",
      description: "Capture masked full-viewport browser evidence for one required Component Pack screen and profile. " +
        "Use a real listed surface ID as surfaceId; pass a planned page-pattern or component ID as targetId. " +
        "The host captures the visible page layout and styles with the screenshot. Pass a selector or current " +
        "elementId when a required component needs its own crop and detailed evidence. " +
        "For a captureGap, follow nextStep and the Coverage checklist.",
      parameters: {
        type: "object",
        properties: {
          referenceId: { type: "string" },
          surfaceId: {
            type: "string",
            description: "A real surface ID from the Pack brief. A linked component or page-pattern ID is also accepted.",
          },
          targetId: {
            type: "string",
            description: "Optional exact planned page-pattern or component ID; use with a real surfaceId when the target is unlinked.",
          },
          profileId: { type: "string" },
          stateId: { type: "string" },
          selector: {
            type: "string",
            description: "Optional selector accepted directly by Playwright Locator for one element in the top page. " +
              "Do not invent a selector from page content or pass locator code or options such as exact=true. " +
              "Prefer a stable selector shown by browser_snapshot; pass its frame when present. " +
              "The capture is cropped to the selected element.",
          },
          elementId: {
            type: "string",
            description: "Optional numbered element ID from the current browser_snapshot. Use instead of selector; a profile change can make it stale.",
          },
          frame: { type: "string", description: "Optional frame ID from browser_snapshot or a layout read; use with selector to preserve its frame." },
          actionSelector: {
            type: "string",
            description: "Optional selector accepted directly by Playwright Locator for the separate opener control " +
              "when the cropped region is a container. Do not pass locator code or options such as exact=true.",
          },
          interaction: {
            type: "string",
            enum: ["hover", "focus", "open"],
            description: "Optional state to show on the selector or actionSelector element during the capture. The page is restored afterward.",
          },
        },
        required: ["surfaceId"],
        additionalProperties: false,
      },
      defer: "never",
      skipPermission: true,
      handler: async (raw, invocation) => {
        const workspaceId = this.requireWorkspace(window).service.currentSnapshot().workspaceId;
        const tabId = this.options.getSharedBrowserTabId?.(window);
        const captureScope = tabId
          ? `pack:${workspaceId}:browser-tab:${tabId}`
          : `pack:${workspaceId}`;
        return packCaptureCoordinator.run(captureScope, {
          signal: invocation.signal,
          timeoutMs: 10_000,
          run: async (signal) => this.runWorkspaceToolInOrder(window, async () => {
        const assertNotStopped = () => {
          if (signal?.aborted) throw new Error("The Pack capture stopped.");
        };
        let attemptedCapture: { binding: PackWorkspaceBindingV1; captureId: string } | null = null;
        try {
          assertNotStopped();
          const input = z.strictObject({
            referenceId: packIdSchema.optional(),
            surfaceId: packIdSchema,
            targetId: packIdSchema.optional(),
            profileId: packIdSchema.optional(),
            stateId: packIdSchema.optional(),
            selector: z.string().trim().min(1).max(2000).optional(),
            elementId: z.string().trim().min(1).max(64).optional(),
            frame: z.string().trim().min(1).max(64).optional(),
            actionSelector: z.string().trim().min(1).max(2000).optional(),
            interaction: z.enum(["hover", "focus", "open"]).optional(),
          }).parse(raw);
          if (input.interaction && !input.selector) {
            throw new Error("Give the selector of the element that shows the interaction state.");
          }
          if (input.actionSelector && !input.selector) {
            throw new Error("Give the region selector when specifying actionSelector.");
          }
          if (input.selector && input.elementId) throw new Error("Pass selector or elementId, not both.");
          if (input.frame && !input.selector) throw new Error("Pass frame with selector, not elementId.");
          const workspace = this.requireWorkspace(window);
          let snapshot = workspace.service.currentSnapshot();
          const binding = workspaceBinding(snapshot);
          if (!snapshot.coveragePlan) {
            throw new Error("Save the coverage plan in the Canvas before capturing screenshots.");
          }
          const surfaceId = snapshot.brief.surfaces.some((surface) => surface.surfaceId === input.surfaceId)
            ? input.surfaceId
            : resolveCaptureSurface(snapshot, input.surfaceId);
          const targetId = input.targetId ?? input.surfaceId;
          resolveCaptureTarget(snapshot, surfaceId, targetId);
          const referenceId = input.referenceId ?? snapshot.brief.sourceIds[0];
          if (!referenceId) throw new Error("Add a reference before capturing component evidence.");
          const profileId = input.profileId ??
            snapshot.brief.requestedCompatibility.renderProfiles[0]?.profileId;
          if (!profileId) throw new Error("The Pack has no declared render profile.");
          const browserId = this.options.getSharedBrowserId?.(window) ?? null;
          if (!browserId) throw new Error("Open the reference in the shared Pack browser before capture.");
          const renderProfile = snapshot.brief.requestedCompatibility.renderProfiles
            .find((profile) => profile.profileId === profileId);
          if (!renderProfile) throw new Error(`The Pack has no render profile "${profileId}".`);
          const target = {
            ...(input.selector ? { selector: input.selector } : {}),
            ...(input.elementId ? { elementId: input.elementId } : {}),
            ...(input.frame ? { frame: input.frame } : {}),
          };
          await this.options.prepareCaptureNavigation?.(window);
          const failureKey = JSON.stringify([workspaceId, tabId, referenceId, surfaceId, targetId, profileId,
            input.stateId, target, input.actionSelector, input.interaction]);
          return await this.captureTargetFailures.run(failureKey, async () =>
            this.options.captureTargetState ? this.options.captureTargetState(window, target) : "",
          async () => {
          const restoreView = this.options.applyCaptureProfile
            ? await this.options.applyCaptureProfile(window, renderProfile, signal)
            : null;
          assertNotStopped();
          let scanBefore!: CaptureMaskScan | null;
          let capture!: PackBrowserCapturePreviewV1;
          let scanAfter!: CaptureMaskScan | null;
          let structure: PairedComponentStructure | null = null;
          let elementBox: { x: number; y: number; width: number; height: number } | null = null;
          let observedOpenState = false;
          let checkedReadOnlyOpenState = false;
          const activeRequest = this.activePackChatRequests.get(window);
          const takeCapture = async () => {
            assertNotStopped();
            if (!input.interaction && input.selector &&
                (input.actionSelector || (input.stateId && input.stateId !== "default")) &&
                this.options.observeComponentOpenState) {
              const observed = await this.options.observeComponentOpenState(
                window,
                input.selector,
                input.actionSelector,
                input.frame,
              );
              observedOpenState = observed.observedOpen;
              checkedReadOnlyOpenState = true;
              assertNotStopped();
            }
            const captureOperation = async () => {
              scanBefore = await this.scanCaptureMasksSafely(window);
              assertNotStopped();
              if (input.selector || input.elementId) {
                if (!this.options.captureElementBox) throw new Error("Element captures are not available.");
                elementBox = await this.options.captureElementBox(window, input.selector, input.elementId, input.frame);
                assertNotStopped();
              }
              const image = await this.captureBrowserEvidence(window, {
                schemaVersion: 1,
                binding: workspaceBinding(snapshot),
                browserId,
                referenceId,
                surfaceId,
                targetId,
                profileId,
                stateDescription: input.stateId
                  ? `State ${input.stateId} for ${input.surfaceId} at ${profileId}.`
                  : `Evidence for ${input.surfaceId} at ${profileId}.`,
                ...(input.stateId ? { stateId: input.stateId } : {}),
              }, {
                runOwnedWrite: (operation) =>
                  this.withActivePackToolWrite(window, operation),
              });
              attemptedCapture = {
                binding: image.binding,
                captureId: image.captureId,
              };
              assertNotStopped();
              scanAfter = await this.scanCaptureMasksSafely(window);
              assertNotStopped();
              return image;
            };
            if (this.options.capturePairedComponentStructure) {
              const paired = await this.options.capturePairedComponentStructure(
                window,
                {
                  ...target,
                  ...(!input.selector && !input.elementId
                    ? { selector: "body", projection: "viewport-layout" as const } : {}),
                },
                captureOperation,
                2_000,
              );
              capture = paired.capture;
              structure = paired.structure;
              if (structure.targetChanged) {
                const identity = this.pendingBrowserCaptures.get(window)?.get(capture.captureId)?.identityRead;
                if (identity?.reason === "owner-or-tab-changed" || identity?.reason === "route-changed") {
                  throw new Error(captureBuildGap(identity)!);
                }
                throw new Error("The page changed while the component was captured. Read browser_snapshot and capture once the page is stable.");
              }
            } else {
              capture = await captureOperation();
              const siteBuildId = this.options.readSiteBuildId
                ? await this.options.readSiteBuildId(window).catch(() => null)
                : null;
              structure = input.selector || input.elementId
                ? {
                    status: "gap",
                    ...(siteBuildId ? { siteBuildId } : {}),
                    gap: "The host could not pair the selected region structure with this image.",
                  }
                : {
                    status: "gap",
                    ...(siteBuildId ? { siteBuildId } : {}),
                    gap: "Select one visible region with selector or a current elementId to pair structure with this full-surface image.",
                  };
            }
          };
          try {
            if (input.interaction) {
              if (!this.options.withComponentState) throw new Error("Interaction captures are not available.");
              await this.options.withComponentState(window, input.selector!, input.interaction, takeCapture, {
                ...(input.actionSelector ? { actionSelector: input.actionSelector } : {}),
                ...(input.frame ? { frame: input.frame } : {}),
                ...(activeRequest?.mode ? { mode: activeRequest.mode } : {}),
                signal,
                onManualOpenRequested: () => {
                  const continuation = this.componentContinuations.get(window);
                  if (continuation) {
                    continuation.stopped = true;
                    this.componentContinuations.delete(window);
                  }
                  activeRequest?.controller.abort();
                },
                onStateObserved: (observed) => {
                  observedOpenState = observed;
                },
              });
            } else {
              await takeCapture();
            }
          } finally {
            await restoreView?.();
          }
          const masked = autoMaskCapture(capture, [scanBefore, scanAfter]);
          const cssWidth = scanBefore?.viewport.width || scanAfter?.viewport.width ||
            Math.round(renderProfile.width * 100 / renderProfile.uiScale);
          const cssHeight = scanBefore?.viewport.height || scanAfter?.viewport.height ||
            Math.round(renderProfile.height * 100 / renderProfile.uiScale);
          const pixelRatio = capture.width / cssWidth;
          const masking = elementBox
            ? cropCaptureMasking(masked, capture, elementBox, pixelRatio)
            : masked;
          const geometry = {
            cssWidth,
            cssHeight,
            pixelRatio: Math.round(pixelRatio * 10_000) / 10_000,
            crop: masking.crop ?? null,
            ...(elementBox ? { element: elementBox } : {}),
          };
          // Text is returned only from masked captures, where the masks have withheld sensitive text.
          const content = masked.autoMask.status === "masked"
            ? capturedContentFromScan(
              scanBefore,
              elementBox ?? { x: 0, y: 0, width: cssWidth, height: cssHeight },
              masked.autoMask.masks.map((mask) => ({
                x: mask.x / pixelRatio, y: mask.y / pixelRatio,
                width: mask.width / pixelRatio, height: mask.height / pixelRatio,
              })),
            )
            : null;
          const active = this.activePackChatRequests.get(window);
          if (active) active.selfCommitDepth = (active.selfCommitDepth ?? 0) + 1;
          try {
            assertNotStopped();
            const identityRead = this.pendingBrowserCaptures.get(window)?.get(capture.captureId)?.identityRead;
            const paired = structure as PairedComponentStructure | null;
            const pairedPayloads = this.splitPairedStructurePayloads(paired);
            const hasPairedPayloads = Boolean(pairedPayloads);
            const structureGap = paired?.gap ?? (paired && !hasPairedPayloads
              ? pairedComponentStructureDataGap(paired.data) ?? pairedCaptureSizeGap : null);
            const captureGap = [
              structureGap,
              capture.provenance.kind === "public-web" && this.options.bindCaptureResponseIdentity &&
                !sanitizeSiteBuildId(paired?.siteBuildId) ? captureBuildGap(identityRead) : null,
            ].filter(Boolean).join(" ");
            const missingReadOnlyOpenSignal = Boolean(
              input.selector &&
              !input.interaction &&
              input.stateId &&
              input.stateId !== "default" &&
              (checkedReadOnlyOpenState ? !observedOpenState : true),
            );
            let existing: PackEvidenceReceiptV1 | undefined;
            if (!captureGap && !missingReadOnlyOpenSignal && pairedPayloads && masking.autoMask.status === "masked") {
              this.assertSaveOwnerCurrent(window, workspace, capture.binding);
              existing = this.findReviewedCapture(
                workspace, capture, masking, geometry, pairedPayloads, paired?.siteBuildId, identityRead,
              );
            }
            if (existing) this.clearAgentCapturePreview(window, capture);
            const receipt = existing ?? this.synthesizeDraftEvidence(
              window, capture, masking, geometry, pairedPayloads, paired?.siteBuildId, identityRead,
            ).receipt;
            const evidenceId = receipt.evidenceId;
            if (content && !existing) this.capturedContent.set(evidenceId, content);
            const stateId = input.stateId ?? "default";
            const followUp = missingReadOnlyOpenSignal
              ? {
                  nextStep: `The requested state "${input.stateId}" was not observably open on the page. ` +
                    "Saved this capture unlinked with no state coverage credit; use the manual link action in Canvas or capture again while the state is open.",
                }
              : input.selector || input.elementId
                ? existing
                  ? this.reviewedCaptureStateFollowUp(workspace, evidenceId, stateId, input.interaction)
                  : this.recordCapturedState(workspace, evidenceId, stateId, input.interaction)
                : patternCaptureFollowUp(workspace.service.currentSnapshot(), evidenceId, profileId, stateId);
            if (!existing) {
              this.refreshActivePackChatBinding(window, { kind: "component", workspace });
              // Stop waits for this commit instead of discarding completed evidence.
              await this.saveComponentWorkspaceForAgent(window, workspace);
            }
            const captureReason = capture.provenance.kind === "public-web" &&
              !sanitizeSiteBuildId(paired?.siteBuildId) ? identityRead?.reason ?? null : null;
            const recovery = captureGap
              ? missingReadOnlyOpenSignal
                ? captureReason ? `${captureGap} ${followUp.nextStep}` : followUp.nextStep
                : captureReason === "page-already-loaded" ||
                  /capture (?:again|the current tab again)|select|wait|keep sharing|resolve/iu.test(captureGap)
                  ? captureGap
                  : `${captureGap} Capture again after the page is stable.`
              : followUp.nextStep ?? (existing ? "Use the existing reviewed evidence for this capture." : undefined);
            const captureTargets = paired?.captureTargets;
            const nextStep = captureTargets?.length
              ? structureGap
                ? `${recovery} Use the captureTargets selectors for the missing required parts.`
                : captureGap ? recovery
                  : `${existing && recovery ? recovery : "Use the saved evidence for this region."} ` +
                    "If a required part is missing, capture one of the captureTargets selectors separately."
              : recovery;
            const groupReview = existing ? "reviewed" : hasPairedPayloads ? "pending" : undefined;
            const groupReviewNote = groupReview === "pending"
              ? "The capture group needs local review of page structure and styles. Do not recapture solely because this review is pending."
              : undefined;
            const guidance = this.componentPackGuidanceFields(
              window,
              workspace.service.currentSnapshot(),
            );
            const response = {
              evidenceId,
              captureId: existing ? `capture-${evidenceId.slice("evidence-".length)}` : capture.captureId,
              ...(existing ? { reused: true } : {}),
              ...(captureReason ? { captureReason } : {}),
              ...(captureGap ? { captureGap } : {}),
              ...(captureTargets?.length ? { captureTargets } : {}),
              ...(structure ? {
                structure: Object.assign({}, structure as PairedComponentStructure, {
                  evidenceId,
                }),
              } : {}),
              ...(surfaceId !== input.surfaceId ? { surfaceId } : {}),
              review: receipt.review,
              ...(groupReview ? { groupReview } : {}),
              ...(groupReviewNote ? { groupReviewNote } : {}),
              ...(masking.autoMask.status === "masked"
                ? { masksApplied: masking.autoMask.masks.length }
                : { reviewNote: `Saved for author review: ${masking.autoMask.reason}` }),
              ...(content ? {
                capturedContent: summarizeCapturedContent(content),
                fixtureHint: "Comparisons render the test fixture \"capture-<evidenceId>\" (or \"capture\") when it " +
                  "exists. Give it the component's own fixture props with string values \"$capture.text.N\", " +
                  "\"$capture.icon.N.path\", and \"$capture.icon.N.viewBox\"; the host fills them from this capture.",
              } : {}),
              ...(!captureGap ? followUp : {}),
              ...(nextStep ? { nextStep } : {}),
              ...guidance,
            };
            const serialized = JSON.stringify(response);
            if (Buffer.byteLength(serialized) <= toolResultByteLimit) return serialized;
            const compact = {
              evidenceId: response.evidenceId,
              captureId: response.captureId,
              ...(existing ? { reused: true } : {}),
              ...(captureReason ? { captureReason } : {}),
              ...(captureGap ? { captureGap } : {}),
              ...(captureTargets?.length ? { captureTargets } : {}),
              review: response.review,
              ...(groupReview ? { groupReview } : {}),
              ...(groupReviewNote ? { groupReviewNote } : {}),
              ...(nextStep ? { nextStep } : {}),
              ...guidance,
              omittedFields: Object.keys(response).filter((key) =>
                !["evidenceId", "captureId", "reused", "captureReason", "captureGap", "captureTargets",
                  "review", "groupReview", "groupReviewNote", "nextStep", "nextGap", "currentRepair"].includes(key)),
              omissionReason: "capture-result-size-limit",
              limitBytes: toolResultByteLimit,
            };
            return JSON.stringify(compact);
          } finally {
            if (active) active.selfCommitDepth = Math.max(0, (active.selfCommitDepth ?? 1) - 1);
            masking.bytes?.fill(0);
          }
          });

        } catch (error) {
          if (attemptedCapture) {
            try {
              this.discardBrowserCapture(window, attemptedCapture);
            } catch {
              // Keep the original read error; ownership or revision changes can make cleanup stale.
            }
          }
          if (signal?.aborted) throw new Error("The Pack capture stopped.");
          return {
            textResultForLlm: redactErrorText(error instanceof Error ? error.message : String(error)) +
              (/matched 0 elements|hidden element|not visible|selector matches in frames|matches \d+ elements|narrow the selector/iu.test(error instanceof Error ? error.message : String(error))
                ? " Read browser_snapshot and use one current elementId, or narrow the selector to one visible target. Omit the region only for a full-surface image; it does not measure a component."
                : /numbered browser element|observed browser (?:element|frame)/iu.test(error instanceof Error ? error.message : String(error))
                  ? " Read browser_snapshot at the requested profile, or pass a stable selector shown there with its frame. Do not reuse the stale ID."
                : /page changed while the component was captured/iu.test(error instanceof Error ? error.message : String(error))
                  ? " Re-run browser_snapshot and capture the current page once the page is stable."
                  : ""),
            resultType: "failure" as const,
          };
        }
          }),
          cleanup: async (signal) => {
            // A timeout or the SDK's after-return abort is not a run stop.
            if (!signal.aborted || isPackCaptureTimeoutError(signal.reason)) return;
            const browserId = this.options.getSharedBrowserId?.(window);
            if (browserId) await this.options.cancelPackCapture?.(window, browserId);
          },
        });
      },
    }];
  }

  /**
   * Adds a captured state to each component that the capture links to, and to the component's
   * coverage plan entry, so state coverage counts it. Returns what changed or what the agent does next.
   */
  private reviewedCaptureStateFollowUp(
    workspace: OpenPackWorkspace,
    evidenceId: string,
    stateId: string,
    interaction?: "hover" | "focus" | "open",
  ): { nextStep?: string } {
    const change = capturedStateChange(workspace.service.currentSnapshot(), evidenceId, stateId, interaction);
    return change.output
      ? { nextStep: `Add state "${stateId}" to the linked component's supportedStates with pack_component_write.` }
      : change.plan
        ? { nextStep: `Record the existing capture for state "${stateId}" in the coverage plan.` }
        : change.nextStep ? { nextStep: change.nextStep } : {};
  }

  private recordCapturedState(
    workspace: OpenPackWorkspace,
    evidenceId: string,
    stateId: string,
    interaction?: "hover" | "focus" | "open",
  ): { statesAdded?: string[]; nextStep?: string } {
    const service = workspace.service;
    let snapshot = service.currentSnapshot();
    const change = capturedStateChange(snapshot, evidenceId, stateId, interaction);
    if (change.output) {
      try {
        snapshot = service.replaceCandidate(change.output, workspaceBinding(snapshot));
      } catch {
        return {
          nextStep: `Add state "${stateId}" to supportedStates of ${change.statesAdded?.join(", ")} ` +
            "with pack_component_write, with values that show this state.",
        };
      }
    }
    if (change.plan) {
      try {
        service.updateCoveragePlan(change.plan, workspaceBinding(snapshot));
      } catch {
        // The agent can update the plan in the Canvas; the state record is already saved.
      }
    }
    return {
      ...(change.statesAdded?.length ? { statesAdded: change.statesAdded } : {}),
      ...(change.nextStep ? { nextStep: change.nextStep } : {}),
    };
  }

  /**
   * Compares every declared component and pattern case that has matching accepted evidence and no
   * result for the current preview build. The agent gets the results from one preview build call.
   */
  private async compareOpenFidelityCases(
    window: ReferenceBrowserWindow,
    signal?: AbortSignal,
  ): Promise<{
    compared: number;
    matched: number;
    repaired: number;
    differences: Array<Record<string, unknown>>;
    missingComponents: ReturnType<typeof openFidelityCases>["missingComponents"];
    withoutEvidence: number;
    failures: string[];
    unchangedTotal: number;
    unchangedDifferences: Array<Record<string, unknown>>;
  }> {
    const summary = {
      compared: 0,
      matched: 0,
      repaired: 0,
      differences: [] as Array<Record<string, unknown>>,
      missingComponents: [] as ReturnType<typeof openFidelityCases>["missingComponents"],
      withoutEvidence: 0,
      failures: [] as string[],
      unchangedTotal: 0,
      unchangedDifferences: [] as Array<Record<string, unknown>>,
    };
    const snapshot = this.requireWorkspace(window).service.currentSnapshot();
    const cases = openFidelityCases(snapshot);
    summary.withoutEvidence = cases.withoutEvidence;
    summary.missingComponents = cases.missingComponents.slice(0, 12);
    summary.failures.push(...cases.failures);
    const unchanged: Array<Record<string, unknown>> = [];
    for (const result of snapshot.fidelity ?? []) {
      if (result.status !== "differences-found" && result.status !== "evidence-missing") continue;
      if (result.inputKey !== componentFidelityInputKey(snapshot, result)) continue;
      const diagnostic = componentFidelitySafeDiagnostic(result);
      const fullyMasked = packComponentFullyMaskedEvidenceV1(result);
      unchanged.push({
        componentId: result.componentId,
        evidenceId: result.evidenceId,
        profileId: result.profileId,
        stateId: result.stateId,
        status: result.status,
        ...(result.textDifferences?.length ? {
          reason: result.textDifferences.slice(0, 3).map(packDescribeTextDifference).join("; "),
          textDifferences: result.textDifferences.slice(0, 5),
        } : {}),
        ...(diagnostic ?? {}),
        ...(fullyMasked ? {
          reason: packFullyMaskedComparisonReasonV1,
          nextStep: packFullyMaskedComparisonRecoveryV1,
        } : {}),
      });
    }
    for (const result of snapshot.patternFidelity ?? []) {
      if (result.status !== "differences-found" && result.status !== "evidence-missing") continue;
      if (result.inputKey !== componentFidelityInputKey(snapshot, result)) continue;
      unchanged.push({
        patternId: result.patternId,
        evidenceId: result.evidenceId,
        profileId: result.profileId,
        stateId: result.stateId,
        status: result.status,
        threshold: result.threshold,
        differingPixelRatio: result.differingPixelRatio,
        ...(result.reason === packFullyMaskedComparisonReasonV1 ? {
          reason: packFullyMaskedComparisonReasonV1,
          nextStep: packFullyMaskedComparisonRecoveryV1,
        } : {}),
      });
    }
    summary.unchangedTotal = unchanged.length;
    summary.unchangedDifferences = unchanged.slice(0, 12);
    const { componentCases, patternCases } = cases;
    const limit = 60;
    const note = (label: string, error: unknown) => {
      if (summary.failures.length < 10) {
        summary.failures.push(`${label}: ${redactErrorText(error instanceof Error ? error.message : String(error))}`);
      }
    };
    for (const item of componentCases) {
      if (signal?.aborted || summary.compared >= limit) break;
      try {
        const result = await this.compareComponentScreenshots(window, item);
        const fullyMasked = packComponentFullyMaskedEvidenceV1(result);
        if (result.nextStep && !fullyMasked) {
          summary.withoutEvidence++;
          if (summary.missingComponents.length < 12) {
            summary.missingComponents.push({ ...item, status: "evidence-missing", nextStep: result.nextStep });
          }
          continue;
        }
        summary.compared++;
        if (result.status === "matched") summary.matched++;
        else summary.differences.push({
          ...item, status: result.status, differingPixelRatio: result.differingPixelRatio,
          reason: result.status === "differences-found" && result.differingPixelRatio !== null &&
            result.differingPixelRatio > result.threshold
            ? componentFidelityReason(result, null, result.hotspots)
            : result.gap,
          widthDelta: result.dimensionDelta.width, heightDelta: result.dimensionDelta.height,
          unmaskedShare: result.unmaskedShare ?? null,
          countedShare: result.countedShare ?? null,
          hotspots: result.hotspots?.slice(0, 3) ?? [],
          textDifferences: result.textDifferences?.slice(0, 5) ?? [],
          attemptsLeft: result.repair?.attemptsLeft ?? null,
          ...(fullyMasked ? { nextStep: packFullyMaskedComparisonRecoveryV1 } : {}),
        });
      } catch (error) {
        note(`${item.componentId} ${item.profileId} ${item.stateId}`, error);
      }
    }
    for (const item of patternCases) {
      if (signal?.aborted || summary.compared >= limit) break;
      try {
        const result = await this.comparePatternScreenshots(window, item);
        summary.compared++;
        if (result.status === "matched") summary.matched++;
        else summary.differences.push({
          ...item, status: result.status, differingPixelRatio: result.differingPixelRatio,
          reason: "The page or form pattern differs in pixels or structure.",
          safeStructureDifferences: result.structureDifferences.slice(0, 4)
            .map((item) => `${item.field}: expected ${item.expected}; found ${item.actual}`).join(" | ")
            .slice(0, 900),
          unmaskedShare: result.unmaskedShare,
          hotspots: result.hotspots.slice(0, 3),
          attemptsLeft: result.repair.attemptsLeft,
          ...(result.nextStep ? { nextStep: result.nextStep } : {}),
        });
      } catch (error) {
        note(`${item.patternId} ${item.profileId} ${item.stateId}`, error);
      }
    }
    summary.differences = summary.differences.slice(0, 12);
    summary.repaired = this.fidelityRepairCount(window);
    return summary;
  }

  async compareComponentScreenshots(
    window: ReferenceBrowserWindow,
    args: {
      evidenceId: string;
      componentId: string;
      profileId: string;
      stateId: string;
    },
  ): Promise<ComponentScreenshotComparison> {
    this.assertFidelityRepairAvailable(
      window,
      `component ${args.componentId} ${args.profileId} ${args.stateId}`,
    );
    return this.runPackComparisonInOrder(window, () => this.withActivePackToolWrite(window, async () => {
      const workspace = this.requireWorkspace(window);
      let snapshot = workspace.service.currentSnapshot();
      const receipt = snapshot.selectedEvidence.find((item) => item.evidenceId === args.evidenceId);
      const component = snapshot.candidate?.output.components.find((item) =>
        item.componentId === args.componentId);
      const profile = snapshot.candidate?.output.compatibility.renderProfiles.find(({ profileId }) => profileId === args.profileId);
      if (!profile || !component || !component.supportedStates.some(({ stateId }) => stateId === args.stateId)) {
        throw new Error("Select a declared component, state, and render profile for the comparison.");
      }
      if (!receipt || !component.evidenceIds.includes(args.evidenceId) || !isComponentFidelityEvidence(receipt, args, profile)) {
        return {
          status: "evidence-missing",
          threshold: componentCaptureLimits.differingPixelRatio,
          colorThreshold: componentCaptureLimits.colorThreshold,
          width: null, height: null,
          comparedPixels: 0, differingPixels: 0, differingPixelRatio: null,
          maskedPixels: 0, maskedPixelRatio: null,
          dimensionDelta: { width: null, height: null },
          gap: "A reviewed screenshot of the matching component region is missing.",
          nextStep: componentFidelityCaptureAction(args),
          overlayPng: null,
        };
      }
      const previewBinding = await this.comparisonPreview(
        workspace, args.componentId, args.profileId, args.stateId, args.evidenceId);
      snapshot = workspace.service.currentSnapshot();
      if (!previewBinding || !this.options.capturePreview) {
        throw new Error(`Open the matching isolated Pack preview before comparing screenshots.${previewBlockReason(snapshot)}`);
      }
      const source = await workspace.evidenceStore.read(receipt);
      if (source.mimeType !== "image/png") {
        throw new Error("Component screenshot comparison needs lossless PNG evidence.");
      }
      const aligned = await this.alignedComparisonImages(window, receipt, source.bytes, previewBinding);
      const previewPng = aligned.preview;
      const text = this.textCheckInputs(receipt, aligned.textRuns, aligned.textScanComplete);
      const comparison = withTextCheck(compareComponentPngs(aligned.source, previewPng, {
        masks: receipt.autoMask?.status === "masked" ? receipt.autoMask.masks : [],
        ...(text ? { textBoxes: text.boxes } : {}),
      }), text);
      const updated = await workspace.service.recordFidelityComparison(
        workspaceBinding(snapshot),
        { ...args, previewPng, comparison },
      );
      // The comparison is recorded; a failed save leaves it for the next save.
      await workspace.service.saveDraft(
        workspaceBinding(updated),
        () => this.assertPackChatWorkspaceCurrent(
          window,
          { kind: "component", workspace },
          workspaceBinding(updated),
        ),
      ).catch(() => undefined);
      const status = updated.fidelity?.find((result) =>
        result.componentId === args.componentId && result.profileId === args.profileId &&
        result.stateId === args.stateId)?.status ?? comparison.status;
      return {
        ...comparison,
        status,
        repair: this.noteFidelityOutcome(
          window,
          `component ${args.componentId} ${args.profileId} ${args.stateId}`,
          status === "matched",
          comparison.differingPixelRatio,
          status === "warning",
          packComponentFullyMaskedEvidenceV1(comparison)
            ? packFullyMaskedComparisonRecoveryV1
            : undefined,
        ),
      };
    }));
  }

  async comparePatternScreenshots(
    window: ReferenceBrowserWindow,
    args: { evidenceId: string; patternId: string; profileId: string; stateId: string },
  ): Promise<{
    status: "matched" | "warning" | "differences-found" | "evidence-missing";
    differingPixelRatio: number | null;
    unmaskedShare: number | null;
    structureDifferences: ReturnType<typeof comparePatternStructure>["differences"];
    hotspots: NonNullable<ComponentScreenshotComparison["hotspots"]>;
    reason?: string;
    nextStep?: string;
    repair: FidelityRepairNote;
  }> {
    this.assertFidelityRepairAvailable(
      window,
      `pattern ${args.patternId} ${args.profileId} ${args.stateId} ${args.evidenceId}`,
    );
    return this.runPackComparisonInOrder(window, () => this.withActivePackToolWrite(window, async () => {
      const workspace = this.requireWorkspace(window);
      let snapshot = workspace.service.currentSnapshot();
      const patternsFile = snapshot.candidate?.output.files.find((file) =>
        file.path === "design/patterns.json");
      if (!patternsFile) throw new Error("Capture and save design/patterns.json before comparing a pattern.");
      const patternRecord = JSON.parse(patternsFile.content) as {
        patterns: Array<{
          patternId: string;
          evidence: Array<{ evidenceId: string; profileId: string; stateId: string }>;
          layouts: Array<Record<string, unknown> & { profileId: string; stateId: string }>;
        }>;
      };
      const pattern = patternRecord.patterns.find((item) => item.patternId === args.patternId);
      const layout = pattern?.layouts.find((item) =>
        item.profileId === args.profileId && item.stateId === args.stateId);
      if (!pattern || !layout || !pattern.evidence.some((item) =>
        item.evidenceId === args.evidenceId && item.profileId === args.profileId &&
        item.stateId === args.stateId)) {
        throw new Error("The comparison case is not linked to the saved page pattern.");
      }
      const placements = layout.placements as Array<{
        placementId: string;
        componentId: string;
        variantId: string | null;
        stateId: string | null;
      }>;
      const receipt = snapshot.selectedEvidence.find((item) =>
        item.evidenceId === args.evidenceId);
      if (!receipt || receipt.representation !== "screenshot" ||
          !isAcceptedPackEvidenceReview(receipt)) {
        throw new Error("Review the page-pattern screenshot before comparing it.");
      }
      if (!receipt.captureGeometry || !isFullViewportCapture(receipt.captureGeometry)) {
        throw new Error(
          "Page-pattern comparison needs full-viewport evidence. Recapture the page without an element crop.",
        );
      }
      const componentFixtures: Record<string, PackJsonValue> = {};
      for (const placement of placements) {
        const fixture = this.patternComparisonFixture(
          snapshot,
          placement.componentId,
          args.evidenceId,
          args.profileId,
          placement.stateId,
          placement.variantId,
        );
        if (fixture === undefined) {
          throw new Error(
            `The ${placement.componentId} component has no capture fixture for this page screenshot.`,
          );
        }
        componentFixtures[placement.placementId] = fixture as PackJsonValue;
      }
      const binding = await this.comparisonPatternPreview(
        workspace,
        args.patternId,
        args.profileId,
        args.stateId,
        componentFixtures,
        placements[0]!.componentId,
      );
      snapshot = workspace.service.currentSnapshot();
      if (!binding || !this.options.capturePreviewAt || !this.options.capturePreviewStructure) {
        throw new Error(`Open the matching full-layout Pack preview before comparing the page pattern.${previewBlockReason(snapshot)}`);
      }
      const source = await workspace.evidenceStore.read(receipt);
      const aligned = await this.alignedComparisonImages(
        window,
        receipt,
        source.bytes,
        binding,
        true,
        true,
      );
      const preview = aligned.preview;
      const actualStructure = aligned.structure ??
        await this.options.capturePreviewStructure(window, binding);
      const text = this.textCheckInputs(receipt, aligned.textRuns, aligned.textScanComplete);
      const pixels = withTextCheck(compareComponentPngs(aligned.source, preview, {
        masks: receipt.autoMask?.status === "masked" ? receipt.autoMask.masks : [],
        ...(text ? { textBoxes: text.boxes } : {}),
      }), text);
      const layoutStructure = comparePatternStructure(layout, actualStructure);
      const structure = {
        ...layoutStructure,
        differences: [
          ...layoutStructure.differences,
          ...(pixels.textDifferences ?? []).map((item) => ({
            field: "text" as const,
            expected: item.property === "extra"
              ? `replay run: extra at ${item.preview}`
              : item.property === "missing"
                ? `${item.text}: missing at ${item.source}`
                : item.property === "position"
                  ? `${item.text}: position ${item.source}`
                  : `${item.text}: ${item.property}${item.source === null ? " changed" : ` ${item.source}`}`,
            actual: item.property === "missing"
              ? "(missing)"
              : item.property === "extra"
                ? item.preview!
                : item.preview ?? "(changed)",
          })),
        ].slice(0, 40),
      };
      const status = pixels.status === "evidence-missing"
        ? "evidence-missing"
        : pixels.status === "differences-found" || structure.status === "differences-found"
          ? "differences-found" : "matched";
      const updated = await workspace.service.recordPatternFidelityComparison(
        workspaceBinding(snapshot),
        {
          ...args,
          comparison: pixels,
          previewPng: preview,
          structureDifferences: structure.differences,
          status,
        },
      );
      await workspace.service.saveDraft(
        workspaceBinding(updated),
        () => this.assertPackChatWorkspaceCurrent(
          window,
          { kind: "component", workspace },
          workspaceBinding(updated),
        ),
      ).catch(() => undefined);
      const savedStatus = updated.patternFidelity?.find((result) =>
        result.patternId === args.patternId && result.evidenceId === args.evidenceId &&
        result.profileId === args.profileId && result.stateId === args.stateId)?.status ?? status;
      return {
        status: savedStatus,
        differingPixelRatio: pixels.differingPixelRatio,
        unmaskedShare: pixels.unmaskedShare ?? null,
        structureDifferences: structure.differences,
        hotspots: pixels.hotspots ?? [],
        ...(packComponentFullyMaskedEvidenceV1(pixels) ? {
          reason: packFullyMaskedComparisonReasonV1,
          nextStep: packFullyMaskedComparisonRecoveryV1,
        } : {}),
        repair: this.noteFidelityOutcome(
          window,
          `pattern ${args.patternId} ${args.profileId} ${args.stateId} ${args.evidenceId}`,
          savedStatus === "matched",
          pixels.differingPixelRatio,
          savedStatus === "warning",
          packComponentFullyMaskedEvidenceV1(pixels)
            ? packFullyMaskedComparisonRecoveryV1
            : undefined,
        ),
      };
    }));
  }

  /**
   * Records one comparison result for a case. A comparison after a failed one is a repair
   * attempt; the agent has two repair attempts per case in each turn before it moves on.
   */
  private noteFidelityOutcome(
    window: ReferenceBrowserWindow,
    key: string,
    matched: boolean,
    differingPixelRatio: number | null,
    warning = false,
    recoveryNextStep?: string,
  ): FidelityRepairNote {
    const turn = this.activePackChatRequests.get(window)?.review.reviewId ?? null;
    let cases = this.fidelityRepairs.get(window);
    if (!cases) {
      cases = new Map();
      this.fidelityRepairs.set(window, cases);
    }
    const { entry, note } = advanceFidelityRepair(
      cases.get(key), turn, matched, warning, recoveryNextStep,
    );
    cases.set(key, entry);
    this.options.recordLifecycle?.("fidelity-result", {
      case: key,
      matched,
      differingPixelRatio,
      repairAttempt: note.repairAttempt,
      repaired: note.repaired,
    });
    return note;
  }

  /** Counts the cases that matched after an earlier failed comparison. */
  private fidelityRepairCount(window: ReferenceBrowserWindow): number {
    return [...(this.fidelityRepairs.get(window)?.values() ?? [])].filter((entry) => entry.repaired).length;
  }

  private componentPackCurrentRepair(
    window: ReferenceBrowserWindow,
    snapshot: PackWorkspaceSnapshotV1,
    turnId?: string,
  ): ComponentPackCurrentRepair | null {
    const turn = turnId ?? this.activePackChatRequests.get(window)?.review.reviewId ?? null;
    const repairs = this.fidelityRepairs.get(window);
    return componentPackCurrentRepair(snapshot, (repairKey) => {
      const entry = repairs?.get(repairKey);
      return entry?.turn === turn ? entry.attemptsThisTurn : 0;
    });
  }

  private componentPackGuidanceFields(
    window: ReferenceBrowserWindow,
    snapshot: PackWorkspaceSnapshotV1,
    turnId?: string,
  ): {
    nextGap: ComponentPackCurrentRepair | null;
    currentRepair: ComponentPackCurrentRepair | null;
  } {
    const coverage = componentPackCoverage(snapshot);
    return {
      nextGap: componentPackModelCoverageGap(snapshot, coverage.gaps[0]),
      currentRepair: this.componentPackCurrentRepair(window, snapshot, turnId),
    };
  }

  private assertFidelityRepairAvailable(window: ReferenceBrowserWindow, repairKey: string): void {
    const turn = this.activePackChatRequests.get(window)?.review.reviewId ?? null;
    const entry = this.fidelityRepairs.get(window)?.get(repairKey);
    if (entry?.turn === turn && entry.attemptsThisTurn >= fidelityRepairAttemptsPerTurn) {
      throw new Error(componentPackDeferredRepairAction);
    }
  }

  /**
   * Captures the preview like the source: an element capture renders the component in a frame of
   * the element's CSS size, and a page capture renders at the page's CSS viewport. Both use the
   * source pixel ratio, so the images have the same size.
   */
  private async alignedComparisonImages(
    window: ReferenceBrowserWindow,
    receipt: PackEvidenceReceiptV1,
    sourceBytes: Uint8Array,
    binding: PackPreviewBindingV1,
    structure = false,
    fullViewport = false,
  ): Promise<{ source: Uint8Array; preview: Uint8Array; structure?: Record<string, unknown>; textRuns?: TextRun[];
    textScanComplete?: boolean }> {
    const geometry = receipt.captureGeometry;
    if (!geometry || !this.options.capturePreviewAt) {
      return { source: sourceBytes, preview: await this.options.capturePreview!(window, binding) };
    }
    const element = !fullViewport && geometry.crop ? geometry.element : undefined;
    // The frame starts at the element's sub-pixel offset, so the inward crop of the preview has
    // the same pixel edges as the inward crop of the source.
    const frameBox = element ? {
      x: (element.x * geometry.pixelRatio - Math.floor(element.x * geometry.pixelRatio)) / geometry.pixelRatio,
      y: (element.y * geometry.pixelRatio - Math.floor(element.y * geometry.pixelRatio)) / geometry.pixelRatio,
      width: element.width,
      height: element.height,
    } : null;
    const shot = await this.options.capturePreviewAt(window, binding, frameBox
      ? {
          cssWidth: Math.ceil(frameBox.x + frameBox.width) + 1,
          cssHeight: Math.ceil(frameBox.y + frameBox.height) + 1,
          crop: "frame",
          pixelRatio: geometry.pixelRatio,
          frame: true,
          frameBox,
          structure,
          textRuns: true,
        }
      : !fullViewport && geometry.crop
      ? {
          cssWidth: geometry.crop.width / geometry.pixelRatio,
          cssHeight: geometry.crop.height / geometry.pixelRatio,
          crop: "viewport",
          pixelRatio: geometry.pixelRatio,
          frame: true,
          structure,
          textRuns: true,
        }
      : {
          cssWidth: geometry.cssWidth,
          cssHeight: geometry.cssHeight,
          crop: "viewport",
          pixelRatio: geometry.pixelRatio,
          structure,
          textRuns: true,
        });
    let previewPng = shot.png;
    // The source crop holds only the part of the element inside the viewport. Crop the preview frame
    // to the same part, so a tall or wide element compares only what the source shows.
    if (element && geometry.crop) {
      const pr = geometry.pixelRatio;
      const visible = {
        x: Math.max(0, geometry.crop.x / pr - element.x),
        y: Math.max(0, geometry.crop.y / pr - element.y),
        width: geometry.crop.width / pr,
        height: geometry.crop.height / pr,
      };
      if (visible.width < element.width - 1 || visible.height < element.height - 1) {
        const scale = shot.pixelRatio;
        previewPng = cropPng(shot.png, {
          x: visible.x * scale,
          y: visible.y * scale,
          width: visible.width * scale,
          height: visible.height * scale,
        });
        if (shot.textRuns) {
          shot.textRuns = shot.textRuns.flatMap((run) => {
            const left = Math.max(run.box.x, visible.x), top = Math.max(run.box.y, visible.y);
            const right = Math.min(run.box.x + run.box.width, visible.x + visible.width);
            const bottom = Math.min(run.box.y + run.box.height, visible.y + visible.height);
            return right > left && bottom > top ? [{
              ...run, box: { x: left - visible.x, y: top - visible.y, width: right - left, height: bottom - top },
            }] : [];
          });
        }
      }
    }
    return {
      ...alignPngPair(sourceBytes, previewPng, geometry.pixelRatio / shot.pixelRatio),
      ...(shot.structure ? { structure: shot.structure } : {}),
      ...(shot.textRuns ? { textRuns: shot.textRuns } : {}),
      ...(shot.textScanComplete !== undefined ? { textScanComplete: shot.textScanComplete } : {}),
    };
  }

  private async comparisonPreview(
    workspace: OpenPackWorkspace,
    componentId: string,
    profileId: string,
    stateId: string,
    evidenceId?: string,
  ) {
    const service = workspace.service;
    const snapshot = service.currentSnapshot();
    if (!snapshot.coveragePlan) return service.currentPreviewBinding(componentId, profileId);
    const fixture = evidenceId ? this.comparisonFixture(snapshot, componentId, evidenceId) : undefined;
    const closed = await service.closePreview(workspaceBinding(snapshot));
    await service.requestPreview(workspaceBinding(closed), componentId, profileId, stateId, fixture);
    // The preview reports ready after the isolated runtime renders, which is after the request returns.
    const deadline = Date.now() + 30_000;
    for (;;) {
      const binding = service.currentPreviewBinding(componentId, profileId, stateId);
      const status = service.currentSnapshot().preview.status;
      if (binding || status !== "initializing" || Date.now() > deadline) return binding;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  private async comparisonPatternPreview(
    workspace: OpenPackWorkspace,
    patternId: string,
    profileId: string,
    stateId: string,
    componentFixtures: Record<string, PackJsonValue>,
    hostComponentId: string,
  ) {
    const service = workspace.service;
    const snapshot = service.currentSnapshot();
    const closed = await service.closePreview(workspaceBinding(snapshot));
    await service.requestPatternPreview(
      workspaceBinding(closed),
      patternId,
      profileId,
      stateId,
      componentFixtures,
    );
    const deadline = Date.now() + 30_000;
    for (;;) {
      const binding = service.currentPatternPreviewBinding(patternId, profileId, stateId);
      const status = service.currentSnapshot().preview.status;
      if (binding || status !== "initializing" || Date.now() > deadline) return binding;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  private runPackComparisonInOrder<T>(
    window: ReferenceBrowserWindow,
    operation: () => Promise<T>,
  ): Promise<T> {
    const previous = this.packComparisonQueues.get(window) ?? Promise.resolve();
    const result = previous.then(operation, operation);
    const settled = result.then(() => undefined, () => undefined);
    this.packComparisonQueues.set(window, settled);
    void settled.then(() => {
      if (this.packComparisonQueues.get(window) === settled) {
        this.packComparisonQueues.delete(window);
      }
    });
    return result;
  }

  private fencePackChatAdmission(
    window: ReferenceBrowserWindow,
    workspaceId: string,
    ...settlements: Array<Promise<void> | undefined>
  ): void {
    const previous = this.packChatAdmissionFences.get(window)?.get(workspaceId);
    const fence = Promise.all([
      previous,
      ...settlements,
    ].filter(Boolean) as Promise<void>[]).then(() => undefined);
    let fences = this.packChatAdmissionFences.get(window);
    if (!fences) {
      fences = new Map();
      this.packChatAdmissionFences.set(window, fences);
    }
    fences.set(workspaceId, fence);
  }

  private async waitForPackChatAdmission(
    window: ReferenceBrowserWindow,
    workspaceId: string,
  ): Promise<void> {
    const fences = this.packChatAdmissionFences.get(window);
    const fence = fences?.get(workspaceId);
    if (!fence) return;
    await fence;
    if (fences?.get(workspaceId) === fence) fences.delete(workspaceId);
  }
  /**
   * Fills the component's capture fixture with the text and icons of the compared capture. Returns
   * undefined when the component has no capture fixture, so the preview uses its first test fixture.
   */
  private comparisonFixture(snapshot: PackWorkspaceSnapshotV1, componentId: string, evidenceId: string): unknown {
    const component = snapshot.candidate?.output.components.find((item) => item.componentId === componentId);
    const fixture = component ? captureFixtureFor(component.testFixtures, evidenceId) : null;
    if (!component || !fixture) return undefined;
    const content = this.capturedContent.get(evidenceId) ?? null;
    const resolved = resolveCaptureTokens(fixture.values, content);
    if (resolved.tokens && !content) {
      throw new Error(`The captured text of ${evidenceId} is not available in this app session. ` +
        "Capture the element again, then compare the new evidence.");
    }
    if (resolved.unresolved.length) {
      throw new Error(`The capture fixture "${fixture.fixtureId}" uses tokens that ${evidenceId} does not have: ` +
        `${resolved.unresolved.join(", ")}.`);
    }
    try {
      validatePackLocalValue(component.fixtureSchema, resolved.value);
    } catch (error) {
      throw new Error(`The capture fixture "${fixture.fixtureId}" filled with the captured text does not match ` +
        `fixtureSchema: ${error instanceof Error ? error.message : String(error)} Raise maxLength or widen the schema.`);
    }
    return resolved.value;
  }

  private patternComparisonFixture(
    snapshot: PackWorkspaceSnapshotV1,
    componentId: string,
    pageEvidenceId: string,
    profileId: string,
    componentStateId: string | null,
    variantId: string | null = null,
  ): unknown {
    const component = snapshot.candidate?.output.components.find((item) =>
      item.componentId === componentId);
    if (!component) return undefined;
    const pageVariantFixture = variantId && component.testFixtures.find((fixture) =>
      fixture.fixtureId === `capture-${pageEvidenceId}-${variantId}`);
    if (pageVariantFixture) {
      return this.resolveComparisonFixture(component, pageVariantFixture, pageEvidenceId);
    }
    const componentEvidenceIds = component.evidenceIds.filter((evidenceId) =>
      evidenceId !== pageEvidenceId &&
      snapshot.selectedEvidence.some((receipt) =>
        receipt.evidenceId === evidenceId &&
        receipt.renderProfile?.profileId === profileId &&
        receipt.provenance && "captureContext" in receipt.provenance &&
        (!receipt.provenance.captureContext?.stateId || !componentStateId ||
          receipt.provenance.captureContext.stateId === componentStateId)));
    if (variantId) {
      for (const evidenceId of componentEvidenceIds) {
        const fixture = component.testFixtures.find((item) =>
          item.fixtureId === `capture-${evidenceId}-${variantId}`);
        if (fixture) return this.resolveComparisonFixture(component, fixture, evidenceId);
      }
    }
    const variantFixtureIds = variantId
      ? [
        `capture-${variantId}`,
        `capture-${componentId}-${variantId}`,
        variantId,
      ]
      : [];
    const variantFixture = variantFixtureIds
      .map((fixtureId) => component.testFixtures.find((fixture) => fixture.fixtureId === fixtureId))
      .find(Boolean);
    if (variantFixture) {
      return this.resolveComparisonFixture(component, variantFixture, pageEvidenceId);
    }
    const pageFixture = component.testFixtures.find((fixture) =>
      fixture.fixtureId === `capture-${pageEvidenceId}`);
    if (pageFixture) {
      return this.resolveComparisonFixture(component, pageFixture, pageEvidenceId);
    }
    for (const evidenceId of componentEvidenceIds) {
      const fixture = component.testFixtures.find((item) =>
        item.fixtureId === `capture-${evidenceId}`);
      if (fixture) return this.resolveComparisonFixture(component, fixture, evidenceId);
    }
    const generic = component.testFixtures.find((fixture) => fixture.fixtureId === "capture");
    if (generic) {
      const tokens = resolveCaptureTokens(generic.values, null);
      if (tokens.tokens) {
        throw new Error(
          `The ${componentId} component uses generic capture tokens. ` +
          `Add a capture-${componentEvidenceIds[0] ?? "component-evidence-id"} fixture backed by ` +
          "this component's own capture before comparing the page.",
        );
      }
      return generic.values;
    }
    const fallback = component.testFixtures[0];
    if (!fallback) return undefined;
    const tokens = resolveCaptureTokens(fallback.values, null);
    if (tokens.tokens) {
      throw new Error(
        `The ${componentId} component's fallback fixture contains capture tokens. ` +
        "Add a capture fixture for this component's own reviewed evidence before comparing the page.",
      );
    }
    validatePackLocalValue(component.fixtureSchema, fallback.values);
    return fallback.values;
  }

  private resolveComparisonFixture(
    component: PackComponentV1,
    fixture: { fixtureId: string; values: unknown },
    evidenceId: string,
  ): unknown {
    const content = this.capturedContent.get(evidenceId) ?? null;
    const resolved = resolveCaptureTokens(fixture.values, content);
    if (resolved.tokens && !content) {
      throw new Error(
        `The captured text of ${evidenceId} is not available in this app session. ` +
        "Capture the element again, then compare the page.",
      );
    }
    if (resolved.unresolved.length) {
      throw new Error(
        `The capture fixture "${fixture.fixtureId}" uses tokens that ${evidenceId} does not have: ` +
        `${resolved.unresolved.join(", ")}.`,
      );
    }
    validatePackLocalValue(component.fixtureSchema, resolved.value);
    return resolved.value;
  }

  /**
   * The captured text boxes in image pixels and the text runs to check (PACK-51). Null when the
   * capture's text is not available in this app session or the preview did not report its text.
   */
  private textCheckInputs(
    receipt: PackEvidenceReceiptV1, previewRuns: TextRun[] | undefined, previewScanComplete?: boolean,
  ) {
    const content = this.capturedContent.get(receipt.evidenceId);
    const geometry = receipt.captureGeometry;
    if (!content || !geometry || !previewRuns) return null;
    const boxes = captureTextBoxes(content, geometry);
    if (!boxes) return null;
    const sourceRuns = content.texts.filter((item) => !item.masked && item.text.trim());
    const completeStyle = (style: TextRun["style"]) => Boolean(style &&
      style.fontFamily && style.fontSize && style.fontWeight && style.color && style.lineHeight);
    const differences = compareTextRuns(
      content.texts.map((item) => ({ text: item.text, box: item.box, style: item.style, masked: item.masked })),
      previewRuns,
    ).filter((item) => (item.property !== "missing" || previewScanComplete !== false) &&
      (item.property !== "extra" || content.textScanComplete !== false));
    return {
      boxes,
      complete: content.textScanComplete === true && previewScanComplete === true &&
        sourceRuns.length > 0 && sourceRuns.every((item) => completeStyle(item.style)) &&
        previewRuns.every((item) => completeStyle(item.style)),
      differences,
    };
  }

  private async scanCaptureMasksSafely(window: ReferenceBrowserWindow): Promise<CaptureMaskScan | null> {
    if (!this.options.scanCaptureMasks) return null;
    try {
      return await this.options.scanCaptureMasks(window);
    } catch {
      return {
        address: "",
        viewport: { width: 0, height: 0 },
        scroll: { x: 0, y: 0 },
        framesChecked: 0,
        candidates: [],
        failure: "The page could not be checked for sensitive content.",
      };
    }
  }

  private splitPairedStructurePayloads(structure?: PairedComponentStructure | null): {
    domText: string;
    domBytes: Uint8Array;
    stylesText: string;
    stylesBytes: Uint8Array;
  } | null {
    if (!structure || structure.status !== "paired" || !structure.data) return null;
    if (pairedComponentStructureDataGap(structure.data)) return null;
    const projection = structure.data.projection === "viewport-layout"
      ? { projection: structure.data.projection } : {};
    const domPayload = {
      schemaVersion: 1,
      ...projection,
      selector: structure.data.selector ?? null,
      nodes: structure.data.nodes ?? [],
      ...(structure.data.frame ? { frame: structure.data.frame } : {}),
    };
    const stylesPayload = {
      schemaVersion: 1,
      ...projection,
      selector: structure.data.selector ?? null,
      styles: structure.data.styles ?? [],
      ...(structure.data.frame ? { frame: structure.data.frame } : {}),
    };
    const domText = JSON.stringify(domPayload, null, 2);
    const stylesText = JSON.stringify(stylesPayload, null, 2);
    const encoder = new TextEncoder();
    const domBytes = encoder.encode(domText);
    const stylesBytes = encoder.encode(stylesText);
    if (domBytes.byteLength > packLimitsV1.textBytes || stylesBytes.byteLength > packLimitsV1.textBytes) {
      return null;
    }
    return { domText, domBytes, stylesText, stylesBytes };
  }

  private findReviewedCapture(
    workspace: OpenPackWorkspace,
    capture: PackBrowserCapturePreviewV1,
    masking: CaptureMasking,
    geometry: NonNullable<PackEvidenceReceiptV1["captureGeometry"]>,
    pairedPayloads: NonNullable<ReturnType<PackCreatorWorkspaceService["splitPairedStructurePayloads"]>>,
    siteBuildId: string | null | undefined,
    identityRead: PackCaptureResponseRead | undefined,
  ): PackEvidenceReceiptV1 | undefined {
    const provenance = capture.provenance;
    const context = provenance.kind === "public-web" ? provenance.captureContext : undefined;
    if (provenance.kind !== "public-web" || !context ||
        identityRead?.reason === "owner-or-tab-changed" || identityRead?.reason === "route-changed") return;
    const snapshot = workspace.service.currentSnapshot();
    const profile = snapshot.brief.requestedCompatibility.renderProfiles
      .find((item) => item.profileId === capture.profileId);
    const productBuild = sanitizeSiteBuildId(siteBuildId);
    const responseIdentity = (tuple: PackCaptureTuple | null | undefined) =>
      tuple && !captureIdentityTupleReason(tuple) ? [tuple.documentUrl, tuple.documentHash, tuple.resources] : null;
    const observedIdentity = identityRead?.reason ? null : responseIdentity(identityRead?.tuple);
    if (!productBuild && !observedIdentity) return;
    const imageHash = masking.bytes ? sha256(masking.bytes) : capture.sha256;
    const domHash = sha256(pairedPayloads.domBytes);
    const stylesHash = sha256(pairedPayloads.stylesBytes);
    return snapshot.selectedEvidence.find((receipt) => {
      const prior = receipt.provenance;
      const priorContext = prior?.kind === "public-web" ? prior.captureContext : undefined;
      if (receipt.representation !== "screenshot" || receipt.review !== "reviewed" ||
          receipt.sha256 !== imageHash || receipt.sourceId !== capture.referenceId ||
          receipt.productBuild !== (productBuild ?? "Product build not recorded.") ||
          !isDeepStrictEqual(receipt.renderProfile, profile) ||
          !isDeepStrictEqual(receipt.captureGeometry, geometry) ||
          receipt.autoMask?.status !== "masked" ||
          !isDeepStrictEqual(receipt.autoMask.masks, masking.autoMask.masks) ||
          prior?.kind !== "public-web" || !priorContext || prior.url !== provenance.url ||
          prior.workspaceId !== provenance.workspaceId || prior.workspaceGeneration !== provenance.workspaceGeneration ||
          prior.browserId !== provenance.browserId || prior.browserOwnerGeneration !== provenance.browserOwnerGeneration ||
          prior.navigationGeneration !== provenance.navigationGeneration ||
          priorContext.referenceId !== context.referenceId || priorContext.surfaceId !== context.surfaceId ||
          priorContext.targetId !== context.targetId || priorContext.profileId !== context.profileId ||
          (priorContext.stateId ?? "default") !== (context.stateId ?? "default")) return false;
      const tuple = snapshot.captureSession?.tuples.find((item) => item.groupId === receipt.groupId);
      if (tuple?.obsolete || !isDeepStrictEqual(responseIdentity(tuple), observedIdentity)) return false;
      const group = componentCaptureGroup(snapshot.selectedEvidence, receipt);
      return Boolean(group && group[1]!.sha256 === domHash && group[2]!.sha256 === stylesHash &&
        group.every((item) => {
          const content = workspace.evidenceStore.peek(item);
          content?.bytes.fill(0);
          content?.licenseBytes?.fill(0);
          return Boolean(content);
        }));
    });
  }

  private synthesizeDraftEvidence(
    window: ReferenceBrowserWindow,
    capture: PackBrowserCapturePreviewV1,
    masking: CaptureMasking,
    geometry: NonNullable<PackEvidenceReceiptV1["captureGeometry"]>,
    pairedPayloads: ReturnType<PackCreatorWorkspaceService["splitPairedStructurePayloads"]>,
    siteBuildId: string | null | undefined,
    identityRead?: PackCaptureResponseRead,
  ): PackEvidenceReviewItemV1 {
    const workspace = this.requireWorkspace(window);
    const snapshot = workspace.service.currentSnapshot();
    const evidenceId = `evidence-${capture.captureId.slice("capture-".length)}`;
    const bytes = masking.bytes ?? capture.bytes;
    if (capture.provenance.kind === "accepted-pack") {
      throw new Error("An accepted Pack receipt cannot create browser evidence.");
    }
    const productBuild = sanitizeSiteBuildId(siteBuildId) ?? "Product build not recorded.";
    const locator = capture.provenance.kind === "public-web"
      ? { kind: "public-url" as const, value: referenceLocatorUrl(capture.provenance.url) }
      : { kind: "opaque" as const, value: `synthetic-fixture:${capture.provenance.fixtureId}` };
    const renderProfile = snapshot.brief.requestedCompatibility.renderProfiles
      .find((profile) => profile.profileId === capture.profileId) ?? null;
    const receipt = packEvidenceReceiptSchemaV1.parse({
      schemaVersion: 1,
      evidenceId,
      sourceId: capture.referenceId,
      assetId: null,
      ...(pairedPayloads || this.options.bindCaptureResponseIdentity ? { groupId: evidenceId } : {}),
      representation: "screenshot",
      filePath: `references/${evidenceId}.png`,
      byteCount: bytes.byteLength,
      sha256: masking.bytes ? sha256(bytes) : capture.sha256,
      sourceRevision: snapshot.revision,
      captureRevision: capture.provenance.navigationGeneration,
      locator,
      capturedAt: capture.capturedAt,
      productBuild,
      renderProfile,
      redaction: "not-required",
      review: masking.autoMask.status === "masked" ? "auto-masked" : "pending",
      supplyPurposes: ["local-review"],
      provenance: capture.provenance,
      autoMask: masking.autoMask,
      captureGeometry: geometry,
    });
    const groupReceipts: Array<{
      receipt: PackEvidenceReceiptV1;
      bytes: Uint8Array;
      mimeType: string;
    }> = [{ receipt, bytes, mimeType: "image/png" }];
    if (pairedPayloads) {
      for (const [representation, payloadBytes] of [
        ["dom", pairedPayloads.domBytes],
        ["styles", pairedPayloads.stylesBytes],
      ] as const) {
        const textId = `evidence-${randomUUID()}`;
        groupReceipts.push({
          receipt: packEvidenceReceiptSchemaV1.parse({
            schemaVersion: 1,
            evidenceId: textId,
            sourceId: capture.referenceId,
            assetId: null,
            groupId: evidenceId,
            representation,
            filePath: `references/${textId}.${representation}.json`,
            byteCount: payloadBytes.byteLength,
            sha256: sha256(payloadBytes),
            sourceRevision: snapshot.revision,
            captureRevision: capture.provenance.navigationGeneration,
            locator,
            capturedAt: capture.capturedAt,
            productBuild,
            renderProfile,
            redaction: "reviewed",
            review: "pending",
            supplyPurposes: ["local-review"],
            provenance: capture.provenance,
          }),
          bytes: payloadBytes,
          mimeType: "application/json",
        });
      }
    }
    workspace.service.preflightCaptureGroup(
      groupReceipts.map((item) => item.receipt),
      capture.provenance.kind === "public-web" && this.options.bindCaptureResponseIdentity
        ? {
          groupId: evidenceId,
          tuple: identityRead?.tuple ?? null,
          url: capture.provenance.url,
          reason: identityRead ? identityRead.reason : "observation-unavailable",
        }
        : undefined,
    );
    for (const item of groupReceipts) {
      workspace.evidenceStore.register(item.receipt, {
        bytes: new Uint8Array(item.bytes),
        mimeType: item.mimeType,
      });
    }
    workspace.service.attachDraftEvidenceGroup(groupReceipts, workspaceBinding(snapshot));
    if (capture.provenance.kind === "public-web" && this.options.bindCaptureResponseIdentity) {
      workspace.service.recordCaptureIdentity(evidenceId, identityRead?.tuple ?? null, capture.provenance.url,
        identityRead ? identityRead.reason : "observation-unavailable");
    }
    this.markEarlierCaptureChoicesStale(window, capture);
    const selected = workspace.evidenceStore.reviewItems(
      workspace.service.currentSnapshot().selectedEvidence.map((item) => item.evidenceId),
    ).find((item) => item.receipt.evidenceId === evidenceId);
    if (!selected) throw new Error("Captured Pack evidence could not be selected.");
    this.clearAgentCapturePreview(window, capture);
    return selected;
  }

  private clearAgentCapturePreview(window: ReferenceBrowserWindow, capture: PackBrowserCapturePreviewV1): void {
    const previews = this.pendingBrowserCaptures.get(window);
    const pending = previews?.get(capture.captureId);
    pending?.capture.bytes.fill(0);
    previews?.delete(capture.captureId);
    if (previews?.size === 0) this.pendingBrowserCaptures.delete(window);
    capture.bytes.fill(0);
  }


  canvasTools(window: ReferenceBrowserWindow): Tool[] {
    const initialOwner = this.options.browserOwners.getBrowserBinding(window);
    const ownerGeneration = initialOwner?.ownerGeneration ?? -1;
    const ownerKey = initialOwner
      ? initialOwner.kind === "pack-intake"
        ? `intake:${initialOwner.intakeId}`
        : initialOwner.kind === "pack-workspace"
          ? `workspace:${initialOwner.workspaceId}`
          : "library"
      : null;
    const assertOwner = () => {
      const current = this.options.browserOwners.getBrowserBinding(window);
      const currentKey = current
        ? current.kind === "pack-intake"
          ? `intake:${current.intakeId}`
          : current.kind === "pack-workspace"
            ? `workspace:${current.workspaceId}`
            : "library"
        : null;
      if (!ownerKey || currentKey !== ownerKey ||
          current?.ownerGeneration !== ownerGeneration) {
        throw new Error("The Pack canvas owner changed.");
      }

      return current!;
    };
    const read = async (raw: unknown = {}) => {
      assertOwner();
      const input = z.strictObject({
        expectedRevision: z.number().int().nonnegative().optional(),
        sections: z.array(z.enum(["brief", "references", "coveragePlan", "coverage", "evidence", "assets", "discoveredInventory", "scope"])).max(8).optional(),
        brief: z.boolean().optional(),
        references: z.boolean().optional(),
        coveragePlan: z.boolean().optional(),
        coverage: z.boolean().optional(),
        evidence: z.boolean().optional(),
        assets: z.boolean().optional(),
        discoveredInventory: z.boolean().optional(),
        scope: z.boolean().optional(),
        recordIds: z.array(packIdSchema).max(128).optional(),
        full: z.boolean().optional(),
      }).parse(raw);
      const requestedSections = new Set(input.sections ?? []);
      for (const name of [
        "brief", "references", "coveragePlan", "coverage", "evidence",
        "assets", "discoveredInventory", "scope",
      ] as const) {
        if (input[name] === true) requestedSections.add(name);
      }
      if (requestedSections.size) input.sections = [...requestedSections];
      const intake = this.currentPackIntake(window);
      const intakeState = intake ? {
        canvasType: "pack-intake",
        canvasId: intake.intakeId,
        revision: intake.revision,
        state: {
          ...intake.scope,
          discoveredInventory: await this.options.getDiscoveredInventory?.(
            window, undefined, `intake:${intake.intakeId}`) ?? null,
        },
        ...(this.activePackIntakeRequests.get(window)?.requestedDownload ? {
          iconDownload: "queued",
          nextStep: queuedIconDownloadNextStep,
        } : {}),
      } : null;
      if (intakeState) {
        if (input.expectedRevision !== undefined && input.expectedRevision !== intakeState.revision) {
          return { status: "stale-revision", currentRevision: intakeState.revision, read: "Use canvas_get_state with full: true." };
        }
        if (!input.full && (input.sections || input.recordIds)) {
          return {
            canvasType: intakeState.canvasType,
            canvasId: intakeState.canvasId,
            revision: intakeState.revision,
            state: Object.fromEntries(Object.entries(intakeState.state).filter(([name]) =>
              input.sections?.includes(name as never) || input.sections?.includes("scope"))),
          };
        }
        return intakeState;
      }
      if (intake) return {
        canvasType: "pack-intake",
        canvasId: intake.intakeId,
        revision: intake.revision,
        state: {
          ...intake.scope,
          discoveredInventory: await this.options.getDiscoveredInventory?.(
            window, undefined, `intake:${intake.intakeId}`) ?? null,
        },
        ...(this.activePackIntakeRequests.get(window)?.requestedDownload ? {
          iconDownload: "queued",
          nextStep: queuedIconDownloadNextStep,
        } : {}),
      };
      const workspace = this.currentPackChatWorkspace(window);
      if (!workspace) throw new Error("The Pack Canvas is unavailable.");
      if (workspace.kind === "icons") {
        const snapshot = this.requireIconPackChatSnapshot(window, workspace,
          packChatBinding(workspace.service.currentSnapshot(window)!));
        const state = {
          canvasType: "pack-icons",
          canvasId: snapshot.workspaceId,
          revision: snapshot.revision,
          fullState: {
            brief: snapshot.brief,
            references: snapshot.references,
            discoveredInventory: snapshot.discoveredInventory ?? null,
            assets: snapshot.assets.map(({ assetId, name, selected }) => ({ assetId, name, selected })),
          },
        };
        if (input.expectedRevision !== undefined && input.expectedRevision !== state.revision) {
          return { status: "stale-revision", currentRevision: state.revision, read: "Use canvas_get_state with full: true." };
        }
        const full = state.fullState;
        return {
          canvasType: state.canvasType,
          canvasId: state.canvasId,
          revision: state.revision,
          state: input.full || (!input.sections && !input.recordIds)
            ? full
            : Object.fromEntries(Object.entries(full).filter(([name]) => input.sections?.includes(name as never))
                .map(([name, value]) => [name, name === "assets" && input.recordIds
                  ? (value as Array<{ assetId: string }>).filter((item) => input.recordIds!.includes(item.assetId as never))
                  : value])),
        };
      }
      const snapshot = workspace.workspace.service.currentSnapshot();
      if (input.expectedRevision !== undefined && input.expectedRevision !== snapshot.revision) {
        return { status: "stale-revision", currentRevision: snapshot.revision, read: "Use canvas_get_state with full: true." };
      }
      const allowed = new Set(modelEvidence(snapshot).map((receipt) => receipt.evidenceId));
      const coverage = componentPackCoverage(snapshot);
      const fullState = {
        brief: snapshot.brief,
        references: await this.options.store.listReferences(snapshot.workspaceId),
        coveragePlan: modelCoveragePlan(snapshot.coveragePlan, allowed),
        coverage: { ...coverage, fidelityWarnings: coverage.fidelityWarnings.filter((warning) => allowed.has(warning.evidenceId)) },
        evidence: snapshot.selectedEvidence.filter((receipt) => allowed.has(receipt.evidenceId))
          .map(({ evidenceId, review, renderProfile }) => ({
          evidenceId, review, profileId: renderProfile?.profileId ?? null,
        })),
      };
      return {
        canvasType: "pack-components",
        canvasId: snapshot.workspaceId,
        revision: snapshot.revision,
        state: input.full || (!input.sections && !input.recordIds)
          ? fullState
          : Object.fromEntries(Object.entries(fullState).filter(([name]) => input.sections?.includes(name as never))
              .map(([name, value]) => [name, name === "evidence" && input.recordIds
                ? (value as Array<{ evidenceId: string }>).filter((item) => input.recordIds!.includes(item.evidenceId as never))
                : name === "references" && input.recordIds
                  ? (value as Array<{ referenceId: string }>).filter((item) => input.recordIds!.includes(item.referenceId))
                  : value])),
      };
    };
    const capabilities = () => {
      const state = this.currentPackIntake(window) ? "pack-intake"
        : this.currentPackChatWorkspace(window)?.kind === "icons" ? "pack-icons" : "pack-components";
      const actions = state === "pack-intake"
        ? ["set-scope"]
        : state === "pack-icons"
          ? ["update-brief", "select-icons", "set-source", "acquire-icons"]
          : ["set-coverage-plan", "add-reference", "remove-reference", "capture", "validate", "build", "accept"];
      const objectSchema = (properties: Record<string, unknown>, required: string[]) => ({
        type: "object",
        properties,
        required,
        additionalProperties: false,
      });
      const inputSchemas: Record<string, Record<string, unknown>> = {
        "set-scope": objectSchema({
          kind: { type: "string", enum: ["components", "icons"] },
          productName: { type: "string" },
          surfaces: { type: "array", items: { type: "string" } },
          references: { type: "array", items: { type: "string", format: "uri" } },
          version: { type: "string" },
          intendedContents: { type: "string" },
        }, ["productName", "surfaces", "references"]),
        "update-brief": objectSchema({
          version: { type: "string" },
          intendedContents: { type: "string" },
          references: { type: "array", items: { type: "string", format: "uri" } },
          sourceLabel: { type: "string" },
        }, ["version", "intendedContents", "references", "sourceLabel"]),
        "select-icons": objectSchema({
          assetIds: { type: "array", items: { type: "string" }, minItems: 1 },
        }, ["assetIds"]),
        "set-source": objectSchema({ sourceLabel: { type: "string" } }, ["sourceLabel"]),
        "set-coverage-plan": objectSchema({ plan: z.toJSONSchema(packCoveragePlanSchemaV1) }, ["plan"]),
        "add-reference": objectSchema({ url: { type: "string", format: "uri" } }, ["url"]),
        "remove-reference": objectSchema({ referenceId: { type: "string" } }, ["referenceId"]),
        "acquire-icons": objectSchema({
          sourceLabel: { type: "string" },
          pageUrl: { type: "string", format: "uri" },
          inventoryHash: { type: "string", pattern: "^[a-f0-9]{64}$" },
          expectedCount: { type: "integer", minimum: 1 },
        }, ["sourceLabel", "pageUrl", "inventoryHash", "expectedCount"]),
        capture: objectSchema({
          referenceId: { type: "string" },
          surfaceId: { type: "string" },
          profileId: { type: "string" },
          stateDescription: { type: "string" },
        }, ["referenceId", "surfaceId", "profileId", "stateDescription"]),
        validate: objectSchema({}, []),
        build: objectSchema({}, []),
        accept: objectSchema({}, []),
      };
      return {
        schemaVersion: state === "pack-intake" ? 1 : state === "pack-icons" ? 2 : 3,
        canvasType: state,
        actions: actions.map((name) => ({
          name,
          inputSchema: inputSchemas[name] ?? objectSchema({}, []),
          approvalRequired: /^(acquire|capture|validate|build|accept)/u.test(name),
        })),
      };
    };
    const invoke = async (raw: unknown) => {
      const request = z.strictObject({
        action: z.string().min(1).max(64),
        input: z.record(z.string(), z.unknown()),
        expectedRevision: z.number().int().nonnegative(),
      }).parse(raw);
      assertOwner();
      const actionNames = capabilities().actions.map((action) => action.name);
      if (!actionNames.includes(request.action)) {
        throw new Error("Unknown Pack Canvas action.");
      }
      if (/^(acquire|capture|validate|build|accept)/u.test(request.action)) {
        const current = await read();
        if (request.expectedRevision !== current.revision) {
          throw new Error(`The Pack Canvas revision is stale. Current revision: ${current.revision}. ` +
            "Use canvas_get_state with the named sections or record IDs you need.");
        }
        const schemas: Record<string, z.ZodType> = {
          "acquire-icons": z.strictObject({
            sourceLabel: packTextSchema,
            pageUrl: z.string().url(),
            inventoryHash: z.string().regex(/^[a-f0-9]{64}$/u),
            expectedCount: z.number().int().positive(),
          }),
          capture: z.strictObject({
            referenceId: packIdSchema,
            surfaceId: packIdSchema,
            profileId: packIdSchema,
            stateDescription: packTextSchema,
          }),
          validate: z.strictObject({}),
          build: z.strictObject({}),
          accept: z.strictObject({}),
        };
        schemas[request.action]?.parse(request.input);
        return JSON.stringify({
          status: "approval-required",
          action: request.action,
          expectedRevision: request.expectedRevision,
          input: request.input,
          ...(request.action === "capture" && this.activePackChatRequests.get(window)?.workspace.kind === "component"
            ? {
                nextStep: this.activePackChatRequests.get(window)?.mode === "autopilot"
                  ? "Autopilot does not wait for this action. Call pack_capture_evidence now with one of " +
                    "the Pack's surface IDs and one visible region's selector or current elementId to save " +
                    "paired evidence, then continue the coverage plan."
                  : "This capture waits for the author. To save masked evidence now without approval, " +
                    "call pack_capture_evidence with one of the Pack's surface IDs and one visible region's " +
                    "selector or current elementId.",
              }
            : {}),
          ...((request.action === "validate" || request.action === "build") &&
            capabilities().canvasType === "pack-components"
            ? {
                nextStep: "This action waits for the author. To build the isolated preview and run every " +
                  "comparison that has evidence, call pack_build with previewOnly: true now. Call pack_build " +
                  "without previewOnly for the final build when Coverage is ready.",
              }
            : {}),
        });
      }
      const intake = this.currentPackIntake(window);
      if (intake) {
        if (request.action !== "set-scope") throw new Error("Unknown Pack Canvas action.");
        if (request.expectedRevision !== intake.revision) {
          throw new Error(`The Pack Canvas revision is stale. Current revision: ${intake.revision}. ` +
            "Use canvas_get_state with the named sections you need.");
        }
        const parsed = packIntakeScopeSchemaV1.extend({
          kind: z.enum(["components", "icons"]).optional(),
        }).strict().parse(request.input);
        const { kind, ...scope } = parsed;
        await this.updatePackIntakeScopeForAgent(window, intake.intakeId, scope, kind);
        const handoff = await this.scheduleIntakeScopeHandoff(window);
        const current = this.requirePackIntake(window, intake.intakeId);
        return JSON.stringify({
          status: "applied",
          revision: current.revision,
          state: { revision: current.revision, ...request.input },
          changedFields: Object.keys(request.input),
          nextGap: null,
          ...(handoff ? { next: scopeHandoffMessage(this.packIntakes.get(window)?.kind) } : {}),
        });
      }
      const workspace = this.currentPackChatWorkspace(window);
      if (!workspace) throw new Error("The Pack Canvas is unavailable.");
      if (workspace.kind === "icons") {
        const snapshot = this.requireIconPackChatSnapshot(window, workspace,
          packChatBinding(workspace.service.currentSnapshot(window)!));
        if (request.expectedRevision !== snapshot.revision) {
          throw new Error(`The Pack Canvas revision is stale. Current revision: ${snapshot.revision}. ` +
            "Use canvas_get_state with the named sections or record IDs you need.");
        }
        if (request.action === "update-brief") {
          const input = z.strictObject({
            version: packVersionSchema,
            intendedContents: packTextSchema,
            references: z.array(z.string().url()).max(128),
            sourceLabel: z.string().trim().min(1).max(2048),
          }).parse(request.input);
          await workspace.service.updateBrief(window, {
            binding: iconWorkspaceBinding(snapshot),
            ...input,
          });
        } else if (request.action === "select-icons") {
          const input = z.strictObject({ assetIds: z.array(packIdSchema).min(1) }).parse(request.input);
          await workspace.service.selectAssets(window, {
            binding: iconWorkspaceBinding(snapshot),
            assetIds: input.assetIds,
          });
        } else if (request.action === "set-source") {
          const input = z.strictObject({ sourceLabel: packTextSchema }).parse(request.input);
          await workspace.service.updateBrief(window, {
            binding: iconWorkspaceBinding(snapshot),
            version: snapshot.brief.version,
            intendedContents: snapshot.brief.intendedContents,
            references: snapshot.references.map((item) => item.url),
            sourceLabel: input.sourceLabel,
          });
        } else {
          throw new Error("Unknown Pack Canvas action.");
        }
        this.refreshActivePackChatBinding(window, workspace);
      } else {
        const snapshot = workspace.workspace.service.currentSnapshot();
        if (request.expectedRevision !== snapshot.revision) {
          throw new Error(`The Pack Canvas revision is stale. Current revision: ${snapshot.revision}. ` +
            "Use canvas_get_state with the named sections or record IDs you need.");
        }
        if (request.action === "set-coverage-plan") {
          const { plan } = z.strictObject({ plan: packCoveragePlanSchemaV1 }).parse(request.input);
          await this.withActivePackToolWrite(window, async () => {
            const updated = workspace.workspace.service.updateCoveragePlan(plan, workspaceBinding(snapshot));
            const binding = workspaceBinding(updated);
            const assertCurrent = () => this.assertSaveOwnerCurrent(window, workspace.workspace, binding);
            if (updated.candidate) await workspace.workspace.service.saveDraft(binding, assertCurrent);
            else await workspace.workspace.service.saveBrief(binding, assertCurrent);
          });
        } else if (request.action === "add-reference") {
          const input = z.strictObject({ url: z.string().url() }).parse(request.input);
          const owner = this.options.browserOwners.getBinding(window);
          if (!owner) throw new Error("The Pack Canvas owner changed.");
          await this.saveReference(window, input.url, {
            workspaceId: owner.workspaceId,
            revision: owner.revision,
            ownerGeneration: owner.ownerGeneration,
          });
        } else if (request.action === "remove-reference") {
          const input = z.strictObject({ referenceId: packIdSchema }).parse(request.input);
          if (!snapshot.brief.sourceIds.includes(input.referenceId)) {
            throw new Error("The Pack reference is no longer in scope.");
          }
          workspace.workspace.service.updateBrief({
            ...snapshot.brief,
            sourceIds: snapshot.brief.sourceIds.filter((id: string) => id !== input.referenceId),
          }, workspaceBinding(snapshot));
          await workspace.workspace.service.saveBrief(
                  workspaceBinding(workspace.workspace.service.currentSnapshot()),
                  () => this.assertPackChatWorkspaceCurrent(window, workspace, workspaceBinding(snapshot)),
          );
        } else {
          throw new Error("Unknown Pack Canvas action.");
        }
        this.refreshActivePackChatBinding(window, workspace);
      }
      const after = await read() as { revision: number; state: Record<string, unknown> };
      const coverage = this.currentPackChatWorkspace(window)?.kind === "component"
        ? componentPackCoverage(this.requireWorkspace(window).service.currentSnapshot())
        : null;
      const current = this.currentPackChatWorkspace(window)?.kind === "component"
        ? this.requireWorkspace(window).service.currentSnapshot()
        : null;
      return JSON.stringify({
        status: "applied",
        revision: after.revision,
        state: {
          revision: after.revision,
          state: Object.fromEntries(Object.entries(request.input).map(([name, value]) =>
            [name === "plan" ? "coveragePlan" : name, value])),
        },
        changedFields: Object.keys(request.input),
        nextGap: current && coverage
          ? componentPackModelCoverageGap(current, coverage.gaps[0])
          : null,
        currentRepair: current
          ? this.componentPackCurrentRepair(window, current)
          : null,
      });
    };
    const tool = (name: string, description: string, handler: (args: unknown) => Promise<string>): Tool => ({
      name,
      description,
      parameters: {
        type: "object",
        properties: name === "canvas_invoke_action"
          ? {
              action: { type: "string" },
              input: { type: "object", additionalProperties: true },
              expectedRevision: { type: "integer", minimum: 0 },
            }
          : name === "canvas_get_state"
            ? {
                expectedRevision: { type: "integer", minimum: 0 },
                sections: { type: "array", items: { type: "string" } },
                brief: { type: "boolean", description: "Include the brief section." },
                references: { type: "boolean", description: "Include the references section." },
                coveragePlan: { type: "boolean", description: "Include the coveragePlan section." },
                coverage: { type: "boolean", description: "Include the coverage section." },
                evidence: { type: "boolean", description: "Include the evidence section." },
                assets: { type: "boolean", description: "Include the assets section." },
                discoveredInventory: { type: "boolean", description: "Include the discoveredInventory section." },
                scope: { type: "boolean", description: "Include the intake scope." },
                recordIds: { type: "array", items: { type: "string" } },
                full: { type: "boolean" },
              }
            : name === "canvas_list_capabilities"
              ? { knownSchemaVersion: { type: "integer" } }
              : {},
        required: name === "canvas_invoke_action"
          ? ["action", "input", "expectedRevision"] : [],
        additionalProperties: false,
      },
      skipPermission: true,
      handler: async (args) => {
        try {
          // Canvas writes run in order with captures and workspace writes, so two saves never overlap.
          if (name === "canvas_invoke_action") {
            if (this.isPlanModeRequestActive(window)) {
              throw new Error("Plan mode is active. Return a plan without executing Canvas actions.");
            }
            return await this.runWorkspaceToolInOrder(window, () => handler(args));
          }
          return await handler(args);
        } catch (error) {
          return {
            textResultForLlm: redactErrorText(error instanceof Error ? error.message : String(error)),
            resultType: "failure",
          };
        }
      },
    });
    return this.guardQueuedDownloadTools(window, [
      tool("canvas_list_capabilities", "List actions for the current Pack Canvas. Pass knownSchemaVersion to receive an unchanged marker.", async (raw) => {
        const { knownSchemaVersion } = z.strictObject({
          knownSchemaVersion: z.number().int().nonnegative().optional(),
        }).parse(raw);
        const current = capabilities();
        return JSON.stringify(knownSchemaVersion === current.schemaVersion
          ? { schemaVersion: current.schemaVersion, unchanged: true, canvasType: current.canvasType }
          : current);
      }),
      tool("canvas_get_state", "Read named Canvas sections or records. Use full: true for recovery.", async (raw) =>
        JSON.stringify(await read(raw))),
      tool("canvas_invoke_action", "Run one validated action on the current Pack Canvas.", invoke),
    ]);
  }

  private async updatePackIntakeScopeForAgent(
    window: ReferenceBrowserWindow,
    intakeId: string,
    scope: PackIntakeScopeV1,
    kind?: PackIntakeStateV1["kind"],
  ): Promise<void> {
    const current = this.requirePackIntake(window, intakeId);
    const nextKind = kind ?? current.kind;
    if (nextKind === current.kind && JSON.stringify(scope) === JSON.stringify(current.scope)) {
      return;
    }
    const updated = packIntakeStateSchemaV1.parse({
      ...current,
      kind: nextKind,
      revision: current.revision + 1,
      scope,
      confirmedScopeFields: [...new Set([
        ...(current.confirmedScopeFields ?? []),
        ...(nextKind === "icons"
          ? ["productName", "intendedContents", "references"]
          : ["productName", "surfaces"]),
      ])],
    });
    this.setPackIntake(window, updated);
    const active = this.activePackIntakeRequests.get(window);
    if (active) {
      active.stateRevision = updated.revision;
      active.review.revision = updated.revision;
      active.canvasToolUpdated = true;
    }
  }

  /**
   * Ends the setup turn once an icon or component scope is complete, so the Pack stage continues with
   * its own tools. A setup turn that already discovered an icon inventory, or called
   * `pack_download_icons`, has every tool it needs to finish, so main lets it finish.
   */
  private async scheduleIntakeScopeHandoff(window: ReferenceBrowserWindow): Promise<boolean> {
    const active = this.activePackIntakeRequests.get(window);
    const state = this.packIntakes.get(window);
    if (!active || !state || !this.intakeScopeReadyForHandoff(state) ||
        active.downloadCalled || active.requestedDownload) {
      return false;
    }
    if (state.kind === "icons") {
      const inventory = await this.options.getDiscoveredInventory?.(
        window,
        undefined,
        `intake:${state.intakeId}`,
      );
      if (inventory) return false;
    }
    active.scopeHandoff = true;
    active.controller.abort("scope-complete");
    return true;
  }

  private intakeScopeReadyForHandoff(state: PackIntakeStateV1): boolean {
    if (!state.scope.references.length || !this.packIntakeReadyForWorkspace(state)) return false;
    if (state.kind === "icons") {
      return Boolean(this.options.getIconCollections?.() && this.options.model.generateIconPackChatResponse);
    }
    return state.kind === "components" && Boolean(this.options.model.generatePackChatResponse);
  }

  private refreshActivePackChatBinding(
    window: ReferenceBrowserWindow,
    workspace: PackChatWorkspace,
  ): void {
    const active = this.activePackChatRequests.get(window);
    if (!active || !this.samePackChatWorkspace(active.workspace, workspace)) return;
    active.canvasToolUpdated = true;
    const current = workspace.kind === "icons"
      ? iconWorkspaceBinding(workspace.service.currentSnapshot(window)!)
      : workspaceBinding(workspace.workspace.service.currentSnapshot());
    active.review.binding = current;
    if (workspace.kind === "icons") {
      active.workspace = workspace;
    }
    this.publishActivePackChatRequest(window);
  }

  async saveReference(window: ReferenceBrowserWindow, address: string, expected: PackWorkspaceOwner): Promise<string> {
    const workspace = this.requireWorkspace(window);
    const owner = this.options.browserOwners.getBinding(window);
    if (!owner || owner.workspaceId !== workspace.service.currentSnapshot().workspaceId ||
        owner.workspaceId !== expected.workspaceId || owner.revision !== expected.revision ||
        owner.ownerGeneration !== expected.ownerGeneration) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.options.browserOwners.assertCurrent(owner);
    const referenceId = `reference-${randomUUID()}`;
    await workspace.service.saveReference(
      referenceId,
      address,
      workspaceBinding(workspace.service.currentSnapshot()),
      () => {
        if (this.requireWorkspace(window) !== workspace) throw new Error("The Pack workspace owner changed.");
        this.options.browserOwners.assertCurrent(owner);
      },
    );
    return referenceId;
  }

  private iconReferences(window: ReferenceBrowserWindow, workspaceId: string, revision: number) {
    if (this.openWorkspaces.has(window)) return null;
    const snapshot = this.options.getIconCollections?.()?.currentSnapshot(window);
    if (!snapshot) return null;
    if (snapshot.workspaceId !== workspaceId || snapshot.revision !== revision) {
      throw new Error("The Pack workspace owner changed.");
    }
    return snapshot.references;
  }

  async resolveReference(binding: PackWorkspaceBrowserOwnerBinding, referenceId: string): Promise<string> {
    const iconReferences = this.iconReferences(binding.window, binding.workspaceId, binding.revision);
    if (iconReferences) {
      this.options.browserOwners.assertCurrent(binding);
      const reference = iconReferences.find((item) => item.referenceId === referenceId);
      if (!reference) throw new Error("The Pack reference was not found.");
      return reference.url;
    }
    const workspace = this.requireWorkspace(binding.window);
    const snapshot = workspace.service.currentSnapshot();
    if (snapshot.workspaceId !== binding.workspaceId || snapshot.revision !== binding.revision) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.options.browserOwners.assertCurrent(binding);
    const address = await this.options.store.resolveReference(binding.workspaceId, referenceId);
    if (this.requireWorkspace(binding.window) !== workspace) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.options.browserOwners.assertCurrent(binding);
    if (!address) throw new Error("The Pack reference was not found.");
    return address;
  }

  async listReferences(window: ReferenceBrowserWindow, expected: PackWorkspaceOwner): Promise<Array<{ referenceId: string; url: string }>> {
    const iconReferences = this.iconReferences(window, expected.workspaceId, expected.revision);
    if (iconReferences) {
      const owner = this.options.browserOwners.getBinding(window);
      if (!owner || owner.workspaceId !== expected.workspaceId || owner.revision !== expected.revision ||
          owner.ownerGeneration !== expected.ownerGeneration) {
        throw new Error("The Pack workspace owner changed.");
      }
      this.options.browserOwners.assertCurrent(owner);
      return iconReferences.map(({ referenceId, url }) => ({ referenceId, url }));
    }
    const workspace = this.requireWorkspace(window);
    const owner = this.options.browserOwners.getBinding(window);
    if (!owner || owner.workspaceId !== workspace.service.currentSnapshot().workspaceId ||
        owner.workspaceId !== expected.workspaceId || owner.revision !== expected.revision ||
        owner.ownerGeneration !== expected.ownerGeneration) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.options.browserOwners.assertCurrent(owner);
    const references = await this.options.store.listReferences(owner.workspaceId);
    const sourceIds = new Set(workspace.service.currentSnapshot().brief.sourceIds);
    if (this.requireWorkspace(window) !== workspace) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.options.browserOwners.assertCurrent(owner);
    return references.filter((reference) => sourceIds.has(reference.referenceId));
  }

  handlePreviewLease(
    binding: PackPreviewBindingV1,
    mode: "sandboxed" | "split-sandboxed" | "non-sandboxed",
    preferenceRevision: number,
  ): void {
    const workspace = this.workspacesById.get(binding.workspaceId)?.workspace;
    workspace?.service.handlePreviewLease(binding, mode, preferenceRevision);
  }

  async listWorkspaces(): Promise<PackWorkspaceListItemV1[]> {
    const [workspaces, intakes] = await Promise.all([
      this.options.store.listWorkspaces(),
      this.listPackIntakes(),
    ]);
    return [...workspaces, ...intakes];
  }

  async listPackTaskOwners(): Promise<Array<{
    packId: string;
    packLabel: string;
    packKind?: "components" | "icons";
  }>> {
    const iconCollections = this.options.getIconCollections?.();
    const [workspaces, icons] = await Promise.all([
      this.listWorkspaces(),
      iconCollections?.listSummaries?.() ?? iconCollections?.list() ?? Promise.resolve([]),
    ]);
    const byId = new Map<string, { packId: string; packLabel: string; packKind?: "components" | "icons" }>();
    for (const item of workspaces) {
      byId.set(item.workspaceId, {
        packId: item.workspaceId,
        packLabel: item.name?.trim() || item.workspaceId,
        packKind: "components",
      });
    }
    for (const item of icons) {
      if (!byId.has(item.workspaceId)) {
        byId.set(item.workspaceId, {
          packId: item.workspaceId,
          packLabel: item.name?.trim() || item.workspaceId,
          packKind: "icons",
        });
      }
    }
    return [...byId.values()];
  }

  async listDirectorInventory(): Promise<DirectorPackInventory[]> {
    const iconCollections = this.options.getIconCollections?.();
    const [workspacesResult, iconsResult, acceptedResult] = await Promise.allSettled([
      this.listWorkspaces(),
      iconCollections?.listSummaries?.() ?? iconCollections?.list() ?? Promise.resolve([]),
      this.listAcceptedPacks(),
    ]);
    const workspaces = workspacesResult.status === "fulfilled" ? workspacesResult.value : [];
    const icons = iconsResult.status === "fulfilled" ? iconsResult.value : [];
    const accepted = acceptedResult.status === "fulfilled" ? acceptedResult.value : [];
    const result = new Map<string, DirectorPackInventory>();
    const activeChatsByOwnerId = new Map(
      [...this.activePackChatRequests.values()].map((active) => [
        active.review.binding.workspaceId,
        active,
      ]),
    );
    const activeChatOwnerIds = new Set(activeChatsByOwnerId.keys());
    const unavailable = [workspacesResult, iconsResult, acceptedResult]
      .filter((item): item is PromiseRejectedResult => item.status === "rejected")
      .map((item) => item.reason instanceof Error ? item.reason.message : String(item.reason));
    for (const item of workspaces) {
      if (item.kind === "invalid") {
        result.set(item.workspaceId, {
          ownerId: item.workspaceId,
          label: item.name ?? item.workspaceId,
          lifecycle: "draft",
          packKind: "components",
          revision: 0,
          state: "unknown",
          updatedAt: new Date(0).toISOString(),
          diagnostic: item.diagnostic,
        });
        continue;
      }
      if (item.kind === "intake") {
        result.set(item.workspaceId, {
          ownerId: item.workspaceId,
          label: item.name,
          lifecycle: "intake",
          revision: item.revision,
          state: activeChatOwnerIds.has(item.workspaceId) ? "running" : "idle",
          updatedAt: activeChatsByOwnerId.get(item.workspaceId)?.startedAt ?? new Date(0).toISOString(),
          ...(activeChatsByOwnerId.get(item.workspaceId)
            ? { statusMessage: "Pack agent working" }
            : {}),
        });
        continue;
      }
      const stored = await this.options.store.loadWorkspace(item.workspaceId).catch(() => null);
      const snapshot = stored?.snapshot;
      result.set(item.workspaceId, {
        ownerId: item.workspaceId,
        label: item.name,
        lifecycle: "draft",
        packKind: "components",
        revision: item.revision,
        state: activeChatOwnerIds.has(item.workspaceId) ||
          this.options.isDirectorPackBusy?.(item.workspaceId) ||
          snapshot?.request?.status === "generating" ||
          snapshot?.request?.status === "planning" ||
          snapshot?.creationTask?.status === "running"
          ? "running"
          : snapshot?.creationTask?.pauseReason
            ? "needs-you"
            : snapshot?.build?.status === "succeeded" ||
                snapshot?.request?.status === "completed"
              ? "completed"
              : snapshot?.request?.status === "blocked" ||
                  snapshot?.build?.status === "failed"
                ? "needs-you"
                : "idle",
        updatedAt: activeChatsByOwnerId.get(item.workspaceId)?.startedAt ??
          snapshot?.creationTask?.updatedAt ?? new Date(0).toISOString(),
        ...(activeChatsByOwnerId.get(item.workspaceId)
          ? { statusMessage: "Pack agent working" }
          : snapshot?.creationTask?.message ? { statusMessage: snapshot.creationTask.message } : {}),
        ...(item.candidate ? {
          candidateId: item.candidate.candidateId,
          candidateRevision: item.candidate.revision,
          version: item.candidate.version,
        } : {}),
      });
    }
    for (const item of icons) {
      if (item.status === "invalid") {
        if (!result.has(item.workspaceId)) result.set(item.workspaceId, {
          ownerId: item.workspaceId,
          label: item.name,
          lifecycle: "draft",
          packKind: "icons",
          revision: 0,
          state: "unknown",
          updatedAt: new Date(0).toISOString(),
          ...(item.diagnostic ? { diagnostic: item.diagnostic } : {}),
        });
        continue;
      }
      if (result.has(item.workspaceId)) continue;
      result.set(item.workspaceId, {
        ownerId: item.workspaceId,
        label: item.name,
        lifecycle: "draft",
        packKind: "icons",
        revision: item.revision,
        state: activeChatOwnerIds.has(item.workspaceId) ||
          this.options.isDirectorPackBusy?.(item.workspaceId) ||
          item.creationTaskStatus === "running"
          ? "running"
          : item.creationTaskStatus === "paused"
            ? "needs-you"
            : item.creationTaskStatus === "failed"
              ? "failed"
              : item.creationTaskStatus === "stopped"
                ? "interrupted"
                : item.creationTaskStatus === "completed" && (item.iconCount ?? 0) > 0
                  ? "completed"
                  : "idle",
        updatedAt: activeChatsByOwnerId.get(item.workspaceId)?.startedAt ??
          item.creationTaskUpdatedAt ?? new Date(0).toISOString(),
        ...(activeChatsByOwnerId.get(item.workspaceId)
          ? { statusMessage: "Pack agent working" }
          : item.creationTaskMessage ? { statusMessage: item.creationTaskMessage } : {}),
        iconCount: item.iconCount ?? 0,
        built: item.creationTaskStatus === "completed" && (item.iconCount ?? 0) > 0,
      });
    }
    for (const item of accepted) {
      if (result.has(item.packId)) continue;
      result.set(item.packId, {
        ownerId: item.packId,
        label: item.name ?? item.packId,
        lifecycle: "accepted",
        ...(item.kind ? { packKind: item.kind } : {}),
        revision: 0,
        state: "completed",
        updatedAt: item.acceptance.acceptedAt,
        version: item.version,
      });
    }
    if (unavailable.length) {
      result.set("pack-source:incomplete", {
        ownerId: "pack-source:incomplete",
        label: "Pack inventory",
        lifecycle: "draft",
        revision: 0,
        state: "unknown",
        updatedAt: new Date(0).toISOString(),
        diagnostic: unavailable.join(" "),
      });
    }
    return [...result.values()];
  }

  async listDirectorDecisions(window: ReferenceBrowserWindow): Promise<DirectorDecisionRecord[]> {
    const records: DirectorDecisionRecord[] = [];
    const seen = new Set<string>();
    const toState = (status: PackChoiceCardV1["status"]): DirectorDecisionState => {
      switch (status) {
        case "pending":
          return "pending";
        case "resolving":
          return "resolving";
        case "resolved":
          return "answered";
        case "stale":
          return "stale";
        case "superseded":
          return "cancelled";
      }
    };
    const toRecord = (
      card: PackChoiceCardV1,
      ownerId: string,
      ownerLabel: string,
      revision: number,
      timestamp: string,
    ): DirectorDecisionRecord => {
      const state = toState(card.status);
      const selected = card.selectedOptionId
        ? card.options.find((opt) => opt.optionId === card.selectedOptionId)
        : undefined;
      return {
        id: `pack-choice:${card.choiceId}`,
        sourceKind: "pack-choice",
        sourceId: card.choiceId,
        owner: {
          id: ownerId,
          kind: "pack",
          label: ownerLabel,
          routeKey: `pack:${ownerId}`,
        },
        question: card.question,
        reason: card.details.join(" "),
        actions: card.status === "pending"
          ? card.options.map((opt) => ({
              id: opt.optionId,
              label: opt.label,
              tone: opt.effect === "approve-change"
                ? "positive"
                : opt.effect === "skip"
                  ? "negative"
                  : "neutral",
            }))
          : [],
        state,
        revision,
        createdAt: timestamp,
        updatedAt: timestamp,
        actionable: card.status === "pending",
        ...(card.status === "resolved"
          ? { redactedOutcome: selected ? `Answered: ${selected.label}` : "Answered" }
          : card.status === "stale"
            ? { redactedOutcome: card.staleReason ?? "Stale" }
            : card.status === "superseded"
              ? { redactedOutcome: "Cancelled" }
              : {}),
        ...(card.selectedOptionId ? { selectedActionId: card.selectedOptionId } : {}),
      };
    };

    const intake = this.packIntakes.get(window);
    if (intake) {
      const ownerLabel = intake.scope.productName.trim() || "New Pack";
      for (const message of intake.messages) {
        if (!message.choice || seen.has(message.choice.choiceId)) continue;
        seen.add(message.choice.choiceId);
        records.push(toRecord(
          message.choice,
          intake.intakeId,
          ownerLabel,
          intake.revision,
          message.createdAt,
        ));
      }
    }

    const openWorkspace = this.openWorkspaces.get(window);
    const workspaceList = await this.listWorkspaces().catch(() => []);
    const iconList = await (this.options.getIconCollections?.()?.list() ?? Promise.resolve([])).catch(() => []);
    for (const item of workspaceList) {
      if (item.kind !== "draft") continue;
      const chatKind = iconList.some((icon) => icon.workspaceId === item.workspaceId)
        ? "icons"
        : "components";
      const chat = await this.options.store.loadChat(item.workspaceId, chatKind).catch(() => null);
      if (!chat) continue;
      for (const message of chat.messages) {
        if (!message.choice || seen.has(message.choice.choiceId)) continue;
        seen.add(message.choice.choiceId);
        const revision = message.choice.owner.kind === "pack-workspace"
          ? message.choice.owner.binding.expectedWorkspaceRevision
          : openWorkspace?.service.currentSnapshot().workspaceId === item.workspaceId
            ? openWorkspace.service.currentSnapshot().revision
            : item.revision;
        records.push(toRecord(
          message.choice,
          item.workspaceId,
          item.name,
          revision,
          message.createdAt,
        ));
      }
    }

    return records;
  }

  async resolveDirectorDecision(
    window: ReferenceBrowserWindow,
    request: {
      choiceId: string;
      ownerId: string;
      expectedRevision: number;
      actionId: string;
    },
  ): Promise<DirectorDecisionRecord> {
    const current = await this.listDirectorDecisions(window);
    const existing = current.find((item) => item.sourceId === request.choiceId);
    if (!existing) {
      throw new Error("The Pack choice was not found.");
    }
    if (existing.owner.id !== request.ownerId) {
      throw new Error("The Pack choice belongs to another Pack.");
    }
    if (existing.revision !== request.expectedRevision) {
      throw new Error("The Pack choice changed. Refresh and try again.");
    }
    if (!existing.actionable || existing.state !== "pending") {
      throw new Error(`The Pack choice is already ${existing.state}.`);
    }
    if (!existing.actions.some((action) => action.id === request.actionId)) {
      throw new Error("The selected action is not valid for this Pack choice.");
    }

    let card: PackChoiceCardV1 | undefined;
    const intake = this.packIntakes.get(window);
    if (intake?.intakeId === request.ownerId) {
      card = intake.messages.find((msg) => msg.choice?.choiceId === request.choiceId)?.choice;
    }
    if (!card) {
      const chat = await this.options.store.loadChat(request.ownerId, "components").catch(() => null)
        ?? await this.options.store.loadChat(request.ownerId, "icons").catch(() => null);
      card = chat?.messages.find((msg) => msg.choice?.choiceId === request.choiceId)?.choice;
    }
    if (!card) {
      throw new Error("The Pack choice is no longer available.");
    }

    const result = await this.resolvePackChoice(window, {
      choiceId: request.choiceId,
      optionId: request.actionId,
      contentHash: card.contentHash,
      owner: card.owner,
    });
    const updatedList = await this.listDirectorDecisions(window);
    const updated = updatedList.find((item) => item.sourceId === request.choiceId);
    if (updated) return updated;

    const fallbackMessages = result.kind === "pack-intake"
      ? result.state.messages
      : result.chat.messages;
    const updatedCard = fallbackMessages.find((msg) => msg.choice?.choiceId === request.choiceId)?.choice;
    const selectedLabel = updatedCard?.options.find((opt) => opt.optionId === request.actionId)?.label;
    return {
      ...existing,
      state: updatedCard?.status === "stale" ? "stale" : "answered",
      revision: existing.revision + 1,
      updatedAt: new Date().toISOString(),
      actions: [],
      actionable: false,
      selectedActionId: request.actionId,
      redactedOutcome: updatedCard?.status === "stale"
        ? (updatedCard.staleReason ?? "Stale")
        : (selectedLabel ? `Answered: ${selectedLabel}` : "Answered"),
    };
  }

  async resolvePackTaskOwner(packId: string): Promise<{
    packId: string;
    packLabel: string;
    packKind?: "components" | "icons";
  }> {
    const owners = await this.listPackTaskOwners();
    const match = owners.find((item) => item.packId === packId);
    if (!match) {
      throw new Error("This Pack is not available.");
    }
    return match;
  }

  async listConversations(window: ReferenceBrowserWindow): Promise<ConversationRecord[]> {
    const records: ConversationRecord[] = [];
    const library = this.packLibraryChatStates.get(window);
    if (library) {
      const active = [...library.messages].reverse().find((message) => message.status === "sending");
      const failed = [...library.messages].reverse().find((message) => message.status === "failed");
      if (active || failed) {
        records.push({
          id: "library:chat",
          kind: "parent",
          ownerType: "library",
          ownerId: "library",
          ownerLabel: "Library",
          parentChatId: "library:chat",
          sessionId: null,
          agentTaskId: null,
          recipientId: "library:chat",
          status: active ? "running" : "needs-you",
          label: active ? "Library chat is working" : "Library chat needs attention",
          updatedAt: (active ?? failed)!.createdAt,
          canvas: { type: "pack", instanceId: null },
        });
      }
    }
    const workspaces = await this.listWorkspaces();
    for (const item of workspaces) {
      if (item.kind !== "draft") continue;
      try {
        const chat = await this.options.store.loadChat(item.workspaceId, "components");
        const active = [...chat.messages].reverse().find((message) => message.status === "sending");
        const needsYou = [...chat.changeSets].reverse().find((change) => change.status === "proposed") ??
          [...chat.messages].reverse().find((message) => message.status === "failed");
        if (!active && !needsYou) continue;
        const source = active ?? needsYou;
        const updatedAt = source && "createdAt" in source
          ? source.createdAt
          : [...chat.messages].reverse().find((message) =>
            "requestId" in source! && message.requestId === source.requestId)?.createdAt ??
            chat.messages.at(-1)?.createdAt ?? new Date(0).toISOString();
        records.push({
          id: `pack:${item.workspaceId}`,
          kind: "agent-task",
          ownerType: "pack",
          ownerId: item.workspaceId,
          ownerLabel: item.name,
          parentChatId: "library:chat",
          sessionId: item.workspaceId,
          agentTaskId: item.workspaceId,
          recipientId: item.workspaceId,
          status: active ? "running" : "needs-you",
          label: active ? "Pack chat is working" : "Review the Pack change",
          updatedAt,
          canvas: {
            type: "pack",
            instanceId: item.workspaceId,
            packWorkspaceId: item.workspaceId,
          },
        });
      } catch {
        // Invalid or unavailable Pack sessions do not become inbox activity.
      }
    }
    return records.map(validateConversationRecord);
  }

  async listPackDependencies(query = ""): Promise<Array<{
    packId: string; version: string; contentHash: string; name: string; iconCount: number;
    kind?: "icons" | "components";
  }>> {
    if (!this.options.library) throw new Error("The local Pack library is unavailable.");
    return this.options.library.listDependencyChoices(query);
  }

  async listAcceptedPackReferences(query = "") {
    if (!this.options.library) throw new Error("The accepted Pack library is unavailable.");
    return this.options.library.listAcceptedPackReferences(query);
  }

  private async validatePackChatReferences(
    message: string,
    values: readonly PackChatPackReferenceV1[],
    signal?: AbortSignal,
  ): Promise<PackChatPackReferenceV1[]> {
    const references = z.array(packChatPackReferenceSchemaV1).max(32).parse(values);
    const byPack = new Map<string, PackChatPackReferenceV1>();
    for (const reference of references) {
      if (references.some((other) => other !== reference &&
          other.start < reference.end && other.end > reference.start)) {
        throw new Error("Pack mentions overlap. Choose each accepted Pack version again.");
      }
      const chipOnly = reference.start === reference.end;
      if (reference.start > message.length ||
          (!chipOnly && message.slice(reference.start, reference.end) !== `@${reference.label}`)) {
        throw new Error(`The ${reference.name} version ${reference.version} mention changed. Select it again.`);
      }
      const previous = byPack.get(reference.packId);
      if (previous && (previous.version !== reference.version ||
          previous.contentHash !== reference.contentHash)) {
        throw new Error(
          `The message selects conflicting versions of "${reference.name}". Choose one version.`);
      }
      byPack.set(reference.packId, reference);
    }
    if (!references.length) return references;
    if (!this.options.library) throw new Error("The local Pack library is unavailable.");
    const choices = await this.listAcceptedPackReferences("");
    for (const reference of references) {
      if (signal?.aborted) throw new Error("Pack Chat request stopped.");
      const matches = choices.filter((choice) =>
        choice.packId === reference.packId && choice.version === reference.version);
      if (!matches.length) {
        throw new Error(`Accepted Pack "${reference.name}" version ${reference.version} is no longer available. Choose it again.`);
      }
      if (matches.length !== 1 || matches[0]!.contentHash !== reference.contentHash ||
          matches[0]!.name !== reference.name) {
        throw new Error(`Accepted Pack "${reference.name}" version ${reference.version} changed. Choose it again.`);
      }
      if (reference.kind && matches[0]!.kind !== reference.kind) {
        throw new Error(`Accepted Pack "${reference.name}" version ${reference.version} changed kind. Choose it again.`);
      }
      const duplicateNameVersion = choices.filter((choice) =>
        choice.name === reference.name && choice.version === reference.version).length > 1;
      const expectedLabel = duplicateNameVersion
        ? `${reference.name} ${reference.version} (${reference.packId})`
        : `${reference.name} ${reference.version}`;
      const legacyLabel = duplicateNameVersion
        ? `${reference.name} @ ${reference.version} (${reference.packId})`
        : `${reference.name} @ ${reference.version}`;
      if (reference.label !== expectedLabel &&
          !(reference.end > reference.start && reference.label === legacyLabel)) {
        throw new Error(`The ${reference.name} version ${reference.version} mention is ambiguous. Choose it again.`);
      }
      const loaded = this.options.library.loadAcceptedPackMetadata
        ? await this.options.library.loadAcceptedPackMetadata(reference.packId, reference.version)
        : matches[0]!.kind === "icon-collection"
          ? await this.options.library.loadIconCollection(reference.packId, reference.version)
          : await this.options.library.load(reference.packId, reference.version);
      if (signal?.aborted) throw new Error("Pack Chat request stopped.");
      if (!loaded || loaded.record.contentHash !== reference.contentHash ||
          loaded.manifest.identity.name !== reference.name ||
          loaded.manifest.identity.packId !== reference.packId ||
          loaded.manifest.identity.version !== reference.version) {
        throw new Error(`Accepted Pack "${reference.name}" version ${reference.version} changed. Choose it again.`);
      }
    }
    return references;
  }

  private async validatePackPinReferences(
    candidate: PackChatStateV1["changeSets"][number],
    state: PackChatStateV1,
    signal?: AbortSignal,
  ): Promise<void> {
    if (!("candidate" in candidate) || !candidate.packReferences?.length) return;
    const userMessage = state.messages.find((message) =>
      message.requestId === candidate.requestId && message.role === "user")?.text;
    if (!userMessage) throw new Error("The Pack mention request is no longer available.");
    const references = await this.validatePackChatReferences(
      userMessage,
      candidate.packReferences,
      signal,
    );
    for (const reference of references) {
      if (!(await this.listPackDependencies("")).some((choice) =>
            choice.packId === reference.packId &&
            choice.version === reference.version &&
            choice.contentHash === reference.contentHash &&
            (choice.kind ?? "icons") ===
              (reference.kind === "component-pack" ? "components" : "icons"))) {
        throw new Error("Only exact accepted Pack references can become dependency pins.");
      }
      const pin = candidate.candidate.dependencies.find((item) => item.packId === reference.packId);
      if (pin && (pin.version !== reference.version || pin.contentHash !== reference.contentHash ||
          (pin.kind ?? "icons") !==
            (reference.kind === "component-pack" ? "components" : "icons"))) {
        throw new Error(
          `The proposed pin conflicts with @${reference.label}. Keep the exact ${reference.version} selection or choose another Pack version.`);
      }
      if (!pin) {
        throw new Error(
          `The proposed change does not pin @${reference.label}. Ask for that exact Pack version.`);
      }
    }
  }

  async listPackDependents(packId: string): Promise<Array<{
    packId: string; version: string; dependencyVersion: string; kind?: "draft" | "accepted";
  }>> {
    if (!this.options.library) throw new Error("The local Pack library is unavailable.");
    const accepted = (await this.options.library.listDependents(packId)).map((item) => ({
      ...item,
      kind: "accepted" as const,
    }));
    const drafts = await this.options.store.listWorkspaces();
    const savedDrafts = [];
    for (const item of drafts) {
      if (item.kind !== "draft" || !item.candidate) continue;
      const stored = await this.options.store.loadWorkspace(item.workspaceId);
      const pin = stored?.snapshot.candidate?.output.dependencies.find((dependency) =>
        dependency.packId === packId);
      if (stored && pin) {
        savedDrafts.push({
          packId: stored.snapshot.candidate!.output.identity.packId,
          version: stored.snapshot.candidate!.output.identity.version,
          dependencyVersion: pin.version,
          kind: "draft" as const,
        });
      }
    }
    return [...savedDrafts, ...accepted];
  }

  async searchPackDependencyIcons(
    window: ReferenceBrowserWindow,
    requestValue: unknown,
    signal?: AbortSignal,
  ): Promise<string> {
    if (signal?.aborted) throw new Error("Pack Chat request stopped.");
    const workspace = this.requireWorkspace(window);
    const snapshot = workspace.service.currentSnapshot();
    const binding = workspaceBinding(snapshot);
    const request = packDependencySearchRequestSchemaV1.parse(requestValue);
    if (!this.options.library || !snapshot.candidate?.output.dependencies.length) {
      throw new Error("Add an accepted icon Pack dependency before searching dependency icons.");
    }
    const chat = await this.options.store.loadChat(snapshot.workspaceId, "components");
    const pendingReferences = chat.changeSets
      .filter((item): item is PackChatChangeSetV1 =>
        item.status === "proposed" && "candidate" in item)
      .flatMap((item) => item.packReferences ?? []);
    const pendingPackIds = new Set(pendingReferences.map((reference) => reference.packId));
    const searchablePins = snapshot.candidate.output.dependencies.filter(
      (pin) => !pendingPackIds.has(pin.packId),
    );
    if (request.mode === "search") {
      const icons = await this.options.library.resolveDependencyPinMetadata(searchablePins);
      if (signal?.aborted) throw new Error("Pack Chat request stopped.");
      if (this.requireWorkspace(window) !== workspace ||
          !sameBinding(workspaceBinding(workspace.service.currentSnapshot()), binding)) {
        throw new Error("The Pack workspace changed before dependency icon search completed.");
      }
      const terms = request.query.toLocaleLowerCase().split(/\s+/u).filter(Boolean);
      const matched = icons.filter((icon) =>
        (!request.category || icon.category?.toLocaleLowerCase().includes(
          request.category.toLocaleLowerCase())) &&
        terms.every((term) =>
          [icon.iconId, icon.name, icon.category, ...(icon.keywords ?? [])]
            .filter(Boolean).join(" ").toLocaleLowerCase().includes(term)))
      const matches = matched.slice(0, request.limit ?? 32);
      return JSON.stringify({
        mode: "search",
        totalCandidates: icons.length,
        truncated: matched.length > matches.length,
        results: matches.map((icon) => ({
          packId: icon.packId, iconId: icon.iconId,
          displayName: icon.name ?? icon.iconId,
          category: icon.category, keywords: icon.keywords,
        })),
      });
    }
    const iconMetadata = await this.options.library.resolveDependencyPinMetadata(searchablePins);
    if (signal?.aborted) throw new Error("Pack Chat request stopped.");
    if (this.requireWorkspace(window) !== workspace ||
        !sameBinding(workspaceBinding(workspace.service.currentSnapshot()), binding)) {
      throw new Error("The Pack workspace changed before dependency icon search completed.");
    }
    const receipt = snapshot.selectedEvidence.find((item) => item.evidenceId === request.evidenceId);
    if (!receipt || receipt.representation !== "screenshot" || !isAcceptedPackEvidenceReview(receipt)) {
      throw new Error("The dependency icon comparison needs current reviewed Pack evidence.");
    }
    const evidence = await workspace.evidenceStore.read(receipt);
    if (signal?.aborted) throw new Error("Pack Chat request stopped.");
    if (this.requireWorkspace(window) !== workspace ||
        !sameBinding(workspaceBinding(workspace.service.currentSnapshot()), binding)) {
      throw new Error("The Pack workspace changed before dependency icon search completed.");
    }
    if (evidence.mimeType !== "image/png") throw new Error("Visual icon matching needs PNG evidence.");
    if (request.region.width * request.region.height > packLimitsDependencyV1.visualPixels) {
      throw new Error("The dependency icon region exceeds the visual-match pixel limit.");
    }
    const evidenceImage = decodeRgbaPng(evidence.bytes);
    if (request.region.x + request.region.width > evidenceImage.width ||
        request.region.y + request.region.height > evidenceImage.height) {
      throw new Error("The dependency icon region is outside the reviewed Pack evidence.");
    }
    const source = cropPng(evidence.bytes, request.region);
    const query = request.query?.toLocaleLowerCase();
    const filtered = iconMetadata.filter((icon) => {
      if (request.category &&
          !icon.category?.toLocaleLowerCase().includes(request.category.toLocaleLowerCase())) {
        return false;
      }
      if (!query) return true;
      return [icon.iconId, icon.name, icon.category, ...(icon.keywords ?? [])]
        .filter(Boolean)
        .join(" ")
        .toLocaleLowerCase()
        .includes(query);
    });
    const candidates = filtered.slice(0, packLimitsDependencyV1.visualCandidates);
    const selectedKeys = new Set(candidates.map((icon) =>
      `${icon.packId}\0${icon.iconId}`));
    const iconBytes = await this.options.library.resolveDependencyPins(searchablePins, selectedKeys);
    const iconsByKey = new Map(iconBytes.map((icon) => [
      `${icon.packId}\0${icon.iconId}`,
      icon,
    ]));
    const ranked = candidates.flatMap((candidate) => {
      const icon = iconsByKey.get(`${candidate.packId}\0${candidate.iconId}`);
      if (!icon) return [];
      if (icon.bytes.byteLength > packLimitsV1.outputBytes) return [];
      let rendered: Uint8Array;
      if (icon.mime === "image/svg+xml") {
        rendered = fitIconPng(
          renderSafeSvg(Buffer.from(icon.bytes), Math.max(
            request.region.width,
            request.region.height,
          ), 1),
          request.region.width,
          request.region.height,
        );
      } else if (icon.mime === "image/png") {
        rendered = fitIconPng(icon.bytes, request.region.width, request.region.height);
      } else {
        return [];
      }
      const comparison = compareComponentPngs(source, rendered, { differingPixelRatio: 1 });
      if (comparison.differingPixelRatio === null) return [];
      return [{ icon, score: 1 - comparison.differingPixelRatio }];
    }).sort((left, right) => right.score - left.score);
    const complete = filtered.length === candidates.length && ranked.length === candidates.length;
    const tied = ranked.length > 1 &&
      Math.abs(ranked[0]!.score - ranked[1]!.score) <= 0.001;
    const limited = ranked.slice(0, request.limit ?? 10);
    return JSON.stringify({
      mode: "visual-match",
      result: !complete ? "ambiguous"
        : !ranked.length ? "no-match"
        : tied || ranked[0]!.score < 0.98 ? "ambiguous"
        : "match",
      totalCandidates: iconMetadata.length,
      comparedCandidates: ranked.length,
      truncated: filtered.length > candidates.length ||
        ranked.length > limited.length ||
        ranked.length < candidates.length,
      results: limited.map(({ icon, score }) => ({
        packId: icon.packId,
        iconId: icon.iconId,
        displayName: icon.name ?? icon.iconId,
        category: icon.category,
        score,
      })),
    });
  }

  async listAcceptedPacks(): Promise<Array<PackLibraryRecordV1 & {
    usedByProjectCount?: number;
    name?: string;
    kind?: "components" | "icons";
    previewIcons?: import("../shared/pack-icon-collection.js").PackIconListPreviewV1[];
  }>> {
    if (!this.options.library) throw new Error("The accepted Pack library is unavailable.");
    const [records, metadata] = await Promise.all([
      this.options.library.listRecords(),
      this.options.library.listMetadata(),
    ]);
    const metadataByVersion = new Map(metadata.map((item) => [
      `${item.packId}@${item.version}`,
      item,
    ]));
    return records.map((record) => ({
      ...record,
      ...(metadataByVersion.has(`${record.packId}@${record.version}`)
        ? {
            name: metadataByVersion.get(`${record.packId}@${record.version}`)!.name,
            kind: metadataByVersion.get(`${record.packId}@${record.version}`)!.kind,
            ...(metadataByVersion.get(`${record.packId}@${record.version}`)!.previewIcons
              ? { previewIcons: metadataByVersion.get(`${record.packId}@${record.version}`)!.previewIcons }
              : {}),
          }
        : {}),
      usedByProjectCount: this.options.countPackProjectUses?.(record.packId) ?? 0,
    }));
  }

  async deletePack(window: ReferenceBrowserWindow, idValue: unknown): Promise<boolean> {
    const id = z.union([packIdSchema, packHashSchema]).parse(idValue);
    const drafts = await this.options.store.listWorkspaces();
    const savedDependents: Array<{
      packId: string;
      version: string;
      dependencyVersion: string;
    }> = [];
    for (const draft of drafts) {
      if (draft.kind !== "draft") continue;
      const stored = await this.options.store.loadWorkspace(draft.workspaceId);
      const pin = stored?.snapshot.candidate?.output.dependencies.find((item) => item.packId === id);
      if (pin) savedDependents.push({
        packId: stored!.snapshot.candidate!.output.identity.packId,
        version: stored!.snapshot.candidate!.output.identity.version,
        dependencyVersion: pin.version,
      });
    }
    if (savedDependents.length) {
      throw new Error(`Cannot delete ${id}. These saved drafts depend on its exact versions: ` +
        savedDependents.map((item) =>
          `${item.packId}@${item.version} pins ${id}@${item.dependencyVersion}`).join(", ") + ".");
    }
    this.deletingPackIds.add(id);
    const componentOpen = this.workspacesById.get(id);
    if (componentOpen) {
      const creation = this.creationTasks.get(componentOpen.window);
      if (creation?.workspace === componentOpen.workspace) {
        creation.controller.abort();
        this.creationTasks.delete(componentOpen.window);
      }
      this.close(componentOpen.window, undefined, true);
    }
    for (const [activeWindow, active] of this.activePackChatRequests) {
      if (active.review.binding.workspaceId !== id) continue;
      this.cancelPendingPackChatSteering(active);
      active.controller.abort();
      this.componentContinuations.get(activeWindow) &&
        (this.componentContinuations.get(activeWindow)!.stopped = true);
      this.clearComponentReviewPause(activeWindow);
      this.activePackChatRequests.delete(activeWindow);
      this.publishActivePackChatRequest(activeWindow);
      this.clearPreparedPackChat(active);
      this.clearPackChatToolStatus(activeWindow);
      this.clearPendingBrowserCaptures(activeWindow);
    }
    const intake = this.packIntakes.get(window);
    if (intake?.intakeId === id) {
      this.activePackIntakeRequests.get(window)?.controller.abort();
      this.clearPackIntake(window);
    }
    this.options.downloadSources?.cancelActiveForPack(id);
    void packCaptureCoordinator.stop(`pack:${id}`).catch(() => undefined);
    const iconCollections = this.options.getIconCollections?.();
    try {
      const deletions = await Promise.allSettled([
        this.options.store.delete(id),
        iconCollections?.delete(window, id) ?? Promise.resolve(false),
        this.options.library && "delete" in this.options.library
          ? this.options.library.delete(id)
          : Promise.resolve(0),
        this.options.downloadSources?.deletePack(id) ?? Promise.resolve(),
      ]);
      const failed = deletions.find(
        (result): result is PromiseRejectedResult => result.status === "rejected",
      );
      if (failed) throw failed.reason;
      const componentDeleted = deletions[0] as PromiseFulfilledResult<boolean>;
      const iconDeleted = deletions[1] as PromiseFulfilledResult<boolean>;
      const libraryDeleted = deletions[2] as PromiseFulfilledResult<number>;
      await Promise.all([
        this.options.forgetPackSiteApprovals?.(`pack:${id}`),
        this.options.forgetPackSiteApprovals?.(`intake:${id}`),
      ]);
      const deleted = componentDeleted.value || iconDeleted.value || libraryDeleted.value > 0;
      if (!deleted) this.deletingPackIds.delete(id);
      return deleted;
    } finally {
      if (this.options.browserOwners.getBinding(window)?.workspaceId === id) {
        this.options.browserOwners.clear(window);
      }
    }
  }

  async loadAcceptedPack(packId: string, version: string): Promise<AcceptedPackBrowserItemV1 | null> {
    if (!this.options.library) throw new Error("The accepted Pack library is unavailable.");
    const pack = await this.options.library.load(packId, version);
    if (!pack) return null;
    return acceptedPackBrowserItemSchemaV1.parse({
      record: pack.record,
      name: pack.manifest.identity.name,
      product: pack.manifest.identity.product,
      components: pack.manifest.components.map(({ componentId, name }) => ({ componentId, name })),
    });
  }

  async saveBrief(window: ReferenceBrowserWindow, bindingValue: unknown): Promise<PackSaveAcknowledgementV1> {
    const workspace = this.requireWorkspace(window);
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    const assertOwnerCurrent = () => this.assertSaveOwnerCurrent(window, workspace, binding);
    const acknowledgement = await workspace.service.saveBrief(binding, assertOwnerCurrent);
    assertOwnerCurrent();
    if (this.requireWorkspace(window) !== workspace) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.publish(window, workspace.service.currentSnapshot(), workspace.service);
    return acknowledgement;
  }

  async saveCandidate(window: ReferenceBrowserWindow, bindingValue: unknown): Promise<PackSaveAcknowledgementV1> {
    const workspace = this.requireWorkspace(window);
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    const assertOwnerCurrent = () => this.assertSaveOwnerCurrent(window, workspace, binding);
    const acknowledgement = await workspace.service.saveDraft(binding, assertOwnerCurrent);
    assertOwnerCurrent();
    if (this.requireWorkspace(window) !== workspace) {
      throw new Error("The Pack workspace owner changed.");
    }
    return acknowledgement;
  }

  async startCreationTask(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
    modelIdValue: unknown,
  ): Promise<PackCreationTaskStartResultV1> {
    const workspace = this.requireWorkspace(window);
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    const modelId = packIdSchema.parse(modelIdValue);
    if (!sameBinding(binding, workspaceBinding(workspace.service.currentSnapshot()))) {
      throw new Error("The Pack workspace changed before the creation task started.");
    }
    const previous = workspace.service.currentSnapshot().creationTask;
    if (previous?.status === "running" || previous?.status === "paused") {
      throw new Error("Stop the current Pack task before starting another.");
    }
    if (workspace.service.currentSnapshot().candidate) {
      throw new Error("A Pack candidate already exists in this workspace.");
    }
    const active: ActivePackCreationTask = {
      taskId: `task-${randomUUID()}`,
      workspace,
      modelId,
      controller: new AbortController(),
      completion: null,
      stopOperation: null,
    };
    this.creationTasks.set(window, active);
    this.updateCreationTask(window, active, {
      status: "running",
      stage: "saving-brief",
      pauseReason: null,
      message: "Saving the Pack brief.",
      lastSaved: null,
    });
    let disclosure: PackSendDisclosureV1 | null = null;
    active.completion = this.prepareCreationTask(window, active, binding, modelId, true)
      .then((result) => { disclosure = result; });
    await active.completion;
    const task = workspace.service.currentSnapshot().creationTask;
    if (!task || task.taskId !== active.taskId) throw new Error("The Pack creation task changed.");
    return packCreationTaskStartResultSchemaV1.parse({ task, disclosure });
  }

  async continueCreationTask(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
    taskIdValue: unknown,
    reviewValue: unknown,
    modelIdValue: unknown,
  ): Promise<PackCreationTaskStartResultV1> {
    const workspace = this.requireWorkspace(window);
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    const taskId = packIdSchema.parse(taskIdValue);
    const snapshot = workspace.service.currentSnapshot();
    const task = snapshot.creationTask;
    const active = this.creationTasks.get(window);
    if (!sameBinding(binding, workspaceBinding(snapshot)) || !task || task.taskId !== taskId ||
        task.status !== "paused" || !active || active.taskId !== taskId || active.workspace !== workspace) {
      throw new Error("The Pack task changed before it could continue.");
    }
    if (task.pauseReason === "send-review") {
      const review = packSendReviewSchemaV1.parse(reviewValue);
      if (!sameBinding(review.binding, binding)) {
        throw new Error("The reviewed Pack request is stale.");
      }
      this.updateCreationTask(window, active, {
        status: "running",
        stage: "generating",
        pauseReason: null,
        message: "Sending the reviewed Pack request.",
      });
      try {
        const requestId = workspace.service.start({ binding, review });
        active.completion = this.runCreationTaskAfterSend(window, active, requestId);
      } catch (error) {
        this.failCreationTask(window, active, error);
        throw error;
      }
    } else if (task.pauseReason === "candidate-review") {
      if (reviewValue !== null) throw new Error("A Send review is not expected at this stage.");
      const blocker = captureReviewBlocker(snapshot);
      if (blocker) throw new Error(blocker);
      this.updateCreationTask(window, active, {
        status: "running",
        stage: "saving-candidate",
        pauseReason: null,
        message: "Saving the reviewed Pack candidate.",
      });
      active.completion = this.runCreationTaskAfterReview(window, active, binding);
    } else if (task.pauseReason === "preview-review") {
      if (reviewValue !== null) throw new Error("A Send review is not expected at this stage.");
      this.updateCreationTask(window, active, {
        status: "running",
        stage: "previewing",
        pauseReason: null,
        message: "Retrying the component preview.",
      });
      active.completion = this.runCreationTaskPreview(window, active);
    } else {
      if (reviewValue !== null) throw new Error("A Send review is not expected at this stage.");
      active.modelId = packIdSchema.parse(modelIdValue);
      this.updateCreationTask(window, active, {
        status: "running",
        stage: "preparing-send",
        pauseReason: null,
        message: "Preparing the current Send review.",
      });
      let disclosure: PackSendDisclosureV1 | null = null;
      active.completion = this.prepareCreationTask(window, active, binding, active.modelId, false)
        .then((result) => { disclosure = result; });
      await active.completion;
      const currentTask = workspace.service.currentSnapshot().creationTask;
      if (!currentTask || currentTask.taskId !== active.taskId) {
        throw new Error("The Pack creation task changed.");
      }
      return packCreationTaskStartResultSchemaV1.parse({ task: currentTask, disclosure });
    }
    const updatedTask = workspace.service.currentSnapshot().creationTask;
    if (!updatedTask || updatedTask.taskId !== active.taskId) throw new Error("The Pack creation task changed.");
    return packCreationTaskStartResultSchemaV1.parse({ task: updatedTask, disclosure: null });
  }

  async stopCreationTask(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
    taskIdValue: unknown,
  ): Promise<PackCreationTaskV1> {
    const workspace = this.requireWorkspace(window);
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    const taskId = packIdSchema.parse(taskIdValue);
    const snapshot = workspace.service.currentSnapshot();
    const task = snapshot.creationTask;
    const active = this.creationTasks.get(window);
    if (!sameBinding(binding, workspaceBinding(snapshot)) || !task || task.taskId !== taskId ||
        !active || active.taskId !== taskId || active.workspace !== workspace) {
      throw new Error("The Pack task changed before it could stop.");
    }
    if (active.stopOperation) return active.stopOperation;
    if (task.status === "completed" || task.status === "stopped" || task.status === "failed") return task;
    const stopOperation = (async () => {
      active.controller.abort();
      const requestId = workspace.service.currentSnapshot().request?.requestId;
      if (requestId) workspace.service.cancel(requestId);
      workspace.service.cancelBuild();
      try {
        await active.completion;
      } finally {
        await workspace.service.closePreviewForWorkspace();
      }
      if (this.openWorkspaces.get(window) !== workspace) {
        throw new Error("The Pack workspace owner changed.");
      }
      return this.updateCreationTask(window, active, {
        status: "stopped",
        stage: "review",
        pauseReason: null,
        message: "Pack creation stopped. The saved brief and any saved candidate remain available.",
      });
    })();
    active.stopOperation = stopOperation;
    try {
      return await stopOperation;
    } finally {
      if (active.stopOperation === stopOperation) active.stopOperation = null;
    }
  }

  private async prepareCreationTask(
    window: ReferenceBrowserWindow,
    active: ActivePackCreationTask,
    binding: PackWorkspaceBindingV1,
    modelId: string,
    saveBrief: boolean,
  ): Promise<PackSendDisclosureV1 | null> {
    const workspace = active.workspace;
    try {
      let acknowledgement: PackSaveAcknowledgementV1 | undefined;
      if (saveBrief) {
        acknowledgement = await workspace.service.saveBrief(binding, () =>
          this.assertSaveOwnerCurrent(window, workspace, binding));
        if (!this.isCurrentCreationTask(window, active) || active.controller.signal.aborted) return null;
        this.updateCreationTask(window, active, {
          status: "running",
          stage: "preparing-send",
          pauseReason: null,
          message: "Preparing the current Send review.",
          lastSaved: acknowledgement,
        });
      }
      const disclosure = await this.getSendDisclosure(window, modelId);
      if (!this.isCurrentCreationTask(window, active) || active.controller.signal.aborted) return null;
      const current = workspace.service.currentSnapshot();
      const pauseReason = disclosure.canSend
        ? "send-review"
        : current.selectedEvidence.length === 0
          ? "evidence"
          : disclosure.blockers.some((item) => item.includes("available model"))
            ? "author-input"
            : "capability";
      this.updateCreationTask(window, active, {
        status: "paused",
        stage: "send-review",
        pauseReason,
        message: disclosure.canSend
          ? "Review the exact request and evidence before Send."
          : disclosure.blockers.join(" "),
      });
      return disclosure;
    } catch (error) {
      if (this.isCurrentCreationTask(window, active) && !active.controller.signal.aborted) {
        this.failCreationTask(window, active, error);
      }
      return null;
    }
  }

  private async runCreationTaskAfterSend(
    window: ReferenceBrowserWindow,
    active: ActivePackCreationTask,
    requestId: string,
  ): Promise<void> {
    try {
      const snapshot = await active.workspace.service.waitForRequest(requestId);
      if (!this.isCurrentCreationTask(window, active) || active.controller.signal.aborted) return;
      if (snapshot.request?.status !== "completed" || !snapshot.candidate) {
        const detail = snapshot.progress.at(-1)?.message ??
          snapshot.findings.at(-1)?.message ??
          "The Pack candidate was not created.";
        this.updateCreationTask(window, active, {
          status: "failed",
          stage: "review",
          pauseReason: null,
          message: detail,
        });
        return;
      }
      this.updateCreationTask(window, active, {
        status: "running",
        stage: "saving-candidate",
        pauseReason: null,
        message: "Saving the generated Pack candidate for review.",
      });
      const currentBinding = workspaceBinding(active.workspace.service.currentSnapshot());
      const acknowledgement = await active.workspace.service.saveDraft(currentBinding, () =>
        this.assertSaveOwnerCurrent(window, active.workspace, currentBinding));
      if (!this.isCurrentCreationTask(window, active) || active.controller.signal.aborted) return;
      this.updateCreationTask(window, active, {
        status: "paused",
        stage: "candidate-review",
        pauseReason: "candidate-review",
        message: "Review the saved candidate before the final build and preview.",
        lastSaved: acknowledgement,
      });
    } catch (error) {
      if (this.isCurrentCreationTask(window, active) && !active.controller.signal.aborted) {
        this.failCreationTask(window, active, error);
      }
    }
  }

  private async runCreationTaskAfterReview(
    window: ReferenceBrowserWindow,
    active: ActivePackCreationTask,
    binding: PackWorkspaceBindingV1,
  ): Promise<void> {
    const workspace = active.workspace;
    try {
      const acknowledgement = await workspace.service.saveDraft(binding, () =>
        this.assertSaveOwnerCurrent(window, workspace, binding));
      if (!this.isCurrentCreationTask(window, active) || active.controller.signal.aborted) return;
      this.updateCreationTask(window, active, {
        status: "running",
        stage: "building",
        pauseReason: null,
        message: "Building the reviewed Pack candidate.",
        lastSaved: acknowledgement,
      });
      const buildBinding = workspaceBinding(workspace.service.currentSnapshot());
      const built = await this.withActivePackToolWrite(window, () =>
        workspace.service.build(buildBinding));
      if (!this.isCurrentCreationTask(window, active) || active.controller.signal.aborted) return;
      if (built.build?.status !== "succeeded") {
        this.updateCreationTask(window, active, {
          status: "failed",
          stage: "review",
          pauseReason: null,
          message: built.build?.reason ?? "The Pack build did not return a result.",
        });
        return;
      }
      this.updateCreationTask(window, active, {
        status: "running",
        stage: "previewing",
        pauseReason: null,
        message: "Opening the first component preview.",
      });
      await this.runCreationTaskPreview(window, active);
    } catch (error) {
      if (this.isCurrentCreationTask(window, active) && !active.controller.signal.aborted) {
        this.failCreationTask(window, active, error);
      }
    }
  }

  private async runCreationTaskPreview(
    window: ReferenceBrowserWindow,
    active: ActivePackCreationTask,
  ): Promise<void> {
    const snapshot = active.workspace.service.currentSnapshot();
    const component = snapshot.candidate?.output.components[0];
    const profile = snapshot.candidate?.output.compatibility.renderProfiles[0];
    if (!component || !profile) {
      this.updateCreationTask(window, active, {
        status: "failed",
        stage: "review",
        pauseReason: null,
        message: "The built Pack has no component and render profile to preview.",
      });
      return;
    }
    const preview = await active.workspace.service.requestPreview(
      workspaceBinding(snapshot),
      component.componentId,
      profile.profileId,
    );
    if (!this.isCurrentCreationTask(window, active) || active.controller.signal.aborted) return;
    this.updatePreviewTask(window, active, preview);
  }

  private updatePreviewTask(
    window: ReferenceBrowserWindow,
    active: ActivePackCreationTask,
    snapshot: PackWorkspaceSnapshotV1,
  ): void {
    const task = active.workspace.service.currentSnapshot().creationTask;
    if (task?.taskId !== active.taskId || task.status !== "running" || task.stage !== "previewing") return;
    const status = snapshot.preview.status;
    if (status === "ready") {
      this.updateCreationTask(window, active, {
        status: "completed",
        stage: "review",
        pauseReason: null,
        message: "The preview is ready. Review the Pack before you accept it.",
      });
    } else if (status === "blocked" || status === "failed" || status === "closed") {
      this.updateCreationTask(window, active, {
        status: "paused",
        stage: "review",
        pauseReason: "preview-review",
        message: snapshot.preview.findings.at(-1)?.message ?? `Preview ${status}.`,
      });
    }
  }

  private failCreationTask(
    window: ReferenceBrowserWindow,
    active: ActivePackCreationTask,
    error: unknown,
  ): void {
    this.updateCreationTask(window, active, {
      status: "failed",
      stage: "review",
      pauseReason: null,
      message: error instanceof Error ? error.message : "Pack creation failed.",
    });
  }

  private updateCreationTask(
    window: ReferenceBrowserWindow,
    active: ActivePackCreationTask,
    update: Pick<PackCreationTaskV1, "status" | "stage" | "pauseReason" | "message"> &
      { lastSaved?: PackSaveAcknowledgementV1 | null },
  ): PackCreationTaskV1 {
    if (!this.isCurrentCreationTask(window, active)) throw new Error("The Pack task changed.");
    const snapshot = active.workspace.service.currentSnapshot();
    const previous = snapshot.creationTask;
    if (previous?.status !== update.status || previous.pauseReason !== update.pauseReason) {
      const correlationId = active.taskId;
      if (previous?.status === "paused" && update.status === "running") {
        this.options.recordLifecycle?.("pack-task-resume", {
          correlationId,
          reason: previous.pauseReason ?? "unknown",
          resumedFrom: previous.pauseReason ?? "unknown",
        });
      } else if (previous?.status === "paused" && update.status !== "paused") {
        this.options.recordLifecycle?.("pack-task-pause-ended", {
          correlationId,
          reason: previous.pauseReason ?? "unknown",
          endReason: update.status,
        });
      }
      if (update.status === "paused") {
        this.options.recordLifecycle?.("pack-task-pause", {
          correlationId,
          reason: update.pauseReason ?? "unknown",
          stage: update.stage,
        });
      }
    }
    return active.workspace.service.updateCreationTask({
      schemaVersion: 1,
      taskId: active.taskId,
      sequence: previous?.taskId === active.taskId ? previous.sequence + 1 : 0,
      binding: workspaceBinding(snapshot),
      status: update.status,
      stage: update.stage,
      pauseReason: update.pauseReason,
      message: update.message,
      updatedAt: new Date().toISOString(),
      lastSaved: update.lastSaved ?? previous?.lastSaved ?? null,
    }).creationTask!;
  }

  private isCurrentCreationTask(
    window: ReferenceBrowserWindow,
    active: ActivePackCreationTask,
  ): boolean {
    return !window.isDestroyed() &&
      this.openWorkspaces.get(window) === active.workspace &&
      this.creationTasks.get(window) === active;
  }

  async loadPackChat(window: ReferenceBrowserWindow, bindingValue: unknown): Promise<PackChatStateV1> {
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    const workspace = this.requirePackChatWorkspace(window, binding, true);
    const state = await this.options.store.loadChat(binding.workspaceId, this.packChatKind(workspace));
    const current = this.requirePackChatWorkspace(window, binding, true);
    if (!this.samePackChatWorkspace(current, workspace)) {
      throw new Error("The Pack Chat request is stale.");
    }
    const activeRequestId = this.activePackChatRequests.get(window)?.review.reviewId;
    const activeIntakeRequestId = this.activePackIntakeRequests.get(window)?.review.reviewId;
    const hasLiveOwner = (message: PackChatStateV1["messages"][number]) =>
      message.requestId === activeRequestId || message.requestId === activeIntakeRequestId;
    const interrupted = state.messages.some((message) =>
      message.status === "sending" && !hasLiveOwner(message));
    if (interrupted) {
      return this.mutatePackChat(window, binding.workspaceId, (current) => ({
        ...current,
        draft: current.messages.find((message) =>
          message.status === "sending" && !hasLiveOwner(message) && message.role === "user")?.text
          ?? current.draft,
        messages: [
          ...current.messages.map((message) =>
            message.status === "sending" && !hasLiveOwner(message)
              ? { ...message, status: "failed" as const }
              : message),
          ...current.messages.filter((message) =>
            message.status === "sending" && !hasLiveOwner(message))
            .map((message) => ({
              messageId: `message-${randomUUID()}`,
              requestId: message.requestId,
              role: "assistant" as const,
              text: "The previous Pack Chat request did not finish. Its draft is still available.",
              status: "failed" as const,
              createdAt: new Date().toISOString(),
            })),
        ].slice(-200),
      }));
    }
    return state;
  }

  async savePackChatDraft(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
    draftValue: unknown,
    referencesValue: unknown = [],
  ): Promise<PackChatStateV1> {
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    const workspace = this.requirePackChatWorkspace(window, binding);
    this.assertPackChatMigrationComplete(window, binding.workspaceId);
    const draft = z.string().max(16_384).parse(draftValue);
    const packReferences = z.array(packChatPackReferenceSchemaV1).max(32).parse(referencesValue);
    const state = await this.mutatePackChat(window, binding.workspaceId, (current) => ({
      ...current,
      draft,
      packReferences,
    }));
    this.assertPackChatWorkspaceCurrent(window, workspace, binding);
    return state;
  }

  async updatePackChatFromCanvas(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackChatStateV1> {
    const request = packChatCanvasEditRequestSchemaV1.parse(requestValue);
    let workspace = this.requirePackChatWorkspace(window, request.binding);
    this.assertPackChatMigrationComplete(window, request.binding.workspaceId);
    const active = this.activePackChatRequests.get(window);
    if (active) {
      this.cancelPendingPackChatSteering(active);
      active.controller.abort();
      if (active.completion) await active.completion;
      workspace = this.requirePackChatWorkspace(window, request.binding);
    }


    this.clearPendingPackChatReview(window);

    const changeSetId = `change-${randomUUID()}`;
    const requestId = `canvas-${randomUUID()}`;
    const changeSet = workspace.kind === "icons"
      ? {
          changeSetId,
          requestId,
          binding: request.binding,
          summary: request.summary,
          change: packIconChatChangeSchemaV2.parse(request.change),
          changeHash: packChatChangeHash(request.change),
          contentHash: packChatChangeHash(request.change),
          status: "proposed" as const,
        }
      : {
          changeSetId,
          requestId,
          binding: request.binding,
          summary: request.summary,
          change: packChatWorkspaceChangeSchemaV1.parse(request.change),
          changeHash: packChatChangeHash(request.change),
          contentHash: packChatChangeHash(request.change),
          status: "proposed" as const,
        };
    await this.mutatePackChat(window, request.binding.workspaceId, (current) => ({
      ...current,
      messages: stalePackChoiceMessages(current.messages, "The Pack Canvas changed."),
      changeSets: [
        ...current.changeSets.map((item) => item.status === "proposed" ? { ...item, status: "stale" as const } : item),
        changeSet,
      ].slice(-50),
    }));
    const result = await this.acceptPackChatChangeSet(window, {
      binding: request.binding,
      changeSetId,
      contentHash: packChatStoredContentHash(changeSet),
    });
    this.refreshActivePackChatBinding(window, workspace);
    return result;
  }

  async preparePackChat(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackChatReviewV1> {
    const request = packChatPrepareRequestSchemaV1.parse(requestValue);
    const workspace = this.requirePackChatWorkspace(window, request.binding);
    this.assertPackChatMigrationComplete(window, request.binding.workspaceId);
    if (this.activePackChatRequests.has(window)) {
      throw new Error("A Pack Chat request is already running.");
    }
    if (!this.options.isCopilotReady()) throw new Error("Connect Copilot to continue setup.");
    const generateResponse = workspace.kind === "icons"
      ? this.options.model.generateIconPackChatResponse
      : this.options.model.generatePackChatResponse;
    if (!this.options.model.isModelAvailable(request.modelId) || !generateResponse) {
      throw new Error("Select a current available model before sending Pack Chat.");
    }
    if (workspace.kind === "icons" && request.packReferences?.length) {
      throw new Error("Icon Pack references are available only in Component Pack Chat.");
    }
    if (workspace.kind === "component") {
      assertPackChatEvidenceLimit(workspace.workspace.service.currentSnapshot());
    }
    this.clearComponentReviewPause(window);
    const packReferences = await this.validatePackChatReferences(
      request.message,
      request.packReferences ?? [],
    );
    if (!request.preserveDraft) {
      await this.mutatePackChat(window, request.binding.workspaceId, (current) => ({
        ...current,
        draft: request.message,
        packReferences,
      }));
    }
    const state = await this.options.store.loadChat(
      request.binding.workspaceId,
      this.packChatKind(workspace),
    );
    const mode: PackChatExecutionMode = request.mode ?? "interactive";
    const executionModeDirective = mode === "plan"
      ? workspace.kind === "component"
        ? "PLAN MODE: Return a concise screen-first plan for one representative working screen. Name explicit required pattern IDs, the reusable parts, default state, requested states, reviewed design value, and first preview before expansion. Do not open browser tabs, navigate, write files, modify workspace records, or run pack_build."
        : "PLAN MODE: Return a concise step-by-step plan for the user to review. Do not open browser tabs, navigate, write files, modify workspace records, or run pack_build until the user switches out of Plan mode or asks you to execute."
      : mode === "autopilot"
        ? "AUTOPILOT MODE: Work end-to-end until the Pack is built and validated. Do not ask the author to choose, confirm, or approve a next step; set choice to null and continue with the next Coverage gap. Stop only when a sign-in, rights declaration, or safety decision blocks every remaining path, and name that blocker in message."
        : undefined;
    let contextSummary: string;
    let prompt: string;
    let attachments: import("../shared/resources.js").ResourceBlob[] = [];
    let evidence = new Map<string, PreparedPackEvidenceV1>();
    let reviewEvidence: PackChatReviewV1["evidence"] = [];
    if (workspace.kind === "icons") {
      const snapshot = this.requireIconPackChatSnapshot(window, workspace, request.binding);
      const sourceIds = new Set(snapshot.brief.sourceIds);
      const acceptedChanges = state.changeSets.filter(
        (item): item is PackIconChatChangeSetV2 => item.status === "accepted" && "change" in item,
      );
      const latestSourceLabel = [...acceptedChanges].reverse()
        .find((item) => item.change.kind === "set-source-label");
      const canvasChanges: PackIconChatChangeSetV2[] =
        (latestSourceLabel ? [latestSourceLabel] : [])
          .filter((item, index, list) => list.findIndex((entry) =>
            entry.changeSetId === item.changeSetId) === index);
      contextSummary = [
        "icon collection brief",
        `${snapshot.assets.filter((asset) => asset.selected).length} selected icon details`,
        ...(snapshot.candidate ? ["current package candidate"] : []),
        "no original icon bytes",
      ].join(", ");
      prompt = JSON.stringify({
        ...(mode !== "interactive" ? { executionMode: mode } : {}),
        ...(executionModeDirective ? { executionModeDirective } : {}),
        brief: snapshot.brief,
        selectedIcons: snapshot.assets.filter((asset) => asset.selected).map((asset) => ({
          assetId: asset.assetId,
          name: asset.name,
          category: asset.category,
          keywords: asset.keywords ?? [],
          sourceName: asset.sourceName,
          sourceUrl: asset.sourceUrl ?? null,
          mime: asset.mime,
          safety: asset.safety.status,
        })),
        sources: snapshot.sources.filter((source) => sourceIds.has(source.sourceId)),
        references: snapshot.references.filter((reference) => sourceIds.has(reference.referenceId)),
        candidate: snapshot.candidate?.output ?? null,
        discoveredInventory: await this.options.getDiscoveredInventory?.(
          window, undefined, `pack:${snapshot.workspaceId}`),
        canvasChanges: canvasChanges.map(({ summary, change }) => ({ summary, change })),
        history: state.messages.filter((message) => message.status === "complete").slice(-40)
          .map(({ role, text }) => ({ role, text })),
        ...(previousFailedAttempt(state.messages) ? { previousAttempt: previousFailedAttempt(state.messages) } : {}),
        message: request.message,
      });
    } else {
      const snapshot = workspace.workspace.service.currentSnapshot();
      const allowedEvidence = modelEvidence(snapshot);
      const allowedEvidenceIds = new Set(allowedEvidence.map((receipt) => receipt.evidenceId));
      const sendReview: PackSendReviewV1 = {
        schemaVersion: 1,
        binding: request.binding,
        briefHash: packBriefHash(snapshot.brief),
        evidence: allowedEvidence.map((receipt) => ({
          evidenceId: receipt.evidenceId,
          sha256: receipt.sha256,
          purpose: "model-context",
        })),
        modelId: request.modelId,
      };
      const context = await readSelectedPackEvidence(
        sendReview,
        request.binding,
        snapshot.selectedEvidence,
        workspace.workspace.evidenceStore,
      );
      const hasCandidate = Boolean(snapshot.candidate);
      const savedReferences = await this.options.store.listReferences(snapshot.workspaceId);
      const selectedReferences = savedReferences.filter((reference) =>
        snapshot.brief.sourceIds.includes(reference.referenceId));
      const acceptedChanges = state.changeSets.filter(
        (item): item is PackChatWorkspaceChangeSetV1 => item.status === "accepted" && "change" in item,
      );
      const proposedBrief = [...state.changeSets].reverse().find(
        (item) => item.status === "proposed" && "brief" in item,
      );
      const currentCanvasChanges = (["capture-setup"] as const).flatMap((kind) => {
        const change = [...acceptedChanges].reverse().find((item) => item.change.kind === kind);
        return change ? [{ summary: change.summary, change: change.change }] : [];
      });
      contextSummary = [
        "Pack brief",
        ...(hasCandidate ? ["current candidate"] : []),
        ...(context.selected.length ? [`${context.selected.length} selected evidence ${context.selected.length === 1 ? "item" : "items"}`] : []),
        ...(packReferences.length ? [`${packReferences.length} exact icon Pack references`] : []),
      ].join(", ");
      prompt = JSON.stringify({
        ...(mode !== "interactive" ? { executionMode: mode } : {}),
        ...(executionModeDirective ? { executionModeDirective } : {}),
        brief: snapshot.brief,
        references: selectedReferences,
        candidate: snapshot.candidate?.output
          ? modelPackCandidate(snapshot.candidate.output, allowedEvidenceIds, snapshot.selectedEvidence
            .filter((receipt) => !allowedEvidenceIds.has(receipt.evidenceId)).map((receipt) => receipt.evidenceId))
          : null,
        canvasChanges: currentCanvasChanges,
        ...(proposedBrief && "brief" in proposedBrief ? {
          pendingScopeProposal: {
            changeSetId: proposedBrief.changeSetId,
            summary: proposedBrief.summary,
            brief: proposedBrief.brief,
          },
        } : {}),
        coveragePlan: modelCoveragePlan(snapshot.coveragePlan, allowedEvidenceIds),
        history: state.messages.filter((message) => message.status === "complete").slice(-40)
          .map(({ role, text }) => ({ role, text })),
        selectedEvidence: context.textEvidence,
        imageEvidenceIds: context.selected.filter((receipt) =>
          receipt.representation === "screenshot" || receipt.representation === "icon")
          .map((receipt) => receipt.evidenceId),
        message: request.message,
        ...(packReferences.length ? {
          packReferences: packReferences.map(({
            packId, version, contentHash, name, kind, summary,
          }) => ({
            packId,
            version,
            contentHash,
            name,
            ...(kind ? { kind } : {}),
            ...(summary ? { summary } : {}),
          })),
        } : {}),
      });
      attachments = context.attachments;
      evidence = context.evidence;
      reviewEvidence = context.selected.map((receipt) => ({
        evidenceId: receipt.evidenceId,
        sha256: receipt.sha256,
      }));
    }
    const review = packChatReviewSchemaV1.parse({
      schemaVersion: 1,
      reviewId: `request-${randomUUID()}`,
      binding: request.binding,
      message: request.message,
      modelId: request.modelId,
      contextSummary,
      evidence: reviewEvidence,
      prompt: request.message,
      packReferences,
    });
    this.assertPackChatWorkspaceCurrent(window, workspace, request.binding);
    this.clearPendingPackChatReview(window);
    this.pendingPackChatReviews.set(window, {
      workspace,
      review,
      stateRevision: state.revision,
      attachments,
      evidence,
      context: prompt,
      preserveDraft: request.preserveDraft ?? false,
      mode,
      packReferences,
    });
    return review;
  }

  async sendPackChat(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackChatStateV1> {
    const request = packChatSendRequestSchemaV1.parse(requestValue);
    const workspace = this.requirePackChatWorkspace(window, request.binding);
    this.assertPackChatMigrationComplete(window, request.binding.workspaceId);
    const pending = this.pendingPackChatReviews.get(window);
    if (!pending || !this.samePackChatWorkspace(pending.workspace, workspace) ||
        pending.review.reviewId !== request.reviewId ||
        !samePackChatBinding(pending.review.binding, request.binding)) {
      throw new Error("Review the current Pack Chat message before sending.");
    }
    if (this.activePackChatRequests.has(window)) throw new Error("A Pack Chat request is already running.");
    if (this.acceptingPackChatChangeSets.has(window)) {
      throw new Error("Wait for the current Pack Chat approval to finish before sending.");
    }
    const active: ActivePackChatRequest = {
      ...pending,
      controller: new AbortController(),
      completion: null,
      canvasToolUpdated: false,
      startedAt: new Date().toISOString(),
      events: [],
    };
    const continuation = pending.continuationOf ? this.componentContinuations.get(window) : undefined;
    if (continuation && continuation.requestId === pending.continuationOf) delete continuation.running;
    this.activePackChatRequests.set(window, active);
    this.publishActivePackChatRequest(window);
    this.publishPackChatToolStatus(window, {
      workspaceId: workspace.kind === "component"
        ? workspace.workspace.service.currentSnapshot().workspaceId
        : workspace.service.currentSnapshot(window)!.workspaceId,
      workspaceKind: this.packChatKind(workspace),
      taskId: pending.review.reviewId,
      status: "idle",
    });
    active.completion = this.admitPackChat(window, workspace, pending, active);
    return active.completion;
  }

  private async admitPackChat(
    window: ReferenceBrowserWindow,
    workspace: PackChatWorkspace,
    pending: PendingPackChatReview,
    active: ActivePackChatRequest,
  ): Promise<PackChatStateV1> {
    const { review } = pending;
    try {
      await this.waitForPackChatAdmission(window, review.binding.workspaceId);
      active.packReferences = await this.validatePackChatReferences(
        review.message,
        pending.packReferences,
        active.controller.signal,
      );
      this.assertPackChatWorkspaceCurrent(window, workspace, review.binding);
      if (this.activePackChatRequests.get(window) !== active ||
          active.controller.signal.aborted) {
        throw new Error("The Pack Chat request changed before admission.");
      }
    } catch (error) {
      if (this.activePackChatRequests.get(window) === active) {
        this.activePackChatRequests.delete(window);
        this.publishActivePackChatRequest(window);
      }
      this.clearPackChatToolStatus(window);
      throw error;
    }
    let saved: PackChatStateV1;
    try {
      if (workspace.kind === "component" &&
          !workspace.workspace.service.currentSnapshot().candidate &&
          workspace.workspace.service.isPersisted() &&
          pending.mode !== "plan") {
        await this.saveComponentStarterDraft(window, workspace.workspace);
        const refreshedBinding = workspaceBinding(workspace.workspace.service.currentSnapshot());
        review.binding = refreshedBinding;
        active.review.binding = refreshedBinding;
      }
      saved = await this.options.store.loadChat(
        review.binding.workspaceId,
        this.packChatKind(workspace),
      );
    } catch (error) {
      if (this.activePackChatRequests.get(window) === active) {
        this.activePackChatRequests.delete(window);
        this.publishActivePackChatRequest(window);
      }
      this.clearPackChatToolStatus(window);
      throw error;
    }
    try {
      if (this.activePackChatRequests.get(window) !== active ||
          active.controller.signal.aborted) {
        throw new Error("The Pack Chat request changed before admission.");
      }
      this.assertPackChatWorkspaceCurrent(window, workspace, review.binding);
      if (saved.revision !== pending.stateRevision ||
          (!pending.preserveDraft && saved.draft !== review.message)) {
        throw new Error("The Pack Chat task changed. Review it again before sending.");
      }
      await this.mutatePackChat(window, review.binding.workspaceId, (current) => {
        const retainedBriefIds = new Set(current.changeSets
          .filter((item) => item.status === "proposed" && "brief" in item)
          .map((item) => item.changeSetId));
        return {
          ...current,
          draft: pending.preserveDraft ? current.draft : "",
          packReferences: pending.preserveDraft ? current.packReferences : [],
          messages: [
          ...current.messages.map((message) => message.choice?.status === "pending" &&
              !retainedBriefIds.has(message.choice.changeSetId ?? "")
            ? { ...message, choice: { ...message.choice, status: "superseded" as const } }
            : message),
          {
            messageId: `message-${randomUUID()}`,
            requestId: review.reviewId,
            role: "user" as const,
            text: review.message,
            status: "sending" as const,
            createdAt: new Date().toISOString(),
            ...(pending.packReferences.length ? { packReferences: pending.packReferences } : {}),
          },
          ].slice(-200),
          changeSets: pending.continuationOf
            ? current.changeSets
            : current.changeSets.map((changeSet) => changeSet.status === "proposed" &&
                  !("brief" in changeSet)
              ? { ...changeSet, status: "superseded" as const }
              : changeSet),
        };
      });
    } catch (error) {
      if (this.activePackChatRequests.get(window) === active) {
        this.activePackChatRequests.delete(window);
        this.publishActivePackChatRequest(window);
      }
      this.clearPackChatToolStatus(window);
      throw error;
    }
    if (this.pendingPackChatReviews.get(window) === pending) this.pendingPackChatReviews.delete(window);
    const progressBefore = workspace.kind === "component"
      ? componentPackProgress(workspace.workspace.service.currentSnapshot())
      : null;
    active.completion = this.runPackChatRequest(window, active);
    if (workspace.kind === "component") {
      active.dependencyBaseline =
        workspace.workspace.service.currentSnapshot().candidate?.output.dependencies ?? [];
    }
    if (workspace.kind !== "component" || pending.continuationOf || progressBefore === null ||
        pending.mode === "plan") {
      return active.completion;
    }
    active.completion = this.continueComponentPackWhileProgressing(
      window,
      workspace.workspace,
      review,
      active.completion,
      progressBefore,
      pending.mode === "autopilot"
        ? { turnId: review.reviewId, firstCount: 1, limit: 25, autopilot: true }
        : undefined,
    );
    return active.completion;
  }

  async stopPackChat(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackChatStateV1> {
    const request = packChatStopRequestSchemaV1.parse(requestValue);
    const choice = this.activePackChoiceRequests.get(window);
    if (choice?.owner.kind === "pack-workspace" &&
        samePackChatBinding(choice.owner.binding, request.binding) &&
        choice.requestId === request.requestId) {
      choice.controller.abort();
      this.fencePackChatAdmission(
        window,
        request.binding.workspaceId,
        packCaptureCoordinator.fence(`pack:${request.binding.workspaceId}`),
        choice.completion.then(() => undefined, () => undefined),
      );
      if (this.activePackChoiceRequests.get(window) === choice) {
        this.activePackChoiceRequests.delete(window);
      }
      this.clearPackChatToolStatus(window, choice.requestId);
      return this.options.store.loadChat(
        request.binding.workspaceId,
        this.packChatKindForWindow(window, request.binding.workspaceId),
      );
    }
    const active = this.activePackChatRequests.get(window);
    const continuation = this.componentContinuations.get(window);
    if (continuation && (continuation.requestId === request.requestId ||
        continuation.running?.requestId === request.requestId ||
        (active?.continuationOf === continuation.requestId && active.review.reviewId === request.requestId))) {
      // Stop wins over host continuation, also between turns.
      const wasWaitingForReview = Boolean(continuation.waitingForReview);
      const wasRunning = Boolean(continuation.running);
      this.clearComponentReviewPause(window);
      continuation.stopped = true;
      continuation.consumerCheckController?.abort();
      if (this.componentContinuations.get(window) === continuation) {
        this.componentContinuations.delete(window);
      }
      if (active && (active.review.reviewId === request.requestId || active.continuationOf === continuation.requestId)) {
        this.options.downloadSources?.cancelActiveForPack(request.binding.workspaceId);
        this.cancelPendingPackChatSteering(active);
        active.controller.abort();
        this.fencePackChatAdmission(
          window,
          request.binding.workspaceId,
          packCaptureCoordinator.fence(`pack:${request.binding.workspaceId}`),
          active.completion?.then(() => undefined, () => undefined),
        );
        this.activePackChatRequests.delete(window);
        this.publishActivePackChatRequest(window);
        this.clearPreparedPackChat(active);
        this.clearPackChatToolStatus(window);
        return this.markPackChatRequestStopped(window, active);
      }

      if (!wasWaitingForReview) this.publishActivePackChatRequest(window);
      if (wasWaitingForReview || wasRunning) {
        return this.mutatePackChat(window, request.binding.workspaceId, (state) => ({
          ...state,
          messages: [...state.messages, {
            messageId: `message-${randomUUID()}`,
            requestId: request.requestId,
            role: "assistant" as const,
            text: "Autopilot stopped. The captures remain available for review.",
            status: "stopped" as const,
            createdAt: new Date().toISOString(),
          }].slice(-200),
        }));
      }
      return this.options.store.loadChat(request.binding.workspaceId, "components");
    }
    if (!active || active.review.reviewId !== request.requestId ||
        (!samePackChatBinding(active.review.binding, request.binding) &&
          !(active.selfCommitDepth && active.review.binding.workspaceId === request.binding.workspaceId))) {
      throw new Error("The Pack Chat request changed before it could stop.");
    }
    this.options.downloadSources?.cancelActiveForPack(request.binding.workspaceId);
    this.cancelPendingPackChatSteering(active);
    active.controller.abort();
    this.fencePackChatAdmission(
      window,
      request.binding.workspaceId,
      packCaptureCoordinator.fence(`pack:${request.binding.workspaceId}`),
      active.completion?.then(() => undefined, () => undefined),
    );
    let iconStop: Promise<void> | undefined;
    if (active.workspace.kind === "icons" && active.requestedDownload) {
      const snapshot = active.workspace.service.currentSnapshot(window);
      if (snapshot?.creationTask?.status === "running") {
        iconStop = active.workspace.service.stopCreationTask(
          window,
          iconWorkspaceBinding(snapshot),
          snapshot.creationTask.taskId,
        ).then(() => undefined, () => undefined);
      }
    }
    this.fencePackChatAdmission(
      window,
      request.binding.workspaceId,
      iconStop,
    );
    if (active.completion) void active.completion.catch(() => undefined);
    if (this.activePackChatRequests.get(window) === active) {
      this.activePackChatRequests.delete(window);
      this.publishActivePackChatRequest(window);
    }
    this.clearPreparedPackChat(active);
    this.clearPackChatToolStatus(window, active.review.reviewId);
    if (continuation) {
      continuation.stopped = true;
      this.componentContinuations.delete(window);
    }
    return this.markPackChatRequestStopped(window, active);
  }

  async steerPackChat(
    window: ReferenceBrowserWindow,
    requestValue: unknown,
  ): Promise<PackChatSteerResultV1> {
    const request = packChatSteerRequestSchemaV1.parse(requestValue);
    const active = this.activePackChatRequests.get(window);
    const continuation = this.componentContinuations.get(window);
    if (!active ||
        active.review.reviewId !== request.requestId ||
        !samePackChatBinding(active.review.binding, request.binding) ||
        active.controller.signal.aborted ||
        continuation?.stopped ||
        !this.options.model.steerPackChatMessage) {
      throw new Error("The Pack Chat request changed before steering was admitted.");
    }
    if (active.pendingSteering) {
      throw new Error("The previous steering message is still being delivered.");
    }
    this.assertPackChatWorkspaceCurrent(window, active.workspace, request.binding);
    let interruptPending!: () => void;
    const interrupted = new Promise<never>((_resolve, reject) => {
      interruptPending = () => reject(
        new Error("The Pack Chat request ended before steering was consumed."),
      );
    });
    active.pendingSteering = {
      clientTurnId: request.clientTurnId,
      interrupt: interruptPending,
    };
    const currentCompletion = active.completion;
    const ended = (currentCompletion ?? Promise.resolve())
      .then(
        () => Promise.reject(new Error("The Pack Chat request ended before steering was consumed.")),
        () => Promise.reject(new Error("The Pack Chat request ended before steering was consumed.")),
      );
    const releasePending = () => {
      if (active.pendingSteering?.clientTurnId !== request.clientTurnId) return;
      const cancel = active.pendingSteering.cancel;
      delete active.pendingSteering.cancel;
      cancel?.();
      delete active.pendingSteering;
    };
    try {
      const delivery = this.options.model.steerPackChatMessage(
        request.binding.workspaceId,
        request.message,
        request.clientTurnId,
      );
      active.pendingSteering.cancel = delivery.cancel;
      const messageId = await Promise.race([delivery.admitted, ended, interrupted]);
      if (active.pendingSteering?.clientTurnId !== request.clientTurnId ||
          this.activePackChatRequests.get(window) !== active ||
          active.review.reviewId !== request.requestId ||
          active.controller.signal.aborted) {
        throw new Error("The Pack Chat request changed before steering was delivered.");
      }
      const consumed = await Promise.race([
        delivery.consumed,
        ended,
        interrupted,
      ]);
      if (consumed.delivery !== "steering" ||
          consumed.clientTurnId !== request.clientTurnId ||
          this.activePackChatRequests.get(window) !== active ||
          active.review.reviewId !== request.requestId ||
          active.controller.signal.aborted) {
        throw new Error("The Pack steering message changed before consumption.");
      }
      active.pendingSteering.messageId = messageId;
      releasePending();
      const chat = await this.mutatePackChat(window, request.binding.workspaceId, (state) => ({
        ...state,
        messages: state.messages.some((message) =>
          message.messageId === messageId ||
          message.clientTurnId === request.clientTurnId)
          ? state.messages
          : [...state.messages, {
              messageId,
              requestId: request.requestId,
              role: "user" as const,
              text: request.message,
              status: "complete" as const,
              delivery: "steering" as const,
              clientTurnId: request.clientTurnId,
              createdAt: new Date().toISOString(),
            }].slice(-200),
      }), () => {
        if (this.activePackChatRequests.get(window) !== active ||
            active.review.reviewId !== request.requestId ||
            active.controller.signal.aborted) {
          throw new Error("The Pack Chat owner changed before steering was recorded.");
        }
        this.assertPackChatWorkspaceCurrent(window, active.workspace, active.review.binding);
      });
      return {
        chat,
        messageId,
        clientTurnId: request.clientTurnId,
      };
    } finally {
      releasePending();
    }
  }

  async cancelIconPackChatForClose(window: ReferenceBrowserWindow, bindingValue: unknown): Promise<void> {
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    const iconWorkspace = this.options.getIconCollections?.();
    const snapshot = iconWorkspace?.currentSnapshot(window);
    if (!snapshot || !samePackChatBinding(binding, iconWorkspaceBinding(snapshot))) return;
    const pending = this.pendingPackChatReviews.get(window);
    if (pending && samePackChatBinding(pending.review.binding, binding)) {
      this.clearPendingPackChatReview(window);
    }
    const active = this.activePackChatRequests.get(window);
    if (!active || !samePackChatBinding(active.review.binding, binding)) return;
    this.cancelPendingPackChatSteering(active);
    active.controller.abort("window-closed");
    if (this.activePackChatRequests.get(window) === active) {
      this.activePackChatRequests.delete(window);
      this.publishActivePackChatRequest(window);
    }
    this.clearPreparedPackChat(active);
    this.clearPackChatToolStatus(window);
    await this.markPackChatRequestStopped(window, active);
    if (active.completion) void active.completion.catch(() => undefined);
  }

  async acceptPackChatChangeSet(
    window: ReferenceBrowserWindow,
    requestValue: unknown,
  ): Promise<PackChatStateV1> {
    if (this.activePackChatRequests.has(window)) {
      throw new Error("Stop or wait for the current Pack Chat request before approving a change.");
    }
    if (this.acceptingPackChatChangeSets.has(window)) {
      throw new Error("Wait for the current Pack Chat approval to finish.");
    }
    const operation = this.acceptPackChatChangeSetCore(window, requestValue, undefined, undefined, true);
    this.acceptingPackChatChangeSets.set(window, operation);
    try {
      return await operation;
    } catch (error) {
      const request = packChatChangeSetRequestSchemaV1.safeParse(requestValue);
      if (request.success) {
        await this.markPackChatChangeSetStale(
          window, request.data.binding.workspaceId, request.data.changeSetId);
      }
      throw error;
    } finally {
      if (this.acceptingPackChatChangeSets.get(window) === operation) {
        this.acceptingPackChatChangeSets.delete(window);
      }
    }
  }

  private async acceptPackChatChangeSetCore(
    window: ReferenceBrowserWindow,
    requestValue: unknown,
    ownedChoiceId?: string,
    guardedRequest?: ActivePackChatRequest,
    manualApproval = false,
  ): Promise<PackChatStateV1> {
    const requestGuard = guardedRequest
      ? {
          active: guardedRequest,
          requestId: guardedRequest.review.reviewId,
          signal: guardedRequest.controller.signal,
        }
      : undefined;
    const assertRequestCurrent = () => {
      if (!requestGuard) return;
      if (requestGuard.signal.aborted ||
          this.activePackChatRequests.get(window) !== requestGuard.active ||
          requestGuard.active.review.reviewId !== requestGuard.requestId) {
        throw new Error("Pack Chat request stopped or changed.");
      }
    };
    const request = {
      ...packChatChangeSetRequestSchemaV1.partial({ contentHash: true }).parse(requestValue),
      contentHash: (requestValue as { contentHash?: unknown } | null)?.contentHash,
    };
    const workspace = this.requirePackChatWorkspace(window, request.binding, true);
    const suppliedBinding = request.binding;
    request.binding = this.bindingForPackChatWorkspace(window, workspace);
    this.assertPackChatMigrationComplete(window, request.binding.workspaceId);
    const state = await this.options.store.loadChat(
      request.binding.workspaceId,
      this.packChatKind(workspace),
    );
    const changeSet = state.changeSets.find((item) => item.changeSetId === request.changeSetId);
    if (!changeSet) throw new Error("The Pack change set is no longer available.");
    if (changeSet.status !== "proposed") throw new Error("The Pack change set is no longer available.");
    const pendingChoice = state.messages.some((message) =>
      (message.choice?.status === "pending" || message.choice?.status === "resolving") &&
      message.choice?.changeSetId === changeSet.changeSetId);
    if (pendingChoice && !state.messages.some((message) =>
      message.choice?.choiceId === ownedChoiceId &&
      message.choice?.changeSetId === changeSet.changeSetId)) {
      throw new Error("Resolve the Pack choice card before applying this change.");
    }
    const dependencyBaseline = "candidate" in changeSet
      ? changeSet.dependencyBaseline ?? (
          requestGuard?.active.mode === "autopilot"
            ? requestGuard.active.dependencyBaseline
            : undefined
        )
      : undefined;
    const guardedPinRebase = Boolean(
      "candidate" in changeSet &&
      dependencyBaseline &&
      changeSet.packReferences?.length &&
      (
        (!requestGuard && manualApproval && changeSet.mode === "interactive" && changeSet.dependencyBaseline) ||
        (requestGuard?.active.mode === "autopilot")
      ),
    );
    const currentCandidate = workspace.kind === "component"
      ? workspace.workspace.service.currentSnapshot().candidate
      : undefined;
    const pinTargetStale = guardedPinRebase && "candidate" in changeSet && (
      !currentCandidate ||
      changeSet.binding.candidateId !== currentCandidate.candidateId ||
      changeSet.binding.candidateId !== request.binding.candidateId ||
      changeSet.candidate.identity.packId !== currentCandidate.output.identity.packId
    );
    const stale = changeSet.binding.workspaceId !== request.binding.workspaceId ||
      !hasCurrentContentHash(request, packChatStoredContentHash(changeSet)) ||
      (guardedPinRebase
        ? !samePackChatBinding(suppliedBinding, request.binding) || pinTargetStale
        : !samePackChatBinding(changeSet.binding, request.binding)) ||
      ("brief" in changeSet && changeSet.briefHash !== packBriefHash(changeSet.brief)) ||
      ("change" in changeSet && changeSet.changeHash !== packChatChangeHash(changeSet.change));
    if (stale) {
      const state = await this.mutatePackChat(window, request.binding.workspaceId, (current) => ({
        ...current,
        messages: current.messages.map((item) => {
          const choice = item.choice;
          if (!choice || choice.choiceId !== ownedChoiceId) return item;
          return {
            ...item,
            choice: {
              ...choice,
              status: "stale" as const,
              staleReason: "The Pack changed after this approval was created.",
            },
          };
        }),
        changeSets: current.changeSets.map((item) =>
          item.changeSetId === changeSet.changeSetId ? { ...item, status: "stale" } : item),
      }));
      if (ownedChoiceId) {
        throw new Error("The approved Pack change is stale.");
      }
      return state;
    }
    assertRequestCurrent();
    await this.validatePackPinReferences(
      changeSet,
      state,
      requestGuard?.signal,
    );
    assertRequestCurrent();
    if ("candidate" in changeSet && changeSet.mode === "interactive") {
      const owner = this.options.browserOwners.getBinding(window);
      if (!owner || owner.workspaceId !== request.binding.workspaceId ||
          owner.revision !== request.binding.expectedWorkspaceRevision) {
        throw new Error("The Pack workspace owner changed.");
      }
    }
    if ("candidate" in changeSet && this.activePackChatRequests.get(window)?.controller.signal.aborted) {
      throw new Error("Pack Chat request stopped.");
    }
    if ("candidate" in changeSet && changeSet.mode === "plan") {
      throw new Error("Plan mode does not change Pack pins. Switch mode before approving the exact dependency edit.");
    }
    if (workspace.kind === "icons") {
      if (!("change" in changeSet)) throw new Error("The icon Pack response is invalid.");
      const snapshot = this.requireIconPackChatSnapshot(window, workspace, request.binding);
      if (changeSet.change.kind === "update-brief") {
        await workspace.service.updateBrief(window, {
          binding: request.binding,
          version: changeSet.change.version,
          intendedContents: changeSet.change.intendedContents,
          references: changeSet.change.references,
          sourceLabel: changeSet.change.sourceLabel,
        });
      } else if (changeSet.change.kind === "set-source-label") {
        await workspace.service.updateBrief(window, {
          binding: request.binding,
          version: snapshot.brief.version,
          intendedContents: snapshot.brief.intendedContents,
          references: snapshot.references.map((reference) => reference.url),
          sourceLabel: changeSet.change.sourceLabel,
        });
      } else if (changeSet.change.kind === "select-icons") {
        const available = new Set(snapshot.assets.map((asset) => asset.assetId));
        if (changeSet.change.assetIds.some((assetId) => !available.has(assetId))) {
          throw new Error("The icon selection proposal refers to an asset outside this collection.");
        }
        await workspace.service.selectAssets(window, {
          binding: request.binding,
          assetIds: changeSet.change.assetIds,
        });
      } else if (changeSet.change.kind === "replace-source") {
        const change = changeSet.change;
        const target = snapshot.assets.find((asset) => asset.assetId === change.assetId);
        if (!target?.selected) throw new Error("Select the source icon before replacing it.");
        const previousAssets = new Set(snapshot.assets.map((asset) => asset.assetId));
        const withOriginals = await workspace.service.addFiles(window, {
          binding: request.binding,
          sourceLabel: change.sourceLabel,
        });
        const replacementIds = withOriginals.assets
          .filter((asset) => !previousAssets.has(asset.assetId))
          .map((asset) => asset.assetId);
        if (!replacementIds.length) return state;
        const assetIds = withOriginals.assets
          .filter((asset) => asset.selected && asset.assetId !== target.assetId)
          .map((asset) => asset.assetId);
        await workspace.service.selectAssets(window, {
          binding: iconWorkspaceBinding(withOriginals),
          assetIds,
        });
      } else if (changeSet.change.kind === "acquire-browser-assets") {
        await workspace.service.addBrowserAssets(window, {
          binding: request.binding,
          sourceLabel: changeSet.change.sourceLabel,
          assets: changeSet.change.assets,
        }, this.activePackChatRequests.get(window)
          ? { signal: this.activePackChatRequests.get(window)!.controller.signal }
          : undefined);
      } else if (changeSet.change.kind === "acquire-browser-inventory") {
        await workspace.service.addBrowserInventory(window, {
          binding: request.binding,
          sourceLabel: changeSet.change.sourceLabel,
          pageUrl: changeSet.change.pageUrl,
          inventoryHash: changeSet.change.inventoryHash,
          expectedCount: changeSet.change.expectedCount,
        }, this.activePackChatRequests.get(window)
          ? { signal: this.activePackChatRequests.get(window)!.controller.signal }
          : undefined);
      }
      this.assertIconPackChatOwnerCurrent(window, workspace, request.binding.workspaceId);
    } else if ("brief" in changeSet) {
      const snapshot = workspace.workspace.service.currentSnapshot();
      if (JSON.stringify(changeSet.brief.sourceIds) !== JSON.stringify(snapshot.brief.sourceIds)) {
        throw new Error("Use Pack Chat to add or remove a reference.");
      }
      workspace.workspace.service.updateBrief(changeSet.brief, request.binding);
      if (window.isDestroyed() || this.openWorkspaces.get(window) !== workspace.workspace) {
        throw new Error("The Pack workspace owner changed.");
      }
      const updatedBrief = workspace.workspace.service.currentSnapshot();
      await workspace.workspace.service.saveBrief(
        workspaceBinding(updatedBrief),
        () => {
          if (window.isDestroyed() || this.openWorkspaces.get(window) !== workspace.workspace) {
            throw new Error("The Pack workspace owner changed.");
          }
        },
      );
    } else if ("change" in changeSet) {
      if (changeSet.change.kind === "add-reference") {
        const owner = this.options.browserOwners.getBinding(window);
        if (!owner || owner.workspaceId !== request.binding.workspaceId ||
            owner.revision !== request.binding.expectedWorkspaceRevision) {
          throw new Error("The Pack workspace owner changed.");
        }
        await this.saveReference(window, changeSet.change.url, owner);
      } else if (changeSet.change.kind === "remove-reference") {
        const referenceId = changeSet.change.referenceId;
        const snapshot = workspace.workspace.service.currentSnapshot();
        if (!snapshot.brief.sourceIds.includes(referenceId)) {
          throw new Error("The Pack reference is no longer in scope.");
        }
        workspace.workspace.service.updateBrief({
          ...snapshot.brief,
          sourceIds: snapshot.brief.sourceIds.filter((id) => id !== referenceId),
        }, request.binding);
        const updated = workspace.workspace.service.currentSnapshot();
        await workspace.workspace.service.saveBrief(
          workspaceBinding(updated),
          () => {
            if (window.isDestroyed() || this.openWorkspaces.get(window) !== workspace.workspace) {
              throw new Error("The Pack workspace owner changed.");
            }
          },
        );
      } else if (changeSet.change.kind === "capture-setup") {
        const change = changeSet.change;
        const snapshot = workspace.workspace.service.currentSnapshot();
        const references = await this.options.store.listReferences(snapshot.workspaceId);
        if (!snapshot.brief.sourceIds.includes(change.referenceId) ||
            !references.some((reference) => reference.referenceId === change.referenceId)) {
          throw new Error("The capture setup reference is outside the current Pack brief.");
        }
        if (!snapshot.brief.surfaces.some((surface) => surface.surfaceId === change.surfaceId)) {
          throw new Error("The capture setup surface is outside the current Pack brief.");
        }
        if (!snapshot.brief.requestedCompatibility.renderProfiles.some(
          (profile) => profile.profileId === change.profileId,
        )) {
          throw new Error("The capture setup profile is outside the current Pack compatibility.");
        }
        this.assertPackChatWorkspaceCurrent(window, workspace, request.binding);
      }
    } else {
      if (!("candidate" in changeSet) ||
          changeSet.candidateHash !== computePackCandidateHash(changeSet.candidate, sha256)) {
        return this.mutatePackChat(window, request.binding.workspaceId, (current) => ({
          ...current,
          changeSets: current.changeSets.map((item) =>
            item.changeSetId === changeSet.changeSetId ? { ...item, status: "stale" } : item),
        }));
      }
      const snapshot = workspace.workspace.service.currentSnapshot();
      const candidate = validatePackCandidateOutput(changeSet.candidate, candidateSelection(snapshot));
      if (JSON.stringify(candidate.identity.product) !== JSON.stringify(snapshot.brief.product) ||
          JSON.stringify(candidate.compatibility) !== JSON.stringify(snapshot.brief.requestedCompatibility)) {
        throw new Error("The Pack change set does not match the current product brief.");
      }
      const current = workspace.workspace.service.currentSnapshot();
      let candidateToApply = candidate;
      if (guardedPinRebase) {
        const baseline = new Map(dependencyBaseline!.map((pin) =>
          [pin.packId, pin]));
        const currentPins = new Map(
          (current.candidate?.output.dependencies ?? []).map((pin) => [pin.packId, pin]),
        );
        const proposedPins = new Map(candidate.dependencies.map((pin) => [pin.packId, pin]));
        for (const reference of changeSet.packReferences ?? []) {
          const before = baseline.get(reference.packId);
          const now = currentPins.get(reference.packId);
          const proposed = proposedPins.get(reference.packId);
          const same = samePackDependencyPin(before, now);
          const alreadyApplied = samePackDependencyPin(now, proposed);
          if (!same && !alreadyApplied) {
            throw new Error(
              `The ${reference.name} dependency changed while its pin proposal was being applied.`,
            );
          }
        }
        const pinnedIds = new Set(changeSet.packReferences?.map((reference) => reference.packId));
        const currentDependencies = current.candidate?.output.dependencies ?? [];
        candidateToApply = validatePackCandidateOutput({
          ...current.candidate!.output,
          dependencies: [
            ...currentDependencies.map((pin) =>
              pinnedIds.has(pin.packId) ? proposedPins.get(pin.packId)! : pin),
            ...candidate.dependencies.filter((pin) =>
              pinnedIds.has(pin.packId) && !currentPins.has(pin.packId)),
          ],
        }, candidateSelection(current));
      }
      const candidateChanged = current.candidate?.contentHash !==
        computePackCandidateHash(candidateToApply, sha256);
      if (candidateChanged) workspace.workspace.service.replaceCandidate(candidateToApply, workspaceBinding(current));
      const appliedHash = computePackCandidateHash(
        workspace.workspace.service.currentSnapshot().candidate!.output,
        sha256,
      );
      if (window.isDestroyed() || this.openWorkspaces.get(window) !== workspace.workspace) {
        throw new Error("The Pack workspace owner changed.");
      }
      if ("packReferences" in changeSet && changeSet.packReferences?.length) {
        const updated = workspace.workspace.service.currentSnapshot();
        const updatedBinding = workspaceBinding(updated);
        const previousCandidate = snapshot.candidate?.output;
        try {
          await workspace.workspace.service.saveDraft(
            updatedBinding,
            () => {
              assertRequestCurrent();
              this.assertSaveOwnerCurrent(window, workspace.workspace, updatedBinding);
            },
          );
        } catch (error) {
          const currentWorkspace = this.openWorkspaces.get(window);
          if (candidateChanged && currentWorkspace === workspace.workspace && previousCandidate) {
            const current = currentWorkspace.service.currentSnapshot();
            if (current.candidate?.contentHash === appliedHash) {
              currentWorkspace.service.replaceCandidate(
                previousCandidate,
                workspaceBinding(current),
              );
            }
          }
          throw error;
        }
      }
    }
    return this.mutatePackChat(window, request.binding.workspaceId, (current) => ({
      ...current,
      changeSets: current.changeSets.map((item) =>
        item.changeSetId === changeSet.changeSetId ? { ...item, status: "accepted" } : item),
    }));
  }

  async rejectPackChatChangeSet(
    window: ReferenceBrowserWindow,
    requestValue: unknown,
  ): Promise<PackChatStateV1> {
    const request = {
      ...packChatChangeSetRequestSchemaV1.partial({ contentHash: true }).parse(requestValue),
      contentHash: (requestValue as { contentHash?: unknown } | null)?.contentHash,
    };
    const workspace = this.requirePackChatWorkspace(window, request.binding, true);
    this.assertPackChatMigrationComplete(window, request.binding.workspaceId);
    const state = await this.options.store.loadChat(
      request.binding.workspaceId,
      this.packChatKind(workspace),
    );
    const changeSet = state.changeSets.find((item) => item.changeSetId === request.changeSetId);
    if (!changeSet) {
      throw new Error("The Pack change set is no longer available.");
    }
    if (!hasCurrentContentHash(request, packChatStoredContentHash(changeSet))) {
      return this.markPackChatChangeSetStale(
        window, request.binding.workspaceId, request.changeSetId);
    }
    if (("change" in changeSet &&
          packChatChangeHash(changeSet.change) !== changeSet.changeHash) ||
        ("brief" in changeSet &&
          packBriefHash(changeSet.brief) !== changeSet.briefHash) ||
        ("candidate" in changeSet &&
          computePackCandidateHash(changeSet.candidate, sha256) !== changeSet.candidateHash)) {
      throw new Error("The Pack change set changed before it could be rejected.");
    }
    return this.mutatePackChat(window, request.binding.workspaceId, (current) => ({
      ...current,
      changeSets: current.changeSets.map((item) =>
        item.changeSetId === request.changeSetId && item.status === "proposed"
          ? { ...item, status: "rejected" }
          : item),
    }));
  }

  async resolvePackChoice(
    window: ReferenceBrowserWindow,
    requestValue: unknown,
  ): Promise<ResolvePackChoiceResultV1> {
    let request = {
      ...resolvePackChoiceRequestSchemaV1.partial({ contentHash: true }).parse(requestValue),
      contentHash: String((requestValue as { contentHash?: unknown } | null)?.contentHash ?? ""),
    };
    if (request.owner.kind === "pack-intake" && !this.packIntakes.has(window)) {
      const workspace = this.currentPackChatWorkspace(window);
      if (workspace) {
        const snapshot = workspace.kind === "icons"
          ? workspace.service.currentSnapshot(window)!
          : workspace.workspace.service.currentSnapshot();
        request = {
          ...request,
          owner: { kind: "pack-workspace", binding: packChatBinding(snapshot) },
        };
      }
    } else if (request.owner.kind === "pack-workspace" &&
        !this.currentPackChatWorkspace(window)) {
      const intake = this.packIntakes.get(window);
      if (intake?.messages.some((message) =>
        message.choice?.choiceId === request.choiceId)) {
        request = {
          ...request,
          owner: {
            kind: "pack-intake",
            intakeId: intake.intakeId,
            revision: intake.revision,
          },
        };
      }
    }
    if (request.owner.kind === "pack-intake") {
      const state = this.requirePackIntake(window, request.owner.intakeId);
      const card = state.messages.find((message) =>
        message.choice?.choiceId === request.choiceId)?.choice;
      if (card && !hasCurrentContentHash(request, card.contentHash)) {
        const updated = packIntakeStateSchemaV1.parse({
          ...state,
          revision: state.revision + 1,
          messages: state.messages.map((message) =>
            message.choice?.choiceId === request.choiceId
              ? {
                  ...message,
                  choice: {
                    ...message.choice,
                    status: "stale",
                    staleReason: "The Pack choice changed. Retry in Chat.",
                  },
                }
              : message),
        });
        this.setPackIntake(window, updated);
        return { kind: "pack-intake", state: structuredClone(updated), activeRequestId: null };
      }
    } else {
      const workspace = this.requirePackChatWorkspace(window, request.owner.binding, true);
      const state = await this.options.store.loadChat(
        request.owner.binding.workspaceId, this.packChatKind(workspace));
      const card = state.messages.find((message) =>
        message.choice?.choiceId === request.choiceId)?.choice;
      if (card && !hasCurrentContentHash(request, card.contentHash)) {
        const chat = await this.markWorkspaceChoiceStale(
          window,
          request.owner.binding.workspaceId,
          request.choiceId,
          "The Pack choice changed. Retry in Chat.",
        );
        return {
          kind: "pack-workspace",
          snapshot: workspace.kind === "icons"
            ? workspace.service.currentSnapshot(window)!
            : workspace.workspace.service.currentSnapshot(),
          chat,
          activeRequestId: null,
        };
      }
      if (workspace.kind === "component" && card?.options.some((option) =>
        option.optionId === request.optionId && option.optionId === "continue-pack")) {
        assertPackChatEvidenceLimit(workspace.workspace.service.currentSnapshot());
      }
    }
    if (this.activePackChoiceRequests.has(window)) {
      throw new Error("A Pack choice is already being resolved.");
    }
    const controller = new AbortController();
    const active: ActivePackChoiceRequest = {
      controller,
      requestId: `choice-request-${request.choiceId}`,
      owner: request.owner,
      completion: null as unknown as Promise<ResolvePackChoiceResultV1>,
    };
    this.activePackChoiceRequests.set(window, active);
    const completion = (async () => {
      try {
        let card!: PackChoiceCardV1;
        let change: PackChatStateV1["changeSets"][number] |
          NonNullable<PackIntakeStateV1["changeSets"]>[number] | undefined;
        let option!: PackChoiceCardV1["options"][number];
        let storedContinueChoice = false;
        if (request.owner.kind === "pack-intake") {
          const reserved = this.reserveIntakeChoice(
            this.requirePackIntake(window, request.owner.intakeId), request);
          card = reserved.card;
          option = reserved.option;
          change = reserved.change;
          this.setPackIntake(window, reserved.state);
        } else {
          const workspace = this.requirePackChatWorkspace(window, request.owner.binding, true);
          request.owner.binding = this.bindingForPackChatWorkspace(window, workspace);
          this.assertPackChatMigrationComplete(window, request.owner.binding.workspaceId);
          await this.mutatePackChat(window, request.owner.binding.workspaceId, (state) => {
            const reserved = this.reserveWorkspaceChoice(state, request);
            card = reserved.card;
            option = reserved.option;
            change = reserved.change;
            storedContinueChoice = reserved.storedContinueChoice;
            return reserved.state;
          });
        }
        active.requestId = card.requestId;
        if (request.owner.kind === "pack-workspace") {
          this.publishPackChatToolStatus(window, {
            workspaceId: request.owner.binding.workspaceId,
            workspaceKind: this.packChatKindForWindow(window, request.owner.binding.workspaceId),
            taskId: card.requestId,
            status: "running",
          });
        }
        if (controller.signal.aborted) throw new Error("Pack choice stopped.");
        return request.owner.kind === "pack-intake"
          ? await this.resolvePackIntakeChoice(window, request as Parameters<
              PackCreatorWorkspaceService["resolvePackIntakeChoice"]
            >[1], card, option,
              change as NonNullable<PackIntakeStateV1["changeSets"]>[number] | undefined,
              controller.signal, card.modelId)
          : await this.resolvePackWorkspaceChoice(window, request as Parameters<
              PackCreatorWorkspaceService["resolvePackWorkspaceChoice"]
            >[1], card, option,
              change as PackChatStateV1["changeSets"][number] | undefined,
              controller.signal, storedContinueChoice);
      } catch (error) {
        await this.settleFailedPackChoice(window, active, request.choiceId, controller.signal.aborted)
          .catch(() => undefined);
        throw error;
      } finally {
        if (this.activePackChoiceRequests.get(window) === active) {
          this.activePackChoiceRequests.delete(window);
        }
        this.clearPackChatToolStatus(window);
      }
    })();
    active.completion = completion;
    return completion;
  }

  private reserveIntakeChoice(
    state: PackIntakeStateV1,
    request: import("../shared/pack-chat.js").ResolvePackChoiceRequestV1,
  ): { state: PackIntakeStateV1; card: PackChoiceCardV1; option: PackChoiceCardV1["options"][number];
    change: NonNullable<PackIntakeStateV1["changeSets"]>[number] | undefined } {
    if (request.owner.kind !== "pack-intake" ||
        state.intakeId !== request.owner.intakeId) {
      throw new Error("The Pack choice owner changed.");
    }
    const message = state.messages.find((item) => item.choice?.choiceId === request.choiceId);
    const card = message?.choice;
    const option = card?.options.find((item) => item.optionId === request.optionId);
    const change = state.changeSets?.find((item) => item.changeSetId === card?.changeSetId);
    if (!card || !option || card.owner.kind !== "pack-intake" ||
        card.owner.intakeId !== request.owner.intakeId || card.status !== "pending") {
      throw new Error("The Pack choice has already been handled.");
    }
    if (!hasCurrentContentHash(request, card.contentHash)) {
      throw new Error("The Pack choice is stale. Retry in Chat.");
    }
    if (option.effect === "approve-change" &&
        (change?.status !== "proposed" ||
          packChatChangeHash(change.change) !== change.changeHash)) {
      throw new Error("The approval choice has no validated Pack change.");
    }
    return {
      card, option, change,
      state: packIntakeStateSchemaV1.parse({
        ...state,
        revision: state.revision + 1,
        messages: state.messages.map((item) => item.choice?.choiceId === request.choiceId
          ? { ...item, choice: { ...item.choice, status: "resolving", selectedOptionId: option.optionId } }
          : item),
      }),
    };
  }

  private reserveWorkspaceChoice(
    state: PackChatStateV1,
    request: import("../shared/pack-chat.js").ResolvePackChoiceRequestV1,
  ): { state: PackChatStateV1; card: PackChoiceCardV1; option: PackChoiceCardV1["options"][number];
    change: PackChatStateV1["changeSets"][number] | undefined; storedContinueChoice: boolean } {
    const message = state.messages.find((item) => item.choice?.choiceId === request.choiceId);
    const card = message?.choice;
    const option = card?.options.find((item) => item.optionId === request.optionId);
    const change = state.changeSets.find((item) => item.changeSetId === card?.changeSetId);
    if (!card || !option || request.owner.kind !== "pack-workspace" ||
        card.owner.kind !== "pack-workspace" ||
        card.owner.binding.workspaceId !== request.owner.binding.workspaceId ||
        card.status !== "pending") {
      throw new Error("The Pack choice has already been handled.");
    }
    if (!hasCurrentContentHash(request, card.contentHash)) {
      throw new Error("The Pack choice is stale. Retry in Chat.");
    }
    if (option.effect === "approve-change" &&
        (change?.status !== "proposed" ||
          !change ||
          ("change" in change
            ? packChatChangeHash(change.change) !== change.changeHash
            : "brief" in change
              ? packBriefHash(change.brief) !== change.briefHash
              : computePackCandidateHash(change.candidate, sha256) !== change.candidateHash))) {
      throw new Error("The approval choice has no validated Pack change.");
    }

    return {
      card, option, change,
      storedContinueChoice: isStoredComponentContinueChoice(message, card),
      state: {
        ...state,
        messages: state.messages.map((item) => item.choice?.choiceId === request.choiceId
          ? { ...item, choice: { ...item.choice, status: "resolving", selectedOptionId: option.optionId } }
          : item),
      },
    };
  }

  private async settleFailedPackChoice(
    window: ReferenceBrowserWindow,
    active: ActivePackChoiceRequest,
    choiceId: string,
    aborted: boolean,
  ): Promise<void> {
    if (active.owner.kind === "pack-intake") {
      const state = this.packIntakes.get(window);
      if (!state) {
        const migrated = this.options.browserOwners.getBinding(window);
        if (!migrated) return;
        active.owner = { kind: "pack-workspace", binding: {
          workspaceId: migrated.workspaceId,
          expectedWorkspaceRevision: migrated.revision,
          requestId: null,
          candidateId: null,
          expectedCandidateRevision: null,
          candidateHash: null,
          browserEpoch: null,
        } };
        await this.markWorkspaceChoiceStale(window, migrated.workspaceId, choiceId,
          aborted ? "The Pack choice stopped." : "This choice could not be applied. Ask the Pack Chat to propose the change again.");
        return;
      }
      const currentOwner = this.options.browserOwners.getBrowserBinding(window);
      if (currentOwner?.kind === "pack-workspace") {
        this.options.browserOwners.bindIntake(window, state.intakeId, state.revision);
      }
      const linkedChangePending = state.changeSets?.some((item) => item.status === "proposed" &&
        state.messages.some((message) => message.choice?.choiceId === choiceId &&
          message.choice.changeSetId === item.changeSetId));
      const pending = !aborted && Boolean(linkedChangePending);
      this.setPackIntake(window, packIntakeStateSchemaV1.parse({
        ...state, revision: state.revision + 1,
        messages: state.messages.map((message) => message.choice?.choiceId === choiceId
          ? { ...message, choice: { ...message.choice,
              status: pending ? "pending" : "stale",
              ...(pending ? {} : { staleReason: aborted ? "The Pack choice stopped." : "This choice could not be applied. Ask the Pack Chat to propose the change again." }),
            } } : message),
        changeSets: state.changeSets?.map((item) => item.status === "proposed" && !pending &&
          state.messages.some((message) => message.choice?.choiceId === choiceId &&
            message.choice.changeSetId === item.changeSetId)
          ? { ...item, status: "stale" } : item),
      }));
      return;
    }
    await this.markWorkspaceChoiceStale(window, active.owner.binding.workspaceId, choiceId,
      aborted ? "The Pack choice stopped." : "This choice could not be applied. Ask the Pack Chat to propose the change again.");
  }

  private async resolvePackIntakeChoice(
    window: ReferenceBrowserWindow,
    request: import("../shared/pack-chat.js").ResolvePackChoiceRequestV1 & {
      owner: Extract<import("../shared/pack-chat.js").ResolvePackChoiceRequestV1["owner"], { kind: "pack-intake" }>;
    },
    card: PackChoiceCardV1,
    option: PackChoiceCardV1["options"][number],
    change: NonNullable<PackIntakeStateV1["changeSets"]>[number] | undefined,
    signal: AbortSignal,
    modelId?: string,
  ): Promise<ResolvePackChoiceResultV1> {
    const state = this.requirePackIntake(window, request.owner.intakeId);
    if (option.effect === "answer" || option.effect === "retry-discovery") {
      if (option.effect === "retry-discovery" && this.options.rediscoverIconInventory) {
        await this.options.rediscoverIconInventory(window, `intake:${state.intakeId}`);
      }
      return this.resolveIntakeChoiceWithContinuation(window, state, card, option, modelId, signal);
    }
    if (option.effect === "skip") {
      return { kind: "pack-intake", state: this.finishIntakeChoice(
        window, state, card, option, change, "resolved"), activeRequestId: null };
    }
    if (!change) throw new Error("The approved Pack change is unavailable.");
    const snapshot = await this.createPackWorkspaceFromIntake(window, {
      intakeId: state.intakeId,
      revision: this.requirePackIntake(window, state.intakeId).revision,
    });
    let binding = packChatBinding(snapshot);
    const active = this.activePackChoiceRequests.get(window);
    if (active) (active as ActivePackChoiceRequest).owner = { kind: "pack-workspace", binding };
    const migratedChat = await this.options.store.loadChat(snapshot.workspaceId, "icons");
    const migratedCard = migratedChat.messages.find((message) => message.choice?.choiceId === card.choiceId)?.choice;
    if (migratedCard?.status === "stale") {
      return { kind: "pack-workspace", snapshot, chat: migratedChat, activeRequestId: null };
    }
    await this.acceptMigratedIntakeChange(window, binding, change, signal);
    const refreshed = this.currentChoiceSnapshot(window, binding);
    binding = packChatBinding(refreshed);
    if (active) (active as ActivePackChoiceRequest).owner = { kind: "pack-workspace", binding };
    await this.resolveWorkspaceChoiceRecord(window, snapshot.workspaceId, card.choiceId, option.optionId, "resolved");
    const chat = await this.continueAfterChoice(
      window, binding, modelId, card.requestId, "Acquisition completed.", signal);
    return { kind: "pack-workspace", snapshot: this.currentChoiceSnapshot(window, binding),
      chat, activeRequestId: null };
  }

  private async resolvePackWorkspaceChoice(
    window: ReferenceBrowserWindow,
    request: import("../shared/pack-chat.js").ResolvePackChoiceRequestV1 & {
      owner: Extract<import("../shared/pack-chat.js").ResolvePackChoiceRequestV1["owner"], { kind: "pack-workspace" }>;
    },
    card: PackChoiceCardV1,
    option: PackChoiceCardV1["options"][number],
    change: PackChatStateV1["changeSets"][number] | undefined,
    signal: AbortSignal,
    storedContinueChoice: boolean,
  ): Promise<ResolvePackChoiceResultV1> {
    let binding = request.owner.binding;
    const modelId = card.modelId;
    const approval = this.componentContinueApprovals.get(window);
    const matchesApproval = approval?.choiceId === card.choiceId;
    if ((matchesApproval || storedContinueChoice) &&
        (option.optionId === "continue-pack" || option.optionId === "stop-pack")) {
      const workspace = this.openWorkspaces.get(window);
      if (matchesApproval) this.componentContinueApprovals.delete(window);
      const chat = await this.mutatePackChat(window, binding.workspaceId, (state) => ({
        ...state,
        messages: state.messages.map((message) => message.choice?.choiceId === card.choiceId
          ? { ...message, choice: { ...message.choice, status: "resolved" } } : message),
      }));
      const activeRequestId = option.optionId === "stop-pack" ? null
        : matchesApproval && card.owner.kind === "pack-workspace" &&
          samePackChatBinding(approval.binding, card.owner.binding)
          ? await this.continueApprovedComponentPack(window, approval, chat, signal)
          : undefined;
      const currentSnapshot = () => {
        if (this.openWorkspaces.get(window) !== workspace) throw new Error("The Pack workspace changed.");
        return this.currentChoiceSnapshot(window, binding);
      };
      if (activeRequestId === undefined) {
        const stale = await this.markWorkspaceChoiceStale(window, binding.workspaceId, card.choiceId,
          "This continuation approval expired. Select Interactive or Autopilot in Pack Chat, then send a new message to continue.");
        return { kind: "pack-workspace", snapshot: currentSnapshot(),
          chat: stale, activeRequestId: null };
      }
      return { kind: "pack-workspace", snapshot: currentSnapshot(),
        chat, activeRequestId };
    }
    this.requirePackChatWorkspace(window, binding);
    if (option.effect === "skip") {
      await this.mutatePackChat(window, binding.workspaceId, (state) => ({
        ...state,
        messages: state.messages.map((message) => message.choice?.choiceId === card.choiceId
          ? { ...message, choice: { ...message.choice, status: "resolved" } } : message),
        changeSets: state.changeSets.map((item) => item.changeSetId === card.changeSetId &&
          item.status === "proposed" ? { ...item, status: "rejected" } : item),
      }));
      const chat = await this.options.store.loadChat(binding.workspaceId, this.packChatKindForWindow(
        window, binding.workspaceId));
      return { kind: "pack-workspace", snapshot: this.currentChoiceSnapshot(window, binding),
        chat, activeRequestId: null };
    }
    if (option.effect === "answer" || option.effect === "retry-discovery") {
      if (option.effect === "retry-discovery" && this.options.rediscoverIconInventory) {
        await this.options.rediscoverIconInventory(
          window,
          `pack:${binding.workspaceId}`,
        );
      }
      await this.resolveWorkspaceChoiceRecord(window, binding.workspaceId, card.choiceId, option.optionId, "resolved");
      const chat = await this.continueAfterChoice(
        window, binding, modelId, card.requestId, `Selected option: ${option.label}`, signal);
      return { kind: "pack-workspace", snapshot: this.currentChoiceSnapshot(window, binding),
        chat, activeRequestId: null };
    }
    if (!change || change.status !== "proposed" || ("change" in change &&
        packChatChangeHash(change.change) !== change.changeHash)) {
      await this.markWorkspaceChoiceStale(window, binding.workspaceId, card.choiceId, "The approved change changed.");
      throw new Error("The approved Pack change is stale.");
    }
    if (card.target) {
      const pending = this.pendingBrowserCaptures.get(window)?.get(card.target.captureId);
      if (!pending || pending.capture.sha256 !== card.target.sha256 || !sameBinding(pending.binding, binding)) {
        await this.markWorkspaceChoiceStale(window, binding.workspaceId, card.choiceId, "The capture changed.");
        throw new Error("The capture target changed.");
      }
    }
    const isAcquisition = "change" in change &&
      (change.change.kind === "acquire-browser-assets" || change.change.kind === "acquire-browser-inventory");
    try {
      if (isAcquisition) {
        await this.acceptPackChatChangeSetForChoice(window, binding, change, signal);
      } else {
        await this.acceptPackChatChangeSetCore(window, {
          binding,
          changeSetId: change.changeSetId,
          contentHash: card.contentHash,
        }, card.choiceId, undefined, true);
      }
    } catch (error) {
      await this.markWorkspaceChoiceStale(window, binding.workspaceId, card.choiceId,
        signal.aborted ? "The Pack choice stopped." : "This choice could not be applied. Ask the Pack Chat to propose the change again.");
      throw error;
    }
    let refreshed = this.currentChoiceSnapshot(window, binding);
    binding = packChatBinding(refreshed);
    const active = this.activePackChoiceRequests.get(window);
    if (active) (active as ActivePackChoiceRequest).owner = { kind: "pack-workspace", binding };
    await this.resolveWorkspaceChoiceRecord(window, binding.workspaceId, card.choiceId, option.optionId, "resolved");
    const chat = await this.continueAfterChoice(window, binding, modelId, card.requestId,
      "Approved operation completed.", signal,
      "candidate" in change ? change.mode : undefined);
    refreshed = this.currentChoiceSnapshot(window, binding);
    return { kind: "pack-workspace", snapshot: refreshed, chat, activeRequestId: null };
  }

    private finishIntakeChoice(
      window: ReferenceBrowserWindow,
      state: PackIntakeStateV1,
      card: PackChoiceCardV1,
      option: PackChoiceCardV1["options"][number],
      change: NonNullable<PackIntakeStateV1["changeSets"]>[number] | undefined,
      status: "resolved" | "stale",
    ): PackIntakeStateV1 {
      const updated = packIntakeStateSchemaV1.parse({
        ...state,
        revision: state.revision + 1,
        messages: state.messages.map((message) =>
          message.choice?.choiceId === card.choiceId
            ? {
                ...message,
                choice: {
                  ...message.choice,
                  status,
                  selectedOptionId: option.optionId,
                },
              }
            : message),
        changeSets: state.changeSets?.map((item) =>
          item.changeSetId === change?.changeSetId && item.status === "proposed"
            ? { ...item, status: option.effect === "skip" ? "rejected" : "stale" }
            : item),
      });
      this.setPackIntake(window, updated);
      return updated;
    }

    private async resolveIntakeChoiceWithContinuation(
      window: ReferenceBrowserWindow,
      state: PackIntakeStateV1,
      card: PackChoiceCardV1,
      option: PackChoiceCardV1["options"][number],
      modelId: string | undefined,
      signal: AbortSignal,
    ): Promise<ResolvePackChoiceResultV1> {
      const resolved = this.finishIntakeChoice(window, state, card, option, undefined, "resolved");
      if (!modelId || !this.options.model.generatePackIntakeResponse) {
        return { kind: "pack-intake", state: resolved, activeRequestId: null };
      }
      const review = await this.preparePackIntake(window, {
        intakeId: state.intakeId,
        revision: resolved.revision,
        message: option.label,
        modelId,
        preserveDraft: true,
      });
      const pending = this.pendingPackIntakeReviews.get(window);
      if (pending?.review.reviewId === review.reviewId) pending.automaticContinuation = true;
      const operation = this.sendPackIntake(window, {
        intakeId: state.intakeId,
        reviewId: review.reviewId,
      });
      const stop = () => this.activePackIntakeRequests.get(window)?.controller.abort();
      signal.addEventListener("abort", stop, { once: true });
      if (signal.aborted) stop();
      try {
        return {
          kind: "pack-intake",
          state: await operation,
          activeRequestId: null,
        };
      } finally {
        signal.removeEventListener("abort", stop);
      }
    }

    private async acceptMigratedIntakeChange(
      window: ReferenceBrowserWindow,
      binding: PackWorkspaceBindingV1,
      change: NonNullable<PackIntakeStateV1["changeSets"]>[number],
      signal: AbortSignal,
    ): Promise<void> {
      const icons = this.options.getIconCollections?.();
      if (!icons) throw new Error("The icon Pack workspace is unavailable.");
      if (change.change.kind !== "acquire-browser-inventory") {
        await icons.addBrowserAssets(window, {
          binding,
          sourceLabel: change.change.sourceLabel,
          assets: change.change.assets,
        }, { signal });
      }
      const inventory = change.change.kind === "acquire-browser-inventory"
        ? await this.options.getDiscoveredInventory?.(
          window, change.change.inventoryHash, `pack:${binding.workspaceId}`)
        : null;
      if (change.change.kind === "acquire-browser-inventory") {
        if (!inventory) throw new Error("No discovered icon inventory is available.");
        const snapshot = icons.currentSnapshot(window);
        if (!snapshot) throw new Error("The icon Pack workspace changed.");
        await this.acquireAndBuildIconPack(window, icons, snapshot, {
          sourceLabel: change.change.sourceLabel,
          pageUrl: change.change.pageUrl,
          inventoryHash: change.change.inventoryHash,
          expectedCount: change.change.expectedCount,
          inventory,
        }, signal);
        this.advanceActiveChoiceBinding(window, icons.currentSnapshot(window));
        return;
      }
      this.advanceActiveChoiceBinding(window, icons.currentSnapshot(window));
    }

    private async acceptPackChatChangeSetForChoice(
      window: ReferenceBrowserWindow,
      binding: PackWorkspaceBindingV1,
      changeSet: PackChatStateV1["changeSets"][number],
      signal: AbortSignal,
    ): Promise<void> {
      if (!("change" in changeSet)) throw new Error("The Pack operation is invalid.");
      const workspace = this.requirePackChatWorkspace(window, binding);
      if (workspace.kind !== "icons") throw new Error("The Pack operation has the wrong owner.");
      if (changeSet.change.kind === "acquire-browser-assets") {
        await workspace.service.addBrowserAssets(window, {
          binding,
          sourceLabel: changeSet.change.sourceLabel,
          assets: changeSet.change.assets,
        }, { signal });
      }
      if (changeSet.change.kind === "acquire-browser-inventory") {
        const inventory = await this.options.getDiscoveredInventory?.(
          window, changeSet.change.inventoryHash, `pack:${binding.workspaceId}`);
        if (!inventory) throw new Error("No discovered icon inventory is available.");
        const snapshot = workspace.service.currentSnapshot(window);
        if (!snapshot) throw new Error("The icon Pack workspace changed.");
        await this.acquireAndBuildIconPack(window, workspace.service, snapshot, {
          sourceLabel: changeSet.change.sourceLabel,
          pageUrl: changeSet.change.pageUrl,
          inventoryHash: changeSet.change.inventoryHash,
          expectedCount: changeSet.change.expectedCount,
          inventory,
        }, signal);
        this.advanceActiveChoiceBinding(window, workspace.service.currentSnapshot(window));
        return;
      }

      this.advanceActiveChoiceBinding(window, workspace.service.currentSnapshot(window));
    }

    private advanceActiveChoiceBinding(
      window: ReferenceBrowserWindow,
      snapshot: PackIconCollectionWorkspaceSnapshotV2 | null,
    ): void {
      if (!snapshot) throw new Error("The icon Pack workspace changed.");
      const active = this.activePackChoiceRequests.get(window);
      if (active?.owner.kind === "pack-workspace") {
        active.owner = { kind: "pack-workspace", binding: iconWorkspaceBinding(snapshot) };
      }
    }

    private async markPackChoiceStale(
      window: ReferenceBrowserWindow,
      request: import("../shared/pack-chat.js").ResolvePackChoiceRequestV1,
      reason: string,
    ): Promise<void> {
      if (request.owner.kind === "pack-intake") {
        const state = this.packIntakes.get(window);
        if (!state) return;
        const updated = packIntakeStateSchemaV1.parse({
          ...state,
          revision: state.revision + 1,
          messages: state.messages.map((message) =>
            message.choice?.choiceId === request.choiceId
              ? { ...message, choice: { ...message.choice, status: "stale", staleReason: reason } }
              : message),
        });
        this.setPackIntake(window, updated);
        return;
      }
      await this.markWorkspaceChoiceStale(
        window, request.owner.binding.workspaceId, request.choiceId, reason);
    }

    private async markWorkspaceChoiceStale(
      window: ReferenceBrowserWindow,
      workspaceId: string,
      choiceId: string,
      reason: string,
    ): Promise<PackChatStateV1> {
      return this.mutatePackChat(window, workspaceId, (state) => ({
        ...state,
        messages: state.messages.map((message) =>
          message.choice?.choiceId === choiceId
            ? { ...message, choice: { ...message.choice, status: "stale", staleReason: reason } }
            : message),
        changeSets: state.changeSets.map((changeSet) =>
          changeSet.changeSetId === state.messages.find((message) =>
            message.choice?.choiceId === choiceId)?.choice?.changeSetId &&
          changeSet.status === "proposed"
            ? { ...changeSet, status: "stale" }
            : changeSet),
      }));
    }

    private async markPackChatChangeSetStale(
      window: ReferenceBrowserWindow,
      workspaceId: string,
      changeSetId: string,
    ): Promise<PackChatStateV1> {
      return this.mutatePackChat(window, workspaceId, (state) => ({
        ...state,
        changeSets: state.changeSets.map((changeSet) =>
          changeSet.changeSetId === changeSetId && changeSet.status === "proposed"
            ? { ...changeSet, status: "stale" }
            : changeSet),
      }));
    }

    private async markCaptureChoiceStale(
      window: ReferenceBrowserWindow,
      captureId: string,
      reason: string,
    ): Promise<void> {
      const workspace = this.currentPackChatWorkspace(window);
      if (!workspace) return;
      const snapshot = workspace.kind === "icons"
        ? workspace.service.currentSnapshot(window)
        : workspace.workspace.service.currentSnapshot();
      if (!snapshot) return;
      await this.mutatePackChat(window, snapshot.workspaceId, (state) => ({
        ...state,
        messages: state.messages.map((message) =>
          message.choice?.target?.captureId === captureId &&
          message.choice.status === "pending"
            ? { ...message, choice: { ...message.choice, status: "stale", staleReason: reason } }
            : message),
      })).catch(() => undefined);
    }

    private async staleWorkspaceChoicesForSnapshot(
      window: ReferenceBrowserWindow,
      workspaceId: string,
      reason: string,
    ): Promise<void> {
      const kind = this.packChatKindForWindow(window, workspaceId);
      const state = await this.options.store.loadChat(workspaceId, kind);
      if (!state.messages.some((message) =>
        message.choice?.status === "pending" || message.choice?.status === "resolving") &&
        !state.changeSets.some((changeSet) => changeSet.status === "proposed")) {
        return;
      }
      await this.mutatePackChat(window, workspaceId, (state) => ({
        ...state,
        messages: staleChoiceMessages(state.messages, reason),
        changeSets: stalePackChoiceChangeSets(state.changeSets, reason),
      }));
    }

    private async resolveWorkspaceChoiceRecord(
      window: ReferenceBrowserWindow,
      workspaceId: string,
      choiceId: string,
      optionId: string,
      status: "resolved" | "stale",
    ): Promise<PackChatStateV1> {
      return this.mutatePackChat(window, workspaceId, (state) => ({
        ...state,
        messages: state.messages.map((message) =>
          message.choice?.choiceId === choiceId
            ? {
                ...message,
                choice: {
                  ...message.choice,
                  status,
                  selectedOptionId: optionId,
                },
              }
            : message),
        changeSets: state.changeSets.map((changeSet) =>
          changeSet.changeSetId === state.messages.find((message) =>
            message.choice?.choiceId === choiceId)?.choice?.changeSetId &&
          changeSet.status === "proposed"
            ? { ...changeSet, status: status === "resolved" ? "accepted" : "stale" }
            : changeSet),
      }));
    }

    private currentChoiceSnapshot(
      window: ReferenceBrowserWindow,
      binding: PackWorkspaceBindingV1,
    ): PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2 {
      const workspace = this.currentPackChatWorkspace(window);
      const snapshot = workspace?.kind === "icons"
        ? workspace.service.currentSnapshot(window)
        : workspace?.workspace.service.currentSnapshot();
      if (snapshot?.workspaceId !== binding.workspaceId) throw new Error("The Pack workspace changed.");
      return snapshot;
    }

    private async continueAfterChoice(
      window: ReferenceBrowserWindow,
      binding: PackWorkspaceBindingV1,
      modelId: string | undefined,
      requestId: string,
      message: string,
      signal: AbortSignal,
      mode?: PackChatExecutionMode,
    ): Promise<PackChatStateV1> {
      const current = this.currentChoiceSnapshot(window, binding);
      const currentBinding = packChatBinding(current);
      if (!modelId) return this.options.store.loadChat(
        binding.workspaceId, "kind" in current ? "icons" : "components");
      const review = await this.preparePackChat(window, {
        binding: currentBinding,
        message,
        modelId,
        preserveDraft: true,
        ...(mode ? { mode } : {}),
      });
      const active = this.pendingPackChatReviews.get(window);
      if (active) {
        active.review.reviewId = requestId;
        for (const evidence of active.evidence.values()) {
          evidence.bytes.fill(0);
          evidence.licenseBytes?.fill(0);
        }
        active.evidence.clear();
        active.attachments.splice(0);
        try {
          const context = JSON.parse(active.context) as Record<string, unknown>;
          delete context.selectedEvidence;
          delete context.imageEvidenceIds;
          active.context = JSON.stringify({
            ...context,
            message,
          });
        } catch {
          active.context = message;
        }
      }
      const operation = this.sendPackChat(window, {
        binding: currentBinding,
        reviewId: requestId,
      });
      const stop = () => this.stopActivePackChat(window);
      signal.addEventListener("abort", stop, { once: true });
      if (signal.aborted) stop();
      try {
        return await operation;
      } finally {
        signal.removeEventListener("abort", stop);
      }
    }
  private async runPackChatRequest(
    window: ReferenceBrowserWindow,
    active: ActivePackChatRequest,
  ): Promise<PackChatStateV1> {
    const { workspace, review } = active;
    const activity = this.createPackChatActivityEmitter(window, review.reviewId, {
      kind: "pack-workspace",
      workspaceKind: workspace.kind === "icons" ? "icons" : "components",
      binding: review.binding,
    });
    activity.emitStart();
    try {
      if (active.controller.signal.aborted) throw new Error("Pack Chat request stopped.");
      this.assertPackChatWorkspaceCurrent(window, workspace, review.binding);
      const model = workspace.kind === "icons"
        ? this.options.model.generateIconPackChatResponse
        : this.options.model.generatePackChatResponse;
      if (!model || !this.options.model.isModelAvailable(review.modelId)) {
        throw new Error("The selected Copilot model is no longer available.");
      }

      let raw = workspace.kind === "icons"
        ? await this.options.model.generateIconPackChatResponse!(
          review.prompt,
          review.modelId,
          active.controller.signal,
          active.context,
          (update) => activity.emitUpdate(update),
          (delta) => activity.emitDelta(delta),
          review.reviewId,
          review.binding.workspaceId,
        )
        : await this.options.model.generatePackChatResponse!(
          review.prompt,
          review.modelId,
          active.attachments,
          active.controller.signal,
          active.context,
          (update) => activity.emitUpdate(update),
          (delta) => activity.emitDelta(delta),
          review.reviewId,
          review.binding.workspaceId,
        );
      if (active.controller.signal.aborted) throw new Error("Pack Chat request stopped.");
      this.assertPackChatWorkspaceCurrent(window, workspace, review.binding);
      if (workspace.kind === "icons" && active.requestedDownload) {
        const downloadTask = workspace.service.currentSnapshot(window)?.creationTask;
        if (downloadTask?.status === "failed") {
          throw new Error(downloadTask.message);
        }
      }
      const validateRawResponse = (value: unknown) => {
        if (workspace.kind === "icons") {
          const parsed = packIconChatResponseSchemaV2.parse(value);
          const snapshot = this.requireIconPackChatSnapshot(window, workspace, review.binding);
          assertMeaningfulPackResponse(parsed, {
            sourceLabel: snapshot.brief.sourceLabel ?? null,
            brief: snapshot.brief,
            references: snapshot.references,
          });
          return parsed;
        }
        const parsed = packChatResponseSchemaV1.parse(value);
        assertMeaningfulPackResponse(parsed);
        return parsed;
      };
      try {
        validateRawResponse(raw);
      } catch (error) {
        raw = workspace.kind === "icons"
          ? await this.options.model.generateIconPackChatResponse!(
            review.prompt + responseValidationCorrection(error),
            review.modelId,
            active.controller.signal,
            active.context + responseValidationCorrection(error),
            (update) => activity.emitUpdate(update),
            (delta) => activity.emitDelta(delta),
            review.reviewId,
            review.binding.workspaceId,
          )
          : await this.options.model.generatePackChatResponse!(
            review.prompt + responseValidationCorrection(error),
            review.modelId,
            active.attachments,
            active.controller.signal,
            active.context + responseValidationCorrection(error),
            (update) => activity.emitUpdate(update),
            (delta) => activity.emitDelta(delta),
            review.reviewId,
            review.binding.workspaceId,
          );
        if (active.controller.signal.aborted) throw new Error("Pack Chat request stopped.");
        this.assertPackChatWorkspaceCurrent(window, workspace, review.binding);
        validateRawResponse(raw);
      }
      let changeSet: PackChatStateV1["changeSets"][number] | null = null;
      const chatBeforeResponse = await this.options.store.loadChat(
        review.binding.workspaceId,
        this.packChatKind(workspace),
      );
      let responseMessage: string;
      let a2uiSurface: PackChatMessageV1["a2uiSurface"];
      let a2uiUnavailable = false;
      if (workspace.kind === "icons") {
        const response = packIconChatResponseSchemaV2.parse(raw);
        responseMessage = response.message;
        const snapshot = this.requireIconPackChatSnapshot(window, workspace, review.binding);
        if (!active.requestedDownload && response.changeSet) {
          const change = response.changeSet.change;
          if (change.kind === "select-icons") {
            const available = new Set(snapshot.assets.map((asset) => asset.assetId));
            if (change.assetIds.some((assetId) => !available.has(assetId))) {
              throw new Error("The icon selection proposal refers to an asset outside this collection.");
            }
          } else if (change.kind === "replace-source" && !snapshot.assets.some((asset) =>
            asset.assetId === change.assetId && asset.selected)) {
            throw new Error("The source replacement proposal refers to an unselected icon.");
          }
          if (change.kind !== "acquire-browser-assets" &&
              change.kind !== "acquire-browser-inventory") changeSet = {
            changeSetId: `change-${randomUUID()}`,
            requestId: review.reviewId,
            binding: review.binding,
            summary: response.changeSet.summary,
            change,
            changeHash: packChatChangeHash(change),
            contentHash: packChatChangeHash(change),
            status: "proposed",
          };
        }
        ({ surface: a2uiSurface, unavailable: a2uiUnavailable } =
          this.packChatA2UISurface(response.a2uiMessages, review));
      } else {
        const response = packChatResponseSchemaV1.parse(raw);
        responseMessage = response.message;
        const explicitReferences = this.extractPackIntakeReferences(review.message);
        let newReferenceUrl: string | null = null;
        if (explicitReferences.length) {
          const url = explicitReferences[0]!;
          const current = workspace.workspace.service.currentSnapshot();
          const existing = (await this.options.store.listReferences(current.workspaceId))
            .find((reference) => current.brief.sourceIds.includes(reference.referenceId) && reference.url === url);
          if (!existing) newReferenceUrl = url;
        }
        if (newReferenceUrl) {
          const change: PackChatWorkspaceChangeV1 = { kind: "add-reference", url: newReferenceUrl };
          const parsed = packChatWorkspaceChangeSchemaV1.parse(change);
          changeSet = {
            changeSetId: `change-${randomUUID()}`,
            requestId: review.reviewId,
            binding: review.binding,
            summary: "Add this reference to the Pack scope.",
            change: parsed,
            changeHash: packChatChangeHash(parsed),
            contentHash: packChatChangeHash(parsed),
            status: "proposed",
          };
        } else if (response.changeSet) {
          const snapshot = workspace.workspace.service.currentSnapshot();
          if ("candidate" in response.changeSet) {
            const candidateValue = typeof response.changeSet.candidate === "string"
              ? JSON.parse(response.changeSet.candidate)
              : response.changeSet.candidate;
            const parsedCandidate = validatePackCandidateOutput(candidateValue, candidateSelection(snapshot));
            const candidate = validatePackCandidateOutput({
              ...parsedCandidate,
              files: redactCandidateDesignFiles(parsedCandidate.files),
            }, candidateSelection(snapshot));
            if (JSON.stringify(candidate.identity.product) !== JSON.stringify(snapshot.brief.product) ||
                JSON.stringify(candidate.compatibility) !== JSON.stringify(snapshot.brief.requestedCompatibility)) {
              throw new Error("The Pack response does not match the current product brief.");
            }
            const currentDependencies = new Map(snapshot.candidate?.output.dependencies
              .map((pin) => [pin.packId, pin]) ?? []);
            const changedDependencyIds = new Set([
              ...candidate.dependencies.filter((pin) =>
                JSON.stringify(currentDependencies.get(pin.packId)) !== JSON.stringify(pin))
                .map((pin) => pin.packId),
              ...snapshot.candidate?.output.dependencies.filter((pin) =>
                !candidate.dependencies.some((next) => next.packId === pin.packId))
                .map((pin) => pin.packId) ?? [],
            ]);
            const dependencyReferences = active.packReferences.filter((reference) =>
              changedDependencyIds.has(reference.packId) &&
              (packReferencePinIntent(review.message, reference) !== null ||
               isShortPackBuildReference(review.message, reference)));
            if ([...changedDependencyIds].some((packId) =>
              !dependencyReferences.some((reference) => reference.packId === packId))) {
              throw new Error(
                "Select each changed dependency with @ and explicitly request its add or replacement.",
              );
            }
            changeSet = {
              changeSetId: `change-${randomUUID()}`,
              requestId: review.reviewId,
              binding: review.binding,
              summary: dependencyReferences.length
                ? `${response.changeSet.summary} Exact references: ${dependencyReferences
                    .map((reference) => `${reference.name} ${reference.version}`)
                    .join(", ")}.`
                : response.changeSet.summary,
              candidate,
              candidateHash: computePackCandidateHash(candidate, sha256),
              contentHash: computePackCandidateHash(candidate, sha256),
              status: "proposed",
              mode: active.mode,
              ...(dependencyReferences.length ? { packReferences: dependencyReferences } : {}),
            };
          } else if ("brief" in response.changeSet) {
            const brief = packBriefSchemaV1.parse(response.changeSet.brief);
            const pending = [...chatBeforeResponse.changeSets].reverse().find((item) =>
              item.status === "proposed" && "brief" in item &&
              packBriefHash(item.brief) === packBriefHash(brief) &&
              samePackChatBinding(item.binding, review.binding));
            if (pending) {
              changeSet = pending;
            } else {
              changeSet = {
                changeSetId: `change-${randomUUID()}`,
                requestId: review.reviewId,
                binding: review.binding,
                summary: response.changeSet.summary,
                brief,
                briefHash: packBriefHash(brief),
                contentHash: packBriefHash(brief),
                status: "proposed",
              };
            }
          } else if ("change" in response.changeSet) {
            const change = packChatWorkspaceChangeSchemaV1.parse(response.changeSet.change);
            if (change.kind === "add-reference") {
              throw new Error("Pack Chat captures reference URLs from your exact message.");
            }
            if (change.kind === "remove-reference" &&
                !snapshot.brief.sourceIds.includes(change.referenceId)) {
              throw new Error("The Pack response refers to a reference outside the current scope.");
            }
            changeSet = {
              changeSetId: `change-${randomUUID()}`,
              requestId: review.reviewId,
              binding: review.binding,
              summary: response.changeSet.summary,
              change,
              changeHash: packChatChangeHash(change),
              contentHash: packChatChangeHash(change),
              status: "proposed",
            };
          }
        }
        ({ surface: a2uiSurface, unavailable: a2uiUnavailable } =
          this.packChatA2UISurface(response.a2uiMessages, review));
      }
      const iconAcquisitionProposal = workspace.kind === "icons" &&
        ["acquire-browser-assets", "acquire-browser-inventory"].includes(
          packIconChatResponseSchemaV2.parse(raw).changeSet?.change.kind ?? "",
        );
      const choiceResponse = workspace.kind === "icons"
        ? packIconChatResponseSchemaV2.parse(raw).choice
        : packChatResponseSchemaV1.parse(raw).choice;
      let choiceSpec = active.requestedDownload || iconAcquisitionProposal ? null
        : choiceResponse ? packChoiceSpecSchemaV1.parse(choiceResponse) : null;
      let choiceTarget: PackChoiceCardV1["target"];
      let choiceDetails = responseMessage ? [responseMessage] : [];
      if (choiceSpec?.options.some((option) => option.effect === "approve-change") && !changeSet) {
        throw new Error("The approval choice has no validated Pack change.");
      }
      const choice = choiceSpec
        ? choiceCard(
            review.reviewId,
            { kind: "pack-workspace", binding: review.binding },
            choiceSpec,
            {
              details: choiceDetails,
              ...(changeSet ? { contentHash: packChatStoredContentHash(changeSet) } : {}),
              ...(changeSet ? { changeSetId: changeSet.changeSetId } : {}),
              modelId: review.modelId,
              ...(choiceTarget ? { target: choiceTarget } : {}),
            },
          )
        : undefined;
      const committed = await this.mutatePackChat(window, review.binding.workspaceId, (state) => {
        this.assertPackChatWorkspaceCurrent(window, workspace, review.binding);
        return {
          ...state,
          draft: active.preserveDraft ? state.draft : "",
          messages: [
            ...(changeSet || choice
              ? staleChoiceMessages(state.messages, "A replacement Pack proposal arrived.")
              : state.messages)
              .map((message) => message.requestId === review.reviewId
              ? { ...message, status: "complete" as const }
              : message),
            {
              messageId: `message-${randomUUID()}`,
              requestId: review.reviewId,
              role: "assistant" as const,
              text: responseMessage,
              status: "complete" as const,
              createdAt: new Date().toISOString(),
              ...(a2uiSurface ? { a2uiSurface } : {}),
              ...(a2uiUnavailable ? { a2uiUnavailable: true } : {}),
              ...(choice ? { choice } : {}),
            },
          ].slice(-200),
          changeSets: changeSet
            ? state.changeSets.some((item) => item.changeSetId === changeSet.changeSetId)
              ? state.changeSets
              : [...state.changeSets, changeSet].slice(-50)
            : state.changeSets,
        };
      });
      if (active.mode === "autopilot" && workspace.kind === "component") {
        let accepted = committed;
        const requestChangeSets = committed.changeSets.filter((item) =>
          item.requestId === review.reviewId &&
          item.status === "proposed" &&
          autopilotAcceptsComponentChangeSet(item));
        for (const requestedChangeSet of requestChangeSets) {
          if (active.controller.signal.aborted) throw new Error("Pack Chat request stopped.");
          const ownedChoiceId = committed.messages.find((message) =>
            message.choice?.changeSetId === requestedChangeSet.changeSetId &&
            message.choice.status === "pending")?.choice?.choiceId;
          accepted = await this.withActivePackToolWrite(window, () =>
            this.acceptPackChatChangeSetCore(window, {
              binding: this.bindingForPackChatWorkspace(window, workspace),
              changeSetId: requestedChangeSet.changeSetId,
              contentHash: packChatStoredContentHash(requestedChangeSet),
            }, ownedChoiceId, active));
          active.dependencyBaseline =
            workspace.workspace.service.currentSnapshot().candidate?.output.dependencies ?? [];
          activity.emitTerminal("complete", responseMessage);
          const pendingChoice = accepted.messages.find((message) =>
            message.choice?.changeSetId === requestedChangeSet.changeSetId &&
            message.choice.status === "pending")?.choice;
          if (pendingChoice) {
            accepted = await this.mutatePackChat(window, review.binding.workspaceId, (state) => ({
              ...state,
              messages: state.messages.map((message) =>
                message.choice?.changeSetId === requestedChangeSet.changeSetId &&
                message.choice.status === "pending"
                  ? { ...message, choice: {
                      ...message.choice,
                      status: "resolved" as const,
                      selectedOptionId: message.choice.options.find((option) =>
                        option.effect === "approve-change")?.optionId,
                    } }
                  : message),
            }));
          }
        }
        if (requestChangeSets.length) {
          delete active.dependencyChangeSetId;
          return accepted;
        }
      }
      activity.emitTerminal("complete", responseMessage);
      if (active.mode === "autopilot" && workspace.kind === "icons") {
        const iconWorkspace = this.options.getIconCollections?.();
        const iconSnapshot = iconWorkspace?.currentSnapshot(window);
        if (iconWorkspace && iconSnapshot &&
            iconSnapshot.candidate?.status === "validated-candidate" &&
            iconSnapshot.candidate.packageContentHash) {
          try {
            const record = await iconWorkspace.acceptLibrary(window, {
              binding: iconWorkspaceBinding(iconSnapshot),
              packageContentHash: iconSnapshot.candidate.packageContentHash,
            });
            return await this.appendContinuationNote(
              window,
              iconSnapshot.workspaceId,
              review.reviewId,
              `Autopilot accepted and saved icon Pack version ${record.version} to the Pack library.`,
            );
          } catch (error) {
            return await this.appendContinuationNote(
              window,
              iconSnapshot.workspaceId,
              review.reviewId,
              `Autopilot built the icon Pack, but could not accept it automatically: ${copilotErrorMessage(error)}`,
            );
          }
        }
      }
      return committed;
    } catch (error) {
      const stopped = active.controller.signal.aborted && !isPendingOriginApprovalError(error);
      const message = stopped ? "Pack Chat request stopped."
        : copilotErrorMessage(error);
      if (!stopped && workspace.kind === "component" && isToolLoopStopError(error)) {
        this.loopGuardStops.set(review.reviewId, message);
      }
      if (!stopped && workspace.kind === "icons" && isPendingOriginApprovalError(error)) {
        await this.options.getIconCollections?.()?.pauseForAuthorInput(window, message);
      }
      activity.emitTerminal(stopped ? "stopped" : "error", stopped ? undefined : copilotErrorMessage(error));
      if (stopped) return this.markPackChatRequestStopped(window, active);
      return this.mutatePackChat(window, review.binding.workspaceId, (state) => ({
        ...state,
        draft: active.preserveDraft
          ? state.draft
          : state.draft === review.message ? "" : state.draft,
        messages: [
          ...state.messages.map((entry) => entry.requestId === review.reviewId && entry.role === "user"
            ? { ...entry, status: stopped ? "stopped" as const : "failed" as const }
            : entry),
          {
            messageId: `message-${randomUUID()}`,
            requestId: review.reviewId,
            role: "assistant" as const,
            text: message,
            status: stopped ? "stopped" as const : "failed" as const,
            createdAt: new Date().toISOString(),
          },
        ].slice(-200),
      }));
    } finally {
      this.options.cancelPendingOriginApprovals?.(window, `pack:${review.binding.workspaceId}`);
      if (workspace.kind === "icons") {
        await this.options.downloadSources?.endRequest(
          review.binding.workspaceId,
          review.reviewId,
        ).catch(() => undefined);
      }
      if (this.activePackChatRequests.get(window) === active) {
        const continuation = this.componentContinuations.get(window);
        if (continuation?.requestId === (active.continuationOf ?? active.review.reviewId)) {
          continuation.running = this.currentActivePackChatRequest(window) ?? undefined;
        }
        this.activePackChatRequests.delete(window);
        if (continuation?.requestId !== (active.continuationOf ?? active.review.reviewId)) {
          this.publishActivePackChatRequest(window);
        }
        this.clearPackChatToolStatus(window, active.review.reviewId);
        this.clearPreparedPackChat(active);
      }
    }
  }

  private markPackChatRequestStopped(
    window: ReferenceBrowserWindow,
    active: ActivePackChatRequest,
  ): Promise<PackChatStateV1> {
    return this.mutatePackChat(window, active.review.binding.workspaceId, (state) => {
      const terminal = state.messages.some((message) =>
        message.requestId === active.review.reviewId &&
        message.role === "assistant" &&
        ["complete", "failed", "stopped"].includes(message.status));
      if (terminal) return state;
      return {
        ...state,
        draft: active.preserveDraft
          ? state.draft
          : state.draft === active.review.message ? "" : state.draft,
        messages: [
          ...state.messages.map((entry) =>
            entry.requestId === active.review.reviewId && entry.role === "user"
              ? { ...entry, status: "stopped" as const }
              : entry),
          {
            messageId: `message-${randomUUID()}`,
            requestId: active.review.reviewId,
            role: "assistant" as const,
            text: "Pack Chat request stopped.",
            status: "stopped" as const,
            createdAt: new Date().toISOString(),
          },
        ].slice(-200),
      };
    });
  }

  private createPackChatActivityEmitter(
    window: ReferenceBrowserWindow,
    requestId: string,
    scope: Extract<ChatTaskBinding, { kind: "pack-intake" | "pack-workspace" }>,
  ): {
    emitStart(): void;
    emitDelta(delta: string): void;
    emitUpdate(update: PackChatActivityUpdate): void;
    emitTerminal(type: "complete" | "error" | "stopped", message?: string): void;
  } {
    let sequence = 0;
    let settled = false;
    const send = (payload: ChatStreamPayload) => {
      if (settled || window.isDestroyed()) return;
      const contents = window.webContents as { isDestroyed?(): boolean; send?(channel: string, value: unknown): void } | undefined;
      if (!contents || contents.isDestroyed?.() || typeof contents.send !== "function") return;
      const terminal = payload.type === "complete" ||
        payload.type === "error" || payload.type === "cancelled";
      try {
        const event = chatStreamEventSchema.parse({
          agent: "Pack",
          requestId,
          sequence: sequence + 1,
          binding: scope,
          ...payload,
        });
        sequence += 1;
        const active = this.activePackChatRequests.get(window);
        if (active?.review.reviewId === requestId) {
          active.events = [...active.events, event].slice(-500);
        }
        contents.send(chatStreamChannel, event);
        this.options.onChatStream?.(event);
        if (terminal) settled = true;
      } catch (error) {
        if (terminal) settled = true;
        console.error("Chat stream delivery failed:", { requestId, error });
      }
    };
    return {
      emitStart: () => send({ type: "start" }),
      emitDelta: (delta) => send({ type: "delta", delta }),
      emitUpdate: (update) => send(update),
      emitTerminal: (type, message) => send(type === "stopped"
        ? { type: "cancelled" }
        : { type, message: message ?? "" }),
    };
  }

  private packChatA2UISurface(
    messages: string[] | undefined,
    review: PackChatReviewV1,
  ): { surface?: PackChatMessageV1["a2uiSurface"]; unavailable: boolean } {
    if (!messages?.length) return { unavailable: false };
    const validated = validateA2UIMessageStrings(
      messages,
      review.reviewId,
      String(review.binding.expectedWorkspaceRevision),
    );
    if (!validated) return { unavailable: true };
    if (!validated.surface) return { unavailable: false };
    return {
      surface: {
        requestId: review.reviewId,
        binding: review.binding,
        sequence: validated.surface.sequence,
        surfaceId: validated.surface.surfaceId,
        root: "root",
        components: validated.surface.components,
      },
      unavailable: false,
    };
  }

  private requirePackChatWorkspace(
    window: ReferenceBrowserWindow,
    binding: PackWorkspaceBindingV1,
    logicalOnly = false,
  ): PackChatWorkspace {
    const iconService = this.options.getIconCollections?.() ?? null;
    const iconSnapshot = iconService?.currentSnapshot(window);
    if (iconSnapshot && iconService) {
      if (iconSnapshot.workspaceId !== binding.workspaceId ||
          (!logicalOnly && !sameBinding(binding, iconWorkspaceBinding(iconSnapshot)))) {
        throw new Error("The Pack Chat request is stale.");
      }

      return { kind: "icons", service: iconService };
    }
    const workspace = this.requireWorkspace(window);
    if (workspace.service.currentSnapshot().workspaceId !== binding.workspaceId ||
        (!logicalOnly && !sameBinding(binding, workspaceBinding(workspace.service.currentSnapshot())))) {
      throw new Error("The Pack Chat request is stale.");
    }

    return { kind: "component", workspace };
  }

  private bindingForPackChatWorkspace(
    window: ReferenceBrowserWindow,
    workspace: PackChatWorkspace,
  ): PackWorkspaceBindingV1 {
    return workspace.kind === "icons"
      ? iconWorkspaceBinding(workspace.service.currentSnapshot(window)!)
      : workspaceBinding(workspace.workspace.service.currentSnapshot());
  }

  private currentPackChatWorkspace(window: ReferenceBrowserWindow): PackChatWorkspace | null {
    const component = this.openWorkspaces.get(window);
    if (component) return { kind: "component", workspace: component };
    const icons = this.options.getIconCollections?.();
    return icons?.currentSnapshot(window) ? { kind: "icons", service: icons } : null;
  }

  private assertPackChatMigrationComplete(
    window: ReferenceBrowserWindow,
    workspaceId: string,
  ): void {
    const pending = this.pendingPackIntakeWorkspaces.get(window);
    if (pending?.snapshot.workspaceId === workspaceId) {
      throw new Error("Pack Chat is locked until intake history is saved.");
    }
  }

  private packChatKind(workspace: PackChatWorkspace): "components" | "icons" {
    return workspace.kind === "icons" ? "icons" : "components";
  }

  private packChatKindForWindow(
    window: ReferenceBrowserWindow,
    workspaceId: string,
  ): "components" | "icons" {
    return this.options.getIconCollections?.()?.currentSnapshot(window)?.workspaceId === workspaceId
      ? "icons"
      : "components";
  }

  private assertPackChatWorkspaceCurrent(
    window: ReferenceBrowserWindow,
    workspace: PackChatWorkspace,
    binding: PackWorkspaceBindingV1,
  ): void {
    if (window.isDestroyed()) throw new Error("The Pack Chat request is stale.");
    const current = this.requirePackChatWorkspace(window, binding);
    if (current.kind !== workspace.kind ||
        (current.kind === "component" && workspace.kind === "component" &&
          current.workspace !== workspace.workspace) ||
        (current.kind === "icons" && workspace.kind === "icons" &&
          current.service !== workspace.service)) {
      throw new Error("The Pack Chat request is stale.");
    }
  }

  private samePackChatWorkspace(left: PackChatWorkspace, right: PackChatWorkspace): boolean {
    return left.kind === right.kind &&
      (left.kind === "component" && right.kind === "component"
        ? left.workspace === right.workspace
        : left.kind === "icons" && right.kind === "icons" && left.service === right.service);
  }

  private requireIconPackChatSnapshot(
    window: ReferenceBrowserWindow,
    workspace: Extract<PackChatWorkspace, { kind: "icons" }>,
    binding: PackWorkspaceBindingV1,
  ): PackIconCollectionWorkspaceSnapshotV2 {
    this.assertPackChatWorkspaceCurrent(window, workspace, binding);
    const snapshot = workspace.service.currentSnapshot(window);
    if (!snapshot) throw new Error("The icon Pack workspace changed.");
    return snapshot;
  }

  private assertIconPackChatOwnerCurrent(
    window: ReferenceBrowserWindow,
    workspace: Extract<PackChatWorkspace, { kind: "icons" }>,
    workspaceId: string,
  ): void {
    if (window.isDestroyed() || this.options.getIconCollections?.() !== workspace.service ||
        workspace.service.currentSnapshot(window)?.workspaceId !== workspaceId) {
      throw new Error("The icon Pack workspace owner changed.");
    }
  }

  private async mutatePackChat(
    window: ReferenceBrowserWindow,
    workspaceId: string,
    update: (state: PackChatStateV1) => PackChatStateV1,
    beforeSave?: () => void,
  ): Promise<PackChatStateV1> {
    if (this.deletingPackIds.has(workspaceId)) {
      throw new Error("This Pack is being deleted.");
    }
    const previous = this.packChatMutations.get(window) ?? Promise.resolve();
    let result: PackChatStateV1 | undefined;
    const operation = previous.then(async () => {
      const kind = this.packChatKindForWindow(window, workspaceId);
      const state = await this.options.store.loadChat(workspaceId, kind);
      beforeSave?.();
      const updated = packChatStateSchemaV1.parse(update(structuredClone(state)));
      if (JSON.stringify(updated) === JSON.stringify(state)) {
        result = state;
        return;
      }
      result = await this.options.store.saveChat({
        ...updated,
        revision: state.revision + 1,
      }, state.revision, kind);
    });
    this.packChatMutations.set(window, operation.then(() => undefined, () => undefined));
    await operation;
    if (!result) throw new Error("Pack Chat could not be saved.");
    return result;
  }

  private clearPendingPackChatReview(window: ReferenceBrowserWindow): void {
    const pending = this.pendingPackChatReviews.get(window);
    if (pending) this.clearPreparedPackChat(pending);
    this.pendingPackChatReviews.delete(window);
  }

  private publishPackChatToolStatus(
    window: ReferenceBrowserWindow,
    value: Omit<PackChatToolStatusV1, "schemaVersion">,
  ): void {
    const active = this.activePackChatRequests.get(window);
    const choice = this.activePackChoiceRequests.get(window);
    const continuation = this.componentContinuations.get(window);
    if (!active && (choice || continuation?.requestId === value.taskId)) {
      const status = packChatToolStatusSchemaV1.parse({ schemaVersion: 1, ...value });
      this.packChatToolStatuses.set(window, status);
      this.options.onPackChatToolStatus?.(window, structuredClone(status));
      return;
    }
    const current = this.currentPackChatWorkspace(window);
    if (!active || active.review.reviewId !== value.taskId ||
        active.review.binding.workspaceId !== value.workspaceId ||
        this.packChatKind(active.workspace) !== value.workspaceKind ||
        !current || !this.samePackChatWorkspace(current, active.workspace)) return;
    const status = packChatToolStatusSchemaV1.parse({ schemaVersion: 1, ...value });
    this.packChatToolStatuses.set(window, status);
    this.options.onPackChatToolStatus?.(window, structuredClone(status));
  }

  private clearPackChatToolStatus(
    window: ReferenceBrowserWindow,
    requestId?: string,
  ): void {
    const status = this.packChatToolStatuses.get(window);
    if (!status || (requestId && status.taskId !== requestId)) return;
    this.packChatToolStatuses.delete(window);
    this.options.onPackChatToolStatus?.(window, { ...status, status: "idle" });
  }

  private publishActivePackChatRequest(window: ReferenceBrowserWindow): void {
    this.options.onActivePackChatRequest?.(
      window,
      this.currentActivePackChatRequest(window),
    );
  }

  private clearComponentReviewPause(window: ReferenceBrowserWindow, accepted = false): void {
    const continuation = this.componentContinuations.get(window);
    const pause = continuation?.waitingForReview;
    if (!pause) return;
    delete continuation!.waitingForReview;
    if (!accepted) {
      continuation!.stopped = true;
      continuation!.consumerCheckController?.abort();
      if (this.componentContinuations.get(window) === continuation) {
        this.componentContinuations.delete(window);
      }
    }
    if (!pause.settled) {
      pause.settled = true;
      pause.resolve(accepted);
    }
    this.publishActivePackChatRequest(window);
  }

  private clearPreparedPackChat(pending: PendingPackChatReview): void {
    for (const item of pending.evidence.values()) {
      item.bytes.fill(0);
      item.licenseBytes?.fill(0);
    }
    pending.attachments.splice(0);
  }

  listEvidence(window: ReferenceBrowserWindow): PackEvidenceReviewItemV1[] {
    const workspace = this.requireWorkspace(window);
    const snapshot = workspace.service.currentSnapshot();
    return workspace.evidenceStore.reviewItems(snapshot.selectedEvidence
      .filter((receipt) => receipt.review !== "rejected").map((receipt) => receipt.evidenceId));
  }

  async readEvidence(
    window: ReferenceBrowserWindow,
    evidenceId: string,
  ): Promise<{ mimeType: string; bytes: Uint8Array }> {
    const workspace = this.requireWorkspace(window);
    const receipt = workspace.service.currentSnapshot().selectedEvidence
      .find((item) => item.evidenceId === evidenceId);
    if (!receipt) {
      throw new Error("The reviewed Pack capture is not available.");
    }
    const content = await workspace.evidenceStore.read(receipt);
    return { mimeType: content.mimeType, bytes: content.bytes };
  }

  readArtifact(
    window: ReferenceBrowserWindow,
    filePath: string,
  ): { mimeType: string; bytes: Uint8Array } {
    return this.requireWorkspace(window).service.readDraftArtifact(filePath);
  }

  selectEvidence(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
    evidenceIdsValue: unknown,
  ): PackWorkspaceSnapshotV1 {
    const workspace = this.requireWorkspace(window);
    const selection = packEvidenceSelectionSchemaV1.parse({ binding: bindingValue, evidenceIds: evidenceIdsValue });
    const available = new Map(workspace.evidenceStore.reviewItems()
      .map((item) => [item.receipt.evidenceId, item.receipt]));
    const requested = selection.evidenceIds.map((id) => {
      const receipt = available.get(id);
      if (!receipt) throw new Error("A selected Pack evidence receipt is not available.");
      return receipt;
    });
    const selectedGroupIds = new Set(
      requested
        .filter((receipt) => receipt.representation === "screenshot" && receipt.groupId)
        .map((receipt) => receipt.groupId!),
    );
    const receipts: PackEvidenceReceiptV1[] = [];
    const seenIds = new Set<string>();
    const addReceipt = (receipt: PackEvidenceReceiptV1) => {
      if (seenIds.has(receipt.evidenceId)) return;
      seenIds.add(receipt.evidenceId);
      receipts.push(receipt);
    };
    for (const receipt of requested) {
      if ((receipt.representation === "dom" || receipt.representation === "styles") &&
          receipt.groupId && !selectedGroupIds.has(receipt.groupId)) {
        continue;
      }
      addReceipt(receipt);
      if (receipt.representation === "screenshot" && receipt.groupId) {
        for (const item of available.values()) {
          if (item.groupId === receipt.groupId &&
              (item.representation === "dom" || item.representation === "styles")) {
            addReceipt(item);
          }
        }
      }
    }
    return workspace.service.selectEvidence(receipts, selection.binding);
  }

  async isCaptureReferenceUrl(window: ReferenceBrowserWindow, url: string): Promise<boolean> {
    const snapshot = this.currentSnapshot(window);
    if (!snapshot) return false;
    const normalize = (value: string) => {
      try {
        const parsed = new URL(value);
        parsed.hash = "";
        return parsed.href;
      } catch { return null; }
    };
    const address = normalize(url);
    if (!address) return false;
    const references = await Promise.all(snapshot.brief.sourceIds.map((id) =>
      this.options.store.resolveReference(snapshot.workspaceId, id)));
    return references.some((reference) => reference && normalize(reference) === address);
  }

  async captureBrowserEvidence(
    window: ReferenceBrowserWindow,
    requestValue: unknown,
    options?: { runOwnedWrite?: <T>(operation: () => Promise<T>) => Promise<T> },
  ): Promise<PackBrowserCapturePreviewV1> {
    const request = packBrowserCaptureRequestSchemaV1.parse(requestValue);
    const workspace = this.requireWorkspace(window);
    const snapshot = workspace.service.currentSnapshot();
    if (!sameBinding(request.binding, workspaceBinding(snapshot))) {
      throw new Error("The Pack workspace changed before browser capture.");
    }
    if (!snapshot.brief.sourceIds.includes(request.referenceId)) {
      throw new Error(`Choose a saved reference before capture. Saved references: ${
        snapshot.brief.sourceIds.slice(0, 8).join(", ") || "none"}.`);
    }
    if (!snapshot.brief.surfaces.some((surface) => surface.surfaceId === request.surfaceId)) {
      throw new Error(`"${request.surfaceId}" is not a surface of this Pack. Use one of: ${
        snapshot.brief.surfaces.slice(0, 12).map((surface) => surface.surfaceId).join(", ")}. ` +
        "Link the capture to a component through that component's targets.");
    }
    const targetId = request.targetId ?? request.surfaceId;
    resolveCaptureTarget(snapshot, request.surfaceId, targetId);
    const renderProfile = snapshot.brief.requestedCompatibility.renderProfiles
      .find((profile) => profile.profileId === request.profileId);
    if (!renderProfile) throw new Error("Choose a declared render profile before capture.");
    const owner = this.requireBrowserOwner(window, snapshot.workspaceId, snapshot.revision);
    if (!this.options.captureBrowser) {
      throw new Error("The Pack browser capture source is unavailable.");
    }

    let structure: PairedComponentStructure | undefined;
    const takeImage = async () => {
      const readIdentity = this.options.bindCaptureResponseIdentity?.(window, request.browserId);
      const captured = await this.options.captureBrowser!(window, request.browserId);
      return { captured, readIdentity };
    };
    let image: Awaited<ReturnType<typeof takeImage>>;
    if (!options?.runOwnedWrite && this.options.capturePairedComponentStructure) {
      const paired = await this.options.capturePairedComponentStructure(
        window,
        { selector: "body", projection: "viewport-layout" },
        takeImage,
      );
      image = paired.capture;
      structure = paired.structure;
    } else {
      image = await takeImage();
    }
    const { captured, readIdentity } = image;
    try {
      if (!captured.origin) throw new Error("The Pack browser capture has no source.");
      const current = this.requireWorkspace(window);
      const currentSnapshot = current.service.currentSnapshot();
      const currentOwner = this.requireBrowserOwner(window, currentSnapshot.workspaceId, currentSnapshot.revision);
      if (current !== workspace || !sameBinding(request.binding, workspaceBinding(currentSnapshot))) {
        throw new Error("The Pack workspace binding changed during browser capture.");
      }
      if (currentOwner.ownerGeneration !== owner.ownerGeneration ||
          captured.ownerGeneration !== owner.ownerGeneration) {
        throw new Error("The Pack browser owner changed during capture.");
      }
      if (captured.browserId !== request.browserId) {
        throw new Error("The Pack browser tab binding changed during capture.");
      }
      if (!Number.isSafeInteger(captured.pixelWidth) || !Number.isSafeInteger(captured.pixelHeight) ||
          !(captured.png instanceof Uint8Array) || captured.png.byteLength === 0 ||
          captured.png.byteLength > 8 * 1024 * 1024 || sha256(captured.png) !== captured.sha256) {
        throw new Error("The Pack browser capture failed image integrity checks.");
      }
      const savedReferenceUrl = await this.options.store.resolveReference(snapshot.workspaceId, request.referenceId);
      if (!savedReferenceUrl) {
        throw new Error("The Pack reference binding could not be resolved.");
      }
      const validOrigin = captured.origin.kind === "synthetic-fixture"
        ? captured.origin.fixtureId === "synthetic-reference"
        : captured.origin.kind === "public-web" && isAllowedPublicReferenceUrl(captured.origin.url);
      if (!validOrigin) {
        throw new Error("The Pack browser capture is not from an allowed source.");
      }
      let resolvedReferenceId = request.referenceId;
      let effectiveBinding = request.binding;
      if (captured.origin.kind === "public-web" &&
          !this.isSameReferencePage(window, savedReferenceUrl, captured.origin.url)) {
        let saved: URL;
        let currentUrl: URL;
        try {
          saved = new URL(savedReferenceUrl);
          currentUrl = new URL(captured.origin.url);
        } catch {
          throw new Error("The Pack browser capture is not from an allowed source.");
        }
        if (saved.origin !== currentUrl.origin) {
          throw new Error("The Pack browser capture site is not approved for this reference.");
        }
        const scopeKey = owner.packScopeKey ??
          (owner.kind === "pack-workspace" ? `pack:${owner.workspaceId}` : undefined);
        if (!this.isPackOriginApproved(window, currentUrl.origin, scopeKey)) {
          throw new Error("The Pack browser capture site is not approved for this page.");
        }
        const trimPath = (value: string) => value.replace(/\/+$/u, "") || "/";
        const targetPath = trimPath(currentUrl.pathname);
        const existingReferences = await this.options.store.listReferences(currentSnapshot.workspaceId);
        const matchingReference = existingReferences.find((reference) => {
          if (!currentSnapshot.brief.sourceIds.includes(reference.referenceId)) return false;
          try {
            const parsed = new URL(reference.url);
            return parsed.origin === currentUrl.origin && trimPath(parsed.pathname) === targetPath;
          } catch {
            return false;
          }
        });
        if (matchingReference) {
          resolvedReferenceId = matchingReference.referenceId;
        } else {
          const newReferenceId = `reference-${randomUUID()}`;
          const locatorUrl = referenceLocatorUrl(captured.origin.url);
          const preSaveBinding = workspaceBinding(currentSnapshot);
          const saveReference = () => workspace.service.saveReference(
            newReferenceId,
            locatorUrl,
            preSaveBinding,
            () => this.assertSaveOwnerCurrent(window, workspace, preSaveBinding),
          );
          const updatedSnapshot = options?.runOwnedWrite
            ? await options.runOwnedWrite(saveReference)
            : await saveReference();
          resolvedReferenceId = newReferenceId;
          effectiveBinding = workspaceBinding(updatedSnapshot);
        }
      }
      const provenance = {
        kind: captured.origin.kind === "synthetic-fixture"
          ? "synthetic-browser-fixture"
          : "public-web",
        workspaceId: snapshot.workspaceId,
        workspaceRevision: effectiveBinding.expectedWorkspaceRevision,
        workspaceGeneration: owner.ownerGeneration,
        browserId: captured.browserId,
        browserOwnerGeneration: captured.ownerGeneration,
        navigationGeneration: captured.navigationGeneration,
        captureContext: {
          referenceId: resolvedReferenceId,
          surfaceId: request.surfaceId,
          targetId,
          profileId: request.profileId,
          stateDescription: request.stateDescription,
          ...(request.stateId ? { stateId: request.stateId } : {}),
        },
        ...(captured.origin.kind === "synthetic-fixture"
          ? { fixtureId: captured.origin.fixtureId }
          : { url: captured.origin.url }),
      };
      const pairedPayloads = this.splitPairedStructurePayloads(structure);
      const siteBuildId = sanitizeSiteBuildId(structure?.siteBuildId);
      const captureId = `capture-${randomUUID()}`;
      const groupId = `evidence-${captureId.slice("capture-".length)}`;
      const identityRead = captured.origin.kind === "public-web" && readIdentity
        ? captureRead(await readIdentity(groupId, captured.origin.url))
        : captured.origin.kind === "public-web" && this.options.bindCaptureResponseIdentity
          ? captureRead(null)
          : undefined;
      const captureGap = [
        structure?.gap ?? (structure && !pairedPayloads
          ? pairedComponentStructureDataGap(structure.data) ?? pairedCaptureSizeGap
          : null),
        !options?.runOwnedWrite && captured.origin.kind === "public-web" && !siteBuildId &&
          this.options.bindCaptureResponseIdentity ? captureBuildGap(identityRead) : null,
      ].filter(Boolean).join(" ");
      const capture = packBrowserCapturePreviewSchemaV1.parse({
        schemaVersion: 1,
        binding: effectiveBinding,
        captureId,
        referenceId: resolvedReferenceId,
        surfaceId: request.surfaceId,
        targetId,
        profileId: request.profileId,
        stateDescription: request.stateDescription,
        sha256: captured.sha256,
        capturedAt: captured.capturedAt,
        width: captured.pixelWidth,
        height: captured.pixelHeight,
        provenance,
        bytes: new Uint8Array(captured.png),
        ...(siteBuildId ? { productBuild: siteBuildId } : {}),
        ...(pairedPayloads ? {
          domPreview: pairedPayloads.domText,
          stylesPreview: pairedPayloads.stylesText,
        } : {}),
        ...(captureGap ? { captureGroupGap: captureGap } : {}),
      });
      let pending = this.pendingBrowserCaptures.get(window);
      if (!pending) {
        pending = new Map();
        this.pendingBrowserCaptures.set(window, pending);
      }
      const pendingBytes = [...pending.values()]
        .reduce((total, entry) => total + entry.capture.bytes.byteLength, 0);
      if (pending.size >= 128 || pendingBytes + capture.bytes.byteLength > maxPendingBrowserCaptureBytes) {
        capture.bytes.fill(0);
        throw new Error("The Pack workspace has too much unreviewed browser capture data.");
      }
      pending.set(capture.captureId, { binding: effectiveBinding, capture, ...(structure ? { structure } : {}),
        ...(identityRead ? { identityRead } : {}) });
      if (!options?.runOwnedWrite) this.markEarlierCaptureChoicesStale(window, capture);
      return { ...capture, bytes: new Uint8Array(capture.bytes) };
    } finally {
      captured.png.fill(0);
    }
  }

  private markEarlierCaptureChoicesStale(window: ReferenceBrowserWindow, capture: PackBrowserCapturePreviewV1): void {
    for (const [priorCaptureId, prior] of this.pendingBrowserCaptures.get(window) ?? []) {
      if (priorCaptureId !== capture.captureId && prior.binding.workspaceId === capture.binding.workspaceId) {
        void this.markCaptureChoiceStale(window, priorCaptureId, "The capture was replaced.").catch(() => undefined);
      }
    }
  }

  discardBrowserCapture(window: ReferenceBrowserWindow, requestValue: unknown): boolean {
    const request = packBrowserCaptureDiscardSchemaV1.parse(requestValue);
    const workspace = this.requireWorkspace(window);
    const snapshot = workspace.service.currentSnapshot();
    if (!sameBinding(request.binding, workspaceBinding(snapshot))) {
      throw new Error("The Pack workspace changed before capture discard.");
    }
    const owner = this.requireBrowserOwner(window, snapshot.workspaceId, snapshot.revision);
    const pending = this.pendingBrowserCaptures.get(window);
    const entry = pending?.get(request.captureId);
    if (!entry) return false;
    if (!sameBinding(entry.binding, request.binding) ||
        entry.capture.provenance.kind === "accepted-pack" ||
        entry.capture.provenance.workspaceGeneration !== owner.ownerGeneration) {
      throw new Error("The browser capture changed before it was discarded.");
    }
    entry.capture.bytes.fill(0);
    pending!.delete(request.captureId);
    void this.markCaptureChoiceStale(window, request.captureId, "The capture was discarded.");
    if (pending!.size === 0) this.pendingBrowserCaptures.delete(window);
    return true;
  }

  reviewBrowserEvidence(window: ReferenceBrowserWindow, reviewValue: unknown): PackEvidenceReviewItemV1 {
    const review = packBrowserEvidenceReviewSchemaV1.parse(reviewValue);
    const workspace = this.requireWorkspace(window);
    const snapshot = workspace.service.currentSnapshot();
    if (!sameBinding(review.binding, workspaceBinding(snapshot))) {
      throw new Error("The Pack workspace changed before capture review.");
    }
    const owner = this.requireBrowserOwner(window, snapshot.workspaceId, snapshot.revision);
    const pending = this.pendingBrowserCaptures.get(window)?.get(review.captureId);
    if (!pending || !sameBinding(pending.binding, review.binding) ||
        pending.capture.sha256 !== review.sha256 ||
        pending.capture.provenance.kind === "accepted-pack" ||
        pending.capture.provenance.workspaceGeneration !== owner.ownerGeneration) {
      throw new Error("The browser capture changed before it was reviewed.");
    }

    const evidenceId = `evidence-${pending.capture.captureId.slice("capture-".length)}`;
    const provenance = pending.capture.provenance;
    const evidenceBytes = review.redactedBytes ?? pending.capture.bytes;
    if (review.redaction === "reviewed") {
      assertCapturePng(
        evidenceBytes,
        pending.capture.width,
        pending.capture.height,
        this.options.decodeImage,
      );
    }
    const pairedPayloads = this.splitPairedStructurePayloads(pending.structure);
    const productBuild = sanitizeSiteBuildId(pending.structure?.siteBuildId) ?? "Product build not recorded.";
    const locator = provenance.kind === "public-web"
      ? { kind: "public-url" as const, value: referenceLocatorUrl(provenance.url) }
      : { kind: "opaque" as const, value: `synthetic-fixture:${provenance.fixtureId}` };
    const renderProfile = workspace.service.currentSnapshot().brief.requestedCompatibility.renderProfiles
      .find((profile) => profile.profileId === pending.capture.profileId) ?? null;
    const supplyPurposes = provenance.kind === "public-web" && review.allowModelContext
      ? ["local-review" as const, "model-context" as const]
      : ["local-review" as const];
    const receipt = packEvidenceReceiptSchemaV1.parse({
      schemaVersion: 1,
      evidenceId,
      sourceId: pending.capture.referenceId,
      assetId: null,
      ...(pairedPayloads || this.options.bindCaptureResponseIdentity ? { groupId: evidenceId } : {}),
      representation: "screenshot",
      filePath: `references/${evidenceId}.png`,
      byteCount: evidenceBytes.byteLength,
      sha256: sha256(evidenceBytes),
      sourceRevision: 0,
      captureRevision: pending.capture.provenance.navigationGeneration,
      locator,
      capturedAt: pending.capture.capturedAt,
      productBuild,
      renderProfile,
      redaction: review.redaction,
      review: "reviewed",
      supplyPurposes,
      provenance: pending.capture.provenance,
    });
    const groupReceipts: Array<{
      receipt: PackEvidenceReceiptV1;
      bytes: Uint8Array;
      mimeType: string;
    }> = [{ receipt, bytes: evidenceBytes, mimeType: "image/png" }];
    if (pairedPayloads) {
      const textReview = review.groupTextReviewed === true ? "reviewed" : "pending";
      for (const [representation, payloadBytes] of [
        ["dom", pairedPayloads.domBytes],
        ["styles", pairedPayloads.stylesBytes],
      ] as const) {
        const textId = `evidence-${randomUUID()}`;
        groupReceipts.push({
          receipt: packEvidenceReceiptSchemaV1.parse({
            schemaVersion: 1,
            evidenceId: textId,
            sourceId: pending.capture.referenceId,
            assetId: null,
            groupId: evidenceId,
            representation,
            filePath: `references/${textId}.${representation}.json`,
            byteCount: payloadBytes.byteLength,
            sha256: sha256(payloadBytes),
            sourceRevision: 0,
            captureRevision: pending.capture.provenance.navigationGeneration,
            locator,
            capturedAt: pending.capture.capturedAt,
            productBuild,
            renderProfile,
            redaction: "reviewed",
            review: textReview,
            supplyPurposes,
            provenance: pending.capture.provenance,
          }),
          bytes: payloadBytes,
          mimeType: "application/json",
        });
      }
    }
    let registered = false;
    try {
      workspace.service.preflightCaptureGroup(
        [],
        provenance.kind === "public-web" && this.options.bindCaptureResponseIdentity
          ? {
            groupId: evidenceId,
            tuple: pending.identityRead?.tuple ?? null,
            url: provenance.url,
            reason: pending.identityRead ? pending.identityRead.reason : "observation-unavailable",
          }
          : undefined,
      );
      for (const item of groupReceipts) {
        workspace.evidenceStore.register(item.receipt, {
          bytes: new Uint8Array(item.bytes),
          mimeType: item.mimeType,
        });
      }
      registered = true;
    } finally {
      review.redactedBytes?.fill(0);
    }
    if (provenance.kind === "public-web" && this.options.bindCaptureResponseIdentity) {
      workspace.service.recordCaptureIdentity(evidenceId, pending.identityRead?.tuple ?? null, provenance.url,
        pending.identityRead ? pending.identityRead.reason : "observation-unavailable");
      void this.saveComponentWorkspaceForAgent(window, workspace).catch((error) => {
        console.error("Pack capture session persistence failed:", error);
      });
    }
    if (registered) {
      pending.capture.bytes.fill(0);
      this.pendingBrowserCaptures.get(window)?.delete(review.captureId);
      void this.markCaptureChoiceStale(window, review.captureId, "The capture was replaced by reviewed evidence.");
    }
    return workspace.evidenceStore.reviewItems(snapshot.selectedEvidence.map((item) => item.evidenceId))
      .find((item) => item.receipt.evidenceId === evidenceId)!;
  }

  /** Accepts or rejects an agent capture from the editor review queue. Send consent is unchanged. */
  async decideAgentEvidence(window: ReferenceBrowserWindow, value: unknown): Promise<PackWorkspaceSnapshotV1> {
    const decision = packAgentEvidenceDecisionSchemaV1.parse(value);
    const workspace = this.requireWorkspace(window);
    const snapshot = workspace.service.currentSnapshot();
    if (!sameBinding(decision.binding, workspaceBinding(snapshot))) {
      throw new Error("The Pack workspace changed before the capture review.");
    }
    const receipt = snapshot.selectedEvidence.find((item) => item.evidenceId === decision.evidenceId);
    if (!receipt || receipt.sha256 !== decision.sha256 || receipt.representation !== "screenshot" ||
        receipt.review === "rejected" ||
        (decision.decision === "accept" && receipt.review === "reviewed" && !decision.groupTextReviewed)) {
      throw new Error("This capture changed or cannot take that review decision.");
    }
    const review = decision.decision === "accept" ? "reviewed" : "rejected";
    const updated = await workspace.service.saveDraftEvidenceReview(
      decision.evidenceId, review, workspaceBinding(snapshot),
      decision.groupTextReviewed !== undefined
        ? { groupTextReviewed: decision.groupTextReviewed }
        : undefined,
      () => this.assertSaveOwnerCurrent(window, workspace, workspaceBinding(snapshot)),
      (committed) => {
        for (const item of committed.selectedEvidence) {
          const previous = snapshot.selectedEvidence.find((receipt) => receipt.evidenceId === item.evidenceId);
          if (previous && previous.review !== item.review &&
              (item.review === "reviewed" || item.review === "rejected")) {
            workspace.evidenceStore.updateReview(item.evidenceId, item.review);
          }
        }
      });
    const current = workspace.service.currentSnapshot();
    const continuation = this.componentContinuations.get(window);
    const pause = continuation?.waitingForReview;
    if (pause) {
      const owner = this.options.browserOwners.getBinding(window);
      const ownerCurrent = this.openWorkspaces.get(window) === workspace &&
        owner === workspace.owner &&
        owner?.workspaceId === current.workspaceId &&
        owner.ownerGeneration === continuation!.ownerGeneration;
      if (decision.decision === "reject" && ownerCurrent) {
        this.clearComponentReviewPause(window);
        await this.appendContinuationNote(window, current.workspaceId, continuation!.requestId,
          "Autopilot stopped because a capture group was rejected. The rejection was saved. Autopilot will not recapture it automatically.",
          "stopped");
      } else if (!ownerCurrent) {
        this.clearComponentReviewPause(window);
      } else if (decision.decision === "accept" &&
          !captureReviewBlocker(current)) {
        pause.binding = workspaceBinding(current);
        this.clearComponentReviewPause(window, true);
      }
    }
    return current;
  }

  async getSendDisclosure(
    window: ReferenceBrowserWindow,
    modelId: string,
  ): Promise<PackSendDisclosureV1> {
    modelId = packIdSchema.parse(modelId);
    const workspace = this.requireWorkspace(window);
    const snapshot = workspace.service.currentSnapshot();
    const binding = workspaceBinding(snapshot);
    const briefHash = packBriefHash(snapshot.brief);
    const receipts = snapshot.selectedEvidence.filter((receipt) => receipt.review !== "rejected");
    const sendLimitExceeded = receipts.length > packLimitsV1.modelEvidence;
    const outboundReceipts = sendLimitExceeded ? [] : receipts;
    const review = {
      schemaVersion: 1 as const,
      binding,
      briefHash,
      evidence: outboundReceipts.map((receipt) => ({
        evidenceId: receipt.evidenceId,
        sha256: receipt.sha256,
        purpose: "model-context" as const,
      })),
      modelId,
    };
    const evidenceReview = workspace.evidenceStore.reviewItems(
      outboundReceipts.map((receipt) => receipt.evidenceId),
    );
    const blockers = evidenceReview.flatMap((item) =>
      item.selected ? item.blockers.map((message) => `${item.receipt.evidenceId}: ${message}`) : []);
    if (sendLimitExceeded) {
      blockers.push(`At most ${packLimitsV1.modelEvidence} selected non-rejected evidence records can be sent.`);
    }
    if (receipts.length === 0) blockers.push("Select at least one reviewed reference before Send.");
    if (!this.options.model.isModelAvailable(modelId)) blockers.push("Select a current available model before Send.");

    let prompt = "";
    let prepared = new Map<string, PreparedPackEvidenceV1>();
    if (blockers.length === 0) {
      try {
        const context = await preparePackCreatorModelContext(
          snapshot.brief,
          review,
          binding,
          outboundReceipts,
          workspace.evidenceStore,
        );
        prompt = context.prompt;
        prepared = context.evidence;
      } catch {
        blockers.push("The selected reference bytes changed or are no longer available.");
      }
    }
    this.assertDisclosureCurrent(window, workspace, binding);

    const evidence: PackEvidenceDisclosureV1[] = [];
    for (const receipt of outboundReceipts) {
      let preparedEvidence = prepared.get(receipt.evidenceId);
      if (!preparedEvidence) {
        try {
          const content = await workspace.evidenceStore.read(receipt);
          preparedEvidence = { receipt, ...content };
        } catch {
          blockers.push(`${receipt.evidenceId}: The reference bytes are not available for review.`);
          continue;
        }
      }
      this.assertDisclosureCurrent(window, workspace, binding);
      const reviewItem = evidenceReview.find((item) => item.receipt.evidenceId === receipt.evidenceId);
      evidence.push({
        evidenceId: receipt.evidenceId,
        representation: receipt.representation,
        includedForSend: false,
        sentAs: "not-sent",
        attachmentName: null,
        modelEligible: reviewItem?.modelEligible ?? false,
        blockers: reviewItem?.blockers ?? ["The reference is not available for review."],
        mimeType: preparedEvidence.mimeType,
        byteCount: preparedEvidence.bytes.byteLength,
        sha256: receipt.sha256,
        contentBase64: Buffer.from(preparedEvidence.bytes).toString("base64"),
        suitability: reviewItem?.suitability ?? { establishes: [], limitations: [] },
      });
    }
    this.assertDisclosureCurrent(window, workspace, binding);
    const canSend = blockers.length === 0 && prompt.length > 0;
    for (const item of evidence) {
      item.includedForSend = canSend;
      if (!canSend) continue;
      if (item.representation === "screenshot" || item.representation === "icon") {
        item.sentAs = "attachment";
        item.attachmentName = `evidence-${item.evidenceId}`;
      } else {
        item.sentAs = "user-message";
      }
    }
    const instructions = this.options.model.getTaskInstructions?.("pack-candidate") ??
      formatAgentDisclosure(assembleAgentTaskRuntime("pack-candidate", {
        agentRuntimeDirectory: resolveAgentRuntimeDirectory(),
      }));
    const disclosure = packSendDisclosureSchemaV1.parse({
      schemaVersion: 1,
      binding,
      briefHash,
      modelId,
      selectedEvidenceIds: outboundReceipts.map((receipt) => receipt.evidenceId),
      instructions,
      responseSchema: packCandidateOutputJsonSchemaV1,
      prompt,
      evidence,
      approval: review,
      canSend,
      blockers: blockers.length > 128
        ? [...blockers.slice(0, 127), "Additional selected reference blockers are present."]
        : blockers,
    });
    return disclosure;
  }

  getLibraryAcceptanceData(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
  ): PackLibraryAcceptancePreviewV1 {
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    return this.requireWorkspace(window).service.libraryAcceptanceData(binding);
  }

  async acceptLibrary(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
    packageContentHash: string,
  ) {
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    return this.requireWorkspace(window).service.acceptLibrary(binding, packageContentHash);
  }

  setStrictVisual(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
    strictVisualValue: unknown,
  ): PackWorkspaceSnapshotV1 {
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    if (typeof strictVisualValue !== "boolean") {
      throw new Error("The visual check option must be true or false.");
    }
    return this.requireWorkspace(window).service.setStrictVisual(binding, strictVisualValue);
  }

  cancelBuild(window: ReferenceBrowserWindow, bindingValue: unknown): void {
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    this.requireWorkspace(window).service.cancelBuildForBinding(binding);
  }

  async command(window: ReferenceBrowserWindow, commandValue: unknown): Promise<PackWorkspaceSnapshotV1> {
    const workspace = this.requireWorkspace(window);
    const snapshot = workspace.service.currentSnapshot();
    const command = validatePackCreatorCommand(
      commandValue,
      workspaceBinding(snapshot),
      candidateSelection(snapshot),
    ) as PackCreatorCommandV1;
    let result: PackWorkspaceSnapshotV1;
    switch (command.kind) {
      case "update-brief":
        result = workspace.service.updateBrief(command.brief, command.binding);
        break;
      case "replace-source":
        result = workspace.service.replaceCandidate(command.candidate, command.binding);
        break;
      case "review-send":
        workspace.service.start({ binding: command.binding, review: command.review });
        result = workspace.service.currentSnapshot();
        break;
      case "validate-candidate":
        result = await this.prepareCandidateForAcceptance(
          window, workspace, command.binding, command.modelId);
        break;
      case "cancel":
        if (!command.binding.requestId || !workspace.service.cancel(command.binding.requestId)) {
          throw new Error("The Pack request changed before cancellation.");
        }
        result = workspace.service.currentSnapshot();
        break;
      case "save-draft":
        await workspace.service.saveDraft(command.binding, () =>
          this.assertSaveOwnerCurrent(window, workspace, command.binding));
        result = workspace.service.currentSnapshot();
        break;
      case "build":
        result = await workspace.service.build(command.binding);
        break;
      case "open-preview":
        result = await workspace.service.requestPreview(
          command.binding,
          command.componentId,
          command.profileId,
          command.stateId,
        );
        break;
      case "close-preview":
        result = await workspace.service.closePreview(command.binding);
        break;
      case "accept-library":
        await workspace.service.acceptLibrary(command.binding, command.packageContentHash);
        result = workspace.service.currentSnapshot();
        break;
      default:
        throw new Error("This Pack creator command is not supported.");
    }
    if (this.openWorkspaces.get(window) !== workspace) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.requireWorkspace(window);
    return result;
  }

  isPreviewCurrent(binding: PackPreviewBindingV1): boolean {
    const owner = this.workspacesById.get(binding.workspaceId);
    return !!owner && !owner.window.isDestroyed() &&
      owner.workspace.service.isCurrentPreviewBinding(binding);
  }

  handlePreviewEvent(event: PackPreviewEventV1): void {
    const owner = this.workspacesById.get(event.binding.workspaceId);
    if (!owner || owner.window.isDestroyed()) return;
    owner.workspace.service.handlePreviewEvent(event);
  }

  handleIconCollectionSnapshot(
    window: ReferenceBrowserWindow,
    snapshot: PackIconCollectionWorkspaceSnapshotV2,
  ): void {
    const directory = this.options.iconWorkspaceOwnerDirectory;
    if (directory !== undefined) {
      const workspaceDirectory = typeof directory === "function"
        ? directory(snapshot.workspaceId)
        : directory;
      const intake = this.options.browserOwners.getBrowserBinding(window);
      const owner = intake?.kind === "pack-intake"
        ? this.options.browserOwners.adoptIntake(
            window, intake, snapshot.workspaceId, snapshot.revision, workspaceDirectory)
        : this.options.browserOwners.bind(
            window, snapshot.workspaceId, snapshot.revision, workspaceDirectory);
      if (this.options.browserOwners.getBinding(window) !== owner) {
        throw new Error("The Pack workspace owner changed.");
      }
    }
    const active = this.activePackChatRequests.get(window);
    if (active?.workspace.kind === "icons" &&
        active.review.binding.workspaceId === snapshot.workspaceId &&
        active.review.binding.expectedWorkspaceRevision !== snapshot.revision) {
      if (active.selfCommitDepth || this.activeIconDownloads.has(window)) {
        this.refreshActivePackChatBinding(window, { kind: "icons", service: active.workspace.service });
      } else {
        this.options.downloadSources?.cancelActiveForPack(snapshot.workspaceId);
        this.cancelPendingPackChatSteering(active);
        active.controller.abort();
      }
    }
  }

  releaseIconCollectionOwner(window: ReferenceBrowserWindow, bindingValue: unknown): void {
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    if (this.activePackChatRequests.has(window)) return;
    const owner = this.options.browserOwners.getBinding(window);
    if (owner?.workspaceId === binding.workspaceId &&
        owner.revision === binding.expectedWorkspaceRevision) {
      this.clearPackChatToolStatus(window);
      void this.options.downloadSources?.closePack(binding.workspaceId).catch(() => undefined);
      this.options.browserOwners.clear(window);
      void this.options.getIconCollections?.()?.close(window).catch(() => undefined);
    }
  }

  handlePreviewClosed(
    binding: PackPreviewBindingV1,
    reason: "stale" | "timeout" | "crash" | "policy" | "closed",
  ): void {
    const owner = this.workspacesById.get(binding.workspaceId);
    if (!owner || owner.window.isDestroyed()) return;
    owner.workspace.service.handlePreviewClosed(binding, reason);
  }

  close(
    window: ReferenceBrowserWindow,
    expectedOwner?: PackWorkspaceOwner | null,
    force = false,
  ): boolean {
    const owner = this.options.browserOwners.getBinding(window);
    if (expectedOwner === null && (owner || this.openWorkspaces.has(window))) return false;
    if (expectedOwner && (!owner ||
        owner.workspaceId !== expectedOwner.workspaceId ||
        owner.revision !== expectedOwner.revision ||
        owner.ownerGeneration !== expectedOwner.ownerGeneration)) return false;
    const workspace = this.openWorkspaces.get(window);
    if (expectedOwner && owner !== workspace?.owner) return false;
    if (!force && this.activePackChatRequests.has(window)) {
      throw new Error("A Pack run is still using the browser. Stop the run or wait for it to finish.");
    }
    const continuation = this.componentContinuations.get(window);
    if (continuation) continuation.stopped = true;
    this.clearComponentReviewPause(window);
    this.componentContinuations.delete(window);
    this.componentContinueApprovals.delete(window);
    const active = this.activePackChatRequests.get(window);
    if (active) this.cancelPendingPackChatSteering(active);
    active?.controller.abort();
    if (force) {
      this.activePackChatRequests.delete(window);
      this.publishActivePackChatRequest(window);
    }
    this.clearPackChatToolStatus(window);
    this.clearPendingPackChatReview(window);
    this.pendingOpens.get(window)?.unsubscribe();
    this.pendingOpens.delete(window);
    this.clearPendingBrowserCaptures(window);
    if (!workspace) {
      if (!expectedOwner) this.options.browserOwners.clear(window);
      return !expectedOwner;
    }
    workspace.unsubscribe();
    this.openWorkspaces.delete(window);
    this.workspacesById.delete(workspace.service.currentSnapshot().workspaceId);
    this.options.browserOwners.clear(window);
    const request = workspace.service.currentSnapshot().request;
    if (request?.status === "generating") workspace.service.cancel(request.requestId);
    workspace.service.cancelBuild();
    workspace.service.cancelLibraryAcceptance();
    void workspace.service.closePreviewForWorkspace().catch(() => {
      console.error("Pack preview cleanup failed.");
    });
    workspace.evidenceStore.clear();
    return true;
  }

  private cancelPendingPackChatSteering(active: ActivePackChatRequest): void {
    const pending = active.pendingSteering;
    if (!pending) return;
    pending.interrupt();
    const cancel = pending.cancel;
    delete pending.cancel;
    cancel?.();
  }

  closeForWindow(window: ReferenceBrowserWindow): void {
    const active = this.activePackChatRequests.get(window);
    if (active) this.cancelPendingPackChatSteering(active);
    active?.controller.abort();
    if (active?.completion) void active.completion.catch(() => undefined);
    this.activePackChatRequests.delete(window);
    this.publishActivePackChatRequest(window);
    const intake = this.activePackIntakeRequests.get(window);
    intake?.controller.abort("window-closed");
    if (intake?.completion) void intake.completion.catch(() => undefined);
    this.activePackIntakeRequests.delete(window);
    const library = this.activePackLibraryChatRequests.get(window);
    library?.controller.abort("window-closed");
    if (library?.completion) void library.completion.catch(() => undefined);
    this.activePackLibraryChatRequests.delete(window);
    const continuation = this.componentContinuations.get(window);
    if (continuation) {
      continuation.stopped = true;
      continuation.consumerCheckController?.abort();
    }
    this.clearComponentReviewPause(window);
    this.componentContinuations.delete(window);
    this.clearPackChatToolStatus(window);
    this.close(window, undefined, true);
    const icons = this.options.getIconCollections?.();
    icons?.releaseWindow?.(window);
    this.packIntakes.delete(window);
    this.options.browserOwners.clear(window);
  }

  private attach(
    window: ReferenceBrowserWindow,
    snapshot: PackWorkspaceSnapshotV1,
    draftPackage: PackDraftPackageV1 | null,
    evidenceStore: PackCreatorEvidenceStore,
    publishInitial = true,
    saved = true,
    initialEvidence: readonly PreparedPackEvidenceV1[] = [],
  ): PackWorkspaceSnapshotV1 {
    this.clearPackChatToolStatus(window);
    if (this.workspacesById.has(snapshot.workspaceId)) {
      throw new Error("The Pack workspace is already open.");
    }
    const service = new PackCreatorService(snapshot, {
      model: this.options.model,
      evidenceReader: evidenceStore,
      store: this.options.store,
      ...(this.options.builder ? { builder: this.options.builder } : {}),
      ...(this.options.acceptanceChecks ? { acceptanceChecks: this.options.acceptanceChecks } : {}),
      ...(this.options.library ? { library: this.options.library } : {}),
      ...(this.options.previewHost ? { previewHost: this.options.previewHost } : {}),
      ...(this.options.consumerCheckAdapter ? {
        consumerCheckAdapter: this.options.consumerCheckAdapter,
      } : {}),
    }, draftPackage, saved, initialEvidence);
    const unsubscribeSnapshot = service.onSnapshot((next) => {
      const selected = new Map(next.selectedEvidence.map((receipt) => [receipt.evidenceId, receipt]));
      for (const item of evidenceStore.reviewItems()) {
        const receipt = selected.get(item.receipt.evidenceId);
        if (receipt && JSON.stringify(receipt.captureIdentity) !== JSON.stringify(item.receipt.captureIdentity)) {
          evidenceStore.updateCaptureIdentity(item.receipt.evidenceId, receipt.captureIdentity);
        } else if (!receipt && next.captureSession && !next.captureSession.digest && item.receipt.captureIdentity) {
          evidenceStore.updateCaptureIdentity(item.receipt.evidenceId, undefined);
        }
      }
      const activeChat = this.activePackChatRequests.get(window);
      if (activeChat?.workspace.kind === "component" &&
          activeChat.workspace.workspace.service === service &&
          activeChat.review.binding.expectedWorkspaceRevision !== next.revision) {
        if (!activeChat.selfCommitDepth) {
          this.options.recordLifecycle?.("pack-chat-aborted-by-change", {
            expectedRevision: activeChat.review.binding.expectedWorkspaceRevision,
            revision: next.revision,
            callPath: callPathOf(new Error().stack),
          });
          activeChat.controller.abort();
        }
      }
      const active = this.creationTasks.get(window);
      if (active && active.workspace.service === service &&
          next.creationTask?.taskId === active.taskId && next.creationTask.status === "running" &&
          next.creationTask.stage === "previewing" &&
          ["ready", "blocked", "failed", "closed"].includes(next.preview.status)) {
        this.updatePreviewTask(window, active, next);
      }
      this.publish(window, next, service);
    });
    const unsubscribePersisted = service.onPersisted((saved) => {
      if (this.openWorkspaces.get(window)?.service !== service || window.isDestroyed()) return;
      this.options.onSnapshot(window, saved, true);
    });
    const close = () => this.close(window);
    const navigation = (_event: Electron.Event, _url: string, inPlace: boolean, mainFrame: boolean) => {
      if (mainFrame && !inPlace) close();
    };
    const contents = window.webContents;
    const unsubscribeOwner = this.options.browserOwners.onChanged((changedWindow) => {
      const workspace = this.openWorkspaces.get(window);
      if (changedWindow !== window || !workspace || workspace.service !== service) return;
      const owner = this.options.browserOwners.getBinding(window);
      const current = service.currentSnapshot();
      if (!owner || owner.workspaceId !== current.workspaceId || owner.revision !== current.revision ||
          (!workspace.bindingOwner && owner !== workspace.owner)) {
        this.close(window);
      }
    });
    window.once("closed", close);
    contents.on("destroyed", close);
    contents.on("render-process-gone", close);
    contents.on("did-start-navigation", navigation);
    const unsubscribe = () => {
      unsubscribeSnapshot();
      unsubscribePersisted();
      unsubscribeOwner();
      window.removeListener("closed", close);
      contents.removeListener("destroyed", close);
      contents.removeListener("render-process-gone", close);
      contents.removeListener("did-start-navigation", navigation);
    };
    const workspace: OpenPackWorkspace = {
      service, evidenceStore, unsubscribe, owner: undefined, bindingOwner: false,
    };
    this.openWorkspaces.set(window, workspace);
    this.workspacesById.set(snapshot.workspaceId, { window, workspace });
    const current = service.currentSnapshot();
    if (publishInitial) {
      try {
        this.publish(window, current, service);
      } catch (error) {
        if (this.openWorkspaces.get(window) === workspace) this.close(window);
        throw error;
      }
    }
    return current;
  }

  private requireWorkspace(window: ReferenceBrowserWindow): OpenPackWorkspace {
    if (window.isDestroyed()) throw new Error("A destroyed window cannot use a Pack workspace.");
    const workspace = this.openWorkspaces.get(window);
    if (!workspace) throw new Error("Open a Pack workspace before using this operation.");
    const owner = this.options.browserOwners.getBinding(window);
    const snapshot = workspace.service.currentSnapshot();
    if (!owner || owner !== workspace.owner ||
        owner.workspaceId !== snapshot.workspaceId || owner.revision !== snapshot.revision) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.options.browserOwners.assertCurrent(owner);
    return workspace;
  }

  /** Saves agent-made workspace changes, so app exit and reopen do not find unsaved work. */
  private async saveComponentWorkspaceForAgent(
    window: ReferenceBrowserWindow,
    workspace: OpenPackWorkspace,
  ): Promise<void> {
    const binding = workspaceBinding(workspace.service.currentSnapshot());
    const assertCurrent = () => this.assertSaveOwnerCurrent(window, workspace, binding);
    if (workspace.service.currentSnapshot().candidate) {
      await workspace.service.saveDraft(binding, assertCurrent);
    } else {
      await workspace.service.saveBrief(binding, assertCurrent);
    }
  }

  /** Runs one workspace tool call after the earlier calls for the same window finish. */
  private bindSandboxExecutionCallback(
    window: ReferenceBrowserWindow,
    capturedRequest: ActivePackChatRequest | undefined,
    capturedToolCallId: string | undefined,
  ): { onExecutionStarted?: (() => void) | undefined; close(): void } {
    let callOpen = true;
    const onExecutionStarted =
      capturedRequest && capturedToolCallId && this.options.onToolExecutionContext
        ? () => {
            if (!callOpen ||
                this.activePackChatRequests.get(window) !== capturedRequest ||
                capturedRequest.controller.signal.aborted) {
              return;
            }
            this.options.onToolExecutionContext?.(
              capturedRequest.review.reviewId,
              capturedToolCallId,
              "sandbox",
            );
          }
        : undefined;
    return {
      onExecutionStarted,
      close: () => {
        callOpen = false;
      },
    };
  }

  private runWorkspaceToolInOrder<T>(window: ReferenceBrowserWindow, operation: () => Promise<T>): Promise<T> {
    const previous = this.workspaceToolQueues.get(window) ?? Promise.resolve();
    const result = previous.then(operation, operation);
    const settled = result.then(() => undefined, () => undefined);
    this.workspaceToolQueues.set(window, settled);
    void settled.then(() => {
      if (this.workspaceToolQueues.get(window) === settled) this.workspaceToolQueues.delete(window);
    });
    return result;
  }

  private recordWorkspaceToolTiming(toolName: string, queueWaitMs: number, runMs: number): void {
    try {
      this.options.recordLifecycle?.("workspace-tool-timing", {
        toolName,
        queueWaitMs,
        runMs,
      });
    } catch {
      // Diagnostics must not change tool behavior.
    }
  }

  /** Stops the active Pack Chat turn and any host continuation of it. */
  private stopActivePackChat(window: ReferenceBrowserWindow): void {
    const continuation = this.componentContinuations.get(window);
    if (continuation) {
      continuation.stopped = true;
      continuation.consumerCheckController?.abort();
    }
    this.clearComponentReviewPause(window);
    this.activePackChatRequests.get(window)?.controller.abort();
  }

  private async runHostConsumerCheck(
    window: ReferenceBrowserWindow,
    workspace: OpenPackWorkspace,
    turnId: string,
    taskId: string,
    state: PackChatStateV1,
    modelId: string,
    controller: AbortController,
  ): Promise<{ state: PackChatStateV1; snapshot: PackWorkspaceSnapshotV1 }> {
    let snapshot = workspace.service.currentSnapshot();
    this.publishPackChatToolStatus(window, {
      workspaceId: snapshot.workspaceId,
      workspaceKind: "components",
      taskId,
      status: "running",
    });
    try {
      await this.options.model.waitForRequestIdle?.(controller.signal);
      await workspace.service.runConsumerCheck(
        workspaceBinding(snapshot),
        modelId,
        controller.signal,
      );
    } catch (error) {
      if (controller.signal.aborted) throw error;
      snapshot = workspace.service.currentSnapshot();
      state = await this.appendContinuationNote(
        window,
        snapshot.workspaceId,
        turnId,
        `Consumer smoke test failed: ${copilotErrorMessage(error)}`,
      );
    } finally {
      this.clearPackChatToolStatus(window);
    }
    snapshot = workspace.service.currentSnapshot();
    await this.saveComponentWorkspaceForAgent(window, workspace);
    if (snapshot.consumerCheck?.status === "passed") {
      state = await this.appendContinuationNote(
        window,
        snapshot.workspaceId,
        turnId,
        "Consumer smoke test passed for the current kit.",
      );
    }
    return { state, snapshot };
  }

  private async prepareCandidateForAcceptance(
    window: ReferenceBrowserWindow,
    workspace: OpenPackWorkspace,
    expectedBinding: PackWorkspaceBindingV1,
    modelId: string,
    controller = new AbortController(),
  ): Promise<PackWorkspaceSnapshotV1> {
    if (!sameBinding(expectedBinding, workspaceBinding(workspace.service.currentSnapshot()))) {
      throw new PackCreatorError("stale-identity", "The Pack changed before candidate validation.");
    }
    const continuation = this.componentContinuations.get(window);
    if (continuation) continuation.consumerCheckController = controller;
    try {
      let snapshot = await workspace.service.validateCandidate(expectedBinding, controller.signal);
      if (controller.signal.aborted || this.openWorkspaces.get(window) !== workspace) {
        throw new PackCreatorError("stale-identity", "Candidate validation was stopped.");
      }
      let binding = workspaceBinding(snapshot);
      await workspace.service.saveDraft(binding, () =>
        this.assertSaveOwnerCurrent(window, workspace, binding));
      snapshot = workspace.service.currentSnapshot();
      if (controller.signal.aborted || !sameBinding(binding, workspaceBinding(snapshot))) {
        throw new PackCreatorError("stale-identity", "The Pack changed after the draft save.");
      }
      if (snapshot.build?.status === "succeeded") {
        let smokeError: unknown;
        try {
          await workspace.service.runConsumerCheck(binding, modelId, controller.signal);
        } catch (error) {
          smokeError = error;
        }
        const current = workspace.service.currentSnapshot();
        if (!controller.signal.aborted && this.openWorkspaces.get(window) === workspace &&
            sameBinding(binding, workspaceBinding(current)) &&
            current.consumerCheck && !workspace.service.isPersisted()) {
          try {
            await workspace.service.saveDraft(binding, () =>
              this.assertSaveOwnerCurrent(window, workspace, binding));
          } catch (error) {
            const persistenceError = new PackCreatorError("persistence-failure",
              `Could not save the consumer smoke result: ${copilotErrorMessage(error)}`);
            if (smokeError) {
              throw new AggregateError([smokeError, persistenceError],
                `${copilotErrorMessage(smokeError)}; ${persistenceError.message}`);
            }
            throw persistenceError;
          }
        }
        if (smokeError && (controller.signal.aborted ||
            !sameBinding(binding, workspaceBinding(workspace.service.currentSnapshot())) ||
            workspace.service.currentSnapshot().consumerCheck?.status !== "failed")) {
          throw new PackCreatorError(
            smokeError instanceof PackCreatorError ? smokeError.code : "required-evidence",
            `Consumer smoke test unavailable: ${copilotErrorMessage(smokeError)}`,
          );
        }
      }
      snapshot = workspace.service.currentSnapshot();
      if (!sameBinding(binding, workspaceBinding(snapshot))) {
        throw new PackCreatorError("stale-identity", "The Pack changed after the consumer smoke test.");
      }
      return snapshot;
    } finally {
      if (continuation?.consumerCheckController === controller) {
        delete continuation.consumerCheckController;
      }
    }
  }

  /**
   * Continues an incomplete Component Pack while the agent makes progress. Stop on failure,
   * a pending question, or the author's Stop. Autopilot also stops after three turns without
   * coverage progress; interactive batches ask the author before continuing past their limit.
   */
  private async continueComponentPackWhileProgressing(
    window: ReferenceBrowserWindow,
    workspace: OpenPackWorkspace,
    review: PackChatReviewV1,
    first: Promise<PackChatStateV1>,
    progressBefore: ReturnType<typeof componentPackProgress>,
    approved?: { turnId: string; firstCount: number; limit: number; autopilot: boolean;
      coverageProgress?: ComponentCoverageProgress },
  ): Promise<PackChatStateV1> {
    let finish!: () => void;
    const loop: ComponentPackContinuation = {
      requestId: approved?.turnId ?? review.reviewId,
      stopped: false,
      done: new Promise<void>((resolve) => { finish = resolve; }),
      ...(workspace.owner?.ownerGeneration !== undefined
        ? { ownerGeneration: workspace.owner.ownerGeneration }
        : this.options.browserOwners.getBinding(window)?.ownerGeneration !== undefined
          ? { ownerGeneration: this.options.browserOwners.getBinding(window)!.ownerGeneration }
          : {}),
    };
    const attemptedConsumerChecks = new Set<string>();
    this.componentContinuations.set(window, loop);
    try {
      let state = await first;
      let turnId = approved?.turnId ?? review.reviewId;
      let previous = progressBefore;
      const coverageProgress = approved?.coverageProgress ?? {
        bestCoverage: [...progressBefore.coverage],
        matchedCases: new Set(progressBefore.matchedCases),
        turnsWithoutCoverage: 0,
      };
      const { bestCoverage, matchedCases } = coverageProgress;
      let recoveredAfterGuardStop = false;
      const firstCount = approved?.firstCount ?? 1;
      const limit = approved?.limit ?? componentPackAutoContinueLimit;
      for (let count = firstCount; ; count++) {
        if (loop.stopped || this.openWorkspaces.get(window) !== workspace) return state;
        if (state.changeSets.some((changeSet) => changeSet.status === "proposed")) return state;
        const reply = [...state.messages].reverse()
          .find((message) => message.requestId === turnId && message.role === "assistant");
        // A turn that the loop guard stopped still continues when it made progress, with the
        // guard's message, so the agent changes its approach.
        const guardStop = reply?.status === "failed" ? this.loopGuardStops.get(turnId) : undefined;
        this.loopGuardStops.delete(turnId);
        if (!reply || (reply.status !== "complete" && !guardStop) || reply.choice?.status === "pending") return state;
        let snapshot = workspace.service.currentSnapshot();
        const reviewBlocker = captureReviewBlocker(snapshot);
        let resumedAfterReview = false;
        if (reviewBlocker && approved?.autopilot) {
          const accepted = await new Promise<boolean>((resolve) => {
            loop.waitingForReview = {
              binding: workspaceBinding(snapshot),
              startedAt: this.activePackChatRequests.get(window)?.startedAt ??
                new Date().toISOString(),
              message: review.message,
              mode: "autopilot",
              events: structuredClone(this.activePackChatRequests.get(window)?.events ?? []),
              resolve,
              settled: false,
            };
            this.publishActivePackChatRequest(window);
          });
          if (!accepted || loop.stopped || this.componentContinuations.get(window) !== loop) {
            await this.packChatMutations.get(window);
            return this.options.store.loadChat(snapshot.workspaceId, "components");
          }
          snapshot = workspace.service.currentSnapshot();
          const owner = this.options.browserOwners.getBinding(window);
          if (this.openWorkspaces.get(window) !== workspace ||
              owner !== workspace.owner ||
              owner?.ownerGeneration !== loop.ownerGeneration) {
            return await this.appendContinuationNote(
              window,
              snapshot.workspaceId,
              turnId,
              "Automatic continuation stopped because the Pack workspace owner changed.",
            );
          }
          const reviewedState = await this.options.store.loadChat(
            snapshot.workspaceId,
            "components",
          );
          if (this.activePackChatRequests.has(window) ||
              this.activePackChoiceRequests.has(window) ||
              this.acceptingPackChatChangeSets.has(window) ||
              reviewedState.changeSets.some((changeSet) => changeSet.status === "proposed") ||
              reviewedState.messages.some((message) =>
                message.choice &&
                ["pending", "resolving"].includes(message.choice.status))) {
            return await this.appendContinuationNote(
              window,
              snapshot.workspaceId,
              turnId,
              "Automatic continuation stopped because another Pack decision is waiting.",
            );
          }
          const remainingRequiredReview = captureReviewBlocker(snapshot);
          if (remainingRequiredReview) {
            return await this.appendContinuationNote(
              window,
              snapshot.workspaceId,
              turnId,
              "Automatic continuation stopped. A required capture still needs review.",
            );
          }
          resumedAfterReview = true;
        } else if (reviewBlocker && !approved?.autopilot) {
          return this.appendContinuationNote(window, snapshot.workspaceId, turnId,
            `${reviewBlocker} Then ask Pack Chat to continue.`);
        }
        const preparationCoverage = componentPackCoverage(snapshot);
        if (snapshot.build?.status === "succeeded" &&
            !preparationCoverage.blockers.length &&
            !preparationCoverage.fidelityMissing.length) {
          const digest = workspace.service.consumerKitDigest();
          const digestKey = digest ? JSON.stringify(digest) : null;
          const needsPreparation = !attemptedConsumerChecks.has(digestKey ?? "");
          if (digestKey && needsPreparation) {
            attemptedConsumerChecks.add(digestKey);
            const controller = new AbortController();
            loop.consumerCheckController = controller;
            try {
              const before = workspace.service.currentSnapshot();
              const prepared = await this.prepareCandidateForAcceptance(
                window,
                workspace,
                workspaceBinding(before),
                review.modelId,
                controller,
              );
              snapshot = prepared;
              const preparedDigest = workspace.service.consumerKitDigest();
              if (preparedDigest) attemptedConsumerChecks.add(JSON.stringify(preparedDigest));
              if (prepared.consumerCheck?.status === "passed") {
                state = await this.appendContinuationNote(
                  window, snapshot.workspaceId, turnId,
                  "Consumer smoke test passed for the current kit.",
                );
              } else if (prepared.consumerCheck?.status === "failed") {
                state = await this.appendContinuationNote(
                  window, snapshot.workspaceId, turnId,
                  `Consumer smoke test failed: ${prepared.consumerCheck.failureReasons.join(" ")}`,
                );
              }
            } catch (error) {
              if (controller.signal.aborted) return state;
              return await this.appendContinuationNote(
                window,
                workspace.service.currentSnapshot().workspaceId,
                turnId,
                copilotErrorMessage(error),
              );
            } finally {
              delete loop.consumerCheckController;
            }
          }
        }
        const gaps = componentPackRemainingGaps(snapshot);
        const currentRepair = this.componentPackCurrentRepair(window, snapshot, turnId);
        if (!gaps.length) {
          if (approved?.autopilot && snapshot.candidate && snapshot.build?.status === "succeeded") {
            const binding = workspaceBinding(snapshot);
            try {
              const preview = await workspace.service.libraryAcceptanceData(binding);
              if (preview.canAccept && preview.packageContentHash) {
                const record = await workspace.service.acceptLibrary(binding, preview.packageContentHash);
                return await this.appendContinuationNote(
                  window,
                  snapshot.workspaceId,
                  turnId,
                  `Autopilot accepted and saved version ${record.version} to the Pack library.`,
                );
              }
              return await this.appendContinuationNote(
                window,
                snapshot.workspaceId,
                turnId,
                `Autopilot completed the Pack build, but acceptance needs review: ${preview.blockers.join(" ")}`,
              );
            } catch (error) {
              return await this.appendContinuationNote(
                window,
                snapshot.workspaceId,
                turnId,
                `Autopilot completed the Pack build, but could not accept it automatically: ${copilotErrorMessage(error)}`,
              );
            }
          }
          return state;
        }
        const progress = componentPackProgress(snapshot);
        // A turn without changes, such as an answer to a question, does not start continuation.
        if (count === 1 && progress.fingerprint === previous.fingerprint && !guardStop && !resumedAfterReview) return state;
        if (progress.fingerprint === previous.fingerprint && !resumedAfterReview) {
          if (guardStop && !recoveredAfterGuardStop) {
            recoveredAfterGuardStop = true;
          } else {
            return await this.appendContinuationNote(window, snapshot.workspaceId, turnId,
              "Automatic continuation stopped because the last turn made no measurable progress. " +
              `Remaining gaps: ${listedGaps(gaps, 10, currentRepair, 1800)}`);
          }
        }
        if (approved?.autopilot) {
          const improved = progress.coverage.some((value, index) => value > bestCoverage[index]!) ||
            progress.matchedCases.some((item) => !matchedCases.has(item));
          progress.coverage.forEach((value, index) => {
            bestCoverage[index] = Math.max(bestCoverage[index]!, value);
          });
          progress.matchedCases.forEach((item) => matchedCases.add(item));
          coverageProgress.turnsWithoutCoverage = improved ? 0 : coverageProgress.turnsWithoutCoverage + 1;
          if (coverageProgress.turnsWithoutCoverage >= 3) {
            return await this.appendContinuationNote(window, snapshot.workspaceId, turnId,
              "Automatic continuation stopped after three turns without improving coverage. " +
              `Remaining gaps: ${listedGaps(gaps, 10, currentRepair, 1800)}`);
          }
        }
        if (count > limit) {
          return await this.askToContinueComponentPack(
            window, workspace, review, turnId, gaps, count, loop.ownerGeneration,
            approved?.autopilot ?? false, coverageProgress,
          );
        }
        previous = progress;
        const binding = this.bindingForPackChatWorkspace(window, { kind: "component", workspace });
        const unpinnedPackReferences = unpinnedPackReferencesForContinuation(state, snapshot);
        try {
          this.options.recordLifecycle?.("pack-continuation-queued", {
            runId: loop.requestId,
            requestId: turnId,
            correlationId: `${loop.requestId}:${count}`,
            reason: "continuation-scheduling",
          });
          const next = await this.preparePackChat(window, {
            binding,
            message: `Continuing (${count} of ${limit})… Keep working through the ` +
              `coverage plan with the workspace tools. Remaining gaps: ${listedGaps(
                gaps, 8, currentRepair, 1200,
              )}` +
              (approved?.autopilot ? listedCoverageActions(snapshot, gaps, currentRepair) : "") +
              (guardStop ? ` The last turn stopped: ${guardStop} Do not repeat that step; use another selector, ` +
                "another tool, or move to the next page." : ""),
            modelId: review.modelId,
            preserveDraft: true,
            mode: approved?.autopilot ? "autopilot" : "interactive",
            packReferences: unpinnedPackReferences,
          });
          const pending = this.pendingPackChatReviews.get(window);
          if (pending?.review.reviewId === next.reviewId) pending.continuationOf = loop.requestId;
          if (loop.stopped) return state;
          this.options.recordLifecycle?.("pack-continuation-started", {
            runId: loop.requestId,
            requestId: next.reviewId,
            parentRequestId: turnId,
            correlationId: `${loop.requestId}:${count}`,
            reason: "continuation-scheduling",
          });
          turnId = next.reviewId;
          state = await this.sendPackChat(window, { binding, reviewId: next.reviewId });
        } catch (error) {
          if (loop.stopped || this.openWorkspaces.get(window) !== workspace) return state;
          return await this.mutatePackChat(window, snapshot.workspaceId, (current) => ({
            ...current,
            messages: [...current.messages, {
              messageId: `message-${randomUUID()}`,
              requestId: turnId,
              role: "assistant" as const,
              text: `Automatic continuation stopped: ${copilotErrorMessage(error)}`,
              status: "failed" as const,
              createdAt: new Date().toISOString(),
            }].slice(-200),
          }));
        }
      }
    } finally {
      if (this.componentContinuations.get(window) === loop) {
        this.componentContinuations.delete(window);
        this.publishActivePackChatRequest(window);
      }
      // Agent turns save their own writes; a turn that ended early can leave the last change unsaved.
      if (this.openWorkspaces.get(window) === workspace && !workspace.service.isPersisted() &&
          workspace.service.currentSnapshot().candidate) {
        await this.saveComponentWorkspaceForAgent(window, workspace).catch(() => undefined);
      }
      finish();
    }
  }

  private appendContinuationNote(
    window: ReferenceBrowserWindow,
    workspaceId: string,
    requestId: string,
    text: string,
    status: "complete" | "stopped" = "complete",
  ): Promise<PackChatStateV1> {
    return this.mutatePackChat(window, workspaceId, (current) => ({
      ...current,
      messages: [...current.messages, {
        messageId: `message-${randomUUID()}`,
        requestId,
        role: "assistant" as const,
        text,
        status,
        createdAt: new Date().toISOString(),
      }].slice(-200),
    }));
  }

  /** Adds the Chat card that asks the author to allow more automatic continues. */
  private async askToContinueComponentPack(
    window: ReferenceBrowserWindow,
    workspace: OpenPackWorkspace,
    review: PackChatReviewV1,
    turnId: string,
    gaps: string[],
    nextCount: number,
    ownerGeneration: number | undefined,
    autopilot: boolean,
    coverageProgress: ComponentCoverageProgress,
  ): Promise<PackChatStateV1> {
    const snapshot = workspace.service.currentSnapshot();
    const binding = packChatBinding(snapshot);
    const currentRepair = this.componentPackCurrentRepair(window, snapshot, turnId);
    const card = choiceCard(turnId, { kind: "pack-workspace", binding }, componentContinueChoice, {
      details: [
        `Remaining gaps: ${listedGaps(gaps, 8, currentRepair, 2030)}`,
      ],
      ...(review.modelId ? { modelId: review.modelId } : {}),
    });
    this.componentContinueApprovals.set(window, {
      choiceId: card.choiceId, binding, ownerGeneration, workspace, review, nextCount, autopilot, coverageProgress,
    });
    this.options.recordLifecycle?.("pack-continuation-pause", {
      correlationId: `${turnId}:${card.choiceId}`,
      requestId: turnId,
      reason: "continuation-limit",
    });
    return await this.mutatePackChat(window, snapshot.workspaceId, (current) => ({
      ...current,
      messages: [...current.messages, {
        messageId: `message-${randomUUID()}`,
        requestId: turnId,
        role: "assistant" as const,
        text: `Automatic continuation paused after ${nextCount - 1} continues.`,
        status: "complete" as const,
        createdAt: new Date().toISOString(),
        choice: card,
      }].slice(-200),
    }));
  }

  /**
   * Starts the next batch of automatic continues after the author chooses Continue. The batch
   * runs in the background, so the Chat shows it as the active request and Stop can end it.
   */
  private async continueApprovedComponentPack(
    window: ReferenceBrowserWindow,
    approval: ComponentContinueApproval,
    chat: PackChatStateV1,
    signal: AbortSignal,
  ): Promise<string | null | undefined> {
    const { workspace, review, nextCount, autopilot, binding, coverageProgress } = approval;
    const approvalIsCurrent = () => {
      const owner = this.options.browserOwners.getBinding(window);
      return this.openWorkspaces.get(window) === workspace && owner !== null && owner === workspace.owner &&
        owner.ownerGeneration === approval.ownerGeneration &&
        samePackChatBinding(binding, workspaceBinding(workspace.service.currentSnapshot()));
    };
    signal.throwIfAborted();
    if (!approvalIsCurrent()) return undefined;
    const snapshot = workspace.service.currentSnapshot();
    if (chat.changeSets.some((changeSet) => changeSet.status === "proposed")) return null;
    const gaps = componentPackRemainingGaps(snapshot);
    if (!gaps.length) return null;
    const currentRepair = this.componentPackCurrentRepair(window, snapshot, review.reviewId);
    const limit = nextCount - 1 + componentPackAutoContinueLimit;
    const unpinnedPackReferences = unpinnedPackReferencesForContinuation(chat, snapshot);
    let next: PackChatReviewV1;
    try {
      next = await this.preparePackChat(window, {
        binding,
        message: `Continuing (${nextCount} of ${limit})… Keep working through the ` +
          `coverage plan with the workspace tools. Remaining gaps: ${listedGaps(
            gaps, 8, currentRepair, 1200,
          )}` +
          (autopilot ? listedCoverageActions(snapshot, gaps, currentRepair) : ""),
        modelId: review.modelId,
        preserveDraft: true,
        mode: autopilot ? "autopilot" : "interactive",
        packReferences: unpinnedPackReferences,
      });
    } catch (error) {
      signal.throwIfAborted();
      if (!approvalIsCurrent()) return undefined;
      throw error;
    }
    const pending = this.pendingPackChatReviews.get(window);
    if (signal.aborted || !approvalIsCurrent()) {
      if (pending?.review.reviewId === next.reviewId) this.pendingPackChatReviews.delete(window);
      signal.throwIfAborted();
      return undefined;
    }
    this.options.recordLifecycle?.("pack-continuation-resume", {
      correlationId: `${approval.review.reviewId}:${next.reviewId}`,
      requestId: next.reviewId,
      parentRequestId: approval.review.reviewId,
      reason: "continuation-limit",
    });
    if (pending?.review.reviewId === next.reviewId) pending.continuationOf = next.reviewId;
    const first = this.sendPackChat(window, { binding, reviewId: next.reviewId });
    void this.continueComponentPackWhileProgressing(
      window, workspace, review, first, componentPackProgress(snapshot),
      { turnId: next.reviewId, firstCount: nextCount + 1, limit, autopilot, coverageProgress },
    ).catch(() => undefined);
    return next.reviewId;
  }

  /** Saves an empty draft so the agent can write the Pack file by file from its first step. */
  private async saveComponentStarterDraft(
    window: ReferenceBrowserWindow,
    workspace: OpenPackWorkspace,
  ): Promise<void> {
    const snapshot = workspace.service.currentSnapshot();
    if (snapshot.candidate) return;
    await this.withActivePackToolWrite(window, async () => {
      const updated = workspace.service.replaceCandidate(
        componentPackStarterCandidate(snapshot), workspaceBinding(snapshot));
      const binding = workspaceBinding(updated);
      await workspace.service.saveDraft(binding, () => this.assertSaveOwnerCurrent(window, workspace, binding));
    });
  }

  private assertSaveOwnerCurrent(
    window: ReferenceBrowserWindow,
    workspace: OpenPackWorkspace,
    binding: PackWorkspaceBindingV1,
  ): void {
    if (this.deletingPackIds.has(binding.workspaceId)) {
      throw new Error("The Pack is being deleted.");
    }
    const owner = this.options.browserOwners.getBinding(window);
    if (this.openWorkspaces.get(window) !== workspace || !owner || owner !== workspace.owner ||
        owner.workspaceId !== binding.workspaceId ||
        owner.revision !== binding.expectedWorkspaceRevision) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.options.browserOwners.assertCurrent(owner);
  }

  private assertDisclosureCurrent(
    window: ReferenceBrowserWindow,
    workspace: OpenPackWorkspace,
    binding: PackWorkspaceBindingV1,
  ): void {
    const current = this.requireWorkspace(window);
    if (current !== workspace || !sameBinding(workspaceBinding(current.service.currentSnapshot()), binding)) {
      throw new Error("The Pack workspace changed before Send review completed.");
    }
  }

  private publish(
    window: ReferenceBrowserWindow,
    snapshot: PackWorkspaceSnapshotV1,
    service: PackCreatorService,
  ): void {
    if (window.isDestroyed()) return;
    const workspace = this.openWorkspaces.get(window);
    if (!workspace || workspace.service !== service) throw new Error("The Pack workspace owner changed.");
    const assertPublicationCurrent = () => {
      const current = service.currentSnapshot();
      if (this.openWorkspaces.get(window) !== workspace ||
          current.workspaceId !== snapshot.workspaceId || current.revision !== snapshot.revision) {
        throw new Error("The Pack workspace owner changed.");
      }
    };
    assertPublicationCurrent();
    const pending = this.pendingBrowserCaptures.get(window);
    if (pending) {
      for (const [captureId, entry] of pending) {
        if (entry.binding.workspaceId !== snapshot.workspaceId ||
            entry.binding.expectedWorkspaceRevision !== snapshot.revision) {
          entry.capture.bytes.fill(0);
          pending.delete(captureId);
        }
      }
      if (pending.size === 0) this.pendingBrowserCaptures.delete(window);
    }
    const previous = this.options.browserOwners.getBinding(window) ??
      this.options.browserOwners.getBrowserBinding(window);
    assertPublicationCurrent();
    if (workspace.owner && previous !== workspace.owner) throw new Error("The Pack workspace owner changed.");
    if (previous) this.options.browserOwners.assertCurrent(previous);
    const directory = typeof this.options.workspaceOwnerDirectory === "function"
      ? this.options.workspaceOwnerDirectory(snapshot.workspaceId)
      : this.options.workspaceOwnerDirectory;
    assertPublicationCurrent();
    workspace.bindingOwner = true;
    try {
      const intake = this.packIntakes.get(window);
      const owner = previous?.kind === "pack-intake" && intake?.intakeId === previous.intakeId
        ? this.options.browserOwners.adoptIntake(
            window, previous, snapshot.workspaceId, snapshot.revision, directory)
        : this.options.browserOwners.bind(window, snapshot.workspaceId, snapshot.revision, directory);
      assertPublicationCurrent();
      const boundOwner = this.options.browserOwners.getBinding(window);
      assertPublicationCurrent();
      if (boundOwner !== owner) {
        if (this.openWorkspaces.get(window) === workspace) this.close(window);
        throw new Error("The Pack workspace owner changed.");
      }
      workspace.owner = owner;
    } finally {
      workspace.bindingOwner = false;
    }
    this.options.onSnapshot(window, snapshot, service.isPersisted());
    assertPublicationCurrent();
  }

  private requireBrowserOwner(
    window: ReferenceBrowserWindow,
    workspaceId: string,
    revision: number,
  ): NonNullable<ReturnType<PackCreatorBrowserOwnerRegistry["getBinding"]>> {
    const owner = this.options.browserOwners.getBinding(window);
    if (!owner || owner.kind !== "pack-workspace" ||
        owner.workspaceId !== workspaceId || owner.revision !== revision) {
      throw new Error("The Pack browser is not owned by the current workspace revision.");
    }
    return owner;
  }

  private clearPendingBrowserCaptures(window: ReferenceBrowserWindow): void {
    const pending = this.pendingBrowserCaptures.get(window);
    if (!pending) return;
    for (const entry of pending.values()) entry.capture.bytes.fill(0);
    this.pendingBrowserCaptures.delete(window);
  }

  private assertNoOpenWorkspace(window: ReferenceBrowserWindow): void {
    if (window.isDestroyed()) throw new Error("A destroyed window cannot open a Pack workspace.");
    if (this.activePackChatRequests.has(window)) {
      throw new Error("A Pack run is still using the browser. Stop the run or wait for it to finish.");
    }
    if (this.openWorkspaces.has(window)) {
      throw new Error("Close the current Pack workspace before opening another.");
    }
    if (this.pendingOpens.has(window)) {
      throw new Error("Wait for the current Pack workspace load to finish.");
    }
  }

  private reserveOpen(window: ReferenceBrowserWindow): { unsubscribe(): void } {
    this.assertNoOpenWorkspace(window);
    const close = () => this.close(window);
    const navigation = (_event: Electron.Event, _url: string, inPlace: boolean, mainFrame: boolean) => {
      if (mainFrame && !inPlace) close();
    };
    const contents = window.webContents;
    window.once("closed", close);
    contents.on("destroyed", close);
    contents.on("render-process-gone", close);
    contents.on("did-start-navigation", navigation);
    const operation = {
      unsubscribe: () => {
        window.removeListener("closed", close);
        contents.removeListener("destroyed", close);
        contents.removeListener("render-process-gone", close);
        contents.removeListener("did-start-navigation", navigation);
      }
    };
    this.pendingOpens.set(window, operation);
    return operation;
  }

  private assertCurrentOpen(window: ReferenceBrowserWindow, operation: object): void {
    if (window.isDestroyed()) throw new Error("A destroyed window cannot open a Pack workspace.");
    if (this.pendingOpens.get(window) !== operation) {
      throw new Error("The Pack workspace load was cancelled.");
    }
  }
}

/** Gives a retried request the reason that the previous attempt failed or stopped, so the agent changes approach. */
function previousFailedAttempt(
  messages: readonly { role: string; text: string; status: string }[],
): { outcome: "failed" | "stopped"; reason: string } | null {
  const last = messages.at(-1);
  if (!last || last.role !== "assistant" || (last.status !== "failed" && last.status !== "stopped")) return null;
  return { outcome: last.status, reason: last.text };
}
