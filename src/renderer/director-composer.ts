import type {
  DirectorExecutionMode,
  DirectorOwner,
  DirectorPreparedSend,
  DirectorProjection,
  DirectorSendPrepareRequest,
  DirectorTargetRef,
  DirectorTimelineEntry,
  DirectorTimelineSnapshot,
} from "../shared/director.js";

export interface DirectorTargetOption {
  key: string;
  label: string;
  target: DirectorTargetRef;
  ready: boolean;
  reason?: string;
}

export class DirectorDraftStore {
  private readonly drafts = new Map<string, string>();

  get(recipientKey: string): string {
    return this.drafts.get(recipientKey) ?? "";
  }

  set(recipientKey: string, text: string): void {
    if (!text) {
      this.drafts.delete(recipientKey);
      return;
    }
    this.drafts.set(recipientKey, text);
  }

  clearSubmitted(recipientKey: string, submittedText: string): void {
    if (this.drafts.get(recipientKey) === submittedText) {
      this.drafts.delete(recipientKey);
    }
  }
}

export function insertDirectorVoiceText(
  input: Pick<HTMLTextAreaElement, "value" | "setRangeText" | "dispatchEvent">,
  drafts: DirectorDraftStore,
  recipientKey: string,
  text: string,
  start: number,
  end: number,
  invalidatePreparation: () => void,
): boolean {
  if (start < 0 || end < start || end > input.value.length ||
      input.value.length - (end - start) + text.length > 12_000) {
    return false;
  }
  input.setRangeText(text, start, end, "end");
  drafts.set(recipientKey, input.value);
  invalidatePreparation();
  const event = typeof InputEvent === "function" ? new InputEvent("input", {
    bubbles: true,
    inputType: "insertReplacementText",
    data: text,
  }) : new Event("input", { bubbles: true });
  input.dispatchEvent(event);
  return true;
}

export async function prepareDirectorComposerMessage(
  prepare: (request: DirectorSendPrepareRequest) => Promise<DirectorPreparedSend>,
  request: DirectorSendPrepareRequest,
): Promise<DirectorPreparedSend> {
  return prepare(request);
}

export function directorRetryDraft(
  entry: DirectorTimelineEntry,
  options: DirectorTargetOption[],
): { key: string; message: string } | null {
  const option = options.find((item) =>
    item.target.kind === entry.target.kind &&
    item.key === recipientDraftKey(entry.target));
  return option?.ready ? { key: option.key, message: entry.userMessage } : null;
}

export function directorProjectCandidateCurrent(
  candidate: { projectId: string; projectVersion: string },
  owner: DirectorOwner | undefined,
): boolean {
  return owner?.kind === "project" &&
    owner.id === candidate.projectId &&
    owner.ownerEpoch === `${candidate.projectId}:${candidate.projectVersion}`;
}

export function directorProjectActionBlocker(
  mode: DirectorExecutionMode | undefined,
  state: { dirty: boolean; conflict: boolean; metadataPending: boolean },
): string | null {
  if (mode === "plan") return "Plan is read-only.";
  if (mode === "autopilot") return "Autopilot applies in the owning Project.";
  if (state.dirty || state.conflict) return "Save or resolve Project changes.";
  if (state.metadataPending) return "Save chat state.";
  return null;
}

export function directorTimelineTerminalChanged(
  previous: DirectorTimelineSnapshot | null,
  next: DirectorTimelineSnapshot,
): boolean {
  return next.entries.some((entry) => {
    const earlier = previous?.entries.find((item) => item.requestId === entry.requestId);
    return ["completed", "failed", "interrupted"].includes(entry.status) &&
      earlier?.status !== entry.status;
  });
}

export interface DirectorCandidateRetirementState<TResult> {
  mutationComplete: boolean;
  result?: TResult;
}

export async function runDirectorCandidateAction<TResult, TRetirement>(
  state: DirectorCandidateRetirementState<TResult>,
  mutate: () => Promise<TResult>,
  install: (result: TResult) => void | Promise<void>,
  retire: () => Promise<TRetirement>,
): Promise<{ result: TResult; retirement: TRetirement }> {
  if (!state.mutationComplete) {
    state.result = await mutate();
    await install(state.result);
    state.mutationComplete = true;
  }
  const result = state.result!;
  const retirement = await retire();
  return { result, retirement };
}

export function directorCandidateMutationActionVisible(
  applyPending: boolean,
  discardPending: boolean,
): boolean {
  return !applyPending && !discardPending;
}

export async function applyDirectorProjectCandidate(
  candidate: DirectorTimelineEntry["projectCandidate"] & {},
  owner: DirectorOwner | undefined,
  api: {
    applyChatCandidate(candidateId: string): Promise<import("../shared/chat.js").ChatApplyResult>;
    applyChatBatchCandidate(candidateId: string): Promise<import("../shared/chat.js").ChatApplyResult>;
  },
): Promise<import("../shared/chat.js").ChatApplyResult> {
  if (!directorProjectCandidateCurrent(candidate, owner)) {
    throw new Error("The Project changed. Review the current proposal again.");
  }
  return "diff" in candidate
    ? api.applyChatCandidate(candidate.candidateId)
    : api.applyChatBatchCandidate(candidate.candidateId);
}

