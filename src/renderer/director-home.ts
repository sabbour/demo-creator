import type { DirectorOwner } from "../shared/director.js";

export type ClearedRecentOwner = Pick<DirectorOwner, "id" | "kind" | "lastUpdatedAt">;
const CLEARED_RECENT_KEY = "director-cleared-recent-owners";

export type WorkspaceStartupState = {
  directorLoading: boolean;
  directorLoadSucceeded: boolean;
  packDraftsLoading: boolean;
  packDraftsLoadSucceeded: boolean;
  iconsLoading: boolean;
  iconsLoadSucceeded: boolean;
  acceptedPacksLoading: boolean;
  acceptedPacksLoadSucceeded: boolean;
  recentProjectsLoading: boolean;
  recentProjectsInitialLoadComplete: boolean;
};

export function workspaceStartupStatus(state: WorkspaceStartupState): string {
  const pending =
    state.directorLoading && !state.directorLoadSucceeded ||
    state.packDraftsLoading && !state.packDraftsLoadSucceeded ||
    state.iconsLoading && !state.iconsLoadSucceeded ||
    state.acceptedPacksLoading && !state.acceptedPacksLoadSucceeded ||
    state.recentProjectsLoading && !state.recentProjectsInitialLoadComplete;
  return pending ? "Loading workspace…" : "";
}

export function readClearedRecentOwners(storage: Pick<Storage, "getItem">): ClearedRecentOwner[] {
  const saved: unknown = JSON.parse(storage.getItem(CLEARED_RECENT_KEY) ?? "[]");
  if (!Array.isArray(saved) || !saved.every((item: unknown) =>
    item !== null && typeof item === "object" &&
    "id" in item && typeof item.id === "string" &&
    "kind" in item && (item.kind === "project" || item.kind === "pack") &&
    "lastUpdatedAt" in item && typeof item.lastUpdatedAt === "string")) {
    throw new Error("Invalid recent session settings.");
  }
  return saved;
}

export function clearRecentOwners(
  storage: Pick<Storage, "setItem">,
  owners: readonly DirectorOwner[],
): ClearedRecentOwner[] {
  const cleared = owners.map(({ id, kind, lastUpdatedAt }) => ({ id, kind, lastUpdatedAt }));
  storage.setItem(CLEARED_RECENT_KEY, JSON.stringify(cleared));
  return cleared;
}

export function directorRecentOwners(
  owners: readonly DirectorOwner[],
  limit = 6,
  cleared: readonly ClearedRecentOwner[] = [],
): DirectorOwner[] {
  return [...owners]
    .filter((owner) => !cleared.some((item) =>
      item.id === owner.id && item.kind === owner.kind &&
      item.lastUpdatedAt === owner.lastUpdatedAt))
    .sort((left, right) =>
      (Date.parse(right.lastUpdatedAt) || 0) - (Date.parse(left.lastUpdatedAt) || 0))
    .slice(0, limit);
}
