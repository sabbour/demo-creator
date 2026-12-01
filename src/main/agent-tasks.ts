import type { SessionEvent } from "@github/copilot-sdk";
import type { ChatMetadataStore } from "./chat-metadata-store.js";
import type { OpenProjectContext } from "./project-store.js";
import type {
  ConversationRoute,
  ConversationTranscript,
  ConversationTranscriptRequest,
} from "../shared/conversation.js";
import type { ChatHistoryEntry } from "../shared/chat.js";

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
      sendMessage(params: { id: string; message: string }): Promise<{
        sent: boolean;
        error?: string;
      }>;
    };
  };
  getEvents(): Promise<SessionEvent[]>;
}

export interface AgentTaskSessionProvider {
  projectAgentTaskSession(projectId: string): AgentTaskSession | undefined;
  onAgentTaskEvent(
    listener: (event: { projectId: string; parentSessionId: string; event: SessionEvent }) => void,
  ): () => void;
}

export class AgentTasksAdapter {
  private readonly events = new Map<string, SessionEvent[]>();

  constructor(
    private readonly provider: AgentTaskSessionProvider,
    private readonly metadata: ChatMetadataStore,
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

  async transcript(
    context: OpenProjectContext,
    request: ConversationTranscriptRequest,
  ): Promise<ConversationTranscript | null> {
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

  async send(
    context: OpenProjectContext,
    route: ConversationRoute,
    message: string,
  ): Promise<{ sent: boolean; error?: string }> {
    const binding = await this.metadata.agentTaskBinding(context, route.conversationId);
    if (!binding) return { sent: false, error: "The selected conversation is not an agent task." };
    const session = this.requireSession(context, binding.parentSessionId);
    return session.rpc.tasks.sendMessage({ id: binding.agentTaskId, message });
  }

  observe(event: { projectId: string; parentSessionId: string; event: SessionEvent }): void {
    const agentId = event.event.agentId;
    if (!agentId) return;
    const key = this.eventKey(event.parentSessionId, agentId);
    const existing = this.events.get(key) ?? [];
    const next = existing.some((item) => item.id === event.event.id)
      ? existing
      : [...existing, event.event];
    this.events.set(key, next);
  }

  private requireSession(context: OpenProjectContext, parentSessionId: string): AgentTaskSession {
    const session = this.provider.projectAgentTaskSession(context.project.id);
    if (!session || session.sessionId !== parentSessionId) {
      throw new Error("The Project parent agent session is no longer active.");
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
