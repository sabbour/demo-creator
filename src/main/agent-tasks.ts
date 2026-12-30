import type { SessionEvent } from "@microsoft/copilot-sdk";
import type { ChatMetadataStore } from "./chat-metadata-store.js";
import type { OpenProjectContext } from "./project-store.js";
import type {
  PackTaskMetadataStore,
  PackTaskOwnerContext,
} from "./pack-task-store.js";
import type {
  ConversationRecord,
  ConversationRoute,
  ConversationTranscript,
  PackConversationRouteRequest,
  PackConversationTranscriptRequest,
  ProjectConversationTranscriptRequest,
} from "../shared/conversation.js";
import type { ChatHistoryEntry } from "../shared/chat.js";
import { z } from "zod";

interface TaskAgentInfo {
  type: "agent";
  id: string;
  displayName?: string;
  description: string;
  status: "running" | "idle" | "completed" | "failed" | "cancelled";
  startedAt: string;
  completedAt?: string;
  error?: string;
  prompt: string;
  result?: string;
  latestResponse?: string;
}
type TaskInfo = TaskAgentInfo | { type: string; id: string };

export interface AgentTaskSession {
  sessionId: string;
  rpc: {
    tasks: {
      list(): Promise<{ tasks: TaskInfo[] }>;
      getProgress(params: { id: string }): Promise<unknown>;
      cancel?(params: { id: string }): Promise<{ cancelled: boolean }>;
      startAgent?(params: {
        agentType: string;
        prompt: string;
        name: string;
        description?: string;
      }): Promise<{ agentId: string }>;
      sendMessage(params: { id: string; message: string }): Promise<{
        sent: boolean;
        error?: string;
      }>;
    };
  };
  getEvents(): Promise<SessionEvent[]>;
}

export interface AgentTaskEventNotification {
  ownerType?: "project" | "pack";
  ownerId?: string;
  projectId?: string;
  packId?: string;
  parentSessionId: string;
  event: SessionEvent;
}

export interface AgentTaskSessionProvider {
  projectAgentTaskSession(projectId: string): AgentTaskSession | undefined;
  packAgentTaskSession?(packId: string): AgentTaskSession | undefined;
  onAgentTaskEvent(
    listener: (event: AgentTaskEventNotification) => void,
  ): () => void;
}

export class AgentTasksAdapter {
  private readonly events = new Map<string, SessionEvent[]>();
  private readonly refreshes = new Map<string, {
    promise: Promise<void>;
    rerun: boolean;
    run: () => Promise<void>;
  }>();

  constructor(
    private readonly provider: AgentTaskSessionProvider,
    private readonly metadata: ChatMetadataStore,
    private readonly packMetadata?: PackTaskMetadataStore,
  ) {}

  async refresh(context: OpenProjectContext): Promise<void> {
    const session = this.provider.projectAgentTaskSession(context.project.id);
    if (!session) return;
    const listed = await session.rpc.tasks.list();
    const tasks = listed.tasks.filter((task): task is TaskAgentInfo => task.type === "agent");
    await this.metadata.syncAgentTasks(context, session.sessionId, await Promise.all(
      tasks.map(async (task) => {
        const progress = await session.rpc.tasks.getProgress({ id: task.id });
        return { task, progress };
      }),
    ));
    await this.recordEvents(context, session.sessionId, await session.getEvents());
  }

  async startProject(
    context: OpenProjectContext,
    request: { agentType: string; name: string; description: string; prompt: string },
  ): Promise<string> {
    const session = this.provider.projectAgentTaskSession(context.project.id);
    if (!session || !session.rpc.tasks.startAgent) {
      throw new Error("The Project parent Copilot session is not available. Send a Project Chat request first.");
    }
    const result = await session.rpc.tasks.startAgent(request);
    return z.string().min(1).parse(result.agentId);
  }

  parentSessionId(projectId: string): string {
    const session = this.provider.projectAgentTaskSession(projectId);
    if (!session) {
      throw new Error("The Project parent Copilot session is not available.");
    }
    return session.sessionId;
  }

