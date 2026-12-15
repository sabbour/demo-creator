import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import type { Tool } from "@microsoft/copilot-sdk";
import { defineTool } from "@microsoft/copilot-sdk";
import { z } from "zod";
import {
  directorIpcChannels,
  type DirectorExecutionMode,
  type DirectorPreparedSend,
  type DirectorQueueEntry,
  type DirectorReasonCode,
  type DirectorRemoveQueueRequest,
  type DirectorSendPrepareRequest,
  type DirectorSendRequest,
  type DirectorSendResult,
  type DirectorStopRequest,
  type DirectorTargetRef,
  type DirectorTimelineEntry,
  type DirectorTimelineSnapshot,
  type DirectorTimelineUpdate,
} from "../shared/director.js";
import type { DirectorBoardResourceClaim } from "./director-board.js";
import type { DirectorAdmissionGuard } from "./director-admission.js";
import {
  directorWorkerPlanProposalSchema,
  type DirectorWorkerPlanProposal,
} from "../shared/director-workers.js";
import {
  assembleAgentTaskRuntime,
  formatAgentDisclosure,
  formatAgentTaskSendPrompt,
  resolveAgentRuntimeDirectory,
  type AgentTaskName,
} from "./agent-runtime.js";
import { formatPackChatBytes } from "../shared/pack-chat-activity.js";

const DIRECTOR_SEND_FILE = "director-send-state.json";
const MAX_TIMELINE_ENTRIES = 80;
const DIRECTOR_ACTIVE_STATUSES: ReadonlySet<string> = new Set([
  "checking",
  "queued",
  "running",
  "needs-you",
  "unknown",
]);
const MAX_TIMELINE_UPDATES = 40;

function appendDirectorTimelineUpdate(
  updates: DirectorTimelineEntry["assistantUpdates"],
  update: DirectorTimelineUpdate,
): DirectorTimelineEntry["assistantUpdates"] {
  const next = [...updates];
  if (update.toolCallId &&
      (update.statusLabel === "Tool" || update.statusLabel === "Progress")) {
    const existingIndex = next.findIndex((item) =>
      item.statusLabel === update.statusLabel &&
      item.toolCallId === update.toolCallId);
    if (existingIndex >= 0) {
      const existing = next[existingIndex]!;
      const executionContext = update.executionContext ?? existing.executionContext;
      next[existingIndex] = {
        ...existing,
        ...update,
        ...(executionContext ? { executionContext } : {}),
      };
      return next.length > MAX_TIMELINE_UPDATES
        ? next.slice(-MAX_TIMELINE_UPDATES)
        : next;
    }
  }
  next.push(update);
  return next.length > MAX_TIMELINE_UPDATES
    ? next.slice(-MAX_TIMELINE_UPDATES)
    : next;
}

export function directorTimelineMaterialKey(snapshot: DirectorTimelineSnapshot): string {
  return snapshot.entries.map((entry) =>
    `${entry.requestId}:${entry.status}:${entry.canRetry}:${Boolean(entry.projectCandidate)}`).join("|");
}

export interface DirectorSendOwnerBinding {
  ownerId: string;
  ownerKind: "project" | "pack";
  ownerLabel: string;
  ownerEpoch: string;
  routeKey: string;
  lifecycle: "open" | "closed" | "draft" | "intake" | "accepted";
  taskName: AgentTaskName;
  supportedOperations: string[];
  ready: boolean;
  readinessReason?: string;
  bindings: DirectorPreparedSend["bindings"];
  claims: DirectorBoardResourceClaim[];
  claimsKnown: boolean;
  dependenciesReady: boolean;
  dependencyBlockerIds?: string[];
  capacityLimit: number;
  activeCapacityUsed: number;
}

export function directorPackTaskName(
  kind: "icons" | "components" | undefined,
): "pack-icons-chat" | "pack-components-chat" {
  return kind === "icons" ? "pack-icons-chat" : "pack-components-chat";
}

export interface DirectorSendOwnerPreparation {
  instructions: string;
  payloadPreview: string;
  summary: string;
  contextWindowTokens?: number;
  preparedHandle: unknown;
  firstTurn?: string;
}

export interface DirectorSendDispatchOutcome {
  accepted: boolean;
  reasonCode?: DirectorReasonCode;
  blockerMessage?: string;
  uncertain?: boolean;
  needsAuthorAction?: boolean;
}

export function directorOwnerStreamEvent(
  owner: Pick<DirectorSendOwnerBinding, "ownerId" | "ownerEpoch">,
  requestId: string,
  event: import("../shared/chat-stream.js").ChatStreamEvent,
): DirectorOwnerEvent | null {
  const message = event.type === "delta" ? event.delta
    : event.type === "complete" ? event.message
    : event.type === "error" ? event.message
    : event.type === "cancelled" ? "Request stopped."
    : event.type === "intent" ? event.intent
    : event.type === "tool-start" ? event.label
    : event.type === "tool-progress" ? event.unit === "bytes"
      ? event.total === undefined
        ? `${formatPackChatBytes(event.completed)} received`
        : `${formatPackChatBytes(event.completed)} of ${formatPackChatBytes(event.total)}`
      : event.total === undefined ? `${event.completed}` : `${event.completed} of ${event.total}`
    : event.type === "tool-status" ? event.message
    : event.type === "tool-complete" ? (event.success ? "Tool completed." : event.reason ?? "Tool failed.")
    : event.type === "skill-invoked" ? `Used ${event.skillName}`
    : undefined;
  const terminal = event.type === "complete" ||
    event.type === "error" ||
    event.type === "cancelled";
  if (!message && !terminal) return null;
  return {
    requestId,
    ownerId: owner.ownerId,
    ownerEpoch: owner.ownerEpoch,
    eventRevision: event.sequence,
    state: event.type === "complete" ? "completed"
      : event.type === "error" ? "failed"
      : event.type === "cancelled" ? "interrupted"
      : "running",
    statusLabel: event.type === "tool-start" ? "Tool"
      : event.type === "tool-progress" || event.type === "tool-status" ? "Progress"
      : event.type === "tool-complete" ? "Tool complete"
      : event.type === "skill-invoked" ? "Skill"
      : event.type === "complete" ? "Completed"
      : "Reply",
    ...("toolCallId" in event ? { toolCallId: event.toolCallId } : {}),
    ...(event.type === "tool-complete" ? { toolSuccess: event.success } : {}),
    ...(event.type === "tool-progress" ? {
      progressCompleted: event.completed,
      ...(event.total === undefined ? {} : { progressTotal: event.total }),
      ...(event.unit ? { progressUnit: event.unit } : {}),
    } : {}),
    ...("executionContext" in event && event.executionContext
      ? { executionContext: event.executionContext }
      : {}),
    ...(message ? { message } : {}),
  };
}

export interface DirectorOwnerEvent {
  requestId: string;
  ownerId: string;
  ownerEpoch: string;
  eventRevision: number;
  state: "running" | "needs-you" | "completed" | "failed" | "interrupted" | "unknown";
  reasonCode?: DirectorReasonCode;
  blockerMessage?: string;
  decisionId?: string;
  requiresAuthorAction?: boolean;
  statusLabel?: string;
  message?: string;
  toolCallId?: string;
  toolSuccess?: boolean;
  executionContext?: import("../shared/chat-stream.js").ChatToolExecutionContext;
  progressCompleted?: number;
  progressTotal?: number;
  progressUnit?: "bytes";
  nextStep?: string;
}

export interface DirectorCoordinationTurnRequest {
  taskName: "director-coordinate" | "director-monitor";
  systemInstructions: string;
  agentProfilePrompt: string;
  prompt: string;
  tools: Tool[];
  skillDirectories: string[];
  enableSkills: boolean;
}

export interface DirectorCoordinationTurnResult {
  coordinateSucceeded: boolean;
}

export interface DirectorSendServiceOptions {
  userDataDirectory: string;
  packagedResourcesPath?: string;
  agentRuntimeDirectory?: string;
  resolveOwner(target: DirectorTargetRef): Promise<DirectorSendOwnerBinding | null>;
  listTargetCandidates?(): Promise<readonly DirectorTargetCandidate[]>;
  listAcceptedPackReferences?(): Promise<Array<{
    packId: string;
    version: string;
    contentHash: string;
    name: string;
    kind: "icon-collection" | "component-pack";
  }>>;
  prepareOwnerRequest(
    owner: DirectorSendOwnerBinding,
    request: {
      requestId: string;
      target: DirectorTargetRef;
      message: string;
      modelId: string;
      reasoningEffort?: string;
      mode: DirectorExecutionMode;
      referenceIds?: string[];
      packReferenceVersions?: DirectorSendPrepareRequest["packReferenceVersions"];
    },
  ): Promise<DirectorSendOwnerPreparation>;
  dispatchOwnerRequest(
    owner: DirectorSendOwnerBinding,
    prepared: PreparedEntry,
  ): Promise<DirectorSendDispatchOutcome & { projectCandidate?: DirectorTimelineEntry["projectCandidate"] }>;
  stopOwnerRequest?(requestId: string): Promise<boolean>;
  authorizeStart?(owner: DirectorSendOwnerBinding): Promise<void>;
  externalClaims?(): readonly DirectorBoardResourceClaim[];
  pendingBrowserApproval?(
    owner: Pick<DirectorSendOwnerBinding, "ownerId" | "ownerKind">,
  ): { origin: string } | null;
  admission?: DirectorAdmissionGuard;
  runCoordinationTurn(
    turn: DirectorCoordinationTurnRequest,
  ): Promise<void | DirectorCoordinationTurnResult>;
  durableWorkContext?(): Promise<unknown>;
  recordCoordinationDiagnostic?(details: {
    cause: string;
    attempts: number;
  }): Promise<void>;
  onTimelineChanged?(snapshot: DirectorTimelineSnapshot): void;
  now?: () => number;
}

export interface PreparedEntry {
  prepared: DirectorPreparedSend;
  owner: DirectorSendOwnerBinding;
  ownerPreparedHandle: unknown;
  createdAt: string;
  firstTurn?: string;
}

interface ActiveReservation {
  requestId: string;
  ownerId: string;
  ownerEpoch: string;
  claims: DirectorBoardResourceClaim[];
  capacityWeight: number;
}

interface QueuedEntry {
  requestId: string;
  prepared: DirectorPreparedSend;
  ownerPreparedHandle: unknown;
  reasonCode: DirectorReasonCode;
  blockerMessage: string;
  blockerIds: string[];
  submittedAt: string;
}

