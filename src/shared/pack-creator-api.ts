import { z } from "zod";
import {
  packBriefSchemaV1,
  packCreationTaskSchemaV1,
  packSendReviewSchemaV1,
  packWorkspaceBindingSchemaV1,
  type PackCreationTaskV1,
} from "./pack-creator.js";
import {
  packEvidenceProvenanceSchemaV1,
  packEvidenceReceiptSchemaV1,
  packHashSchema,
  packIdSchema,
  packLimitsV1,
  packLibraryRecordSchemaV1,
  packTextSchema,
  packVersionSchema,
  type PackEvidenceReceiptV1,
} from "./packs.js";
export * from "./pack-usability.js";

export const packEvidenceSuitabilitySchemaV1 = z.strictObject({
  establishes: z.array(packTextSchema).max(8),
  limitations: z.array(packTextSchema).max(8),
});
export type PackEvidenceSuitabilityV1 = z.infer<typeof packEvidenceSuitabilitySchemaV1>;

export const packEvidenceReviewItemSchemaV1 = z.strictObject({
  receipt: packEvidenceReceiptSchemaV1,
  selected: z.boolean(),
  modelEligible: z.boolean(),
  blockers: z.array(packTextSchema).max(8),
  suitability: packEvidenceSuitabilitySchemaV1,
});
export type PackEvidenceReviewItemV1 = z.infer<typeof packEvidenceReviewItemSchemaV1>;

export const packEvidenceDisclosureSchemaV1 = z.strictObject({
  evidenceId: packIdSchema,
  representation: packEvidenceReceiptSchemaV1.shape.representation,
  includedForSend: z.boolean(),
  sentAs: z.enum(["user-message", "attachment", "not-sent"]),
  attachmentName: z.string().max(256).nullable(),
  modelEligible: z.boolean(),
  blockers: z.array(packTextSchema).max(8),
  mimeType: z.string().min(1).max(128),
  byteCount: z.number().int().nonnegative().max(32 * 1024 * 1024),
  sha256: packHashSchema,
  contentBase64: z.string().max(44_739_244),
  suitability: packEvidenceSuitabilitySchemaV1,
});
export type PackEvidenceDisclosureV1 = z.infer<typeof packEvidenceDisclosureSchemaV1>;

export const packSendDisclosureSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  binding: packWorkspaceBindingSchemaV1,
  briefHash: packHashSchema,
  modelId: packIdSchema,
  selectedEvidenceIds: z.array(packIdSchema).max(packLimitsV1.modelEvidence),
  instructions: z.string().min(1).max(8192),
  responseSchema: z.record(z.string(), z.unknown()),
  prompt: z.string().max(8 * 1024 * 1024),
  evidence: z.array(packEvidenceDisclosureSchemaV1).max(packLimitsV1.modelEvidence),
  approval: packSendReviewSchemaV1,
  canSend: z.boolean(),
  blockers: z.array(packTextSchema).max(128),
});
export type PackSendDisclosureV1 = z.infer<typeof packSendDisclosureSchemaV1>;

export const packCreationTaskStartResultSchemaV1 = z.strictObject({
  task: packCreationTaskSchemaV1,
  disclosure: packSendDisclosureSchemaV1.nullable(),
});
export type PackCreationTaskStartResultV1 = z.infer<typeof packCreationTaskStartResultSchemaV1>;

export const packWorkspaceListItemSchemaV1 = z.strictObject({
  kind: z.literal("draft"),
  workspaceId: packIdSchema,
  revision: z.number().int().nonnegative(),
  name: packTextSchema,
  brief: packBriefSchemaV1,
  packId: packIdSchema.nullable().optional(),
  candidate: z.strictObject({
    candidateId: packIdSchema,
    revision: z.number().int().nonnegative(),
    contentHash: packHashSchema,
    name: packTextSchema,
    version: packVersionSchema,
  }).nullable(),
}).or(z.strictObject({
  kind: z.literal("intake"),
  workspaceId: packIdSchema,
  intakeId: packIdSchema,
  revision: z.number().int().nonnegative(),
  intakeKind: z.enum(["components", "icons"]),
  name: packTextSchema,
})).or(z.strictObject({
  kind: z.literal("invalid"),
  workspaceId: z.string().min(1).max(255),
  name: z.string().max(4096).nullable(),
  diagnostic: packTextSchema,
}));
export type PackWorkspaceListItemV1 = z.infer<typeof packWorkspaceListItemSchemaV1>;

export const packLibraryAcceptancePreviewSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  binding: packWorkspaceBindingSchemaV1,
  candidate: z.strictObject({
    candidateId: packIdSchema,
    revision: z.number().int().nonnegative(),
    contentHash: packHashSchema,
  }).nullable(),
  packageContentHash: packHashSchema.nullable(),
  canAccept: z.boolean(),
  blockers: z.array(packTextSchema).max(16),
});
export type PackLibraryAcceptancePreviewV1 = z.infer<typeof packLibraryAcceptancePreviewSchemaV1>;

