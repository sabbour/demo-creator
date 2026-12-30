import { z } from "zod";
import { packDependencyPinSchemaV1 } from "./packs.js";
import { prototypeInteractionManifestSchemaV1, prototypeStageSnapshotSchemaV1 } from "./prototype-stage.js";
import { storySchema } from "./validation.js";

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u);
const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const filePath = z.string()
  .max(240)
  .regex(/^(?:src|fixtures)\/[A-Za-z0-9._/-]+$/u)
  .refine((value) => !value.split("/").includes("..") && !value.endsWith("/"), "Unsafe Prototype path.");

export const prototypeFileSchemaV1 = z.strictObject({
  path: filePath,
  content: z.string().max(256_000),
});
export type PrototypeFileV1 = z.infer<typeof prototypeFileSchemaV1>;

export const prototypeStageArtifactsSchemaV1 = z.strictObject({
  previewHtml: z.string().min(1).max(2_000_000),
  previewHash: hash,
  manifest: prototypeInteractionManifestSchemaV1,
  manifestJson: z.string().min(1).max(256_000).optional(),
  manifestHash: hash,
});
export type PrototypeStageArtifactsV1 = z.infer<typeof prototypeStageArtifactsSchemaV1>;

export const prototypeVersionSchemaV1 = z.strictObject({
  id: id,
  revision: z.number().int().positive(),
  contentHash: hash,
  createdAt: z.string().datetime(),
  packPins: z.array(packDependencyPinSchemaV1).max(32),
  files: z.array(prototypeFileSchemaV1).max(128),
  reviewHash: hash.optional(),
  artifacts: prototypeStageArtifactsSchemaV1.optional(),
});
export type PrototypeVersionV1 = z.infer<typeof prototypeVersionSchemaV1>;

export const prototypeAppliedArtifactsSchemaV1 = z.strictObject({
  prototypeId: id,
  revision: z.number().int().positive(),
  contentHash: hash,
  stageId: hash,
  previewHtml: z.string().min(1).max(2_000_000),
  manifest: prototypeInteractionManifestSchemaV1,
});
export type PrototypeAppliedArtifactsV1 = z.infer<typeof prototypeAppliedArtifactsSchemaV1>;

export const prototypeStageReadinessSchemaV1 = z.strictObject({
  instanceId: id,
  contentHash: hash,
  snapshot: prototypeStageSnapshotSchemaV1,
  goalSnapshots: z.array(prototypeStageSnapshotSchemaV1).max(256).optional(),
});
export type PrototypeStageReadinessV1 = z.infer<typeof prototypeStageReadinessSchemaV1>;

export const prototypeCompositionSchemaV1 = z.strictObject({
  packId: z.string().min(1).max(255),
  composition: z.strictObject({
    patternId: z.string().min(1),
    profileId: z.string().min(1),
    regions: z.array(z.strictObject({
      regionId: z.string().min(1),
      componentIds: z.array(z.string().min(1)).max(128).optional(),
      componentPlacementIds: z.array(z.string().min(1)).max(128).optional(),
      fieldIds: z.array(z.string().min(1)).max(128).optional(),
      placements: z.array(z.strictObject({
        placementId: z.string().min(1),
        componentId: z.string().min(1),
        identityId: z.string().min(1).optional(),
      })).max(128).optional(),
    }).transform((region) => ({
      regionId: region.regionId,
      componentIds: region.componentIds ??
        (region.placements ?? []).map((placement) => placement.componentId),
    }))).max(128),
    gaps: z.array(z.strictObject({
      tokenId: z.string().min(1),
      value: z.number(),
    })).max(256),
    validation: z.strictObject({
      invalid: z.boolean().optional(),
      invalidObserved: z.boolean().optional(),
      recovered: z.boolean().optional(),
      fieldIds: z.array(z.string().min(1)).max(128).optional(),
      fieldPlacementIds: z.array(z.string().min(1)).max(128).optional(),
      errorMessage: z.string().max(4000).optional(),
    }).transform((validation) => ({
      invalid: validation.invalid ?? validation.invalidObserved ?? false,
      recovered: validation.recovered ?? false,
      ...(validation.fieldIds ?? validation.fieldPlacementIds
        ? { fieldIds: validation.fieldIds ?? validation.fieldPlacementIds }
        : {}),
      ...(validation.errorMessage !== undefined ? { errorMessage: validation.errorMessage } : {}),
    })).nullable(),
  }),
});

export const prototypeTaskSchemaV1 = z.strictObject({
  id: z.string().min(1),
  parentSessionId: z.string().min(1),
  requestId: z.string().uuid(),
  inputHash: hash,
  projectVersion: hash,
  prototypeRevision: z.number().int().positive(),
  startedAt: z.string().datetime(),
  status: z.enum(["running", "needs-input", "done", "failed", "interrupted"]),
  message: z.string().max(4000),
  error: z.string().max(8000).optional(),
  correction: z.strictObject({ sent: z.boolean(), problem: z.string().max(4000), outputHash: hash,
    observedRunning: z.boolean().optional(), idleRepeats: z.number().int().nonnegative().optional() }).optional(),
  goal: z.strictObject({ editionId: id, revision: hash, story: storySchema }).optional(),
});
export type PrototypeTaskV1 = z.infer<typeof prototypeTaskSchemaV1>;