interface PersistedDirectorSendState {
  version: 1;
  revision: number;
  entries: DirectorTimelineEntry[];
  conversation?: {
    id: string;
    generation: number;
    resetAt: string | null;
  };
  queue: Array<{
    requestId: string;
    ownerId: string;
    ownerLabel: string;
    routeKey: string;
    status: "checking" | "queued" | "not-sent";
    reasonCode: DirectorReasonCode;
    blockerMessage?: string;
    blockerIds?: string[];
    submittedAt: string;
  }>;
}

const coordinateActionSchema = z.strictObject({
  snapshotRevision: z.number().int().nonnegative(),
  action: z.enum(["start", "queue"]),
  reasonCode: z.enum([
    "eligible",
    "claim-conflict",
    "dependency",
    "no-capacity",
    "unknown-state",
  ]),
  blockerIds: z.array(z.string().min(1)).max(20).nullable().optional(),
});

const reportStatusSchema = z.strictObject({
  revision: z.number().int().nonnegative(),
  statusCode: z.string().min(1).max(60),
  message: z.string().min(1).max(1000),
  nextStep: z.string().min(1).max(300).optional(),
  decisionId: z.string().min(1).max(120).optional(),
});

export class DirectorSendService {
  private readonly prepared = new Map<string, PreparedEntry>();
  private readonly workItemInputs = new Map<string, {
    target: DirectorTargetRef;
    message: string;
    modelId: string;
    reasoningEffort?: string;
    mode: DirectorExecutionMode;
    referenceIds?: string[];
    packReferenceVersions?: DirectorSendPrepareRequest["packReferenceVersions"];
  }>();
  private readonly autoRetrySources = new Map<string, string>();
  private readonly queued = new Map<string, QueuedEntry>();
  private readonly activeReservations = new Map<string, ActiveReservation>();
  private readonly lastEventRevision = new Map<string, number>();
  private readonly reportedRevisions = new Map<string, Set<number>>();
  private entries: DirectorTimelineEntry[] = [];
  private persistedQueue: PersistedDirectorSendState["queue"] = [];
  private readonly stoppedRequests = new Set<string>();
  private revision = 0;
  private loaded = false;
  private guard = Promise.resolve();
  private coordinationTurnsActive = 0;
  private conversation: {
    id: string;
    generation: number;
    resetAt: string | null;
  } = {
    id: randomUUID(),
    generation: 0,
    resetAt: null,
  };

  constructor(private readonly options: DirectorSendServiceOptions) {}

  async load(): Promise<DirectorTimelineSnapshot> {
    return this.inGuard(async () => {
      await this.ensureLoaded();
      return this.snapshot();
    });
  }

  activeClaims(): readonly DirectorBoardResourceClaim[] {
    if (this.options.admission) return this.options.admission.claims();
    const claims: DirectorBoardResourceClaim[] = [];
    for (const reservation of this.activeReservations.values()) {
      claims.push(...reservation.claims);
    }
    return claims;
  }

  async prepareSend(requestValue: unknown): Promise<DirectorPreparedSend> {
    await this.ensureLoaded();
    const request = parsePrepareRequest(requestValue);
    await this.validatePackReferences(request.packReferenceVersions);
    let target = request.target;
    if (!target) {
      if (!this.options.listTargetCandidates) {
        throw new Error("Select a Project or Pack target before sending.");
      }
      const chosen = chooseDirectorTarget(
        await this.options.listTargetCandidates(),
        stripPackReferenceLabels(request.message, request.packReferenceVersions ?? []),
        undefined,
        Boolean(request.packReferenceVersions?.length),
      );
      if (!chosen) {
        if (request.packReferenceVersions?.length) {
          throw new Error(
            "Pack References apply when creating a Project or Pack, or inside an open Project or Component Pack.",
          );
        }
        throw new Error(
          "No Project or Pack is ready. Describe a new Project or Pack to create one.",
        );
      }
      target = chosen;
    }
    if (target.kind === "pack" && target.lifecycle === "accepted") {
      throw new Error(
        "Accepted Pack versions are read-only. Select or create a writable Pack draft before sending.",
      );
    }
    const owner = await this.options.resolveOwner(target);
    if (!owner) {
      throw new Error("The selected workspace target is not open or available.");
    }
    if (owner.lifecycle === "accepted") {
      throw new Error(
        "Accepted Pack versions are read-only. Select or create a writable Pack draft before sending.",
      );
    }
    if (!owner.ready) {
      throw new Error(owner.readinessReason ?? "The selected target agent is not ready.");
    }
    if (target.kind === "pack" &&
        target.workspaceId !== undefined && target.draftRevision !== undefined &&
        (target.workspaceId !== owner.bindings.workspaceId ||
         target.draftRevision !== owner.bindings.draftRevision)) {
      throw new Error("The selected Pack draft changed. Select its current saved draft again.");
    }
    const runtimeDir = resolveAgentRuntimeDirectory(
      this.options.packagedResourcesPath,
      this.options.agentRuntimeDirectory,
    );
    const assembled = assembleAgentTaskRuntime(owner.taskName, {
      agentRuntimeDirectory: runtimeDir,
    });
    const declarationRevision = sha256Hex(
      JSON.stringify({
        agentName: assembled.agentName,
        taskName: owner.taskName,
        profilePrompt: assembled.profile.prompt,
        taskInstructions: assembled.taskInstructions,
        skills: assembled.skillNames,
      }),
    );

    const requestId = randomUUID();
    const prepareId = randomUUID();
    const mode: DirectorExecutionMode = request.mode ?? "interactive";
    const ownerPrep = await this.options.prepareOwnerRequest(owner, {
      requestId,
      target: target,
      message: request.message,
      modelId: request.modelId,
      ...(request.reasoningEffort ? { reasoningEffort: request.reasoningEffort } : {}),
      ...(request.referenceIds?.length ? { referenceIds: [...request.referenceIds] } : {}),
      ...(request.packReferenceVersions?.length
        ? { packReferenceVersions: structuredClone(request.packReferenceVersions) }
        : {}),
      mode,
    });

    const snapshotRev = this.revision + 1;
    const prepared: DirectorPreparedSend = {
      prepareId,
      requestId,
      target: target,
      ownerId: owner.ownerId,
      ownerLabel: owner.ownerLabel,
      ownerEpoch: owner.ownerEpoch,
      routeKey: owner.routeKey,
      agentDeclaration: {
        agentName: assembled.agentName,
        taskName: owner.taskName,
        declarationRevision,
        supportedOperations: [...owner.supportedOperations],
      },
      bindings: owner.bindings,
      coordinationSnapshot: {
        revision: snapshotRev,
        activeCount: this.activeReservations.size,
        queuedCount: this.queued.size,
        targetSummary: `${owner.ownerLabel} (${owner.ownerKind})`,
        claimsSummary: owner.claimsKnown
          ? owner.claims.map((c) => `${c.access}:${c.id}`)
          : ["unknown-state"],
        monitorFields: [
          "requestId",
          "ownerId",
          "eventRevision",
          "state",
          "reasonCode",
          "requiresAuthorAction",
        ],
      },
      ownerDisclosure: {
        summary: ownerPrep.summary,
        instructions: ownerPrep.instructions || formatAgentDisclosure(assembled),
        payloadPreview: request.packReferenceVersions?.length
          ? `${ownerPrep.payloadPreview}\nPack References:\n${request.packReferenceVersions.map((reference) =>
              `${reference.name} ${reference.version} (${reference.packId}) [${reference.kind ?? "kind-unspecified"}] ${reference.contentHash}${reference.summary ? `\n${reference.summary}` : ""}`).join("\n")}`
          : ownerPrep.payloadPreview,
        modelId: request.modelId,
        ...(request.reasoningEffort ? { reasoningEffort: request.reasoningEffort } : {}),
        mode,
        ...(typeof ownerPrep.contextWindowTokens === "number"
          ? { contextWindowTokens: ownerPrep.contextWindowTokens }
          : {}),
      },
      message: request.message,
      ...(request.packReferenceVersions?.length
        ? { packReferenceVersions: structuredClone(request.packReferenceVersions) }
        : {}),
    };

    this.prepared.set(prepareId, {
      prepared,
      owner,
      ownerPreparedHandle: ownerPrep.preparedHandle,
      createdAt: this.nowIso(),
      ...(ownerPrep.firstTurn !== undefined ? { firstTurn: ownerPrep.firstTurn } : {}),
    });
    this.workItemInputs.set(prepared.requestId, {
      target: prepared.target,
      message: request.message,
      modelId: request.modelId,
      ...(request.reasoningEffort ? { reasoningEffort: request.reasoningEffort } : {}),
      mode,
      ...(request.referenceIds?.length ? { referenceIds: [...request.referenceIds] } : {}),
      ...(request.packReferenceVersions?.length
        ? { packReferenceVersions: structuredClone(request.packReferenceVersions) }
        : {}),
    });
    return prepared;
  }

  async send(requestValue: unknown): Promise<DirectorSendResult> {
    return this.sendPrepared(requestValue);
  }

  async clearConversation(): Promise<DirectorTimelineSnapshot> {
    await this.ensureLoaded();
    await this.inGuard(async () => {
      if (this.coordinationTurnsActive > 0) {
        throw new Error(
          "Chief Director is working on a request. Wait until it is done, then clear the conversation.",
        );
      }
      const previous = { ...this.conversation };
      const previousRevision = this.revision;
      const previousEntries = this.entries;
      this.conversation = {
        id: randomUUID(),
        generation: previous.generation + 1,
        resetAt: this.nowIso(),
      };
      // All requests stay as work records for the board, approvals, and
      // start-key checks. Their chat text is removed so it does not return on
      // reload. Running work adds new updates after the reset.
      this.entries = this.entries.map((entry) => ({
        ...failedPackEntry(entry) ?? entry,
        userMessage: "",
        assistantUpdates: [],
      }));
      this.revision += 1;
      try {
        await this.persist();
      } catch (error) {
        this.conversation = previous;
        this.revision = previousRevision;
        this.entries = previousEntries;
        throw error;
      }
      this.prepared.clear();
    });
    this.emitTimeline();
    return this.snapshot();
  }

