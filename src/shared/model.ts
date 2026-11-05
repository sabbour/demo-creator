import type { ImageAnnotationBinding, ReferenceLinkMetadata } from "./reference-preview.js";

export const actionKinds = [
  "click",
  "type",
  "select",
  "scroll",
  "altTab",
  "zoom",
  "hover",
  "hold"
] as const;

export type ActionKind = (typeof actionKinds)[number];
export type ReferenceKind = "webPage" | "screenshot" | "figma" | "walkthroughVideo" | "document";
export type ReviewState = "draft" | "reviewed";

export interface PackComponentRef {
  packId: string;
  packVersion: string;
  componentId: string;
}

export interface PlannedAction {
  id: string;
  kind: ActionKind;
  summary: string;
  target?: string | undefined;
}

export interface Cue {
  id: string;
  narration: string;
  actions: PlannedAction[];
  componentRef?: PackComponentRef | undefined;
}

export interface Story {
  cues: Cue[];
}

export interface DemoReference {
  id: string;
  kind: ReferenceKind;
  uri: string;
  title?: string | undefined;
  notes?: string | undefined;
  byteLength?: number | undefined;
  sha256?: string | undefined;
  formatStatus?: "not-inspected" | undefined;
  preview?: ReferenceLinkMetadata | undefined;
  annotations?: ImageAnnotationBinding | undefined;
}

export interface Edition {
  schemaVersion: 1;
  id: string;
  name: string;
  referenceIds: string[];
  reviewState: ReviewState;
  story: Story;
  description?: string | undefined;
}

export interface DemoProject {
  schemaVersion: 1;
  id: string;
  name: string;
  description: string;
  references: DemoReference[];
  editions: Edition[];
  defaultEditionId?: string | undefined;
}
