import assert from "node:assert/strict";
import test from "node:test";
import type { IpcMainInvokeEvent } from "electron";
import { registerDirectorIpc } from "../src/main/director-ipc.js";
import {
  acceptDirectorProjection,
  directorIpcChannels,
  expireDirectorProjection,
  type DirectorProjection,
} from "../src/shared/director.js";
import type { ConversationRecord } from "../src/shared/conversation.js";

const now = Date.parse("2026-12-01T12:00:00.000Z");

function record(input: Partial<ConversationRecord> & Pick<ConversationRecord, "id" | "ownerId">): ConversationRecord {
  return {
    kind: "agent-task",
    ownerType: "project",
    ownerLabel: "Same name",
    parentChatId: `project:${input.ownerId}`,
    sessionId: input.id,
    agentTaskId: `task-${input.id}`,
    taskState: "running",
    recipientId: input.id,
    status: "running",
    label: "Current task",
    updatedAt: "2026-12-01T11:59:00.000Z",
    projectFilePath: `C:\\private\\${input.ownerId}\\demo.yaml`,
    projectVersion: "a".repeat(64),
    editionIds: ["edition-1"],
    canvas: { type: "project", instanceId: "canvas" },
    ...input,
  };
}

test("Director projection keeps stable owners and incomplete healthy coverage separate", async () => {
  const handlers = new Map<string, (event: IpcMainInvokeEvent) => unknown>();
  const projectA = record({ id: "task-a", ownerId: "project-a" });
  const projectB = record({ id: "task-b", ownerId: "project-b" });
  const recentOnly = record({
    id: "recent-parent",
    ownerId: "project-recent",
    kind: "parent",
    sessionId: null,
    agentTaskId: null,
    status: "idle",
  });
  const idle = record({
    id: "task-idle",
    ownerId: "project-b",
    taskState: "idle",
    status: "needs-you",
  });
  const contexts = new Map([
    ["C:\\projects\\a\\demo.yaml", {
      filePath: "C:\\projects\\a\\demo.yaml",
      project: { id: "project-a", name: "Same name", editions: [{ id: "edition-1" }] },
      version: "a".repeat(64),
    }],
    ["C:\\projects\\b\\demo.yaml", {
      filePath: "C:\\projects\\b\\demo.yaml",
      project: { id: "project-b", name: "Same name", editions: [{ id: "edition-1" }] },
      version: "b".repeat(64),
    }],
    ["C:\\projects\\recent\\demo.yaml", {
      filePath: "C:\\projects\\recent\\demo.yaml",
      project: { id: "project-recent", name: "Recent only", editions: [] },
      version: "c".repeat(64),
    }],
  ]);
  registerDirectorIpc({
    ipcMain: {
      handle: (channel: string, handler: (event: IpcMainInvokeEvent) => unknown) =>
        handlers.set(channel, handler),
    } as never,
    requireTrustedWindow: () => ({}),
    listRecentProjects: async () => ({
      entries: [...contexts.values()].map((context) => ({
        name: context.project.name,
        projectFilePath: context.filePath,
      })),
      error: null,
    }),
    getOpenProject: () => null,
    resolveProject: async (entry) => {
      if (entry.projectFilePath.includes("recent")) return contexts.get(entry.projectFilePath)! as never;
      return contexts.get(entry.projectFilePath)! as never;
    },
    metadata: {
      listConversations: async (context: { project: { id: string } }) => {
        if (context.project.id === "project-a") return [projectA];
        if (context.project.id === "project-b") return [projectB, idle];
        return [recentOnly];
      },
    } as never,
    agentTasks: {
      refresh: async () => {},
      refreshPack: async (owner: { packId: string }) => {
        if (owner.packId === "pack-a") throw new Error("C:\\private\\pack-cache is invalid");
      },
      listPackConversations: async () => [],
    } as never,
    listPackInventory: async () => [
      {
        ownerId: "pack-a",
        label: "Pack A",
        lifecycle: "draft",
        revision: 2,
        state: "running",
        updatedAt: "2026-12-01T11:58:00.000Z",
      },
      {
        ownerId: "pack-b",
        label: "Pack B",
        lifecycle: "draft",
        revision: 4,
        state: "idle",
        updatedAt: "2026-12-01T11:57:00.000Z",
      },
    ],
    listPackOwners: async () => [
      { packId: "pack-a", packLabel: "Pack A" },
      { packId: "pack-b", packLabel: "Pack B" },
    ],
    copilotStatus: () => ({ state: "ready", ready: true, message: "", models: [] }),
    onInvalidate: () => {},
    now: () => now,
  });

  const result = await handlers.get(directorIpcChannels.load)!({} as IpcMainInvokeEvent) as DirectorProjection;
  assert.deepEqual(result.owners.map((owner) => owner.id).sort(), [
    "pack-a", "pack-b", "project-a", "project-b",
  ]);
  assert.equal(result.owners.filter((owner) => owner.label === "Same name").length, 2);
  assert.equal(result.work.find((row) => row.taskId === "task-task-idle")?.state, "idle");
  assert.equal(result.coverage.find((item) => item.source === "projects")?.complete, true);
  assert.equal(result.coverage.find((item) => item.source === "packs")?.complete, false);
  const json = JSON.stringify(result);
  assert.doesNotMatch(json, /projectFilePath|C:\\\\|prompt|transcript|browser evidence|grants/iu);
});