export const packDependencyChoiceSchemaV1 = z.strictObject({
  packId: packIdSchema,
  version: packVersionSchema,
  contentHash: packHashSchema,
  name: packTextSchema,
  iconCount: z.number().int().nonnegative(),
});
export type PackDependencyChoiceV1 = z.infer<typeof packDependencyChoiceSchemaV1>;

export interface AcceptedPackReferenceChoiceV1 {
  packId: string;
  version: string;
  contentHash: string;
  name: string;
  kind: "icon-collection" | "component-pack";
  itemCount: number;
}

export const acceptedPackBrowserItemSchemaV1 = z.strictObject({
  record: packLibraryRecordSchemaV1,
  name: packTextSchema,
  product: z.strictObject({
    productId: packIdSchema,
    name: packTextSchema,
  }),
  components: z.array(z.strictObject({
    componentId: packIdSchema,
    name: packTextSchema,
  })).min(1).max(64),
});
export type AcceptedPackBrowserItemV1 = z.infer<typeof acceptedPackBrowserItemSchemaV1>;

export const packEvidenceSelectionSchemaV1 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  evidenceIds: z.array(packIdSchema).max(packLimitsV1.evidence),
}).refine((value) => new Set(value.evidenceIds).size === value.evidenceIds.length, {
  message: "Evidence IDs must be unique.",
  path: ["evidenceIds"],
});
export type PackEvidenceSelectionV1 = z.infer<typeof packEvidenceSelectionSchemaV1>;

export const packBrowserCapturePreviewSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  binding: packWorkspaceBindingSchemaV1,
  captureId: packIdSchema,
  referenceId: packIdSchema,
  surfaceId: packIdSchema,
  targetId: packIdSchema.optional(),
  profileId: packIdSchema,
  stateDescription: packTextSchema,
  sha256: packHashSchema,
  capturedAt: z.iso.datetime({ offset: true }),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  provenance: packEvidenceProvenanceSchemaV1,
  bytes: z.custom<Uint8Array>((value) =>
    value instanceof Uint8Array && value.byteLength > 0 && value.byteLength <= 8 * 1024 * 1024,
  ),
  productBuild: packTextSchema.nullable().optional(),
  domPreview: z.string().max(packLimitsV1.textBytes).optional(),
  stylesPreview: z.string().max(packLimitsV1.textBytes).optional(),
  captureGroupGap: packTextSchema.optional(),
});
export type PackBrowserCapturePreviewV1 = z.infer<typeof packBrowserCapturePreviewSchemaV1>;

export const packBrowserCaptureRequestSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  binding: packWorkspaceBindingSchemaV1,
  browserId: z.string().uuid(),
  referenceId: packIdSchema,
  surfaceId: packIdSchema,
  targetId: packIdSchema.optional(),
  profileId: packIdSchema,
  stateDescription: packTextSchema,
  stateId: packIdSchema.optional(),
});
export type PackBrowserCaptureRequestV1 = z.infer<typeof packBrowserCaptureRequestSchemaV1>;

export const packBrowserCaptureDiscardSchemaV1 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  captureId: packIdSchema,
});
export type PackBrowserCaptureDiscardV1 = z.infer<typeof packBrowserCaptureDiscardSchemaV1>;

export const packBrowserEvidenceReviewSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  binding: packWorkspaceBindingSchemaV1,
  captureId: packIdSchema,
  sha256: packHashSchema,
  contentReviewed: z.literal(true),
  redaction: z.enum(["reviewed", "not-required"]),
  redactedBytes: z.custom<Uint8Array>((value) =>
    value instanceof Uint8Array && value.byteLength > 0 && value.byteLength <= 8 * 1024 * 1024,
  ).optional(),
  allowModelContext: z.boolean(),
  groupTextReviewed: z.boolean().optional(),
}).refine((value) =>
  value.redaction === "reviewed" ? value.redactedBytes !== undefined : value.redactedBytes === undefined,
  { message: "Reviewed redaction needs the redacted capture bytes.", path: ["redactedBytes"] },
);
export type PackBrowserEvidenceReviewV1 = z.infer<typeof packBrowserEvidenceReviewSchemaV1>;

export const packAgentEvidenceDecisionSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  binding: packWorkspaceBindingSchemaV1,
  evidenceId: packIdSchema,
  sha256: packHashSchema,
  decision: z.enum(["accept", "reject"]),
  groupTextReviewed: z.boolean().optional(),
});
export type PackAgentEvidenceDecisionV1 = z.infer<typeof packAgentEvidenceDecisionSchemaV1>;
