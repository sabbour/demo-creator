import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { ChatHistoryEntry } from "../shared/chat.js";
import {
  conversationTaskStates,
  validateConversationRecord,
  type ConversationRecord,
  type ConversationRoute,
  type ConversationTaskState,
  type ConversationTranscript,
  type PackConversationRouteRequest,
  type PackConversationTranscriptRequest,
} from "../shared/conversation.js";

export interface PackTaskOwnerContext {
  packId: string;
  packLabel: string;
  packKind?: "components" | "icons";
}

const nonBlank = z.string().min(1).refine((value) => value.trim().length > 0);

const packTaskEntrySchema = z.object({
  id: nonBlank,
  parentChatId: nonBlank,
  parentSessionId: nonBlank,
  agentTaskId: nonBlank,
  agentStatus: z.enum(conversationTaskStates),
  finalOutcome: z.enum(["completed", "failed"]).optional(),
  agentRevision: z.number().int().nonnegative(),
  label: nonBlank,
  description: nonBlank.optional(),
  updatedAt: z.string().datetime(),
  archived: z.boolean().optional(),
}).strict();

const packTaskMessageSchema = z.object({
  id: nonBlank,
  role: z.enum(["user", "assistant"]),
  text: z.string().max(16_000),
  createdAt: z.string().datetime(),
  taskRecordId: nonBlank,
  outcome: z.enum([
    "pending",
    "sent",
    "not-sent",
    "candidate",
    "superseded",
    "applied",
    "discarded",
    "undone",
    "failed",
    "interrupted",
    "historical",
  ]).optional(),
  deliveryOutcome: z.enum([
    "pending",
    "sent",
    "not-sent",
    "failed",
    "interrupted",
    "historical",
  ]).optional(),
}).strict();

const packTaskStateSchema = z.object({
  schemaVersion: z.literal(1),
  packId: nonBlank,
  parentChatId: nonBlank,
  selectedConversationId: nonBlank,
  recipientId: nonBlank,
  conversationRevision: z.number().int().nonnegative(),
  tasks: z.array(packTaskEntrySchema).max(200),
  messages: z.array(packTaskMessageSchema).max(1000),
}).strict();

type PackTaskState = z.infer<typeof packTaskStateSchema>;

function defaultPackTaskState(packId: string): PackTaskState {
  const parentChatId = packParentChatId(packId);
  return {
    schemaVersion: 1,
    packId,
    parentChatId,
    selectedConversationId: parentChatId,
    recipientId: parentChatId,
    conversationRevision: 0,
    tasks: [],
    messages: [],
  };
}

export function packParentChatId(packId: string): string {
  return `pack:${packId}`;
}

export function packConversationStatus(agentStatus: ConversationTaskState): ConversationRecord["status"] {
  if (agentStatus === "completed") return "completed";
  if (agentStatus === "interrupted" || agentStatus === "cancelled") return "interrupted";
  if (agentStatus === "running") return "running";
  return agentStatus === "failed" ? "needs-you" : "idle";
}

export class PackTaskMetadataStore {
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(private readonly userDataDirectory: string) {}

  async listPackConversations(owner: PackTaskOwnerContext): Promise<ConversationRecord[]> {
    const state = await this.readState(owner.packId);
    return packConversationRecords(owner, state);
  }

  async listAllPackConversations(owners: readonly PackTaskOwnerContext[]): Promise<ConversationRecord[]> {
    const records: ConversationRecord[] = [];
    for (const owner of owners) {
      const state = await this.readState(owner.packId);
      records.push(...packConversationRecords(owner, state));
    }
    return records;
  }

  async reconcileAbsentPackSession(owner: PackTaskOwnerContext): Promise<void> {
    await this.enqueue(owner.packId, async () => {
      const state = await this.readState(owner.packId);
      const nextTasks = state.tasks.map((entry) => {
        if (entry.agentStatus !== "running" && entry.agentStatus !== "idle") return entry;
        return {
          ...entry,
          agentStatus: "interrupted" as const,
          agentRevision: entry.agentRevision + 1,
          updatedAt: new Date().toISOString(),
        };
      });
      if (JSON.stringify(nextTasks) === JSON.stringify(state.tasks)) {
        return;
      }
      await this.writeState(owner.packId, packTaskStateSchema.parse({
        ...state,
        tasks: nextTasks,
      }));
    });
  }

