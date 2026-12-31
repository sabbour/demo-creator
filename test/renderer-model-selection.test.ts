import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import {
  missingCustomModelNotice,
  resolveRoleDefault,
  restoreChatModelSelection,
} from "../src/renderer/chat-model-selection.js";
import { orderedModelGroups } from "../src/renderer/composer-settings.js";
import { AppSettingsStore } from "../src/main/app-settings-store.js";
import { modelDefaultsSchema } from "../src/shared/app-settings.js";
import {
  copilotSettingsSearchTerms,
  CustomEndpointSettingsController,
  type CustomModelSettingsApi,
  type RendererCustomEndpoint,
} from "../src/renderer/custom-model-settings.js";
import { makeTestDirectory } from "./helpers.js";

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
  context.rendererErrorText ??= (error: unknown) =>
    error instanceof Error ? error.message : String(error);
  context.isDirectorChatComposer ??= () => false;
  context.replyToSelectedTask ??= false;
  context.currentProjectPackReferences ??= () => [];
  context.getPackReferenceMessageError ??= () => null;
  context.queueChatHistoryBottom ??= () => {};
  context.storyChatExecutionMode ??= "interactive";
  const declaration = findFunction(source, name);
  const javascript = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  runInNewContext(`${javascript}\nglobalThis.__rendererFunction = ${name};`, context);
  return context.__rendererFunction as TestFunction;
}

function loadCopilotCheck(source: string, context: TestContext): TestFunction {
  context.ensureChatModelPreferenceLoaded = loadFunction(source, "ensureChatModelPreferenceLoaded", context);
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
    savedChatModelPreference: null,
    modelDefaults: {},
    decisionConnectionReady: false,
    modelDefaultsLoaded: false,
    loadModelDefaults: async () => {},
    resolveRoleDefault,
    resolvedDefaultModels: () => ({
      chat: "model-1",
      browser: "standard",
      "director-worker": "model-1",
    }),
    refreshDefaultModelsSettings: () => {},
    chatModelPreferenceLoadPromise: undefined,
    chatModelSelectionExplicit: false,
    chatModelSelectionRestored: false,
    restoreChatModelSelection,
    setNotice: () => {},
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
    window: { demoCreator: {
      checkCopilot,
      getChatModelPreference: async () => ({ preference: null, storageError: null })
    } }
  };
  return context;
}

test("startup reads the saved choice before checking and never saves a fallback", async () => {
  const source = await readRendererSource();
  const models: ModelChoice[] = [
    { id: "model-1", name: "First", supportsReasoningEffort: false, supportedReasoningEfforts: [] },
    { id: "model-2", name: "Second", supportsReasoningEffort: true, supportedReasoningEfforts: ["high"] }
  ];
  let release!: () => void;
  const load = new Promise<void>(resolve => { release = resolve; });
  let checks = 0;
  const context = makeCheckContext(async () => {
    checks++;
    return { ready: true, message: "Ready.", models };
  });
  context.selectedModelId = "";
  context.selectedReasoningEffort = "";
  context.window = { demoCreator: {
    getChatModelPreference: async () => {
      await load;
      return { preference: { modelId: "model-2", reasoningEffort: "high" }, storageError: null };
    },
    checkCopilot: async () => { checks++; return { ready: true, message: "Ready.", models }; },
    setChatModelPreference: () => assert.fail("A check must not save a choice.")
  } };
  const checking = loadCopilotCheck(source, context)();
  await Promise.resolve();
  assert.equal(checks, 0);
  release();
  await checking;
  assert.equal(context.selectedModelId, "model-2");
  assert.equal(context.selectedReasoningEffort, "high");
});

test("startup displays a nonfatal migration warning without hiding the saved model", async () => {
  const source = await readRendererSource();
  const notices: unknown[][] = [];
  const context = makeCheckContext(async () => ({
    ready: true, message: "Ready.",
    models: [{ id: "model-2", name: "Second", supportsReasoningEffort: true, supportedReasoningEfforts: ["high"] }]
  }));
  context.selectedModelId = "";
  context.selectedReasoningEffort = "";
  context.setNotice = (...args: unknown[]) => notices.push(args);
  (context.window as { demoCreator: Record<string, unknown> }).demoCreator.getChatModelPreference =
    async () => ({
      preference: { modelId: "model-2", reasoningEffort: "high" },
      storageError: null,
      migrationWarning: "Imported settings are not yet saved."
    });
  await loadCopilotCheck(source, context)();
  assert.equal(context.selectedModelId, "model-2");
  assert.deepEqual(notices, [["Imported settings are not yet saved."]]);
});

for (const failure of ["storage-error", "rejection"] as const) {
  for (const explicit of [false, true]) {
    test(`Copilot retry restores a saved choice after ${failure} unless the user chose one (${explicit})`, async () => {
      const source = await readRendererSource();
      const models: ModelChoice[] = [
        { id: "model-1", name: "First", supportsReasoningEffort: false, supportedReasoningEfforts: [] },
        { id: "model-2", name: "Second", supportsReasoningEffort: true, supportedReasoningEfforts: ["high"] }
      ];
      const context = makeCheckContext(async () => ({ ready: true, message: "Ready.", models }));
      context.selectedModelId = "";
      context.selectedReasoningEffort = "";
      let reads = 0;
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const notices: unknown[][] = [];
      context.setNotice = (...args: unknown[]) => notices.push(args);
      context.window = { demoCreator: {
        getChatModelPreference: async () => {
          reads++;
          if (reads === 1) {
            if (failure === "rejection") throw new Error("Read failed");
            return { preference: null, storageError: "Read failed" };
          }
          await gate;
          return { preference: { modelId: "model-2", reasoningEffort: "high" }, storageError: null };
        },
        checkCopilot: async () => ({ ready: true, message: "Ready.", models }),
        retryCopilotCheck: async () => ({ ready: true, message: "Ready.", models }),
        setChatModelPreference: () => assert.fail("A check must not save a fallback.")
      } };
      await loadCopilotCheck(source, context)();
      assert.equal(context.selectedModelId, "model-1");
      assert.equal(context.chatModelSelectionRestored, false);
      assert.equal(notices.length, 1);
      const retry = loadFunction(source, "retryCopilotCheck", context)();
      await Promise.resolve();
      assert.equal(reads, 2);
      if (explicit) {
        context.selectedModelId = "model-1";
        context.selectedReasoningEffort = "";
        context.chatModelSelectionExplicit = true;
      }
      release();
      await retry;
      assert.equal(context.selectedModelId, explicit ? "model-1" : "model-2");
      assert.equal(context.selectedReasoningEffort, explicit ? "" : "high");
      assert.equal(context.chatModelSelectionRestored, true);
    });
  }
}

