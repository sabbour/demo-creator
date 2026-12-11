import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import { shouldRefreshAgentTasks } from "../src/main/agent-tasks.js";

function transpile(source: string): string {
  return ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
}

test("streaming deltas do not notify the renderer to reload all task records", async () => {
  const source = readFileSync("src/main/app.ts", "utf8");
  const parsed = ts.createSourceFile("app.ts", source, ts.ScriptTarget.Latest, true);
  const registration = parsed.statements.find((statement) =>
    ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) &&
    statement.expression.expression.getText(parsed) === "copilot.onAgentTaskEvent");
  assert.ok(registration);
  let observed = 0;
  let refreshed = 0;
  let notified = 0;
  let invalidated = 0;
  const listener: { current?: (event: unknown) => void } = {};
  runInNewContext(transpile(registration.getText(parsed)), {
    copilot: { onAgentTaskEvent: (callback: (event: unknown) => void) => {
      listener.current = callback;
    } },
    agentTasks: {
      observe: () => { observed += 1; },
      refreshAfterEvent: async () => { refreshed += 1; },
    },
    shouldRefreshAgentTasks,
    invalidateDirector: () => { invalidated += 1; },
    projectStore: {
      hasOpenProject: () => true,
      getOpenProjectContext: () => ({ project: { id: "project-a" } }),
    },
    mainWindow: {
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => false,
        send: () => { notified += 1; },
      },
    },
    console,
  });
  for (const type of ["assistant.message_delta", "assistant.reasoning_delta",
    "tool.execution_progress", "assistant.message"]) {
    listener.current!({ projectId: "project-a", event: { type } });
  }
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(observed, 4);
  assert.equal(refreshed, 1);
  assert.equal(notified, 1);
  assert.equal(invalidated, 1);
});

test("task record refresh updates the parent chat and keeps composer focus and owner state", async () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const refresh = parsed.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "refreshConversationRecords");
  assert.ok(refresh);
  class Element {
    id = "chat-message";
    isConnected = true;
    getAttribute() { return null; }
    focus() { throw new Error("The composer must keep focus without refocusing."); }
  }
  const composer = new Element();
  const parentSelection = { id: "parent", kind: "parent" };
  const canvas = { id: "canvas" };
  const records = [parentSelection, { id: "task", kind: "agent-task" }];
  let chatRenders = 0;
  const context = {
    HTMLElement: Element,
    document: { activeElement: composer },
    conversationRecordsLoading: false,
    conversationRecordsRefreshQueued: false,
    conversationRecords: [parentSelection],
    conversationRecordErrors: [],
    conversationRecordsError: "",
    selectedProjectConversation: parentSelection,
    activeCanvas: canvas,
    recipientId: "parent",
    packScreen: false,
    window: { demoCreator: {
      listConversationRecords: async () => ({ records, errors: [] }),
    } },
    isHomeDestination: () => false,
    renderSidebarPreservingFocus() {},
    renderSidebar() {},
    renderChatPanel() { chatRenders += 1; },
    safeConversationError: (error: unknown) =>
      error instanceof Error ? error.message : String(error),
  };
  const run = runInNewContext(`${transpile(refresh.getText(parsed))}
    refreshConversationRecords`, context) as () => Promise<void>;
  await run();
  assert.equal(chatRenders, 1);
  assert.equal(context.selectedProjectConversation, parentSelection);
  assert.equal(context.activeCanvas, canvas);
  assert.equal(context.recipientId, "parent");
  assert.equal(context.document.activeElement, composer);
  assert.equal(context.conversationRecords, records);
});
