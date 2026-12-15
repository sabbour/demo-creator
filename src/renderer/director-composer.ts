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
import type { ConversationRecord } from "../shared/conversation.js";
import type {
  DirectorCreationKind,
  DirectorCreationPrepareResult,
  DirectorCreationProposal,
  DirectorCreationState,
} from "../shared/director-creation.js";
import type {
  DirectorWorkerAttempt,
  DirectorWorkerProposal,
  DirectorWorkerSnapshot,
} from "../shared/director-workers.js";
import type { DirectorDecisionRecord } from "../shared/director-decisions.js";
import {
  sanitizePackChatActivityText,
  type PackChatActivityViewState,
  PackChatActivityToolItem,
} from "../shared/pack-chat-activity.js";

export interface DirectorCreationPrepareRequest {
  message: string;
  modelId: string;
  mode?: "interactive" | "plan" | "autopilot";
  kind?: DirectorCreationKind;
  ownerSelected?: boolean;
  route?: "new-project" | "new-pack" | "owner" | "clarification" | "information";
  attemptId?: string;
  packReferences?: AcceptedPackReferenceValue[];
}

export interface AcceptedPackReferenceValue {
  packId: string;
  version: string;
  contentHash: string;
  name: string;
  kind: "icon-collection" | "component-pack";
  label?: string;
  summary?: string;
}

export interface DirectorPackReferenceMention extends AcceptedPackReferenceValue {
  label: string;
  start: number;
  end: number;
}

export interface DirectorPackDraftMention {
  kind: "pack-draft";
  packId: string;
  workspaceId: string;
  draftRevision: number;
  packKind?: "icons" | "components";
  name: string;
  label: string;
  start: number;
  end: number;
}

export type DirectorPackMention =
  | DirectorPackReferenceMention
  | DirectorPackDraftMention;

export function packDraftReferenceKey(
  reference: Pick<DirectorPackDraftMention, "workspaceId" | "draftRevision">,
): string {
  return `draft:${reference.workspaceId}:${reference.draftRevision}`;
}

export function packMentionKey(
  reference: Pick<DirectorPackMention, "kind" | "packId"> &
    Partial<Pick<DirectorPackReferenceMention, "version" | "contentHash">> &
    Partial<Pick<DirectorPackDraftMention, "workspaceId" | "draftRevision">>,
): string {
  return reference.kind === "pack-draft"
    ? packDraftReferenceKey(reference as DirectorPackDraftMention)
    : acceptedPackReferenceKey(reference as DirectorPackReferenceMention);
}

export function acceptedPackReferenceKey(
  reference: Pick<AcceptedPackReferenceValue, "packId" | "version" | "contentHash">,
): string {
  return `${reference.packId}@${reference.version}:${reference.contentHash}`;
}

export function acceptedPackReferenceLabel(
  reference: Pick<AcceptedPackReferenceValue, "packId" | "name" | "version">,
  references: readonly AcceptedPackReferenceValue[],
): string {
  const duplicate = references.filter((item) =>
    item.name === reference.name && item.version === reference.version).length > 1;
  return `${reference.name} ${reference.version}${duplicate ? ` (${reference.packId})` : ""}`;
}

export function acceptedPackKindLabel(
  kind: AcceptedPackReferenceValue["kind"],
): "Icon Pack" | "Component Pack" {
  return kind === "icon-collection" ? "Icon Pack" : "Component Pack";
}

export function acceptedPackItemLabel(
  reference: Pick<AcceptedPackReferenceValue, "kind"> & { itemCount?: number },
): string {
  const count = reference.itemCount ?? 0;
  return `${count.toLocaleString("en-US")} ${
    reference.kind === "icon-collection" ? "icons" : "components"
  }`;
}

