import { z } from "zod";
import { packWorkspaceBindingSchemaV1 } from "./pack-creator.js";
import { packIdSchema, packRevisionSchema } from "./packs.js";

export const chatStreamChannel = "chat:stream";

export const chatAgentSchema = z.enum(["Pack", "Demo"]);
export type ChatAgent = z.infer<typeof chatAgentSchema>;

export const chatToolExecutionContextSchema = z.literal("sandbox");
export type ChatToolExecutionContext = z.infer<typeof chatToolExecutionContextSchema>;

export const chatTaskBindingSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("pack-intake"),
    intakeId: packIdSchema,
    intakeRevision: packRevisionSchema,
  }),
  z.strictObject({
    kind: z.literal("pack-workspace"),
    workspaceKind: z.enum(["components", "icons"]),
    binding: packWorkspaceBindingSchemaV1,
  }),
  z.strictObject({
    kind: z.literal("demo-welcome"),
    contextId: z.string().uuid(),
  }),
  z.strictObject({
    kind: z.literal("demo-project"),
    projectId: z.string().min(1).max(128),
    projectVersion: z.string().min(1).max(128),
    editionIds: z.array(z.string().min(1).max(128)).min(1).max(100),
  }),
]);
export type ChatTaskBinding = z.infer<typeof chatTaskBindingSchema>;

const textSchema = z.string().max(16_384);
export const chatStreamPayloadSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("start") }),
  z.strictObject({ type: z.literal("delta"), delta: textSchema.min(1) }),
  z.strictObject({ type: z.literal("complete"), message: textSchema }),
  z.strictObject({ type: z.literal("error"), message: textSchema.min(1) }),
  z.strictObject({ type: z.literal("cancelled") }),
  z.strictObject({ type: z.literal("intent"), intent: z.string().min(1).max(160) }),
  z.strictObject({
    type: z.literal("tool-start"),
    toolCallId: z.string().min(1).max(128),
    label: z.string().min(1).max(160),
    executionContext: chatToolExecutionContextSchema.optional(),
  }),
  z.strictObject({
    type: z.literal("tool-progress"),
    toolCallId: z.string().min(1).max(128),
    completed: z.number().int().nonnegative(),
    total: z.number().int().positive().optional(),
    unit: z.literal("bytes").optional(),
  }),
  z.strictObject({
    type: z.literal("tool-status"),
    toolCallId: z.string().min(1).max(128),
    message: z.string().min(1).max(160),
  }),
  z.strictObject({
    type: z.literal("tool-complete"),
    toolCallId: z.string().min(1).max(128),
    success: z.boolean(),
    reason: z.string().min(1).max(160).optional(),
    executionContext: chatToolExecutionContextSchema.optional(),
  }),
  z.strictObject({
    type: z.literal("skill-invoked"),
    skillName: z.string().regex(/^[a-z0-9-]+$/u).max(128),
  }),
]);
export type ChatStreamPayload = z.infer<typeof chatStreamPayloadSchema>;

export const chatStreamEventSchema = z.intersection(
  z.strictObject({
    agent: chatAgentSchema,
    requestId: z.string().min(1).max(128),
    sequence: z.number().int().positive(),
    binding: chatTaskBindingSchema,
  }),
  chatStreamPayloadSchema,
);
export type ChatStreamEvent = z.infer<typeof chatStreamEventSchema>;

export function sameChatTaskBinding(
  left: ChatTaskBinding,
  right: ChatTaskBinding,
): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === "pack-intake" && right.kind === "pack-intake") {
    return left.intakeId === right.intakeId && left.intakeRevision === right.intakeRevision;
  }
  if (left.kind === "pack-workspace" && right.kind === "pack-workspace") {
    return left.workspaceKind === right.workspaceKind &&
      left.binding.workspaceId === right.binding.workspaceId &&
      left.binding.expectedWorkspaceRevision === right.binding.expectedWorkspaceRevision &&
      left.binding.requestId === right.binding.requestId &&
      left.binding.candidateId === right.binding.candidateId &&
      left.binding.expectedCandidateRevision === right.binding.expectedCandidateRevision &&
      left.binding.candidateHash === right.binding.candidateHash &&
      left.binding.browserEpoch === right.binding.browserEpoch;
  }
  if (left.kind === "demo-welcome" && right.kind === "demo-welcome") {
    return left.contextId === right.contextId;
  }
  if (left.kind === "demo-project" && right.kind === "demo-project") {
    return left.projectId === right.projectId &&
      left.projectVersion === right.projectVersion &&
      sameStringSet(left.editionIds, right.editionIds);
  }
  return false;
}

export function sameStringSet(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length || new Set(left).size !== left.length ||
      new Set(right).size !== right.length) return false;
  const values = new Set(right);
  return left.every((value) => values.has(value));
}
