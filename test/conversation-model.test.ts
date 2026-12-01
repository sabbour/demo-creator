import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import {
  conversationDeliveryError,
  conversationStatusLabel,
  conversationTaskStatusLabel,
  orderConversationInbox,
  parentConversationTasks,
  selectedConversationRecipient,
  showHomeOnboarding,
} from "../src/renderer/conversation-model.js";
import type { ConversationInboxItem } from "../src/renderer/conversation-model.js";
import { projectConversationRecords } from "../src/main/chat-metadata-store.js";

test("Home onboarding appears only before the user has saved work", () => {
  assert.equal(showHomeOnboarding(0, 0, 0), true);
  assert.equal(showHomeOnboarding(1, 0, 0), false);
  assert.equal(showHomeOnboarding(0, 1, 0), false);
  assert.equal(showHomeOnboarding(0, 0, 1), false);
  assert.equal(showHomeOnboarding(0, 0, 0, true), false);
});

function inboxItem(
  status: ConversationInboxItem["status"],
  ownerLabel: string,
): ConversationInboxItem {
  return {
    id: `${ownerLabel}:${status}`,
    kind: "agent-task",
    ownerType: "project",
    ownerId: ownerLabel,
    ownerLabel,
    parentChatId: `${ownerLabel}:parent`,
    sessionId: `${ownerLabel}:task`,
    agentTaskId: `${ownerLabel}:task`,
    recipientId: `${ownerLabel}:parent`,
    status,
    label: status === "needs-you" ? "Review" : "Work",
    updatedAt: "2026-11-30T00:00:00.000Z",
    canvas: { type: "project", instanceId: "canvas-1" },
    action() {},
  };
}

test("Home inbox puts needs-you work before running work without changing group order", () => {
  const ordered = orderConversationInbox([
    inboxItem("running", "Library"),
    inboxItem("needs-you", "Project A"),
    inboxItem("running", "Project B"),
  ]);

  assert.deepEqual(
    ordered.map(({ status, ownerLabel }) => [status, ownerLabel]),
    [
      ["needs-you", "Project A"],
      ["running", "Library"],
      ["running", "Project B"],
    ],
  );
});

test("inbox records keep different project and Pack routes distinct", () => {
  const project = inboxItem("needs-you", "Project A");
  project.projectFilePath = "C:\\projects\\a\\demo.yaml";
  const pack = inboxItem("running", "Azure Icons");
  pack.ownerType = "pack";
  pack.canvas = { type: "pack", instanceId: "pack-1", packWorkspaceId: "pack-1" };

  const ordered = orderConversationInbox([pack, project]);
  assert.equal(ordered[0]?.ownerType, "project");
  assert.equal(ordered[0]?.projectFilePath, "C:\\projects\\a\\demo.yaml");
  assert.equal(ordered[1]?.canvas.packWorkspaceId, "pack-1");
});

test("task inspection leaves the parent recipient until Reply to task", () => {
  const task = inboxItem("running", "Project A");
  assert.equal(selectedConversationRecipient(task, false), task.parentChatId);
  assert.equal(selectedConversationRecipient(task, true), task.sessionId);
  assert.equal(conversationStatusLabel(task.status), "Running");
  assert.equal(conversationDeliveryError({ sent: false, error: "Task stopped." }), "Task stopped.");
  assert.equal(conversationDeliveryError({ sent: true }), null);
});

test("parent task links use only real tasks owned by that Project chat", () => {
  const task = inboxItem("completed", "Project A");
  task.parentChatId = "project:project-a:chat";
  const otherTask = inboxItem("running", "Project B");
  otherTask.parentChatId = "project:project-b:chat";
  const unrelatedParent = {
    ...task,
    id: "parent",
    kind: "parent" as const,
    sessionId: null,
    agentTaskId: null,
  };
  const inspected: string[] = [];

  const links = parentConversationTasks(
    [task, otherTask, unrelatedParent],
    task.parentChatId,
    (record) => inspected.push(record.id),
  );
  assert.deepEqual(links.map((record) => record.id), [task.id]);
  links[0]!.action();
  assert.deepEqual(inspected, [task.id]);
});