test("Copilot retry reads the saved model after a transient app-settings I/O failure", async t => {
  const directory = await makeTestDirectory();
  const originalReadFile = fs.promises.readFile;
  try {
    const user = path.join(directory.path, "user");
    const settingsPath = path.join(user, "app-settings.json");
    const original = JSON.stringify({ schemaVersion: 2, copilot: { modelId: "model-2", reasoningEffort: "high" } });
    await mkdir(user, { recursive: true });
    await writeFile(settingsPath, original);
    let fail = true;
    t.mock.method(fs.promises, "readFile", (async (...args: Parameters<typeof originalReadFile>) => {
      if (fail && args[0] === settingsPath) throw Object.assign(new Error("Read failed"), { code: "EIO" });
      return originalReadFile(...args);
    }) as typeof originalReadFile);
    syncBuiltinESMExports();
    const settings = new AppSettingsStore(user);
    const models: ModelChoice[] = [
      { id: "model-1", name: "First", supportsReasoningEffort: false, supportedReasoningEfforts: [] },
      { id: "model-2", name: "Second", supportsReasoningEffort: true, supportedReasoningEfforts: ["high"] }
    ];
    const check = async () => ({ ready: true, message: "Ready.", models });
    const context = makeCheckContext(check);
    context.selectedModelId = "";
    context.selectedReasoningEffort = "";
    context.window = { demoCreator: {
      getChatModelPreference: () => settings.getChatModelPreference(),
      checkCopilot: check, retryCopilotCheck: check,
      setChatModelPreference: () => assert.fail("A check must not save a fallback.")
    } };
    const source = await readRendererSource();
    await loadCopilotCheck(source, context)();
    assert.equal(context.selectedModelId, "model-1");
    fail = false;
    await loadFunction(source, "retryCopilotCheck", context)();
    assert.equal(context.selectedModelId, "model-2");
    assert.equal(context.selectedReasoningEffort, "high");
    assert.equal(await readFile(settingsPath, "utf8"), original);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    await directory.cleanup();
  }
});

test("an unavailable saved model falls back and a later check keeps the current choice", async () => {
  const source = await readRendererSource();
  let models: ModelChoice[] = [
    { id: "model-1", name: "First", supportsReasoningEffort: false, supportedReasoningEfforts: [] }
  ];
  const context = makeCheckContext(async () => ({ ready: true, message: "Ready.", models }));
  context.selectedModelId = "";
  context.selectedReasoningEffort = "";
  (context.window as { demoCreator: Record<string, unknown> }).demoCreator.getChatModelPreference =
    async () => ({ preference: { modelId: "model-2", reasoningEffort: "high" }, storageError: null });
  const check = loadCopilotCheck(source, context);
  await check();
  assert.equal(context.selectedModelId, "model-1");
  models = [...models, { id: "model-2", name: "Second", supportsReasoningEffort: true, supportedReasoningEfforts: ["high"] }];
  await check();
  assert.equal(context.selectedModelId, "model-1");
});

test("a Copilot result with no models clears the stale selection", async () => {
  const source = await readRendererSource();
  const context = makeCheckContext(async () => ({
    ready: false,
    message: "No Copilot models with structured output are available for this account.",
    models: []
  }));
  context.selectedModelId = "gemini-4-argon";
  context.selectedReasoningEffort = "high";
  await loadCopilotCheck(source, context)();
  assert.equal(context.selectedModelId, "");
  assert.equal(context.selectedReasoningEffort, "");
});

test("a choice made while a Copilot check is pending takes priority over saved settings", async () => {
  const source = await readRendererSource();
  let release!: (result: { ready: boolean; message: string; models: ModelChoice[] }) => void;
  const context = makeCheckContext(() => new Promise(resolve => { release = resolve; }));
  (context.window as { demoCreator: Record<string, unknown> }).demoCreator.getChatModelPreference =
    async () => ({ preference: { modelId: "model-1", reasoningEffort: "" }, storageError: null });
  const checking = loadCopilotCheck(source, context)();
  while (!release) await new Promise(resolve => setImmediate(resolve));
  context.selectedModelId = "model-2";
  context.selectedReasoningEffort = "high";
  context.chatModelSelectionExplicit = true;
  release({ ready: true, message: "Ready.", models: context.modelChoices as ModelChoice[] });
  await checking;
  assert.equal(context.selectedModelId, "model-2");
  assert.equal(context.selectedReasoningEffort, "high");
});

