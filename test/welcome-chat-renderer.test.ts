import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import { defaultWelcomeChatState, type WelcomeProjectSetupResponse } from "../src/shared/welcome-chat.js";

type TestContext = Record<string, unknown>;

type RendererApi = {
  appendWelcomeMessage: (...args: unknown[]) => string;
  cancelActiveWelcomeRequest: () => void;
  persistWelcomeChatState: () => Promise<boolean>;
  sendWelcomeChatMessage: () => Promise<void>;
  stopWelcomeChatRequest: () => Promise<void>;
  updateWelcomeMessageOutcome: (...args: unknown[]) => void;
};

let rendererSource: string;

function findFunction(source: string, name: string): ts.FunctionDeclaration {
  const file = ts.createSourceFile("renderer.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === name
  );
  assert.ok(declaration && ts.isFunctionDeclaration(declaration), `Expected function ${name}.`);
  return declaration;
}

function loadFunctions(source: string, names: string[], context: TestContext): RendererApi {
  const file = ts.createSourceFile("renderer.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = names.map((name) => findFunction(source, name).getText(file));
  const code = [
    ...declarations,
    `globalThis.__welcomeRenderer = { ${names.join(", ")} };`
  ].join("\n");
  const javascript = ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  runInNewContext(javascript, context);
  return context.__welcomeRenderer as RendererApi;
}

test.before(async () => {
  rendererSource = await readFile(
    path.join(process.cwd(), "src", "renderer", "index.ts"),
    "utf8"
  );
});

test("Welcome Stop keeps a late response stale and preserves the message as interrupted", async () => {
  const message = "Set up a feature demo.";
  let resolveResponse!: (result: WelcomeProjectSetupResponse) => void;
  const response = new Promise<WelcomeProjectSetupResponse>((resolve) => {
    resolveResponse = resolve;
  });
  let signalSendStarted!: () => void;
  const sendStarted = new Promise<void>((resolve) => { signalSendStarted = resolve; });
  const cancellationCalls: unknown[][] = [];
  const state = { ...defaultWelcomeChatState(), draft: message };
  const context: TestContext = {
    Error,
    Date,
    welcomeChatState: state,
    welcomeChatContextId: "welcome-context",
    welcomeChatLoading: false,
    welcomeRequestActive: false,
    welcomeStopping: false,
    welcomeRequestGeneration: 0,
    activeWelcomeRequest: null,
    welcomeProposal: null,
    welcomeRequestDetails: null,
    welcomeMetadataNeedsRetry: false,
    welcomeSaveQueue: Promise.resolve(),
    chatMessageInput: { value: message },
    copilotReady: true,
    selectedModelId: "model-live",
    selectedReasoningEffort: "",
    newId: () => "user-message",
    setNotice: () => {},
    renderChatPanel: () => {},
    render: () => {},
    persistWelcomeChatState: async () => true,
    window: {
      demoCreator: {
        sendWelcomeChat: () => {
          signalSendStarted();
          return response;
        },
        cancelWelcomeChat: async (...args: unknown[]) => { cancellationCalls.push(args); }
      }
    }
  };
  const api = loadFunctions(rendererSource, [
    "appendWelcomeMessage",
    "cancelActiveWelcomeRequest",
    "sendWelcomeChatMessage",
    "stopWelcomeChatRequest",
    "updateWelcomeMessageOutcome"
  ], context);

  const pendingSend = api.sendWelcomeChatMessage();
  await sendStarted;
  const active = context.activeWelcomeRequest as { requestId?: string };
  active.requestId = "request-1";
  await api.stopWelcomeChatRequest();
  resolveResponse({
    message: "The stopped response.",
    project: { name: "Feature demo", description: "Show the feature." }
  });
  await pendingSend;

  assert.deepEqual(cancellationCalls, [["welcome-context", "request-1"]]);
  assert.equal(context.welcomeRequestGeneration, 2);
  assert.equal(context.welcomeProposal, null);
  assert.equal(context.welcomeRequestDetails, null);
  assert.equal(state.messages.length, 1);
  assert.equal(state.messages[0]?.outcome, "interrupted");
  assert.equal(state.draft, message);
});

test("A failed Welcome save keeps local metadata and enables retry", async () => {
  const state = {
    ...defaultWelcomeChatState(),
    draft: "Keep this draft."
  };
  const before = JSON.stringify(state);
  const notices: string[] = [];
  const stateMessages: string[] = [];
  const retryActions: string[] = [];
  const buttonUpdates: Array<{ disabled: boolean }> = [];
  const context: TestContext = {
    Error,
    structuredClone,
    JSON,
    welcomeChatState: state,
    welcomeChatContextId: "welcome-context",
    welcomeSaveQueue: Promise.resolve(),
    welcomeMetadataNeedsRetry: false,
    project: null,
    window: {
      demoCreator: {
        saveWelcomeChat: async () => { throw new Error("Fixture write failure."); }
      }
    },
    retryChatStateButton: {
      classList: {
        add: (value: string) => retryActions.push(`add:${value}`),
        remove: (value: string) => retryActions.push(`remove:${value}`)
      }
    },
    setNotice: (value: string) => notices.push(value),
    setChatStateMessage: (value: string) => stateMessages.push(value),
    mustGet: () => ({}),
    updateFluentButton: (_button: unknown, options: { disabled: boolean }) => buttonUpdates.push(options)
  };
  const api = loadFunctions(rendererSource, ["persistWelcomeChatState"], context);

  assert.equal(await api.persistWelcomeChatState(), false);
  assert.equal(JSON.stringify(state), before);
  assert.equal(context.welcomeMetadataNeedsRetry, true);
  assert.deepEqual(retryActions, ["remove:hidden"]);
  assert.equal(buttonUpdates[0]?.disabled, true);
  assert.match(stateMessages[0] ?? "", /Fixture write failure/);
  assert.deepEqual(notices, []);
});