  async task(context: OpenProjectContext, taskId: string): Promise<TaskAgentInfo | null> {
    const session = this.provider.projectAgentTaskSession(context.project.id);
    if (!session) return null;
    const result = await session.rpc.tasks.list();
    const task = result.tasks.find((item): item is TaskAgentInfo =>
      item.type === "agent" && item.id === taskId);
    if (!task || task.status !== "idle" || task.result || task.latestResponse) return task ?? null;
    const latest = [...await session.getEvents()].reverse().find((event) =>
      event.agentId === task.id &&
      event.type === "assistant.message" &&
      typeof (event.data as { content?: unknown })?.content === "string");
    const content = latest && (latest.data as { content?: unknown }).content;
    return typeof content === "string" ? { ...task, latestResponse: content } : task;
  }

  async cancelProject(
    context: OpenProjectContext,
    taskId: string,
  ): Promise<"stopped" | "failed" | "not-found"> {
    const session = this.provider.projectAgentTaskSession(context.project.id);
    if (!session || !session.rpc.tasks.cancel) return "failed";
    const listed = await session.rpc.tasks.list();
    if (!listed.tasks.some((task) => task.type === "agent" && task.id === taskId)) {
      return "not-found";
    }

    return (await session.rpc.tasks.cancel({ id: taskId })).cancelled ? "stopped" : "failed";
  }

  async correctProject(context: OpenProjectContext, taskId: string, message: string): Promise<boolean> {
    const session = this.provider.projectAgentTaskSession(context.project.id);
    if (!session) return false;
    const task = (await session.rpc.tasks.list()).tasks.find((item): item is TaskAgentInfo =>
      item.type === "agent" && item.id === taskId);
    if (!task || task.status !== "idle") return false;
    const result = await session.rpc.tasks.sendMessage({ id: taskId, message });
    return result.sent;
  }

  refreshAfterEvent(context: OpenProjectContext, event: SessionEvent): Promise<void> {
    if (!shouldRefreshAgentTasks(event)) return Promise.resolve();
    return this.coalesceRefresh(`project:${context.project.id}`, () => this.refresh(context));
  }

  async refreshPack(owner: PackTaskOwnerContext): Promise<void> {
    if (!this.packMetadata) return;
    const session = this.provider.packAgentTaskSession?.(owner.packId);
    if (!session) {
      await this.packMetadata.reconcileAbsentPackSession(owner);
      return;
    }
    const listed = await session.rpc.tasks.list();
    const tasks = listed.tasks.filter((task): task is TaskAgentInfo => task.type === "agent");
    await this.packMetadata.syncPackAgentTasks(owner, session.sessionId, await Promise.all(
      tasks.map(async (task) => {
        const progress = await session.rpc.tasks.getProgress({ id: task.id });
        return { task, progress };
      }),
    ));
    await this.recordPackEvents(owner, session.sessionId, await session.getEvents());
  }

  refreshPackAfterEvent(owner: PackTaskOwnerContext, event: SessionEvent): Promise<void> {
    if (!shouldRefreshAgentTasks(event)) return Promise.resolve();
    return this.coalesceRefresh(`pack:${owner.packId}`, () => this.refreshPack(owner));
  }

  async listPackConversations(owner: PackTaskOwnerContext): Promise<ConversationRecord[]> {
    if (!this.packMetadata) return [];
    return this.packMetadata.listPackConversations(owner);
  }

  async listAllPackConversations(owners: readonly PackTaskOwnerContext[]): Promise<ConversationRecord[]> {
    if (!this.packMetadata) return [];
    const groups = await Promise.all(owners.map(async (owner) => {
      await this.refreshPack(owner);
      return this.packMetadata!.listPackConversations(owner);
    }));
    return groups.flat();
  }

  async transcript(
    context: OpenProjectContext,
    request: ProjectConversationTranscriptRequest,
  ): Promise<ConversationTranscript | null> {
    if (request.owner.ownerType !== "project" || request.owner.ownerId !== context.project.id) {
      throw new Error("The conversation owner does not match the open Project.");
    }
    const binding = await this.metadata.agentTaskBinding(context, request.conversationId);
    if (!binding) return null;
    const session = this.provider.projectAgentTaskSession(context.project.id);
    if (!session || session.sessionId !== binding.parentSessionId) {
      return this.metadata.transcript(context, request);
    }
    const events = await session.getEvents();
    const key = this.eventKey(binding.parentSessionId, binding.agentTaskId);
    const combined = [...new Map([
      ...(this.events.get(key) ?? []),
      ...events.filter((event) => event.agentId === binding.agentTaskId),
    ].map((event) => [event.id, event])).values()];
    this.events.set(key, combined);
    await this.recordEvents(context, binding.parentSessionId, combined);
    return this.metadata.transcript(context, request);
  }

