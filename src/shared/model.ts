import type { ImageAnnotationBinding, ReferenceLinkMetadata } from "./reference-preview.js";
import type { PackDependencyPinV1 } from "./packs.js";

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

export type ProjectPackDependency = PackDependencyPinV1;

export interface PrototypeVersionRef {
  projectId: string;
  prototypeId: string;
  revision: number;
  contentHash: string;
}

export type PrototypeInteractionInput =
  | null | boolean | number | string | PrototypeInteractionInput[] | { [key: string]: PrototypeInteractionInput };

export interface PrototypeInteraction {
  interactionId: string;
  input?: PrototypeInteractionInput | undefined;
}

export interface PlannedAction {
  id: string;
  kind: ActionKind;
  summary: string;
  target?: string | undefined;
  prototypeInteraction?: PrototypeInteraction | undefined;
}

export interface Cue {
  id: string;
  narration: string;
  actions: PlannedAction[];
  componentRef?: PackComponentRef | undefined;
  prototypeScreenId?: string | undefined;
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
  prototypeVersionRef?: PrototypeVersionRef | undefined;
}

interface DemoProjectBase {
  id: string;
  name: string;
  description: string;
  references: DemoReference[];
  editions: Edition[];
  defaultEditionId?: string | undefined;
}

export type DemoProject = DemoProjectBase & (
  | { schemaVersion: 1; packDependencies?: undefined }
  | { schemaVersion: 3; packDependencies: ProjectPackDependency[] }
);
