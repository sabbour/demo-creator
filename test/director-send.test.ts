import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DirectorSendService,
  directorOwnerStreamEvent,
  directorPackTaskName,
  directorTimelineMaterialKey,
  type DirectorCoordinationTurnRequest,
  type DirectorSendOwnerBinding,
  chooseDirectorTarget,
} from "../src/main/director-send.js";
import {
  CopilotService,
  type DraftClient,
  type DraftSession,
} from "../src/main/copilot.js";
import type {
  ChatStreamEvent,
  ChatStreamPayload,
  ChatTaskBinding,
} from "../src/shared/chat-stream.js";
import { PackChatActivity } from "../src/renderer/pack-chat-activity.js";

test("Director resolves icon inventory to the icon Pack agent", () => {
  assert.equal(directorPackTaskName("icons"), "pack-icons-chat");
  assert.equal(directorPackTaskName("components"), "pack-components-chat");
});

test("Director Pack entries show a pending browser approval blocker", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-approval-"));
  const service = new DirectorSendService({
    userDataDirectory: dir,
    resolveOwner: async () => makeIconPackOwner(),
    prepareOwnerRequest: async (_owner, request) => ({
      instructions: "instructions",
      payloadPreview: request.message,
      summary: "Azure Icons",
      preparedHandle: {},
    }),
    dispatchOwnerRequest: async () => ({ accepted: true }),
    pendingBrowserApproval: () => ({ origin: "https://icons.example.test" }),
    runCoordinationTurn: async (turn: DirectorCoordinationTurnRequest) => {
      const state = turn.tools.find((tool) => tool.name === "director_get_work_state")!;
      const coordinate = turn.tools.find((tool) => tool.name === "director_coordinate_request")!;
      const snapshot = await state.handler!(undefined as never, {} as never) as {
        snapshotRevision: number;
      };
      await coordinate.handler!({
        snapshotRevision: snapshot.snapshotRevision,
        action: "start",
        reasonCode: "eligible",
      }, {} as never);
    },
  });

  test("Director browser approval blocker belongs only to the active Pack run", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "director-approval-runs-"));
    const service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async () => makeIconPackOwner(),
      prepareOwnerRequest: async (_owner, request) => ({
        instructions: "instructions",
        payloadPreview: request.message,
        summary: "Azure Icons",
        preparedHandle: {},
      }),
      dispatchOwnerRequest: async () => ({ accepted: true }),
      pendingBrowserApproval: () => ({ origin: "https://iconcloud.design" }),
      runCoordinationTurn: async (turn) => {
        const state = turn.tools.find((tool) => tool.name === "director_get_work_state")!;
        const coordinate = turn.tools.find((tool) => tool.name === "director_coordinate_request")!;
        const snapshot = await state.handler!(undefined as never, {} as never) as {
          snapshotRevision: number;
        };
        await coordinate.handler!({
          snapshotRevision: snapshot.snapshotRevision,
          action: "start",
          reasonCode: "eligible",
        }, {} as never);
      },
    });
    try {
      const send = async (message: string) => {
        const prepared = await service.prepareSend({
          target: {
            kind: "pack",
            packId: "icon-workspace-1",
            lifecycle: "draft",
            workspaceId: "icon-workspace-1",
          },
          message,
          modelId: "model",
        });
        return service.send({
          prepareId: prepared.prepareId,
          expectedRequestId: prepared.requestId,
        });
      };
      const oldRun = await send("Old run");
      await service.recordOwnerEvent({
        requestId: oldRun.requestId,
        ownerId: "icon-workspace-1",
        ownerEpoch: "icon-workspace-1:0",
        eventRevision: 1,
        state: "failed",
        statusLabel: "Failed",
        message: "Old failure details",
      });
      const newRun = await send("New run");
      const entries = (await service.load()).entries;
      const oldEntry = entries.find((entry) => entry.requestId === oldRun.requestId);
      const newEntry = entries.find((entry) => entry.requestId === newRun.requestId);
      assert.equal(oldEntry?.blockerMessage, undefined);
      assert.equal(oldEntry?.assistantUpdates.at(-1)?.message, "Old failure details");
      assert.match(newEntry?.blockerMessage ?? "", /Waiting for your approval/u);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  try {
    const prepared = await service.prepareSend({
      target: {
        kind: "pack",
        packId: "icon-workspace-1",
        lifecycle: "draft",
        workspaceId: "icon-workspace-1",
      },
      message: "Import icons.",
      modelId: "model",
    });
    const result = await service.send({
      prepareId: prepared.prepareId,
      expectedRequestId: prepared.requestId,
    });
    const entry = (await service.load()).entries[0];
    assert.equal(
      result.status === "running" ? entry?.blockerMessage : result.blockerMessage,
      "Waiting for your approval to open https://icons.example.test. Open the Decision inbox.",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Director coordination records a typed worker plan without starting it", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-worker-plan-"));
  const proposed = {
    id: "plan-pack-import",
    revision: 1,
    workers: [{
      workerId: "import-icons",
      ownerId: "icon-workspace-1",
      ownerKind: "pack" as const,
      ownerLabel: "Azure Icons",
      operation: "pack-chat",
      agent: "pack-icons-chat",
      input: "Import the approved icon source.",
      inputHash: "a".repeat(64),
      expectedSlot: "pack-result",
      dependencies: [],
      claims: [{ id: "pack-workspace:icon-workspace-1", access: "write" as const }],
    }],
  };
  let dispatches = 0;
  try {
    const service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async () => makeIconPackOwner(),
      prepareOwnerRequest: async (_owner, request) => ({
        instructions: "instructions",
        payloadPreview: request.message,
        summary: "Azure Icons",
        preparedHandle: {},
      }),
      dispatchOwnerRequest: async () => {
        dispatches += 1;
        return { accepted: true };
      },
      runCoordinationTurn: async (turn) => {
        const state = turn.tools.find((item) => item.name === "director_get_work_state")!;
        const propose = turn.tools.find((item) => item.name === "director_propose_worker_plan")!;
        const coordinate = turn.tools.find((item) => item.name === "director_coordinate_request")!;
        const snapshot = await state.handler!(undefined as never, {} as never) as {
          snapshotRevision: number;
        };
        await propose.handler!(proposed, {} as never);
        await coordinate.handler!({
          snapshotRevision: snapshot.snapshotRevision,
          action: "queue",
          reasonCode: "dependency",
          blockerIds: [],
        }, {} as never);
      },
    });
    const prepared = await service.prepareSend({
      target: {
        kind: "pack",
        packId: "icon-workspace-1",
        lifecycle: "draft",
        workspaceId: "icon-workspace-1",
      },
      message: "Split this Pack work.",
      modelId: "model",
    });
    await service.send({
      prepareId: prepared.prepareId,
      expectedRequestId: prepared.requestId,
    });
    const entry = (await service.load()).entries.at(-1)!;
    assert.deepEqual(entry.workerPlan, proposed);
    assert.equal(dispatches, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Director tool calls can use Copilot while a Director turn is active", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-tool-guard-"));
  let service!: CopilotService;
  const client: DraftClient = {
    start: async () => {},
    stop: async () => [],
    getAuthStatus: async () => ({
      isAuthenticated: true,
      authType: "user",
      host: "https://github.com",
      login: "alice",
    }),
    listModels: async () => [{
      id: "model-live",
      name: "Live model",
      capabilities: {
        supports: { vision: false, reasoningEffort: false, structured_outputs: true },
        limits: { max_context_window_tokens: 10000 },
      },
    } as any],
    createSession: async (config): Promise<DraftSession> => ({
      sendAndWait: async () => ({}),
      sendAndWaitUnstructured: async () => {
        const coordinate = config.tools?.definitions?.find((tool) => tool.name === "director_coordinate_request");
        assert.ok(coordinate?.handler);
        service.assertReviewedPageTransportAvailable();
        await coordinate.handler!({}, {} as never);
      },
      disconnect: async () => {},
    }),
  };
  service = new CopilotService(dir, () => client);
  try {
    await service.check();
    const result = await service.runDirectorTurn({
      modelId: "model-live",
      systemInstructions: "Coordinate.",
      agentProfilePrompt: "Coordinate.",
      prompt: "Start the request.",
      tools: [{
        name: "director_coordinate_request",
        description: "Coordinate the request.",
        parameters: undefined,
        handler: async () => ({ recorded: true }),
      } as any],
      skillDirectories: [],
      enableSkills: false,
    });
    assert.equal(result.coordinateSucceeded, false);
  } finally {
    await service.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

import {
  buildDirectorTargetOptions,
  directorTimelineActivityView,
  directorChatTimelineItems,
  directorVisibleTimelineEntries,
  DirectorDraftStore,
  shouldSendOnComposerKeydown,
} from "../src/renderer/director-composer.js";
import type { DirectorProjection, DirectorTargetRef } from "../src/shared/director.js";
import type { DirectorDecisionRecord } from "../src/shared/director-decisions.js";

function makeProjectOwner(overrides: Partial<DirectorSendOwnerBinding> = {}): DirectorSendOwnerBinding {
  return {
    ownerId: "proj-1",
    ownerKind: "project",
    ownerLabel: "Checkout demo",
    ownerEpoch: "proj-1:v1",
    routeKey: "project:proj-1",
    lifecycle: "open",
    taskName: "demo-story-single",
    supportedOperations: ["story-edit"],
    ready: true,
    bindings: {
      projectId: "proj-1",
      editionId: "ed-1",
      projectVersion: "v1",
      workRevision: 1,
      contentHash: "hash-v1",
    },
    claims: [{ id: "project-file:Q:\\demos\\checkout\\demo.yaml", access: "write" }],
    claimsKnown: true,
    dependenciesReady: true,
    capacityLimit: 1,
    activeCapacityUsed: 0,
    ...overrides,
  };
}

function makeIconPackOwner(
  workspaceId = "icon-workspace-1",
): DirectorSendOwnerBinding {
  return makeProjectOwner({
    ownerId: workspaceId,
    ownerKind: "pack",
    ownerLabel: "Azure Icons",
    ownerEpoch: `${workspaceId}:0`,
    routeKey: `pack:${workspaceId}`,
    lifecycle: "draft",
    taskName: "pack-icons-chat",
    bindings: {
      packId: workspaceId,
      workspaceId,
      draftRevision: 0,
      workRevision: 0,
      contentHash: `${workspaceId}:0:0`,
    },
    claims: [{ id: `pack-workspace:${workspaceId}`, access: "write" }],
  });
}

test("Director routes an exact saved Pack draft without an accepted dependency", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-pack-draft-"));
  const owner = makeIconPackOwner("azure-portal-pack");
  let preparedTarget: DirectorTargetRef | undefined;
  const service = new DirectorSendService({
    userDataDirectory: dir,
    resolveOwner: async () => owner,
    prepareOwnerRequest: async (_owner, request) => {
      preparedTarget = request.target;
      return {
        instructions: "",
        payloadPreview: request.message,
        summary: owner.ownerLabel,
        preparedHandle: {},
      };
    },
    dispatchOwnerRequest: async () => ({ accepted: true }),
    runCoordinationTurn: async () => {},
  });
  const prepared = await service.prepareSend({
    target: {
      kind: "pack",
      packId: owner.ownerId,
      lifecycle: "draft",
      workspaceId: owner.ownerId,
      draftRevision: 0,
    },
    message: "Add the Azure Kubernetes Service scope.",
    modelId: "model-live",
  });
  assert.deepEqual(preparedTarget, prepared.target);
  assert.equal(prepared.target.kind, "pack");
  assert.equal(prepared.target.kind === "pack" && prepared.target.workspaceId, owner.ownerId);
  assert.equal(prepared.packReferenceVersions, undefined);
  await rm(dir, { recursive: true, force: true });
});

