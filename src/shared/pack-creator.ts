import { z } from "zod";
import {
  packIdSchema, packTextSchema, packRevisionSchema, packHashSchema, packFindingSchemaV1,
  packEvidenceReceiptSchemaV1, packCompatibilitySchemaV1, packCandidateOutputSchemaV1,
  packBuildResultSchemaV1, packRuntimeProfileSchemaV1, packLimitsV1, packRightsReviewSchemaV1,
} from "./packs.js";
import { packPreviewStateSchemaV1 } from "./pack-runtime.js";

export const packBriefSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1), request: packTextSchema,
  product: z.strictObject({ productId: packIdSchema, name: packTextSchema }),
  surfaces: z.array(z.strictObject({ surfaceId: packIdSchema, description: packTextSchema })).min(1).max(64),
  tasks: z.array(z.strictObject({ taskId: packIdSchema, surfaceId: packIdSchema, description: packTextSchema })).max(128),
  sourceIds: z.array(packIdSchema).max(128), requestedCompatibility: packCompatibilitySchemaV1,
});
export type PackBriefV1 = z.infer<typeof packBriefSchemaV1>;
export const packWorkspaceIntakeSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  productName: packTextSchema,
  surfaces: z.array(packTextSchema).min(1).max(64),
  references: z.array(z.string().max(8192)).max(128),
  advanced: z.strictObject({
    request: z.string().max(4096).optional(),
    width: z.number().int().min(320).max(7680),
    height: z.number().int().min(200).max(4320),
    theme: z.enum(["light", "dark"]),
  }).optional(),
});
export type PackWorkspaceIntakeV1 = z.infer<typeof packWorkspaceIntakeSchemaV1>;
export const packPlanSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1), requestId: packIdSchema,
  steps: z.array(z.strictObject({
    stepId: packIdSchema, surfaceId: packIdSchema, description: packTextSchema,
    evidenceIds: z.array(packIdSchema).max(128),
    status: z.enum(["planned", "running", "completed", "blocked", "cancelled"]),
  })).min(1).max(128),
});
export type PackPlanV1 = z.infer<typeof packPlanSchemaV1>;
export const packCreatorWorkflowOutputSchemaV1 = z.discriminatedUnion("kind", [
  z.strictObject({ schemaVersion: z.literal(1), kind: z.literal("plan"), plan: packPlanSchemaV1 }),
  z.strictObject({ schemaVersion: z.literal(1), kind: z.literal("candidate"), candidate: packCandidateOutputSchemaV1 }),
  z.strictObject({
    schemaVersion: z.literal(1), kind: z.enum(["needs-evidence", "unsupported", "blocked"]),
    findings: z.array(packFindingSchemaV1).min(1).max(packLimitsV1.diagnostics),
  }),
]);
export type PackCreatorWorkflowOutputV1 = z.infer<typeof packCreatorWorkflowOutputSchemaV1>;
export const packWorkspaceBindingSchemaV1 = z.strictObject({
  workspaceId: packIdSchema, expectedWorkspaceRevision: packRevisionSchema,
  requestId: packIdSchema.nullable(), candidateId: packIdSchema.nullable(),
  expectedCandidateRevision: packRevisionSchema.nullable(), candidateHash: packHashSchema.nullable(),
  browserEpoch: packRevisionSchema.nullable(),
});
export type PackWorkspaceBindingV1 = z.infer<typeof packWorkspaceBindingSchemaV1>;
export const packSaveAcknowledgementSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  workspaceId: packIdSchema,
  workspaceRevision: packRevisionSchema,
  candidateId: packIdSchema.nullable(),
  candidateRevision: packRevisionSchema.nullable(),
  candidateHash: packHashSchema.nullable(),
});
export type PackSaveAcknowledgementV1 = z.infer<typeof packSaveAcknowledgementSchemaV1>;
export const packCreationTaskSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  taskId: packIdSchema,
  sequence: packRevisionSchema,
  binding: packWorkspaceBindingSchemaV1,
  status: z.enum(["running", "paused", "completed", "stopped", "failed"]),
  stage: z.enum([
    "saving-brief", "preparing-send", "send-review", "generating",
    "candidate-review", "saving-candidate", "building", "previewing",
    "preparing-icons", "checking-icons", "review",
  ]),
  pauseReason: z.enum([
    "evidence", "send-review", "candidate-review", "preview-review", "capability", "author-input", "save",
  ]).nullable(),
  message: packTextSchema,
  lastSaved: packSaveAcknowledgementSchemaV1.nullable(),
});
export type PackCreationTaskV1 = z.infer<typeof packCreationTaskSchemaV1>;
export const packBrowserAcknowledgementSchemaV1 = z.strictObject({
  ownerId: packIdSchema, workspaceId: packIdSchema, workspaceRevision: packRevisionSchema,
  requestId: packIdSchema, lifecycleGeneration: packRevisionSchema, epoch: packRevisionSchema,
  status: z.enum(["available", "takeover", "returned", "unavailable", "closed"]),
});
export const packSendReviewSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1), binding: packWorkspaceBindingSchemaV1,
  briefHash: packHashSchema,
  evidence: z.array(z.strictObject({ evidenceId: packIdSchema, sha256: packHashSchema, purpose: z.literal("model-context") })).max(128),
  modelId: packIdSchema,
});
export type PackSendReviewV1 = z.infer<typeof packSendReviewSchemaV1>;
export const packCreatorToolRequestSchemaV1 = z.discriminatedUnion("kind", [
  z.strictObject({
    schemaVersion: z.literal(1), kind: z.literal("read-selected-evidence"),
    binding: packWorkspaceBindingSchemaV1, evidenceId: packIdSchema,
  }),
  z.strictObject({
    schemaVersion: z.literal(1), kind: z.literal("request-browser-observation"),
    binding: packWorkspaceBindingSchemaV1, surfaceId: packIdSchema,
    sourceId: packIdSchema, representation: z.enum(["screenshot", "dom", "styles", "icon"]),
  }),
]);
export type PackCreatorToolRequestV1 = z.infer<typeof packCreatorToolRequestSchemaV1>;
const commandEnvelope = { schemaVersion: z.literal(1), binding: packWorkspaceBindingSchemaV1 };
export const packCreatorCommandSchemaV1 = z.discriminatedUnion("kind", [
  z.strictObject({ ...commandEnvelope, kind: z.literal("update-brief"), brief: packBriefSchemaV1 }),
  z.strictObject({ ...commandEnvelope, kind: z.literal("replace-source"), candidate: packCandidateOutputSchemaV1 }),
  z.strictObject({ ...commandEnvelope, kind: z.literal("review-send"), review: packSendReviewSchemaV1 }),
  z.strictObject({ ...commandEnvelope, kind: z.literal("review-pack-rights"), review: packRightsReviewSchemaV1 }),
  z.strictObject({ ...commandEnvelope, kind: z.literal("validate-candidate") }),
  z.strictObject({ ...commandEnvelope, kind: z.literal("build") }),
  z.strictObject({ ...commandEnvelope, kind: z.literal("save-draft") }),
  z.strictObject({
    ...commandEnvelope, kind: z.literal("open-preview"), componentId: packIdSchema, profileId: packIdSchema,
  }),
  z.strictObject({ ...commandEnvelope, kind: z.literal("close-preview") }),
  z.strictObject({ ...commandEnvelope, kind: z.literal("cancel") }),
  z.strictObject({ ...commandEnvelope, kind: z.literal("accept-library"), packageContentHash: packHashSchema }),
]);
export type PackCreatorCommandV1 = z.infer<typeof packCreatorCommandSchemaV1>;
export const packWorkspaceSnapshotSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1), workspaceId: packIdSchema, revision: packRevisionSchema,
  request: z.strictObject({
    requestId: packIdSchema, sessionId: packIdSchema.nullable(), modelId: packIdSchema,
    status: z.enum(["idle", "planning", "generating", "completed", "blocked", "failed", "cancelled"]),
  }).nullable(),
  brief: packBriefSchemaV1, selectedEvidence: z.array(packEvidenceReceiptSchemaV1).max(128),
  plan: packPlanSchemaV1.nullable(),
  progress: z.array(z.strictObject({
    sequence: packRevisionSchema, requestId: packIdSchema, stepId: packIdSchema.nullable(),
    status: z.enum(["started", "completed", "blocked", "failed", "cancelled"]), message: packTextSchema,
  })).max(256),
  candidate: z.strictObject({
    candidateId: packIdSchema, revision: packRevisionSchema, contentHash: packHashSchema,
    output: packCandidateOutputSchemaV1,
  }).nullable(),
  runtime: packRuntimeProfileSchemaV1,
  build: packBuildResultSchemaV1.nullable(),
  preview: packPreviewStateSchemaV1,
  findings: z.array(packFindingSchemaV1).max(packLimitsV1.diagnostics),
  browser: packBrowserAcknowledgementSchemaV1.nullable(),
  creationTask: packCreationTaskSchemaV1.nullable().optional(),
});
export type PackWorkspaceSnapshotV1 = z.infer<typeof packWorkspaceSnapshotSchemaV1>;