  async startConfirmedCreation(request: {
    startKey: string;
    target: DirectorTargetRef;
    message: string;
    modelId: string;
    mode: DirectorExecutionMode;
    disclosedFirstTurn: string;
    packReferenceVersions?: DirectorSendPrepareRequest["packReferenceVersions"];
  }): Promise<DirectorSendResult> {
    await this.ensureLoaded();
    const prior = this.entries.find((entry) => entry.startKey === request.startKey);
    if (prior) return this.resultForEntry(prior);
    let prepared: DirectorPreparedSend;
    try {
      prepared = await this.prepareSend({
        target: request.target,
        message: request.message,
        modelId: request.modelId,
        mode: request.mode,
        ...(request.packReferenceVersions?.length
          ? { packReferenceVersions: structuredClone(request.packReferenceVersions) }
          : {}),
      });
    } catch (error) {
      return this.recordConfirmedStartFailure(request, error);
    }
    const entry = this.prepared.get(prepared.prepareId);
    if (!entry || entry.prepared.message !== request.disclosedFirstTurn ||
        entry.firstTurn !== request.disclosedFirstTurn) {
      this.prepared.delete(prepared.prepareId);
      return this.recordConfirmedStartFailure(
        request,
        new Error("The Pack owner prepared a different first turn. Review it before starting."),
      );
    }
    return this.sendPrepared({
      prepareId: prepared.prepareId,
      expectedRequestId: prepared.requestId,
    }, request.startKey);
  }

  async recordDispatchStarted(requestId: string, sessionId: string): Promise<void> {
    const entry = this.entries.find((item) => item.requestId === requestId);
    if (!entry) throw new Error("The Director request is missing before owner dispatch.");
    await this.inGuard(async () => {
      const current = this.entries.find((item) => item.requestId === requestId);
      if (!current) throw new Error("The Director request is missing before owner dispatch.");
      this.updateEntry(requestId, {
        status: "running",
        sdkSessionId: sessionId,
        dispatchState: "about-to-send",
        blockerMessage: undefined,
      });
      await this.persist();
    });
    this.emitTimeline();
  }

  private async sendPrepared(
    requestValue: unknown,
    startKey?: string,
  ): Promise<DirectorSendResult> {
    // Reserve the turn in the same guard as clearConversation. A clear that is
    // already queued finishes its save before this turn can start.
    await this.inGuard(async () => {
      this.coordinationTurnsActive += 1;
    });
    try {
      return await this.sendPreparedTurn(requestValue, startKey);
    } finally {
      this.coordinationTurnsActive -= 1;
    }
  }

  private async sendPreparedTurn(
    requestValue: unknown,
    startKey?: string,
  ): Promise<DirectorSendResult> {
    await this.ensureLoaded();
    const req = parseSendRequest(requestValue);
    const entry = this.prepared.get(req.prepareId);
    if (!entry || entry.prepared.requestId !== req.expectedRequestId) {
      return {
        requestId: req.expectedRequestId,
        status: "rejected",
        reasonCode: "stale",
        blockerMessage: "The prepared request is missing or expired. Review a fresh disclosure before sending.",
        timeline: this.snapshot(),
      };
    }
    this.prepared.delete(req.prepareId);
    await this.validatePackReferences(entry.prepared.packReferenceVersions);

    // Recheck live owner, epoch, versions, declaration, and readiness after async prep.
    const liveOwner = await this.options.resolveOwner(entry.prepared.target);
    const validationError = this.validateLiveOwnerMatchesPrepared(liveOwner, entry.prepared);
    if (validationError || !liveOwner) {
      return {
        requestId: entry.prepared.requestId,
        status: "rejected",
        reasonCode: validationError?.reasonCode ?? "unavailable",
        blockerMessage: validationError?.message ?? "The target workspace is no longer available.",
        timeline: this.snapshot(),
      };
    }

    const requestId = entry.prepared.requestId;
    const autoRetryOfRequestId = this.autoRetrySources.get(requestId);
    if (autoRetryOfRequestId) this.autoRetrySources.delete(requestId);
    const nowIso = this.nowIso();
    const timelineEntry: DirectorTimelineEntry = {
      id: randomUUID(),
      requestId,
      ownerId: liveOwner.ownerId,
      ownerKind: liveOwner.ownerKind,
      ownerLabel: liveOwner.ownerLabel,
      routeKey: liveOwner.routeKey,
      target: entry.prepared.target,
      userMessage: entry.prepared.message,
      status: "checking",
      ...(autoRetryOfRequestId ? {
        autoRetryAttempted: true,
        autoRetryOfRequestId,
      } : {}),
      ...(startKey ? {
        startKey,
        ownerBinding: structuredClone(entry.prepared.bindings),
      } : {}),
      assistantUpdates: [],
      createdAt: nowIso,
      updatedAt: nowIso,
      canRemove: true,
    };

    await this.inGuard(async () => {
      this.entries = [...this.entries, timelineEntry].slice(-MAX_TIMELINE_ENTRIES);
      this.revision += 1;
      await this.persist();
    });
    this.emitTimeline();

    // Run Chief Director coordination turn with strictly bounded snapshot data.
    const runtimeDir = resolveAgentRuntimeDirectory(
      this.options.packagedResourcesPath,
      this.options.agentRuntimeDirectory,
    );
    const coordRuntime = assembleAgentTaskRuntime("director-coordinate", {
      agentRuntimeDirectory: runtimeDir,
    });

    let coordinationActionRecorded = false;
    let recordedStatus: DirectorSendResult["status"] = "queued";
    let recordedReason: DirectorReasonCode = "unknown-state";
    let recordedBlockerMessage: string | undefined;
    let dispatchNeeded: { owner: DirectorSendOwnerBinding } | null = null;

    const snapshotRev = entry.prepared.coordinationSnapshot.revision;
    const coordTools = this.buildCoordinationTools({
      requestId,
      prepared: entry.prepared,
      snapshotRevision: snapshotRev,
      onCoordinate: async (parsed) => {
        if (coordinationActionRecorded) {
          return {
            disposition: recordedStatus,
            requestId,
            reasonCode: recordedReason,
          };
        }
        const admission = await this.inGuard(async () => {
          const freshOwner = await this.options.resolveOwner(entry.prepared.target);
          const stale = this.validateLiveOwnerMatchesPrepared(freshOwner, entry.prepared);
          if (stale || !freshOwner) {
            return {
              status: "needs-review" as const,
              reasonCode: stale?.reasonCode ?? ("stale" as const),
              blockerMessage: stale?.message ?? "The target changed before admission.",
              blockerIds: [] as string[],
              dispatch: false,
            };
          }
          if (this.options.authorizeStart) {
            try {
              await this.options.authorizeStart(freshOwner);
            } catch (err) {
              return {
                status: "queued" as const,
                reasonCode: "unavailable" as const,
                blockerMessage: err instanceof Error ? err.message : "Start permission is unavailable.",
                blockerIds: [] as string[],
                dispatch: false,
              };
            }
          }
          const check = this.evaluateAdmission(freshOwner);
          if (parsed.action === "start" && check.eligible) {
            this.activeReservations.set(requestId, {
              requestId,
              ownerId: freshOwner.ownerId,
              ownerEpoch: freshOwner.ownerEpoch,
              claims: freshOwner.claims,
              capacityWeight: 1,
            });
            const reservation = this.options.admission
              ? await this.options.admission.reserve({
                  id: requestId,
                  kind: "director",
                  claims: freshOwner.claims,
                }, async () => undefined)
              : undefined;
            if (reservation && "blocker" in reservation) {
              this.activeReservations.delete(requestId);
              return {
                status: "queued" as const,
                reasonCode: reservation.blocker,
                blockerMessage: reservation.blocker === "no-capacity"
                  ? "All two worker slots are in use."
                  : "A required resource is held by another operation.",
                blockerIds: freshOwner.claims.map((claim) => claim.id),
                dispatch: false,
              };
            }
            this.updateEntry(requestId, {
              status: "running",
              reasonCode: "eligible",
              blockerMessage: undefined,
              canRemove: false,
              canRetry: false,
            });
            this.syncPersistedQueue();
            await this.persist();
            return {
              status: "running" as const,
              reasonCode: "eligible" as const,
              blockerMessage: undefined,
              blockerIds: [] as string[],
              dispatch: true,
              owner: freshOwner,
            };
          }

          const reasonCode = check.eligible ? parsed.reasonCode : check.reasonCode;
          const blockerMessage = check.eligible
            ? "Queued by Chief Director coordination."
            : check.blockerMessage;
          const blockerIds = check.eligible ? (parsed.blockerIds ?? []) : check.blockerIds;
          this.queued.set(requestId, {
            requestId,
            prepared: entry.prepared,
            ownerPreparedHandle: entry.ownerPreparedHandle,
            reasonCode,
            blockerMessage,
            blockerIds,
            submittedAt: this.nowIso(),
          });
          this.updateEntry(requestId, {
            status: "queued",
            reasonCode,
            blockerMessage,
            canRemove: true,
            canRetry: false,
          });
          this.syncPersistedQueue();
          await this.persist();
          return {
            status: "queued" as const,
            reasonCode,
            blockerMessage,
            blockerIds,
            dispatch: false,
          };
        });

        coordinationActionRecorded = true;
        recordedStatus = admission.status;
        recordedReason = admission.reasonCode;
        recordedBlockerMessage = admission.blockerMessage;
        if (admission.dispatch && admission.owner) {
          dispatchNeeded = { owner: admission.owner };
        }
        this.emitTimeline();
        return {
          disposition: recordedStatus,
          requestId,
          reasonCode: recordedReason,
          ...(recordedBlockerMessage ? { blockerMessage: recordedBlockerMessage } : {}),
        };
      },
      onReportStatus: async (report) => {
        await this.appendAssistantUpdate(requestId, liveOwner.ownerId, report);
      },
    });

    const durableWork = await this.options.durableWorkContext?.();
    const disclosedCoordData = JSON.stringify({
      requestId,
      snapshotRevision: snapshotRev,
      target: {
        ownerId: liveOwner.ownerId,
        ownerKind: liveOwner.ownerKind,
        label: liveOwner.ownerLabel,
        routeKey: liveOwner.routeKey,
      },
      claimsKnown: liveOwner.claimsKnown,
      claims: liveOwner.claims,
      dependenciesReady: liveOwner.dependenciesReady,
      dependencyBlockerIds: liveOwner.dependencyBlockerIds ?? [],
      capacityLimit: liveOwner.capacityLimit,
      activeCapacityUsed: liveOwner.activeCapacityUsed + this.activeReservations.size,
      externalClaims: this.options.externalClaims?.() ?? [],
      durableWork: {
        ...(durableWork !== undefined ? { saved: durableWork } : {}),
        requests: this.entries
          .filter((item) => DIRECTOR_ACTIVE_STATUSES.has(item.status))
          .map((item) => ({
            requestId: item.requestId,
            ownerId: item.ownerId,
            ownerKind: item.ownerKind,
            ownerLabel: item.ownerLabel,
            status: item.status,
            updatedAt: item.updatedAt,
            ...(item.blockerMessage ? { blockerMessage: item.blockerMessage } : {}),
          })),
        queue: this.snapshot().queue,
      },
    });

    const coordinationTurn = {
      taskName: "director-coordinate" as const,
      systemInstructions: coordRuntime.systemInstructions,
      agentProfilePrompt: coordRuntime.profile.prompt,
      prompt: formatAgentTaskSendPrompt(coordRuntime.taskInstructions, disclosedCoordData),
      tools: coordTools,
      skillDirectories: coordRuntime.skillDirectories,
      enableSkills: coordRuntime.enableSkills,
    };
    let coordinationAttempts = 0;
    try {
      coordinationAttempts += 1;
      await this.options.runCoordinationTurn(coordinationTurn);
      if (!coordinationActionRecorded) {
        coordinationAttempts += 1;
        await this.options.runCoordinationTurn({
          ...coordinationTurn,
          prompt: `${coordinationTurn.prompt}\n\nThe previous turn recorded no action. You must call director_coordinate_request now, using the current snapshot revision.`,
        });
      }
    } catch (error) {
      if (!coordinationActionRecorded) {
        const message = error instanceof Error
          ? error.message
          : "Chief Director coordination failed before recording an action.";
        await this.options.recordCoordinationDiagnostic?.({
          cause: "turn-failed",
          attempts: coordinationAttempts,
        });
        await this.inGuard(async () => {
          if (startKey) {
            this.activeReservations.delete(requestId);
            this.updateEntry(requestId, {
              status: "failed",
              reasonCode: "unknown-state",
              blockerMessage: message,
              canRemove: false,
              canRetry: true,
            });
          } else {
            this.queued.set(requestId, {
              requestId,
              prepared: entry.prepared,
              ownerPreparedHandle: entry.ownerPreparedHandle,
              reasonCode: "unknown-state",
              blockerMessage: message,
              blockerIds: [],
              submittedAt: this.nowIso(),
            });
            this.updateEntry(requestId, {
              status: "queued",
              reasonCode: "unknown-state",
              blockerMessage: message,
              canRemove: true,
              canRetry: true,
            });
          }
          this.lastEventRevision.set(
            requestId,
            (this.lastEventRevision.get(requestId) ?? 0) + 1,
          );
          this.syncPersistedQueue();
          await this.persist();
        });
        this.emitTimeline();
        return {
          requestId,
          status: startKey ? "failed" : "queued",
          reasonCode: "unknown-state",
          blockerMessage: message,
          timeline: this.snapshot(),
        };
      }
    }

    if (!coordinationActionRecorded) {
      await this.options.recordCoordinationDiagnostic?.({
        cause: "no-coordinate-action",
        attempts: 2,
      });
      // Model returned without calling director_coordinate_request: keep queued, never silently dispatch.
      await this.inGuard(async () => {
        const message = "Coordination did not record an action. The request remains queued.";
        this.queued.set(requestId, {
          requestId,
          prepared: entry.prepared,
          ownerPreparedHandle: entry.ownerPreparedHandle,
          reasonCode: "unknown-state",
          blockerMessage: message,
          blockerIds: [],
          submittedAt: this.nowIso(),
        });
        this.updateEntry(requestId, {
          status: "queued",
          reasonCode: "unknown-state",
          blockerMessage: message,
          canRemove: true,
          canRetry: true,
        });
        this.syncPersistedQueue();
        await this.persist();
      });
      this.emitTimeline();
      return {
        requestId,
        status: "queued",
        reasonCode: "unknown-state",
        blockerMessage: "Coordination did not record an action. The request remains queued.",
        timeline: this.snapshot(),
      };
    }

    if (dispatchNeeded) {
      const targetDispatch = dispatchNeeded as { owner: DirectorSendOwnerBinding };
      await this.dispatchReserved(targetDispatch.owner, entry);
    }

    const finalEntry = this.entries.find((item) => item.requestId === requestId);
    return {
      requestId,
      status: (finalEntry?.status as DirectorSendResult["status"]) ?? recordedStatus,
      ...(finalEntry?.reasonCode ? { reasonCode: finalEntry.reasonCode } : {}),
      ...(finalEntry?.blockerMessage ? { blockerMessage: finalEntry.blockerMessage } : {}),
      timeline: this.snapshot(),
    };
  }

