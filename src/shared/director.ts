import type { ConversationRecord } from "./conversation.js";
import type { ChatToolExecutionContext } from "./chat-stream.js";
import { z } from "zod";

export const directorIpcChannels = {
  load: "director:load",
  projectionReady: "director:projection-ready",
  invalidated: "director:invalidated",
  prepareSend: "director:prepare-send",
  send: "director:send",
  removeQueue: "director:remove-queue",
  stop: "director:stop",
  retireProjectCandidate: "director:retire-project-candidate",
  loadTimeline: "director:load-timeline",
  clearConversation: "director:clear-conversation",
  timelineChanged: "director:timeline-changed",
  generateQuickStarts: "director:generate-quick-starts",
  cancelQuickStarts: "director:cancel-quick-starts",
} as const;

export const directorQuickStartCategories = ["icons", "website", "project"] as const;

export type DirectorQuickStartCategory = (typeof directorQuickStartCategories)[number];

export interface DirectorQuickStartExample {
  category: DirectorQuickStartCategory;
  prompt: string;
}

export interface DirectorQuickStartGenerateRequest {
  requestId: string;
  modelId: string;
}

export interface DirectorQuickStartGenerateResponse {
  requestId: string;
  examples: DirectorQuickStartExample[];
}

export interface DirectorQuickStartCancelRequest {
  requestId: string;
}

export const directorQuickStartGenerateRequestSchema = z.strictObject({
  requestId: z.string().uuid(),
  modelId: z.string().trim().min(1).max(200),
});

export const directorQuickStartCancelRequestSchema = z.strictObject({
  requestId: z.string().uuid(),
});

export const directorQuickStartExampleSchema = z.strictObject({
  category: z.enum(directorQuickStartCategories),
  prompt: z.string()
    .trim()
    .min(10, "Each quick-start prompt must be at least 10 characters.")
    .max(500, "Each quick-start prompt must be 500 characters or fewer.")
    .refine(
      (value) => !/[\u0000-\u001f\u007f]/u.test(value),
      "Quick-start prompts must be plain text without control characters.",
    ),
});

export const directorQuickStartExamplesSchema = z.array(directorQuickStartExampleSchema)
  .length(3)
  .superRefine((examples, context) => {
    for (const category of directorQuickStartCategories) {
      if (examples.filter((example) => example.category === category).length !== 1) {
        context.addIssue({
          code: "custom",
          path: ["examples"],
          message: `The response must contain exactly one ${category} example.`,
        });
      }
    }
    const normalized = new Set(examples.map((example) => example.prompt.trim().toLowerCase()));
    if (normalized.size !== examples.length) {
      context.addIssue({
        code: "custom",
        path: ["examples"],
        message: "Quick-start examples must be distinct across categories.",
      });
    }
  });

export const directorQuickStartCopilotResponseSchema = z.strictObject({
  examples: directorQuickStartExamplesSchema,
});

export type DirectorOwnerKind = "project" | "pack";
export type DirectorWorkState =
  | "idle"
  | "needs-you"
  | "running"
  | "completed"
  | "failed"
  | "interrupted"
  | "unknown"
  | "offline";
export type DirectorEvidenceAvailability = "current" | "unknown" | "offline";

export type DirectorReasonCode =
  | "eligible"
  | "claim-conflict"
  | "dependency"
  | "no-capacity"
  | "unknown-state"
  | "busy"
  | "stale"
  | "unsupported"
  | "unavailable";

export interface DirectorAgentBinding {
  agentName: string;
  taskName: string;
  declarationRevision: string;
  supportedOperations: string[];
  ready: boolean;
  readinessReason?: string;
}

export interface DirectorOwner {
  id: string;
  kind: DirectorOwnerKind;
  label: string;
  routeKey: string;
  source: "projects" | "packs";
  lifecycle: "open" | "closed" | "draft" | "intake" | "accepted";
  state: DirectorWorkState;
  availability: DirectorEvidenceAvailability;
  lastUpdatedAt: string;
  ownerEpoch?: string;
  agentBinding?: DirectorAgentBinding;
  editions?: Array<{ id: string; name: string }>;
  packVersion?: string;
  packIconCount?: number;
  packBuilt?: boolean;
  draftRevision?: number;
}