test("Clearing Chief conversation persists while running work keeps reporting", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-clear-conversation-"));
  const oldConversationId = "11111111-1111-4111-8111-111111111111";
  const runningEntry = {
    id: "entry-running",
    requestId: "request-running",
    sdkSessionId: "sdk-running",
    ownerId: "proj-1",
    ownerKind: "project" as const,
    ownerLabel: "Checkout demo",
    routeKey: "project:proj-1",
    target: { kind: "project" as const, projectId: "proj-1", editionId: "ed-1" },
    userMessage: "Continue the checkout demo.",
    status: "running" as const,
    assistantUpdates: [{
      id: "update-running",
      revision: 1,
      statusLabel: "Progress",
      message: "Old running progress text.",
      createdAt: "2026-12-01T10:00:00.000Z",
    }],
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    canRemove: false,
  };
  const finishedEntry = {
    ...runningEntry,
    id: "entry-finished",
    requestId: "request-finished",
    sdkSessionId: "sdk-finished",
    userMessage: "Summarize the old demo.",
    status: "completed" as const,
    assistantUpdates: [],
    canRemove: true,
  };
  const finishedPackEntry = {
    ...finishedEntry,
    id: "entry-pack",
    requestId: "request-pack",
    sdkSessionId: "sdk-pack",
    ownerId: "pack-1",
    ownerKind: "pack" as const,
    routeKey: "pack:pack-1",
    userMessage: "Import the old icons.",
    assistantUpdates: [{
      id: "update-pack",
      revision: 1,
      statusLabel: "Completed",
      message: "Old Pack result text.",
      createdAt: "2026-12-01T10:00:00.000Z",
    }],
  };
  try {
    await writeFile(path.join(dir, "director-send-state.json"), JSON.stringify({
      version: 1,
      revision: 4,
      entries: [finishedEntry, finishedPackEntry, runningEntry],
      queue: [],
      conversation: {
        id: oldConversationId,
        generation: 2,
        resetAt: null,
      },
    }));
    const options = {
      userDataDirectory: dir,
      resolveOwner: async () => makeProjectOwner(),
      prepareOwnerRequest: async () => ({
        instructions: "",
        payloadPreview: "",
        summary: "",
        preparedHandle: {},
      }),
      dispatchOwnerRequest: async () => ({ accepted: true }),
      runCoordinationTurn: async () => undefined,
    };
    const service = new DirectorSendService(options);
    const cleared = await service.clearConversation();
    assert.notEqual(cleared.conversation.id, oldConversationId);
    assert.equal(cleared.conversation.generation, 3);
    assert.equal(cleared.entries.length, 3);
    assert.deepEqual(
      cleared.entries.map((entry) => [entry.requestId, entry.status]),
      [
        [finishedEntry.requestId, "completed"],
        [finishedPackEntry.requestId, "completed"],
        [runningEntry.requestId, "unknown"],
      ],
    );
    for (const entry of cleared.entries) {
      assert.equal(entry.userMessage, "");
      assert.deepEqual(entry.assistantUpdates, []);
    }
    const savedText = await readFile(path.join(dir, "director-send-state.json"), "utf8");
    for (const oldText of [
      "Continue the checkout demo.",
      "Old running progress text.",
      "Summarize the old demo.",
      "Import the old icons.",
      "Old Pack result text.",
    ]) {
      assert.equal(savedText.includes(oldText), false, oldText);
    }
    assert.deepEqual(
      directorVisibleTimelineEntries(
        cleared.entries,
        null,
        cleared.conversation.resetAt,
      ).map((entry) => entry.requestId),
      [runningEntry.requestId],
    );

    await service.recordOwnerEvent({
      requestId: runningEntry.requestId,
      ownerId: runningEntry.ownerId,
      ownerEpoch: "proj-1:v1",
      eventRevision: 1,
      state: "completed",
      statusLabel: "Completed",
      message: "The running request finished after reset.",
    });
    const afterReport = await service.load();
    const reported = afterReport.entries.find((entry) =>
      entry.requestId === runningEntry.requestId);
    assert.equal(reported?.status, "completed");
    assert.deepEqual(reported?.assistantUpdates.map((update) => update.message),
      ["The running request finished after reset."]);
    assert.deepEqual(
      directorVisibleTimelineEntries(
        afterReport.entries,
        null,
        afterReport.conversation.resetAt,
      ).map((entry) => entry.requestId),
      [runningEntry.requestId],
    );

    const restarted = new DirectorSendService(options);
    const restored = await restarted.load();
    assert.deepEqual(restored.conversation, cleared.conversation);
    assert.deepEqual(
      restored.entries.map((entry) => [entry.requestId, entry.status, entry.userMessage]),
      [
        [finishedEntry.requestId, "completed", ""],
        [finishedPackEntry.requestId, "completed", ""],
        [runningEntry.requestId, "completed", ""],
      ],
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Cleared Chief conversation keeps open decisions and hides closed ones", () => {
  const resetAt = "2026-12-02T00:00:00.000Z";
  const decision = (id: string, state: DirectorDecisionRecord["state"]): DirectorDecisionRecord => ({
    id,
    sourceKind: "project-question",
    sourceId: `source-${id}`,
    owner: { id: "proj-1", kind: "project", label: "Checkout demo", routeKey: "project:proj-1" },
    question: "Continue?",
    reason: "The owner needs an answer.",
    actions: [{ id: "yes", label: "Yes" }],
    state,
    revision: 1,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    actionable: state === "pending",
  });
  const items = directorChatTimelineItems(
    [],
    [decision("open", "pending"), decision("closed", "answered")],
    [],
    resetAt,
  );
  assert.deepEqual(
    items.map((item) =>
      item.kind === "decision" ? item.decision.id : item.kind === "message" ? item.entry.requestId : item.message.text),
    ["open"],
  );
});

test("Clearing Chief conversation is refused while a Chief turn runs", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-clear-during-turn-"));
  let clearDuringTurn: Promise<unknown> | undefined;
  try {
    const service: DirectorSendService = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async () => makeProjectOwner(),
      prepareOwnerRequest: async (_owner, request) => ({
        instructions: "instructions",
        payloadPreview: request.message,
        summary: "Checkout demo",
        preparedHandle: {},
      }),
      dispatchOwnerRequest: async () => ({ accepted: true }),
      runCoordinationTurn: async () => {
        clearDuringTurn = service.clearConversation();
        await clearDuringTurn.catch(() => undefined);
      },
    });
    const before = await service.load();
    const prepared = await service.prepareSend({
      target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
      message: "What needs attention?",
      modelId: "model",
    });
    await service.send({
      prepareId: prepared.prepareId,
      expectedRequestId: prepared.requestId,
    });
    assert.ok(clearDuringTurn);
    await assert.rejects(clearDuringTurn, /working on a request/u);
    const after = await service.load();
    assert.deepEqual(after.conversation, before.conversation);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("A Chief turn and a conversation clear never overlap", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-clear-race-"));
  let turnsRun = 0;
  try {
    const service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async () => makeProjectOwner(),
      prepareOwnerRequest: async (_owner, request) => ({
        instructions: "instructions",
        payloadPreview: request.message,
        summary: "Checkout demo",
        preparedHandle: {},
      }),
      dispatchOwnerRequest: async () => ({ accepted: true }),
      runCoordinationTurn: async () => {
        turnsRun += 1;
      },
    });
    const prepared = await service.prepareSend({
      target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
      message: "What needs attention?",
      modelId: "model",
    });
    const [clearOutcome, sendOutcome] = await Promise.allSettled([
      service.clearConversation(),
      service.send({
        prepareId: prepared.prepareId,
        expectedRequestId: prepared.requestId,
      }),
    ]);
    assert.equal(sendOutcome.status, "fulfilled");
    if (clearOutcome.status === "fulfilled") {
      assert.equal(turnsRun, 0);
      assert.equal(sendOutcome.value.status, "rejected");
      assert.equal(sendOutcome.value.reasonCode, "stale");
    } else {
      assert.match(String(clearOutcome.reason), /working on a request/u);
      assert.equal(turnsRun, 2);
    }

    const second = await service.prepareSend({
      target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
      message: "Anything else?",
      modelId: "model",
    });
    const turnsBefore = turnsRun;
    const clearing = service.clearConversation();
    await new Promise((resolve) => setImmediate(resolve));
    const sendAfterClear = await service.send({
      prepareId: second.prepareId,
      expectedRequestId: second.requestId,
    });
    await clearing;
    assert.equal(sendAfterClear.status, "rejected");
    assert.equal(sendAfterClear.reasonCode, "stale");
    assert.equal(turnsRun, turnsBefore);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("Fresh Chief send receives durable work context after transcript reset", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-clear-context-"));
  let disclosedData = "";
  try {
    const service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async () => makeProjectOwner(),
      prepareOwnerRequest: async (_owner, request) => ({
        instructions: "instructions",
        payloadPreview: request.message,
        summary: "Checkout demo",
        preparedHandle: {},
      }),
      dispatchOwnerRequest: async () => ({ accepted: true }),
      durableWorkContext: async () => ({
        active: [{ ownerId: "proj-active", status: "running" }],
      }),
      runCoordinationTurn: async (turn) => {
        disclosedData = turn.prompt;
        const state = turn.tools.find((tool) => tool.name === "director_get_work_state")!;
        const coordinate = turn.tools.find((tool) =>
          tool.name === "director_coordinate_request")!;
        const snapshot = await state.handler!(undefined as never, {} as never) as {
          snapshotRevision: number;
        };
        await coordinate.handler!({
          snapshotRevision: snapshot.snapshotRevision,
          action: "start",
          reasonCode: "eligible",
        }, {} as never);
        return { coordinateSucceeded: true };
      },
    });
    await service.clearConversation();
    const prepared = await service.prepareSend({
      target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
      message: "What needs attention?",
      modelId: "model",
    });
    await service.send({
      prepareId: prepared.prepareId,
      expectedRequestId: prepared.requestId,
    });
    assert.match(disclosedData, /"active":\[\{"ownerId":"proj-active","status":"running"\}\]/u);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Director confirmed creation starts the exact icon Pack turn once", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-confirmed-start-"));
  let service!: DirectorSendService;
  let prepareCalls = 0;
  let dispatchCalls = 0;
  const expectedTurn = "Import all Azure icons from https://iconcloud.design.";
  try {
    service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async () => makeIconPackOwner(),
      prepareOwnerRequest: async (owner, request) => {
        prepareCalls += 1;
        assert.equal(owner.taskName, "pack-icons-chat");
        assert.equal(request.message, expectedTurn);
        return {
          instructions: "icon Pack instructions",
          payloadPreview: request.message,
          summary: "Azure Icons",
          preparedHandle: { requestId: request.requestId },
          firstTurn: request.message,
        };
      },
      dispatchOwnerRequest: async () => {
        dispatchCalls += 1;
        await service.recordDispatchStarted(
          (await service.load()).entries.at(-1)!.requestId,
          "sdk-icon-session",
        );
        return { accepted: true };
      },
      runCoordinationTurn: async (turn) => {
        const stateTool = turn.tools.find((item) => item.name === "director_get_work_state")!;
        const coordinate = turn.tools.find((item) => item.name === "director_coordinate_request")!;
        const state = await stateTool.handler!(undefined as never, {} as never) as {
          snapshotRevision: number;
        };
        await coordinate.handler!({
          snapshotRevision: state.snapshotRevision,
          action: "start",
          reasonCode: "eligible",
        }, {} as never);
      },
    });

    test("Director coordination tool parameters convert to JSON Schema", async () => {
      const dir = await mkdtemp(path.join(os.tmpdir(), "director-tool-schema-"));
      try {
        const service = new DirectorSendService({
          userDataDirectory: dir,
          resolveOwner: async () => makeIconPackOwner(),
          prepareOwnerRequest: async (_owner, request) => ({
            instructions: "instructions",
            payloadPreview: request.message,
            summary: "Azure Icons",
            preparedHandle: {},
          }),
          dispatchOwnerRequest: async () => ({ accepted: true }),
          runCoordinationTurn: async (turn) => {
            for (const tool of turn.tools) {
              assert.doesNotThrow(() => (tool.parameters as any).toJSONSchema());
            }
          },
        });
        const prepared = await service.prepareSend({
          target: {
            kind: "pack",
            packId: "icon-workspace-1",
            lifecycle: "draft",
            workspaceId: "icon-workspace-1",
          },
          message: "Import Azure icons.",
          modelId: "model",
        });
        await service.send({
          prepareId: prepared.prepareId,
          expectedRequestId: prepared.requestId,
        });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });

    test("Director confirmed coordination failure is terminal and not queued", async () => {
      const dir = await mkdtemp(path.join(os.tmpdir(), "director-coordination-failure-"));
      try {
        const service = new DirectorSendService({
          userDataDirectory: dir,
          resolveOwner: async () => makeIconPackOwner(),
          prepareOwnerRequest: async (_owner, request) => ({
            instructions: "instructions",
            payloadPreview: request.message,
            summary: "Azure Icons",
            preparedHandle: {},
            firstTurn: request.message,
          }),
          dispatchOwnerRequest: async () => ({ accepted: true }),
          runCoordinationTurn: async () => {
            throw new Error("Transforms cannot be represented in JSON Schema");
          },
        });
        const result = await service.startConfirmedCreation({
          startKey: "attempt-schema:1:icon-import",
          target: {
            kind: "pack",
            packId: "icon-workspace-1",
            lifecycle: "draft",
            workspaceId: "icon-workspace-1",
          },
          message: "Import Azure icons.",
          modelId: "model",
          mode: "interactive",
          disclosedFirstTurn: "Import Azure icons.",
        });
        assert.equal(result.status, "failed");
        assert.match(result.blockerMessage ?? "", /Transforms cannot be represented/u);
        const snapshot = await service.load();
        assert.equal(snapshot.entries.at(-1)?.status, "failed");
        assert.equal(snapshot.entries.at(-1)?.canRetry, true);
        assert.deepEqual(snapshot.queue, []);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
    const request = {
      startKey: "attempt-1:1:icon-import",
      target: {
        kind: "pack" as const,
        packId: "icon-workspace-1",
        lifecycle: "draft" as const,
        workspaceId: "icon-workspace-1",
        draftRevision: 0,
      },
      message: expectedTurn,
      modelId: "gpt-6.2-sol",
      mode: "interactive" as const,
      disclosedFirstTurn: expectedTurn,
    };
    await service.startConfirmedCreation(request);
    await service.startConfirmedCreation(request);
    assert.equal(prepareCalls, 1);
    assert.equal(dispatchCalls, 1);
    const entry = (await service.load()).entries.at(-1);
    assert.equal(entry?.sdkSessionId, "sdk-icon-session");
    assert.equal(entry?.dispatchState, "about-to-send");
    assert.equal(entry?.ownerBinding?.workspaceId, "icon-workspace-1");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Director confirmed Component Pack start carries references once in Autopilot", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-component-start-"));
  const reference = {
    packId: "azure-icons",
    version: "1.0.0",
    contentHash: "a".repeat(64),
    name: "Azure icons",
    kind: "icon-collection" as const,
  };
  let prepareCalls = 0;
  let dispatchCalls = 0;
  let preparedReferences: unknown;
  let preparedMode: unknown;
  const service = new DirectorSendService({
    userDataDirectory: dir,
    resolveOwner: async () => ({
      ...makeIconPackOwner("workspace-component"),
      ownerKind: "pack",
      taskName: "pack-components-chat",
    }),
    listAcceptedPackReferences: async () => [reference],
    prepareOwnerRequest: async (_owner, request) => {
      prepareCalls += 1;
      preparedReferences = request.packReferenceVersions;
      preparedMode = request.mode;
      return {
        instructions: "instructions",
        payloadPreview: request.message,
        summary: "Azure Portal",
        preparedHandle: {},
        firstTurn: request.message,
      };
    },
    dispatchOwnerRequest: async () => {
      dispatchCalls += 1;
      return { accepted: true };
    },
    runCoordinationTurn: async (turn) => {
      const state = await turn.tools.find((item) =>
        item.name === "director_get_work_state")!.handler!(undefined as never, {} as never) as {
        snapshotRevision: number;
      };
      await turn.tools.find((item) =>
        item.name === "director_coordinate_request")!.handler!({
        snapshotRevision: state.snapshotRevision,
        action: "start",
        reasonCode: "eligible",
      }, {} as never);
    },
  });
  const request = {
    startKey: "attempt-component:1:first-run",
    target: {
      kind: "pack" as const,
      packId: "workspace-component",
      lifecycle: "draft" as const,
      workspaceId: "workspace-component",
      draftRevision: 0,
    },
    message: "Build portal.azure.com with these tagged references.",
    modelId: "model",
    mode: "autopilot" as const,
    disclosedFirstTurn: "Build portal.azure.com with these tagged references.",
    packReferenceVersions: [reference],
  };
  try {
    await service.startConfirmedCreation(request);
    await service.startConfirmedCreation(request);
    assert.equal(prepareCalls, 1);
    assert.equal(dispatchCalls, 1);
    assert.deepEqual(preparedReferences, [reference]);
    assert.equal(preparedMode, "autopilot");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Director confirmed start failure stays failed and is not replayed", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-confirmed-failure-"));
  const request = {
    startKey: "attempt-2:1:icon-import",
    target: {
      kind: "pack" as const,
      packId: "icon-workspace-2",
      lifecycle: "draft" as const,
      workspaceId: "icon-workspace-2",
      draftRevision: 0,
    },
    message: "Import Fluent icons.",
    modelId: "gpt-6.2-sol",
    mode: "interactive" as const,
    disclosedFirstTurn: "Import Fluent icons.",
  };
  let dispatchCalls = 0;
  const makeService = () => new DirectorSendService({
    userDataDirectory: dir,
    resolveOwner: async () => makeIconPackOwner("icon-workspace-2"),
    prepareOwnerRequest: async (_owner, prepared) => ({
      instructions: "instructions",
      payloadPreview: prepared.message,
      summary: "Fluent Icons",
      preparedHandle: {},
      firstTurn: prepared.message,
    }),
    dispatchOwnerRequest: async () => {
      dispatchCalls += 1;
      throw new Error("SDK session creation failed.");
    },
    runCoordinationTurn: async (turn) => {
      const stateTool = turn.tools.find((item) => item.name === "director_get_work_state")!;
      const coordinate = turn.tools.find((item) => item.name === "director_coordinate_request")!;
      const state = await stateTool.handler!(undefined as never, {} as never) as {
        snapshotRevision: number;
      };
      await coordinate.handler!({
        snapshotRevision: state.snapshotRevision,
        action: "start",
        reasonCode: "eligible",
      }, {} as never);
    },
  });

  test("Director tracks and stops one confirmed owner session independently", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "director-independent-stop-"));
    const stopped: string[] = [];
    const service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async (target) => makeIconPackOwner(
        target.kind === "pack" ? target.workspaceId : undefined,
      ),
      prepareOwnerRequest: async (_owner, request) => ({
        instructions: "instructions",
        payloadPreview: request.message,
        summary: request.target.kind === "pack" ? request.target.workspaceId! : "Pack",
        preparedHandle: { requestId: request.requestId },
        firstTurn: request.message,
      }),
      dispatchOwnerRequest: async () => ({ accepted: true }),
      stopOwnerRequest: async (requestId) => {
        stopped.push(requestId);
        return true;
      },
      runCoordinationTurn: async (turn) => {
        const stateTool = turn.tools.find((item) => item.name === "director_get_work_state")!;
        const coordinate = turn.tools.find((item) => item.name === "director_coordinate_request")!;
        const state = await stateTool.handler!(undefined as never, {} as never) as {
          snapshotRevision: number;
        };
        await coordinate.handler!({
          snapshotRevision: state.snapshotRevision,
          action: "start",
          reasonCode: "eligible",
        }, {} as never);
      },
    });
    try {
      const start = (workspaceId: string) => service.startConfirmedCreation({
        startKey: `${workspaceId}:1:icon-import`,
        target: {
          kind: "pack",
          packId: workspaceId,
          lifecycle: "draft",
          workspaceId,
          draftRevision: 0,
        },
        message: `Import ${workspaceId}.`,
        modelId: "model",
        mode: "interactive",
        disclosedFirstTurn: `Import ${workspaceId}.`,
      });
      await start("icon-workspace-a");
      await start("icon-workspace-b");
      const before = await service.load();
      const firstRequestId = before.entries[0]!.requestId;
      const secondRequestId = before.entries[1]!.requestId;
      await service.stopRequest({ requestId: firstRequestId });
      const after = await service.load();
      assert.deepEqual(stopped, [firstRequestId]);
      assert.equal(after.entries.find((item) => item.requestId === firstRequestId)?.status, "interrupted");
      assert.equal(after.entries.find((item) => item.requestId === secondRequestId)?.status, "running");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  try {
    const first = makeService();
    const result = await first.startConfirmedCreation(request);
    assert.equal(result.status, "failed");
    const reopened = makeService();
    await reopened.startConfirmedCreation(request);
    assert.equal(dispatchCalls, 1);
    assert.equal((await reopened.load()).entries.at(-1)?.status, "failed");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("DirectorStop cancels the exact active owner request", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-stop-"));
  try {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    const stopped: string[] = [];
    const service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async () => makeProjectOwner(),
      prepareOwnerRequest: async (_owner, request) => ({
        instructions: "instructions",
        payloadPreview: request.message,
        summary: "Checkout demo",
        preparedHandle: { requestId: request.requestId },
      }),
      dispatchOwnerRequest: async () => {
        await gate;
        return { accepted: false, reasonCode: "unavailable" as const, blockerMessage: "Stopped." };
      },
      stopOwnerRequest: async (requestId) => {
        stopped.push(requestId);
        finish();
        return true;
      },
      runCoordinationTurn: async (turn) => {
        const stateTool = turn.tools.find((item) => item.name === "director_get_work_state")!;
        const coordinate = turn.tools.find((item) => item.name === "director_coordinate_request")!;
        const state = await stateTool.handler!(undefined as never, {} as never) as { snapshotRevision: number };
        await coordinate.handler!({
          snapshotRevision: state.snapshotRevision,
          action: "start",
          reasonCode: "eligible",
        }, {} as never);
      },
    });
    const prepared = await service.prepareSend({
      target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
      message: "Make this change",
      modelId: "gpt-6.2-sol",
    });
    const sending = service.send({
      prepareId: prepared.prepareId,
      expectedRequestId: prepared.requestId,
    });
    for (let attempt = 0; attempt < 10; attempt++) {
      const current = await service.load();
      if (current.entries.at(-1)?.status === "running") break;
      await new Promise((resolve) => setImmediate(resolve));
    }
    await service.recordOwnerEvent({
      requestId: prepared.requestId,
      ownerId: "proj-1",
      ownerEpoch: "proj-1:v1",
      eventRevision: 1,
      state: "running",
      statusLabel: "Reply",
      message: "Hello ",
    });
    await service.recordOwnerEvent({
      requestId: prepared.requestId,
      ownerId: "proj-1",
      ownerEpoch: "proj-1:v1",
      eventRevision: 2,
      state: "running",
      statusLabel: "Reply",
      message: "world",
    });
    const live = await service.load();
    assert.equal(live.entries.at(-1)?.assistantUpdates.at(-1)?.message, "Hello world");
    const stoppedSnapshot = await service.stopRequest({ requestId: prepared.requestId });
    assert.deepEqual(stopped, [prepared.requestId]);
    assert.equal(stoppedSnapshot.entries.at(-1)?.status, "interrupted");
    await sending;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Director final reply replaces streamed deltas and keeps one update", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-final-reply-"));
  try {
    let service!: DirectorSendService;
    service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async () => makeProjectOwner(),
      prepareOwnerRequest: async (_owner, request) => ({
        instructions: "instructions",
        payloadPreview: request.message,
        summary: "Checkout demo",
        preparedHandle: { requestId: request.requestId },
      }),
      dispatchOwnerRequest: async (_owner, entry) => {
        const binding = {
          kind: "demo-project",
          projectId: "proj-1",
          projectVersion: "v1",
          editionIds: ["ed-1"],
        } as const;
        const ownerStream = [
          { type: "delta", delta: "Hello " },
          { type: "tool-start", toolCallId: "tool", label: "Read" },
          { type: "delta", delta: "world" },
          { type: "complete", message: "Hello world" },
        ].map((payload, index) => directorOwnerStreamEvent(
          { ownerId: "proj-1", ownerEpoch: "proj-1:v1" },
          entry.prepared.requestId,
          {
            agent: "Demo",
            requestId: "owner-request",
            sequence: index + 1,
            binding,
            ...payload,
          } as any,
        )!);
        for (const ownerEvent of ownerStream) {
          await service.recordOwnerEvent(ownerEvent);
        }
        return { accepted: true };
      },
      runCoordinationTurn: async (turn) => {
        const stateTool = turn.tools.find((item) => item.name === "director_get_work_state")!;
        const coordinate = turn.tools.find((item) => item.name === "director_coordinate_request")!;
        const state = await stateTool.handler!(undefined as never, {} as never) as { snapshotRevision: number };
        await coordinate.handler!({
          snapshotRevision: state.snapshotRevision,
          action: "start",
          reasonCode: "eligible",
        }, {} as never);
      },
    });

    test("Director retries one turn that records no coordinate action", async () => {
      const dir = await mkdtemp(path.join(os.tmpdir(), "director-coordinate-retry-"));
      try {
        let turns = 0;
        let dispatched = 0;
        const service = new DirectorSendService({
          userDataDirectory: dir,
          resolveOwner: async () => makeProjectOwner(),
          prepareOwnerRequest: async (_owner, request) => ({
            instructions: "instructions",
            payloadPreview: request.message,
            summary: "Checkout demo",
            preparedHandle: { requestId: request.requestId },
          }),
          dispatchOwnerRequest: async () => {
            dispatched += 1;
            return { accepted: true };
          },
          runCoordinationTurn: async (turn) => {
            turns += 1;
            if (turns === 1) {
              assert.equal(turn.prompt.includes("must call director_coordinate_request"), false);
              return;
            }
            assert.equal(turn.prompt.includes("must call director_coordinate_request"), true);
            const stateTool = turn.tools.find((item) => item.name === "director_get_work_state")!;
            const coordinate = turn.tools.find((item) => item.name === "director_coordinate_request")!;
            const state = await stateTool.handler!(undefined as never, {} as never) as {
              snapshotRevision: number;
            };
            await coordinate.handler!({
              snapshotRevision: state.snapshotRevision,
              action: "queue",
              reasonCode: "dependency",
              blockerIds: null,
            }, {} as never);
            return { coordinateSucceeded: true };
          },
        });
        const prepared = await service.prepareSend({
          target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
          message: "Retry coordination",
          modelId: "gpt-6.2-sol",
        });
        const result = await service.send({
          prepareId: prepared.prepareId,
          expectedRequestId: prepared.requestId,
        });
        assert.equal(turns, 2);
        assert.equal(dispatched, 0);
        assert.equal(result.status, "queued");
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });

    test("Director records why two coordinate turns remain unresolved", async () => {
      const dir = await mkdtemp(path.join(os.tmpdir(), "director-coordinate-diagnostic-"));
      try {
        const diagnostics: Array<{ cause: string; attempts: number }> = [];
        const service = new DirectorSendService({
          userDataDirectory: dir,
          resolveOwner: async () => makeProjectOwner(),
          prepareOwnerRequest: async (_owner, request) => ({
            instructions: "instructions",
            payloadPreview: request.message,
            summary: "Checkout demo",
            preparedHandle: { requestId: request.requestId },
          }),
          dispatchOwnerRequest: async () => ({ accepted: true }),
          runCoordinationTurn: async () => ({ coordinateSucceeded: false }),
          recordCoordinationDiagnostic: async (details) => {
            diagnostics.push(details);
          },
        });
        const prepared = await service.prepareSend({
          target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
          message: "Record coordination failure",
          modelId: "gpt-6.2-sol",
        });
        const result = await service.send({
          prepareId: prepared.prepareId,
          expectedRequestId: prepared.requestId,
        });
        assert.equal(result.status, "queued");
        assert.deepEqual(diagnostics, [{ cause: "no-coordinate-action", attempts: 2 }]);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
    const prepared = await service.prepareSend({
      target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
      message: "Reply",
      modelId: "gpt-6.2-sol",
    });
    await service.send({
      prepareId: prepared.prepareId,
      expectedRequestId: prepared.requestId,
    });
    const timeline = await service.load();
    const updates = timeline.entries.at(-1)?.assistantUpdates ?? [];
    assert.equal(updates.filter((update) => update.statusLabel === "Completed").length, 1);
    assert.equal(updates.find((update) => update.statusLabel === "Completed")?.message, "Hello world");
    assert.equal(updates.some((update) => update.statusLabel === "Tool"), true);
    assert.equal(updates.find((update) => update.statusLabel === "Tool")?.toolCallId, "tool");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Director stream adapter coalesces interleaved reply and tool updates", async () => {
  const owner = { ownerId: "proj-1", ownerEpoch: "proj-1:v1" };
  const events = [
    { type: "delta", delta: "Hello " },
    { type: "tool-start", toolCallId: "tool-1", label: "Read project" },
    { type: "tool-progress", toolCallId: "tool-1", completed: 1, total: 1 },
    { type: "delta", delta: "world" },
    { type: "complete", message: "Hello world" },
  ].map((event, index) => ({
    agent: "Demo",
    requestId: "owner-request",
    sequence: index + 1,
    binding: { kind: "demo-project", projectId: "proj-1", projectVersion: "v1", editionIds: ["ed-1"] },
    ...event,
  })) as any[];
  const updates = events.map((event) =>
    directorOwnerStreamEvent(owner, "director-request", event));
  assert.deepEqual(updates.map((event) => event?.statusLabel), [
    "Reply", "Tool", "Progress", "Reply", "Completed",
  ]);
});

test("Director stream adapter preserves validated sandbox context by tool call", () => {
  const owner = { ownerId: "pack-1", ownerEpoch: "pack-1:1" };
  const binding: ChatTaskBinding = {
    kind: "pack-workspace",
    workspaceKind: "icons",
    binding: {
      workspaceId: "pack-1",
      expectedWorkspaceRevision: 1,
      requestId: null,
      candidateId: null,
      expectedCandidateRevision: null,
      candidateHash: null,
      browserEpoch: null,
    },
  };
  const startEvent: ChatStreamEvent = {
    agent: "Pack",
    requestId: "owner-request",
    sequence: 1,
    binding,
    type: "tool-start",
    toolCallId: "download-1",
    label: "Download icons",
    executionContext: "sandbox",
  };
  const completeEvent: ChatStreamEvent = {
    agent: "Pack",
    requestId: "owner-request",
    sequence: 2,
    binding,
    type: "tool-complete",
    toolCallId: "download-1",
    success: true,
    executionContext: "sandbox",
  };
  const started = directorOwnerStreamEvent(owner, "director-request", startEvent);
  const completed = directorOwnerStreamEvent(owner, "director-request", completeEvent);

  assert.equal(started?.executionContext, "sandbox");
  assert.equal(completed?.executionContext, "sandbox");
  assert.equal(started?.toolCallId, completed?.toolCallId);
});

test("Director stream adapter preserves tool status text without a byte total", () => {
  const event: ChatStreamEvent = {
    agent: "Pack",
    requestId: "owner-request",
    sequence: 1,
    binding: {
      kind: "pack-workspace",
      workspaceKind: "icons",
      binding: {
        workspaceId: "pack-1",
        expectedWorkspaceRevision: 1,
        requestId: null,
        candidateId: null,
        expectedCandidateRevision: null,
        candidateHash: null,
        browserEpoch: null,
      },
    },
    type: "tool-status",
    toolCallId: "download-1",
    message: "Downloading bytes",
  };
  const update = directorOwnerStreamEvent(
    { ownerId: "pack-1", ownerEpoch: "pack-1:1" },
    "director-request",
    event,
  );

  assert.deepEqual(update && {
    statusLabel: update.statusLabel,
    message: update.message,
    toolCallId: update.toolCallId,
  }, {
    statusLabel: "Progress",
    message: "Downloading bytes",
    toolCallId: "download-1",
  });
});

test("Director retains active tools and renders progress after more than 40 owner events", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-bounded-activity-"));
  try {
    const service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async () => makeIconPackOwner(),
      prepareOwnerRequest: async (_owner, request) => ({
        instructions: "instructions",
        payloadPreview: request.message,
        summary: "Azure Icons",
        preparedHandle: { requestId: request.requestId },
      }),
      dispatchOwnerRequest: async () => ({ accepted: true }),
      runCoordinationTurn: async (turn) => {
        const state = turn.tools.find((tool) => tool.name === "director_get_work_state")!;
        const coordinate = turn.tools.find((tool) =>
          tool.name === "director_coordinate_request")!;
        const snapshot = await state.handler!(undefined as never, {} as never) as {
          snapshotRevision: number;
        };
        await coordinate.handler!({
          snapshotRevision: snapshot.snapshotRevision,
          action: "start",
          reasonCode: "eligible",
        }, {} as never);
      },
    });
    const prepared = await service.prepareSend({
      target: {
        kind: "pack",
        packId: "icon-workspace-1",
        lifecycle: "draft",
        workspaceId: "icon-workspace-1",
      },
      message: "Download icons",
      modelId: "gpt-6.2-sol",
    });
    await service.send({
      prepareId: prepared.prepareId,
      expectedRequestId: prepared.requestId,
    });
    const owner = { ownerId: "icon-workspace-1", ownerEpoch: "icon-workspace-1:0" };
    const binding: ChatTaskBinding = {
      kind: "pack-workspace",
      workspaceKind: "icons",
      binding: {
        workspaceId: "icon-workspace-1",
        expectedWorkspaceRevision: 0,
        requestId: null,
        candidateId: null,
        expectedCandidateRevision: null,
        candidateHash: null,
        browserEpoch: null,
      },
    };
    let sequence = 1;
    const emit = async (payload: ChatStreamPayload): Promise<void> => {
      const event: ChatStreamEvent = {
        agent: "Pack",
        requestId: "owner-request",
        sequence: sequence++,
        binding,
        ...payload,
      };
      const ownerEvent = directorOwnerStreamEvent(owner, prepared.requestId, event);
      assert.ok(ownerEvent);
      await service.recordOwnerEvent(ownerEvent);
    };

    await emit({ type: "delta", delta: "Downloading " });
    await emit({
      type: "tool-start",
      toolCallId: "download",
      label: "Download icon archive",
      executionContext: "sandbox",
    });
    await emit({
      type: "tool-start",
      toolCallId: "validate",
      label: "Validate archive",
      executionContext: "sandbox",
    });
    for (let index = 1; index <= 50; index += 1) {
      if (index % 2 === 0) {
        await emit({
          type: "tool-status",
          toolCallId: "download",
          message: `Downloading bytes ${index}`,
        });
      } else {
        await emit({
          type: "tool-progress",
          toolCallId: "download",
          completed: index,
          total: 50,
        });
      }
    }
    await emit({
      type: "tool-status",
      toolCallId: "validate",
      message: "Checking archive files",
    });

    const runningEntry = (await service.load()).entries.at(-1)!;
    assert.ok(runningEntry.assistantUpdates.length <= 40);
    const runningActivity = directorTimelineActivityView(runningEntry);
    assert.deepEqual(runningActivity?.tools.map((tool) => ({
      toolCallId: tool.toolCallId,
      executionContext: tool.executionContext,
      progressMessage: tool.progressMessage,
    })), [
      {
        toolCallId: "download",
        executionContext: "sandbox",
        progressMessage: "Downloading bytes 50",
      },
      {
        toolCallId: "validate",
        executionContext: "sandbox",
        progressMessage: "Checking archive files",
      },
    ]);
    const runningMarkup = renderToStaticMarkup(React.createElement(PackChatActivity, {
      state: runningActivity!,
    }));
    assert.match(runningMarkup, /Download icon archive/);
    assert.match(runningMarkup, /Sandbox/);
    assert.match(runningMarkup, /Downloading bytes 50/);
    assert.match(runningMarkup, /Validate archive/);

    await emit({ type: "complete", message: "Downloaded icons." });
    const completedEntry = (await service.load()).entries.at(-1)!;
    assert.equal(completedEntry.assistantUpdates.at(-1)?.statusLabel, "Completed");
    assert.equal(completedEntry.assistantUpdates.at(-1)?.message, "Downloaded icons.");
    assert.equal(directorTimelineActivityView(completedEntry)?.tools[0]?.executionContext, "sandbox");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Director stream adapter maps an owner stream error to failed", () => {
  const update = directorOwnerStreamEvent(
    { ownerId: "pack-1", ownerEpoch: "pack-1:1" },
    "director-request",
    {
      agent: "Pack",
      requestId: "owner-request",
      sequence: 1,
      binding: {
        kind: "pack-workspace",
        workspaceKind: "icons",
        binding: {
          workspaceId: "pack-1",
          expectedWorkspaceRevision: 1,
        },
      },
      type: "error",
      message: "Owner failed.",
    } as any,
  );
  assert.equal(update?.state, "failed");
});

