import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";

type TestContext = Record<string, unknown>;
type TestFunction = (...args: unknown[]) => unknown;

interface ModelChoice {
  id: string;
  name: string;
  supportsReasoningEffort: boolean;
  supportedReasoningEfforts: string[];
  vision?: {
    support: "supported" | "unsupported" | "unknown" | "malformed";
    mediaTypes?: string[];
    maxImages?: number;
    maxPromptImageSize?: number;
    limitsMalformed: boolean;
  };
}

async function readRendererSource(): Promise<string> {
  return readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
}

function findFunction(source: string, name: string): ts.FunctionDeclaration {
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === name
  );
  assert.ok(declaration && ts.isFunctionDeclaration(declaration), `Expected function ${name}.`);
  return declaration;
}

function loadFunction(source: string, name: string, context: TestContext): TestFunction {
  const declaration = findFunction(source, name);
  const javascript = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  runInNewContext(`${javascript}\nglobalThis.__rendererFunction = ${name};`, context);
  return context.__rendererFunction as TestFunction;
}

function loadCopilotCheck(source: string, context: TestContext): TestFunction {
  context.updateCopilotStatus = loadFunction(source, "updateCopilotStatus", context);
  return loadFunction(source, "checkCopilot", context);
}

function makeCheckContext(
  checkCopilot: () => Promise<{ ready: boolean; message: string; models: ModelChoice[] }>
): TestContext {
  const context: TestContext = {
    Error,
    isWorkspaceBusy: () => false,
    checkingCopilot: false,
    chatRequestActive: false,
    generating: false,
    resourceEnriching: false,
    copilotReady: true,
    copilotStatusMessage: "",
    copilotStatusIsError: false,
    copilotUsage: { state: "unavailable" },
    modelChoices: [
      { id: "model-1", name: "First", supportsReasoningEffort: false, supportedReasoningEfforts: [] },
      { id: "model-2", name: "Selected", supportsReasoningEffort: true, supportedReasoningEfforts: ["low", "high"] }
    ] satisfies ModelChoice[],
    selectedModelId: "model-2",
    selectedReasoningEffort: "high",
    copilotStatus: {
      textContent: "",
      classList: { remove: () => {}, toggle: () => {} }
    },
    renderCopilotConnectionCard: () => {},
    refreshCopilotUsage: async () => {},
    renderContent: () => {},
    renderChatPanel: () => {
      const choices = context.modelChoices as ModelChoice[];
      const model = choices.find((choice) => choice.id === context.selectedModelId);
      const efforts = model?.supportsReasoningEffort ? model.supportedReasoningEfforts : [];
      if (model && !efforts.includes(context.selectedReasoningEffort as string)) {
        context.selectedReasoningEffort = "";
      }
    },
    updateHeader: () => {},
    window: { demoCreator: { checkCopilot } }
  };
  return context;
}

function makeSendContext(modelId: string, effort: string, calls: unknown[][]): TestContext {
  const edition = { id: "edition-1", name: "Launch" };
  let messageNumber = 0;
  return {
    Error,
    chatRequestActive: false,
    localVoiceController: null,
    chatMessageInput: { value: "Make a change." },
    project: { editions: [edition] },
    chatState: { messages: [] },
    isWorkspaceBusy: () => false,
    chatCandidate: null,
    chatBatchCandidate: null,
    copilotReady: true,
    isDirty: () => false,
    projectConflict: false,
    getChatSelection: () => ({ editionIds: [edition.id], referenceContexts: [], error: null }),
    selectedModelId: modelId,
    selectedReasoningEffort: effort,
    chatRequestGeneration: 0,
    chatStream: null,
    chatFailure: null,
    chatRequestDispatched: false,
    chatBusy: false,
    activeChatMessageId: "",
    clearChatRequestDetails: () => {},
    updateHeader: () => {},
    renderChatPanel: () => {},
    refreshCopilotUsage: async () => {},
    markComposerDraftChange: () => {},
    markChatStreamIncomplete: () => {},
    setNotice: () => {},
    appendChatMessage: () => `message-${++messageNumber}`,
    persistChatState: async () => true,
    chatModeSelect: { value: "interactive" },
    beginChatStream: () => () => {},
    version: "version-1",
    window: {
      demoCreator: {
        sendChatRequest: async (...args: unknown[]) => {
          calls.push(args);
          return { candidate: { message: "Proposed.", diff: [] }, details: {} };
        }
      }
    },
    chatAppliedChange: null,
    chatEditorDiffIndex: 0,
    chatUndoId: null,
    chatRequestDetails: null,
    chatBatchRequestDetails: null,
    openCanvas: () => {},
    updateChatOutcome: () => {},
    render: () => {},
    composerValueBeforeInput: "",
    chatMentions: [],
    findEdition: () => edition
  };
}

