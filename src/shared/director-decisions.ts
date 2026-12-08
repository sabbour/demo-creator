export const directorDecisionIpcChannels = {
  list: "director:decisions:list",
  resolve: "director:decisions:resolve",
  clearSettled: "director:decisions:clear-settled",
  changed: "director:decisions:changed",
} as const;

export type DirectorDecisionSourceKind =
  | "pack-choice"
  | "browser-approval"
  | "project-question"
  | "worker-approval";

export type DirectorDecisionState =
  | "pending"
  | "resolving"
  | "answered"
  | "stale"
  | "timed-out"
  | "cancelled"
  | "failed";

export interface DirectorDecisionAction {
  id: string;
  label: string;
  description?: string;
  tone?: "positive" | "negative" | "neutral";
  requiresConfirmation?: boolean;
}

export interface DirectorDecisionOwner {
  id: string;
  kind: "project" | "pack";
  label: string;
  routeKey: string;
  taskId?: string | null;
}

export interface DirectorDecisionRecord {
  id: string;
  sourceKind: DirectorDecisionSourceKind;
  sourceId: string;
  owner: DirectorDecisionOwner;
  question: string;
  reason: string;
  actions: DirectorDecisionAction[];
  state: DirectorDecisionState;
  revision: number;
  createdAt: string;
  updatedAt: string;
  actionable: boolean;
  redactedOutcome?: string;
  selectedActionId?: string;
  originScopeKey?: string;
  errorMessage?: string;
}

export interface DirectorDecisionListResult {
  decisions: DirectorDecisionRecord[];
  historyError?: string;
}

export interface DirectorDecisionResolveRequest {
  decisionId: string;
  sourceKind: DirectorDecisionSourceKind;
  sourceId: string;
  ownerId: string;
  expectedRevision: number;
  actionId: string;
}

export interface DirectorDecisionResolveResult {
  decision: DirectorDecisionRecord;
  accepted: boolean;
  error?: string;
  historyWriteFailed?: boolean;
}

export function isDirectorDecisionPending(
  record: Pick<DirectorDecisionRecord, "state" | "actionable" | "actions">,
): boolean {
  return record.state === "pending" && record.actionable && record.actions.length > 0;
}

export function directorDecisionStateLabel(state: DirectorDecisionState): string {
  switch (state) {
    case "pending":
      return "Needs you";
    case "resolving":
      return "Resolving…";
    case "answered":
      return "Answered";
    case "stale":
      return "Stale";
    case "timed-out":
      return "Timed out";
    case "cancelled":
      return "Cancelled";
    case "failed":
      return "Failed";
  }
}