test("Director service accepts an empty terminal stream event", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-empty-terminal-"));
  try {
    let service!: DirectorSendService;
    service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async () => makeProjectOwner(),
      prepareOwnerRequest: async (_owner, request) => ({
        instructions: "instructions",
        payloadPreview: request.message,
        summary: "Checkout demo",
        preparedHandle: { requestId: request.requestId },
      }),
      dispatchOwnerRequest: async (_owner, entry) => {
        const terminal = directorOwnerStreamEvent(
          { ownerId: "proj-1", ownerEpoch: "proj-1:v1" },
          entry.prepared.requestId,
          {
            agent: "Demo",
            requestId: "owner-request",
            sequence: 1,
            binding: {
              kind: "demo-project",
              projectId: "proj-1",
              projectVersion: "v1",
              editionIds: ["ed-1"],
            },
            type: "complete",
            message: "",
          },
        );
        assert.ok(terminal);
        await service.recordOwnerEvent(terminal);
        return { accepted: true };
      },
      runCoordinationTurn: async (turn) => {
        const stateTool = turn.tools.find((item) => item.name === "director_get_work_state")!;
        const coordinate = turn.tools.find((item) => item.name === "director_coordinate_request")!;
        const state = await stateTool.handler!(undefined as never, {} as never) as { snapshotRevision: number };
        await coordinate.handler!({
          snapshotRevision: state.snapshotRevision,
          action: "start",
          reasonCode: "eligible",
        }, {} as never);
      },
    });
    const prepared = await service.prepareSend({
      target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
      message: "Complete without text",
      modelId: "gpt-6.2-sol",
    });
    await service.send({ prepareId: prepared.prepareId, expectedRequestId: prepared.requestId });
    assert.equal((await service.load()).entries.at(-1)?.status, "completed");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Director prepares project attachments in the exact owner disclosure", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-attachments-"));
  try {
    const seen: unknown[] = [];
    const service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async () => makeProjectOwner(),
      prepareOwnerRequest: async (_owner, request) => {
        seen.push(request);
        return {
          instructions: "instructions",
          payloadPreview: `references: ${request.referenceIds?.join(",")}`,
          summary: "Checkout demo",
          preparedHandle: { requestId: request.requestId },
        };
      },
      dispatchOwnerRequest: async () => ({ accepted: true }),
      runCoordinationTurn: async () => {},
    });
    const prepared = await service.prepareSend({
      target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
      message: "Use these references",
      modelId: "gpt-6.2-sol",
      referenceIds: ["reference-a", "reference-b"],
    });
    assert.deepEqual((seen[0] as { referenceIds: string[] }).referenceIds, [
      "reference-a",
      "reference-b",
    ]);
    assert.equal(
      prepared.ownerDisclosure.payloadPreview,
      "references: reference-a,reference-b",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("chooseDirectorTarget orders hint, named label, open Project, first Pack", () => {
  const project = { kind: "project" as const, projectId: "p", editionId: "e" };
  const packA = { kind: "pack" as const, packId: "a", lifecycle: "draft" as const };
  const packB = { kind: "pack" as const, packId: "b", lifecycle: "draft" as const };
  const candidates = [
    { target: packA, label: "Alpha", ready: true },
    { target: project, label: "Checkout", ready: true },
    { target: packB, label: "Beta", ready: true },
  ];
  assert.equal(chooseDirectorTarget(candidates, "hi", packB), packB);
  assert.equal(chooseDirectorTarget(candidates, "fix beta icons"), packB);
  assert.equal(chooseDirectorTarget(candidates, "hello"), project);
  assert.equal(chooseDirectorTarget(candidates.filter((c) => c.target !== project), "hello"), packA);
  assert.equal(chooseDirectorTarget(candidates.map((c) => ({ ...c, ready: false })), "hello"), null);
});

test("chooseDirectorTarget resumes the original Pack instead of a derived duplicate identity", () => {
  const original = {
    kind: "pack" as const,
    packId: "fluent-original",
    lifecycle: "draft" as const,
  };
  const duplicate = {
    kind: "pack" as const,
    packId: "fluent-copy",
    lifecycle: "draft" as const,
  };
  const message = "Resume the existing Fluent UI System Icons Pack from https://github.com/microsoft/fluentui-system-icons and include all icons. Do not create another Pack.";
  assert.equal(chooseDirectorTarget([
    { target: original, label: "Fluent UI System Icons", ready: true },
    { target: duplicate, label: "Fluent UI System Icons Pack 1.0.0", ready: true },
  ], message), original);
  assert.throws(() => chooseDirectorTarget([
    { target: original, label: "Fluent UI System Icons", ready: true },
    { target: duplicate, label: "Fluent UI System Icons", ready: true },
  ], message), /multiple owners/u);
  assert.throws(() => chooseDirectorTarget([], message), /unavailable/u);
});

test("Director prepares an untargeted send with the target chosen in main", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-untargeted-"));
  try {
    const resolved: unknown[] = [];
    const service = new DirectorSendService({
      userDataDirectory: dir,
      listTargetCandidates: async () => [{
        target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
        label: "Checkout",
        ready: true,
      }],
      resolveOwner: async (target) => {
        resolved.push(target);
        return makeProjectOwner();
      },
      prepareOwnerRequest: async (_owner, request) => ({
        instructions: "instructions",
        payloadPreview: request.message,
        summary: "Checkout demo",
        preparedHandle: { requestId: request.requestId },
      }),
      dispatchOwnerRequest: async () => ({ accepted: true }),
      runCoordinationTurn: async () => {},
    });
    await service.prepareSend({ message: "Add a step", modelId: "gpt-6.2-sol" });
    assert.deepEqual(resolved[0], { kind: "project", projectId: "proj-1", editionId: "ed-1" });

    const empty = new DirectorSendService({
      userDataDirectory: dir,
      listTargetCandidates: async () => [],
      resolveOwner: async () => makeProjectOwner(),
      prepareOwnerRequest: async () => { throw new Error("unexpected"); },
      dispatchOwnerRequest: async () => ({ accepted: true }),
      runCoordinationTurn: async () => {},
    });
    await assert.rejects(
      empty.prepareSend({ message: "Add a step", modelId: "gpt-6.2-sol" }),
      /No Project or Pack is ready/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Director Pack References cannot route to an Icon Pack draft", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-reference-routing-"));
  try {
    const candidates = [
      {
        target: {
          kind: "pack" as const,
          packId: "azure-icons",
          lifecycle: "draft" as const,
        },
        label: "Azure",
        packKind: "icons" as const,
        ready: true,
      },
      {
        target: {
          kind: "pack" as const,
          packId: "portal-components",
          lifecycle: "draft" as const,
          workspaceId: "portal-components",
        },
        label: "Portal Components",
        packKind: "components" as const,
        ready: true,
      },
    ];
    const preparedOwners: string[] = [];
    const service = new DirectorSendService({
      userDataDirectory: dir,
      listTargetCandidates: async () => candidates,
      listAcceptedPackReferences: async () => [{
        packId: "azure-icons",
        version: "1.0.0",
        contentHash: "a".repeat(64),
        name: "Azure",
        kind: "icon-collection",
      }],
      resolveOwner: async (target) => {
        if (target.kind !== "pack") return makeProjectOwner();
        return makeProjectOwner({
          ownerId: target.packId,
          ownerKind: "pack",
          taskName: target.packId === "portal-components"
            ? "pack-components-chat"
            : "pack-icons-chat",
          ownerLabel: target.packId,
          bindings: {
            packId: target.packId,
            workspaceId: target.packId,
            draftRevision: 1,
            workRevision: 1,
            contentHash: `${target.packId}:1`,
          },
        });
      },
      prepareOwnerRequest: async (owner, request) => {
        preparedOwners.push(owner.ownerId);
        return {
          instructions: "instructions",
          payloadPreview: request.message,
          summary: owner.ownerLabel,
          preparedHandle: {},
        };
      },
      dispatchOwnerRequest: async () => ({ accepted: true }),
      runCoordinationTurn: async () => {},
    });
    const prepared = await service.prepareSend({
      message: "Build a portal with @Azure 1.0.0",
      modelId: "gpt-6.2-sol",
      packReferenceVersions: [{
        packId: "azure-icons",
        version: "1.0.0",
        contentHash: "a".repeat(64),
        name: "Azure",
        label: "Azure 1.0.0",
        kind: "icon-collection",
      }],
    });
    assert.equal(prepared.ownerId, "portal-components");
    assert.deepEqual(preparedOwners, ["portal-components"]);

    const iconOnly = new DirectorSendService({
      userDataDirectory: dir,
      listTargetCandidates: async () => candidates.slice(0, 1),
      listAcceptedPackReferences: async () => [{
        packId: "azure-icons",
        version: "1.0.0",
        contentHash: "a".repeat(64),
        name: "Azure",
        kind: "icon-collection",
      }],
      resolveOwner: async () => makeIconPackOwner(),
      prepareOwnerRequest: async () => assert.fail("Icon Pack owner must not be prepared."),
      dispatchOwnerRequest: async () => ({ accepted: true }),
      runCoordinationTurn: async () => {},
    });
    await assert.rejects(
      iconOnly.prepareSend({
        message: "Build a portal with @Azure 1.0.0",
        modelId: "gpt-6.2-sol",
        packReferenceVersions: [{
          packId: "azure-icons",
          version: "1.0.0",
          contentHash: "a".repeat(64),
          name: "Azure",
          label: "Azure 1.0.0",
          kind: "icon-collection",
        }],
      }),
      /Pack References apply when creating a Project or Pack/u,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Director prepares exact accepted Pack references in the Pack owner disclosure", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-pack-references-"));
  try {
    const seen: unknown[] = [];
    const service = new DirectorSendService({
      userDataDirectory: dir,
      listAcceptedPackReferences: async () => [{
        packId: "icon-pack",
        version: "1.0.0",
        contentHash: "a".repeat(64),
        name: "Icon Pack",
        kind: "icon-collection",
      }],
      resolveOwner: async () => makeProjectOwner({
        ownerId: "component-workspace",
        ownerKind: "pack",
        lifecycle: "draft",
        taskName: "pack-components-chat",
        bindings: {
          packId: "component-workspace",
          workspaceId: "component-workspace",
          draftRevision: 4,
          workRevision: 4,
          contentHash: "component-workspace:4:0",
        },
      }),
      prepareOwnerRequest: async (_owner, request) => {
        seen.push(request);
        return {
          instructions: "instructions",
          payloadPreview: request.packReferenceVersions?.map((item) =>
            `${item.packId}@${item.version}:${item.contentHash}`).join(",") ?? "",
          summary: "Component Pack",
          preparedHandle: { requestId: request.requestId },
        };
      },
      dispatchOwnerRequest: async () => ({ accepted: true }),
      runCoordinationTurn: async () => {},
    });
    const prepared = await service.prepareSend({
      target: {
        kind: "pack",
        packId: "component-workspace",
        lifecycle: "draft",
        workspaceId: "component-workspace",
      },
      message: "Pin this icon Pack",
      modelId: "gpt-6.2-sol",
      packReferenceVersions: [{
        packId: "icon-pack",
        version: "1.0.0",
        contentHash: "a".repeat(64),
        name: "Icon Pack",
        label: "Icon Pack 1.0.0",
      }],
    });
    assert.match(prepared.ownerDisclosure.payloadPreview, /Icon Pack 1\.0\.0 \(icon-pack\)/u);
    assert.match(prepared.ownerDisclosure.payloadPreview, new RegExp("a".repeat(64)));
    assert.deepEqual(
      (seen[0] as { packReferenceVersions: unknown[] }).packReferenceVersions,
      [{
        packId: "icon-pack",
        version: "1.0.0",
        contentHash: "a".repeat(64),
        name: "Icon Pack",
        label: "Icon Pack 1.0.0",
      }],
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Director terminal owner events cannot be overwritten by late stream events", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-terminal-order-"));
  try {
    const service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async () => makeProjectOwner(),
      prepareOwnerRequest: async (_owner, request) => ({
        instructions: "instructions",
        payloadPreview: request.message,
        summary: "Checkout demo",
        preparedHandle: { requestId: request.requestId },
      }),
      dispatchOwnerRequest: async (_owner, entry) => {
        await service.recordOwnerEvent({
          requestId: entry.prepared.requestId,
          ownerId: "proj-1",
          ownerEpoch: "proj-1:v1",
          eventRevision: 1,
          state: "running",
          statusLabel: "Reply",
          message: "working",
        });
        await service.recordOwnerEvent({
          requestId: entry.prepared.requestId,
          ownerId: "proj-1",
          ownerEpoch: "proj-1:v1",
          eventRevision: 2,
          state: "completed",
          statusLabel: "Completed",
        });
        await service.recordOwnerEvent({
          requestId: entry.prepared.requestId,
          ownerId: "proj-1",
          ownerEpoch: "proj-1:v1",
          eventRevision: 3,
          state: "running",
          message: "late",
        });
        return { accepted: true };
      },
      runCoordinationTurn: async (turn) => {
        const stateTool = turn.tools.find((item) => item.name === "director_get_work_state")!;
        const coordinate = turn.tools.find((item) => item.name === "director_coordinate_request")!;
        const state = await stateTool.handler!(undefined as never, {} as never) as { snapshotRevision: number };
        await coordinate.handler!({
          snapshotRevision: state.snapshotRevision,
          action: "start",
          reasonCode: "eligible",
        }, {} as never);
      },
    });
    const prepared = await service.prepareSend({
      target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
      message: "Run work",
      modelId: "gpt-6.2-sol",
    });
    await service.send({
      prepareId: prepared.prepareId,
      expectedRequestId: prepared.requestId,
    });
    const timeline = await service.load();
    assert.equal(timeline.entries.at(-1)?.status, "completed");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

for (const [initial, late] of [
  ["failed", "completed"],
  ["interrupted", "completed"],
  ["completed", "failed"],
] as const) {
  test(`Director keeps ${initial} when a late ${late} event arrives`, async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "director-terminal-lock-"));
    try {
      let service!: DirectorSendService;
      service = new DirectorSendService({
        userDataDirectory: dir,
        resolveOwner: async () => makeProjectOwner(),
        prepareOwnerRequest: async (_owner, request) => ({
          instructions: "instructions",
          payloadPreview: request.message,
          summary: "Checkout demo",
          preparedHandle: { requestId: request.requestId },
        }),
        dispatchOwnerRequest: async (_owner, entry) => {
          await service.recordOwnerEvent({
            requestId: entry.prepared.requestId,
            ownerId: "proj-1",
            ownerEpoch: "proj-1:v1",
            eventRevision: 1,
            state: initial,
          });
          await service.recordOwnerEvent({
            requestId: entry.prepared.requestId,
            ownerId: "proj-1",
            ownerEpoch: "proj-1:v1",
            eventRevision: 2,
            state: late,
          });
          return { accepted: true };
        },
        runCoordinationTurn: async (turn) => {
          const stateTool = turn.tools.find((item) => item.name === "director_get_work_state")!;
          const coordinate = turn.tools.find((item) => item.name === "director_coordinate_request")!;
          const state = await stateTool.handler!(undefined as never, {} as never) as { snapshotRevision: number };
          await coordinate.handler!({
            snapshotRevision: state.snapshotRevision,
            action: "start",
            reasonCode: "eligible",
          }, {} as never);
        },
      });
      const prepared = await service.prepareSend({
        target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
        message: "Terminal lock",
        modelId: "gpt-6.2-sol",
      });
      await service.send({ prepareId: prepared.prepareId, expectedRequestId: prepared.requestId });
      assert.equal((await service.load()).entries.at(-1)?.status, initial);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}

test("Director dispatch rejection preserves a terminal owner result", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-terminal-dispatch-"));
  try {
    let service!: DirectorSendService;
    service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async () => makeProjectOwner(),
      prepareOwnerRequest: async (_owner, request) => ({
        instructions: "instructions",
        payloadPreview: request.message,
        summary: "Checkout demo",
        preparedHandle: { requestId: request.requestId },
      }),
      dispatchOwnerRequest: async (_owner, entry) => {
        await service.recordOwnerEvent({
          requestId: entry.prepared.requestId,
          ownerId: "proj-1",
          ownerEpoch: "proj-1:v1",
          eventRevision: 1,
          state: "completed",
        });
        return { accepted: false, reasonCode: "unavailable" as const, blockerMessage: "late reject" };
      },
      runCoordinationTurn: async (turn) => {
        const stateTool = turn.tools.find((item) => item.name === "director_get_work_state")!;
        const coordinate = turn.tools.find((item) => item.name === "director_coordinate_request")!;
        const state = await stateTool.handler!(undefined as never, {} as never) as { snapshotRevision: number };
        await coordinate.handler!({
          snapshotRevision: state.snapshotRevision,
          action: "start",
          reasonCode: "eligible",
        }, {} as never);
      },
    });
    const prepared = await service.prepareSend({
      target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
      message: "Terminal dispatch",
      modelId: "gpt-6.2-sol",
    });
    await service.send({ prepareId: prepared.prepareId, expectedRequestId: prepared.requestId });
    assert.equal((await service.load()).entries.at(-1)?.status, "completed");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Director timeline material key ignores text-only stream revisions", () => {
  const entry = {
    requestId: "request-1",
    status: "running",
    canRetry: false,
  } as any;
  const first = { revision: 1, entries: [{ ...entry, assistantUpdates: [{ message: "a" }] }], queue: [] } as any;
  const second = { revision: 2, entries: [{ ...entry, assistantUpdates: [{ message: "ab" }] }], queue: [] } as any;
  assert.equal(directorTimelineMaterialKey(first), directorTimelineMaterialKey(second));
  assert.notEqual(
    directorTimelineMaterialKey(second),
    directorTimelineMaterialKey({ ...second, entries: [{ ...entry, status: "completed" }] }),
  );
});

