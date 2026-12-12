import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import type { Tool } from "@microsoft/copilot-sdk";
import { sendAndRecordChatTurn } from "../src/main/chat-ipc.js";
import { ChatMetadataStore } from "../src/main/chat-metadata-store.js";
import { ChatService } from "../src/main/chat-service.js";
import type { CopilotService } from "../src/main/copilot.js";
import { ProjectStore } from "../src/main/project-store.js";
import type { ChatStreamEvent } from "../src/shared/chat-stream.js";
import type { Story } from "../src/shared/model.js";
import type { ProjectApplyPermissionFacts } from "../src/shared/permissions.js";
import { stringifyProjectYaml } from "../src/shared/validation.js";
import { makeTestDirectory, sampleProject } from "./helpers.js";

function twoEditionProject() {
  const project = sampleProject();
  project.editions.push({
    schemaVersion: 1,
    id: "edition-2",
    name: "Second edition",
    referenceIds: [],
    reviewState: "reviewed",
    story: {
      cues: [{ id: "cue-2", narration: "Original second story.", actions: [] }],
    },
  });
  return project;
}

async function setupModeProject() {
  const testDirectory = await makeTestDirectory();
  const projectDirectory = path.join(testDirectory.path, "project");
  await mkdir(projectDirectory);
  const store = new ProjectStore();
  const project = twoEditionProject();
  await store.create(projectDirectory, project);
  const filePath = store.getOpenProjectContext().filePath;
  return {
    directory: testDirectory.path,
    filePath,
    store,
    project,
    cleanup: testDirectory.cleanup,
  };
}

function makeFakeCopilot() {
  const calls: Array<{
    kind: "single" | "batch";
    prompt: string;
    hasCanvasOwner: boolean;
    readOnly: boolean;
  }> = [];
  let singleResponder: (prompt: string) => Promise<unknown> = async (prompt) => {
    const payload = JSON.parse(prompt) as { story: Story };
    const story = structuredClone(payload.story);
    story.cues[0]!.narration = "Updated in mode test.";
    return { message: "Updated the story.", story, a2uiMessages: [] };
  };
  let batchResponder: (prompt: string) => Promise<unknown> = async (prompt) => {
    const payload = JSON.parse(prompt) as { editions: Array<{ editionId: string; story: Story }> };
    return {
      message: "Updated all target editions.",
      editions: payload.editions.map(({ editionId, story }) => {
        const revised = structuredClone(story);
        revised.cues[0]!.narration = `Updated ${editionId}.`;
        return { editionId, story: revised };
      }),
    };
  };
  let onAbort = async () => {};

  const copilot = {
    isModelAvailable: (modelId: string) => modelId === "model-1",
    getModelChoice: () => undefined,
    generateChat: async (
      prompt: string,
      _modelId: string,
      _reasoningEffort?: string,
      _onMessageDelta?: (delta: string) => void,
      canvasOwner?: unknown,
      _onActivity?: unknown,
      _expectedDisclosure?: string,
      readOnly = false,
    ) => {
      calls.push({ kind: "single", prompt, hasCanvasOwner: Boolean(canvasOwner), readOnly });
      return await singleResponder(prompt);
    },
    generateChatBatch: async (
      prompt: string,
      _modelId: string,
      _reasoningEffort?: string,
      _attachments?: unknown,
      _beforeSend?: unknown,
      _onMessageDelta?: unknown,
      _reviewedPageOptions?: unknown,
      _onActivity?: unknown,
      _expectedDisclosure?: string,
      readOnly = false,
    ) => {
      calls.push({ kind: "batch", prompt, hasCanvasOwner: false, readOnly });
      return await batchResponder(prompt);
    },
    abortCurrentRequest: async () => onAbort(),
    retireCanvasOwner: async () => {},
  } as unknown as CopilotService;

  return {
    copilot,
    calls,
    setSingleResponder: (fn: (prompt: string) => Promise<unknown>) => {
      singleResponder = fn;
    },
    setBatchResponder: (fn: (prompt: string) => Promise<unknown>) => {
      batchResponder = fn;
    },
    setOnAbort: (fn: () => Promise<void>) => {
      onAbort = fn;
    },
  };
}

