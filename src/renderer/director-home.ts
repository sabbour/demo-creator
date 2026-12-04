import type {
  DirectorOwner,
  DirectorQuickStartCategory,
  DirectorQuickStartExample,
} from "../shared/director.js";

export type DirectorQuickStartUiExample = DirectorQuickStartExample & {
  label: string;
};

const labels: Record<DirectorQuickStartCategory, string> = {
  icons: "Icon Pack",
  website: "Website Pack",
  project: "Project",
};

export function directorQuickStartUiExamples(
  examples: readonly DirectorQuickStartExample[],
): DirectorQuickStartUiExample[] {
  return examples.map((example) => ({ ...example, label: labels[example.category] }));
}

export function directorQuickStartCategoriesComplete(
  examples: readonly DirectorQuickStartExample[],
): boolean {
  const categories = new Set(examples.map((example) => example.category));
  return categories.size === 3 && Object.keys(labels).every((category) =>
    categories.has(category as DirectorQuickStartCategory));
}

export function directorRecentOwners(
  owners: readonly DirectorOwner[],
  limit = 6,
): DirectorOwner[] {
  return [...owners]
    .sort((left, right) =>
      (Date.parse(right.lastUpdatedAt) || 0) - (Date.parse(left.lastUpdatedAt) || 0))
    .slice(0, limit);
}

export function directorNextQuickStartIndex(
  current: number,
  exampleCount: number,
): number {
  return exampleCount > 0 ? (current + 1) % exampleCount : 0;
}

export function directorQuickStartDraftDecision(
  draft: string,
): { insert: true } | { insert: false; message: string } {
  if (!draft.trim()) return { insert: true };
  return {
    insert: false,
    message: "The setup draft already contains text. It was kept unchanged.",
  };
}
