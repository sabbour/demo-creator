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

function harness(options: {
  failedProjectPaths?: Set<string>;
  packError?: Error;
  recentError?: string | null;
} = {}) {
  const handlers = new Map<string, Handler>();
  const resolved: Array<[string, boolean]> = [];
  const calls: string[] = [];
  const taskDeliveries: string[] = [];
  const parent = record(null, null);
  const task = record("11111111-1111-4111-8111-111111111111", "agent-task-a");
  const parentB: ConversationRecord = {
    ...record(null, null),
    id: "project:project-b:chat",
    ownerId: "project-b",
    ownerLabel: "Project B",
    parentChatId: "project:project-b:chat",
    recipientId: "project:project-b:chat",
    projectFilePath: "C:\\projects\\b\\demo.yaml",
  };
  const pack: ConversationRecord = {
    id: "pack:pack-a",
    kind: "agent-task",
    ownerType: "pack",
    ownerId: "pack-a",
    ownerLabel: "Pack A",
    parentChatId: "library:chat",
    sessionId: "22222222-2222-4222-8222-222222222222",
    agentTaskId: "pack-task-a",
    recipientId: "library:chat",
    status: "running",
    label: "Build Pack A",
    updatedAt: "2026-11-30T00:00:00.000Z",
    canvas: { type: "pack", instanceId: "pack-a", packWorkspaceId: "pack-a" },
  };
  const metadata = {
    listConversations: async (context: { filePath: string }) => {
      if (options.failedProjectPaths?.has(context.filePath)) {
        throw new Error("metadata file is invalid");
      }
      return context.filePath === parentB.projectFilePath ? [parentB] : [parent, task];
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
      entries: [
        { name: "Project A", projectFilePath: parent.projectFilePath! },
        { name: "Project B", projectFilePath: parentB.projectFilePath! },
      ],
      error: options.recentError ?? null,
    }),
    resolveProject: async (owner, openForRoute) => {
      resolved.push([owner.projectFilePath, openForRoute]);
      return {
        filePath: owner.projectFilePath,
        project: {
          id: owner.projectFilePath === parentB.projectFilePath ? "project-b" : "project-a",
          editions: [],
        },
        version: "a".repeat(64),
      } as never;
    },
    metadata: metadata as never,
    listPackConversations: async () => {
      if (options.packError) throw options.packError;
      return [pack];
    },
    agentTasks: {
      refresh: async () => {},
      transcript: async () => null,
      send: async (_context: unknown, route: { recipientId: string }, message: string) => {
        taskDeliveries.push(`${route.recipientId}:${message}`);
        return { sent: true };
      },
    } as never,
  });
  return { handlers, resolved, calls, taskDeliveries, parent, task, parentB, pack };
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

test("conversation list preserves healthy owners and returns a scoped Project retry", async () => {
  const { handlers, parent, parentB, pack } = harness({
    failedProjectPaths: new Set(["C:\\projects\\a\\demo.yaml"]),
  });
  const result = await handlers.get("conversation:list")!({} as IpcMainInvokeEvent) as {
    records: ConversationRecord[];
    errors: Array<{ ownerLabel: string; retry: unknown; message: string }>;
  };

  assert.deepEqual(result.records.map((record) => record.id).sort(), [
    pack.id,
    parentB.id,
  ].sort());
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0]?.ownerLabel, "Project A");
  assert.match(result.errors[0]!.message, /metadata file is invalid/);
  assert.deepEqual(result.errors[0]?.retry, {
    ownerType: "project",
    ownerLabel: "Project A",
    projectFilePath: parent.projectFilePath,
  });

  test("conversation Project Retry reloads only its failed owner", async () => {
    const failedProjectPaths = new Set(["C:\\projects\\a\\demo.yaml"]);
    const { handlers: initialHandlers, parent } = harness({
      failedProjectPaths,
    });
    const initial = await initialHandlers.get("conversation:list")!({} as IpcMainInvokeEvent) as {
      errors: Array<{ retry: unknown }>;
    };
    const retry = initial.errors[0]!.retry;
    const retryResult = await initialHandlers.get("conversation:list")!(
      {} as IpcMainInvokeEvent,
      retry,
    ) as { records: ConversationRecord[]; errors: unknown[] };
    assert.deepEqual(retryResult.records, []);
    assert.equal(retryResult.errors.length, 1);

    failedProjectPaths.clear();
    const recoveredResult = await initialHandlers.get("conversation:list")!(
      {} as IpcMainInvokeEvent,
      retry,
    ) as { records: ConversationRecord[]; errors: unknown[] };
    assert.deepEqual(recoveredResult.records.map((record) => record.id).sort(), [
      parent.id,
      "11111111-1111-4111-8111-111111111111",
    ].sort());
    assert.deepEqual(recoveredResult.errors, []);
  });
});

test("conversation list returns healthy Projects when Library loading fails", async () => {
  const { handlers, parent, task, parentB } = harness({
    packError: new Error("Library index unavailable"),
  });
  const result = await handlers.get("conversation:list")!({} as IpcMainInvokeEvent) as {
    records: ConversationRecord[];
    errors: Array<{ ownerType: string; retry: unknown }>;
  };

  assert.deepEqual(result.records.map((record) => record.id).sort(), [
    parent.id,
    task.id,
    parentB.id,
  ].sort());
  assert.equal(result.errors.length, 1);
  assert.deepEqual(result.errors[0], {
    ...result.errors[0],
    ownerType: "library",
    retry: { ownerType: "library" },
  });
});