  async removeQueueItem(requestValue: unknown): Promise<DirectorTimelineSnapshot> {
    await this.ensureLoaded();
    const { requestId } = parseRemoveQueueRequest(requestValue);
    await this.inGuard(async () => {
      this.queued.delete(requestId);
      const existing = this.entries.find((item) => item.requestId === requestId);
      if (existing && (existing.status === "queued" || existing.status === "checking")) {
        this.updateEntry(requestId, {
          status: "not-sent",
          blockerMessage: "Removed from queue before dispatch.",
          canRemove: false,
          canRetry: true,
        });
      }

      this.syncPersistedQueue();
      await this.persist();
    });
    const snap = this.snapshot();
    this.emitTimeline();
    return snap;
  }

  async stopRequest(requestValue: unknown): Promise<DirectorTimelineSnapshot> {
    await this.ensureLoaded();
    const { requestId } = parseStopRequest(requestValue);
    const entry = this.entries.find((item) => item.requestId === requestId);
    if (!entry || !["checking", "running"].includes(entry.status)) return this.snapshot();
    this.stoppedRequests.add(requestId);
    const stopped = await this.options.stopOwnerRequest?.(requestId) ?? false;
    if (!stopped) {
      this.stoppedRequests.delete(requestId);
      throw new Error("The owning workspace could not stop this request.");
    }
    await this.inGuard(async () => {
      this.activeReservations.delete(requestId);
      this.updateEntry(requestId, {
        status: "interrupted",
        blockerMessage: "Stopped by you.",
        canRemove: false,
        canRetry: true,
      });
      await this.persist();
    });
    this.emitTimeline();
    await this.recheckQueue();
    return this.snapshot();
  }

  async retireProjectCandidate(requestValue: unknown): Promise<DirectorTimelineSnapshot> {
    await this.ensureLoaded();
    const { requestId } = parseStopRequest(requestValue);
    await this.inGuard(async () => {
      this.entries = this.entries.map((entry) => {
        if (entry.requestId !== requestId) return entry;
        const next = { ...entry };
        delete next.projectCandidate;
        delete next.projectCandidateMode;
        return next;
      });
      await this.persist();
    });
    this.emitTimeline();
    return this.snapshot();
  }

  async recheckQueue(): Promise<void> {
    await this.ensureLoaded();
    const toDispatch: Array<{ owner: DirectorSendOwnerBinding; entry: PreparedEntry }> = [];

    await this.inGuard(async () => {
      const ordered = [...this.queued.values()].sort((a, b) =>
        a.submittedAt.localeCompare(b.submittedAt));
      let changed = false;

      for (const item of ordered) {
        if (!this.queued.has(item.requestId)) continue;
        const freshOwner = await this.options.resolveOwner(item.prepared.target);
        const stale = this.validateLiveOwnerMatchesPrepared(freshOwner, item.prepared);
        if (stale || !freshOwner) {
          this.queued.delete(item.requestId);
          this.updateEntry(item.requestId, {
            status: "needs-review",
            reasonCode: stale?.reasonCode ?? "stale",
            blockerMessage: stale?.message ?? "Target or input changed while queued. Review and send again.",
            canRemove: false,
            canRetry: true,
          });
          changed = true;
          continue;
        }

        if (this.options.authorizeStart) {
          try {
            await this.options.authorizeStart(freshOwner);
          } catch (err) {
            const msg = err instanceof Error ? err.message : "Start permission is unavailable.";
            if (item.blockerMessage !== msg) {
              item.reasonCode = "unavailable";
              item.blockerMessage = msg;
              this.updateEntry(item.requestId, {
                reasonCode: "unavailable",
                blockerMessage: msg,
              });
              changed = true;
            }
            continue;
          }
        }
        const check = this.evaluateAdmission(freshOwner);
        if (!check.eligible) {
          if (item.reasonCode !== check.reasonCode || item.blockerMessage !== check.blockerMessage) {
            item.reasonCode = check.reasonCode;
            item.blockerMessage = check.blockerMessage;
            item.blockerIds = check.blockerIds;
            this.updateEntry(item.requestId, {
              reasonCode: check.reasonCode,
              blockerMessage: check.blockerMessage,
            });
            changed = true;
          }
          continue;
        }

        // Blockers cleared and target/input unchanged: reserve and dispatch once!
        this.queued.delete(item.requestId);
        this.activeReservations.set(item.requestId, {
          requestId: item.requestId,
          ownerId: freshOwner.ownerId,
          ownerEpoch: freshOwner.ownerEpoch,
          claims: freshOwner.claims,
          capacityWeight: 1,
        });
        this.updateEntry(item.requestId, {
          status: "running",
          reasonCode: "eligible",
          blockerMessage: undefined,
          canRemove: false,
          canRetry: false,
        });
        changed = true;
        toDispatch.push({
          owner: freshOwner,
          entry: {
            prepared: item.prepared,
            owner: freshOwner,
            ownerPreparedHandle: item.ownerPreparedHandle,
            createdAt: item.submittedAt,
          },
        });
      }

      if (changed) {
        this.syncPersistedQueue();
        await this.persist();
      }
    });

    if (toDispatch.length > 0) {
      this.emitTimeline();
      await Promise.all(
        toDispatch.map(({ owner, entry }) => this.dispatchReserved(owner, entry)),
      );
    }
  }

  refreshExternalState(): void {
    this.emitTimeline();
  }

