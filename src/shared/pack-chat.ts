import { z } from "zod";
import {
  packWorkspaceBindingSchemaV1,
  type PackWorkspaceBindingV1,
} from "./pack-creator.js";
import {
  packCandidateOutputSchemaV1,
  packHashSchema,
  packIdSchema,
  packTextSchema,
} from "./packs.js";

export const packChatReviewSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  reviewId: packIdSchema,
  binding: packWorkspaceBindingSchemaV1,
  message: z.string().min(1).max(16_384).refine((value) => value.trim().length > 0),
  modelId: packIdSchema,
  contextSummary: packTextSchema,
  evidence: z.array(z.strictObject({ evidenceId: packIdSchema, sha256: packHashSchema })).max(128),
  prompt: z.string().min(1).max(8 * 1024 * 1024),
});
export type PackChatReviewV1 = z.infer<typeof packChatReviewSchemaV1>;

export const packChatResponseSchemaV1 = z.strictObject({
  message: z.string().min(1).max(16_384).refine((value) => value.trim().length > 0),
  changeSet: z.strictObject({
    summary: packTextSchema,
    candidate: packCandidateOutputSchemaV1,
  }).nullable(),
});
export type PackChatResponseV1 = z.infer<typeof packChatResponseSchemaV1>;

export const packIconChatChangeSchemaV2 = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("select-icons"),
    assetIds: z.array(packIdSchema).min(1).max(128)
      .refine((assetIds) => new Set(assetIds).size === assetIds.length),
  }),
  z.strictObject({
    kind: z.literal("replace-source"),
    assetId: packIdSchema,
    sourceLabel: z.string().trim().min(1).max(2048),
  }),
]);
export type PackIconChatChangeV2 = z.infer<typeof packIconChatChangeSchemaV2>;

export const packIconChatResponseSchemaV2 = z.strictObject({
  message: z.string().min(1).max(16_384).refine((value) => value.trim().length > 0),
  changeSet: z.strictObject({
    summary: packTextSchema,
    change: packIconChatChangeSchemaV2,
  }).nullable(),
});
export type PackIconChatResponseV2 = z.infer<typeof packIconChatResponseSchemaV2>;

export const packChatMessageSchemaV1 = z.strictObject({
  messageId: packIdSchema,
  requestId: packIdSchema,
  role: z.enum(["user", "assistant"]),
  text: z.string().min(1).max(16_384),
  status: z.enum(["sending", "complete", "failed", "stopped"]),
  createdAt: z.iso.datetime({ offset: true }),
});
export type PackChatMessageV1 = z.infer<typeof packChatMessageSchemaV1>;

export const packChatChangeSetSchemaV1 = z.strictObject({
  changeSetId: packIdSchema,
  requestId: packIdSchema,
  binding: packWorkspaceBindingSchemaV1,
  summary: packTextSchema,
  candidate: packCandidateOutputSchemaV1,
  candidateHash: packHashSchema,
  status: z.enum(["proposed", "accepted", "rejected", "stale"]),
});
export type PackChatChangeSetV1 = z.infer<typeof packChatChangeSetSchemaV1>;

export const packIconChatChangeSetSchemaV2 = z.strictObject({
  changeSetId: packIdSchema,
  requestId: packIdSchema,
  binding: packWorkspaceBindingSchemaV1,
  summary: packTextSchema,
  change: packIconChatChangeSchemaV2,
  changeHash: packHashSchema,
  status: z.enum(["proposed", "accepted", "rejected", "stale"]),
});
export type PackIconChatChangeSetV2 = z.infer<typeof packIconChatChangeSetSchemaV2>;

export const packChatChangeSetSchema = z.union([
  packChatChangeSetSchemaV1,
  packIconChatChangeSetSchemaV2,
]);

export const packChatStateSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  workspaceId: packIdSchema,
  revision: z.number().int().nonnegative(),
  draft: z.string().max(16_384),
  messages: z.array(packChatMessageSchemaV1).max(200),
  changeSets: z.array(packChatChangeSetSchema).max(50),
});
export type PackChatStateV1 = z.infer<typeof packChatStateSchemaV1>;

export const packChatSendRequestSchemaV1 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  reviewId: packIdSchema,
});
export type PackChatSendRequestV1 = z.infer<typeof packChatSendRequestSchemaV1>;

export const packChatPrepareRequestSchemaV1 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  message: z.string().trim().min(1).max(16_384),
  modelId: packIdSchema,
});
export type PackChatPrepareRequestV1 = z.infer<typeof packChatPrepareRequestSchemaV1>;

export const packChatStopRequestSchemaV1 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  requestId: packIdSchema,
});
export type PackChatStopRequestV1 = z.infer<typeof packChatStopRequestSchemaV1>;

export const packChatChangeSetRequestSchemaV1 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  changeSetId: packIdSchema,
});
export type PackChatChangeSetRequestV1 = z.infer<typeof packChatChangeSetRequestSchemaV1>;

export function createPackChatState(workspaceId: string): PackChatStateV1 {
  return packChatStateSchemaV1.parse({
    schemaVersion: 1,
    workspaceId,
    revision: 0,
    draft: "",
    messages: [],
    changeSets: [],
  });
}

export function samePackChatBinding(
  left: PackWorkspaceBindingV1,
  right: PackWorkspaceBindingV1,
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