test("model and effort change handlers save the actual choice and report failures", async () => {
  const source = await readRendererSource();
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const calls: unknown[][] = [];
  const notices: unknown[][] = [];
  const context: TestContext = {
    selectedModelId: "",
    selectedReasoningEffort: "high",
    savedChatModelPreference: null,
    chatModelSelectionExplicit: false,
    chatModelSaveGeneration: 0,
    chatModelSavePromise: undefined,
    closeRequestActive: false,
    chatModelSelect: { value: "model-2" },
    chatEffortSelect: { value: "high" },
    renderChatPanel: () => {},
    setNotice: (...args: unknown[]) => notices.push(args),
    window: { demoCreator: { setChatModelPreference: async (...args: unknown[]) => { calls.push(args); } } }
  };
  context.saveChatModelPreference = loadFunction(source, "saveChatModelPreference", context);
  context.queueChatModelPreferenceSave = loadFunction(source, "queueChatModelPreferenceSave", context);
  for (const selector of ["chatModelSelect", "chatEffortSelect"]) {
    const statement = file.statements.find(item =>
      ts.isExpressionStatement(item) && item.getText().startsWith(`${selector}.addEventListener("change",`));
    assert.ok(statement, `Missing ${selector} change handler`);
    const handler = statement.getText().replace(`${selector}.addEventListener("change",`, "globalThis.handler =").replace(/\);\s*$/, ";");
    runInNewContext(ts.transpileModule(handler, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
    (context.handler as () => void)();
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.deepEqual(calls, [["model-2", ""], ["model-2", "high"]]);
  assert.equal(context.chatModelSelectionExplicit, true);
  (context.window as { demoCreator: Record<string, unknown> }).demoCreator.setChatModelPreference =
    async () => { throw new Error("failed"); };
  (context.handler as () => void)();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(notices, [["Your model choice applies now, but Demo Creator could not save it.", true]]);
});

test("window close waits for the latest model save and stays open when that save fails", async () => {
  const source = await readRendererSource();
  for (const fail of [false, true]) {
    let finish!: () => void;
    const gate = new Promise<void>(resolve => { finish = resolve; });
    const decisions: boolean[] = [];
    const notices: unknown[][] = [];
    const context: TestContext = {
      Error, packScreen: false, actionFormDraft: null, closeRequestActive: false, chatBusy: false, welcomeRequestActive: false,
      welcomeStopping: false, generating: false, imageMarkupOpen: false, activeSave: null,
      metadataSaveQueue: Promise.resolve(), isDirty: () => false, autosaveQueue: Promise.resolve(),
      isHomeDestination: () => false,
      project: {}, metadataNeedsRetry: false, chatModelSavePromise: undefined,
      chatModelSaveGeneration: 0, selectedModelId: "model", selectedReasoningEffort: "high",
      savedChatModelPreference: null, setNotice: (...args: unknown[]) => notices.push(args),
      window: { demoCreator: {
        setChatModelPreference: async () => { await gate; if (fail) throw new Error("failed"); },
        resolveWindowClose: async (allow: boolean) => { decisions.push(allow); }
      } }
    };
    context.saveChatModelPreference = loadFunction(source, "saveChatModelPreference", context);
    const queue = loadFunction(source, "queueChatModelPreferenceSave", context);
    const close = loadFunction(source, "handleWindowCloseRequest", context);
    queue();
    const closing = close();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(decisions, [], "Close must wait while the settings write is pending.");
    finish();
    await closing;
    assert.deepEqual(decisions, [!fail]);
    if (fail) assert.deepEqual(notices, [["Your model choice applies now, but Demo Creator could not save it.", true]]);
  }
});

test("window close also waits for a newer choice made during an earlier save", async () => {
  const source = await readRendererSource();
  const releases: Array<() => void> = [];
  const decisions: boolean[] = [];
  const context: TestContext = {
    Error, packScreen: false, actionFormDraft: null, closeRequestActive: false, chatBusy: false, welcomeRequestActive: false,
    welcomeStopping: false, generating: false, imageMarkupOpen: false, activeSave: null,
    metadataSaveQueue: Promise.resolve(), isDirty: () => false, autosaveQueue: Promise.resolve(),
    isHomeDestination: () => false,
    project: {}, metadataNeedsRetry: false, chatModelSavePromise: undefined,
    chatModelSaveGeneration: 0, selectedModelId: "model", selectedReasoningEffort: "",
    savedChatModelPreference: null, setNotice: () => {},
    window: { demoCreator: {
      setChatModelPreference: () => new Promise<void>(resolve => releases.push(resolve)),
      resolveWindowClose: async (allow: boolean) => { decisions.push(allow); }
    } }
  };
  context.saveChatModelPreference = loadFunction(source, "saveChatModelPreference", context);
  const queue = loadFunction(source, "queueChatModelPreferenceSave", context);
  const close = loadFunction(source, "handleWindowCloseRequest", context);
  queue();
  const closing = close();
  await new Promise(resolve => setImmediate(resolve));
  context.selectedReasoningEffort = "high";
  queue();
  releases[0]!();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(decisions, []);
  releases[1]!();
  await closing;
  assert.deepEqual(decisions, [true]);
  assert.equal((context.savedChatModelPreference as { reasoningEffort: string }).reasoningEffort, "high");
});

test("window close keeps the latest model save result while metadata is pending", async () => {
  const source = await readRendererSource();
  for (const results of [[false], [false, true], [true, false]]) {
    let releaseMetadata!: () => void;
    const metadataSaveQueue = new Promise<void>(resolve => { releaseMetadata = resolve; });
    const releases: Array<() => void> = [];
    const decisions: boolean[] = [];
    let saveIndex = 0;
    const context: TestContext = {
      Error, packScreen: false, actionFormDraft: null, closeRequestActive: false, chatBusy: false, welcomeRequestActive: false,
      welcomeStopping: false, generating: false, imageMarkupOpen: false, activeSave: null,
      metadataSaveQueue, isDirty: () => false, autosaveQueue: Promise.resolve(),
      isHomeDestination: () => false,
      project: {}, metadataNeedsRetry: false, chatModelSavePromise: undefined,
      chatModelSaveGeneration: 0, selectedModelId: "model", selectedReasoningEffort: "",
      savedChatModelPreference: null, setNotice: () => {},
      window: { demoCreator: {
        setChatModelPreference: () => {
          const succeeds = results[saveIndex++];
          return new Promise<void>((resolve, reject) => releases.push(() =>
            succeeds ? resolve() : reject(new Error("failed"))));
        },
        resolveWindowClose: async (allow: boolean) => { decisions.push(allow); }
      } }
    };
    context.saveChatModelPreference = loadFunction(source, "saveChatModelPreference", context);
    const queue = loadFunction(source, "queueChatModelPreferenceSave", context);
    const close = loadFunction(source, "handleWindowCloseRequest", context);
    queue();
    const closing = close();
    if (results.length > 1) queue();
    for (const release of releases) release();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(decisions, [], "Close must wait for metadata.");
    releaseMetadata();
    await closing;
    assert.deepEqual(decisions, [results[results.length - 1]], `Save outcomes: ${results}`);
  }
});

function makeSendContext(modelId: string, effort: string, calls: unknown[][]): TestContext {
  const edition = { id: "edition-1", name: "Launch" };
  const sessionId = "00000000-0000-4000-8000-000000000101";
  let messageNumber = 0;
  return {
    Error,
    chatRequestActive: false,
    localVoiceController: null,
    chatMessageInput: { value: "Make a change." },
    project: { id: "project-1", editions: [edition] },
    chatState: { messages: [], sessions: [] },
    metadataNeedsRetry: false,
    chatTranscriptQuiet: false,
    chatHistory: { setAttribute() {} },
    chatRequestStatus: { textContent: "" },
    chatProposalHistory: new Map(),
    bindChatStreamNode: () => {},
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
    setNotice: (text: string, isError = false) => { if (isError) assert.fail(text); },
    appendChatMessage: () => `message-${++messageNumber}`,
    persistChatState: async () => true,
    chatModeSelect: { value: "interactive" },
    beginChatStream: () => () => {},
    version: "version-1",
    window: {
      demoCreator: {
        ensureChatSession: async () => sessionId,
        sendChatRequest: async (...args: unknown[]) => {
          calls.push(args);
          return {
            candidate: {
              candidateId: "candidate-1",
              requestId: "00000000-0000-4000-8000-000000000102",
              projectId: "project-1",
              projectVersion: "version-1",
              editionId: edition.id,
              message: "Proposed.",
              story: { cues: [] },
              diff: []
            },
            details: {},
            sessionId,
            assistantMessageId: "assistant-1"
          };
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
  const sendContext = makeSendContext(
    context.selectedModelId as string,
    context.selectedReasoningEffort as string,
    calls
  );
  loadFunction(source, "updateChatProposalAfterSend", sendContext);
  const send = loadFunction(source, "sendChatRequest", sendContext);
  await send();
  assert.deepEqual(calls, [[
    "Make a change.", "edition-1", "model-2", "high",
    "00000000-0000-4000-8000-000000000101", "message-1", "interactive"
  ]]);
  assert.equal((sendContext.chatRequestStatus as { textContent: string }).textContent, "Response complete");
  assert.equal(sendContext.chatFailure, null);
  assert.equal(sendContext.chatBusy, false);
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

test("without a saved choice the app selects GPT-6.2-Sol, then another OpenAI model, and keeps a saved choice", () => {
  const model = (id: string, vendorGroup: import("../src/shared/ipc.js").ModelChoice["vendorGroup"]): import("../src/shared/ipc.js").ModelChoice =>
    ({ id, name: id, vendorGroup, supportsReasoningEffort: false, supportedReasoningEfforts: [] });
  const claude = model("claude-sonnet-5.5", "Anthropic");
  const fresh = { modelId: "", reasoningEffort: "" };
  assert.equal(restoreChatModelSelection([claude, model("gpt-6.1-sol", "OpenAI"), model("gpt-6.2-sol", "OpenAI")],
    fresh, null, false).modelId, "gpt-6.2-sol");
  assert.equal(restoreChatModelSelection([claude, model("gpt-6.1-sol", "OpenAI")], fresh, null, false).modelId,
    "gpt-6.1-sol");
  assert.equal(restoreChatModelSelection([claude], fresh, null, false).modelId, "claude-sonnet-5.5");
  assert.equal(restoreChatModelSelection([claude, model("gpt-6.2-sol", "OpenAI")], fresh,
    { modelId: "claude-sonnet-5.5", reasoningEffort: "" }, false).modelId, "claude-sonnet-5.5",
  "the author's saved choice stays selected");
});

test("custom models are grouped by endpoint and unavailable saved models fall back", () => {
  const copilot: import("../src/shared/ipc.js").ModelChoice = {
    id: "gpt-6.2-sol", name: "GPT-6.2 Sol", vendorGroup: "OpenAI",
    supportsReasoningEffort: false, supportedReasoningEfforts: [],
  };
  const custom: import("../src/shared/ipc.js").ModelChoice & {
    customVendorGroup: string;
    unavailableReason?: string;
  } = {
    ...copilot,
    id: "team-endpoint/deployment",
    name: "Team model",
    vendorGroup: "Other" as const,
    customVendorGroup: "Team endpoint",
    unavailableReason: "Save an API key.",
  };
  const other = {
    ...custom, id: "other-endpoint/model", name: "Other model",
    customVendorGroup: "Another endpoint",
  } satisfies import("../src/shared/ipc.js").ModelChoice & {
    customVendorGroup: string;
    unavailableReason?: string;
  };
  assert.deepEqual(
    orderedModelGroups([custom, copilot, other]).map(({ name, choices }) =>
      [name, choices.map(({ id }) => id)]),
    [
      ["OpenAI", ["gpt-6.2-sol"]],
      ["Another endpoint", ["other-endpoint/model"]],
      ["Team endpoint", ["team-endpoint/deployment"]],
    ],
  );
  const restored = restoreChatModelSelection(
    [copilot, custom],
    { modelId: "", reasoningEffort: "" },
    { modelId: custom.id, reasoningEffort: "" },
    false,
  );
  assert.equal(restored.modelId, copilot.id);
  assert.match(missingCustomModelNotice(
    { modelId: custom.id, reasoningEffort: "" }, restored,
  ) ?? "", /endpoint, model, or key is unavailable/u);
});

test("role defaults resolve across Copilot and custom models", () => {
  const models = [{
    id: "copilot-default", name: "Copilot", vendorGroup: "OpenAI",
    supportsReasoningEffort: false, supportedReasoningEfforts: [],
  }, {
    id: "endpoint/browser-model", name: "Browser model", vendorGroup: "Other",
    supportsReasoningEffort: false, supportedReasoningEfforts: [],
  }] satisfies import("../src/shared/ipc.js").ModelChoice[];
  assert.deepEqual(resolveRoleDefault("browser", {
    browser: "endpoint/browser-model",
  }, models), { modelId: "endpoint/browser-model", fallback: false });
  assert.deepEqual(resolveRoleDefault("browser", {
    browser: "removed/model",
  }, models), { modelId: "copilot-default", fallback: true });
});

test("model role defaults persist with validation and preserve migration fallback", async () => {
  assert.throws(() => modelDefaultsSchema.parse({ chat: "" }));
  const directory = await makeTestDirectory();
  const store = new AppSettingsStore(directory.path);
  try {
    assert.deepEqual((await store.getModelDefaults()).defaults, {});
    await store.setModelDefault("browser", "decision-1");
    await store.setModelDefault("director-worker", "endpoint/worker");
    assert.deepEqual((await store.getModelDefaults()).defaults, {
      browser: "decision-1",
      "director-worker": "endpoint/worker",
    });

    const reopened = new AppSettingsStore(directory.path);
    assert.deepEqual((await reopened.getModelDefaults()).defaults, {
      browser: "decision-1",
      "director-worker": "endpoint/worker",
    });
  } finally {
    await directory.cleanup();
  }
});

test("Copilot settings search covers role defaults and Browser driver", () => {
  for (const term of ["default", "browser driver", "decision", "director"]) {
    assert.equal(copilotSettingsSearchTerms.includes(term), true);
  }
});

test("Default models owns Browser selection and Decision setup stays visible", async () => {
  const settings = await readFile(
    path.join(process.cwd(), "src", "renderer", "custom-model-settings.ts"),
    "utf8",
  );
  const composer = await readFile(
    path.join(process.cwd(), "src", "renderer", "composer-settings.ts"),
    "utf8",
  );
  assert.doesNotMatch(settings, /Standard \(selected\)|Browser driver: Decision-1/u);
  assert.doesNotMatch(composer, /browser-driver-divider|onBrowserDriver/u);
  assert.match(settings, /decision-model-endpoint/u);
  assert.match(settings, /decision-model-deployment/u);
  assert.match(settings, /decision-model-key/u);
  assert.match(settings, /Pack browser steps/u);
  assert.doesNotMatch(settings, /Pack browser_explore/u);
  assert.match(composer, /fallbackPositions: \["above"\]/u);
  assert.match(composer, /autoSize: true/u);
});

test("closing Settings clears the custom endpoint draft and key", async () => {
  const index = await readRendererSource();
  const settings = await readFile(
    path.join(process.cwd(), "src", "renderer", "custom-model-settings.ts"),
    "utf8",
  );
  assert.match(index, /settingsDialog\.addEventListener\("close", \(\) => \{\s*customModelsPane\.dispose\(\);/u);
  assert.match(settings, /dispose: \(\) => \{\s*controller\.dispose\(\);[\s\S]*render\(\);/u);
});

function customEndpoint(
  id: string,
  name: string,
  modelId = `${id}-model`,
): RendererCustomEndpoint {
  return {
    id,
    name,
    providerType: "openai",
    baseUrl: `https://${id}.example.com/v1`,
    keySaved: true,
    models: [{
      id: modelId,
      displayName: `${name} model`,
      wireModel: modelId,
      modelId,
    }],
    raw: {
      id,
      name,
      type: "openai",
      wireApi: "responses",
      baseUrl: `https://${id}.example.com/v1`,
      auth: "apiKey",
      models: [{
        id: modelId,
        deployment: modelId,
        label: `${name} model`,
        modelId,
        capabilities: {
          structuredOutput: true,
          toolCalling: true,
          vision: { enabled: false },
          reasoningEfforts: [],
        },
        limits: {
          maxPromptTokens: 100_000,
          maxContextWindowTokens: 128_000,
          maxOutputTokens: 16_000,
        },
      }],
    },
  };
}

function customEndpointApi(initial: RendererCustomEndpoint[] = []): {
  api: CustomModelSettingsApi;
  saved: RendererCustomEndpoint[];
} {
  const saved = structuredClone(initial);
  return {
    saved,
    api: {
      list: async () => structuredClone(saved),
      save: async endpoint => {
        const index = saved.findIndex(item => item.id === endpoint.id);
        if (index >= 0) saved[index] = structuredClone(endpoint);
        else saved.push(structuredClone(endpoint));
      },
      remove: async endpointId => {
        const index = saved.findIndex(item => item.id === endpointId);
        if (index >= 0) saved.splice(index, 1);
      },
      test: async () => "Connection succeeded.",
    },
  };
}

function fillEndpoint(controller: CustomEndpointSettingsController, values: {
  name: string;
  url: string;
  modelId: string;
}): void {
  assert.ok(controller.draft);
  controller.draft.name = values.name;
  controller.draft.baseUrl = values.url;
  controller.draft.models[0] = {
    key: controller.draft.models[0]!.key,
    sourceId: controller.draft.models[0]!.sourceId,
    id: values.modelId,
    label: values.modelId,
    deployment: values.modelId,
    modelId: values.modelId,
  };
}

test("custom endpoint controller adds two endpoints and keeps both", async () => {
  const { api, saved } = customEndpointApi();
  const controller = new CustomEndpointSettingsController(api);
  await controller.refresh();
  controller.add();
  fillEndpoint(controller, {
    name: "Production",
    url: "https://production.example.com/v1",
    modelId: "gpt-production",
  });
  assert.equal(await controller.save(), true);
  controller.add();
  fillEndpoint(controller, {
    name: "Local gateway",
    url: "https://local.example.com/v1",
    modelId: "gpt-local",
  });
  assert.equal(await controller.save(), true);
  assert.deepEqual(saved.map(endpoint => endpoint.name), ["Production", "Local gateway"]);
});

test("editing one custom endpoint leaves the other endpoint unchanged", async () => {
  const first = customEndpoint("first", "First endpoint");
  const second = customEndpoint("second", "Second endpoint");
  const { api, saved } = customEndpointApi([first, second]);
  const controller = new CustomEndpointSettingsController(api);
  await controller.refresh();
  controller.edit(controller.endpoints[0]!);
  controller.draft!.name = "Renamed first endpoint";
  assert.equal(await controller.save(), true);
  assert.equal(saved[0]!.name, "Renamed first endpoint");
  assert.deepEqual(saved[1], second);
});

test("cancel discards a custom endpoint draft", async () => {
  const first = customEndpoint("first", "First endpoint");
  const { api, saved } = customEndpointApi([first]);
  const controller = new CustomEndpointSettingsController(api);
  await controller.refresh();
  controller.edit(controller.endpoints[0]!);
  controller.draft!.name = "Unsaved name";
  controller.cancel();
  assert.equal(controller.draft, null);
  assert.equal(saved[0]!.name, "First endpoint");
});

test("invalid custom endpoint exposes a visible validation error", async () => {
  const { api, saved } = customEndpointApi();
  const controller = new CustomEndpointSettingsController(api);
  controller.add();
  assert.equal(await controller.save(), false);
  assert.equal(controller.error, "Enter an endpoint name.");
  assert.equal(saved.length, 0);
});

test("endpoint form rerenders preserve the draft key and all edited fields", async () => {
  const { api } = customEndpointApi();
  const controller = new CustomEndpointSettingsController(api);
  controller.add();
  const firstKey = controller.draft!.models[0]!.key;
  controller.captureForm({
    name: "Draft endpoint",
    baseUrl: "https://draft.example.com/v1",
    apiKey: "draft-secret",
    models: [{
      key: firstKey,
      id: "draft-model",
      label: "Draft model",
      deployment: "service-model",
      modelId: "gpt-4.1",
    }],
  });
  controller.addModel();
  assert.equal(controller.draft!.apiKey, "draft-secret");
  assert.equal(controller.draft!.models[0]!.label, "Draft model");
  const secondKey = controller.draft!.models[1]!.key;
  controller.captureForm({
    name: "Updated endpoint",
    baseUrl: "https://updated.example.com/v1",
    apiKey: "draft-secret",
    models: [{
      key: firstKey,
      id: "draft-model",
      label: "Updated model",
      deployment: "updated-service-model",
      modelId: "gpt-4.1",
    }, {
      key: secondKey,
      id: "second-model",
      label: "Second model",
      deployment: "second-service-model",
      modelId: "gpt-4.1",
    }],
  });
  controller.removeModel(secondKey);
  assert.equal(controller.draft!.apiKey, "draft-secret");
  assert.equal(controller.draft!.name, "Updated endpoint");
  assert.equal(controller.draft!.models[0]!.label, "Updated model");
});

test("failed endpoint save keeps the ephemeral key for correction", async () => {
  const { api } = customEndpointApi();
  api.save = async () => { throw new Error("The endpoint could not be saved."); };
  const controller = new CustomEndpointSettingsController(api);
  controller.add();
  fillEndpoint(controller, {
    name: "Production",
    url: "https://production.example.com/v1",
    modelId: "gpt-production",
  });
  controller.draft!.apiKey = "draft-secret";
  assert.equal(await controller.save(), false);
  assert.equal(controller.draft!.apiKey, "draft-secret");
  assert.equal(controller.error, "The endpoint could not be saved.");
  controller.cancel();
  assert.equal(controller.draft, null);
});

test("endpoint removal waits for explicit confirmation and can be canceled", async () => {
  const endpoint = customEndpoint("first", "First endpoint");
  const { api, saved } = customEndpointApi([endpoint]);
  const controller = new CustomEndpointSettingsController(api);
  await controller.refresh();
  controller.requestRemove(endpoint.id);
  assert.equal(controller.pendingRemoveId, endpoint.id);
  assert.equal(saved.length, 1);
  controller.cancelRemove();
  assert.equal(controller.pendingRemoveId, null);
  assert.equal(saved.length, 1);
  controller.requestRemove(endpoint.id);
  await controller.remove(endpoint.id);
  assert.equal(saved.length, 0);
});

test("editing an older model keeps an optional base model ID absent", async () => {
  const endpoint = customEndpoint("first", "First endpoint");
  const model = endpoint.raw.models[0]!;
  delete model.modelId;
  model.capabilities = {
    structuredOutput: false,
    toolCalling: false,
    vision: { enabled: false },
    reasoningEfforts: [],
  };
  delete endpoint.models[0]!.modelId;
  const { api, saved } = customEndpointApi([endpoint]);
  const controller = new CustomEndpointSettingsController(api);
  await controller.refresh();
  controller.edit(controller.endpoints[0]!);
  assert.equal(await controller.save(), true);
  assert.equal(saved[0]!.raw.models[0]!.modelId, undefined);
});

test("new custom endpoint formats use provider defaults and saved missing formats stay completions", async () => {
  const { api } = customEndpointApi();
  const controller = new CustomEndpointSettingsController(api);
  controller.add();
  assert.equal(controller.draft!.wireApi, "completions");
  controller.setProviderType("azure");
  assert.equal(controller.draft!.wireApi, "responses");

  const endpoint = customEndpoint("legacy", "Legacy endpoint");
  delete endpoint.raw.wireApi;
  delete endpoint.wireApi;
  controller.refresh = async () => { controller.endpoints = [endpoint]; };
  await controller.refresh();
  controller.edit(endpoint);
  assert.equal(controller.draft!.wireApi, "completions");
  fillEndpoint(controller, {
    name: endpoint.name,
    url: endpoint.baseUrl,
    modelId: endpoint.models[0]!.id,
  });
  assert.equal(await controller.save(), true);
});

test("custom endpoint credentials keep independent actions and clear draft secrets on close", async () => {
  const { api } = customEndpointApi();
  let credentials: unknown;
  api.saveEndpoint = async (_endpoint, draft) => { credentials = structuredClone(draft); };
  const controller = new CustomEndpointSettingsController(api);
  controller.add();
  fillEndpoint(controller, {
    name: "Credentials",
    url: "https://credentials.example.com/v1",
    modelId: "credentials-model",
  });
  const draft = controller.draft!;
  draft.keyAction = "clear";
  draft.customHeadersAction = "replace";
  draft.customHeaders = '{"X-Tenant":"tenant-1"}';
  assert.equal(await controller.save(), true);
  assert.deepEqual(credentials, {
    keyAction: "clear",
    customHeadersAction: "replace",
    customHeaders: '{"X-Tenant":"tenant-1"}',
  });
  assert.equal(draft.customHeaders, "");

  controller.add();
  const canceled = controller.draft!;
  canceled.apiKey = "temporary-key";
  canceled.customHeaders = '{"X-Secret":"temporary"}';
  controller.dispose();
  assert.equal(canceled.apiKey, "");
  assert.equal(canceled.customHeaders, "");
});

test("editing a keyless custom endpoint preserves auth none on Keep", async () => {
  const endpoint = customEndpoint("keyless", "Keyless endpoint");
  endpoint.keySaved = false;
  endpoint.persisted = true;
  endpoint.raw.auth = "none";
  const { api, saved } = customEndpointApi([endpoint]);
  const controller = new CustomEndpointSettingsController(api);
  await controller.refresh();
  controller.edit(controller.endpoints[0]!);
  assert.equal(await controller.save(), true);
  assert.equal(saved[0]!.raw.auth, "none");
});

test("failed custom endpoint save preserves every draft field and secret", async () => {
  const { api } = customEndpointApi();
  api.saveEndpoint = async () => { throw new Error("Protected credential storage is unavailable on this device."); };
  const controller = new CustomEndpointSettingsController(api);
  controller.add();
  fillEndpoint(controller, {
    name: "Draft",
    url: "https://draft.example.com/v1",
    modelId: "draft-model",
  });
  controller.draft!.keyAction = "replace";
  controller.draft!.apiKey = "draft-key";
  controller.draft!.customHeadersAction = "replace";
  controller.draft!.customHeaders = '{"X-Tenant":"draft"}';
  assert.equal(await controller.save(), false);
  assert.equal(controller.draft!.name, "Draft");
  assert.equal(controller.draft!.apiKey, "draft-key");
  assert.equal(controller.draft!.customHeaders, '{"X-Tenant":"draft"}');
  assert.equal(controller.error, "Protected credential storage is unavailable on this device.");
});

test("draft tests return structured readiness and discard stale results after an edit", async () => {
  const { api } = customEndpointApi();
  let resolve!: (result: { ok: boolean; ready: boolean; message: string }) => void;
  api.testEndpoint = async () => new Promise(result => { resolve = result; });
  const controller = new CustomEndpointSettingsController(api);
  controller.add();
  fillEndpoint(controller, {
    name: "Test draft",
    url: "https://test.example.com/v1",
    modelId: "test-model",
  });
  const modelKey = controller.draft!.models[0]!.key;
  const testing = controller.test(modelKey);
  controller.draft!.baseUrl = "https://edited.example.com/v1";
  controller.markChanged();
  resolve({ ok: true, ready: true, message: "Connection ready." });
  assert.equal(await testing, null);
  assert.deepEqual(controller.draft!.testResults, {});
});

test("endpoint checks hide single-line provider errors and preserve a draft edited during Save", async () => {
  const { api } = customEndpointApi();
  let release!: () => void;
  api.saveEndpoint = async () => new Promise<void>(resolve => { release = resolve; });
  api.testEndpoint = async () => ({ ok: false, ready: false, message: "provider echo fixture-secret" });
  const controller = new CustomEndpointSettingsController(api);
  controller.add();
  fillEndpoint(controller, { name: "Draft", url: "https://draft.example.com/v1", modelId: "draft-model" });
  const modelKey = controller.draft!.models[0]!.key;
  const result = await controller.test(modelKey);
  assert.equal(result?.message, "The model connection could not be tested.");
  const saving = controller.save();
  controller.draft!.name = "Edited during Save";
  controller.markChanged();
  release();
  assert.equal(await saving, false);
  assert.equal(controller.draft?.name, "Edited during Save");
  assert.equal(controller.error, "Settings changed. Save again to keep your edits.");
});

test("custom Decision models need no generation capability metadata", async () => {
  const { api, saved } = customEndpointApi();
  api.listEndpoints = async role => role === "decision" ? [] : structuredClone(saved);
  api.saveEndpoint = async endpoint => {
    saved.push(structuredClone(endpoint));
  };
  const controller = new CustomEndpointSettingsController(api, "decision");
  await controller.refresh();
  controller.add();
  fillEndpoint(controller, {
    name: "Browser model",
    url: "https://browser.example.com/v1",
    modelId: "browser-model",
  });
  controller.draft!.models[0]!.modelId = "";
  assert.equal(await controller.save(), true);
  assert.equal(saved[0]!.role, "decision");
  assert.equal(saved[0]!.raw.models[0]!.modelId, undefined);
  assert.equal(saved[0]!.raw.models[0]!.capabilities.structuredOutput, false);
  assert.equal(saved[0]!.raw.models[0]!.capabilities.toolCalling, false);
});

test("renderer provider adapter preserves role, status, and credential request shape", async () => {
  const source = await readRendererSource();
  const context: TestContext = {};
  const view = loadFunction(source, "customEndpointView", context);
  const payload = loadFunction(source, "customEndpointPayload", context);
  context.customEndpointPayload = payload;
  const saveRequest = loadFunction(source, "customEndpointSaveRequest", context);
  const testRequest = loadFunction(source, "customEndpointTestRequest", context);
  const chat = customEndpoint("chat-endpoint", "Chat endpoint");
  const decision = customEndpoint("decision-endpoint", "Decision endpoint", "decision-model");
  decision.raw = { ...decision.raw, role: "decision", wireApi: "responses", auth: "none" };
  decision.role = "decision";
  decision.wireApi = "responses";
  decision.keySaved = false;
  const entry = {
    endpoint: decision.raw,
    keyStatus: { configured: false, available: true, error: null },
    customHeadersSaved: true,
    readyModelIds: ["decision-model"],
  };
  assert.deepEqual(JSON.parse(JSON.stringify(view(entry))), {
    id: decision.id,
    name: decision.name,
    providerType: "openai",
    baseUrl: decision.baseUrl,
    role: "decision",
    wireApi: "responses",
    keySaved: false,
    persisted: true,
    customHeadersSaved: true,
    readyModelIds: ["decision-model"],
    models: decision.models,
    raw: decision.raw,
  });

  const keyless = {
    keyAction: "keep",
    customHeadersAction: "replace",
    customHeaders: '{"X-Tenant":"demo"}',
  };
  assert.equal((payload(decision, keyless) as { auth: string }).auth, "none");
  const unavailableSaved = {
    ...decision,
    persisted: true,
    raw: { ...decision.raw, auth: "apiKey" as const },
  };
  assert.equal(
    (payload(unavailableSaved, {
      keyAction: "keep",
      customHeadersAction: "keep",
    }) as { auth: string }).auth,
    "apiKey",
  );
  assert.deepEqual(JSON.parse(JSON.stringify(saveRequest(decision, keyless))), {
    endpoint: { ...decision.raw, role: "decision", auth: "none", wireApi: "responses" },
    keyAction: "keep",
    customHeadersAction: "replace",
    customHeaders: '{"X-Tenant":"demo"}',
  });
  assert.deepEqual(JSON.parse(JSON.stringify(testRequest(chat, "chat-model", {
    keyAction: "replace",
    apiKey: "draft-key",
    customHeadersAction: "clear",
  }))), {
    endpointId: chat.id,
    modelId: "chat-model",
    endpoint: { ...chat.raw, role: "chat", auth: "apiKey" },
    keyAction: "replace",
    customHeadersAction: "clear",
    draftKey: "draft-key",
  });
});

test("Browser defaults use only ready custom Decision models", async () => {
  const source = await readRendererSource();
  const context: TestContext = {
    modelDefaults: { browser: "decision-endpoint/ready-model" },
    modelChoices: [{ id: "chat-only", name: "Chat only" }],
    decisionConnectionReady: false,
    decisionModelChoices: [
      { id: "decision-endpoint/ready-model", name: "Ready" },
      { id: "decision-endpoint/not-ready", name: "Not ready", unavailableReason: "Test first." },
    ],
    packBrowserDriver: "standard",
    resolveRoleDefault: (_role: string, _defaults: unknown, choices: ModelChoice[]) =>
      ({ modelId: choices[0]?.id ?? "", fallback: false }),
  };
  const resolve = loadFunction(source, "resolvedDefaultModels", context);
  assert.equal(
    (resolve() as { browser: string }).browser,
    "decision-endpoint/ready-model",
  );
  context.decisionModelChoices = [
    { id: "decision-endpoint/not-ready", name: "Not ready", unavailableReason: "Test first." },
  ];
  assert.equal((resolve() as { browser: string }).browser, "standard");
});

test("Browser default writes once and ignores stale selection responses", async () => {
  const source = await readRendererSource();
  const resolvers: Array<(value: { defaults: Record<string, string> }) => void> = [];
  const writes: string[] = [];
  let renders = 0;
  const context: TestContext = {
    defaultModelSaveGeneration: 0,
    modelDefaults: {},
    packBrowserDriver: "standard",
    packScreen: true,
    renderChatPanel: () => { renders++; },
    refreshDefaultModelsSettings: () => {},
    updateM1dReferenceBrowserPanel: () => {},
    rendererErrorText: (error: unknown) => String(error),
    setNotice: () => {},
    window: { demoCreator: {
      setModelDefault: (_role: string, modelId: string) => {
        writes.push(modelId);
        return new Promise<{ defaults: Record<string, string> }>(resolve => resolvers.push(resolve));
      },
      setPackBrowserDriver: () => assert.fail("Browser selection must use one IPC write."),
    } },
  };
  const persist = loadFunction(source, "persistDefaultModel", context);
  persist("browser", "older-custom");
  persist("browser", "newer-custom");
  resolvers[1]!({ defaults: { browser: "newer-custom" } });
  await new Promise(resolve => setImmediate(resolve));
  resolvers[0]!({ defaults: { browser: "older-custom" } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes, ["older-custom", "newer-custom"]);
  assert.deepEqual(context.modelDefaults, { browser: "newer-custom" });
  assert.equal(renders, 1);
});

test("Decision retest refreshes saved readiness after success and failure", async () => {
  const source = await readRendererSource();
  const calls: string[] = [];
  const context: TestContext = {
    refreshDecisionModelInventory: async () => { calls.push("custom"); },
    refreshHostedDecisionReadiness: async () => { calls.push("hosted"); },
  };
  const refresh = loadFunction(source, "refreshDecisionReadinessAfterTest", context);
  await refresh("custom");
  await refresh("hosted");
  assert.deepEqual(calls, ["custom", "hosted"]);
});

test("Browser driver choices are separate from chat models", async () => {
  const source = await readRendererSource();
  const context: TestContext = {
    decisionConnectionReady: true,
    decisionModelChoices: [{
      id: "decision-endpoint/model",
      name: "Browser model",
      vendorGroup: "Other",
      supportsReasoningEffort: false,
      supportedReasoningEfforts: [],
    }],
  };
  const choices = loadFunction(source, "browserDriverChoices", context)() as ModelChoice[];
  assert.deepEqual(JSON.parse(JSON.stringify(choices.map(choice => choice.id))),
    ["standard", "decision-1", "decision-endpoint/model"]);
  assert.equal(choices.some(choice => choice.id === "chat-model"), false);
});