  async recordOwnerEvent(event: DirectorOwnerEvent): Promise<void> {
    await this.ensureLoaded();
    let accepted = false;
    let isMaterial = false;
    let ownerLabel = "";
    let routeKey = "";

    await this.inGuard(async () => {
      const entry = this.entries.find((item) => item.requestId === event.requestId);
      if (!entry) return;
      if (["completed", "failed", "interrupted"].includes(entry.status)) return;
      if (entry.ownerId !== event.ownerId) return;
      const reservation = this.activeReservations.get(event.requestId);
      if (reservation && reservation.ownerEpoch !== event.ownerEpoch) return;

      const lastRev = this.lastEventRevision.get(event.requestId) ?? -1;
      if (event.eventRevision <= lastRev) return;
      this.lastEventRevision.set(event.requestId, event.eventRevision);
      accepted = true;
      ownerLabel = entry.ownerLabel;
      routeKey = entry.routeKey;

      const terminal =
        event.state === "completed" ||
        event.state === "failed" ||
        event.state === "interrupted";
      if (terminal) {
        this.activeReservations.delete(event.requestId);
          void this.options.admission?.release(event.requestId);
      }

      this.updateEntry(event.requestId, {
        status: event.state,
        ...(event.reasonCode ? { reasonCode: event.reasonCode } : {}),
        blockerMessage: event.blockerMessage,
        canRemove: false,
        canRetry: event.state === "failed" || event.state === "interrupted",
      });
      if (event.message && ["running", "completed", "failed", "interrupted"].includes(event.state)) {
        const entry = this.entries.find((item) => item.requestId === event.requestId);
        if (entry) {
          const existingReply = event.statusLabel === "Reply" && event.state === "running"
            ? entry.assistantUpdates.at(-1)
            : event.state !== "running"
              ? [...entry.assistantUpdates].reverse().find((update) =>
                  update.statusLabel === "Reply")
              : undefined;
          if (existingReply?.statusLabel === "Reply") {
            if (event.state !== "running") {
              entry.assistantUpdates = entry.assistantUpdates.filter((update) =>
                update.statusLabel !== "Reply");
            }
            existingReply.revision = event.eventRevision;
            existingReply.message = event.state === "running"
              ? `${existingReply.message}${event.message}`.slice(-16_384)
              : event.message.slice(-16_384);
            existingReply.statusLabel = event.statusLabel ?? existingReply.statusLabel;
            if (event.executionContext) existingReply.executionContext = event.executionContext;
            existingReply.createdAt = this.nowIso();
            if (event.state !== "running") {
              entry.assistantUpdates = appendDirectorTimelineUpdate(
                entry.assistantUpdates,
                existingReply,
              );
            }
          } else {
            if (event.state !== "running") {
              entry.assistantUpdates = entry.assistantUpdates.filter((update) =>
                update.statusLabel !== "Reply");
            }
            entry.assistantUpdates = appendDirectorTimelineUpdate(entry.assistantUpdates, {
              id: randomUUID(),
              revision: event.eventRevision,
              statusLabel: event.statusLabel ?? "Progress",
              message: event.message.slice(-16_384),
              ...(event.toolCallId ? { toolCallId: event.toolCallId } : {}),
              ...(typeof event.toolSuccess === "boolean" ? { toolSuccess: event.toolSuccess } : {}),
              ...(event.executionContext ? { executionContext: event.executionContext } : {}),
              ...(event.progressCompleted !== undefined
                ? { progressCompleted: event.progressCompleted }
                : {}),
              ...(event.progressTotal !== undefined ? { progressTotal: event.progressTotal } : {}),
              ...(event.progressUnit ? { progressUnit: event.progressUnit } : {}),
              ...(event.nextStep ? { nextStep: event.nextStep } : {}),
              createdAt: this.nowIso(),
            });
          }
          entry.updatedAt = this.nowIso();
        }
      }
      await this.persist();

      isMaterial =
        event.state === "needs-you" ||
        event.state === "completed" ||
        event.state === "failed" ||
        event.state === "interrupted" ||
        Boolean(event.requiresAuthorAction) ||
        Boolean(event.blockerMessage);
    });

    if (!accepted) return;
    this.emitTimeline();

    if (event.state === "completed" || event.state === "failed" || event.state === "interrupted") {
      await this.recheckQueue();
    }

    if (isMaterial) {
      await this.runMonitorTurn(event, ownerLabel, routeKey);
    }

    if (event.state === "failed" &&
        this.canAutoRetryAutopilotPack(
          event.requestId,
          event.reasonCode,
          event.blockerMessage ?? event.message,
          event.requiresAuthorAction,
        )) {
      await this.performAutopilotPackRetryOnce(event.requestId);
    }
  }

  private async runMonitorTurn(
    event: DirectorOwnerEvent,
    ownerLabel: string,
    routeKey: string,
  ): Promise<void> {
    try {
      const runtimeDir = resolveAgentRuntimeDirectory(
        this.options.packagedResourcesPath,
        this.options.agentRuntimeDirectory,
      );
      const monitorRuntime = assembleAgentTaskRuntime("director-monitor", {
        agentRuntimeDirectory: runtimeDir,
      });
      const monitorTools = this.buildMonitorTools({
        requestId: event.requestId,
        ownerId: event.ownerId,
        event,
        ownerLabel,
        routeKey,
        onReportStatus: async (report) => {
          await this.appendAssistantUpdate(event.requestId, event.ownerId, report);
        },
      });
      const boundedStatus = JSON.stringify({
        requestId: event.requestId,
        ownerId: event.ownerId,
        eventRevision: event.eventRevision,
        state: event.state,
        reasonCode: event.reasonCode ?? null,
        requiresAuthorAction: Boolean(event.requiresAuthorAction || event.state === "needs-you"),
        decisionId: event.decisionId ?? null,
        durableWork: (await this.options.durableWorkContext?.()) ?? null,
      });
      await this.options.runCoordinationTurn({
        taskName: "director-monitor",
        systemInstructions: monitorRuntime.systemInstructions,
        agentProfilePrompt: monitorRuntime.profile.prompt,
        prompt: formatAgentTaskSendPrompt(monitorRuntime.taskInstructions, boundedStatus),
        tools: monitorTools,
        skillDirectories: monitorRuntime.skillDirectories,
        enableSkills: monitorRuntime.enableSkills,
      });
    } catch {
      // Owner status and link are already visible locally when the monitor model fails.
    }
  }

  private async dispatchReserved(
    owner: DirectorSendOwnerBinding,
    entry: PreparedEntry,
  ): Promise<void> {
    const requestId = entry.prepared.requestId;
    try {
      const outcome = await this.options.dispatchOwnerRequest(owner, entry);
      if (this.stoppedRequests.delete(requestId)) return;
      if (outcome.accepted && outcome.projectCandidate) {
        await this.inGuard(async () => {
          this.entries = this.entries.map((item) => item.requestId === requestId
            ? {
                ...item,
                projectCandidate: outcome.projectCandidate!,
                projectCandidateMode: entry.prepared.ownerDisclosure.mode,
              }
            : item);
          await this.persist();
        });
        this.emitTimeline();
      }
      if (!outcome.accepted) {
        await this.inGuard(async () => {
          const current = this.entries.find((item) => item.requestId === requestId);
          if (!current || ["completed", "failed", "interrupted"].includes(current.status)) return;
          if (!outcome.uncertain) {
            this.activeReservations.delete(requestId);
            await this.options.admission?.release(requestId);
          }
          this.updateEntry(requestId, {
            status: outcome.uncertain
              ? "unknown"
              : outcome.needsAuthorAction ? "needs-you" : "failed",
            ...(outcome.reasonCode ? { reasonCode: outcome.reasonCode } : {}),
            blockerMessage: outcome.blockerMessage ?? "The owning workspace rejected the request.",
            canRemove: false,
            canRetry: !outcome.uncertain,
          });
          await this.persist();
        });
        this.emitTimeline();
        if (!outcome.uncertain) {
          await this.recheckQueue();
        }
        if (!outcome.uncertain &&
            this.canAutoRetryAutopilotPack(
              requestId,
              outcome.reasonCode,
              outcome.blockerMessage,
              outcome.needsAuthorAction,
            )) {
          await this.performAutopilotPackRetryOnce(requestId);
        }
      }
    } catch (error) {
      if (this.stoppedRequests.delete(requestId)) return;
      const message = error instanceof Error ? error.message : "Dispatch failed.";
      await this.inGuard(async () => {
        const current = this.entries.find((item) => item.requestId === requestId);
        if (!current || ["completed", "failed", "interrupted"].includes(current.status)) return;
        this.activeReservations.delete(requestId);
        this.updateEntry(requestId, {
          status: "failed",
          reasonCode: "unavailable",
          blockerMessage: message,
          canRemove: false,
          canRetry: true,
        });
        await this.persist();
        await this.options.admission?.release(requestId);
      });
      this.emitTimeline();
      await this.recheckQueue();
      if (this.canAutoRetryAutopilotPack(requestId, "unavailable", message, false)) {
        await this.performAutopilotPackRetryOnce(requestId);
      }
    }
  }

  private isDeniedPermissionFailure(
    _reasonCode?: DirectorReasonCode,
    message?: string,
  ): boolean {
    if (!message) return false;
    return /\b(permission(?:s)?\s+(?:denied|rejected|refused|blocked)|denied\s+(?:by\s+)?(?:user|permission)|approval\s+(?:denied|rejected)|origin\s+approval)\b/iu.test(message);
  }

  private canAutoRetryAutopilotPack(
    requestId: string,
    reasonCode?: DirectorReasonCode,
    message?: string,
    needsAuthorAction?: boolean,
  ): boolean {
    if (this.stoppedRequests.has(requestId)) return false;
    if (needsAuthorAction) return false;
    if (this.isDeniedPermissionFailure(reasonCode, message)) return false;
    const entry = this.entries.find((item) => item.requestId === requestId);
    if (!entry || entry.ownerKind !== "pack" || entry.status !== "failed") return false;
    if (entry.autoRetryAttempted || entry.autoRetryOfRequestId) return false;
    const workItem = this.workItemInputs.get(requestId);
    return workItem?.mode === "autopilot";
  }

