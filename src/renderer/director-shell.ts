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
    case "interrupted": return "Interrupted";
    case "offline": return "Offline";
    case "unknown": return "Unknown";
    default: return "Idle";
  }
}

export function directorActiveWork(
  projection: DirectorProjection | null,
): Array<{
  state: "needs-you" | "running" | "completed" | "interrupted";
  rows: DirectorWorkRow[];
}> {
  const groups = ["needs-you", "running", "completed", "interrupted"] as const;
  return groups.map((state) => ({
    state,
    rows: (projection?.work ?? []).filter((row) => row.state === state),
  }));
}

export function directorOwnerForRow(
  projection: DirectorProjection | null,
  row: DirectorWorkRow,
): DirectorOwner | undefined {
  return projection?.owners.find((owner) => owner.id === row.ownerId);
}