test("task state labels preserve completed and interrupted lifecycle results", () => {
  assert.equal(conversationStatusLabel("completed"), "Completed");
  assert.equal(conversationStatusLabel("interrupted"), "Interrupted");
});

test("Project task records expose completed runtime state without inbox recategorization", () => {
  const state = {
    schemaVersion: 2 as const,
    projectId: "project-a",
    projectVersion: "a".repeat(64),
    messages: [{
      id: "message-pending",
      role: "assistant" as const,
      text: "Old pending message",
      createdAt: "2026-11-30T00:30:00.000Z",
      outcome: "pending" as const,
      sessionId: "11111111-1111-4111-8111-111111111111",
      targetEditionIds: [],
      deliveryOutcome: "pending" as const,
    }],
    sessions: [{
      id: "11111111-1111-4111-8111-111111111111",
      editionIds: [],
      archived: false,
      parentChatId: "project:project-a:chat",
      parentSessionId: "parent-session",
      agentTaskId: "agent-task-a",
      agentStatus: "completed" as const,
      agentRevision: 3,
      updatedAt: "2026-11-30T01:00:00.000Z",
      label: "Inspect project",
    }],
    canvases: [],
    activeCanvasInstanceId: null,
    selectedEditionId: null,
  };
  const record = projectConversationRecords({
    filePath: "C:\\projects\\a\\demo.yaml",
    version: "a".repeat(64),
    project: {
      schemaVersion: 1,
      id: "project-a",
      name: "Project A",
      description: "Demo project",
      references: [],
      editions: [],
    },
  }, state).find((item) => item.kind === "agent-task");

  assert.equal(record?.status, "completed");
  assert.equal(record?.taskState, "completed");
  assert.equal(conversationTaskStatusLabel(record!), "Completed");
});

test("Project catalog reads parent activity without inventing child tasks", () => {
  const state = {
    schemaVersion: 2 as const,
    projectId: "project-a",
    projectVersion: "a".repeat(64),
    messages: [{
      id: "message-a",
      role: "assistant" as const,
      text: "Review this change.",
      createdAt: "2026-11-30T00:00:00.000Z",
      outcome: "candidate" as const,
      sessionId: "11111111-1111-4111-8111-111111111111",
      targetEditionIds: ["edition-a"],
      deliveryOutcome: "sent" as const,
    }],
    sessions: [{
      id: "11111111-1111-4111-8111-111111111111",
      editionIds: ["edition-a"],
      archived: false,
    }],
    canvases: [{
      instanceId: "canvas-a",
      type: "edition" as const,
      projectId: "project-a",
      editionId: "edition-a",
      selectedCueId: "cue-a",
    }],
    activeCanvasInstanceId: "canvas-a",
    selectedEditionId: "edition-a",
  };
  const records = projectConversationRecords({
    filePath: "C:\\projects\\a\\demo.yaml",
    version: "a".repeat(64),
    project: {
      schemaVersion: 1,
      id: "project-a",
      name: "Project A",
      description: "Demo project",
      references: [],
      editions: [],
    },
  }, state);

  assert.equal(records.length, 1);
  assert.equal(records[0]?.sessionId, null);
  assert.equal(records[0]?.recipientId, "project:project-a:chat");
  assert.equal(records[0]?.canvas.selectedCueId, "cue-a");
});

async function rendererFunction(
  name: string,
  context: Record<string, any>,
): Promise<(...args: any[]) => any> {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === name);
  assert.ok(declaration && ts.isFunctionDeclaration(declaration));
  const code = ts.transpileModule(declaration.getText(file), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  runInNewContext(`${code}; globalThis.fn = ${name};`, context);
  return context.fn;
}

