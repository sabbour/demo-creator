import type {
  DirectorExecutionMode,
  DirectorOwner,
  DirectorPreparedSend,
  DirectorProjection,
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
      const ready = !isAccepted &&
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