test("Story Chat defaults to Interactive and rejects invalid execution modes", async (t) => {
  const { store, project, cleanup } = await setupModeProject();
  t.after(cleanup);
  const { copilot } = makeFakeCopilot();
  const authCalls: ProjectApplyPermissionFacts[] = [];

  const chat = new ChatService(
    store,
    copilot,
    () => false,
    () => {},
    async (_projectId, facts) => { authCalls.push(facts); },
  );

  const interactive = await chat.sendMessage("Revise the intro", "edition-1", "model-1");
  assert.equal(interactive.mode, undefined);
  assert.equal(interactive.applied, undefined);
  assert.equal(interactive.candidate.diff.length > 0, true);
  assert.equal(authCalls.length, 0);
  assert.equal(
    store.getOpenProjectContext().project.editions[0]!.story.cues[0]!.narration,
    project.editions[0]!.story.cues[0]!.narration,
  );

  await assert.rejects(
    async () => chat.sendMessage("Revise", "edition-1", "model-1", undefined, undefined, "bogus"),
    /Invalid option/i,
  );
});

test("Story Plan mode is read-only at host boundaries and blocks browser mutations and canvas writes", async (t) => {
  const { store, project, cleanup } = await setupModeProject();
  t.after(cleanup);
  const { copilot, calls, setSingleResponder, setBatchResponder } = makeFakeCopilot();
  const authCalls: ProjectApplyPermissionFacts[] = [];
  const initialVersion = store.getOpenProjectContext().version;

  const chat = new ChatService(
    store,
    copilot,
    () => false,
    () => {},
    async (_projectId, facts) => { authCalls.push(facts); },
  );

  const toolCalls: string[] = [];
  const rawTools: Tool[] = [
    {
      name: "browser_snapshot",
      description: "Read-only browser snapshot",
      handler: async () => {
        toolCalls.push("browser_snapshot");
        return { textResultForLlm: "snapshot-ok", resultType: "success" as const };
      },
    },
    {
      name: "canvas_get_state",
      description: "Read-only canvas state",
      handler: async () => {
        toolCalls.push("canvas_get_state");
        return { textResultForLlm: "canvas-ok", resultType: "success" as const };
      },
    },
    {
      name: "browser_click",
      description: "Mutating browser click",
      handler: async () => {
        toolCalls.push("browser_click");
        return { textResultForLlm: "clicked", resultType: "success" as const };
      },
    },
    {
      name: "canvas_invoke_action",
      description: "Canvas write action",
      handler: async () => {
        toolCalls.push("canvas_invoke_action");
        return { textResultForLlm: "canvas-mutated", resultType: "success" as const };
      },
    },
  ];
  const guardedTools = chat.guardStoryPlanTools(rawTools);
  const byName = new Map(guardedTools.map((tool) => [tool.name, tool]));
  const invocation = { sessionId: "s1", toolCallId: "t1", toolName: "", arguments: {} };

  setSingleResponder(async (prompt) => {
    const snap = await byName.get("browser_snapshot")!.handler!({}, { ...invocation, toolName: "browser_snapshot" });
    const canvasRead = await byName.get("canvas_get_state")!.handler!({}, { ...invocation, toolName: "canvas_get_state" });
    const click = await byName.get("browser_click")!.handler!({}, { ...invocation, toolName: "browser_click" });
    const canvasWrite = await byName.get("canvas_invoke_action")!.handler!({}, { ...invocation, toolName: "canvas_invoke_action" });

    assert.deepEqual(snap, { textResultForLlm: "snapshot-ok", resultType: "success" });
    assert.deepEqual(canvasRead, { textResultForLlm: "canvas-ok", resultType: "success" });
    assert.equal((click as { resultType: string }).resultType, "failure");
    assert.match((click as { textResultForLlm: string }).textResultForLlm, /Plan mode is active/);
    assert.equal((canvasWrite as { resultType: string }).resultType, "failure");
    assert.match((canvasWrite as { textResultForLlm: string }).textResultForLlm, /Plan mode is active/);

    const payload = JSON.parse(prompt) as { story: Story; mode?: string };
    assert.equal(payload.mode, "plan");
    const mutated = structuredClone(payload.story);
    mutated.cues[0]!.narration = "Model tried to mutate in Plan mode.";
    return { message: "1. Update the intro cue.", story: mutated, a2uiMessages: [] };
  });

  const singlePlan = await chat.sendMessage(
    "Plan how to improve the intro",
    "edition-1",
    "model-1",
    undefined,
    undefined,
    "plan",
  );
  assert.equal(singlePlan.mode, "plan");
  assert.equal(singlePlan.applied, undefined);
  assert.equal(singlePlan.candidate.message, "1. Update the intro cue.");
  assert.deepEqual(singlePlan.candidate.diff, []);
  assert.equal(
    singlePlan.candidate.story.cues[0]!.narration,
    project.editions[0]!.story.cues[0]!.narration,
  );
  assert.equal(calls[0]!.hasCanvasOwner, false);
  assert.equal(calls[0]!.readOnly, true);
  assert.deepEqual(toolCalls, ["browser_snapshot", "canvas_get_state"]);
  assert.equal(authCalls.length, 0);
  assert.equal(store.getOpenProjectContext().version, initialVersion);
  await assert.rejects(
    async () => chat.applyCandidate(singlePlan.candidate.candidateId),
    /no longer active/,
  );

  // Outside Plan mode, the same guarded mutation tools run normally.
  await byName.get("browser_click")!.handler!({}, { ...invocation, toolName: "browser_click" });
  await byName.get("canvas_invoke_action")!.handler!({}, { ...invocation, toolName: "canvas_invoke_action" });
  assert.deepEqual(toolCalls, [
    "browser_snapshot",
    "canvas_get_state",
    "browser_click",
    "canvas_invoke_action",
  ]);

  // Batch Plan mode is also read-only.
  setBatchResponder(async (prompt) => {
    const payload = JSON.parse(prompt) as { editions: Array<{ editionId: string; story: Story }>; mode?: string };
    assert.equal(payload.mode, "plan");
    return {
      message: "1. Align both editions.",
      editions: payload.editions.map(({ editionId, story }) => {
        const revised = structuredClone(story);
        revised.cues[0]!.narration = `Mutated ${editionId}`;
        return { editionId, story: revised };
      }),
    };
  });
  const batchPlan = await chat.sendBatchMessage(
    "Plan updates for both editions",
    ["edition-1", "edition-2"],
    "model-1",
    initialVersion,
    undefined,
    undefined,
    undefined,
    "plan",
  );
  assert.equal(batchPlan.mode, "plan");
  assert.equal(batchPlan.applied, undefined);
  assert.equal(calls[1]!.readOnly, true);
  assert.equal(batchPlan.candidate.editions.every((e) => e.diff.length === 0), true);
  assert.equal(store.getOpenProjectContext().version, initialVersion);
  await assert.rejects(
    async () => chat.applyBatchCandidate(batchPlan.candidate.candidateId),
    /no longer active/,
  );
});

