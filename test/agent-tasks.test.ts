import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import type { SessionEvent } from "@microsoft/copilot-sdk";
import {
  AgentTasksAdapter,
  shouldRefreshAgentTasks,
  type AgentTaskSession,
} from "../src/main/agent-tasks.js";
import { PackTaskMetadataStore } from "../src/main/pack-task-store.js";
import { makeTestDirectory } from "./helpers.js";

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

test("agent task lookup recovers an idle child response from owned events", async () => {
  const childEvent = event("assistant.message", "child-response", "Idle candidate");
  const session: AgentTaskSession = {
    sessionId: parentSessionId,
    rpc: {
      tasks: {
        list: async () => ({
          tasks: [{
            type: "agent",
            id: agentTaskId,
            description: "Build",
            status: "idle",
            startedAt: "2026-11-30T00:00:00.000Z",
            prompt: "Build",
          }],
        }),
        getProgress: async () => ({}),
        sendMessage: async () => ({ sent: true }),
      },
    },
    getEvents: async () => [
      childEvent,
      { ...event("assistant.message", "other-response", "Other response"), agentId: "other-agent" },
    ],
  };
  const adapter = new AgentTasksAdapter(provider(session), metadata());
  const task = await adapter.task(context(), agentTaskId);
  assert.equal(task?.latestResponse, "Idle candidate");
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

test("Pack child tasks sync real SDK tasks, filter transcripts, enforce owner isolation, and report send failures", async () => {
  const scratchRoot = (await makeTestDirectory(undefined, ".test-pack-tasks-")).path;
  try {
    const packA = { packId: "pack-a", packLabel: "Pack A", packKind: "components" as const };
    const packB = { packId: "pack-b", packLabel: "Pack B", packKind: "icons" as const };
    const packSessionId = "pack-parent-session";
    const packAgentId = "pack-child-agent";
    let sessionActive = true;
    const sentMessages: string[] = [];
    let sendSucceeds = true;

    const session: AgentTaskSession = {
      sessionId: packSessionId,
      rpc: {
        tasks: {
          list: async () => ({
            tasks: [{
              type: "agent",
              id: packAgentId,
              displayName: "Inspect target site",
              description: "Inspect target site",
              status: "running",
              startedAt: "2026-12-01T00:00:00.000Z",
              prompt: "Inspect",
            }],
          }),
          getProgress: async ({ id }) => ({ type: "agent", id }),
          sendMessage: async ({ id, message }) => {
            assert.equal(id, packAgentId);
            sentMessages.push(message);
            return sendSucceeds ? { sent: true } : { sent: false, error: "Pack child task stopped." };
          },
        },
      },
      getEvents: async () => [
        {
          ...event("user.message", "pack-child-user", "Scan the nav"),
          agentId: packAgentId,
        } as SessionEvent,
        {
          ...event("assistant.message", "pack-child-assistant", "Found 4 items"),
          agentId: packAgentId,
        } as SessionEvent,
        {
          ...event("assistant.message", "other-child-msg", "Foreign child"),
          agentId: "other-agent",
        } as SessionEvent,
      ],
    };

    const packStore = new PackTaskMetadataStore(scratchRoot);
    const adapter = new AgentTasksAdapter(
      {
        projectAgentTaskSession: () => undefined,
        packAgentTaskSession: (packId) => (sessionActive && packId === "pack-a" ? session : undefined),
        onAgentTaskEvent: () => () => {},
      },
      metadata(),
      packStore,
    );

    adapter.observe({
      ownerType: "pack",
      ownerId: "pack-a",
      packId: "pack-a",
      parentSessionId: packSessionId,
      event: {
        ...event("assistant.message", "pack-observed", "Observed Pack child event"),
        agentId: packAgentId,
      } as SessionEvent,
    });
    await adapter.refreshPack(packA);

    const records = await adapter.listPackConversations(packA);
    assert.equal(records.length, 1);
    const taskRecord = records[0]!;
    assert.equal(taskRecord.ownerType, "pack");
    assert.equal(taskRecord.ownerId, "pack-a");
    assert.equal(taskRecord.parentChatId, "pack:pack-a");
    assert.equal(taskRecord.agentTaskId, packAgentId);
    assert.equal(taskRecord.status, "running");

    const transcript = await adapter.packTranscript(packA, {
      owner: { ownerType: "pack", ownerId: "pack-a" },
      conversationId: taskRecord.id,
    });
    assert.deepEqual(transcript?.messages.map((m) => [m.role, m.text]), [
      ["user", "Scan the nav"],
      ["assistant", "Found 4 items"],
      ["assistant", "Observed Pack child event"],
    ]);

    // Cross-owner isolation: Pack B cannot read Pack A's transcript or route Pack A's task.
    await assert.rejects(
      () => adapter.packTranscript(packB, {
        owner: { ownerType: "pack", ownerId: "pack-a" },
        conversationId: taskRecord.id,
      }),
      /owner does not match/,
    );
    assert.equal(await adapter.packTranscript(packB, {
      owner: { ownerType: "pack", ownerId: "pack-b" },
      conversationId: taskRecord.id,
    }), null);

    // Route and send message to Pack child task.
    const route = await adapter.setPackConversationRoute(packA, {
      owner: { ownerType: "pack", ownerId: "pack-a" },
      conversationId: taskRecord.id,
      recipientId: taskRecord.sessionId!,
      canvasInstanceId: "pack-a",
      expectedConversationRevision: 0,
    });
    assert.deepEqual(await adapter.sendPack(packA, route, "Continue scan"), { sent: true });
    sendSucceeds = false;
    assert.deepEqual(await adapter.sendPack(packA, route, "Retry"), {
      sent: false,
      error: "Pack child task stopped.",
    });
    assert.deepEqual(sentMessages, ["Continue scan", "Retry"]);

    // Cross-owner route rejection on sendPack.
    await assert.rejects(
      () => adapter.sendPack(packB, route, "Wrong owner"),
      /does not belong to the resolved Pack/,
    );

    // Mismatched canvasInstanceId rejection on sendPack.
    await assert.rejects(
      () => adapter.sendPack(packA, { ...route, canvasInstanceId: "pack-b" }, "Wrong canvas"),
      /Canvas does not belong to this Pack/,
    );

    // Route back to the Pack parent; both the stale child route and the parent-recipient route must reject sendPack.
    const parentRoute = await adapter.setPackConversationRoute(packA, {
      owner: { ownerType: "pack", ownerId: "pack-a" },
      conversationId: taskRecord.id,
      recipientId: "pack:pack-a",
      canvasInstanceId: "pack-a",
      expectedConversationRevision: route.conversationRevision,
    });
    await assert.rejects(
      () => adapter.sendPack(packA, route, "Stale route"),
      /route is out of date/,
    );
    await assert.rejects(
      () => adapter.sendPack(packA, parentRoute, "Parent recipient"),
      /not this child task/,
    );

    // Absent parent session reconciles persisted running tasks to interrupted without restarting anything.
    sessionActive = false;
    const childRouteAfterParent = await adapter.setPackConversationRoute(packA, {
      owner: { ownerType: "pack", ownerId: "pack-a" },
      conversationId: taskRecord.id,
      recipientId: taskRecord.sessionId!,
      canvasInstanceId: "pack-a",
      expectedConversationRevision: parentRoute.conversationRevision,
    });
    await assert.rejects(
      () => adapter.sendPack(packA, childRouteAfterParent, "After disconnect"),
      /Pack parent agent session is no longer active/,
    );
    await adapter.refreshPack(packA);
    const reconciledAfterAbsent = await adapter.listPackConversations(packA);
    assert.equal(reconciledAfterAbsent[0]?.taskState, "interrupted");
    assert.equal(reconciledAfterAbsent[0]?.status, "interrupted");

    // Replaced parent session also reconciles running and idle tasks from the previous parent session to interrupted.
    sessionActive = true;
    await adapter.refreshPack(packA);
    assert.equal((await adapter.listPackConversations(packA))[0]?.taskState, "running");

    // Seed an idle task under the active session, then verify absent-parent and replaced-parent reconciliation.
    const idleSession: AgentTaskSession = {
      sessionId: packSessionId,
      rpc: {
        tasks: {
          list: async () => ({
            tasks: [{
              type: "agent",
              id: packAgentId,
              displayName: "Inspect target site",
              description: "Inspect target site",
              status: "idle",
              startedAt: "2026-12-01T00:00:00.000Z",
              prompt: "Inspect",
            }],
          }),
          getProgress: async ({ id }) => ({ type: "agent", id }),
          sendMessage: async () => ({ sent: true }),
        },
      },
      getEvents: async () => [],
    };
    const idleAdapter = new AgentTasksAdapter(
      {
        projectAgentTaskSession: () => undefined,
        packAgentTaskSession: (packId) => (sessionActive && packId === "pack-a" ? idleSession : undefined),
        onAgentTaskEvent: () => () => {},
      },
      metadata(),
      packStore,
    );
    await idleAdapter.refreshPack(packA);
    assert.equal((await idleAdapter.listPackConversations(packA))[0]?.taskState, "idle");

    sessionActive = false;
    const globalRecords = await idleAdapter.listAllPackConversations([packA]);
    assert.equal(globalRecords[0]?.taskState, "interrupted");
    assert.equal(globalRecords[0]?.status, "interrupted");

    sessionActive = true;
    await idleAdapter.refreshPack(packA);
    assert.equal((await idleAdapter.listPackConversations(packA))[0]?.taskState, "idle");

    const replacementAdapter = new AgentTasksAdapter(
      {
        projectAgentTaskSession: () => undefined,
        packAgentTaskSession: (packId) => (packId === "pack-a" ? {
          sessionId: "pack-parent-session-2",
          rpc: {
            tasks: {
              list: async () => ({ tasks: [] }),
              getProgress: async () => ({}),
              sendMessage: async () => ({ sent: true }),
            },
          },
          getEvents: async () => [],
        } : undefined),
        onAgentTaskEvent: () => () => {},
      },
      metadata(),
      packStore,
    );
    await replacementAdapter.refreshPack(packA);
    const reconciledAfterReplace = await replacementAdapter.listPackConversations(packA);
    assert.equal(reconciledAfterReplace[0]?.taskState, "interrupted");
    assert.equal(reconciledAfterReplace[0]?.status, "interrupted");
  } finally {
    await rm(scratchRoot, { recursive: true, force: true });
  }
});