export function reconcileDirectorPackReferenceMentions(
  previous: string,
  next: string,
  mentions: readonly DirectorPackReferenceMention[],
): DirectorPackReferenceMention[] {
  let prefix = 0;
  while (prefix < previous.length && prefix < next.length &&
      previous[prefix] === next[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < previous.length - prefix &&
      suffix < next.length - prefix &&
      previous[previous.length - suffix - 1] === next[next.length - suffix - 1]) {
    suffix += 1;
  }

  const oldEnd = previous.length - suffix;
  const shift = (next.length - suffix) - oldEnd;
  return mentions.flatMap((mention) => {
    if (oldEnd <= mention.start) {
      return [{ ...mention, start: mention.start + shift, end: mention.end + shift }];
    }
    if (prefix < mention.end && oldEnd > mention.start) return [];
    return [{ ...mention }];
  });
}

export function reconcileDirectorPackMentions(
  previous: string,
  next: string,
  mentions: readonly DirectorPackMention[],
): DirectorPackMention[] {
  return reconcileDirectorPackReferenceMentions(
    previous,
    next,
    mentions as DirectorPackReferenceMention[],
  );
}

export function removeDirectorPackReferenceMention(
  value: string,
  mention: DirectorPackReferenceMention,
  mentions: readonly DirectorPackReferenceMention[],
): { value: string; caret: number; mentions: DirectorPackReferenceMention[] } {
  const token = `@${mention.label}`;
  if (value.slice(mention.start, mention.end) !== token) {
    return {
      value,
      caret: Math.min(mention.start, value.length),
      mentions: mentions.filter((item) => item !== mention),
    };
  }

  const removeEnd = mention.end + (value[mention.end] === " " ? 1 : 0);
  const removedLength = removeEnd - mention.start;
  return {
    value: value.slice(0, mention.start) + value.slice(removeEnd),
    caret: mention.start,
    mentions: mentions.filter((item) => item !== mention).map((item) =>
      item.start >= removeEnd
        ? { ...item, start: item.start - removedLength, end: item.end - removedLength }
        : { ...item }),
  };
}

export function removeDirectorPackMention(
  value: string,
  mention: DirectorPackMention,
  mentions: readonly DirectorPackMention[],
): { value: string; caret: number; mentions: DirectorPackMention[] } {
  return removeDirectorPackReferenceMention(
    value,
    mention as DirectorPackReferenceMention,
    mentions as DirectorPackReferenceMention[],
  );
}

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

export function directorTimelineBrowserRow(
  projection: DirectorProjection | null,
  entry: DirectorTimelineEntry,
): import("../shared/director.js").DirectorWorkRow | null {
  return projection?.work.find((row) =>
    row.ownerId === entry.ownerId &&
    row.browserActivity?.ownerId === entry.ownerId) ?? null;
}

const DIRECTOR_ACTIVE_ENTRY_STATUSES: ReadonlySet<DirectorTimelineEntry["status"]> = new Set([
  "checking",
  "queued",
  "running",
  "needs-you",
  "unknown",
]);

// A cleared conversation hides finished requests from before the reset. Active
// requests, requests that wait for project approval, and requests that
// reported after the reset stay visible.
function directorEntryVisibleAfterReset(entry: DirectorTimelineEntry, resetAt: string): boolean {
  const reset = Date.parse(resetAt);
  return Date.parse(entry.createdAt) > reset ||
    Date.parse(entry.updatedAt) > reset ||
    DIRECTOR_ACTIVE_ENTRY_STATUSES.has(entry.status) ||
    Boolean(entry.projectCandidate);
}

export function directorVisibleTimelineEntries(
  entries: readonly DirectorTimelineEntry[],
  creation: DirectorCreationState | null,
  resetAt: string | null = null,
  projection: DirectorProjection | null = null,
  now = Date.now(),
): DirectorTimelineEntry[] {
  const current = resetAt
    ? entries.filter((entry) => {
      if (!directorEntryVisibleAfterReset(entry, resetAt)) return false;
      const coverage = projection?.coverage.find((item) => item.source === "packs");
      const packCoverageCurrent = coverage?.complete &&
        coverage.availability === "current" &&
        Date.parse(coverage.expiresAt) > now;
      const owner = projection?.owners.find((item) =>
        item.kind === "pack" && item.id === entry.ownerId);
      const ownerSettled = !owner || (
        owner.state !== "running" && owner.state !== "needs-you"
      );
      return !(entry.ownerKind === "pack" && entry.status === "unknown" &&
        packCoverageCurrent && ownerSettled && !entry.projectCandidate &&
        Date.parse(entry.updatedAt) <= Date.parse(resetAt) &&
        entry.assistantUpdates.length === 0);
    })
    : [...entries];
  if (!creation || creation.status === "created") return current;
  const creationMessages = new Set([
    creation.draft.trim(),
    creation.result?.nextAction?.requestText.trim() ?? "",
  ].filter(Boolean));
  return current.filter((entry) =>
    !creationMessages.has(entry.userMessage.trim()) ||
    !entry.startKey?.includes(creation.attemptId));
}

export interface DirectorCreationUserMessageItem {
  attemptId: string;
  createdAt: string;
  text: string;
  /** A Chief Director reply that no other card shows, such as an information answer. */
  reply?: string;
}

export interface DirectorSessionUserMessage {
  text: string;
  sentAt: string;
  reply?: string;
}

export const DIRECTOR_SESSION_MESSAGE_ID = "session";
const SESSION_MESSAGE_MATCH_MS = 60_000;

/**
 * Returns the messages sent in this app session that no stored record shows.
 * Examples are information answers, route choices, and requests that wait for Confirm Send.
 * A stored message with the same text from the same time or later replaces the session copy.
 */
export function directorSessionUserMessages(
  session: readonly DirectorSessionUserMessage[],
  shown: readonly { text: string; createdAt: string }[],
): DirectorCreationUserMessageItem[] {
  return session.filter((message) => {
    const text = message.text.trim();
    if (!text) return false;
    const sentAt = Date.parse(message.sentAt);
    return !shown.some((item) => item.text.trim() === text &&
      Date.parse(item.createdAt) >= sentAt - SESSION_MESSAGE_MATCH_MS);
  }).map((message) => ({
    attemptId: DIRECTOR_SESSION_MESSAGE_ID,
    createdAt: message.sentAt,
    text: message.text,
    ...(message.reply ? { reply: message.reply } : {}),
  }));
}

/**
 * Returns every user message that was sent to a creation attempt, oldest first.
 * A message that a visible timeline entry of the same attempt already shows is skipped.
 */
export function directorCreationUserMessages(
  attempts: readonly DirectorCreationState[],
  visibleEntries: readonly DirectorTimelineEntry[],
  fallbackSentAt: (attempt: DirectorCreationState) => string,
): DirectorCreationUserMessageItem[] {
  const items: DirectorCreationUserMessageItem[] = [];
  for (const attempt of attempts) {
    const shown = new Set(visibleEntries
      .filter((entry) => entry.startKey?.includes(attempt.attemptId))
      .map((entry) => entry.userMessage.trim()));
    const messages = attempt.messages?.length
      ? attempt.messages
      : [{ text: attempt.draft, sentAt: fallbackSentAt(attempt) }];
    for (const message of messages) {
      const text = message.text.trim();
      if (!text || shown.has(text)) continue;
      items.push({ attemptId: attempt.attemptId, createdAt: message.sentAt, text: message.text });
    }
  }
  return items.sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
}

export type DirectorChatTimelineItem =
  | { kind: "message"; createdAt: string; entry: DirectorTimelineEntry }
  | { kind: "creation-message"; createdAt: string; message: DirectorCreationUserMessageItem }
  | { kind: "decision"; createdAt: string; decision: DirectorDecisionRecord };

const directorChatItemOrder: Record<DirectorChatTimelineItem["kind"], number> = {
  "creation-message": 0,
  message: 1,
  decision: 2,
};

export function directorChatTimelineItems(
  entries: readonly DirectorTimelineEntry[],
  decisions: readonly DirectorDecisionRecord[],
  creationMessages: readonly DirectorCreationUserMessageItem[] = [],
  resetAt: string | null = null,
): DirectorChatTimelineItem[] {
  const visibleCreationMessages = resetAt
    ? creationMessages.filter((message) => Date.parse(message.createdAt) > Date.parse(resetAt))
    : creationMessages;
  const chronologicalDecisions = decisions
    .filter((decision) =>
      !resetAt ||
      Date.parse(decision.createdAt) > Date.parse(resetAt) ||
      decision.state === "pending" ||
      decision.state === "resolving")
    .map((decision, index) => ({ decision, index }))
    .sort((left, right) =>
      Date.parse(left.decision.createdAt) - Date.parse(right.decision.createdAt) ||
      right.index - left.index)
    .map(({ decision }) => decision);
  return [
    ...entries.map((entry): DirectorChatTimelineItem => ({
      kind: "message",
      createdAt: entry.createdAt,
      entry,
    })),
    ...visibleCreationMessages.map((message): DirectorChatTimelineItem => ({
      kind: "creation-message",
      createdAt: message.createdAt,
      message,
    })),
    ...chronologicalDecisions.map((decision): DirectorChatTimelineItem => ({
      kind: "decision",
      createdAt: decision.createdAt,
      decision,
    })),
  ].sort((left, right) => {
    const byCreated = Date.parse(left.createdAt) - Date.parse(right.createdAt);
    if (byCreated) return byCreated;
    return directorChatItemOrder[left.kind] - directorChatItemOrder[right.kind];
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

export function directorCreationKind(
    message: string,
  ): DirectorCreationKind | null {
    if (/\b(how|what|can you|help me)\b.*\b(create|make|new|set up)\b.*\b(project|pack)\b/iu.test(message)) {
      return null;
    }

    if (/\b(create|make|new|set up|start|build)\b.*\bproject\b/iu.test(message)) return "project";
    if (/\b(create|make|new|set up|start|build)\b.*\bpack\b/iu.test(message)) return "pack";
    if (/\bproject\b.*\b(create|make|set up|start)\b/iu.test(message)) return "project";
    if (/\bpack\b.*\b(create|make|set up|start)\b/iu.test(message)) return "pack";
    return null;
  }

export function directorCreationSentAt(
    state: DirectorCreationState,
    observed: Map<string, string>,
    now = new Date().toISOString(),
): string {
    const existing = observed.get(state.attemptId);
    if (existing) return existing;
    const sentAt = state.createdAt ?? now;
    observed.set(state.attemptId, sentAt);
    return sentAt;
}

export function directorCreationIsInformation(message: string): boolean {
  return /\b(how|what|where|when|why|can i)\b.*\b(create|make|set up|new)\b.*\b(project|pack)\b/iu.test(message) ||
    /\b(explain|tell me about)\b.*\b(create|project|pack)\b/iu.test(message);
}

export function stripDirectorPackMentionLabels(message: string): string {
  return message.replace(
    /@[A-Za-z0-9][^@\n]*?\b\d+\.\d+(?:\.\d+)?\b/gu,
    "",
  ).replace(/\s{2,}/gu, " ").trim();
}

function directorExplicitCreationMatch(message: string): DirectorCreationKind | null {
  const normalized = stripDirectorPackMentionLabels(message).toLocaleLowerCase();
  const projectDescription =
    "(?!existing\\b|old\\b)(?:[a-z0-9-]+\\s+){0,2}project\\b";
  const packDescription =
    "(?!existing\\b|old\\b)(?:[a-z0-9-]+\\s+){0,2}pack\\b";
  if (
    new RegExp(`\\b(create|make|set up|start|build)\\s+(a|an|another)?\\s*new\\s+${projectDescription}`, "iu").test(normalized) ||
    new RegExp(`\\bnew\\s+${projectDescription}`, "iu").test(normalized) ||
    new RegExp(`\\b(create|make|set up)\\s+(a|an|another)\\s+${projectDescription}`, "iu").test(normalized)
  ) return "project";
  if (
    new RegExp(`\\b(create|make|set up|start|build)\\s+(a|an|another)?\\s*new\\s+${packDescription}`, "iu").test(normalized) ||
    new RegExp(`\\bnew\\s+${packDescription}`, "iu").test(normalized) ||
    new RegExp(`\\b(create|make|set up)\\s+(a|an|another)\\s+${packDescription}`, "iu").test(normalized)
  ) return "pack";
  return null;
}

export function directorExplicitCreationKind(
  message: string,
): DirectorCreationKind | null {
  if (directorCreationIsInformation(message)) return null;
  if (directorRequestsExistingPack(message)) return null;
  return directorExplicitCreationMatch(message);
}

export function directorUsesCreationRoute(
    message: string,
    selectedTargetExists: boolean,
  ): boolean {
    if (directorRequestsExistingPack(message)) return false;
    return !selectedTargetExists ||
      directorExplicitCreationKind(message) !== null ||
      directorCreationIsInformation(message);
  }

export function directorRequestsExistingPack(message: string): boolean {
  const text = stripDirectorPackMentionLabels(message).toLocaleLowerCase("en-US");
  const referencesExisting = /\b(resume|continue|reopen|open|use)\b[\s\S]*\b(?:existing\s+)?pack\b/iu.test(text) ||
    /\bexisting\b[\s\S]*\bpack\b/iu.test(text);
  const forbidsCreation = /\b(?:do not|don't|dont|never)\s+(?:create|make|set up|start)\b[\s\S]*\bpack\b/iu.test(text);
  const explicitCreation = directorExplicitCreationMatch(text) !== null;
  if (explicitCreation && !forbidsCreation &&
      !/\bexisting\b[\s\S]*\bpack\b/iu.test(text)) {
    return false;
  }
  return referencesExisting || forbidsCreation;
}

export interface DirectorCreationControllerApi {
    load(): Promise<DirectorCreationState[]>;
    prepare(request: DirectorCreationPrepareRequest): Promise<DirectorCreationPrepareResult>;
    send(request: {
      requestId: string;
      attemptId?: string;
      packReferences?: AcceptedPackReferenceValue[];
    }): Promise<DirectorCreationState | {
      kind: "owner" | "clarification" | "information";
      message?: string;
    }>;
    edit(request: {
      attemptId: string;
      proposalRevision: number;
      proposal: DirectorCreationProposal;
      packReferences?: AcceptedPackReferenceValue[];
    }): Promise<DirectorCreationState>;
    confirm(request: {
      attemptId: string;
      proposalRevision: number;
      lifetimeId: string;
    }): Promise<DirectorCreationState>;
    stop(request: { attemptId: string }): Promise<DirectorCreationState>;
  }

export class DirectorCreationController {
    state: DirectorCreationState | null = null;
    prepared: DirectorCreationPrepareResult | null = null;
    error = "";
    pending = false;
    private confirmation: Promise<DirectorCreationState> | null = null;
    private sending: Promise<
      DirectorCreationState | { kind: string; message?: string }
    > | null = null;
    private preparedPackReferences: AcceptedPackReferenceValue[] = [];
    private sendGeneration = 0;
    private storedAttempts: DirectorCreationState[] = [];

    constructor(
      private readonly api: DirectorCreationControllerApi,
      private readonly openResult: (state: DirectorCreationState) => Promise<void>,
    ) {}

    clear(): void {
      this.state = null;
      this.prepared = null;
      this.error = "";
      this.preparedPackReferences = [];
      if (!this.sending && !this.confirmation) this.pending = false;
    }

    async restore(): Promise<void> {
      const attempts = await this.api.load();
      this.storedAttempts = attempts;
      this.state = [...attempts].reverse().find((attempt) =>
        attempt.status !== "created") ?? null;
    }

    /** All known creation attempts, with the active attempt in its newest form. */
    get attempts(): DirectorCreationState[] {
      const state = this.state;
      if (!state) return [...this.storedAttempts];
      const index = this.storedAttempts.findIndex((attempt) =>
        attempt.attemptId === state.attemptId);
      return index < 0
        ? [...this.storedAttempts, state]
        : this.storedAttempts.map((attempt, position) => position === index ? state : attempt);
    }

    async prepare(request: DirectorCreationPrepareRequest): Promise<DirectorCreationPrepareResult> {
      this.error = "";
      this.preparedPackReferences = request.packReferences?.map((reference) => ({ ...reference })) ?? [];
      const previous = this.state;
      const safeRequest = previous?.status === "created" &&
        request.attemptId === previous.attemptId
        ? (({ attemptId: _attemptId, ...fresh }) => fresh)(request)
        : request;
      const result = await this.api.prepare(safeRequest);
      this.prepared = result;
      if (result.kind === "setup" && this.state?.attemptId !== result.attemptId) {
        this.state = null;
      }
      return result;
    }

    adopt(state: DirectorCreationState): void {
      this.state = state;
      this.prepared = null;
      this.error = state.error ?? "";
    }

    async send(): Promise<DirectorCreationState | { kind: string; message?: string }> {
      if (this.sending) return this.sending;
      const prepared = this.prepared;
      if (!prepared || prepared.kind === "owner" ||
          prepared.kind === "clarification" || prepared.kind === "information") {
        throw new Error("Prepare the creation request before sending.");
      }
      const generation = ++this.sendGeneration;
      this.error = "";
      this.pending = true;
      this.sending = Promise.resolve().then(async () => {
        const result = await this.api.send({
          requestId: prepared.requestId,
          ...(prepared.kind === "setup" ? { attemptId: prepared.attemptId } : {}),
          ...(this.preparedPackReferences.length
            ? { packReferences: this.preparedPackReferences.map((reference) => ({ ...reference })) }
            : {}),
        });
        if (generation !== this.sendGeneration) return this.state ?? result;
        this.prepared = null;
        if ("attemptId" in result) this.state = result;
        return result;
      }).catch(async (error) => {
        if (generation !== this.sendGeneration) throw error;
        this.error = error instanceof Error ? error.message : "Setup failed.";
        const attemptId = prepared.kind === "setup" ? prepared.attemptId : null;
        if (attemptId) {
          try {
            this.state = (await this.api.load()).find((item) =>
              item.attemptId === attemptId) ?? this.state;
          } catch {}
        }
        throw error;
      }).finally(() => {
        if (generation === this.sendGeneration) {
          this.pending = false;
          this.sending = null;
        }
      });
      return this.sending;
    }

    async edit(
      proposal: DirectorCreationProposal,
      packReferences?: AcceptedPackReferenceValue[],
    ): Promise<DirectorCreationState> {
      if (!this.state) throw new Error("No creation attempt is available.");
      this.state = await this.api.edit({
        attemptId: this.state.attemptId,
        proposalRevision: this.state.proposalRevision,
        proposal,
        ...(packReferences?.length ? { packReferences } : {}),
      });
      this.error = "";
      this.prepared = null;
      return this.state;
    }

    async confirm(): Promise<DirectorCreationState> {
      if (this.confirmation) return this.confirmation;
      const state = this.state;
      if (!state) throw new Error("No creation attempt is available.");
      this.error = "";
      this.pending = true;
      this.confirmation = this.api.confirm({
        attemptId: state.attemptId,
        proposalRevision: state.proposalRevision,
        lifetimeId: state.lifetimeId,
      }).then(async (result) => {
        this.state = result;
        if (result.status === "created" && result.result) await this.openResult(result);
        return result;
      }).catch((error) => {
        this.error = error instanceof Error ? error.message : "Creation failed.";
        return this.refreshState(state.attemptId).then(() => {
          throw error;
        });
      }).finally(() => {
        this.pending = false;
        this.confirmation = null;
      });
      return this.confirmation;
    }

    async stop(): Promise<DirectorCreationState> {
      this.sendGeneration += 1;
      this.sending = null;
      this.pending = false;
      const attemptId = this.state?.attemptId ??
        (this.prepared?.kind === "setup" ? this.prepared.attemptId : null);
      if (!attemptId) throw new Error("No creation attempt is available.");
      this.state = await this.api.stop({ attemptId });
      this.prepared = null;
      this.error = "";
      return this.state;
    }

    private async refreshState(attemptId: string): Promise<void> {
      try {
        const attempts = await this.api.load();
        this.state = attempts.find((item) => item.attemptId === attemptId) ?? this.state;
      } catch {}
    }
  }

export interface DirectorWorkerChildContext {
  attempt: DirectorWorkerAttempt;
  proposal: DirectorWorkerProposal;
  approvals: DirectorWorkerSnapshot["approvals"];
}

export function directorWorkerChildContext(
  snapshot: DirectorWorkerSnapshot,
  conversation: ConversationRecord,
): DirectorWorkerChildContext | null {
  if (conversation.kind !== "agent-task" || !conversation.sessionId) return null;
  const attempts = snapshot.attempts
    .filter((attempt) =>
      attempt.sdkSessionId === conversation.sessionId &&
      attempt.ownerId === conversation.ownerId)
    .sort((left, right) =>
      right.attemptNumber - left.attemptNumber ||
      right.updatedAt.localeCompare(left.updatedAt));
  for (const attempt of attempts) {
    const proposal = snapshot.plans
      .find((plan) =>
        plan.id === attempt.planId && plan.revision === attempt.planRevision)
      ?.workers.find((worker) =>
        worker.workerId === attempt.workerId &&
        worker.ownerId === attempt.ownerId &&
        worker.ownerKind === conversation.ownerType);
    if (proposal) {
      return {
        attempt,
        proposal,
        approvals: snapshot.approvals.filter((approval) =>
          approval.attemptId === attempt.id && approval.state === "pending"),
      };
    }
  }
  return null;
}

export function directorWorkerAttemptContext(
  snapshot: DirectorWorkerSnapshot,
  attemptId: string,
): DirectorWorkerChildContext | null {
  const attempt = snapshot.attempts.find((item) => item.id === attemptId);
  if (!attempt) return null;
  const proposal = snapshot.plans
    .find((plan) =>
      plan.id === attempt.planId && plan.revision === attempt.planRevision)
    ?.workers.find((worker) =>
      worker.workerId === attempt.workerId && worker.ownerId === attempt.ownerId);
  return proposal ? {
    attempt,
    proposal,
    approvals: snapshot.approvals.filter((approval) =>
      approval.attemptId === attempt.id && approval.state === "pending"),
  } : null;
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
        ...(owner.lifecycle !== "accepted" ? { workspaceId: owner.id } : {}),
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

const directorActivityLabels = new Set(["Tool", "Progress", "Tool complete", "Skill"]);

function directorStatusReport(
  update: DirectorTimelineEntry["assistantUpdates"][number],
): boolean {
  return update.statusLabel === update.statusLabel.toLocaleLowerCase();
}

export function directorTimelineMessageUpdates(
  entry: DirectorTimelineEntry,
): DirectorTimelineEntry["assistantUpdates"] {
  return entry.assistantUpdates.filter((update) =>
    !directorActivityLabels.has(update.statusLabel) && !directorStatusReport(update));
}

export function directorChiefPackSummaryUpdates(
  entry: DirectorTimelineEntry,
): DirectorTimelineEntry["assistantUpdates"] {
  if (["completed", "failed", "interrupted"].includes(entry.status)) {
    const final = directorTimelineMessageUpdates(entry).at(-1);
    return final ? [final] : [];
  }
  const latestProgress = entry.assistantUpdates
    .filter(directorStatusReport)
    .at(-1);
  return latestProgress ? [latestProgress] : [];
}

export function directorTimelineActivityView(
  entry: DirectorTimelineEntry,
): PackChatActivityViewState | null {
  const tools: PackChatActivityToolItem[] = [];
  const skills: string[] = [];
  const reports = entry.assistantUpdates.filter(directorStatusReport);
  const latestReport = reports.at(-1);
  for (const update of entry.assistantUpdates) {
    if (update.statusLabel === "Tool") {
      const toolCallId = update.toolCallId ?? update.id;
      const existing = tools.find((tool) => tool.toolCallId === toolCallId);
      if (existing) {
        existing.label = update.message;
        if (update.executionContext) existing.executionContext = update.executionContext;
      } else {
        tools.push({
          toolCallId,
          label: update.message,
          status: "running",
          ...(update.executionContext ? { executionContext: update.executionContext } : {}),
        });
      }
    } else if (update.statusLabel === "Progress") {
      const active = update.toolCallId
        ? tools.find((tool) => tool.toolCallId === update.toolCallId && tool.status === "running")
        : [...tools].reverse().find((tool) => tool.status === "running");
      if (active) active.progressMessage = update.message;
      if (active && update.progressCompleted !== undefined) {
        active.progressCompleted = update.progressCompleted;
        if (update.progressTotal !== undefined) active.progressTotal = update.progressTotal;
        if (update.progressUnit) active.progressUnit = update.progressUnit;
      }
    } else if (update.statusLabel === "Tool complete") {
      const active = update.toolCallId
        ? tools.find((tool) => tool.toolCallId === update.toolCallId && tool.status === "running")
        : [...tools].reverse().find((tool) => tool.status === "running");
      if (active) {
        const failed = update.toolSuccess === false ||
          (typeof update.toolSuccess !== "boolean" && /\b(fail|error)\b/iu.test(update.message));
        active.status = failed ? "failed" : "complete";
        if (update.executionContext) active.executionContext = update.executionContext;
        if (failed) active.failureReason = update.message;
        delete active.progressMessage;
      }
    } else if (update.statusLabel === "Skill") {
      const skill = update.message.replace(/^Used\s+/u, "").trim();
      if (skill && !skills.includes(skill)) skills.push(skill);
    }
  }

  if (!tools.length && !skills.length && !entry.assistantUpdates.some(
    (update) => directorActivityLabels.has(update.statusLabel) || directorStatusReport(update),
  )) {
    return null;
  }

  const running = ["checking", "queued", "running"].includes(entry.status);
  const reportStatus = latestReport?.statusLabel;
  const reportedStatus: PackChatActivityViewState["status"] | undefined =
    ["done", "completed", "complete"].includes(reportStatus ?? "") ? "complete"
      : ["failed", "error"].includes(reportStatus ?? "") ? "error"
        : ["stopped", "cancelled", "interrupted"].includes(reportStatus ?? "") ? "stopped"
          : reportStatus === "running" ? "running"
            : undefined;
  const terminalFailure = entry.status === "completed" &&
    entry.assistantUpdates.some((update) =>
      update.statusLabel === "completed" &&
      /\b(failed|blocked|could not|couldn[’']t|wasn[’']t|not built|stopped before)\b/iu.test(update.message));
  const status: PackChatActivityViewState["status"] =
    entry.status === "failed" ? "error"
      : entry.status === "interrupted" ? "stopped"
        : terminalFailure ? "error"
      : reportedStatus ?? (running ? "running"
      : entry.status === "completed" ? "complete"
          : "stopped");
  const terminalToolStatus: PackChatActivityToolItem["status"] =
    status === "complete" ? "unknown"
      : status === "error" ? "failed"
        : "stopped";
  return {
    requestId: entry.requestId,
    agent: entry.ownerKind === "pack" ? "Pack" : "Demo",
    status,
    lastSequence: Math.max(0, ...entry.assistantUpdates.map((update) => update.revision)),
    ...(latestReport
      ? {
          intent: sanitizePackChatActivityText(latestReport.message) ?? latestReport.message,
          ...(latestReport.nextStep
            ? { nextStep: sanitizePackChatActivityText(latestReport.nextStep) ?? latestReport.nextStep }
            : {}),
        }
      : {}),
    ...(skills.length ? { skills } : {}),
    tools: tools.map((tool) =>
      tool.status === "running" && status !== "running"
        ? {
            toolCallId: tool.toolCallId,
            label: tool.label,
            status: terminalToolStatus,
            ...(tool.executionContext ? { executionContext: tool.executionContext } : {}),
          }
        : tool),
  };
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

/**
 * Shell-style recall of earlier sent messages in a chat composer.
 * The history is ordered oldest first. The unsent draft is kept and restored at the end.
 */
export class ComposerHistoryNavigator {
  private index: number | null = null;
  private draft = "";

  get recalling(): boolean {
    return this.index !== null;
  }

  up(history: readonly string[], current: string): string | null {
    if (!history.length) return null;
    if (this.index === null) {
      this.draft = current;
      this.index = history.length - 1;
    } else if (this.index > 0) {
      this.index -= 1;
    } else {
      return null;
    }
    return history[this.index] ?? null;
  }

  down(history: readonly string[]): string | null {
    if (this.index === null) return null;
    if (this.index < history.length - 1) {
      this.index += 1;
      return history[this.index] ?? null;
    }
    const draft = this.draft;
    this.reset();
    return draft;
  }

  reset(): void {
    this.index = null;
    this.draft = "";
  }
}

export function composerHistoryEntries(messages: readonly string[]): string[] {
  const history: string[] = [];
  for (const message of messages) {
    const text = message.trim();
    if (text && history[history.length - 1] !== text) history.push(text);
  }
  return history;
}

export function composerHistoryDirection(
  event: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "isComposing">,
  value: string,
  selectionStart: number,
  selectionEnd: number,
  blocked: boolean,
): "up" | "down" | null {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return null;
  if (blocked || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
    return null;
  }
  if (selectionStart !== selectionEnd) return null;
  if (event.key === "ArrowUp") {
    return value.slice(0, selectionStart).includes("\n") ? null : "up";
  }
  return value.slice(selectionEnd).includes("\n") ? null : "down";
}