test("child selection loads the transcript and keeps the Project Canvas and parent recipient", async () => {
  const routeRequests: unknown[] = [];
  const task = inboxItem("running", "Project A");
  task.projectFilePath = "C:\\projects\\a\\demo.yaml";
  task.projectVersion = "a".repeat(64);
  const context: Record<string, any> = {
    project: { id: "project-a" },
    activeProjectFilePath: task.projectFilePath,
    chatState: {
      activeCanvasInstanceId: "canvas-a",
      selectedConversationId: "",
      recipientId: "",
      conversationRevision: 0,
    },
    selectedProjectTranscript: null,
    selectedProjectTranscriptError: "",
    selectedProjectTranscriptLoading: false,
    selectedProjectConversation: null,
    replyToSelectedTask: true,
    selectedConversationRecipient: (record: ConversationInboxItem, reply: boolean) =>
      reply && record.sessionId ? record.sessionId : record.parentChatId,
    window: { demoCreator: {
      loadConversationTranscript: async () => ({
        conversationId: task.id,
        ownerType: "project",
        ownerId: task.ownerId,
        parentChatId: task.parentChatId,
        sessionId: task.sessionId,
        agentTaskId: task.agentTaskId,
        projectVersion: task.projectVersion,
        conversationRevision: 3,
        messages: [],
        canvas: { type: "project", instanceId: "canvas-a" },
      }),
      setConversationRoute: async (request: unknown) => {
        routeRequests.push(request);
        return {
          recipientId: (request as { recipientId: string }).recipientId,
          conversationId: task.id,
          conversationRevision: 4,
        };
      },
    } },
    renderChatPanel() {},
    render() {},
    rendererErrorText: (error: unknown) => String((error as { message?: string })?.message ?? error),
  };
  const select = await rendererFunction("selectProjectConversation", context);
  await select(task);

  assert.equal(context.chatState.activeCanvasInstanceId, "canvas-a");
  assert.equal(context.chatState.recipientId, task.parentChatId);
  assert.equal(context.replyToSelectedTask, false);
  assert.equal((routeRequests[0] as Record<string, any>).recipientId, task.parentChatId);

  await select(task, true);
  assert.equal(context.chatState.recipientId, task.sessionId);
  assert.equal(context.replyToSelectedTask, true);
  assert.equal((routeRequests[1] as Record<string, any>).recipientId, task.sessionId);
});

test("failed child delivery stays visible as an error", async () => {
  const task = inboxItem("running", "Project A");
  task.projectFilePath = "C:\\projects\\a\\demo.yaml";
  task.projectVersion = "a".repeat(64);
  const context: Record<string, any> = {
    chatMessageInput: { value: "Reply to child" },
    composerValueBeforeInput: "Reply to child",
    selectedProjectConversation: task,
    selectedProjectTranscript: {
      projectVersion: task.projectVersion,
      conversationRevision: 2,
    },
    chatState: { activeCanvasInstanceId: "canvas-a" },
    conversationDeliveryError: (delivery: { sent: boolean; error?: string } | undefined) =>
      delivery?.sent ? null : delivery?.error || "The task did not receive the message.",
    window: { demoCreator: {
      setConversationRoute: async () => ({
        conversationId: task.id,
        recipientId: task.sessionId,
        conversationRevision: 3,
        delivery: { sent: false, error: "Task stopped." },
      }),
    } },
    rendererErrorText: (error: unknown) => String((error as { message?: string })?.message ?? error),
    notice: "",
    setNotice(message: string) { context.notice = message; },
    renderChatPanel() {},
    selectProjectConversation() {},
  };
  const send = await rendererFunction("sendSelectedTaskMessage", context);
  await send("Reply to child");

  assert.equal(context.notice, "Task stopped.");
  assert.equal(context.selectedProjectTranscriptError, "Task stopped.");
  assert.equal(context.chatMessageInput.value, "Reply to child");
});