  async packTranscript(
    owner: PackTaskOwnerContext,
    request: PackConversationTranscriptRequest,
  ): Promise<ConversationTranscript | null> {
    if (request.owner.ownerType !== "pack" || request.owner.ownerId !== owner.packId) {
      throw new Error("The conversation owner does not match the resolved Pack.");
    }
    if (!this.packMetadata) return null;
    const binding = await this.packMetadata.packAgentTaskBinding(owner, request.conversationId);
    if (!binding) return null;
    const session = this.provider.packAgentTaskSession?.(owner.packId);
    if (!session || session.sessionId !== binding.parentSessionId) {
      return this.packMetadata.packTranscript(owner, request);
    }
    const events = await session.getEvents();
    const key = this.eventKey(binding.parentSessionId, binding.agentTaskId);
    const combined = [...new Map([
      ...(this.events.get(key) ?? []),
      ...events.filter((event) => event.agentId === binding.agentTaskId),
    ].map((event) => [event.id, event])).values()];
    this.events.set(key, combined);
    await this.recordPackEvents(owner, binding.parentSessionId, combined);
    return this.packMetadata.packTranscript(owner, request);
  }

  async setPackConversationRoute(
    owner: PackTaskOwnerContext,
    request: PackConversationRouteRequest,
  ): Promise<ConversationRoute> {
    if (!this.packMetadata) {
      throw new Error("Pack task metadata storage is unavailable.");
    }
    return this.packMetadata.setPackConversationRoute(owner, request);
  }

  async send(
    context: OpenProjectContext,
    route: ConversationRoute,
    message: string,
  ): Promise<{ sent: boolean; error?: string }> {
    if (route.ownerType && (route.ownerType !== "project" || (route.ownerId && route.ownerId !== context.project.id))) {
      throw new Error("The conversation route does not belong to the open Project.");
    }
    const binding = await this.metadata.agentTaskBinding(context, route.conversationId);
    if (!binding) return { sent: false, error: "The selected conversation is not an agent task." };
    const session = this.requireSession(context, binding.parentSessionId);
    return session.rpc.tasks.sendMessage({ id: binding.agentTaskId, message });
  }

  async sendPack(
    owner: PackTaskOwnerContext,
    route: ConversationRoute,
    message: string,
  ): Promise<{ sent: boolean; error?: string }> {
    if (route.ownerType !== "pack" || route.ownerId !== owner.packId) {
      throw new Error("The conversation route does not belong to the resolved Pack.");
    }
    if (route.canvasInstanceId !== owner.packId) {
      throw new Error("The selected Canvas does not belong to this Pack conversation.");
    }
    if (!this.packMetadata) {
      return { sent: false, error: "Pack task metadata storage is unavailable." };
    }
    const binding = await this.packMetadata.packAgentTaskBinding(owner, route.conversationId);
    if (!binding) return { sent: false, error: "The selected conversation is not an agent task." };
    if (binding.conversationRevision !== route.conversationRevision) {
      throw new Error("The conversation route is out of date. Reload the conversation before sending.");
    }
    if (binding.selectedConversationId !== route.conversationId) {
      throw new Error("The selected conversation changed. Review the conversation before sending.");
    }
    if (route.recipientId !== binding.sessionId || binding.recipientId !== binding.sessionId) {
      throw new Error("The selected recipient is not this child task. Choose Reply to task before sending.");
    }
    const session = this.requirePackSession(owner, binding.parentSessionId);
    return session.rpc.tasks.sendMessage({ id: binding.agentTaskId, message });
  }