export interface DirectorBrowserActivity {
  browserId: string;
  tabId: string;
  site: string;
  pageLabel?: string;
  thumbnailDataUrl?: string;
  ownerId: string;
  ownerGeneration: number;
}

export interface DirectorWorkRow {
  id: string;
  ownerId: string;
  source: "projects" | "packs";
  taskId: string | null;
  parentLogicalConversationId: string;
  editionIds: string[];
  packBinding?: {
    workspaceId: string;
    revision: number;
    candidateId?: string;
    candidateRevision?: number;
    version?: string;
  };
  browserActivity?: DirectorBrowserActivity;
  state: DirectorWorkState;
  lastUpdatedAt: string;
  routeKey: string;
  label?: string;
  description?: string;
  progressMessage?: string;
}

export interface DirectorSourceCoverage {
  source: "projects" | "packs";
  complete: boolean;
  availability: DirectorEvidenceAvailability;
  observedAt: string;
  expiresAt: string;
  reason?: string;
}

export interface DirectorProjection {
  revision: number;
  coverage: DirectorSourceCoverage[];
  owners: DirectorOwner[];
  work: DirectorWorkRow[];
}

export interface DirectorInvalidation {
  revision: number;
}

export function acceptDirectorProjection(
  current: DirectorProjection | null,
  incoming: DirectorProjection,
): DirectorProjection {
  return !current || incoming.revision >= current.revision ? incoming : current;
}

export function mergeDirectorProjection(
  current: DirectorProjection | null,
  incoming: DirectorProjection,
): DirectorProjection {
  if (!current || incoming.revision > current.revision) return incoming;
  if (incoming.revision < current.revision) return current;
  const incomingSources = new Set(incoming.coverage.map((item) => item.source));
  return {
    revision: incoming.revision,
    coverage: [
      ...current.coverage.filter((item) => !incomingSources.has(item.source)),
      ...incoming.coverage,
    ],
    owners: [
      ...current.owners.filter((owner) => !incomingSources.has(owner.source)),
      ...incoming.owners,
    ],
    work: [
      ...current.work.filter((row) => !incomingSources.has(row.source)),
      ...incoming.work,
    ],
  };
}

export function expireDirectorProjection(
  projection: DirectorProjection,
  now = Date.now(),
): DirectorProjection {
  const expired = new Set(
    projection.coverage
      .filter((coverage) =>
        coverage.availability !== "offline" && Date.parse(coverage.expiresAt) <= now)
      .map((coverage) => coverage.source),
  );
  if (expired.size === 0) return projection;
  return {
    ...projection,
    coverage: projection.coverage.map((coverage) => expired.has(coverage.source)
      ? { ...coverage, complete: false, availability: "unknown" as const }
      : coverage),
    owners: projection.owners.map((owner) => expired.has(owner.source)
      ? { ...owner, state: "unknown" as const, availability: "unknown" as const }
      : owner),
    work: projection.work.map((row) => expired.has(row.source)
      ? { ...row, state: "unknown" as const }
      : row),
  };
}

export function directorStateForConversation(
  record: Pick<ConversationRecord, "status" | "taskState">,
): DirectorWorkState {
  if (record.taskState === "idle" && record.status === "needs-you") return "idle";
  return record.status;
}

export type DirectorTargetRef =
  | {
      kind: "project";
      projectId: string;
      editionId: string;
      taskId?: string;
      agentId?: string;
    }
  | {
      kind: "pack";
      packId: string;
      lifecycle: "draft" | "intake" | "accepted";
      workspaceId?: string;
      version?: string;
      draftRevision?: number;
      taskId?: string;
      agentId?: string;
    };

export type DirectorExecutionMode = "interactive" | "plan" | "autopilot";

export interface DirectorSendPrepareRequest {
  /** Optional hint. When absent, the main process Director chooses the owner. */
  target?: DirectorTargetRef;
  message: string;
  modelId: string;
  reasoningEffort?: string;
  mode?: DirectorExecutionMode;
  referenceIds?: string[];
  packReferenceVersions?: Array<{
    packId: string;
    version: string;
    contentHash: string;
    name: string;
    label?: string;
    kind?: "icon-collection" | "component-pack" | undefined;
    summary?: string | undefined;
  }>;
}