export const prototypeCandidateSchemaV1 = z.strictObject({
  id: id,
  taskId: z.string().min(1),
  requestId: z.string().uuid(),
  inputHash: hash,
  contentHash: hash,
  projectVersion: hash,
  prototypeId: id,
  prototypeRevision: z.number().int().positive(),
  packPins: z.array(packDependencyPinSchemaV1).max(32),
  files: z.array(prototypeFileSchemaV1).min(1).max(128),
  manifest: prototypeInteractionManifestSchemaV1.optional(),
  manifestJson: z.string().min(1).max(256_000).optional(),
  previewHtml: z.string().min(1).max(2_000_000),
  compositions: z.array(prototypeCompositionSchemaV1).min(1).max(32).optional(),
  reviewHash: hash.optional(),
  stageReadiness: prototypeStageReadinessSchemaV1.optional(),
  checks: z.array(z.strictObject({
    id: z.string().min(1).max(80),
    status: z.enum(["passing", "failing"]),
    message: z.string().max(4000),
  })).max(32),
  createdAt: z.string().datetime(),
});
export type PrototypeCandidateV1 = z.infer<typeof prototypeCandidateSchemaV1>;

export const prototypeDraftSchemaV1 = z.strictObject({
  id: id,
  name: z.string().trim().min(1).max(120),
  scenario: z.string().trim().min(1).max(12_000),
  revision: z.number().int().positive(),
  packPins: z.array(packDependencyPinSchemaV1).max(32),
  referenceIds: z.array(z.string().min(1).max(255)).max(128),
  files: z.array(prototypeFileSchemaV1).max(128),
  versions: z.array(prototypeVersionSchemaV1).max(256),
  task: prototypeTaskSchemaV1.optional(),
  candidate: prototypeCandidateSchemaV1.optional(),
});
export type PrototypeDraftV1 = z.infer<typeof prototypeDraftSchemaV1>;

export const prototypeStateSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  projectId: id,
  prototypes: z.array(prototypeDraftSchemaV1).max(128),
});
export type PrototypeStateV1 = z.infer<typeof prototypeStateSchemaV1>;

export const prototypeIpcChannels = {
  load: "prototype:load",
  create: "prototype:create",
  start: "prototype:start",
  refresh: "prototype:refresh",
  apply: "prototype:apply",
  discard: "prototype:discard",
  edit: "prototype:edit",
  stop: "prototype:stop",
  applied: "prototype:applied",
  confirmStage: "prototype:confirm-stage",
  closeStage: "prototype:close-stage",
} as const;

export const prototypeCreateRequestSchemaV1 = z.strictObject({
  name: z.string().trim().min(1).max(120),
  scenario: z.string().trim().min(1).max(12_000),
  referenceIds: z.array(z.string().min(1).max(255)).max(128).optional(),
});

export const prototypeBuildGoalSchemaV1 = z.strictObject({
  editionId: id, revision: hash, story: storySchema,
});

export const prototypeStartRequestSchemaV1 = z.strictObject({
  message: z.string().trim().min(1).max(16_384),
  goal: prototypeBuildGoalSchemaV1.optional(),
});
export type PrototypeStartRequestV1 = z.infer<typeof prototypeStartRequestSchemaV1>;

export interface PrototypeApi {
  loadPrototypes(): Promise<PrototypeStateV1>;
  createPrototype(request: z.infer<typeof prototypeCreateRequestSchemaV1>): Promise<PrototypeStateV1>;
  startPrototype(prototypeId: string, message: string, goalEditionId?: string): Promise<PrototypeStateV1>;
  refreshPrototype(prototypeId: string): Promise<PrototypeStateV1>;
  applyPrototype(prototypeId: string, candidateId: string, candidateHash: string, instanceId?: string): Promise<PrototypeStateV1>;
  discardPrototype(prototypeId: string, candidateId: string): Promise<PrototypeStateV1>;
  editPrototype(
    prototypeId: string,
    expectedRevision: number,
    path: string,
    content: string,
  ): Promise<PrototypeStateV1>;
  stopPrototype(prototypeId: string): Promise<PrototypeStateV1>;
  loadAppliedPrototype(prototypeId: string, revision: number, contentHash: string): Promise<PrototypeAppliedArtifactsV1>;
  confirmPrototypeStage(prototypeId: string, candidateId: string, candidateHash: string,
    instanceId: string, snapshot: z.infer<typeof prototypeStageSnapshotSchemaV1>,
    goalSnapshots?: z.infer<typeof prototypeStageSnapshotSchemaV1>[]): Promise<PrototypeStateV1>;
  closePrototypeStage(prototypeId: string, candidateId: string, instanceId: string): Promise<void>;
}