  private async performAutopilotPackRetryOnce(failedRequestId: string): Promise<void> {
    const workItem = await this.inGuard(async () => {
      const failedEntry = this.entries.find((item) => item.requestId === failedRequestId);
      if (!failedEntry ||
          failedEntry.autoRetryAttempted ||
          failedEntry.autoRetryOfRequestId ||
          failedEntry.status !== "failed" ||
          this.stoppedRequests.has(failedRequestId)) {
        return undefined;
      }
      const savedWorkItem = this.workItemInputs.get(failedRequestId);
      if (!savedWorkItem || savedWorkItem.mode !== "autopilot") {
        return undefined;
      }
      failedEntry.autoRetryAttempted = true;
      failedEntry.updatedAt = this.nowIso();
      await this.persist();
      return savedWorkItem;
    });
    if (!workItem) return;
    try {
      const currentOwner = await this.options.resolveOwner(workItem.target);
      if (!currentOwner || currentOwner.lifecycle === "accepted" || !currentOwner.ready) {
        throw new Error(
          currentOwner?.readinessReason ?? "The Pack workspace is unavailable for retry.",
        );
      }
      const refreshedTarget: DirectorTargetRef =
        workItem.target.kind === "pack" &&
        workItem.target.lifecycle === "draft" &&
        typeof currentOwner.bindings.draftRevision === "number"
          ? { ...workItem.target, draftRevision: currentOwner.bindings.draftRevision }
          : workItem.target;
      const retryPrepared = await this.prepareSend({
        target: refreshedTarget,
        message: workItem.message,
        modelId: workItem.modelId,
        ...(workItem.reasoningEffort ? { reasoningEffort: workItem.reasoningEffort } : {}),
        mode: "autopilot",
        ...(workItem.referenceIds ? { referenceIds: workItem.referenceIds } : {}),
        ...(workItem.packReferenceVersions ? { packReferenceVersions: workItem.packReferenceVersions } : {}),
      });
      this.autoRetrySources.set(retryPrepared.requestId, failedRequestId);
      await this.sendPrepared({
        prepareId: retryPrepared.prepareId,
        expectedRequestId: retryPrepared.requestId,
      });
    } catch (error) {
      const cause = error instanceof Error ? error.message : "Automatic retry failed.";
      await this.inGuard(async () => {
        const failedEntry = this.entries.find((item) => item.requestId === failedRequestId);
        if (failedEntry) {
          failedEntry.blockerMessage = `${failedEntry.blockerMessage ? `${failedEntry.blockerMessage} ` : ""}Retry failed: ${cause}`;
          failedEntry.updatedAt = this.nowIso();
          await this.persist();
        }
      });
      this.emitTimeline();
    }
  }

  private buildCoordinationTools(ctx: {
    requestId: string;
    prepared: DirectorPreparedSend;
    snapshotRevision: number;
    onCoordinate: (args: z.infer<typeof coordinateActionSchema>) => Promise<unknown>;
    onReportStatus: (args: z.infer<typeof reportStatusSchema>) => Promise<void>;
  }): Tool[] {
    return [
      defineTool("director_get_work_state", {
        description: "Read the revisioned work state attached to this coordination turn.",
        skipPermission: true,
        parameters: z.strictObject({}),
        handler: async () => ({
          snapshotRevision: ctx.snapshotRevision,
          requestId: ctx.requestId,
          targetSummary: ctx.prepared.coordinationSnapshot.targetSummary,
          claimsSummary: ctx.prepared.coordinationSnapshot.claimsSummary,
          activeCount: ctx.prepared.coordinationSnapshot.activeCount,
          queuedCount: ctx.prepared.coordinationSnapshot.queuedCount,
        }),
      }) as Tool<unknown>,
      defineTool("director_coordinate_request", {
        description: "Request start or queue for the bound submission.",
        skipPermission: true,
        parameters: coordinateActionSchema,
        handler: async (args) => {
          if (args.snapshotRevision !== ctx.snapshotRevision) {
            throw new Error("Snapshot revision mismatch.");
          }
          return ctx.onCoordinate(args);
        },
      }) as Tool<unknown>,
      defineTool("director_propose_worker_plan", {
        description: "Propose an exact reviewed multi-worker plan. This only records a proposal; it does not start work.",
        skipPermission: true,
        parameters: directorWorkerPlanProposalSchema,
        handler: async (plan) => {
          await this.recordWorkerPlan(ctx.prepared.requestId, plan);
          return { recorded: true, planId: plan.id, revision: plan.revision };
        },
      }) as Tool<unknown>,
      defineTool("director_report_status", {
        description: "Add a short author update to the bound timeline entry.",
        skipPermission: true,
        parameters: reportStatusSchema,
        handler: async (args) => {
          await ctx.onReportStatus(args);
          return { recorded: true, revision: args.revision };
        },
      }) as Tool<unknown>,
    ];
  }

  private async recordWorkerPlan(
    requestId: string,
    plan: DirectorWorkerPlanProposal,
  ): Promise<void> {
    await this.inGuard(async () => {
      const entry = this.entries.find((item) => item.requestId === requestId);
      if (!entry) throw new Error("The Director request is unavailable.");
      entry.workerPlan = structuredClone(plan);
      entry.updatedAt = this.nowIso();
      this.revision += 1;
      await this.persist();
    });
    this.emitTimeline();
  }

  private buildMonitorTools(ctx: {
    requestId: string;
    ownerId: string;
    event: DirectorOwnerEvent;
    ownerLabel: string;
    routeKey: string;
    onReportStatus: (args: z.infer<typeof reportStatusSchema>) => Promise<void>;
  }): Tool[] {
    return [
      defineTool("director_get_work_state", {
        description: "Read the bound owner status fields for this monitor turn.",
        skipPermission: true,
        parameters: z.strictObject({}),
        handler: async () => ({
          requestId: ctx.requestId,
          ownerId: ctx.ownerId,
          ownerLabel: ctx.ownerLabel,
          routeKey: ctx.routeKey,
          eventRevision: ctx.event.eventRevision,
          state: ctx.event.state,
          reasonCode: ctx.event.reasonCode ?? null,
          requiresAuthorAction: Boolean(ctx.event.requiresAuthorAction || ctx.event.state === "needs-you"),
          decisionId: ctx.event.decisionId ?? null,
        }),
      }) as Tool<unknown>,
      defineTool("director_report_status", {
        description: "Add a short author update to the bound timeline entry.",
        skipPermission: true,
        parameters: reportStatusSchema,
        handler: async (args) => {
          if (args.revision !== ctx.event.eventRevision) {
            throw new Error("Event revision mismatch.");
          }
          await ctx.onReportStatus(args);
          return { recorded: true, revision: args.revision };
        },
      }) as Tool<unknown>,
    ];
  }

  private async appendAssistantUpdate(
    requestId: string,
    ownerId: string,
    report: z.infer<typeof reportStatusSchema>,
  ): Promise<void> {
    let changed = false;
    await this.inGuard(async () => {
      const entry = this.entries.find((item) => item.requestId === requestId && item.ownerId === ownerId);
      if (!entry) return;
      let seen = this.reportedRevisions.get(requestId);
      if (!seen) {
        seen = new Set<number>();
        this.reportedRevisions.set(requestId, seen);
      }
      if (seen.has(report.revision)) return;
      seen.add(report.revision);

      const update: DirectorTimelineUpdate = {
        id: randomUUID(),
        revision: report.revision,
        statusLabel: report.statusCode,
        message: report.message,
        ...(report.nextStep ? { nextStep: report.nextStep } : {}),
        ...(report.decisionId ? { decisionId: report.decisionId } : {}),
        createdAt: this.nowIso(),
      };
      entry.assistantUpdates = [...entry.assistantUpdates, update];
      entry.updatedAt = this.nowIso();
      this.revision += 1;
      changed = true;
      await this.persist();
    });
    if (changed) this.emitTimeline();
  }

  private evaluateAdmission(owner: DirectorSendOwnerBinding): {
    eligible: boolean;
    reasonCode: DirectorReasonCode;
    blockerMessage: string;
    blockerIds: string[];
  } {
    const approval = this.options.pendingBrowserApproval?.(owner);
    if (approval) {
      return {
        eligible: false,
        reasonCode: "dependency",
        blockerMessage: `Waiting for your approval to open ${approval.origin}. Open the Decision inbox.`,
        blockerIds: [`browser-approval:${owner.ownerId}`],
      };
    }
    if (!owner.claimsKnown) {
      return {
        eligible: false,
        reasonCode: "unknown-state",
        blockerMessage: "Required resource claims are unknown.",
        blockerIds: [owner.ownerId],
      };
    }
    if (!owner.dependenciesReady) {
      return {
        eligible: false,
        reasonCode: "dependency",
        blockerMessage: "A required upstream result is not ready.",
        blockerIds: owner.dependencyBlockerIds ?? [],
      };
    }
    const activeForOwner = [...this.activeReservations.values()].filter(
      (res) => res.ownerId === owner.ownerId,
    ).length;
    if (owner.activeCapacityUsed + activeForOwner >= owner.capacityLimit) {
      return {
        eligible: false,
        reasonCode: "no-capacity",
        blockerMessage: `${owner.ownerLabel} is busy with an active operation.`,
        blockerIds: [owner.ownerId],
      };
    }
    if (this.options.admission) {
      const blocker = this.options.admission.blocker({
        id: `${owner.ownerId}:candidate`,
        kind: "director",
        claims: owner.claims,
      });
      if (blocker) {
        return {
          eligible: false,
          reasonCode: blocker,
          blockerMessage: blocker === "no-capacity"
            ? "All two worker slots are in use."
            : "A required resource is held by another operation.",
          blockerIds: owner.claims.map((claim) => claim.id),
        };
      }
    }
    const existingClaims = [
      ...this.activeClaims(),
      ...(this.options.externalClaims?.() ?? []),
    ];
    for (const claim of owner.claims) {
      if (claim.unknown) {
        return {
          eligible: false,
          reasonCode: "unknown-state",
          blockerMessage: "A required resource claim is unknown.",
          blockerIds: [claim.id],
        };
      }
      for (const active of existingClaims) {
        if (active.unknown) {
          return {
            eligible: false,
            reasonCode: "unknown-state",
            blockerMessage: "An active run holds an unknown resource claim.",
            blockerIds: [active.id],
          };
        }
        if (claimsOverlap(claim.id, active.id) &&
            (claim.access !== "read" || active.access !== "read")) {
          return {
            eligible: false,
            reasonCode: "claim-conflict",
            blockerMessage: `Resource "${claim.id}" is held by another active operation.`,
            blockerIds: [claim.id],
          };
        }
      }
    }
    return {
      eligible: true,
      reasonCode: "eligible",
      blockerMessage: "",
      blockerIds: [],
    };
  }

