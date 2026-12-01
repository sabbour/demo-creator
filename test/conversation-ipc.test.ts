import assert from "node:assert/strict";
import test from "node:test";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { registerConversationIpc } from "../src/main/conversation-ipc.js";
import type { ConversationRecord } from "../src/shared/conversation.js";

type Handler = (event: IpcMainInvokeEvent, value?: unknown) => unknown;

function record(sessionId: string | null, agentTaskId: string | null): ConversationRecord {
  const kind = sessionId ? "agent-task" as const : "parent" as const;
  return {
    id: sessionId ?? "project:project-a:chat",
    kind,
    ownerType: "project",
    ownerId: "project-a",
    ownerLabel: "Project A",
    parentChatId: "project:project-a:chat",
    sessionId,
    agentTaskId,
    recipientId: sessionId ?? "project:project-a:chat",
    status: "idle",
    label: sessionId ? "Task" : "Project chat",
    updatedAt: "2026-11-30T00:00:00.000Z",
    projectFilePath: "C:\\projects\\a\\demo.yaml",
    projectVersion: "a".repeat(64),
    conversationRevision: 0,
    canvas: { type: "project", instanceId: "canvas-a" },
  };
}

function harness(listError?: Error) {
  const handlers = new Map<string, Handler>();
  const resolved: Array<[string, boolean]> = [];
  const calls: string[] = [];
  const taskDeliveries: string[] = [];
  const parent = record(null, null);
  const task = record("11111111-1111-4111-8111-111111111111", "agent-task-a");
  const metadata = {
    listConversations: async () => {
      if (listError) throw listError;
      return [parent, task];
    },
    transcript: async (_context: unknown, request: { conversationId: string }) => {
      calls.push(`transcript:${request.conversationId}`);
      return { conversationId: request.conversationId, messages: [] };
    },
    setConversationRoute: async (_context: unknown, request: { recipientId: string }) => {
      calls.push(`route:${request.recipientId}`);
      return { recipientId: request.recipientId };
    },
  };
  registerConversationIpc({
    ipcMain: {
      handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
    } as Pick<IpcMain, "handle">,
    requireTrustedWindow: () => ({}) as never,
    listRecentProjects: async () => ({
      entries: [{ name: "Project A", projectFilePath: parent.projectFilePath! }],
      error: null,
    }),
    resolveProject: async (owner, openForRoute) => {
      resolved.push([owner.projectFilePath, openForRoute]);
      return {
        filePath: owner.projectFilePath,
        project: { id: "project-a", editions: [] },
        version: "a".repeat(64),
      } as never;
    },
    metadata: metadata as never,
    listPackConversations: async () => [],
    agentTasks: {
      refresh: async () => {},
      transcript: async () => null,
      send: async (_context: unknown, route: { recipientId: string }, message: string) => {
        taskDeliveries.push(`${route.recipientId}:${message}`);
        return { sent: true };
      },
    } as never,
  });
  return { handlers, resolved, calls, taskDeliveries, parent, task };
}

test("conversation IPC registers and resolves parent and task transcript requests", async () => {
  const { handlers, resolved, calls, parent, task } = harness();
  const event = {} as IpcMainInvokeEvent;
  assert.ok(handlers.has("conversation:list"));
  assert.ok(handlers.has("conversation:transcript"));
  assert.ok(handlers.has("conversation:route"));

  await handlers.get("conversation:transcript")!(event, {
    owner: {
      ownerType: "project",
      ownerId: parent.ownerId,
      projectFilePath: parent.projectFilePath,
    },
    conversationId: parent.id,
    expectedProjectVersion: "a".repeat(64),
  });
  await handlers.get("conversation:transcript")!(event, {
    owner: {
      ownerType: "project",
      ownerId: task.ownerId,
      projectFilePath: task.projectFilePath,
    },
    conversationId: task.id,
    expectedProjectVersion: "a".repeat(64),
  });

  assert.deepEqual(calls, [`transcript:${parent.id}`, `transcript:${task.id}`]);
  assert.deepEqual(resolved.map((entry) => entry[1]), [false, false]);
});

test("conversation route opens the requested recent Project before applying the task recipient", async () => {
  const { handlers, resolved, calls, taskDeliveries, task } = harness();
  await handlers.get("conversation:route")!({} as IpcMainInvokeEvent, {
    owner: {
      ownerType: "project",
      ownerId: task.ownerId,
      projectFilePath: task.projectFilePath,
    },
    conversationId: task.id,
    recipientId: task.sessionId,
    canvasInstanceId: "canvas-a",
    expectedProjectVersion: "a".repeat(64),
    expectedConversationRevision: 0,
    message: "Continue the task",
  });

  assert.equal(resolved[0]?.[1], true);
  assert.deepEqual(calls, [`route:${task.sessionId}`]);
  assert.deepEqual(taskDeliveries, [`${task.sessionId}:Continue the task`]);
});

test("conversation list reports the named Project read failure", async () => {
  const { handlers } = harness(new Error("metadata file is invalid"));
  await assert.rejects(
    async () => handlers.get("conversation:list")!({} as IpcMainInvokeEvent),
    /Project "Project A" conversations could not be loaded: metadata file is invalid/,
  );
});
