import type { DirectorOwner } from "../shared/director.js";

export function directorRecentOwners(
  owners: readonly DirectorOwner[],
  limit = 6,
): DirectorOwner[] {
  return [...owners]
    .sort((left, right) =>
      (Date.parse(right.lastUpdatedAt) || 0) - (Date.parse(left.lastUpdatedAt) || 0))
    .slice(0, limit);
}