test("Story Autopilot applies single and multi-edition changes via authorizeProjectApply and supports undo", async (t) => {
  const { store, project, cleanup } = await setupModeProject();
  t.after(cleanup);
  const { copilot } = makeFakeCopilot();
  const authFacts: ProjectApplyPermissionFacts[] = [];

  const chat = new ChatService(
    store,
    copilot,
    () => false,
    () => {},
    async (_projectId, facts, stillCurrent) => {
      assert.equal(stillCurrent(), true);
      authFacts.push(facts);
    },
  );

  // Single-edition Autopilot + Undo
  const singleResult = await chat.sendMessage(
    "Update the intro",
    "edition-1",
    "model-1",
    undefined,
    undefined,
    "autopilot",
  );
  assert.equal(singleResult.mode, "autopilot");
  assert.ok(singleResult.applied);
  assert.equal(authFacts.length, 1);
  assert.deepEqual(authFacts[0]!.targetIds, ["edition-1"]);
  assert.equal(
    store.getOpenProjectContext().project.editions[0]!.story.cues[0]!.narration,
    "Updated in mode test.",
  );

  await chat.undoChange(singleResult.applied!.undoId);
  assert.equal(
    store.getOpenProjectContext().project.editions[0]!.story.cues[0]!.narration,
    project.editions[0]!.story.cues[0]!.narration,
  );

  // Multi-edition Batch Autopilot + Batch Undo
  const versionBeforeBatch = store.getOpenProjectContext().version;
  const batchResult = await chat.sendBatchMessage(
    "Update both editions",
    ["edition-1", "edition-2"],
    "model-1",
    versionBeforeBatch,
    undefined,
    undefined,
    undefined,
    "autopilot",
  );
  assert.equal(batchResult.mode, "autopilot");
  assert.ok(batchResult.applied);
  assert.equal(authFacts.length, 2);
  assert.deepEqual(authFacts[1]!.targetIds, ["edition-1", "edition-2"]);
  assert.equal(
    store.getOpenProjectContext().project.editions[0]!.story.cues[0]!.narration,
    "Updated edition-1.",
  );
  assert.equal(
    store.getOpenProjectContext().project.editions[1]!.story.cues[0]!.narration,
    "Updated edition-2.",
  );

  await chat.undoBatchChange(batchResult.applied!.undoId);
  assert.equal(
    store.getOpenProjectContext().project.editions[0]!.story.cues[0]!.narration,
    project.editions[0]!.story.cues[0]!.narration,
  );
  assert.equal(
    store.getOpenProjectContext().project.editions[1]!.story.cues[0]!.narration,
    project.editions[1]!.story.cues[0]!.narration,
  );
});

