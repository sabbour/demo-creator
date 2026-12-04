import type {
  DirectorOwner,
  DirectorProjection,
  DirectorWorkRow,
  DirectorWorkState,
} from "../shared/director.js";

export type DirectorDestination =
  | "chief-director"
  | "decision-inbox"
  | "task-board"
  | "active-work"
  | "hierarchy";

export const directorNavigation = [
  { id: "chief-director", label: "Chief Director", icon: "director" },
  { id: "decision-inbox", label: "Decision inbox", icon: "inbox" },
  { id: "task-board", label: "Task board", icon: "board" },
  { id: "active-work", label: "Active work", icon: "activity" },
  { id: "hierarchy", label: "Hierarchy", icon: "tree" },
] as const satisfies ReadonlyArray<{
  id: DirectorDestination;
  label: string;
  icon: string;
}>;

export function directorStateLabel(state: DirectorWorkState): string {
  switch (state) {
    case "needs-you": return "Needs you";
    case "running": return "Running";
    case "completed": return "Done";
    case "failed": return "Failed";
    case "interrupted": return "Interrupted";
    case "offline": return "Offline";
    case "unknown": return "Unknown";
    default: return "Idle";
  }
}

export function directorOwnerId(ownerId: string): string {
  return ownerId.replace(/^(?:pack|intake):/iu, "");
}

export function directorOwnerDisplayLabel(
  owner: Pick<DirectorOwner, "id" | "kind" | "label">,
  knownPackName?: string,
): string {
  const ownerId = directorOwnerId(owner.id);
  const rawLabel = (value: string): boolean => {
    const normalized = directorOwnerId(value).replace(/^Pack\s+/iu, "");
    return normalized === ownerId ||
      normalized.endsWith(ownerId) ||
      /^(?:icon-)?workspace-[0-9a-z-]+$/iu.test(normalized);
  };
  for (const candidate of [knownPackName?.trim(), owner.label.trim()]) {
    if (candidate && !rawLabel(candidate)) return candidate;
  }
  return owner.kind === "pack" ? "Pack" : "Project";
}

export function directorOwnerMatches(
  owner: Pick<DirectorOwner, "id" | "kind">,
  reference: Pick<DirectorOwner, "id" | "kind">,
): boolean {
  return owner.kind === reference.kind &&
    directorOwnerId(owner.id) === directorOwnerId(reference.id);
}

export function directorActiveWork(
  projection: DirectorProjection | null,
): Array<{
  state: "needs-you" | "running" | "failed" | "completed" | "interrupted";
  rows: DirectorWorkRow[];
}> {
  const groups = ["needs-you", "running", "failed", "completed", "interrupted"] as const;
  return groups.flatMap((state) => {
    const rows = (projection?.work ?? []).filter((row) => row.state === state);
    return state === "failed" && rows.length === 0 ? [] : [{ state, rows }];
  });
}

export function directorOwnerForRow(
  projection: DirectorProjection | null,
  row: DirectorWorkRow,
): DirectorOwner | undefined {
  return projection?.owners.find((owner) => owner.id === row.ownerId);
}

export function directorRowCanPreserveBrowser(
  row: DirectorWorkRow,
  owner: DirectorOwner | undefined,
  sharing: boolean,
  browserId: string | null | undefined,
): boolean {
  return Boolean(
    sharing &&
    owner?.kind === "pack" &&
    row.browserActivity &&
    row.browserActivity.ownerId === owner.id &&
    row.browserActivity.browserId === browserId,
  );
}
