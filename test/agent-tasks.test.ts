import assert from "node:assert/strict";
import test from "node:test";
import type { SessionEvent } from "@github/copilot-sdk";
import {
  AgentTasksAdapter,
  shouldRefreshAgentTasks,
  type AgentTaskSession,
} from "../src/main/agent-tasks.js";

const parentSessionId = "parent-session";
const agentTaskId = "child-agent";
const conversationId = "11111111-1111-4111-8111-111111111111";

function provider(session: AgentTaskSession) {
  return {
    projectAgentTaskSession: (projectId: string) =>
      projectId === "project-a" ? session : undefined,
    onAgentTaskEvent: () => () => {},
  };
}

function context() {
  return {
    filePath: "C:\\projects\\a\\demo.yaml",
    version: "a".repeat(64),
    project: { id: "project-a" },
  } as never;
}

function metadata() {
  let messages: unknown[] = [];
  return {
    syncAgentTasks: async () => {},
    recordAgentTaskMessages: async (_context: unknown, _parent: string, value: Array<{ message: unknown }>) => {
      messages = value.map(({ message }) => message);
    },
    transcript: async () => ({ messages }),
    agentTaskBinding: async () => ({
      sessionId: conversationId,
      parentChatId: "project:project-a:chat",
      parentSessionId,
      agentTaskId,
      conversationRevision: 2,
      canvas: { type: "project" as const, instanceId: "canvas-a" },
    }),
  } as never;
}

function event(type: "user.message" | "assistant.message", id: string, content: string): SessionEvent {
  return {
    type,
    id,
    agentId: agentTaskId,
    parentId: null,
    timestamp: "2026-11-30T00:00:00.000Z",
    data: type === "user.message"
      ? { content }
      : { content, messageId: id },
  } as SessionEvent;
}

test("agent task transcript keeps only events owned by the child agent ID", async () => {
  const events = [
    event("user.message", "child-user", "Child request"),
    event("assistant.message", "child-assistant", "Child response"),
    (({ agentId: _agentId, ...root }) =>
      root)(event("assistant.message", "root", "Parent response") as SessionEvent & { agentId: string }),
    { ...event("assistant.message", "other", "Other child"), agentId: "other-child" },
  ];
  const session = {
    sessionId: parentSessionId,
    rpc: {
      tasks: {
        list: async () => ({ tasks: [] }),
        getProgress: async () => ({}),
        sendMessage: async () => ({ sent: true }),
      },
    },
    getEvents: async () => events,
  };
  const adapter = new AgentTasksAdapter(provider(session), metadata());

  adapter.observe({
    projectId: "project-a",
    parentSessionId,
    event: event("assistant.message", "observed", "Observed before read"),
  });
  const transcript = await adapter.transcript(context(), {
    owner: {
      ownerType: "project",
      ownerId: "project-a",
      projectFilePath: "C:\\projects\\a\\demo.yaml",
    },
    conversationId,
    expectedProjectVersion: "a".repeat(64),
  });

  assert.deepEqual(transcript?.messages.map((message) => [message.role, message.text]), [
    ["assistant", "Observed before read"],
    ["user", "Child request"],
    ["assistant", "Child response"],
  ]);
});

test("agent task send reports native SDK success and failure", async () => {
  const sentMessages: string[] = [];
  let sent = true;
  const session: AgentTaskSession = {
    sessionId: parentSessionId,
    rpc: {
      tasks: {
        list: async () => ({ tasks: [] }),
        getProgress: async () => ({}),
        sendMessage: async ({ id, message }) => {
          assert.equal(id, agentTaskId);
          sentMessages.push(message);
          return sent ? { sent: true } : { sent: false, error: "Agent is no longer active." };
        },
      },
    },
    getEvents: async () => [],
  };
  const adapter = new AgentTasksAdapter(provider(session), metadata());
  const route = { conversationId } as never;

  assert.deepEqual(await adapter.send(context(), route, "Continue"), { sent: true });
  sent = false;
  assert.deepEqual(await adapter.send(context(), route, "Try again"), {
    sent: false,
    error: "Agent is no longer active.",
  });
  assert.deepEqual(sentMessages, ["Continue", "Try again"]);
});

test("agent task refresh syncs only tasks reported by the runtime", async () => {
  const synced: unknown[] = [];
  const taskMetadata = {
    recordAgentTaskMessages: async () => {},
    syncAgentTasks: async (_context: unknown, sessionId: string, tasks: unknown[]) => {
      assert.equal(sessionId, parentSessionId);
      synced.push(...tasks);
    },
  };
  const session: AgentTaskSession = {
    sessionId: parentSessionId,
    rpc: {
      tasks: {
        list: async () => ({
          tasks: [
            {
              type: "agent",
              id: agentTaskId,
              description: "Inspect the Project",
              status: "running",
              startedAt: "2026-11-30T00:00:00.000Z",
              prompt: "Inspect",
            },
            { type: "shell", id: "shell-a" },
          ],
        }),
        getProgress: async ({ id }) => ({ type: "agent", id }),
        sendMessage: async () => ({ sent: true }),
      },
    },
    getEvents: async () => [],
  };
  await new AgentTasksAdapter(provider(session), taskMetadata as never).refresh(context());
  assert.equal(synced.length, 1);
});

test("agent task event refresh filters deltas and coalesces overlapping meaningful events", async () => {
  assert.equal(shouldRefreshAgentTasks({ type: "assistant.message_delta" } as never), false);
  assert.equal(shouldRefreshAgentTasks({ type: "assistant.reasoning_delta" } as never), false);
  assert.equal(shouldRefreshAgentTasks({ type: "tool.execution_progress" } as never), false);
  assert.equal(shouldRefreshAgentTasks({ type: "assistant.message" } as never), true);

  let listCalls = 0;
  let releaseFirst!: () => void;
  const firstList = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const session: AgentTaskSession = {
    sessionId: parentSessionId,
    rpc: {
      tasks: {
        list: async () => {
          listCalls += 1;
          if (listCalls === 1) await firstList;
          return { tasks: [] };
        },
        getProgress: async () => ({}),
        sendMessage: async () => ({ sent: true }),
      },
    },
    getEvents: async () => [],
  };
  const adapter = new AgentTasksAdapter(provider(session), {
    syncAgentTasks: async () => {},
    recordAgentTaskMessages: async () => {},
  } as never);

  const first = adapter.refreshAfterEvent(context(), { type: "assistant.message" } as never);
  const second = adapter.refreshAfterEvent(context(), { type: "session.idle" } as never);
  assert.equal(listCalls, 1);
  releaseFirst();
  await Promise.all([first, second]);
  assert.equal(listCalls, 2);
  await adapter.refreshAfterEvent(context(), { type: "assistant.message_delta" } as never);
  assert.equal(listCalls, 2);
});