test("Story Autopilot fails closed on invalid output, permission denial, stale context, and cancellation", async (t) => {
  const { filePath, store, cleanup } = await setupModeProject();
  t.after(cleanup);
  const { copilot, setSingleResponder, setBatchResponder } = makeFakeCopilot();
  const streamEvents: ChatStreamEvent[] = [];
  let allowApply = true;
  let mutateOnDiskDuringAuth = false;
  let cancelDuringAuth = false;

  let chat!: ChatService;
  chat = new ChatService(
    store,
    copilot,
    () => false,
    (event) => { streamEvents.push(event); },
    async () => {
      if (!allowApply) {
        throw new Error("Project change permission denied.");
      }
      if (mutateOnDiskDuringAuth) {
        const modified = structuredClone(store.getOpenProjectContext().project);
        modified.editions[0]!.story.cues[0]!.narration = "External edit during auth.";
        await writeFile(filePath, stringifyProjectYaml(modified), "utf8");
      }
      if (cancelDuringAuth) {
        await chat.cancelCurrentRequest();
      }
    },
  );

  // 1. Invalid output never applies or saves
  const initialVersion = store.getOpenProjectContext().version;
  setSingleResponder(async () => ({ message: "Bad", story: { cues: "not-an-array" }, a2uiMessages: [] }));
  await assert.rejects(
    async () => chat.sendMessage("Break it", "edition-1", "model-1", undefined, undefined, "autopilot"),
  );
  assert.equal(store.getOpenProjectContext().version, initialVersion);

  // 2. Permission denial preserves saved project and emits error
  allowApply = false;
  setSingleResponder(async (prompt) => {
    const payload = JSON.parse(prompt) as { story: Story };
    const revised = structuredClone(payload.story);
    revised.cues[0]!.narration = "Denied update.";
    return { message: "Updated.", story: revised, a2uiMessages: [] };
  });
  await assert.rejects(
    async () => chat.sendMessage("Update", "edition-1", "model-1", undefined, undefined, "autopilot"),
    /permission denied/,
  );
  assert.equal(store.getOpenProjectContext().version, initialVersion);
  allowApply = true;

  // 3. Cancellation during permission prompt stops without saving and emits cancelled
  cancelDuringAuth = true;
  streamEvents.length = 0;
  await assert.rejects(
    async () => chat.sendMessage("Cancel me", "edition-1", "model-1", undefined, undefined, "autopilot"),
    /stopped/,
  );
  assert.equal(store.getOpenProjectContext().version, initialVersion);
  assert.equal(streamEvents.at(-1)?.type, "cancelled");
  cancelDuringAuth = false;

  // 4. Stale context during permission prompt rejects without overwriting
  chat.clearTransient();
  mutateOnDiskDuringAuth = true;
  setBatchResponder(async (prompt) => {
    const payload = JSON.parse(prompt) as { editions: Array<{ editionId: string; story: Story }> };
    return {
      message: "Updated.",
      editions: payload.editions.map(({ editionId, story }) => {
        const revised = structuredClone(story);
        revised.cues[0]!.narration = `Stale ${editionId}`;
        return { editionId, story: revised };
      }),
    };
  });
  await assert.rejects(
    async () => chat.sendBatchMessage(
      "Update both",
      ["edition-1", "edition-2"],
      "model-1",
      initialVersion,
      undefined,
      undefined,
      undefined,
      "autopilot",
    ),
    /changed outside Demo Creator|stale/i,
  );
  mutateOnDiskDuringAuth = false;
});