  private validateLiveOwnerMatchesPrepared(
    live: DirectorSendOwnerBinding | null,
    prepared: DirectorPreparedSend,
  ): { reasonCode: DirectorReasonCode; message: string } | null {
    if (!live) {
      return { reasonCode: "unavailable", message: "The selected workspace is no longer available." };
    }
    if (live.lifecycle === "accepted") {
      return {
        reasonCode: "unsupported",
        message: "Accepted Pack versions are read-only. Select a writable draft.",
      };
    }
    if (!live.ready) {
      return {
        reasonCode: "unavailable",
        message: live.readinessReason ?? "The target agent is not ready.",
      };
    }
    if (live.ownerEpoch !== prepared.ownerEpoch) {
      return { reasonCode: "stale", message: "The workspace was reopened or replaced." };
    }
    if (live.bindings.projectVersion !== prepared.bindings.projectVersion ||
        live.bindings.draftRevision !== prepared.bindings.draftRevision ||
        live.bindings.workRevision !== prepared.bindings.workRevision ||
        live.bindings.contentHash !== prepared.bindings.contentHash) {
      return {
        reasonCode: "stale",
        message: "The workspace content or draft changed after disclosure.",
      };
    }
    const runtimeDir = resolveAgentRuntimeDirectory(
      this.options.packagedResourcesPath,
      this.options.agentRuntimeDirectory,
    );
    const assembled = assembleAgentTaskRuntime(live.taskName, {
      agentRuntimeDirectory: runtimeDir,
    });
    const currentDeclarationRev = sha256Hex(
      JSON.stringify({
        agentName: assembled.agentName,
        taskName: live.taskName,
        profilePrompt: assembled.profile.prompt,
        taskInstructions: assembled.taskInstructions,
        skills: assembled.skillNames,
      }),
    );
    if (currentDeclarationRev !== prepared.agentDeclaration.declarationRevision) {
      return {
        reasonCode: "stale",
        message: "The agent declaration changed after disclosure.",
      };
    }
    return null;
  }

