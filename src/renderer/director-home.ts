import type { DirectorOwner } from "../shared/director.js";

export type ClearedRecentOwner = Pick<DirectorOwner, "id" | "kind" | "lastUpdatedAt">;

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