  runtimeControl(
    ownerId: string,
    ticketId: string,
  ): {
    ownerId: string;
    ticketId: string;
    stopRuntime(runtimeRequestId: string): Promise<"stopped" | "failed" | "not-found">;
  } | null {
    const project = this.provider.projectAgentTaskSession(ownerId);
    const pack = this.provider.packAgentTaskSession?.(ownerId);
    const session = project ?? pack;
    if (!session || typeof session.rpc.tasks.cancel !== "function") return null;
    return {
      ownerId,
      ticketId,
      stopRuntime: async (runtimeRequestId) => {
        const tasks = await session.rpc.tasks.list();
        if (!tasks.tasks.some((task) => task.type === "agent" && task.id === runtimeRequestId)) {
          return "not-found";
        }
        const result = await session.rpc.tasks.cancel!({ id: runtimeRequestId });
        return result.cancelled ? "stopped" : "failed";
      },
    };
  }

  observe(event: AgentTaskEventNotification): void {
    const agentId = event.event.agentId;
    if (!agentId) return;
    const key = this.eventKey(event.parentSessionId, agentId);
    const existing = this.events.get(key) ?? [];
    const next = existing.some((item) => item.id === event.event.id)
      ? existing
      : [...existing, event.event];
    this.events.set(key, next);
  }

  private coalesceRefresh(key: string, run: () => Promise<void>): Promise<void> {
    const existing = this.refreshes.get(key);
    if (existing) {
      existing.rerun = true;
      existing.run = run;
      return existing.promise;
    }
    const pending = {
      promise: Promise.resolve(),
      rerun: false,
      run,
    };
    pending.promise = (async () => {
      try {
        do {
          pending.rerun = false;
          await pending.run();
        } while (pending.rerun);
      } finally {
        this.refreshes.delete(key);
      }
    })();
    this.refreshes.set(key, pending);
    return pending.promise;
  }

  private requireSession(context: OpenProjectContext, parentSessionId: string): AgentTaskSession {
    const session = this.provider.projectAgentTaskSession(context.project.id);
    if (!session || session.sessionId !== parentSessionId) {
      throw new Error("The Project parent agent session is no longer active.");
    }
    return session;
  }

  private requirePackSession(owner: PackTaskOwnerContext, parentSessionId: string): AgentTaskSession {
    const session = this.provider.packAgentTaskSession?.(owner.packId);
    if (!session || session.sessionId !== parentSessionId) {
      throw new Error("The Pack parent agent session is no longer active.");
    }
    return session;
  }

  private async recordEvents(
    context: OpenProjectContext, parentSessionId: string, events: SessionEvent[],
  ): Promise<void> {
    const messages = events.flatMap((event) => {
      const message = this.message(event);
      return event.agentId && message ? [{ agentTaskId: event.agentId, message }] : [];
    });
    await this.metadata.recordAgentTaskMessages(context, parentSessionId, messages);
  }

  private async recordPackEvents(
    owner: PackTaskOwnerContext, parentSessionId: string, events: SessionEvent[],
  ): Promise<void> {
    if (!this.packMetadata) return;
    const messages = events.flatMap((event) => {
      const message = this.message(event);
      return event.agentId && message ? [{ agentTaskId: event.agentId, message }] : [];
    });
    await this.packMetadata.recordPackAgentTaskMessages(owner, parentSessionId, messages);
  }

  private message(event: SessionEvent): ChatHistoryEntry | undefined {
    if (event.type !== "user.message" && event.type !== "assistant.message") return undefined;
    const text = event.data.content;
    if (!text.trim()) return undefined;
    return {
      id: event.id,
      role: event.type === "user.message" ? "user" : "assistant",
      text: text.slice(0, event.type === "user.message" ? 12_000 : 16_000),
      createdAt: event.timestamp,
      outcome: "historical",
      deliveryOutcome: "historical",
    };
  }

  private eventKey(parentSessionId: string, agentId: string): string {
    return `${parentSessionId}:${agentId}`;
  }
}

export function shouldRefreshAgentTasks(event: Pick<SessionEvent, "type">): boolean {
  return ![
    "assistant.intent",
    "assistant.message_delta",
    "assistant.reasoning",
    "assistant.reasoning_delta",
    "skill.invoked",
    "tool.execution_progress",
  ].includes(event.type);
}
