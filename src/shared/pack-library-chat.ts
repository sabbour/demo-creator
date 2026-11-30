import { z } from "zod";
import { packIdSchema, packTextSchema } from "./packs.js";
import { packChatExecutionModeSchema } from "./pack-chat.js";
import { packIntakeStateSchemaV1 } from "./pack-intake.js";

export const packLibraryChatDecisionSchemaV1 = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("answer"),
    message: packTextSchema,
  }),
  z.strictObject({
    kind: z.literal("clarify"),
    message: packTextSchema,
  }),
  z.strictObject({
    kind: z.literal("request-creation"),
    message: packTextSchema,
    packKind: z.enum(["components", "icons"]),
  }),
]);
export type PackLibraryChatDecisionV1 = z.infer<typeof packLibraryChatDecisionSchemaV1>;

export const packLibraryChatMessageSchemaV1 = z.strictObject({
  messageId: packIdSchema,
  requestId: packIdSchema,
  role: z.enum(["user", "assistant"]),
  text: packTextSchema,
  status: z.enum(["sending", "complete", "failed", "stopped"]),
  createdAt: z.iso.datetime({ offset: true }),
});
export type PackLibraryChatMessageV1 = z.infer<typeof packLibraryChatMessageSchemaV1>;

export const packLibraryChatStateSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  revision: z.number().int().nonnegative(),
  draft: z.string().max(16_384),
  messages: z.array(packLibraryChatMessageSchemaV1).max(200),
});
export type PackLibraryChatStateV1 = z.infer<typeof packLibraryChatStateSchemaV1>;

export const packLibraryChatPrepareRequestSchemaV1 = z.strictObject({
  revision: z.number().int().nonnegative(),
  message: z.string().trim().min(1).max(16_384),
  modelId: packIdSchema,
  mode: packChatExecutionModeSchema.optional(),
  browser: z.strictObject({
    browserId: packIdSchema,
    ownerGeneration: z.number().int().positive(),
    navigationGeneration: z.number().int().positive(),
    pageRevision: z.number().int().nonnegative(),
    address: z.string().url().max(2048),
  }).nullable().optional(),
});
export type PackLibraryChatPrepareRequestV1 = z.infer<typeof packLibraryChatPrepareRequestSchemaV1>;

export const packLibraryChatReviewSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  reviewId: packIdSchema,
  revision: z.number().int().nonnegative(),
  message: z.string().trim().min(1).max(16_384),
  modelId: packIdSchema,
  mode: packChatExecutionModeSchema,
  contextSummary: packTextSchema,
  prompt: z.string().max(256 * 1024),
});
export type PackLibraryChatReviewV1 = z.infer<typeof packLibraryChatReviewSchemaV1>;

export const packLibraryChatSendRequestSchemaV1 = z.strictObject({
  reviewId: packIdSchema,
  revision: z.number().int().nonnegative(),
});
export type PackLibraryChatSendRequestV1 = z.infer<typeof packLibraryChatSendRequestSchemaV1>;

export const packLibraryChatSendResultSchemaV1 = z.strictObject({
  state: packLibraryChatStateSchemaV1,
  decision: packLibraryChatDecisionSchemaV1,
  admittedIntake: packIntakeStateSchemaV1.nullable(),
});
export type PackLibraryChatSendResultV1 = z.infer<typeof packLibraryChatSendResultSchemaV1>;

export const packLibraryChatStopRequestSchemaV1 = z.strictObject({
  reviewId: packIdSchema,
});
export type PackLibraryChatStopRequestV1 = z.infer<typeof packLibraryChatStopRequestSchemaV1>;