  async syncPackAgentTasks(
    owner: PackTaskOwnerContext,
    parentSessionId: string,
    tasks: Array<{
      task: {
        id: string;
        displayName?: string;
        description: string;
        status: "running" | "idle" | "completed" | "failed" | "cancelled";
        startedAt: string;
        completedAt?: string;
        error?: string;
        result?: string;
        latestResponse?: string;
      };
      progress: unknown;
    }>,
  ): Promise<void> {
    await this.enqueue(owner.packId, async () => {
      const state = await this.readState(owner.packId);
      const nextTasks = [...state.tasks];
      const reported = new Set(tasks.map(({ task }) => task.id));
      for (let index = 0; index < nextTasks.length; index += 1) {
        const entry = nextTasks[index]!;
        if (entry.agentStatus !== "running" && entry.agentStatus !== "idle") continue;
        if (entry.parentSessionId === parentSessionId && reported.has(entry.agentTaskId)) {
          continue;
        }
        nextTasks[index] = {
          ...entry,
          agentStatus: "interrupted",
          agentRevision: entry.agentRevision + 1,
          updatedAt: new Date().toISOString(),
        };
      }
      for (const { task } of tasks) {
        const existingIndex = nextTasks.findIndex((entry) => entry.agentTaskId === task.id);
        const existing = existingIndex >= 0 ? nextTasks[existingIndex]! : undefined;
        const label = task.displayName?.trim() || task.description.trim() || "Pack task";
        const unchanged = existing &&
          existing.parentSessionId === parentSessionId &&
          existing.agentStatus === task.status &&
          existing.finalOutcome === taskFinalOutcome(task) &&
          existing.label === label;
        if (unchanged) continue;
        const nextEntry = {
          id: existing?.id ?? randomUUID(),
          parentChatId: state.parentChatId,
          parentSessionId,
          agentTaskId: task.id,
          agentStatus: task.status,
          ...(taskFinalOutcome(task) ? { finalOutcome: taskFinalOutcome(task) } : {}),
          agentRevision: (existing?.agentRevision ?? 0) + 1,
          label,
          description: task.description.trim() || label,
          updatedAt: task.completedAt ?? task.startedAt,
          ...(existing?.archived ? { archived: true } : {}),
        };
        if (existingIndex >= 0) nextTasks.splice(existingIndex, 1, nextEntry);
        else nextTasks.push(nextEntry);
      }
      if (JSON.stringify(nextTasks) === JSON.stringify(state.tasks)) {
        return;
      }
      await this.writeState(owner.packId, packTaskStateSchema.parse({
        ...state,
        tasks: nextTasks,
      }));
    });
  }

  async packAgentTaskBinding(
    owner: PackTaskOwnerContext,
    conversationId: string,
  ): Promise<{
    sessionId: string;
    parentChatId: string;
    parentSessionId: string;
    agentTaskId: string;
    selectedConversationId: string;
    recipientId: string;
    conversationRevision: number;
    canvas: ConversationRecord["canvas"];
  } | null> {
    const state = await this.readState(owner.packId);
    const task = state.tasks.find((item) => item.id === conversationId && !item.archived);
    if (!task) return null;
    return {
      sessionId: task.id,
      parentChatId: state.parentChatId,
      parentSessionId: task.parentSessionId,
      agentTaskId: task.agentTaskId,
      selectedConversationId: state.selectedConversationId,
      recipientId: state.recipientId,
      conversationRevision: state.conversationRevision,
      canvas: {
        type: "pack",
        instanceId: owner.packId,
        packWorkspaceId: owner.packId,
      },
    };
  }