for (const kind of ["single", "batch"] as const) {
  test(`successful Director ${kind} dispatch stores its Project candidate`, async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), `director-${kind}-candidate-`));
    try {
      const candidate = kind === "single" ? {
        message: "Single proposal",
        candidateId: "candidate-single",
        requestId: "owner-request",
        projectId: "proj-1",
        editionId: "ed-1",
        projectVersion: "v1",
        story: { cues: [] },
        diff: [],
      } : {
        message: "Batch proposal",
        candidateId: "candidate-batch",
        requestId: "owner-request",
        projectId: "proj-1",
        projectVersion: "v1",
        editions: [{ editionId: "ed-1", editionName: "Demo", story: { cues: [] }, diff: [] }],
      };
      const service = new DirectorSendService({
        userDataDirectory: dir,
        resolveOwner: async () => makeProjectOwner(),
        prepareOwnerRequest: async (_owner, request) => ({
          instructions: "instructions",
          payloadPreview: request.message,
          summary: "Checkout demo",
          preparedHandle: { requestId: request.requestId },
        }),
        dispatchOwnerRequest: async () => ({ accepted: true, projectCandidate: candidate }),
        runCoordinationTurn: async (turn) => {
          const stateTool = turn.tools.find((item) => item.name === "director_get_work_state")!;
          const coordinate = turn.tools.find((item) => item.name === "director_coordinate_request")!;
          const state = await stateTool.handler!(undefined as never, {} as never) as { snapshotRevision: number };
          await coordinate.handler!({
            snapshotRevision: state.snapshotRevision,
            action: "start",
            reasonCode: "eligible",
          }, {} as never);
        },
      });
      const prepared = await service.prepareSend({
        target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
        message: `Create ${kind} proposal`,
        modelId: "gpt-6.2-sol",
      });
      const result = await service.send({
        prepareId: prepared.prepareId,
        expectedRequestId: prepared.requestId,
      });
      assert.equal(result.timeline.entries.at(-1)?.projectCandidate?.candidateId, candidate.candidateId);
      const retired = await service.retireProjectCandidate({ requestId: prepared.requestId });
      assert.equal(retired.entries.at(-1)?.projectCandidate, undefined);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}

