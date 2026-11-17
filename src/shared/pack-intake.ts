import { z } from "zod";
import {
  a2uiChatComponentSchema,
  type A2UIChatComponent,
} from "./a2ui.js";
import { packIdSchema } from "./packs.js";

export const packIntakeScopeSchemaV1 = z.strictObject({
  productName: z.string().max(120),
  surfaces: z.array(z.string().trim().min(1).max(2048)).max(64),
  references: z.array(z.string().url()).max(64),
  version: z.string().max(128).optional(),
  intendedContents: z.string().max(4096).optional(),
});
export type PackIntakeScopeV1 = z.infer<typeof packIntakeScopeSchemaV1>;
export const packIntakeScopeUpdateRequestSchemaV1 = z.strictObject({
  intakeId: packIdSchema,
  revision: z.number().int().nonnegative(),
  scope: packIntakeScopeSchemaV1,
});
export type PackIntakeScopeUpdateRequestV1 = z.infer<typeof packIntakeScopeUpdateRequestSchemaV1>;

export const packIntakeA2UISurfaceSchemaV1 = z.strictObject({
  requestId: packIdSchema,
  intakeId: packIdSchema,
  intakeRevision: z.number().int().nonnegative(),
  sequence: z.number().int().nonnegative(),
  surfaceId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u),
  root: z.literal("root"),
  components: z.array(a2uiChatComponentSchema).min(1).max(64),
});
export type PackIntakeA2UISurfaceV1 = z.infer<typeof packIntakeA2UISurfaceSchemaV1>;

const packIntakeMessageSchemaV1 = z.strictObject({
  messageId: packIdSchema,
  requestId: packIdSchema,
  role: z.enum(["user", "assistant"]),
  text: z.string().min(1).max(16_384),
  status: z.enum(["sending", "complete", "failed", "stopped"]),
  createdAt: z.iso.datetime({ offset: true }),
  a2uiSurface: packIntakeA2UISurfaceSchemaV1.optional(),
  a2uiUnavailable: z.boolean().optional(),
});
export type PackIntakeMessageV1 = z.infer<typeof packIntakeMessageSchemaV1>;

export const packIntakeStateSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  intakeId: packIdSchema,
  kind: z.enum(["components", "icons"]),
  revision: z.number().int().nonnegative(),
  draft: z.string().max(16_384),
  scope: packIntakeScopeSchemaV1,
  messages: z.array(packIntakeMessageSchemaV1).max(200),
});
export type PackIntakeStateV1 = z.infer<typeof packIntakeStateSchemaV1>;

export const packIntakeResponseSchemaV1 = z.strictObject({
  message: z.string().trim().min(1).max(16_384),
  scope: z.strictObject({
    productName: z.string().trim().min(1).max(120).nullable(),
    surfaces: z.array(z.string().trim().min(1).max(2048)).max(64).nullable(),
    version: z.string().trim().min(1).max(128).nullable().optional(),
    intendedContents: z.string().trim().min(1).max(4096).nullable().optional(),
  }),
  a2uiMessages: z.array(z.string().max(64 * 1024)).max(32),
});
export type PackIntakeResponseV1 = z.infer<typeof packIntakeResponseSchemaV1>;

export const packIntakePrepareRequestSchemaV1 = z.strictObject({
  intakeId: packIdSchema,
  revision: z.number().int().nonnegative(),
  message: z.string().trim().min(1).max(16_384),
  modelId: packIdSchema,
});
export type PackIntakePrepareRequestV1 = z.infer<typeof packIntakePrepareRequestSchemaV1>;

export const packIntakeReviewSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  reviewId: packIdSchema,
  intakeId: packIdSchema,
  revision: z.number().int().nonnegative(),
  message: z.string().min(1).max(16_384),
  modelId: packIdSchema,
  contextSummary: z.string().min(1).max(2048),
  prompt: z.string().min(1).max(128 * 1024),
});
export type PackIntakeReviewV1 = z.infer<typeof packIntakeReviewSchemaV1>;

export const packIntakeSendRequestSchemaV1 = z.strictObject({
  intakeId: packIdSchema,
  reviewId: packIdSchema,
});
export type PackIntakeSendRequestV1 = z.infer<typeof packIntakeSendRequestSchemaV1>;

export const packIntakeAnswerRequestSchemaV1 = z.strictObject({
  intakeId: packIdSchema,
  revision: z.number().int().nonnegative(),
  requestId: packIdSchema,
  surfaceId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u),
  buttonId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u),
});
export type PackIntakeAnswerRequestV1 = z.infer<typeof packIntakeAnswerRequestSchemaV1>;

export const packIntakeStopRequestSchemaV1 = z.strictObject({
  intakeId: packIdSchema,
  requestId: packIdSchema,
});
export type PackIntakeStopRequestV1 = z.infer<typeof packIntakeStopRequestSchemaV1>;

export const packIntakeCreateRequestSchemaV1 = z.strictObject({
  intakeId: packIdSchema,
  revision: z.number().int().nonnegative(),
});
export type PackIntakeCreateRequestV1 = z.infer<typeof packIntakeCreateRequestSchemaV1>;

export const packIntakeReferenceRequestSchemaV1 = z.strictObject({
  intakeId: packIdSchema,
  url: z.string().url().max(2048),
});
export type PackIntakeReferenceRequestV1 = z.infer<typeof packIntakeReferenceRequestSchemaV1>;

export function createPackIntakeState(
  intakeId: string,
  kind: PackIntakeStateV1["kind"] = "components",
): PackIntakeStateV1 {
  return packIntakeStateSchemaV1.parse({
    schemaVersion: 1,
    intakeId,
    kind,
    revision: 0,
    draft: "",
    scope: {
      productName: "",
      surfaces: [],
      references: [],
      version: "",
      intendedContents: "",
    },
    messages: [],
  });
}

export function isPackIntakeAnswerComponent(
  component: A2UIChatComponent,
): component is Extract<A2UIChatComponent, { component: "Button" }> {
  return component.component === "Button" &&
    component.action.functionCall["@call"] === "answerQuestion";
}