test("a successful Copilot re-check keeps the selected model and effort for Send", async () => {
  const source = await readRendererSource();
  let resolveCheck!: (result: { ready: boolean; message: string; models: ModelChoice[] }) => void;
  const pendingCheck = new Promise<{ ready: boolean; message: string; models: ModelChoice[] }>((resolve) => {
    resolveCheck = resolve;
  });
  const context = makeCheckContext(() => pendingCheck);
  const check = loadCopilotCheck(source, context);
  const checking = check();

  resolveCheck({
    ready: true,
    message: "Ready.",
    models: [
      { id: "auto", name: "Auto", supportsReasoningEffort: false, supportedReasoningEfforts: [] },
      { id: "model-1", name: "First", supportsReasoningEffort: false, supportedReasoningEfforts: [] },
      { id: "model-2", name: "Selected", supportsReasoningEffort: true, supportedReasoningEfforts: ["low", "high"] }
    ]
  });
  await checking;

  assert.equal(context.copilotReady, true);
  assert.equal(context.selectedModelId, "model-2");
  assert.equal(context.selectedReasoningEffort, "high");
  assert.deepEqual(
    Array.from(context.modelChoices as ModelChoice[], (choice) => choice.id),
    ["model-1", "model-2"]
  );

  const calls: unknown[][] = [];
  const send = loadFunction(source, "sendChatRequest", makeSendContext(
    context.selectedModelId as string,
    context.selectedReasoningEffort as string,
    calls
  ));
  await send();
  assert.deepEqual(calls, [["Make a change.", "edition-1", "model-2", "high"]]);
});

test("a removed model follows the existing first-model fallback and clears its effort", async () => {
  const source = await readRendererSource();
  const context = makeCheckContext(async () => ({
    ready: true,
    message: "Ready.",
    models: [
      { id: "model-1", name: "First", supportsReasoningEffort: true, supportedReasoningEfforts: ["high"] }
    ]
  }));
  await loadCopilotCheck(source, context)();

  assert.equal(context.selectedModelId, "model-1");
  assert.equal(context.selectedReasoningEffort, "");
});

test("a failed Copilot check clears readiness and choices but keeps the selected model", async () => {
  const source = await readRendererSource();
  const context = makeCheckContext(async () => {
    throw new Error("Stored sign-in is unavailable.");
  });
  await loadCopilotCheck(source, context)();

  assert.equal(context.copilotReady, false);
  assert.deepEqual(Array.from(context.modelChoices as ModelChoice[]), []);
  assert.equal(context.selectedModelId, "model-2");
  assert.equal(context.selectedReasoningEffort, "high");
});

test("selected-model details show reported image limits without inventing size units", async () => {
  const source = await readRendererSource();
  const describe = loadFunction(source, "imageCapabilityDescription", {});
  const lines = (model: ModelChoice): string[] => Array.from(describe(model) as Iterable<string>);

  assert.deepEqual(lines({
    id: "image-model",
    name: "Image model",
    supportsReasoningEffort: false,
    supportedReasoningEfforts: [],
    vision: {
      support: "supported",
      mediaTypes: ["image/png", "image/jpeg"],
      maxImages: 4,
      maxPromptImageSize: 1024,
      limitsMalformed: false
    }
  }), [
    "Vision support: Supported.",
    "Image media types: image/png, image/jpeg.",
    "Image count limit: 4.",
    "Image size limit: 1024 (unit unknown)."
  ]);
  assert.deepEqual(lines({
    id: "unknown-model",
    name: "Unknown model",
    supportsReasoningEffort: false,
    supportedReasoningEfforts: [],
    vision: { support: "unknown", limitsMalformed: false }
  }), [
    "Vision support: Not reported.",
    "Image media types: Not reported.",
    "Image count limit: Not reported.",
    "Image size limit: Not reported."
  ]);
  assert.deepEqual(lines({
    id: "malformed-model",
    name: "Malformed model",
    supportsReasoningEffort: false,
    supportedReasoningEfforts: [],
    vision: { support: "malformed", limitsMalformed: true }
  }), ["Vision support: Invalid Copilot metadata.", "Image limits: Invalid Copilot metadata."]);
});
