import { z } from "zod";
import type { CanvasContext, ChatHistoryEntry } from "./chat.js";

export const conversationOwnerTypes = ["project", "library", "pack"] as const;
export const conversationStatuses = [
  "idle",
  "needs-you",
  "running",
  "completed",
  "interrupted",
] as const;
export const conversationTaskStates = [
  "running",
  "idle",
  "completed",
  "failed",
  "cancelled",
  "interrupted",
] as const;

export type ConversationOwnerType = (typeof conversationOwnerTypes)[number];
export type ConversationStatus = (typeof conversationStatuses)[number];
export type ConversationTaskState = (typeof conversationTaskStates)[number];

const nonBlank = z.string().min(1).refine((value) => value.trim().length > 0);

export interface ConversationCanvasBinding {
  type: CanvasContext["type"] | "pack";
  instanceId: string | null;
  editionId?: string;
  selectedCueId?: string;
  selectedActionId?: string;
  packWorkspaceId?: string;
  packIntakeId?: string;
}

export interface ConversationRecord {
  id: string;
  kind: "parent" | "agent-task";
  ownerType: ConversationOwnerType;
  ownerId: string;
  ownerLabel: string;
  parentChatId: string;
  sessionId: string | null;
  agentTaskId: string | null;
  agentRevision?: number;
  taskState?: ConversationTaskState;
  recipientId: string;
  status: ConversationStatus;
  label: string;
  description?: string;
  updatedAt: string;
  projectFilePath?: string;
  projectVersion?: string;
  conversationRevision?: number;
  editionIds?: string[];
  canvas: ConversationCanvasBinding;
}

export type ConversationListRequest =
  | { ownerType: "recent" }
  | { ownerType: "library" }
  | {
      ownerType: "pack";
      ownerId: string;
    }
  | {
      ownerType: "project";
      ownerLabel: string;
      projectFilePath: string;
    };

export interface ConversationListError {
  ownerType: "recent" | "library" | "pack" | "project";
  ownerId: string | null;
  ownerLabel: string;
  projectFilePath: string | null;
  message: string;
  retry: ConversationListRequest;
}

export interface ConversationListResult {
  records: ConversationRecord[];
  errors: ConversationListError[];
}

export interface ConversationTranscript {
  conversationId: string;
  ownerType: ConversationOwnerType;
  ownerId: string;
  parentChatId: string;
  sessionId: string | null;
  agentTaskId: string | null;
  projectVersion: string;
  conversationRevision: number;
  messages: ChatHistoryEntry[];
  canvas: ConversationCanvasBinding;
}

export const projectConversationOwnerSchema = z.object({
  ownerType: z.literal("project"),
  ownerId: nonBlank,
  projectFilePath: nonBlank,
}).strict();

export const packConversationOwnerSchema = z.object({
  ownerType: z.literal("pack"),
  ownerId: nonBlank,
}).strict();

export const conversationOwnerSchema = z.discriminatedUnion("ownerType", [
  projectConversationOwnerSchema,
  packConversationOwnerSchema,
]);