  async recordPackAgentTaskMessages(
    owner: PackTaskOwnerContext,
    parentSessionId: string,
    messages: Array<{ agentTaskId: string; message: ChatHistoryEntry }>,
  ): Promise<void> {
    await this.enqueue(owner.packId, async () => {
      const state = await this.readState(owner.packId);
      const tasksByAgentId = new Map(
        state.tasks
          .filter((task) => task.parentSessionId === parentSessionId)
          .map((task) => [task.agentTaskId, task]),
      );
      const incoming = messages.flatMap(({ agentTaskId, message }) => {
        const task = tasksByAgentId.get(agentTaskId);
        if (!task) return [];
        return [{
          id: message.id,
          role: message.role,
          text: message.text,
          createdAt: message.createdAt,
          taskRecordId: task.id,
          ...(message.outcome ? { outcome: message.outcome } : {}),
          ...(message.deliveryOutcome ? { deliveryOutcome: message.deliveryOutcome } : {}),
        }];
      });
      if (!incoming.length) return;
      const merged = [...state.messages];
      let changed = false;
      for (const item of incoming) {
        const existingIndex = merged.findIndex(
          (existing) => existing.id === item.id && existing.taskRecordId === item.taskRecordId,
        );
        if (existingIndex >= 0) {
          if (JSON.stringify(merged[existingIndex]) !== JSON.stringify(item)) {
            merged.splice(existingIndex, 1, item);
            changed = true;
          }
        } else {
          merged.push(item);
          changed = true;
        }
      }
      if (!changed) return;
      const bounded = merged.length > 1000 ? merged.slice(merged.length - 1000) : merged;
      await this.writeState(owner.packId, packTaskStateSchema.parse({
        ...state,
        messages: bounded,
      }));
    });
  }

  async packTranscript(
    owner: PackTaskOwnerContext,
    request: PackConversationTranscriptRequest,
  ): Promise<ConversationTranscript> {
    this.assertPackOwner(owner, request.owner);
    const state = await this.readState(owner.packId);
    const record = packConversationRecords(owner, state).find(
      (item) => item.id === request.conversationId,
    );
    if (!record) {
      throw new Error("The conversation is no longer available.");
    }
    const messages: ChatHistoryEntry[] = state.messages
      .filter((message) => message.taskRecordId === record.id)
      .map((message) => ({
        id: message.id,
        role: message.role,
        text: message.text,
        createdAt: message.createdAt,
        sessionId: record.id,
        outcome: message.outcome ?? "historical",
        ...(message.deliveryOutcome ? { deliveryOutcome: message.deliveryOutcome } : {}),
      }));
    return {
      conversationId: record.id,
      ownerType: "pack",
      ownerId: owner.packId,
      parentChatId: record.parentChatId,
      sessionId: record.sessionId,
      agentTaskId: record.agentTaskId,
      projectVersion: "",
      conversationRevision: state.conversationRevision,
      messages,
      canvas: structuredClone(record.canvas),
    };
  }

  async setPackConversationRoute(
    owner: PackTaskOwnerContext,
    request: PackConversationRouteRequest,
  ): Promise<ConversationRoute> {
    this.assertPackOwner(owner, request.owner);
    return this.enqueue(owner.packId, async () => {
      const state = await this.readState(owner.packId);
      if (request.expectedConversationRevision !== state.conversationRevision) {
        throw new Error("The conversation changed. Reload it before changing the recipient.");
      }
      if (request.canvasInstanceId !== owner.packId) {
        throw new Error("The selected Canvas does not belong to this Pack conversation.");
      }
      const records = packConversationRecords(owner, state);
      const isParent = request.conversationId === state.parentChatId;
      const conversation = records.find((item) => item.id === request.conversationId);
      if (!isParent && !conversation) {
        throw new Error("The conversation is no longer available.");
      }
      const allowedRecipients = [
        state.parentChatId,
        ...(conversation?.sessionId ? [conversation.sessionId] : []),
      ];
      if (!allowedRecipients.includes(request.recipientId)) {
        throw new Error("The reply recipient does not belong to the selected conversation.");
      }
      const next = packTaskStateSchema.parse({
        ...state,
        selectedConversationId: request.conversationId,
        recipientId: request.recipientId,
        conversationRevision: state.conversationRevision + 1,
      });
      await this.writeState(owner.packId, next);
      return {
        conversationId: next.selectedConversationId,
        recipientId: next.recipientId,
        parentChatId: next.parentChatId,
        canvasInstanceId: owner.packId,
        ownerType: "pack",
        ownerId: owner.packId,
        projectId: "",
        projectVersion: "",
        conversationRevision: next.conversationRevision,
      };
    });
  }