export interface DirectorPreparedSend {
  prepareId: string;
  requestId: string;
  target: DirectorTargetRef;
  ownerId: string;
  ownerLabel: string;
  ownerEpoch: string;
  routeKey: string;
  agentDeclaration: {
    agentName: string;
    taskName: string;
    declarationRevision: string;
    supportedOperations: string[];
  };
  bindings: {
    projectId?: string;
    editionId?: string;
    projectVersion?: string;
    packId?: string;
    workspaceId?: string;
    version?: string;
    draftRevision?: number;
    workRevision: number;
    contentHash: string;
  };
  coordinationSnapshot: {
    revision: number;
    activeCount: number;
    queuedCount: number;
    targetSummary: string;
    claimsSummary: string[];
    monitorFields: string[];
  };
  ownerDisclosure: {
    summary: string;
    instructions: string;
    payloadPreview: string;
    modelId: string;
    reasoningEffort?: string;
    mode: DirectorExecutionMode;
    contextWindowTokens?: number;
  };
  message: string;
  requiresWritableDraft?: boolean;
  packReferenceVersions?: DirectorSendPrepareRequest["packReferenceVersions"];
}

export interface DirectorSendRequest {
  prepareId: string;
  expectedRequestId: string;
}

export interface DirectorTimelineUpdate {
  id: string;
  revision: number;
  statusLabel: string;
  message: string;
  toolCallId?: string;
  toolSuccess?: boolean;
  executionContext?: ChatToolExecutionContext;
  progressCompleted?: number;
  progressTotal?: number;
  progressUnit?: "bytes";
  nextStep?: string;
  decisionId?: string;
  createdAt: string;
}

export type DirectorTimelineEntryStatus =
  | "checking"
  | "queued"
  | "running"
  | "needs-you"
  | "needs-review"
  | "completed"
  | "failed"
  | "interrupted"
  | "not-sent"
  | "unknown";

export interface DirectorTimelineEntry {
  id: string;
  requestId: string;
  startKey?: string;
  sdkSessionId?: string;
  dispatchState?: "about-to-send";
  ownerBinding?: DirectorPreparedSend["bindings"];
  ownerId: string;
  ownerKind: DirectorOwnerKind;
  ownerLabel: string;
  routeKey: string;
  target: DirectorTargetRef;
  userMessage: string;
  status: DirectorTimelineEntryStatus;
  reasonCode?: DirectorReasonCode;
  blockerMessage?: string;
  assistantUpdates: DirectorTimelineUpdate[];
  projectCandidate?: import("./chat.js").ChatCandidate | import("./chat.js").ChatBatchCandidate;
  projectCandidateMode?: DirectorExecutionMode;
  createdAt: string;
  updatedAt: string;
  canRemove?: boolean;
  canRetry?: boolean;
  autoRetryAttempted?: boolean;
  autoRetryOfRequestId?: string;
  workerPlan?: import("./director-workers.js").DirectorWorkerPlanProposal;
}

export interface DirectorQueueEntry {
  requestId: string;
  ownerId: string;
  ownerLabel: string;
  routeKey: string;
  status: "checking" | "queued" | "not-sent";
  reasonCode: DirectorReasonCode;
  blockerMessage?: string;
  blockerIds?: string[];
  submittedAt: string;
}

export interface DirectorTimelineSnapshot {
  revision: number;
  entries: DirectorTimelineEntry[];
  queue: DirectorQueueEntry[];
  conversation: {
    id: string;
    generation: number;
    resetAt: string | null;
  };
}

export interface DirectorSendResult {
  requestId: string;
  status: DirectorTimelineEntryStatus | "rejected";
  reasonCode?: DirectorReasonCode;
  blockerMessage?: string;
  timeline: DirectorTimelineSnapshot;
}

export interface DirectorRemoveQueueRequest {
  requestId: string;
}

export interface DirectorStopRequest {
  requestId: string;
}

