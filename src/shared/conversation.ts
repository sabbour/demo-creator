import { z } from "zod";
import type { CanvasContext, ChatHistoryEntry } from "./chat.js";

export const conversationOwnerTypes = ["project", "library", "pack"] as const;
export const conversationStatuses = ["idle", "needs-you", "running"] as const;

export type ConversationOwnerType = (typeof conversationOwnerTypes)[number];
export type ConversationStatus = (typeof conversationStatuses)[number];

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
  recipientId: string;
  status: ConversationStatus;
  label: string;
  updatedAt: string;
  projectFilePath?: string;
  projectVersion?: string;
  conversationRevision?: number;
  canvas: ConversationCanvasBinding;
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

export const conversationTranscriptRequestSchema = z.object({
  owner: projectConversationOwnerSchema,
  conversationId: nonBlank,
  expectedProjectVersion: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

export const conversationRouteRequestSchema = z.object({
  owner: projectConversationOwnerSchema,
  conversationId: nonBlank,
  recipientId: nonBlank,
  canvasInstanceId: nonBlank,
  expectedProjectVersion: z.string().regex(/^[a-f0-9]{64}$/),
  expectedConversationRevision: z.number().int().nonnegative(),
  message: z.string().trim().min(1).max(12_000).optional(),
}).strict();

export type ProjectConversationOwner = z.infer<typeof projectConversationOwnerSchema>;
export type ConversationTranscriptRequest = z.infer<typeof conversationTranscriptRequestSchema>;
export type ConversationRouteRequest = z.infer<typeof conversationRouteRequestSchema>;

export interface ConversationRoute {
  conversationId: string;
  recipientId: string;
  parentChatId: string;
  canvasInstanceId: string;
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
  recipientId: nonBlank,
  status: z.enum(conversationStatuses),
  label: nonBlank,
  updatedAt: z.string().datetime(),
  projectFilePath: nonBlank.optional(),
  projectVersion: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  conversationRevision: z.number().int().nonnegative().optional(),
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