test("sendAndRecordChatTurn records applied version for Autopilot and non-candidate outcome for Plan", async (t) => {
  const { directory, store, cleanup } = await setupModeProject();
  t.after(cleanup);
  const metadata = new ChatMetadataStore(directory);
  const { copilot } = makeFakeCopilot();

  const chat = new ChatService(
    store,
    copilot,
    () => false,
    () => {},
    async () => {},
  );

  const context = store.getOpenProjectContext();
  const sessionId = await metadata.ensureSession(context, ["edition-1"]);
  const planMessageId = randomUUID();
  const loadedBeforePlan = await metadata.load(context);
  await metadata.save(context, {
    ...loadedBeforePlan.state,
    messages: [
      ...loadedBeforePlan.state.messages,
      {
        id: planMessageId,
        role: "user",
        text: "Plan changes",
        createdAt: new Date().toISOString(),
        outcome: "pending",
        sessionId,
        targetEditionIds: ["edition-1"],
        deliveryOutcome: "pending",
      },
    ],
  });

  const planRecorded = await sendAndRecordChatTurn(
    () => chat.sendMessage("Plan changes", "edition-1", "model-1", undefined, undefined, "plan"),
    metadata,
    context,
    { sessionId, userMessageId: planMessageId, message: "Plan changes", editionIds: ["edition-1"] },
  );
  const afterPlanState = (await metadata.load(store.getOpenProjectContext())).state;
  const planAssistant = afterPlanState.messages.find((m) => m.id === planRecorded.assistantMessageId);
  assert.equal(planAssistant?.outcome, "sent");
  assert.equal(planAssistant?.cardKind, undefined);

  const autoMessageId = randomUUID();
  await metadata.save(store.getOpenProjectContext(), {
    ...afterPlanState,
    messages: [
      ...afterPlanState.messages,
      {
        id: autoMessageId,
        role: "user",
        text: "Apply changes",
        createdAt: new Date().toISOString(),
        outcome: "pending",
        sessionId,
        targetEditionIds: ["edition-1"],
        deliveryOutcome: "pending",
      },
    ],
  });

  const autoRecorded = await sendAndRecordChatTurn(
    () => chat.sendMessage("Apply changes", "edition-1", "model-1", undefined, undefined, "autopilot"),
    metadata,
    store.getOpenProjectContext(),
    { sessionId, userMessageId: autoMessageId, message: "Apply changes", editionIds: ["edition-1"] },
  );
  assert.ok(autoRecorded.applied);
  const afterAutoState = (await metadata.load(store.getOpenProjectContext())).state;
  assert.equal(afterAutoState.projectVersion, autoRecorded.applied!.snapshot.version);
  const autoAssistant = afterAutoState.messages.find((m) => m.id === autoRecorded.assistantMessageId);
  assert.equal(autoAssistant?.outcome, "applied");
});