test("DirectorSend rejects accepted Packs and stale owner/input changes after prepare", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-send-"));
  try {
    let liveOwner = makeProjectOwner();
    const service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async (target) => {
        if (target.kind === "pack") {
          return makeProjectOwner({
            ownerId: target.packId,
            ownerKind: "pack",
            lifecycle: target.lifecycle,
            taskName: "pack-components-chat",
          });
        }
        return liveOwner;
      },
      prepareOwnerRequest: async () => ({
        instructions: "instructions",
        payloadPreview: "payload",
        summary: "Checkout demo",
        preparedHandle: { ok: true },
      }),
      dispatchOwnerRequest: async () => ({ accepted: true }),
      runCoordinationTurn: async () => {},
    });

    await assert.rejects(
      () =>
        service.prepareSend({
          target: { kind: "pack", packId: "pack-1", lifecycle: "accepted", version: "1.0.0" },
          message: "Update icon",
          modelId: "gpt-6.2-sol",
        }),
      /Accepted Pack versions are read-only/,
    );

    const prepared = await service.prepareSend({
      target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
      message: "Refine narration",
      modelId: "gpt-6.2-sol",
    });

    // Mutate live owner version after prepare, before send.
    liveOwner = makeProjectOwner({
      ownerEpoch: "proj-1:v2",
      bindings: { ...liveOwner.bindings, projectVersion: "v2", contentHash: "hash-v2" },
    });

    const rejected = await service.send({
      prepareId: prepared.prepareId,
      expectedRequestId: prepared.requestId,
    });
    assert.equal(rejected.status, "rejected");
    assert.equal(rejected.reasonCode, "stale");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("DirectorSend coordinates start, queues competing claims, and releases when blocker clears", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-send-"));
  try {
    const dispatched: string[] = [];
    let externalActive = true;
    const owners: Record<string, DirectorSendOwnerBinding> = {
      "proj-1": makeProjectOwner({
        ownerId: "proj-1",
        claims: [{ id: "project-file:Q:\\demos\\shared\\demo.yaml", access: "write" }],
      }),
    };

    const service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async (target) =>
        target.kind === "project" ? owners[target.projectId] ?? null : null,
      externalClaims: () =>
        externalActive
          ? [{ id: "project-file:Q:\\demos\\shared\\demo.yaml", access: "write" }]
          : [],
      prepareOwnerRequest: async (owner, req) => ({
        instructions: "inst",
        payloadPreview: req.message,
        summary: owner.ownerLabel,
        preparedHandle: { requestId: req.requestId },
      }),
      dispatchOwnerRequest: async (_owner, entry) => {
        dispatched.push(entry.prepared.requestId);
        return { accepted: true };
      },
      runCoordinationTurn: async (turn) => {
        assert.equal(turn.enableSkills, true);
        const getState = turn.tools.find((t) => t.name === "director_get_work_state")!;
        const coord = turn.tools.find((t) => t.name === "director_coordinate_request")!;
        const report = turn.tools.find((t) => t.name === "director_report_status")!;
        const state = (await getState.handler!(undefined as never, {} as never)) as { snapshotRevision: number };
        const res = (await coord.handler!(
          {
            snapshotRevision: state.snapshotRevision,
            action: "start",
            reasonCode: "eligible",
          },
          {} as never,
        )) as { disposition: string };
        // Repeat call returns same outcome without duplicate dispatch.
        const res2 = (await coord.handler!(
          {
            snapshotRevision: state.snapshotRevision,
            action: "start",
            reasonCode: "eligible",
          },
          {} as never,
        )) as { disposition: string };
        assert.equal(res2.disposition, res.disposition);
        await report.handler!(
          { revision: 1, statusCode: res.disposition, message: "Coordinated." },
          {} as never,
        );
        // Duplicate revision is ignored.
        await report.handler!(
          { revision: 1, statusCode: res.disposition, message: "Duplicate." },
          {} as never,
        );
      },
    });

    const prep = await service.prepareSend({
      target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
      message: "Draft captions",
      modelId: "gpt-6.2-sol",
    });
    const queued = await service.send({
      prepareId: prep.prepareId,
      expectedRequestId: prep.requestId,
    });
    assert.equal(queued.status, "queued");
    assert.equal(queued.reasonCode, "claim-conflict");
    assert.equal(dispatched.length, 0);
    assert.equal(queued.timeline.entries[0]?.assistantUpdates.length, 1);

    // Clear external blocker and recheck queue -> automatic dispatch once.
    externalActive = false;
    await service.recheckQueue();
    assert.deepEqual(dispatched, [prep.requestId]);
    const snap = await service.load();
    assert.equal(snap.entries[0]?.status, "running");
    assert.equal(snap.queue.length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("DirectorSend removal prevents dispatch, restart marks queued Not sent, and monitor deduplicates", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-send-"));
  try {
    let dispatched = 0;
    let monitorFail = true;
    const owner = makeProjectOwner({
      claimsKnown: false, // Forces unknown-state queue.
    });

    test("DirectorSend reclassifies stale completed Pack entries with no result", async () => {
      const dir = await mkdtemp(path.join(os.tmpdir(), "director-send-stale-result-"));
      try {
        await mkdir(dir, { recursive: true });
        await writeFile(path.join(dir, "director-send-state.json"), JSON.stringify({
          version: 1,
          revision: 1,
          entries: [{
            id: "entry-1",
            requestId: "request-1",
            ownerId: "pack-1",
            ownerKind: "pack",
            ownerLabel: "Azure",
            routeKey: "pack:pack-1",
            target: { kind: "pack", packId: "pack-1", lifecycle: "draft" },
            userMessage: "Import icons",
            status: "completed",
            assistantUpdates: [],
            createdAt: "2026-12-01T10:00:00.000Z",
            updatedAt: "2026-12-01T10:01:00.000Z",
          }],
          queue: [],
        }));
        const service = new DirectorSendService({
          userDataDirectory: dir,
          resolveOwner: async () => makeIconPackOwner("pack-1"),
          prepareOwnerRequest: async () => ({
            instructions: "",
            payloadPreview: "",
            summary: "",
            preparedHandle: {},
          }),
          dispatchOwnerRequest: async () => ({ accepted: true }),
          runCoordinationTurn: async () => {},
        });
        const loaded = await service.load();
        assert.equal(loaded.entries[0]?.status, "failed");
        assert.match(loaded.entries[0]?.blockerMessage ?? "", /without a result/u);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
    const service1 = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async () => owner,
      prepareOwnerRequest: async () => ({
        instructions: "inst",
        payloadPreview: "msg",
        summary: "Checkout demo",
        preparedHandle: {},
      }),
      dispatchOwnerRequest: async () => {
        dispatched += 1;
        return { accepted: true };
      },
      runCoordinationTurn: async (turn) => {
        if (turn.taskName === "director-monitor" && monitorFail) {
          throw new Error("Monitor model unavailable");
        }
        const getState = turn.tools.find((t) => t.name === "director_get_work_state")!;
        const coord = turn.tools.find((t) => t.name === "director_coordinate_request");
        if (coord) {
          const state = (await getState.handler!(undefined as never, {} as never)) as { snapshotRevision: number };
          await coord.handler!(
            {
              snapshotRevision: state.snapshotRevision,
              action: "queue",
              reasonCode: "unknown-state",
            },
            {} as never,
          );
        }
      },
    });

    const p1 = await service1.prepareSend({
      target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
      message: "First",
      modelId: "gpt-6.2-sol",
    });
    await service1.send({ prepareId: p1.prepareId, expectedRequestId: p1.requestId });

    // Remove p1 from queue before claims become known -> must not dispatch.
    await service1.removeQueueItem({ requestId: p1.requestId });
    owner.claimsKnown = true;
    await service1.recheckQueue();
    assert.equal(dispatched, 0);

    // Queue p2 while claims unknown, then simulate restart.
    owner.claimsKnown = false;
    const p2 = await service1.prepareSend({
      target: { kind: "project", projectId: "proj-1", editionId: "ed-1" },
      message: "Second",
      modelId: "gpt-6.2-sol",
    });
    await service1.send({ prepareId: p2.prepareId, expectedRequestId: p2.requestId });

    const service2 = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async () => ({ ...owner, claimsKnown: true }),
      prepareOwnerRequest: async () => ({
        instructions: "inst",
        payloadPreview: "msg",
        summary: "Checkout demo",
        preparedHandle: {},
      }),
      dispatchOwnerRequest: async () => {
        dispatched += 1;
        return { accepted: true };
      },
      runCoordinationTurn: async () => {
        if (monitorFail) throw new Error("Monitor model unavailable");
      },
    });
    const afterRestart = await service2.load();
    const p2After = afterRestart.entries.find((e) => e.requestId === p2.requestId);
    assert.equal(p2After?.status, "not-sent");
    await service2.recheckQueue();
    assert.equal(dispatched, 0);

    // Live owner event updates status even when monitor model fails, and ignores stale revisions.
    await service2.recordOwnerEvent({
      requestId: p2.requestId,
      ownerId: "proj-1",
      ownerEpoch: "proj-1:v1",
      eventRevision: 2,
      state: "needs-you",
      requiresAuthorAction: true,
      decisionId: "dec-1",
    });
    await service2.recordOwnerEvent({
      requestId: p2.requestId,
      ownerId: "proj-1",
      ownerEpoch: "proj-1:v1",
      eventRevision: 1, // Stale revision!
      state: "completed",
    });
    const snap = await service2.load();
    assert.equal(snap.entries.find((e) => e.requestId === p2.requestId)?.status, "needs-you");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Renderer composer drafts, target options, and Enter/IME rules stay isolated", () => {
  const drafts = new DirectorDraftStore();
  const projTarget: DirectorTargetRef = { kind: "project", projectId: "p1", editionId: "e1" };
  const packTarget: DirectorTargetRef = { kind: "pack", packId: "pk1", lifecycle: "draft" };
  drafts.set("project:p1:e1", "Project draft");
  drafts.set("pack:pk1:draft:draft", "Pack draft");
  assert.equal(drafts.get("project:p1:e1"), "Project draft");
  assert.equal(drafts.get("pack:pk1:draft:draft"), "Pack draft");
  drafts.clearSubmitted("project:p1:e1", "Changed text");
  assert.equal(drafts.get("project:p1:e1"), "Project draft");
  drafts.clearSubmitted("project:p1:e1", "Project draft");
  assert.equal(drafts.get("project:p1:e1"), "");

  assert.equal(
    shouldSendOnComposerKeydown(
      { key: "Enter", shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, repeat: false },
      true,
    ),
    "ignore",
  );
  assert.equal(
    shouldSendOnComposerKeydown(
      { key: "Enter", shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, repeat: true },
      false,
    ),
    "ignore",
  );
  assert.equal(
    shouldSendOnComposerKeydown(
      { key: "Enter", shiftKey: true, ctrlKey: false, metaKey: false, altKey: false, repeat: false },
      false,
    ),
    "newline",
  );
  assert.equal(
    shouldSendOnComposerKeydown(
      { key: "Enter", shiftKey: false, ctrlKey: true, metaKey: false, altKey: false, repeat: false },
      false,
    ),
    "newline",
  );
  assert.equal(
    shouldSendOnComposerKeydown(
      { key: "Enter", shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, repeat: false },
      false,
    ),
    "send",
  );

  const projection: DirectorProjection = {
    revision: 1,
    coverage: [],
    owners: [
      {
        id: projTarget.projectId,
        kind: "project",
        label: "Demo",
        routeKey: "project:p1",
        source: "projects",
        lifecycle: "open",
        state: "idle",
        availability: "current",
        lastUpdatedAt: new Date().toISOString(),
        editions: [{ id: "e1", name: "Main" }],
      },
      {
        id: packTarget.packId,
        kind: "pack",
        label: "Azure Pack",
        routeKey: "pack:pk1",
        source: "packs",
        lifecycle: "accepted",
        state: "idle",
        availability: "current",
        lastUpdatedAt: new Date().toISOString(),
        packVersion: "1.0.0",
      },
    ],
    work: [],
  };
  const opts = buildDirectorTargetOptions(projection);
  assert.equal(opts.length, 2);
  assert.equal(opts[0]?.ready, true);
  assert.equal(opts[1]?.ready, false);
  assert.match(opts[1]?.reason ?? "", /read-only/i);
});

