import type { ConversationRecord } from "./conversation.js";

export const directorIpcChannels = {
  load: "director:load",
  invalidated: "director:invalidated",
} as const;

export type DirectorOwnerKind = "project" | "pack";
export type DirectorWorkState =
  | "idle"
  | "needs-you"
  | "running"
  | "completed"
  | "interrupted"
  | "unknown"
  | "offline";
export type DirectorEvidenceAvailability = "current" | "unknown" | "offline";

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
  state: DirectorWorkState;
  lastUpdatedAt: string;
  routeKey: string;
  label?: string;
  description?: string;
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
  return !current || incoming.revision > current.revision ? incoming : current;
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