export async function authorizeDirectorA2UIAction(
  candidate: Extract<DirectorTimelineEntry["projectCandidate"], { a2uiSurface?: unknown }>,
  owner: DirectorOwner | undefined,
  api: {
    authorize(requestId: string, projectVersion: string, action: Exclude<
      import("../shared/a2ui.js").A2UIChatAction, "answerQuestion"
    >): Promise<{ projectId: string; editionId: string }>;
  },
  action: Exclude<import("../shared/a2ui.js").A2UIChatAction, "answerQuestion">,
): Promise<{ projectId: string; editionId: string }> {
  if (!directorProjectCandidateCurrent(candidate, owner) || !candidate.a2uiSurface) {
    throw new Error("The Project changed. Review the current proposal again.");
  }
  const authorization = await api.authorize(
    candidate.a2uiSurface.requestId,
    candidate.projectVersion,
    action,
  );
  if (authorization.projectId !== candidate.projectId ||
      authorization.editionId !== candidate.editionId) {
    throw new Error("The Project action approval belongs to another owner.");
  }
  return authorization;
}

export function recipientDraftKey(target: DirectorTargetRef | null): string {
  if (!target) return "director:unselected";
  if (target.kind === "project") {
    return target.taskId
      ? `project-child:${target.projectId}:${target.editionId}:${target.taskId}`
      : `project:${target.projectId}:${target.editionId}`;
  }
  return target.taskId
    ? `pack-child:${target.packId}:${target.taskId}`
    : `pack:${target.packId}:${target.lifecycle}:${target.version ?? "draft"}`;
}

export function buildDirectorTargetOptions(
  projection: DirectorProjection | null,
): DirectorTargetOption[] {
  if (!projection) return [];
  const options: DirectorTargetOption[] = [];
  for (const owner of projection.owners) {
    if (owner.kind === "project") {
      const editions = owner.editions?.length ? owner.editions : [];
      if (owner.lifecycle !== "open") {
        options.push({
          key: `project:${owner.id}:closed`,
          label: `${owner.label} (Closed)`,
          target: { kind: "project", projectId: owner.id, editionId: editions[0]?.id ?? "" },
          ready: false,
          reason: "Open this Project before sending a request.",
        });
        continue;
      }
      for (const edition of editions) {
        const target: DirectorTargetRef = {
          kind: "project",
          projectId: owner.id,
          editionId: edition.id,
        };
        const ready = owner.availability === "current" && owner.state !== "offline" && owner.state !== "unknown";
        options.push({
          key: recipientDraftKey(target),
          label: `${owner.label} · ${edition.name}`,
          target,
          ready,
          ...(ready ? {} : { reason: owner.agentBinding?.readinessReason ?? "Target is unavailable." }),
        });
      }
    } else {
      const target: DirectorTargetRef = {
        kind: "pack",
        packId: owner.id,
        lifecycle: owner.lifecycle === "accepted"
          ? "accepted"
          : owner.lifecycle === "intake"
            ? "intake"
            : "draft",
        ...(owner.packVersion ? { version: owner.packVersion } : {}),
        ...(typeof owner.draftRevision === "number" ? { draftRevision: owner.draftRevision } : {}),
      };
      const isAccepted = owner.lifecycle === "accepted";
      const isIntake = owner.lifecycle === "intake";
      const ready = !isAccepted && !isIntake &&
        owner.availability === "current" &&
        owner.state !== "offline" &&
        owner.state !== "unknown";
      options.push({
        key: recipientDraftKey(target),
        label: isAccepted ? `${owner.label} (Accepted v${owner.packVersion ?? "1"})` : `${owner.label} (Pack draft)`,
        target,
        ready,
        ...(isAccepted
          ? { reason: "Accepted Pack versions are read-only. Select or create a writable draft." }
          : isIntake
            ? { reason: "Open this Pack intake in Packs to continue its setup before sending from Director." }
          : !ready
            ? { reason: owner.agentBinding?.readinessReason ?? "Pack target is unavailable." }
            : {}),
      });
    }
  }
  return options;
}

export function directorTimelineStatusLabel(status: DirectorTimelineEntry["status"]): string {
  switch (status) {
    case "checking": return "Checking";
    case "queued": return "Queued";
    case "running": return "Running";
    case "needs-you": return "Needs you";
    case "needs-review": return "Needs review";
    case "completed": return "Done";
    case "failed": return "Failed";
    case "interrupted": return "Interrupted";
    case "not-sent": return "Not sent";
    default: return "Unknown";
  }
}

export function shouldSendOnComposerKeydown(
  event: {
    key: string;
    shiftKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    repeat: boolean;
    isComposing?: boolean;
    keyCode?: number;
  },
  isComposingState: boolean,
): "send" | "newline" | "ignore" {
  if (event.key !== "Enter") return "ignore";
  if (isComposingState || event.isComposing || event.keyCode === 229) return "ignore";
  if (event.repeat) return "ignore";
  if (event.ctrlKey || event.shiftKey) return "newline";
  if (event.metaKey || event.altKey) return "ignore";
  return "send";
}

export interface DirectorComposerControllerOptions {
  drafts: DirectorDraftStore;
  getProjection: () => DirectorProjection | null;
  getTimeline: () => DirectorTimelineSnapshot | null;
  getSelectedTargetKey: () => string | null;
  setSelectedTargetKey: (key: string | null) => void;
  getMode: () => DirectorExecutionMode;
  getModelId: () => string;
  getReasoningEffort: () => string | undefined;
  prepareSend: (request: {
    target: DirectorTargetRef;
    message: string;
    modelId: string;
    reasoningEffort?: string;
    mode: DirectorExecutionMode;
  }) => Promise<DirectorPreparedSend>;
  sendRequest: (request: { prepareId: string; expectedRequestId: string }) => Promise<{
    requestId: string;
    status: string;
    blockerMessage?: string;
  }>;
  removeQueueItem: (requestId: string) => Promise<void>;
  openOwner: (routeKey: string) => void;
  onStateChange: () => void;
}