  private updateEntry(
    requestId: string,
    patch: {
      status?: DirectorTimelineEntry["status"];
      reasonCode?: DirectorReasonCode;
      blockerMessage?: string | undefined;
      sdkSessionId?: string;
      dispatchState?: "about-to-send";
      canRemove?: boolean;
      canRetry?: boolean;
    },
  ): void {
    this.entries = this.entries.map((item) => {
      if (item.requestId !== requestId) return item;
      const next: DirectorTimelineEntry = {
        ...item,
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.reasonCode !== undefined ? { reasonCode: patch.reasonCode } : {}),
        ...(patch.sdkSessionId !== undefined ? { sdkSessionId: patch.sdkSessionId } : {}),
        ...(patch.dispatchState !== undefined ? { dispatchState: patch.dispatchState } : {}),
        ...(patch.canRemove !== undefined ? { canRemove: patch.canRemove } : {}),
        ...(patch.canRetry !== undefined ? { canRetry: patch.canRetry } : {}),
        updatedAt: this.nowIso(),
      };
      if ("blockerMessage" in patch) {
        if (patch.blockerMessage === undefined) {
          delete next.blockerMessage;
        } else {
          next.blockerMessage = patch.blockerMessage;
        }
      }
      return next;
    });
    this.revision += 1;
  }

  private syncPersistedQueue(): void {
    const liveQueue: DirectorQueueEntry[] = [...this.queued.values()].map((q) => ({
      requestId: q.requestId,
      ownerId: q.prepared.ownerId,
      ownerLabel: q.prepared.ownerLabel,
      routeKey: q.prepared.routeKey,
      status: "queued" as const,
      reasonCode: q.reasonCode,
      blockerMessage: q.blockerMessage,
      blockerIds: q.blockerIds,
      submittedAt: q.submittedAt,
    }));
    const notSentRestored = this.persistedQueue.filter((item) => item.status === "not-sent");
    this.persistedQueue = [...liveQueue, ...notSentRestored];
  }

  snapshot(): DirectorTimelineSnapshot {
    const entries = structuredClone(this.entries);
    const activePackRequests = new Map<string, string>();
    for (const entry of entries) {
      if (entry.ownerKind === "pack" &&
          ["checking", "queued", "running", "needs-you"].includes(entry.status)) {
        activePackRequests.set(entry.ownerId, entry.requestId);
      }
    }
    const projected = entries.map((entry) => {
      if (entry.ownerKind !== "pack") return entry;
      const approval = this.options.pendingBrowserApproval?.({
        ownerId: entry.ownerId,
        ownerKind: entry.ownerKind,
      });
      return approval && activePackRequests.get(entry.ownerId) === entry.requestId
        ? {
            ...entry,
            blockerMessage: `Waiting for your approval to open ${approval.origin}. Open the Decision inbox.`,
          }
        : entry;
    });
    return {
      revision: this.revision,
      entries: projected,
      queue: structuredClone(this.persistedQueue),
      conversation: {
        id: this.conversation.id,
        generation: this.conversation.generation,
        resetAt: this.conversation.resetAt,
      },
    };
  }

  private resultForEntry(entry: DirectorTimelineEntry): DirectorSendResult {
    return {
      requestId: entry.requestId,
      status: entry.status as DirectorSendResult["status"],
      ...(entry.reasonCode ? { reasonCode: entry.reasonCode } : {}),
      ...(entry.blockerMessage ? { blockerMessage: entry.blockerMessage } : {}),
      timeline: this.snapshot(),
    };
  }

  private async recordConfirmedStartFailure(
    request: {
      startKey: string;
      target: DirectorTargetRef;
      message: string;
      modelId: string;
      mode: DirectorExecutionMode;
    },
    error: unknown,
  ): Promise<DirectorSendResult> {
    const message = error instanceof Error ? error.message : "The confirmed Pack start failed.";
    const now = this.nowIso();
    const ownerId = request.target.kind === "pack"
      ? request.target.packId
      : request.target.projectId;
    const entry: DirectorTimelineEntry = {
      id: randomUUID(),
      requestId: randomUUID(),
      startKey: request.startKey,
      ownerId,
      ownerKind: request.target.kind,
      ownerLabel: request.target.kind === "pack" ? "Created Pack" : "Project",
      routeKey: `${request.target.kind}:${ownerId}`,
      target: request.target,
      userMessage: request.message,
      status: "failed",
      reasonCode: "unavailable",
      blockerMessage: message,
      assistantUpdates: [],
      createdAt: now,
      updatedAt: now,
      canRemove: false,
      canRetry: true,
    };
    await this.inGuard(async () => {
      this.entries = [...this.entries, entry].slice(-MAX_TIMELINE_ENTRIES);
      this.revision += 1;
      await this.persist();
    });
    this.emitTimeline();
    return this.resultForEntry(entry);
  }

  private emitTimeline(): void {
    this.options.onTimelineChanged?.(this.snapshot());
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    const filePath = path.join(this.options.userDataDirectory, DIRECTOR_SEND_FILE);
    try {
      const raw = await readFile(filePath, "utf8");
      const parsed = JSON.parse(raw) as PersistedDirectorSendState;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.entries)) {
        this.revision = typeof parsed.revision === "number" ? parsed.revision : 0;
        if (parsed.conversation) {
          this.conversation = {
            id: parsed.conversation.id,
            generation: parsed.conversation.generation,
            resetAt: parsed.conversation.resetAt,
          };
        }
        // On restart, retained checking/queued entries become not-sent; running becomes unknown.
        const resetAt = this.conversation.resetAt;
        this.entries = parsed.entries.map((entry) => {
          // Clear conversation removed the chat text of this entry. Its Pack
          // result was checked when the conversation was cleared.
          const cleared = resetAt !== null &&
            entry.assistantUpdates.length === 0 &&
            Date.parse(entry.updatedAt) <= Date.parse(resetAt);
          const failedPack = cleared ? null : failedPackEntry(entry);
          if (failedPack) return failedPack;
          if (entry.status === "checking" || entry.status === "queued") {
            return {
              ...entry,
              status: "not-sent" as const,
              blockerMessage: "App restarted before dispatch. Review and send again.",
              canRemove: false,
              canRetry: true,
            };
          }
          if (entry.status === "running") {
            return {
              ...entry,
              status: "unknown" as const,
              blockerMessage: "Reconcile the previous request with the owning workspace before retrying.",
              canRemove: false,
              canRetry: false,
            };
          }
          return entry;
        });
        this.persistedQueue = (parsed.queue ?? []).map((q) => ({
          ...q,
          status: "not-sent" as const,
          blockerMessage: "App restarted before dispatch.",
        }));
      }
    } catch {
      // Fresh store.
    }
  }

  private async validatePackReferences(
    references: DirectorSendPrepareRequest["packReferenceVersions"] | undefined,
  ): Promise<void> {
    if (!references?.length) return;
    if (!this.options.listAcceptedPackReferences) {
      throw new Error("The local accepted Pack library is unavailable.");
    }
    const choices = await this.options.listAcceptedPackReferences();
    for (const reference of references) {
      const match = choices.find((choice) =>
        choice.packId === reference.packId &&
        choice.version === reference.version);
      if (!match) {
        throw new Error(
          `Accepted Pack "${reference.name}" version ${reference.version} is no longer available.`,
        );
      }
      if (match.contentHash !== reference.contentHash ||
          match.name !== reference.name ||
          (reference.kind !== undefined && match.kind !== reference.kind)) {
        throw new Error(
          `Accepted Pack "${reference.name}" version ${reference.version} changed. Choose it again.`,
        );
      }
    }
  }

  private async persist(): Promise<void> {
    const filePath = path.join(this.options.userDataDirectory, DIRECTOR_SEND_FILE);
    await mkdir(path.dirname(filePath), { recursive: true });
    const data: PersistedDirectorSendState = {
      version: 1,
      revision: this.revision,
      entries: this.entries,
      queue: this.persistedQueue,
      conversation: { ...this.conversation },
    };
    const temp = `${filePath}.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify(data, null, 2), "utf8");
    await rename(temp, filePath);
  }

  private inGuard<T>(work: () => Promise<T>): Promise<T> {
    const next = this.guard.then(work, work);
    this.guard = next.then(() => undefined, () => undefined);
    return next;
  }

  private nowIso(): string {
    return new Date(this.options.now?.() ?? Date.now()).toISOString();
  }
}

function failedPackEntry(entry: DirectorTimelineEntry): DirectorTimelineEntry | null {
  if (entry.ownerKind !== "pack" ||
      !(entry.status === "failed" ||
        (entry.status === "completed" &&
          (!packEntryHasResult(entry) || packEntryHasFailure(entry))))) {
    return null;
  }
  return {
    ...entry,
    status: "failed",
    blockerMessage: entry.blockerMessage ??
      "The Pack run ended without a result. Review the Pack and retry.",
    canRemove: false,
    canRetry: true,
  };
}

function packEntryHasResult(entry: DirectorTimelineEntry): boolean {
  return entry.assistantUpdates.some((update) =>
    update.message.trim().length > 0 &&
    update.statusLabel === "Completed" &&
    update.toolSuccess !== false);
}

function packEntryHasFailure(entry: DirectorTimelineEntry): boolean {
  return entry.assistantUpdates.some((update) =>
    update.statusLabel === "Failed" || update.toolSuccess === false);
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function claimsOverlap(left: string, right: string): boolean {
  if (left === right) return true;
  const parsePhysical = (value: string) => {
    const match = /^(project-(root|file)):(.+)$/u.exec(value);
    if (!match?.[2] || !match[3]) return undefined;
    return {
      kind: match[2] as "root" | "file",
      value: path.resolve(match[3]).toLowerCase(),
    };
  };
  const a = parsePhysical(left);
  const b = parsePhysical(right);
  if (!a || !b) return false;
  if (a.kind === "file" && b.kind === "file") return a.value === b.value;
  const root = a.kind === "root" ? a : b;
  const other = root === a ? b : a;
  return other.value === root.value || other.value.startsWith(`${root.value}${path.sep}`);
}

const targetRefSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("project"),
    projectId: z.string().min(1),
    editionId: z.string().min(1),
    taskId: z.string().min(1).optional(),
    agentId: z.string().min(1).optional(),
  }),
  z.strictObject({
    kind: z.literal("pack"),
    packId: z.string().min(1),
    lifecycle: z.enum(["draft", "intake", "accepted"]),
    workspaceId: z.string().min(1).optional(),
    version: z.string().min(1).optional(),
    draftRevision: z.number().int().nonnegative().optional(),
    taskId: z.string().min(1).optional(),
    agentId: z.string().min(1).optional(),
  }),
]);

const prepareRequestSchema = z.strictObject({
  target: targetRefSchema.optional(),
  message: z.string().trim().min(1, "Enter a message to send.").max(12000),
  modelId: z.string().min(1, "Select an available model."),
  reasoningEffort: z.string().min(1).optional(),
  mode: z.enum(["interactive", "plan", "autopilot"]).optional(),
  referenceIds: z.array(z.string().min(1).max(255)).max(128).optional(),
  packReferenceVersions: z.array(z.strictObject({
    packId: z.string().min(1),
    version: z.string().min(1),
    contentHash: z.string().min(1),
    name: z.string().min(1),
    label: z.string().min(1).optional(),
    kind: z.enum(["icon-collection", "component-pack"]).optional(),
    summary: z.string().max(1000).optional(),
  })).max(32).optional(),
});

const sendRequestSchema = z.strictObject({
  prepareId: z.string().min(1),
  expectedRequestId: z.string().min(1),
});

const removeQueueSchema = z.strictObject({
  requestId: z.string().min(1),
});
const stopRequestSchema = removeQueueSchema;

export interface DirectorTargetCandidate {
  target: DirectorTargetRef;
  label: string;
  ready: boolean;
  packKind?: "icons" | "components";
}

/**
 * Picks the owner for an untargeted message. An explicit hint wins when it is
 * ready. Otherwise a ready candidate whose label the message names wins, then
 * the open Project, then the first ready Pack.
 */
export function chooseDirectorTarget(
  candidates: readonly DirectorTargetCandidate[],
  message: string,
  hint?: DirectorTargetRef,
  packReferencesPresent = false,
): DirectorTargetRef | null {
  const ready = candidates.filter((item) =>
    item.ready && (!packReferencesPresent ||
      item.target.kind !== "pack" || item.packKind !== "icons"));
  if (hint) {
    const key = JSON.stringify(hint);
    const hinted = ready.find((item) => JSON.stringify(item.target) === key);
    if (hinted) return hinted.target;
  }

  const text = message.toLowerCase();
  const named = ready.filter((item) =>
    item.label.trim().length > 0 &&
    text.includes(directorTargetMatchLabel(item.label)));
  if (named.length > 1 &&
      new Set(named.map((item) => JSON.stringify(item.target))).size > 1) {
    const projects = named.filter((item) => item.target.kind === "project");
    if (projects.length > 1 ||
        new Set(named.map((item) => directorTargetMatchLabel(item.label))).size === 1 ||
        named.some((item) => item.target.kind === "project") &&
          named.some((item) => item.target.kind !== "project")) {
      throw new Error(
        `The message matches multiple owners: ${named.map((item) => item.label).join(", ")}. Select one owner explicitly.`,
      );
    }
    const shortest = Math.min(...named.map((item) => item.label.trim().length));
    const shortestMatches = named.filter((item) => item.label.trim().length === shortest);
    if (shortestMatches.length === 1) return shortestMatches[0]!.target;
    throw new Error(
      `The message matches multiple owners: ${named.map((item) => item.label).join(", ")}. Select one owner explicitly.`,
    );
  }
  if (named[0]) return named[0].target;
  if (directorMessageNamesExistingPack(message)) {
    throw new Error(
      "The existing Pack named in this message is unavailable. Open that Pack or select its exact owner before sending.",
    );
  }
  const projects = ready.filter((item) => item.target.kind === "project");
  if (projects.length > 1) {
    throw new Error(
      "The message could target more than one eligible Project. Select one Project explicitly.",
    );
  }
  return (projects[0] ?? ready[0])?.target ?? null;
}

function stripPackReferenceLabels(
  message: string,
  references: NonNullable<DirectorSendPrepareRequest["packReferenceVersions"]>,
): string {
  let stripped = message;
  for (const reference of references) {
    const standardLabel = `${reference.name} ${reference.version}`;
    const labels = new Set([
      reference.label,
      standardLabel,
      `@${reference.label ?? standardLabel}`,
      `@${standardLabel}`,
    ].filter((value): value is string => Boolean(value)));
    for (const label of [...labels].sort((left, right) => right.length - left.length)) {
      stripped = stripped.split(label).join("");
    }
  }
  return stripped.trim();
}

function directorTargetMatchLabel(label: string): string {
  return label.trim().toLocaleLowerCase("en-US").replace(/\s+\(pack draft\)$/u, "");
}

function directorMessageNamesExistingPack(message: string): boolean {
  const text = message.toLocaleLowerCase("en-US");
  return /\b(resume|continue|reopen|open|use)\b[\s\S]*\b(?:existing\s+)?pack\b/iu.test(text) ||
    /\b(?:do not|don't|dont|never)\s+(?:create|make|set up|start)\b[\s\S]*\bpack\b/iu.test(text);
}

function parsePrepareRequest(value: unknown): DirectorSendPrepareRequest {
  const parsed = prepareRequestSchema.parse(value);
  const target: DirectorTargetRef | undefined = !parsed.target ? undefined
    : parsed.target.kind === "project"
    ? {
        kind: "project",
        projectId: parsed.target.projectId,
        editionId: parsed.target.editionId,
        ...(parsed.target.taskId ? { taskId: parsed.target.taskId } : {}),
        ...(parsed.target.agentId ? { agentId: parsed.target.agentId } : {}),
      }
    : {
        kind: "pack",
        packId: parsed.target.packId,
        lifecycle: parsed.target.lifecycle,
        ...(parsed.target.workspaceId ? { workspaceId: parsed.target.workspaceId } : {}),
        ...(parsed.target.version ? { version: parsed.target.version } : {}),
        ...(parsed.target.draftRevision !== undefined ? { draftRevision: parsed.target.draftRevision } : {}),
        ...(parsed.target.taskId ? { taskId: parsed.target.taskId } : {}),
        ...(parsed.target.agentId ? { agentId: parsed.target.agentId } : {}),
      };
  return {
    ...(target ? { target } : {}),
    message: parsed.message,
    modelId: parsed.modelId,
    ...(parsed.reasoningEffort ? { reasoningEffort: parsed.reasoningEffort } : {}),
    ...(parsed.mode ? { mode: parsed.mode } : {}),
    ...(parsed.referenceIds?.length ? { referenceIds: parsed.referenceIds } : {}),
    ...(parsed.packReferenceVersions?.length
      ? {
          packReferenceVersions: parsed.packReferenceVersions.map((reference) => ({
            packId: reference.packId,
            version: reference.version,
            contentHash: reference.contentHash,
            name: reference.name,
            ...(reference.label ? { label: reference.label } : {}),
            ...(reference.kind ? { kind: reference.kind } : {}),
            ...(reference.summary ? { summary: reference.summary } : {}),
          })),
        }
      : {}),
  };
}

function parseSendRequest(value: unknown): DirectorSendRequest {
  return sendRequestSchema.parse(value);
}

function parseRemoveQueueRequest(value: unknown): DirectorRemoveQueueRequest {
  return removeQueueSchema.parse(value);
}

function parseStopRequest(value: unknown): DirectorStopRequest {
  return stopRequestSchema.parse(value);
}

export function registerDirectorSendIpc(options: {
  ipcMain: Pick<IpcMain, "handle">;
  requireTrustedWindow(event: IpcMainInvokeEvent): unknown;
  service: DirectorSendService;
}): void {
  options.ipcMain.handle(directorIpcChannels.prepareSend, async (event, request) => {
    options.requireTrustedWindow(event);
    return options.service.prepareSend(request);
  });
  options.ipcMain.handle(directorIpcChannels.send, async (event, request) => {
    options.requireTrustedWindow(event);
    return options.service.send(request);
  });
  options.ipcMain.handle(directorIpcChannels.removeQueue, async (event, request) => {
    options.requireTrustedWindow(event);
    return options.service.removeQueueItem(request);
  });
  options.ipcMain.handle(directorIpcChannels.stop, async (event, request) => {
    options.requireTrustedWindow(event);
    return options.service.stopRequest(request);
  });
  options.ipcMain.handle(directorIpcChannels.retireProjectCandidate, async (event, request) => {
    options.requireTrustedWindow(event);
    return options.service.retireProjectCandidate(request);
  });
  options.ipcMain.handle(directorIpcChannels.loadTimeline, async (event) => {
    options.requireTrustedWindow(event);
    return options.service.load();
  });
  options.ipcMain.handle(directorIpcChannels.clearConversation, async (event) => {
    options.requireTrustedWindow(event);
    return options.service.clearConversation();
  });
}