test("Director projection includes a closed Project with verified unfinished work", async () => {
  const handlers = new Map<string, (event: IpcMainInvokeEvent) => unknown>();
  const task = record({ id: "unfinished", ownerId: "closed-project" });
  registerDirectorIpc({
    ipcMain: { handle: (channel: string, handler: (event: IpcMainInvokeEvent) => unknown) =>
      handlers.set(channel, handler) } as never,
    requireTrustedWindow: () => ({}),
    listRecentProjects: async () => ({
      entries: [{ name: "Closed", projectFilePath: "C:\\projects\\closed\\demo.yaml" }],
      error: null,
    }),
    getOpenProject: () => null,
    resolveProject: async () => ({
      filePath: "C:\\projects\\closed\\demo.yaml",
      project: { id: "closed-project", name: "Closed", editions: [] },
      version: "a".repeat(64),
    } as never),
    metadata: { listConversations: async () => [task] } as never,
    agentTasks: { refresh: async () => {}, refreshPack: async () => {}, listPackConversations: async () => [] } as never,
    listPackInventory: async () => [],
    listPackOwners: async () => [],
    copilotStatus: () => ({ state: "ready", ready: true, message: "", models: [] }),
    onInvalidate: () => {},
    now: () => now,
  });
  const result = await handlers.get(directorIpcChannels.load)!({} as IpcMainInvokeEvent) as DirectorProjection;
  assert.equal(result.owners[0]?.lifecycle, "closed");
  assert.equal(result.work[0]?.taskId, task.agentTaskId);
});

test("Director shared helpers expire evidence and reject an older replacement revision", () => {
  const current: DirectorProjection = {
    revision: 4,
    coverage: [{
      source: "projects",
      complete: true,
      availability: "current",
      observedAt: "2026-12-01T11:59:00.000Z",
      expiresAt: "2026-12-01T11:59:30.000Z",
    }],
    owners: [{
      id: "project-a",
      kind: "project",
      label: "A",
      routeKey: "project:project-a",
      source: "projects",
      lifecycle: "open",
      state: "running",
      availability: "current",
      lastUpdatedAt: "2026-12-01T11:59:00.000Z",
    }],
    work: [],
  };
  const expired = expireDirectorProjection(current, now);
  assert.equal(expired.owners[0]?.state, "unknown");
  assert.equal(expired.coverage[0]?.availability, "unknown");
  assert.equal(expired.coverage[0]?.complete, false);

  const late = { ...current, revision: 3 };
  assert.strictEqual(acceptDirectorProjection(current, late), current);
});