test("DirectorSend marks Pack run as needs-you and retryable when dispatch ends on pending site approval", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-send-approval-"));
  try {
    const owner: DirectorSendOwnerBinding = {
      ownerId: "icon-workspace-1",
      ownerKind: "pack",
      ownerLabel: "Azure Pack",
      ownerEpoch: "icon-workspace-1:1",
      routeKey: "pack:icon-workspace-1",
      lifecycle: "draft",
      taskName: "pack-icons-chat",
      supportedOperations: ["send"],
      ready: true,
      bindings: { workspaceId: "icon-workspace-1", draftRevision: 1, workRevision: 1, contentHash: "hash-1" },
      claims: [],
      claimsKnown: true,
      dependenciesReady: true,
      capacityLimit: 1,
      activeCapacityUsed: 0,
    };
    let dispatchDone!: () => void;
    const dispatched = new Promise<void>((resolve) => {
      dispatchDone = resolve;
    });
    const service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async (target) =>
        target.kind === "pack" && target.packId === owner.ownerId ? owner : null,
      prepareOwnerRequest: async (resolved, req) => ({
        instructions: "inst",
        payloadPreview: req.message,
        summary: resolved.ownerLabel,
        preparedHandle: { requestId: req.requestId },
      }),
      dispatchOwnerRequest: async () => {
        setImmediate(dispatchDone);
        return {
          accepted: false,
          needsAuthorAction: true,
          reasonCode: "dependency",
          blockerMessage: "Waiting for you to allow iconcloud.design. Allow access and retry.",
        };
      },
      runCoordinationTurn: async (turn) => {
        if (turn.taskName !== "director-coordinate") return;
        const getState = turn.tools.find((item) => item.name === "director_get_work_state")!;
        const coordinate = turn.tools.find((item) => item.name === "director_coordinate_request")!;
        const state = (await getState.handler!(undefined as never, {} as never)) as {
          snapshotRevision: number;
        };
        await coordinate.handler!(
          {
            snapshotRevision: state.snapshotRevision,
            action: "start",
            reasonCode: "eligible",
          },
          {} as never,
        );
      },
    });

    const prepared = await service.prepareSend({
      target: { kind: "pack", packId: owner.ownerId, lifecycle: "draft", workspaceId: owner.ownerId, draftRevision: 1 },
      message: "Collect Azure icons",
      modelId: "gpt-6.2-sol",
    });
    await service.send({
      prepareId: prepared.prepareId,
      expectedRequestId: prepared.requestId,
    });
    await dispatched;
    await new Promise<void>((resolve) => setImmediate(resolve));
    const snapshot = service.snapshot();
    assert.equal(snapshot.entries[0]?.status, "needs-you");
    assert.equal(snapshot.entries[0]?.canRetry, true);
    assert.match(
      snapshot.entries[0]?.blockerMessage ?? "",
      /Waiting for you to allow iconcloud\.design/u,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Autopilot Pack failure retries once by re-inspecting saved state and succeeds on second attempt", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-autopilot-retry-"));
  try {
    let savedRevision = 1;
    let dispatchCount = 0;
    const preparedRevisions: number[] = [];
    const retryPreparedTargets: number[] = [];
    const owner = makeIconPackOwner("icon-pack-retry");

    const service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async () => ({
        ...owner,
        ownerEpoch: `${owner.ownerId}:${savedRevision}`,
        bindings: { ...owner.bindings, draftRevision: savedRevision },
      }),
      prepareOwnerRequest: async (resolvedOwner, request) => {
        if (request.target.kind === "pack" && request.target.lifecycle === "draft" &&
            typeof request.target.draftRevision === "number") {
          retryPreparedTargets.push(request.target.draftRevision);
        }
        preparedRevisions.push(resolvedOwner.bindings.draftRevision ?? -1);
        return {
          instructions: "instructions",
          payloadPreview: request.message,
          summary: "Azure Icons",
          preparedHandle: { requestId: request.requestId, revision: resolvedOwner.bindings.draftRevision },
        };
      },
      dispatchOwnerRequest: async (resolvedOwner, entry) => {
        dispatchCount += 1;
        if (dispatchCount === 1) {
          savedRevision = 2;
          await service.recordOwnerEvent({
            requestId: entry.prepared.requestId,
            ownerId: resolvedOwner.ownerId,
            ownerEpoch: resolvedOwner.ownerEpoch,
            eventRevision: 1,
            state: "failed",
            reasonCode: "unavailable",
            blockerMessage: "Transient Pack build failure.",
            message: "Transient Pack build failure.",
          });
          return { accepted: true };
        }
        await service.recordOwnerEvent({
          requestId: entry.prepared.requestId,
          ownerId: resolvedOwner.ownerId,
          ownerEpoch: resolvedOwner.ownerEpoch,
          eventRevision: 1,
          state: "completed",
          statusLabel: "Completed",
          message: "Pack completed on retry.",
        });
        return { accepted: true };
      },
      runCoordinationTurn: async (turn) => {
        const stateTool = turn.tools.find((t) => t.name === "director_get_work_state")!;
        const coord = turn.tools.find((t) => t.name === "director_coordinate_request")!;
        const state = await stateTool.handler!(undefined as never, {} as never) as { snapshotRevision: number };
        await coord.handler!({
          snapshotRevision: state.snapshotRevision,
          action: "start",
          reasonCode: "eligible",
        }, {} as never);
      },
    });

    const prepared = await service.prepareSend({
      target: { kind: "pack", packId: owner.ownerId, lifecycle: "draft", workspaceId: owner.ownerId, draftRevision: 1 },
      message: "Build Azure icons",
      modelId: "gpt-6.2-sol",
      mode: "autopilot",
    });
    await service.send({
      prepareId: prepared.prepareId,
      expectedRequestId: prepared.requestId,
    });

    const snapshot = service.snapshot();
    assert.equal(dispatchCount, 2);
    assert.deepEqual(preparedRevisions, [1, 2]);
    assert.deepEqual(retryPreparedTargets, [1, 2]);
    assert.equal(snapshot.entries.length, 2);
    assert.equal(snapshot.entries[0]?.status, "failed");
    assert.equal(snapshot.entries[0]?.autoRetryAttempted, true);
    assert.equal(snapshot.entries[1]?.status, "completed");
    assert.equal(snapshot.entries[1]?.autoRetryAttempted, true);
    assert.equal(snapshot.entries[1]?.autoRetryOfRequestId, snapshot.entries[0]?.requestId);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Autopilot Pack second failure stops without infinite loop and shows cause to user", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-autopilot-second-fail-"));
  try {
    let dispatchCount = 0;
    const owner = makeIconPackOwner("icon-pack-fail2");
    owner.bindings = { ...owner.bindings, draftRevision: 1, workRevision: 1 };

    const service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async () => owner,
      prepareOwnerRequest: async (_owner, request) => ({
        instructions: "instructions",
        payloadPreview: request.message,
        summary: "Azure Icons",
        preparedHandle: { requestId: request.requestId },
      }),
      dispatchOwnerRequest: async (resolvedOwner, entry) => {
        dispatchCount += 1;
        await service.recordOwnerEvent({
          requestId: entry.prepared.requestId,
          ownerId: resolvedOwner.ownerId,
          ownerEpoch: resolvedOwner.ownerEpoch,
          eventRevision: 1,
          state: "failed",
          reasonCode: "unavailable",
          blockerMessage: dispatchCount === 1 ? "First failure." : "Second failure cause for user.",
          message: dispatchCount === 1 ? "First failure." : "Second failure cause for user.",
        });
        return { accepted: true };
      },
      runCoordinationTurn: async (turn) => {
        const stateTool = turn.tools.find((t) => t.name === "director_get_work_state")!;
        const coord = turn.tools.find((t) => t.name === "director_coordinate_request")!;
        const state = await stateTool.handler!(undefined as never, {} as never) as { snapshotRevision: number };
        await coord.handler!({
          snapshotRevision: state.snapshotRevision,
          action: "start",
          reasonCode: "eligible",
        }, {} as never);
      },
    });

    const prepared = await service.prepareSend({
      target: { kind: "pack", packId: owner.ownerId, lifecycle: "draft", workspaceId: owner.ownerId, draftRevision: 1 },
      message: "Build Azure icons",
      modelId: "gpt-6.2-sol",
      mode: "autopilot",
    });
    await service.send({
      prepareId: prepared.prepareId,
      expectedRequestId: prepared.requestId,
    });

    const snapshot = service.snapshot();
    assert.equal(dispatchCount, 2);
    assert.equal(snapshot.entries.length, 2);
    assert.equal(snapshot.entries[1]?.status, "failed");
    assert.equal(snapshot.entries[1]?.blockerMessage, "Second failure cause for user.");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Autopilot Pack does not auto-retry after user Stop or denied permission", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "director-autopilot-no-retry-"));
  try {
    let dispatchCount = 0;
    const owner = makeIconPackOwner("icon-pack-no-retry");
    owner.bindings = { ...owner.bindings, draftRevision: 1, workRevision: 1 };
    let stopOnFirst = true;

    const service = new DirectorSendService({
      userDataDirectory: dir,
      resolveOwner: async () => owner,
      prepareOwnerRequest: async (_owner, request) => ({
        instructions: "instructions",
        payloadPreview: request.message,
        summary: "Azure Icons",
        preparedHandle: { requestId: request.requestId },
      }),
      stopOwnerRequest: async () => true,
      dispatchOwnerRequest: async (resolvedOwner, entry) => {
        dispatchCount += 1;
        if (stopOnFirst) {
          await service.stopRequest({ requestId: entry.prepared.requestId });
          return { accepted: false, reasonCode: "unavailable", blockerMessage: "Stopped by user." };
        }
        await service.recordOwnerEvent({
          requestId: entry.prepared.requestId,
          ownerId: resolvedOwner.ownerId,
          ownerEpoch: resolvedOwner.ownerEpoch,
          eventRevision: 1,
          state: "failed",
          reasonCode: "unavailable",
          requiresAuthorAction: true,
          blockerMessage: "Permission denied by user.",
          message: "Permission denied by user.",
        });
        return { accepted: true };
      },
      runCoordinationTurn: async (turn) => {
        const stateTool = turn.tools.find((t) => t.name === "director_get_work_state")!;
        const coord = turn.tools.find((t) => t.name === "director_coordinate_request")!;
        const state = await stateTool.handler!(undefined as never, {} as never) as { snapshotRevision: number };
        await coord.handler!({
          snapshotRevision: state.snapshotRevision,
          action: "start",
          reasonCode: "eligible",
        }, {} as never);
      },
    });

    const first = await service.prepareSend({
      target: { kind: "pack", packId: owner.ownerId, lifecycle: "draft", workspaceId: owner.ownerId, draftRevision: 1 },
      message: "Build Azure icons",
      modelId: "gpt-6.2-sol",
      mode: "autopilot",
    });
    await service.send({ prepareId: first.prepareId, expectedRequestId: first.requestId });
    assert.equal(dispatchCount, 1);
    assert.equal(service.snapshot().entries[0]?.status, "interrupted");

    stopOnFirst = false;
    const second = await service.prepareSend({
      target: { kind: "pack", packId: owner.ownerId, lifecycle: "draft", workspaceId: owner.ownerId, draftRevision: 1 },
      message: "Build Azure icons again",
      modelId: "gpt-6.2-sol",
      mode: "autopilot",
    });
    await service.send({ prepareId: second.prepareId, expectedRequestId: second.requestId });
    assert.equal(dispatchCount, 2);
    assert.equal(service.snapshot().entries.length, 2);
    assert.equal(service.snapshot().entries[1]?.status, "failed");
    assert.equal(service.snapshot().entries[1]?.autoRetryAttempted, undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