  private assertPackOwner(
    owner: PackTaskOwnerContext,
    requestOwner: PackConversationTranscriptRequest["owner"],
  ): void {
    if (requestOwner.ownerType !== "pack" || requestOwner.ownerId !== owner.packId) {
      throw new Error("The conversation owner does not match the resolved Pack.");
    }
  }

  private enqueue<T>(packId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(packId) ?? Promise.resolve();
    const next = previous.then(work, work);
    this.queues.set(packId, next.then(() => undefined, () => undefined));
    return next;
  }

  private filePath(packId: string): string {
    const key = createHash("sha256").update(packId).digest("hex");
    return path.join(this.userDataDirectory, "pack-tasks", `${key}.json`);
  }

  private async readState(packId: string): Promise<PackTaskState> {
    try {
      const raw = await readFile(this.filePath(packId), "utf8");
      const parsed = packTaskStateSchema.parse(JSON.parse(raw));
      if (parsed.packId !== packId) {
        throw new Error("The saved Pack task metadata belongs to another Pack.");
      }
      return parsed;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        return defaultPackTaskState(packId);
      }
      throw error;
    }
  }

  private async writeState(packId: string, state: PackTaskState): Promise<void> {
    const filePath = this.filePath(packId);
    const directory = path.dirname(filePath);
    await mkdir(directory, { recursive: true });
    const temporaryPath = path.join(directory, `.${path.basename(filePath)}.${randomUUID()}.tmp`);
    const bytes = Buffer.from(`${JSON.stringify(state, null, 2)}\n`, "utf8");
    let committed = false;
    try {
      const handle = await open(temporaryPath, "wx", 0o600);
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporaryPath, filePath);
      committed = true;
    } finally {
      if (!committed) {
        await rm(temporaryPath, { force: true }).catch(() => undefined);
      }
    }
  }
}

export function packConversationRecords(
  owner: PackTaskOwnerContext,
  state: PackTaskState,
): ConversationRecord[] {
  const parentChatId = state.parentChatId;
  return state.tasks
    .filter((task) => !task.archived)
    .map((task) => {
      const failed = task.agentStatus === "completed" && task.finalOutcome !== "completed";
      return {
        task,
        agentStatus: failed ? "failed" as const : task.agentStatus,
      };
    })
    .map(({ task, agentStatus }) => validateConversationRecord({
      id: task.id,
      kind: "agent-task",
      ownerType: "pack",
      ownerId: owner.packId,
      ownerLabel: owner.packLabel,
      parentChatId,
      sessionId: task.id,
      agentTaskId: task.agentTaskId,
      agentRevision: task.agentRevision,
      taskState: agentStatus,
      recipientId: state.recipientId === task.id ? task.id : parentChatId,
      status: packConversationStatus(agentStatus),
      label: task.label,
      ...(task.description ? { description: task.description } : {}),
      updatedAt: task.updatedAt,
      conversationRevision: state.conversationRevision,
      canvas: {
        type: "pack",
        instanceId: owner.packId,
        packWorkspaceId: owner.packId,
      },
    }));
}

function taskFinalOutcome(task: {
  status: "running" | "idle" | "completed" | "failed" | "cancelled";
  error?: string;
  result?: string;
  latestResponse?: string;
}): "completed" | "failed" | undefined {
  if (task.status === "failed" || task.error?.trim()) return "failed";
  if (task.status !== "completed") return undefined;
  return task.result?.trim() || task.latestResponse?.trim() ? "completed" : "failed";
}
