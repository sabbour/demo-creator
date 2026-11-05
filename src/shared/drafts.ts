import type { DemoProject, Edition, Story } from "./model.js";
import { validateProject, validateStory } from "./validation.js";

export interface DraftComparison {
  editionId: string;
  story: Story;
  fingerprint: string;
  sourceDescription: string;
}

export type DraftAcceptance =
  | { kind: "stale"; currentFingerprint: string }
  | { kind: "accepted"; project: DemoProject };

export function resetReviewState(edition: Edition): void {
  if (edition.reviewState === "reviewed") {
    edition.reviewState = "draft";
  }
}

export function planFingerprint(edition: Edition): string {
  return JSON.stringify({
    story: edition.story,
    referenceIds: edition.referenceIds,
    reviewState: edition.reviewState
  });
}

export function acceptCandidate(
  value: unknown,
  candidate: DraftComparison
): DraftAcceptance {
  const project = validateProject(value);
  const story = validateStory(candidate.story);
  if (project.description !== candidate.sourceDescription) {
    throw new Error("The project description changed. Generate a new draft before accepting it.");
  }
  const edition = project.editions.find((item) => item.id === candidate.editionId);
  if (!edition) {
    throw new Error("The selected edition no longer exists.");
  }

  const currentFingerprint = planFingerprint(edition);
  if (currentFingerprint !== candidate.fingerprint) {
    return { kind: "stale", currentFingerprint };
  }

  const next = structuredClone(project);
  const nextEdition = next.editions.find((item) => item.id === candidate.editionId);
  if (!nextEdition) {
    throw new Error("The selected edition no longer exists.");
  }
  nextEdition.story = story;
  nextEdition.reviewState = "draft";
  return { kind: "accepted", project: validateProject(next) };
}
