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
  assert.equal(result.coverage.find((item) => item.source === "packs")?.complete, true);
  const json = JSON.stringify(result);
  assert.doesNotMatch(json, /projectFilePath|C:\\\\|prompt|transcript|browser evidence|grants/iu);
});

test("pack inventory diagnostics stay on draft rows without failing source coverage", async () => {
  const handlers = new Map<string, (event: IpcMainInvokeEvent) => unknown>();
  registerDirectorIpc({
    ipcMain: { handle: (channel: string, handler: (event: IpcMainInvokeEvent) => unknown) =>
      handlers.set(channel, handler) } as never,
    requireTrustedWindow: () => ({}),
    listRecentProjects: async () => ({ entries: [], error: null }),
    getOpenProject: () => null,
    resolveProject: async () => null as never,
    metadata: { listConversations: async () => [] } as never,
    agentTasks: {
      refresh: async () => {},
      refreshPack: async () => {},
      listPackConversations: async () => [],
    } as never,
    listPackInventory: async () => [{
      ownerId: "legacy-workspace",
      label: "Legacy Component Pack",
      lifecycle: "draft",
      packKind: "components",
      revision: 0,
      state: "unknown",
      updatedAt: "2026-12-11T00:00:00.000Z",
      diagnostic: "consumerManifestPath: invalid",
    }, {
      ownerId: "azure-icons",
      label: "Azure",
      lifecycle: "accepted",
      packKind: "icons",
      revision: 0,
      state: "completed",
      updatedAt: "2026-12-11T00:00:00.000Z",
      version: "1.0.0",
    }],
    listPackOwners: async () => [],
    copilotStatus: () => ({ state: "ready", ready: true, message: "", models: [] }),
    onInvalidate: () => {},
    now: () => Date.parse("2026-12-11T00:00:00.000Z"),
  });
  const result = await handlers.get(directorIpcChannels.load)!({} as never) as DirectorProjection;
  assert.equal(result.coverage.find((item) => item.source === "packs")?.complete, true);
  assert.equal(result.work.find((row) => row.ownerId === "legacy-workspace")?.state, "unknown");
  assert.equal(result.work.find((row) => row.ownerId === "azure-icons")?.state, "completed");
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

for (const [status, expected] of [
  ["running", "running"],
  ["failed", "failed"],
] as const) {
  test(`Director projection maps a ${status} Pack timeline entry to ${expected}`, async () => {
    const handlers = new Map<string, (event: IpcMainInvokeEvent) => unknown>();
    registerDirectorIpc({
      ipcMain: {
        handle: (channel: string, handler: (event: IpcMainInvokeEvent) => unknown) =>
          handlers.set(channel, handler),
      } as never,
      requireTrustedWindow: () => ({}),
      listRecentProjects: async () => ({ entries: [], error: null }),
      getOpenProject: () => null,
      resolveProject: async () => null as never,
      metadata: { listConversations: async () => [] } as never,
      agentTasks: {
        refresh: async () => {},
        refreshPack: async () => {},
        listPackConversations: async () => [],
      } as never,
      listPackInventory: async () => [{
        ownerId: "icon-pack",
        label: "Azure Icons",
        lifecycle: "draft",
        packKind: "icons",
        revision: 2,
        state: "idle",
        updatedAt: "2026-12-01T11:00:00.000Z",
      }],
      listPackOwners: async () => [{ packId: "icon-pack", packLabel: "Azure Icons", packKind: "icons" }],
      listDirectorTimeline: () => [{
        id: `entry-${status}`,
        requestId: `request-${status}`,
        ownerId: "icon-pack",
        ownerKind: "pack",
        ownerLabel: "Azure Icons",
        routeKey: "pack:icon-pack",
        target: { kind: "pack", packId: "icon-pack", lifecycle: "draft" },
        userMessage: "Build the Pack.",
        status,
        assistantUpdates: [],
        createdAt: "2026-12-01T11:58:00.000Z",
        updatedAt: "2026-12-01T11:59:00.000Z",
      }],
      copilotStatus: () => ({ state: "ready", ready: true, message: "", models: [] }),
      onInvalidate: () => {},
      now: () => now,
    });

    const result = await handlers.get(directorIpcChannels.load)!({} as IpcMainInvokeEvent) as DirectorProjection;
    assert.equal(result.owners.find((owner) => owner.id === "icon-pack")?.state, expected);
    const rows = result.work.filter((row) => row.ownerId === "icon-pack");
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.state, expected);
    assert.equal(rows[0]?.routeKey, "pack:icon-pack");
    assert.notEqual(rows[0]?.id, "pack:icon-pack:workspace");
  });
}

test("Director Pack owner keeps Needs you priority over a running timeline entry", async () => {
  const handlers = new Map<string, (event: IpcMainInvokeEvent) => unknown>();
  registerDirectorIpc({
    ipcMain: {
      handle: (channel: string, handler: (event: IpcMainInvokeEvent) => unknown) =>
        handlers.set(channel, handler),
    } as never,
    requireTrustedWindow: () => ({}),
    listRecentProjects: async () => ({ entries: [], error: null }),
    getOpenProject: () => null,
    resolveProject: async () => null as never,
    metadata: { listConversations: async () => [] } as never,
    agentTasks: {
      refresh: async () => {},
      refreshPack: async () => {},
      listPackConversations: async () => [record({
        id: "pack-needs-you",
        ownerId: "icon-pack",
        ownerType: "pack",
        taskState: "failed",
        status: "needs-you",
      })],
    } as never,
    listPackInventory: async () => [{
      ownerId: "icon-pack",
      label: "Azure Icons",
      lifecycle: "draft",
      packKind: "icons",
      revision: 2,
      state: "idle",
      updatedAt: "2026-12-01T11:00:00.000Z",
    }],
    listPackOwners: async () => [{
      packId: "icon-pack",
      packLabel: "Azure Icons",
      packKind: "icons",
    }],
    listDirectorTimeline: () => [{
      id: "entry-running",
      requestId: "request-running",
      ownerId: "icon-pack",
      ownerKind: "pack",
      ownerLabel: "Azure Icons",
      routeKey: "pack:icon-pack",
      target: { kind: "pack", packId: "icon-pack", lifecycle: "draft" },
      userMessage: "Build the Pack.",
      status: "running",
      assistantUpdates: [],
      createdAt: "2026-12-01T11:58:00.000Z",
      updatedAt: "2026-12-01T11:59:00.000Z",
    }],
    copilotStatus: () => ({ state: "ready", ready: true, message: "", models: [] }),
    onInvalidate: () => {},
    now: () => now,
  });

  test("Director projection includes pending inbox decisions in Needs you", async () => {
    const handlers = new Map<string, (event: IpcMainInvokeEvent) => unknown>();
    registerDirectorIpc({
      ipcMain: {
        handle: (channel: string, handler: (event: IpcMainInvokeEvent) => unknown) =>
          handlers.set(channel, handler),
      } as never,
      requireTrustedWindow: () => ({}),
      listRecentProjects: async () => ({ entries: [], error: null }),
      getOpenProject: () => null,
      resolveProject: async () => null as never,
      metadata: { listConversations: async () => [] } as never,
      agentTasks: {
        refresh: async () => {},
        refreshPack: async () => {},
        listPackConversations: async () => [],
      } as never,
      listPackInventory: async () => [{
        ownerId: "icon-pack",
        label: "Azure",
        lifecycle: "draft",
        packKind: "icons",
        revision: 2,
        state: "idle",
        updatedAt: "2026-12-01T11:00:00.000Z",
      }],
      listPackOwners: async () => [],
      listPendingDecisions: () => [{
        id: "browser-approval:origin-1",
        sourceKind: "browser-approval",
        sourceId: "origin-1",
        owner: {
          id: "pack:icon-pack",
          kind: "pack",
          label: "Pack icon-pack",
          routeKey: "pack:icon-pack",
        },
        question: "Allow access to iconcloud.design?",
        reason: "The Pack needs site access.",
        actions: [{ id: "allow", label: "Allow" }],
        state: "pending",
        revision: 1,
        createdAt: "2026-12-01T11:58:00.000Z",
        updatedAt: "2026-12-01T11:59:00.000Z",
        actionable: true,
      }],
      copilotStatus: () => ({ state: "ready", ready: true, message: "", models: [] }),
      onInvalidate: () => {},
    });
    const result = await handlers.get(directorIpcChannels.load)!(
      {} as IpcMainInvokeEvent,
    ) as DirectorProjection;
    assert.equal(result.owners.find((owner) => owner.id === "icon-pack")?.state, "needs-you");
    assert.ok(result.work.some((row) =>
      row.ownerId === "icon-pack" && row.state === "needs-you" &&
      row.id === "decision:browser-approval:origin-1"));
  });

  const result = await handlers.get(directorIpcChannels.load)!(
    {} as IpcMainInvokeEvent,
  ) as DirectorProjection;
  assert.equal(result.owners.find((owner) => owner.id === "icon-pack")?.state, "needs-you");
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

test("Director load is cached, coalesced, and refreshed after invalidate", async () => {
  const handlers = new Map<string, (event: IpcMainInvokeEvent) => unknown>();
  let inventoryCalls = 0;
  let refreshPackCalls = 0;
  let clock = now;
  const registered = registerDirectorIpc({
    ipcMain: { handle: (
      channel: string,
      handler: (event: IpcMainInvokeEvent) => unknown,
    ) => handlers.set(channel, handler) } as never,
    requireTrustedWindow: () => ({}),
    listRecentProjects: async () => ({ entries: [], error: null }),
    getOpenProject: () => null,
    resolveProject: async () => null as never,
    metadata: { listConversations: async () => [] } as never,
    agentTasks: {
      refresh: async () => {},
      refreshPack: async () => { refreshPackCalls += 1; },
      listPackConversations: async () => [],
    } as never,
    listPackInventory: async () => {
      inventoryCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return [];
    },
    listPackOwners: async () => [],
    copilotStatus: () => ({ state: "ready", ready: true, message: "", models: [] }),
    onInvalidate: () => {},
    now: () => clock,
    coverageTtlMs: 30_000,
  });

  const [first, second] = await Promise.all([registered.load(), registered.load()]);
  assert.equal(first, second);
  assert.equal(inventoryCalls, 1);
  assert.equal(await handlers.get(directorIpcChannels.load)!({} as never), first);
  assert.equal(inventoryCalls, 1);
  assert.equal(refreshPackCalls, 0);

  clock += 60_000;
  const cached = await registered.load();
  assert.notStrictEqual(cached, first);
  assert.equal(inventoryCalls, 1);
  assert.equal(
    Date.parse(cached.coverage[0]?.expiresAt ?? ""),
    clock + 30_000,
  );

  registered.invalidate();
  await registered.load();
  assert.equal(inventoryCalls, 2);
});

test("Director projection attaches live Pack browser activity to the owning running Pack row only", async () => {
  const handlers = new Map<string, (event: IpcMainInvokeEvent) => unknown>();
  registerDirectorIpc({
    ipcMain: {
      handle: (channel: string, handler: (event: IpcMainInvokeEvent) => unknown) =>
        handlers.set(channel, handler),
    } as never,
    requireTrustedWindow: () => ({}),
    listRecentProjects: async () => ({ entries: [], error: null }),
    getOpenProject: () => null,
    resolveProject: async () => null as never,
    metadata: { listConversations: async () => [] } as never,
    agentTasks: {
      refresh: async () => {},
      refreshPack: async () => {},
      listPackConversations: async () => [],
    } as never,
    listPackInventory: async () => [
      {
        ownerId: "icon-pack",
        label: "Azure Icons",
        lifecycle: "draft",
        packKind: "icons",
        revision: 2,
        state: "running",
        updatedAt: "2026-12-01T11:59:00.000Z",
      },
      {
        ownerId: "other-pack",
        label: "Other Pack",
        lifecycle: "draft",
        packKind: "icons",
        revision: 1,
        state: "idle",
        updatedAt: "2026-12-01T11:50:00.000Z",
      },
    ],
    listPackOwners: async () => [],
    getPackBrowserActivity: () => ({
      browserId: "b-1",
      tabId: "tab-1",
      site: "iconcloud.design",
      pageLabel: "Fluent Icons",
      thumbnailDataUrl: "data:image/jpeg;base64,abc",
      ownerId: "icon-pack",
      ownerGeneration: 1,
    }),
    copilotStatus: () => ({ state: "ready", ready: true, message: "", models: [] }),
    onInvalidate: () => {},
  });
  const result = await handlers.get(directorIpcChannels.load)!(
    {} as IpcMainInvokeEvent,
  ) as DirectorProjection;
  const iconRow = result.work.find((row) => row.ownerId === "icon-pack");
  const otherRow = result.work.find((row) => row.ownerId === "other-pack");
  assert.equal(iconRow?.browserActivity?.site, "iconcloud.design");
  assert.equal(iconRow?.browserActivity?.pageLabel, "Fluent Icons");
  assert.equal(iconRow?.browserActivity?.thumbnailDataUrl, "data:image/jpeg;base64,abc");
  assert.equal(otherRow?.browserActivity, undefined);
});

test("Director projection labels an active Pack workspace before a creation task exists", async () => {
  const handlers = new Map<string, (event: IpcMainInvokeEvent) => unknown>();
  registerDirectorIpc({
    ipcMain: {
      handle: (channel: string, handler: (event: IpcMainInvokeEvent) => unknown) =>
        handlers.set(channel, handler),
    } as never,
    requireTrustedWindow: () => ({}),
    listRecentProjects: async () => ({ entries: [], error: null }),
    getOpenProject: () => null,
    resolveProject: async () => null as never,
    metadata: { listConversations: async () => [] } as never,
    agentTasks: {
      refresh: async () => {},
      refreshPack: async () => {},
      listPackConversations: async () => [],
    } as never,
    listPackInventory: async () => [{
      ownerId: "icon-pack",
      label: "Fluent UI System Icons",
      lifecycle: "draft",
      packKind: "icons",
      revision: 1,
      state: "running",
      updatedAt: "2026-12-01T11:59:00.000Z",
      statusMessage: "Pack agent working",
      iconCount: 0,
    }],
    listPackOwners: async () => [],
    copilotStatus: () => ({ state: "ready", ready: true, message: "", models: [] }),
    onInvalidate: () => {},
  });
  const result = await handlers.get(directorIpcChannels.load)!(
    {} as IpcMainInvokeEvent,
  ) as DirectorProjection;
  assert.equal(result.work[0]?.label, "Fluent UI System Icons");
  assert.equal(result.work[0]?.description, "Pack agent working");
  assert.equal(result.work[0]?.progressMessage, "Pack agent working");
  assert.equal(result.work[0]?.state, "running");
});

for (const [state, expected] of [
  ["completed", "completed"],
  ["failed", "failed"],
  ["interrupted", "interrupted"],
] as const) {
  test(`Director projection preserves terminal Pack inventory state ${state}`, async () => {
    const handlers = new Map<string, (event: IpcMainInvokeEvent) => unknown>();
    registerDirectorIpc({
      ipcMain: {
        handle: (channel: string, handler: (event: IpcMainInvokeEvent) => unknown) =>
          handlers.set(channel, handler),
      } as never,
      requireTrustedWindow: () => ({}),
      listRecentProjects: async () => ({ entries: [], error: null }),
      getOpenProject: () => null,
      resolveProject: async () => null as never,
      metadata: { listConversations: async () => [] } as never,
      agentTasks: {
        refresh: async () => {},
        refreshPack: async () => {},
        listPackConversations: async () => [],
      } as never,
      listPackInventory: async () => [{
        ownerId: "icon-pack",
        label: "Fluent UI System Icons",
        lifecycle: "draft",
        packKind: "icons",
        revision: 1,
        state,
        updatedAt: "2026-12-01T11:59:00.000Z",
      }],
      listPackOwners: async () => [],
      copilotStatus: () => ({ state: "ready", ready: true, message: "", models: [] }),
      onInvalidate: () => {},
    });
    const result = await handlers.get(directorIpcChannels.load)!(
      {} as IpcMainInvokeEvent,
    ) as DirectorProjection;
    assert.equal(result.work[0]?.state, expected);
  });
}