export const projectConversationTranscriptRequestSchema = z.object({
  owner: projectConversationOwnerSchema,
  conversationId: nonBlank,
  expectedProjectVersion: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

export const packConversationTranscriptRequestSchema = z.object({
  owner: packConversationOwnerSchema,
  conversationId: nonBlank,
}).strict();

export const conversationTranscriptRequestSchema = z.union([
  projectConversationTranscriptRequestSchema,
  packConversationTranscriptRequestSchema,
]);

export const conversationListRequestSchema = z.discriminatedUnion("ownerType", [
  z.object({ ownerType: z.literal("recent") }).strict(),
  z.object({ ownerType: z.literal("library") }).strict(),
  z.object({
    ownerType: z.literal("pack"),
    ownerId: nonBlank,
  }).strict(),
  z.object({
    ownerType: z.literal("project"),
    ownerLabel: nonBlank,
    projectFilePath: nonBlank,
  }).strict(),
]);

export const projectConversationRouteRequestSchema = z.object({
  owner: projectConversationOwnerSchema,
  conversationId: nonBlank,
  recipientId: nonBlank,
  canvasInstanceId: nonBlank,
  expectedProjectVersion: z.string().regex(/^[a-f0-9]{64}$/),
  expectedConversationRevision: z.number().int().nonnegative(),
  message: z.string().trim().min(1).max(12_000).optional(),
}).strict();

export const packConversationRouteRequestSchema = z.object({
  owner: packConversationOwnerSchema,
  conversationId: nonBlank,
  recipientId: nonBlank,
  canvasInstanceId: nonBlank,
  expectedConversationRevision: z.number().int().nonnegative(),
  message: z.string().trim().min(1).max(12_000).optional(),
}).strict();

export const conversationRouteRequestSchema = z.union([
  projectConversationRouteRequestSchema,
  packConversationRouteRequestSchema,
]);

export type ProjectConversationOwner = z.infer<typeof projectConversationOwnerSchema>;
export type PackConversationOwner = z.infer<typeof packConversationOwnerSchema>;
export type ConversationOwner = z.infer<typeof conversationOwnerSchema>;
export type ProjectConversationTranscriptRequest = z.infer<typeof projectConversationTranscriptRequestSchema>;
export type PackConversationTranscriptRequest = z.infer<typeof packConversationTranscriptRequestSchema>;
export type ConversationTranscriptRequest = z.infer<typeof conversationTranscriptRequestSchema>;
export type ProjectConversationRouteRequest = z.infer<typeof projectConversationRouteRequestSchema>;
export type PackConversationRouteRequest = z.infer<typeof packConversationRouteRequestSchema>;
export type ConversationRouteRequest = z.infer<typeof conversationRouteRequestSchema>;

export interface ConversationRoute {
  conversationId: string;
  recipientId: string;
  parentChatId: string;
  canvasInstanceId: string;
  ownerType?: ConversationOwnerType;
  ownerId?: string;
  projectId: string;
  projectVersion: string;
  conversationRevision: number;
  delivery?: {
    sent: boolean;
    error?: string | undefined;
  };
}

export const conversationRecordSchema = z.object({
  id: nonBlank,
  kind: z.enum(["parent", "agent-task"]),
  ownerType: z.enum(conversationOwnerTypes),
  ownerId: nonBlank,
  ownerLabel: nonBlank,
  parentChatId: nonBlank,
  sessionId: nonBlank.nullable(),
  agentTaskId: nonBlank.nullable(),
  agentRevision: z.number().int().nonnegative().optional(),
  taskState: z.enum(conversationTaskStates).optional(),
  recipientId: nonBlank,
  status: z.enum(conversationStatuses),
  label: nonBlank,
  description: nonBlank.optional(),
  updatedAt: z.string().datetime(),
  projectFilePath: nonBlank.optional(),
  projectVersion: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  conversationRevision: z.number().int().nonnegative().optional(),
  editionIds: z.array(nonBlank).max(128).optional(),
  canvas: z.object({
    type: z.enum(["project", "references", "edition", "pack"]),
    instanceId: nonBlank.nullable(),
    editionId: nonBlank.optional(),
    selectedCueId: nonBlank.optional(),
    selectedActionId: nonBlank.optional(),
    packWorkspaceId: nonBlank.optional(),
    packIntakeId: nonBlank.optional(),
  }).strict(),
}).strict().superRefine((record, context) => {
  if (record.kind === "parent" && (record.sessionId !== null || record.agentTaskId !== null)) {
    context.addIssue({ code: "custom", message: "A parent conversation cannot have a task session." });
  }
  if (record.kind === "agent-task" && (!record.sessionId || !record.agentTaskId)) {
    context.addIssue({ code: "custom", message: "An agent task conversation needs its session and task IDs." });
  }
  if (record.recipientId !== record.parentChatId && record.recipientId !== record.sessionId) {
    context.addIssue({ code: "custom", message: "A recipient must be the parent chat or its selected task." });
  }
});

export function validateConversationRecord(value: unknown): ConversationRecord {
  return conversationRecordSchema.parse(value) as ConversationRecord;
}
