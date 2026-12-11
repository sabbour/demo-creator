import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { chromium } from "playwright-core";
import * as ts from "typescript";
import {
  finalizePackChatActivity,
  type PackChatActivityState,
} from "../src/shared/pack-chat-activity.js";
import {
  defaultWelcomeChatState,
  type WelcomeChatState,
  type WelcomeProjectSetupResponse
} from "../src/shared/welcome-chat.js";
import { rendererErrorText } from "../src/renderer/renderer-error-text.js";
import { makeTestDirectory } from "./helpers.js";

type TestContext = Record<string, unknown>;

type RendererApi = {
  appendWelcomeMessage: (...args: unknown[]) => string;
  getChatCommandSuggestion: (value: string) => "/clear" | null;
  handleChatSlashKeydown: (event: KeyboardEvent) => boolean;
  isClearChatCommand: (value: string) => boolean;
  loadChatState: (freshProject?: boolean) => Promise<string>;
  cancelActiveWelcomeRequest: () => void;
  createWelcomeProjectFromProposal: () => Promise<void>;
  persistWelcomeChatState: () => Promise<boolean>;
  renderWelcomeChatHistory: (previousScrollTop: number, scrollToEnd: boolean) => void;
  renderChatHistory: () => void;
  retryWelcomeChatLoad: () => Promise<void>;
  selectHomeDestination: () => Promise<void>;
  selectProjectDestination: () => Promise<void>;
  sendCurrentChatRequest: () => Promise<void>;
  sendWelcomeChatMessage: () => Promise<void>;
  stopWelcomeChatRequest: () => Promise<void>;
  queueChatHistoryBottom: () => void;
  receiveWelcomeChatStream: (event: import("../src/shared/chat-stream.js").ChatStreamEvent) => void;
  receiveWelcomeChatRequestStarted: (request: { contextId: string; requestId: string }) => void;
  updateWelcomeChatStreamNode: () => void;
  updatePackChatStreamNode: () => void;
  isScrollHostAtBottom: (host: { scrollHeight: number; scrollTop: number; clientHeight: number }, threshold?: number) => boolean;
  shouldFollowScrollHostBottom: (
    host: { scrollHeight: number; scrollTop: number; clientHeight: number; dataset: Record<string, string> },
    threshold?: number,
  ) => boolean;
  followScrollHostBottom: (host: { scrollHeight: number; scrollTop: number }, follow: boolean) => void;
  restoreScrollHostPosition: (
    host: { scrollHeight: number; scrollTop: number },
    previousScrollTop: number,
    follow: boolean,
  ) => void;
  reconcileChatNodes: (nodes: unknown[]) => void;
  attachWelcomeCompletedActivity: (messageId: string, node: unknown) => void;
  updateWelcomeMessageOutcome: (...args: unknown[]) => void;
};

let rendererSource: string;
let rendererStyles: string;

function findFunction(source: string, name: string): ts.FunctionDeclaration {
  const file = ts.createSourceFile("renderer.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === name
  );
  assert.ok(declaration && ts.isFunctionDeclaration(declaration), `Expected function ${name}.`);
  return declaration;
}

function loadFunctions(source: string, names: string[], context: TestContext): RendererApi {
  context.rendererErrorText ??= rendererErrorText;
  context.refreshConversationRecords ??= async () => {};
  context.refreshLibraryConversationItems ??= async () => {};
  context.queueChatHistoryBottom ??= () => {};
  context.welcomeCompletedActivity ??= new Map();
  context.welcomeRenderedMessageNodes ??= new Map();
  context.welcomeChatStream ??= null;
  context.welcomeRequestActive ??= false;
  context.welcomeStopping ??= false;
  context.chatHistory ??= { setAttribute() {} };
  context.chatRequestStatus ??= { textContent: "" };
  context.isChatAtBottom ??= () => {
    const history = context.chatHistory as {
      scrollHeight: number; scrollTop: number; clientHeight: number;
    };
    return history.scrollHeight - history.scrollTop <= history.clientHeight + 20;
  };
  context.followChatBottom ??= (follow: boolean) => {
    const history = context.chatHistory as { scrollHeight: number; scrollTop: number };
    if (follow) history.scrollTop = history.scrollHeight;
  };
  context.reconcileChatNodes ??= (nodes: unknown[]) => {
    const history = context.chatHistory as {
      children: unknown[];
      insertBefore?(node: unknown, before: unknown): void;
    } | undefined;
    if (!history) return;
    history.children.splice(0, history.children.length, ...nodes);
  };
  context.captureActivityFocus ??= () => undefined;
  context.restoreActivityFocus ??= () => {};
  context.isActivityWidgetMounted ??= (widget: { host: { isConnected: boolean }; isMounted?(): boolean }) =>
    widget.isMounted?.() ?? widget.host.isConnected;
  context.attachWelcomeCompletedActivity ??= () => {};
  context.updateWelcomeChatStreamNode ??= () => {};
  context.finalizePackChatActivity ??= finalizePackChatActivity;
  context.directorProjection ??= null;
  context.directorLoading ??= false;
  context.directorBoard ??= null;
  context.directorBoardLoading ??= false;
  context.directorBoardRefreshTimer ??= null;
  context.scheduleDirectorBoardRefresh ??= () => {};
  context.clearSelectedDirectorBoardRun ??= () => {};
  context.refreshCopilotUsage ??= async () => {};
  context.setNotice ??= () => {};
  context.renderSidebarPreservingFocus ??= () => {};
  context.renderWorkspaceBreadcrumb ??= () => {};
  context.renderContent ??= () => {};
  context.renderChatMarkdown ??= (value: string) => ({
    classList: { add() {} },
    dataset: {},
    textContent: value
  });
  const file = ts.createSourceFile("renderer.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = names.flatMap((name) => {
    if (name === "selectHomeDestination") {
      return [
        findFunction(source, "selectDirectorDestination").getText(file),
        findFunction(source, name).getText(file),
      ];
    }
    return [findFunction(source, name).getText(file)];
  });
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
  [rendererSource, rendererStyles] = await Promise.all([
    readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8"),
    readFile(path.join(process.cwd(), "src", "renderer", "styles.css"), "utf8")
  ]);
});

test("Home entry refreshes the Chief Director without requiring a loaded project", async () => {
  let projectionRefreshes = 0;
  let conversationRefreshes = 0;
  const context: TestContext = {
    project: null,
    homeSelected: false,
    packScreen: false,
    packBusy: false,
    isHomeDestination: () => !context.project || context.homeSelected,
    welcomeChatContextId: "",
    welcomeChatLoading: false,
    welcomeChatLoadError: "Home Chat could not be loaded. Retry to load it again.",
    render() {},
    directorDestination: "task-board",
    directorHistory: [],
    refreshConversationRecords: async () => { conversationRefreshes += 1; },
    refreshDirectorProjection: async () => { projectionRefreshes += 1; },
    refreshDirectorBoard: async () => {},
    welcomeChatLoadPromise: Promise.resolve()
  };
  const api = loadFunctions(rendererSource, [
    "selectHomeDestination",
    "retryWelcomeChatLoad"
  ], context);

  await api.selectHomeDestination();

  assert.equal(context.directorDestination, "chief-director");
  assert.equal(conversationRefreshes, 0);
  assert.equal(projectionRefreshes, 1);
  assert.equal(context.welcomeChatLoadError,
    "Home Chat could not be loaded. Retry to load it again.");
});

test("a Home Chat load error offers a named action back to the loaded project", () => {
  const buttons: Array<{ label: string; action: () => void }> = [];
  const chatHistory = {
    children: [] as unknown[],
    append(node: unknown) { this.children.push(node); }
  };
  const empty = {
    classList: { add() {} },
    attributes: new Map<string, string>(),
    children: [] as unknown[],
    setAttribute(name: string, value: string) { this.attributes.set(name, value); },
    append(...nodes: unknown[]) { this.children.push(...nodes); }
  };
  let projectReturnCalls = 0;
  const context: TestContext = {
    welcomeChatLoadError: "Home Chat could not be loaded. Retry to load it again.",
    project: { id: "loaded-project" },
    chatHistory,
    emptyState: () => empty,
    button: (label: string, action: () => void) => {
      const control = { label, action };
      buttons.push(control);
      return control;
    },
    run: (action: () => void) => action(),
    retryWelcomeChatLoad() {},
    openProjectOverview() { projectReturnCalls += 1; }
  };
  const api = loadFunctions(rendererSource, ["renderWelcomeChatHistory"], context);

  api.renderWelcomeChatHistory(0, false);
  buttons.find(button => button.label === "Return to project")?.action();

  assert.deepEqual(buttons.map(button => button.label), ["Retry", "Return to project"]);
  assert.equal(projectReturnCalls, 1);
});

test("switching to Home and back preserves project Chat and its unsent draft selection", async () => {
  const project = { id: "project-one", editions: [{ id: "edition-one" }] };
  const projectChat = { messages: [{ id: "project-message", text: "Keep this turn." }] };
  const projectDraft = "Keep this project draft.";
  const selected = { start: 5, end: 12 };
  let cancelledDraft = "";
  const context: TestContext = {
    project,
    homeSelected: false,
    packScreen: false,
    isHomeDestination: () => !project || context.homeSelected,
    isWorkspaceBusy: () => false,
    flushBeforeProjectSwitch: async () => true,
    flushChatMetadataBeforeProjectSwitch: async () => {},
    localVoiceController: {
      state: { phase: "recording" },
      cancel: async () => { cancelledDraft = (context.chatMessageInput as { value: string }).value; }
    },
    chatMetadataRestoreFailure: false,
    chatMessageInput: {
      value: projectDraft,
      selectionStart: selected.start,
      selectionEnd: selected.end,
      setSelectionRange(
        this: { selectionStart: number; selectionEnd: number },
        start: number,
        end: number
      ) {
        this.selectionStart = start;
        this.selectionEnd = end;
      }
    },
    composerValueBeforeInput: projectDraft,
    projectChatDraft: "",
    projectChatSelection: { start: 0, end: 0 },
    directorDestination: "decision-inbox",
    directorHistory: [],
    refreshDirectorProjection: async () => {},
    refreshDirectorBoard: async () => {},
    welcomeChatState: { draft: "Home draft." },
    welcomeChatContextId: "home-context",
    welcomeChatLoading: false,
    welcomeChatLoadError: "",
    retryWelcomeChatLoad: async () => {},
    render() {},
    chatState: projectChat,
    chatCandidate: { id: "pending-review" },
    view: { kind: "edition", id: "edition-one" },
    welcomeSaveTimer: null,
    welcomeSaveQueue: Promise.resolve(),
    welcomeRequestGeneration: 0,
    welcomeChatLoadGeneration: 0,
    lastComposerSelection: { start: 0, end: 0 },
    persistWelcomeChatState: async () => true,
    window: {
      demoCreator: {
        leaveWelcomeChat: async () => {}
      }
    }
  };
  const api = loadFunctions(rendererSource, [
    "selectHomeDestination",
    "selectProjectDestination",
    "cancelVoiceBeforeComposerSwitch"
  ], context);
  const chatMessageInput = context.chatMessageInput as {
    value: string;
    selectionStart: number;
    selectionEnd: number;
  };

  await api.selectHomeDestination();
  assert.equal(context.project, project);
  assert.equal(context.homeSelected, true);
  assert.equal(context.projectChatDraft, projectDraft);
  const homeProjectChatSelection = context.projectChatSelection as { start: number; end: number };
  assert.equal(homeProjectChatSelection.start, selected.start);
  assert.equal(homeProjectChatSelection.end, selected.end);
  assert.equal(chatMessageInput.value, "Home draft.");
  assert.equal(context.chatState, projectChat);
  assert.deepEqual(context.chatCandidate, { id: "pending-review" });
  assert.deepEqual(context.view, { kind: "edition", id: "edition-one" });

  await api.selectProjectDestination();
  assert.equal(cancelledDraft, "Home draft.");
  assert.equal(context.project, project);
  assert.equal(context.homeSelected, false);
  assert.equal(context.welcomeChatContextId, "");
  assert.equal(chatMessageInput.value, projectDraft);
  assert.equal(chatMessageInput.selectionStart, selected.start);
  assert.equal(chatMessageInput.selectionEnd, selected.end);
  assert.equal(context.chatState, projectChat);
  assert.deepEqual(context.chatCandidate, { id: "pending-review" });
  assert.deepEqual(context.view, { kind: "edition", id: "edition-one" });
  const restoredProjectChatSelection = context.projectChatSelection as { start: number; end: number };
  assert.equal(restoredProjectChatSelection.start, selected.start);
  assert.equal(restoredProjectChatSelection.end, selected.end);
});

test("missing chat metadata is a normal restore for existing projects and quiet for fresh projects", async () => {
  const emptyState = {
    projectId: "project-one",
    projectVersion: "version-one",
    sessions: [],
    messages: [],
    canvases: [],
    activeCanvasInstanceId: null
  };
  const load = async (
    status: "missing" | "failed",
    notice: string,
    freshProject = false
  ) => {
    const notices: Array<[string, boolean | undefined]> = [];
    const stateMessages: string[] = [];
    const context: TestContext = {
      project: { id: "project-one", editions: [{ id: "edition-default" }] },
      window: {
        demoCreator: {
          loadChatState: async () => ({
            state: emptyState,
            notice,
            needsRetry: status === "failed",
            status
          })
        }
      },
      chatState: null,
      chatCandidate: null,
      chatBatchCandidate: null,
      chatUndoId: null,
      chatBatchUndoId: null,
      chatAppliedChange: null,
      chatBatchAppliedChange: null,
      chatRequestDetails: null,
      chatBatchRequestDetails: null,
      chatMetadataRestoreFailure: false,
      metadataNeedsRetry: false,
      chatSelectedEditionId: "",
      chatSessionScopeOverride: null,
      view: { kind: "edition", id: "stale" },
      setChatStateMessage: (value: string) => stateMessages.push(value),
      setNotice: (value: string, isError?: boolean) => notices.push([value, isError]),
      render() {}
    };
    const api = loadFunctions(rendererSource, ["loadChatState"], context);
    const returnedNotice = await api.loadChatState(freshProject);
    return { context, notices, stateMessages, returnedNotice };
  };

  const missing = await load("missing", "No saved chat and canvas state was found.");
  assert.equal(missing.returnedNotice, "No saved chat and canvas state was found.");
  assert.deepEqual(missing.notices, [["No saved chat and canvas state was found.", undefined]]);
  assert.deepEqual(missing.stateMessages, []);
  assert.equal(missing.context.chatMetadataRestoreFailure, false);
  assert.equal(missing.context.metadataNeedsRetry, false);
  assert.equal(missing.context.chatSelectedEditionId, "edition-default");

  const fresh = await load("missing", "No saved chat and canvas state was found.", true);
  assert.equal(fresh.returnedNotice, "");
  assert.deepEqual(fresh.notices, []);
  assert.deepEqual(fresh.stateMessages, [""]);
  assert.equal(fresh.context.chatMetadataRestoreFailure, false);
  assert.equal(fresh.context.metadataNeedsRetry, false);
  assert.equal(fresh.context.chatSelectedEditionId, "edition-default");

  const failed = await load("failed", "Saved chat and canvas state could not be read.");
  assert.equal(failed.returnedNotice, "Saved chat and canvas state could not be read.");
  assert.deepEqual(failed.notices, [["Saved chat and canvas state could not be read.", true]]);
  assert.deepEqual(failed.stateMessages, ["Saved chat and canvas state could not be read."]);
  assert.equal(failed.context.chatMetadataRestoreFailure, true);
  assert.equal(failed.context.metadataNeedsRetry, true);
});

test("slash command autocomplete matches only a leading command prefix", () => {
  const api = loadFunctions(rendererSource, [
    "getChatCommandSuggestion",
    "isClearChatCommand"
  ], {});

  assert.equal(api.getChatCommandSuggestion("/"), "/clear");
  assert.equal(api.getChatCommandSuggestion("/cle"), "/clear");
  assert.equal(api.getChatCommandSuggestion("/clear"), "/clear");
  assert.equal(api.getChatCommandSuggestion("Write /clear"), null);
  assert.equal(api.getChatCommandSuggestion("/unknown"), null);
  assert.equal(api.isClearChatCommand("/clear"), true);
  assert.equal(api.isClearChatCommand("/clear "), false);
  assert.equal(api.isClearChatCommand(" /clear"), false);
});

test("the built-in /clear suggestion shows its name and description without a category label", () => {
  const option = rendererSource.match(
    /<button id="chat-command-clear"[\s\S]*?<\/button>/u
  )?.[0];
  assert.ok(option);
  assert.match(
    option,
    /^<button id="chat-command-clear" class="chat-command-option" type="button" role="option" aria-selected="true">\s*<span class="chat-command-name">\/clear<\/span>\s*<span class="chat-command-description">Clear the chat and start a new session<\/span>\s*<\/button>$/u
  );
});

test("the slash command description stays beside the name and wraps at narrow widths", () => {
  const optionStyles = rendererStyles.match(
    /\.chat-command-option\s*\{([^}]*)\}/u
  )?.[1];
  const descriptionStyles = rendererStyles.match(
    /\.chat-command-description\s*\{([^}]*)\}/u
  )?.[1];
  assert.ok(optionStyles);
  assert.ok(descriptionStyles);
  assert.match(optionStyles, /flex-direction:\s*row\s*;/u);
  assert.match(descriptionStyles, /min-width:\s*0\s*;/u);
  assert.match(descriptionStyles, /overflow-wrap:\s*anywhere\s*;/u);
});

test("slash command keyboard controls accept, navigate, and close suggestions", () => {
  const picker = { hidden: false };
  const input = {
    value: "/cl",
    dispatchEvent: () => true,
    focus: () => {},
    setAttribute: () => {},
    removeAttribute: () => {}
  };
  const context: TestContext = {
    chatCommandPicker: picker,
    chatMessageInput: input,
    chatCommandPickerDismissed: false,
    chatCommandClearOption: { setAttribute: () => {} },
    renderChatCommandPicker: () => {
      picker.hidden = Boolean(context.chatCommandPickerDismissed);
    },
    Event
  };
  const api = loadFunctions(rendererSource, [
    "isClearChatCommand",
    "acceptChatCommandSuggestion",
    "renderChatCommandPicker",
    "handleChatSlashKeydown"
  ], context);
  const key = (keyName: string) => ({
    key: keyName,
    prevented: false,
    preventDefault() { this.prevented = true; }
  });

  for (const keyName of ["ArrowDown", "ArrowUp"]) {
    const event = key(keyName);
    assert.equal(api.handleChatSlashKeydown(event as unknown as KeyboardEvent), true);
    assert.equal(event.prevented, true);
  }
  const enter = key("Enter");
  assert.equal(api.handleChatSlashKeydown(enter as unknown as KeyboardEvent), true);
  assert.equal(input.value, "/clear");

  input.value = "/cl";
  picker.hidden = false;
  const tab = key("Tab");
  assert.equal(api.handleChatSlashKeydown(tab as unknown as KeyboardEvent), true);
  assert.equal(input.value, "/clear");

  picker.hidden = false;
  const escape = key("Escape");
  assert.equal(api.handleChatSlashKeydown(escape as unknown as KeyboardEvent), true);
  assert.equal(escape.prevented, true);
  assert.equal(picker.hidden, true);

  input.value = "/clear";
  picker.hidden = false;
  assert.equal(api.handleChatSlashKeydown(key("Enter") as unknown as KeyboardEvent), false);
});

test("submitting /clear clears the session instead of sending a model request", async () => {
  let clearCalls = 0;
  let stopCalls = 0;
  const context: TestContext = {
    packScreen: false,
    localVoiceController: null,
    chatMessageInput: { value: "/clear" },
    clearCurrentChat: async () => { clearCalls += 1; },
    stopChatRequest: async () => { stopCalls += 1; },
    isHomeDestination: () => false,
    welcomeRequestActive: false,
    chatRequestActive: false
  };
  const api = loadFunctions(rendererSource, [
    "isClearChatCommand",
    "sendCurrentChatRequest"
  ], context);

  await api.sendCurrentChatRequest();
  assert.equal(clearCalls, 1);
  assert.equal(stopCalls, 0);

  context.chatRequestActive = true;
  await api.sendCurrentChatRequest();
  assert.equal(clearCalls, 1);
  assert.equal(stopCalls, 1);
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
    welcomeSetupContinuationInFlight: false,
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
    a2uiMessages: []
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

test("Welcome rejects late stream events during an open Stop while keeping one stable response node", () => {
  const widgetHost = { isConnected: true, parentElement: null as unknown, remove() {} };
  const widget = { host: widgetHost, updateCalls: 0, update() { this.updateCalls += 1; } };
  const body = {
    dataset: {} as Record<string, string>,
    parentElement: null as unknown,
    children: [] as unknown[],
    replaceChildren(...children: unknown[]) { this.children = children; },
  };
  const node = {
    className: "",
    attributes: new Map<string, string>(),
    parentElement: null as unknown,
    children: [] as unknown[],
    prepend(child: unknown) {
      if (child && widgetHost.parentElement !== node) {
        this.children.unshift(child);
        widgetHost.parentElement = node;
      }
    },
    append(child: unknown) { this.children.push(child); body.parentElement = node; },
    setAttribute(name: string, value: string) { this.attributes.set(name, value); },
  };
  const context: TestContext = {
    welcomeChatStream: {
      requestId: "request-1",
      contextId: "welcome-context",
      generation: 1,
      sequence: 1,
      text: "Partial",
      terminal: false,
      activity: {
        requestId: "request-1",
        agent: "Demo",
        scope: { kind: "demo-welcome", contextId: "welcome-context" },
        status: "running",
        lastSequence: 1,
        tools: [],
      },
      node,
      body,
      widget,
    },
    welcomeRequestGeneration: 2,
    welcomeStopping: true,
    welcomeRequestActive: false,
    applyPackChatActivityEvent: (state: unknown) => state,
    fluentPackChatActivity: () => widget,
    renderChatMarkdown: (text: string) => ({ text }),
    run: (callback: () => unknown) => callback(),
  };
  const api = loadFunctions(rendererSource, [
    "receiveWelcomeChatStream",
    "updateWelcomeChatStreamNode",
  ], context);
  context.updateWelcomeChatStreamNode = api.updateWelcomeChatStreamNode;
  api.updateWelcomeChatStreamNode();
  const nodeIdentity = (context.welcomeChatStream as { node: unknown }).node;
  const focusedWidget = widget;
  (widget as Record<string, unknown>).expanded = true;
  (widgetHost as Record<string, unknown>).focused = true;
  api.receiveWelcomeChatStream({
    agent: "Demo",
    requestId: "request-1",
    sequence: 2,
    binding: { kind: "demo-welcome", contextId: "welcome-context" },
    type: "delta",
    delta: " late",
  });

  assert.equal((context.welcomeChatStream as { text: string }).text, "Partial");
  assert.equal((context.welcomeChatStream as { sequence: number }).sequence, 1);
  assert.equal((context.welcomeChatStream as { node: unknown }).node, nodeIdentity);
  assert.equal((context.welcomeChatStream as { widget: unknown }).widget, focusedWidget);
  assert.equal((widget as Record<string, unknown>).expanded, true);
  assert.equal((widgetHost as Record<string, unknown>).focused, true);
  assert.equal(widget.updateCalls, 1);
});

test("Welcome Stop before request-started retains and cancels the late request ID exactly once", async () => {
  let resolveResponse!: (result: WelcomeProjectSetupResponse) => void;
  const response = new Promise<WelcomeProjectSetupResponse>((resolve) => {
    resolveResponse = resolve;
  });
  const cancellations: unknown[][] = [];
  const state = { ...defaultWelcomeChatState(), draft: "Set up a feature demo." };
  const context: TestContext = {
    Error, Date,
    welcomeChatState: state,
    welcomeChatContextId: "welcome-context",
    welcomeChatLoading: false,
    welcomeRequestActive: false,
    welcomeStopping: false,
    welcomeSetupContinuationInFlight: false,
    welcomeRequestGeneration: 0,
    activeWelcomeRequest: null,
    welcomeProposal: null,
    welcomeRequestDetails: null,
    welcomeMetadataNeedsRetry: false,
    chatMessageInput: { value: state.draft },
    copilotReady: true,
    selectedModelId: "model-live",
    selectedReasoningEffort: "",
    newId: () => "user-message",
    setNotice() {},
    renderChatPanel() {},
    render() {},
    persistWelcomeChatState: async () => true,
    document: { createElement: () => ({ className: "", dataset: {} }) },
    createPackChatActivityState: (requestId: string, scope: unknown) => ({
      requestId, scope, status: "running", lastSequence: 0, tools: [],
    }),
    chatRequestStatus: { textContent: "" },
    renderChatHistory() {},
    window: {
      demoCreator: {
        sendWelcomeChat: () => response,
        cancelWelcomeChat: async (...args: unknown[]) => { cancellations.push(args); },
      },
    },
  };
  const api = loadFunctions(rendererSource, [
    "appendWelcomeMessage",
    "cancelActiveWelcomeRequest",
    "updateWelcomeMessageOutcome",
    "sendWelcomeChatMessage",
    "stopWelcomeChatRequest",
    "receiveWelcomeChatRequestStarted",
  ], context);
  context.cancelActiveWelcomeRequest = api.cancelActiveWelcomeRequest;
  const pending = api.sendWelcomeChatMessage();
  await new Promise<void>((resolve) => setImmediate(resolve));
  await api.stopWelcomeChatRequest();
  assert.deepEqual(cancellations, []);
  api.receiveWelcomeChatRequestStarted({
    contextId: "welcome-context",
    requestId: "late-request",
  });
  api.receiveWelcomeChatRequestStarted({
    contextId: "welcome-context",
    requestId: "late-request",
  });
  await Promise.resolve();
  assert.deepEqual(cancellations, [["welcome-context", "late-request"]]);
  resolveResponse({ message: "Late result.", a2uiMessages: [] });
  await pending;
  assert.equal(state.messages.some((entry) =>
    entry.role === "assistant" && entry.text === "Late result."), false);
  assert.equal(context.welcomeChatStream, null);
});

test("completed Welcome activity remains attached to its reply across a second turn and rerender", () => {
  const firstWidgetHost = { isConnected: true, parentElement: null as unknown };
  const firstWidget = { host: firstWidgetHost, updateCalls: 0, update() { this.updateCalls += 1; } };
  const firstBody = {
    prepend(host: unknown) { firstWidgetHost.parentElement = firstBody; assert.equal(host, firstWidgetHost); },
  };
  const context: TestContext = {
    welcomeCompletedActivity: new Map([
      ["assistant-1", {
        state: { requestId: "request-1", status: "complete", tools: [] },
        widget: firstWidget,
      }],
    ]),
  };
  const api = loadFunctions(rendererSource, ["attachWelcomeCompletedActivity"], context);
  const firstNode = { querySelector: () => firstBody };
  api.attachWelcomeCompletedActivity("assistant-1", firstNode);
  api.attachWelcomeCompletedActivity("assistant-1", firstNode);
  api.attachWelcomeCompletedActivity("assistant-2", {
    querySelector: () => ({ prepend() { assert.fail("Second reply received first activity."); } }),
  });
  assert.equal(firstWidget.updateCalls, 2);
  assert.equal(firstWidgetHost.parentElement, firstBody);
});

test("Welcome caller outcome completes activity when the completion stream event is missing", async () => {
  let resolveSend!: (result: import("../src/shared/welcome-chat.js").WelcomeChatSendResult) => void;
  const state = { ...defaultWelcomeChatState(), draft: "Create a demo." };
  const activity: PackChatActivityState = {
    requestId: "request-final",
    agent: "Demo",
    scope: { kind: "demo-welcome", contextId: "welcome-context" },
    status: "running",
    lastSequence: 1,
    tools: [{ toolCallId: "tool-1", label: "Inspecting shared page", status: "running" }],
  };
  const context: TestContext = {
    Error, Date,
    welcomeChatState: state,
    welcomeChatContextId: "welcome-context",
    welcomeChatLoading: false,
    welcomeRequestActive: false,
    welcomeStopping: false,
    welcomeSetupContinuationInFlight: false,
    welcomeRequestGeneration: 0,
    activeWelcomeRequest: null,
    welcomeProposal: null,
    welcomeRequestDetails: null,
    welcomeMetadataNeedsRetry: false,
    chatMessageInput: { value: state.draft },
    copilotReady: true,
    selectedModelId: "model-live",
    selectedReasoningEffort: "",
    newId: () => "message",
    setNotice() {},
    renderChatPanel() {},
    render() {},
    persistWelcomeChatState: async () => true,
    appendWelcomeMessage: undefined,
    welcomeCompletedActivity: new Map(),
    welcomeChatStream: null,
    window: {
      demoCreator: {
        sendWelcomeChat: () => new Promise<import("../src/shared/welcome-chat.js").WelcomeChatSendResult>((resolve) => {
          resolveSend = resolve;
        }),
      },
    },
  };
  const api = loadFunctions(rendererSource, ["appendWelcomeMessage", "sendWelcomeChatMessage", "updateWelcomeMessageOutcome"], context);
  Object.assign(context, api);
  const pending = api.sendWelcomeChatMessage();
  await new Promise<void>((resolve) => setImmediate(resolve));
  (context.activeWelcomeRequest as Record<string, unknown>).requestId = "request-final";
  context.welcomeChatStream = {
    requestId: "request-final",
    contextId: "welcome-context",
    generation: 1,
    sequence: 1,
    text: "",
    terminal: false,
    node: {},
    body: {},
    widget: { host: {}, update() {} },
    activity,
  };
  resolveSend({
    requestId: "request-final",
    response: { message: "Done", a2uiMessages: [] },
    details: {
      requestId: "request-final",
      modelId: "model-live",
      prompt: "{}",
      instructions: "",
      responseSchema: {},
    },
  });
  await pending;
  const stored = [...(context.welcomeCompletedActivity as Map<string, {
    state: PackChatActivityState;
  }>).values()][0]!;
  assert.equal(stored.state.status, "complete");
  assert.equal(stored.state.tools[0]?.status, "unknown");
});

test("completed Welcome activity remounts after navigation unmount and preserves mounted identity", () => {
  let replacements = 0;
  const connectedWidget: {
    host: { isConnected: boolean; parentElement: unknown };
    update(): void;
  } = {
    host: { isConnected: false, parentElement: null as unknown },
    update() { assert.fail("Disconnected widget must be replaced."); },
  };
  const replacement: {
    host: { isConnected: boolean; parentElement: unknown };
    update(): void;
  } = {
    host: { isConnected: true, parentElement: null as unknown },
    update() {},
  };
  const body = { prepend(host: unknown) { (host as { parentElement: unknown }).parentElement = body; } };
  const node = { querySelector: () => body };
  const activity = { state: { status: "complete", tools: [] }, widget: connectedWidget };
  const context: TestContext = {
    welcomeCompletedActivity: new Map([["assistant-1", activity]]),
    fluentPackChatActivity: () => { replacements += 1; return replacement; },
  };
  const api = loadFunctions(rendererSource, ["attachWelcomeCompletedActivity"], context);
  api.attachWelcomeCompletedActivity("assistant-1", node);
  assert.equal(activity.widget, replacement);
  const identity = activity.widget;
  activity.widget.host.isConnected = true;
  activity.widget.update = () => {};
  api.attachWelcomeCompletedActivity("assistant-1", node);
  assert.equal(activity.widget, identity);
  assert.equal(replacements, 1);
});

test("Welcome pending message rerenders one body for sent and interrupted outcomes", () => {
  class MessageNode {
    children: unknown[] = [];
    title = "";
    className = "";
    replaceChildren(...children: unknown[]) { this.children = children; }
    append(...children: unknown[]) { this.children.push(...children); }
    setAttribute() {}
  }
  const entry = {
    id: "assistant-1",
    role: "assistant" as const,
    text: "Response",
    outcome: "pending" as const,
    createdAt: "2026-11-20",
  };
  const context: TestContext = {
    welcomeChatState: {
      messages: [entry],
      projectName: "",
      projectDescription: "",
    },
    welcomeChatLoadError: "",
    welcomeChatLoading: false,
    welcomeRequestActive: false,
    welcomeStopping: false,
    welcomeProposal: null,
    welcomeChatStream: null,
    renderWelcomeProposalCard() {},
    renderWelcomeCreationAttemptCard() {},
    renderWelcomeSetupContinuation() {},
    fluentChatProgress() {},
    welcomeCompletedActivity: new Map(),
    welcomeRenderedMessageNodes: new Map(),
    attachWelcomeCompletedActivity() {},
    renderChatMarkdown: (text: string) => ({ text }),
    textElement: (_tag: string, text: string) => ({ text }),
    formatChatTime: () => "now",
    chatHistory: {
      children: [] as unknown[],
      scrollTop: 0,
      scrollHeight: 0,
      append(this: { children: unknown[] }, node: unknown) { this.children.push(node); },
    },
    document: { createElement: () => new MessageNode() },
  };
  const api = loadFunctions(rendererSource, ["renderWelcomeChatHistory"], context);
  api.renderWelcomeChatHistory(0, false);
  let cached = (context.welcomeRenderedMessageNodes as Map<string, { node: MessageNode }>).get(entry.id)!;
  assert.equal(cached.node.children.length, 1);
  (entry as { outcome: string }).outcome = "sent";
  api.renderWelcomeChatHistory(0, false);
  cached = (context.welcomeRenderedMessageNodes as Map<string, { node: MessageNode }>).get(entry.id)!;
  assert.equal(cached.node.children.length, 1);
  (entry as { outcome: string }).outcome = "interrupted";
  api.renderWelcomeChatHistory(0, false);
  assert.equal(cached.node.children.length, 1);
});

test("Welcome completion moves the focused activity widget without disconnecting or remounting it", () => {
  let activeElement: LifecycleElement | null = null;
  class LifecycleElement {
    children: LifecycleElement[] = [];
    className = "";
    title = "";
    dataset: Record<string, string> = {};
    parentElement: LifecycleElement | null = null;
    focused = false;
    expanded = false;
    constructor(readonly connected = false, readonly label = "") {}
    get isConnected(): boolean {
      return this.connected || this.parentElement?.isConnected === true;
    }
    append(...children: LifecycleElement[]) {
      for (const child of children) {
        child.remove();
        child.parentElement = this;
        this.children.push(child);
      }
    }
    prepend(...children: LifecycleElement[]) {
      for (const child of children.reverse()) this.insertBefore(child, this.children[0] ?? null);
    }
    insertBefore(child: LifecycleElement, before: LifecycleElement | null) {
      child.remove();
      const index = before ? this.children.indexOf(before) : -1;
      child.parentElement = this;
      if (index < 0) this.children.push(child);
      else this.children.splice(index, 0, child);
    }
    replaceChildren(...children: LifecycleElement[]) {
      for (const child of this.children) child.parentElement = null;
      this.children = [];
      this.append(...children);
    }
    remove() {
      if (!this.parentElement) return;
      if (activeElement && this.contains(activeElement)) activeElement = null;
      const index = this.parentElement.children.indexOf(this);
      if (index >= 0) this.parentElement.children.splice(index, 1);
      this.parentElement = null;
    }
    contains(element: LifecycleElement): boolean {
      return element === this || this.children.some((child) => child.contains(element));
    }
    focus() { activeElement = this; }
    closest(selector: string) {
      if (selector !== ".pack-chat-activity-host") return null;
      let current: LifecycleElement | null = this;
      while (current) {
        if (current.className.includes("pack-chat-activity-host")) return current;
        current = current.parentElement;
      }
      return null;
    }
    querySelector(selector: string): LifecycleElement | null {
      if (selector === ".chat-message-body" && this.className === "chat-message-body") return this;
      return this.children.map((child) => child.querySelector(selector)).find(Boolean) ?? null;
    }
    setAttribute() {}
  }
  const history = new LifecycleElement(true);
  history.className = "chat-history";
  const activityHost = new LifecycleElement();
  activityHost.className = "pack-chat-activity-host";
  const activityControl = new LifecycleElement();
  activityHost.append(activityControl);
  activityControl.focus();
  activityHost.expanded = true;
  let mounts = 0;
  const widget = {
    host: activityHost,
    update() {},
  };
  const node = new LifecycleElement();
  const body = new LifecycleElement();
  body.className = "chat-message-body";
  node.append(body, activityHost);
  history.append(node);
  const activity = {
    requestId: "request-1",
    status: "running",
    lastSequence: 1,
    tools: [],
  };
  const stream = {
    requestId: "request-1",
    contextId: "welcome-context",
    generation: 1,
    sequence: 1,
    text: "Partial",
    terminal: false,
    node,
    body,
    widget,
    activity,
  };
  const context: TestContext = {
    chatHistory: history,
    packScreen: false,
    isHomeDestination: () => true,
    welcomeRequestActive: true,
    welcomeStopping: false,
    welcomeChatStream: stream,
    welcomeChatLoadError: "",
    welcomeChatLoading: false,
    welcomeChatState: {
      messages: [],
      projectName: "",
      projectDescription: "",
    },
    welcomeProposal: null,
    welcomeCompletedActivity: new Map(),
    welcomeRenderedMessageNodes: new Map(),
    document: {
      createElement: () => new LifecycleElement(),
      get activeElement() { return activeElement; },
    },
    HTMLElement: LifecycleElement,
    captureActivityFocus: (widget: { host: LifecycleElement }) =>
      activeElement && widget.host.contains(activeElement) ? activeElement : undefined,
    restoreActivityFocus: (control?: LifecycleElement) => control?.focus(),
    fluentPackChatActivity: () => { mounts += 1; return widget; },
    renderChatMarkdown: (text: string) => new LifecycleElement(true, text),
    run: (callback: () => unknown) => callback(),
    renderWelcomeProposalCard: () => new LifecycleElement(),
    renderWelcomeCreationAttemptCard: () => new LifecycleElement(),
    renderWelcomeSetupContinuation: () => new LifecycleElement(),
    textElement: (_tag: string, text: string) => new LifecycleElement(true, text),
    formatChatTime: () => "now",
    attachWelcomeCompletedActivity: undefined,
    updateWelcomeChatStreamNode: undefined,
    reconcileChatNodes: undefined,
  };
  const api = loadFunctions(rendererSource, [
    "renderChatHistory",
    "renderWelcomeChatHistory",
    "attachWelcomeCompletedActivity",
    "updateWelcomeChatStreamNode",
    "reconcileChatNodes",
  ], context);
  Object.assign(context, {
    attachWelcomeCompletedActivity: api.attachWelcomeCompletedActivity,
    updateWelcomeChatStreamNode: api.updateWelcomeChatStreamNode,
    reconcileChatNodes: api.reconcileChatNodes,
  });
  api.renderChatHistory();
  assert.equal(activityHost.parentElement, node);
  assert.equal(activeElement, activityControl);
  assert.equal(activityHost.expanded, true);
  (context.welcomeCompletedActivity as Map<string, unknown>).set("assistant-1", {
    state: { ...activity, status: "complete" },
    widget,
  });
  context.welcomeChatState = {
    messages: [{
      id: "assistant-1",
      role: "assistant",
      text: "Final",
      outcome: "sent",
      createdAt: "2026-11-20",
    }],
    projectName: "",
    projectDescription: "",
  };
  context.welcomeChatStream = null;
  context.welcomeRequestActive = false;
  api.renderChatHistory();
  assert.equal(activityHost.isConnected, true);
  assert.equal(activeElement, activityControl);
  assert.equal(activityHost.expanded, true);
  assert.equal(mounts, 0);
  history.replaceChildren();
  activityHost.parentElement = null;
  assert.equal(activityHost.isConnected, false);
  api.renderChatHistory();
  assert.equal(mounts, 1);
});

test("Welcome transcript quiets during request and restores after terminal outcomes", () => {
  const attributes = new Map<string, string>();
  const history = {
    scrollTop: 0, scrollHeight: 0, clientHeight: 0,
    setAttribute(name: string, value: string) { attributes.set(name, value); },
    replaceChildren() {},
  };
  const context: TestContext = {
    document: { activeElement: null },
    chatHistory: history,
    packScreen: false,
    isHomeDestination: () => true,
    welcomeRequestActive: true,
    welcomeStopping: false,
    welcomeChatStream: null,
    renderWelcomeChatHistory() {},
  };
  const api = loadFunctions(rendererSource, ["renderChatHistory"], context);
  api.renderChatHistory();
  assert.equal(attributes.get("aria-live"), "off");
  assert.equal(attributes.get("aria-busy"), "true");
  context.welcomeRequestActive = false;
  context.welcomeStopping = true;
  api.renderChatHistory();
  assert.equal(attributes.get("aria-live"), "off");
  assert.equal(attributes.get("aria-busy"), "true");
  context.welcomeStopping = false;
  api.renderChatHistory();
  assert.equal(attributes.get("aria-live"), "polite");
  assert.equal(attributes.get("aria-busy"), "false");
});

test("Pack and Welcome delta updates follow the bottom without moving a scrolled-up reader", () => {
  for (const welcome of [false, true]) {
    const history = {
      scrollTop: 80,
      scrollHeight: 200,
      clientHeight: 100,
      dataset: {} as Record<string, string>,
    };
    const body = {
      dataset: {} as Record<string, string>,
      parentElement: null as unknown,
      replaceChildren() {},
    };
    const node = {
      prepend() {},
      append() { body.parentElement = node; },
      setAttribute() {},
      className: "",
    };
    const widget = { host: { isConnected: true, parentElement: node }, update() {} };
    const stream = { node, body, widget, activity: { status: "running" }, text: "Partial" };
    const activityState = { requestId: "request", status: "running" };
    const context: TestContext = {
      chatHistory: history,
      packChatStreamNode: welcome ? null : { requestId: "request", ...stream },
      packChatActivityState: welcome ? null : activityState,
      packChatStreamText: "Partial",
      welcomeChatStream: welcome ? {
        ...stream,
        requestId: "request",
        terminal: false,
      } : null,
      fluentPackChatActivity: () => widget,
      renderChatMarkdown: () => ({}),
      run: (callback: () => unknown) => callback(),
    };
    const name = welcome ? "updateWelcomeChatStreamNode" : "updatePackChatStreamNode";
    const update = loadFunctions(rendererSource, [
      name,
      "isChatAtBottom",
      "shouldFollowScrollHostBottom",
      "followChatBottom",
      "isScrollHostAtBottom",
      "followScrollHostBottom",
    ], context);
    if (welcome) update.updateWelcomeChatStreamNode();
    else update.updatePackChatStreamNode();
    assert.equal(history.scrollTop, 200);
    history.scrollTop = 10;
    history.scrollHeight = 300;
    if (welcome) update.updateWelcomeChatStreamNode();
    else update.updatePackChatStreamNode();
    assert.equal(history.scrollTop, 10);
  }
});

test("Chat scroll helpers pin an opened or near-bottom transcript but preserve a reader above it", () => {
  const api = loadFunctions(rendererSource, [
    "isScrollHostAtBottom",
    "shouldFollowScrollHostBottom",
    "followScrollHostBottom",
    "restoreScrollHostPosition",
  ], {});
  const history = {
    scrollTop: 0,
    scrollHeight: 300,
    clientHeight: 100,
    dataset: {} as Record<string, string>,
  };
  assert.equal(api.isScrollHostAtBottom(history, 40), false);
  history.scrollTop = 165;
  assert.equal(api.isScrollHostAtBottom(history, 40), true);
  api.followScrollHostBottom(history, true);
  assert.equal(history.scrollTop, 300);
  history.scrollTop = 20;
  api.followScrollHostBottom(history, false);
  assert.equal(history.scrollTop, 20);
  api.restoreScrollHostPosition(history, 35, false);
  assert.equal(history.scrollTop, 35);
  api.restoreScrollHostPosition(history, 35, true);
  assert.equal(history.scrollTop, 300);
  history.scrollTop = 190;
  assert.equal(api.shouldFollowScrollHostBottom(history, 40), false);
  assert.equal(history.dataset.chatScrollUserUp, "true");
});

test("Chat rerenders keep a scrolled-up reader at the same position", () => {
  const history = {
    scrollTop: 35,
    scrollHeight: 500,
    clientHeight: 100,
    dataset: { chatScrollContext: "pack:workspace" } as Record<string, string>,
  };
  const api = loadFunctions(rendererSource, [
    "renderChatHistory",
    "shouldFollowScrollHostBottom",
    "isScrollHostAtBottom",
    "isChatAtBottom",
    "followChatBottom",
  ], {
    document: { activeElement: null },
    chatHistory: history,
    packScreen: true,
    packChatWorkspaceSnapshot: { workspaceId: "workspace" },
    renderPackChatHistory(_previousScrollTop: number, follow: boolean) {
      history.scrollTop = follow ? history.scrollHeight : _previousScrollTop;
    },
  });
  api.renderChatHistory();
  assert.equal(history.scrollTop, 35);
});

test("a fresh send queues bottom-follow for the next chat rerender", () => {
  const history = {
    scrollTop: 35,
    scrollHeight: 500,
    clientHeight: 100,
    dataset: { chatScrollContext: "pack:workspace" } as Record<string, string>,
  };
  const api = loadFunctions(rendererSource, [
    "queueChatHistoryBottom",
    "renderChatHistory",
    "shouldFollowScrollHostBottom",
    "isScrollHostAtBottom",
    "isChatAtBottom",
    "followChatBottom",
  ], {
    document: { activeElement: null },
    chatHistory: history,
    packScreen: true,
    packChatWorkspaceSnapshot: { workspaceId: "workspace" },
    renderPackChatHistory(_previousScrollTop: number, follow: boolean) {
      history.scrollTop = follow ? history.scrollHeight : _previousScrollTop;
    },
  });

  history.scrollTop = 35;
  api.queueChatHistoryBottom();
  assert.equal(history.dataset.chatScrollToBottom, "true");
  api.renderChatHistory();
  assert.equal(history.scrollTop, history.scrollHeight);
  assert.equal(history.dataset.chatScrollToBottom, undefined);
});

test("real Chromium scroll hosts preserve Pack and Director reader position", async (t) => {
  const edge = path.join(
    process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
    "Microsoft", "Edge", "Application", "msedge.exe",
  );
  if (process.platform !== "win32" || !(await access(edge).then(() => true, () => false))) {
    t.skip("Microsoft Edge is not available.");
    return;
  }
  const helperNames = new Set([
    "isScrollHostAtBottom",
    "shouldFollowScrollHostBottom",
    "restoreScrollHostPosition",
  ]);
  const sourceFile = ts.createSourceFile(
    "index.ts",
    rendererSource,
    ts.ScriptTarget.Latest,
    true,
  );
  const helperCode = ts.transpileModule(
    sourceFile.statements
      .filter((node) =>
        ts.isFunctionDeclaration(node) &&
        node.name &&
        helperNames.has(node.name.text))
      .map((node) => node.getText())
      .join("\n"),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.None,
      },
    },
  ).outputText;
  const html = `<!doctype html>
<style>
  * { box-sizing: border-box; }
  body { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin: 0; }
  .pack { height: 520px; display: flex; min-height: 0; flex-direction: column; }
  .chat-history {
    display: flex; min-height: 88px; flex: 1; flex-direction: column;
    gap: 16px; overflow: auto; overflow-anchor: auto; padding: 16px;
  }
  .director { height: 520px; display: grid; grid-template-rows: 64px minmax(0, 1fr) 80px; }
  .director-thread {
    display: flex; min-height: 0; flex: 1; flex-direction: column;
    gap: 19px; overflow: auto; overflow-anchor: auto; padding: 16px 20px;
  }
  .card { min-height: 72px; flex: none; }
</style>
<div class="pack"><div id="pack" class="chat-history"></div></div>
<div class="director"><header></header><div id="director" class="director-thread"></div><footer></footer></div>
<script>
  ${helperCode}
  function cards(count) {
    return Array.from({ length: count }, (_, index) => {
      const card = document.createElement("article");
      card.className = "card";
      card.textContent = "Card " + index;
      return card;
    });
  }
  for (const host of ["pack", "director"].map((id) => document.getElementById(id))) {
    host.replaceChildren(...cards(80));
    restoreScrollHostPosition(host, host.scrollHeight, true);
  }
  window.hostMetrics = (id) => {
    const host = document.getElementById(id);
    return {
      scrollTop: host.scrollTop,
      maxScrollTop: host.scrollHeight - host.clientHeight,
      clientHeight: host.clientHeight,
    };
  };
  window.rerenderHost = (id) => {
    const host = document.getElementById(id);
    const previousScrollTop = host.scrollTop;
    const follow = shouldFollowScrollHostBottom(host);
    host.replaceChildren(...cards(81));
    restoreScrollHostPosition(host, previousScrollTop, follow);
    return {
      scrollTop: host.scrollTop,
      follow,
      overflowY: getComputedStyle(host).overflowY,
    };
  };
  window.queueAndRerender = (id) => {
    const host = document.getElementById(id);
    host.dataset.chatScrollToBottom = "true";
    delete host.dataset.chatScrollUserUp;
    const follow = host.dataset.chatScrollToBottom === "true";
    delete host.dataset.chatScrollToBottom;
    host.replaceChildren(...cards(82));
    restoreScrollHostPosition(host, host.scrollTop, follow);
    return Math.abs(host.scrollTop - (host.scrollHeight - host.clientHeight)) <= 1;
  };
</script>`;
  const profile = (await makeTestDirectory(undefined, "chat-scroll-")).path;

  let browser: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | undefined;
  try {
    browser = await chromium.launchPersistentContext(profile, {
      executablePath: edge,
      headless: true,
      env: { ...process.env, TEMP: profile, TMP: profile },
      args: [
        "--disable-background-networking", "--disable-component-update", "--disable-sync",
        "--no-first-run", "--no-default-browser-check",
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost",
      ],
    });
    const page = browser.pages()[0] ?? await browser.newPage();
    await page.setViewportSize({ width: 1200, height: 700 });
    await page.setContent(html);
    for (const id of ["pack", "director"] as const) {
      const quotedId = JSON.stringify(id);
      const before = await page.evaluate(
        `window.hostMetrics(${quotedId})`,
      ) as { scrollTop: number; maxScrollTop: number; clientHeight: number };
      const box = await page.locator(`#${id}`).boundingBox();
      assert.ok(box);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, -24);
      await page.waitForFunction(
        `window.hostMetrics(${quotedId}).scrollTop < ${before.scrollTop} - 1`,
      );
      const afterWheel = await page.evaluate(
        `window.hostMetrics(${quotedId})`,
      ) as { scrollTop: number; maxScrollTop: number };
      const wheelDelta = before.scrollTop - afterWheel.scrollTop;
      const rerender = await page.evaluate(
        `window.rerenderHost(${quotedId})`,
      ) as { scrollTop: number; follow: boolean; overflowY: string };
      const send = await page.evaluate(
        `window.queueAndRerender(${quotedId})`,
      ) as boolean;

      assert.ok(before.maxScrollTop > before.clientHeight);
      assert.ok(wheelDelta > 1, `Native wheel delta was ${wheelDelta}px (${before.scrollTop} → ${afterWheel.scrollTop}).`);
      assert.ok(wheelDelta <= 40, `Native wheel moved ${wheelDelta}px, expected within 40px.`);
      assert.equal(rerender.follow, false);
      assert.equal(rerender.scrollTop, afterWheel.scrollTop);
      assert.equal(rerender.overflowY, "auto");
      assert.equal(send, true);
    }
  } finally {
    await browser?.close();
    await rm(profile, { recursive: true, force: true });
  }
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

test("the Welcome form uses the shared A2UI renderer and submits only its local action", () => {
  class MockNode {
    constructor(readonly tag: string) {}

    className = "";
    id = "";
    name = "";
    type = "";
    value = "";
    textContent = "";
    maxLength = 0;
    rows = 0;
    disabled = false;
    dataset: Record<string, string> = {};
    attributes = new Map<string, string>();
    classList = {
      add: () => {},
      toggle: () => false,
    };
    children: MockNode[] = [];
    parentElement: MockNode | null = null;
    listeners = new Map<string, Array<() => void>>();

    append(...children: MockNode[]): void {
      for (const child of children) child.parentElement = this;
      this.children.push(...children);
    }

    setAttribute(name: string, value: string): void {
      this.attributes.set(name, value);
    }

    removeAttribute(name: string): void {
      this.attributes.delete(name);
    }

    addEventListener(type: string, listener: () => void): void {
      const listeners = this.listeners.get(type) ?? [];
      listeners.push(listener);
      this.listeners.set(type, listeners);
    }

    dispatch(type: string): void {
      for (const listener of this.listeners.get(type) ?? []) listener();
    }

    closest(selector: string): MockNode | null {
      let node: MockNode | null = this;
      while (node) {
        if (selector === ".field" && node.className.split(/\s+/u).includes("field")) return node;
        node = node.parentElement;
      }
      return null;
    }

    querySelector(selector: string): MockNode | null {
      return this.descendants().find((node) =>
        selector.startsWith(".") && node.className.split(/\s+/u).includes(selector.slice(1))
      ) ?? null;
    }

    descendants(): MockNode[] {
      return this.children.flatMap((child) => [child, ...child.descendants()]);
    }

    remove(): void {
      if (!this.parentElement) return;
      this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
      this.parentElement = null;
    }
  }
  class MockInput extends MockNode {}
  class MockTextarea extends MockNode {}

  const projectName = {
    id: "name",
    component: "TextField",
    label: "Project name",
    value: { "@path": "/project/name" },
    variant: "shortText"
  } as const;
  const projectDescription = {
    id: "description",
    component: "TextField",
    label: "Project description",
    value: { "@path": "/project/description" },
    variant: "longText"
  } as const;
  const components = [
    { id: "root", component: "Column", children: ["name", "description", "submit"] },
    projectName,
    projectDescription,
    {
      id: "submit",
      component: "Button",
      child: "submit-label",
      action: { functionCall: { "@call": "submitProjectSetup", args: {} } }
    },
    { id: "submit-label", component: "Text", text: "Create project" }
  ];
  const surface = {
    requestId: "request",
    contextId: "context",
    sequence: 1,
    surfaceId: "dc_request",
    root: "root",
    components,
    dataModel: { project: { name: "Suggested name", description: "" } }
  };
  const state = {
    ...defaultWelcomeChatState(),
    projectName: "Suggested name",
    projectDescription: ""
  };
  let projectCreateCalls = 0;
  let saveCalls = 0;
  const context: TestContext = {
    document: {
      createElement(tag: string) {
        if (tag === "input") return new MockInput(tag);
        if (tag === "textarea") return new MockTextarea(tag);
        return new MockNode(tag);
      }
    },
    HTMLInputElement: MockInput,
    HTMLTextAreaElement: MockTextarea,
    fluentText(_tag: string, text: string, className = "") {
      const node = new MockNode(_tag);
      node.textContent = text;
      node.className = className;
      return node;
    },
    fluentButton(text: string) {
      const node = new MockNode("button");
      node.textContent = text;
      return node;
    },
    textElement(_tag: string, text: string, className = "") {
      const node = new MockNode(_tag);
      node.textContent = text;
      node.className = className;
      return node;
    },
    project: null,
    welcomeChatContextId: "context",
    welcomeProposal: { creationIntentId: "intent", messageId: "message", reviewing: false, surface },
    welcomeChatState: state,
    welcomeProjectFieldErrors: { name: "", description: "Enter a project description." },
    welcomeSetupSubmissionInFlight: false,
    isWorkspaceBusy: () => false,
    scheduleWelcomeChatSave: () => { saveCalls += 1; },
    createWelcomeProjectFromProposal: () => { projectCreateCalls += 1; },
    run: (action: () => void) => action()
  };
  const api = loadFunctions(rendererSource, [
    "isWelcomeA2UIFormCurrent",
    "renderA2UISurface",
    "renderWelcomeChatSurface"
  ], context) as unknown as {
    renderWelcomeChatSurface(value: typeof surface): MockNode;
  };

  const rendered = api.renderWelcomeChatSurface(surface);
  assert.equal(rendered.className, "a2ui-surface");
  assert.equal(rendered.attributes.get("aria-label"), "Project setup form");
  const controls = rendered.descendants().filter((node) =>
    node instanceof MockInput || node instanceof MockTextarea
  );
  assert.equal(controls.length, 2);
  assert.equal(controls[0]?.name, "projectName");
  assert.equal(controls[0]?.value, "Suggested name");
  assert.equal(controls[0]?.maxLength, 120);
  assert.equal(controls[1]?.name, "projectDescription");
  assert.equal(controls[1]?.maxLength, 12_000);
  assert.equal(controls[1]?.attributes.get("aria-invalid"), "true");

  controls[1]!.value = "A description";
  controls[1]!.dispatch("input");
  assert.equal(state.projectDescription, "A description");
  assert.equal(saveCalls, 1);
  assert.equal(controls[1]!.attributes.has("aria-invalid"), false);
  assert.equal(controls[1]!.closest(".field")?.querySelector(".a2ui-field-error"), null);

  const create = rendered.descendants().find((node) =>
    node.tag === "button" && node.textContent === "Create project"
  );
  assert.ok(create);
  create.dispatch("click");
  assert.equal(projectCreateCalls, 1);
  assert.equal(saveCalls, 1, "The submit action must not start another save or model request.");
});

test("the Welcome form locks during save and unlocks after folder cancellation", async () => {
  const surface = {
    requestId: "request",
    contextId: "context",
    sequence: 1,
    surfaceId: "dc_request",
    root: "root",
    components: [],
    dataModel: { project: { name: "Original name", description: "Original description" } }
  };
  const state = {
    ...defaultWelcomeChatState(),
    projectName: "Original name",
    projectDescription: "Original description"
  };
  let releaseSave!: () => void;
  const saveGate = new Promise<void>((resolve) => { releaseSave = resolve; });
  let beginCalls = 0;
  let createCalls = 0;
  const submitted: string[][] = [];
  const context: TestContext = {
    Error,
    project: null,
    welcomeChatContextId: "context",
    welcomeChatState: state,
    welcomeProposal: { creationIntentId: "intent", messageId: "message", reviewing: true, surface },
    welcomeSetupSubmissionInFlight: false,
    welcomeProjectFieldErrors: { name: "", description: "" },
    isWorkspaceBusy: () => false,
    flushWelcomeChatBeforeProjectSwitch: () => saveGate,
    withProjectTransition: async (action: () => Promise<void>) => action(),
    newId: () => "id",
    window: {
      demoCreator: {
        beginWelcomeProjectCreation: async (
          _contextId: string,
          _intentId: string,
          _creationId: string,
          _projectId: string,
          name: string,
          description: string
        ) => {
          beginCalls += 1;
          submitted.push([name, description]);
          return { creationId: "id" };
        },
        createWelcomeProject: async (
          _contextId: string,
          _intentId: string,
          _creationId: string,
          name: string,
          description: string
        ) => {
          createCalls += 1;
          submitted.push([name, description]);
          return null;
        }
      }
    },
    renderChatHistory: () => {},
    renderChatPanel: () => {},
    persistWelcomeChatState: async () => true,
    setNotice: () => {}
  };
  const api = loadFunctions(rendererSource, [
    "isWelcomeA2UIFormCurrent",
    "createWelcomeProjectFromProposal"
  ], context) as unknown as {
    isWelcomeA2UIFormCurrent(value: typeof surface): boolean;
    createWelcomeProjectFromProposal(): Promise<void>;
  };

  const submission = api.createWelcomeProjectFromProposal();
  assert.equal(api.isWelcomeA2UIFormCurrent(surface), false);
  await api.createWelcomeProjectFromProposal();
  assert.equal(beginCalls, 0, "A second submit must wait for the first save.");

  releaseSave();
  await submission;

  assert.equal(beginCalls, 1);
  assert.equal(createCalls, 1);
  assert.deepEqual(submitted, [
    ["Original name", "Original description"],
    ["Original name", "Original description"]
  ]);
  assert.equal(api.isWelcomeA2UIFormCurrent(surface), true);
});

test("Welcome project creation keeps the loaded project when its save guard blocks transition", async () => {
  const project = { id: "loaded-project" };
  const proposal = { creationIntentId: "intent" };
  const state = {
    ...defaultWelcomeChatState(),
    projectName: "New project",
    projectDescription: "New project description."
  };
  let projectFlushCalls = 0;
  let metadataFlushCalls = 0;
  let creationCalls = 0;
  const context: TestContext = {
    project,
    welcomeProposal: proposal,
    welcomeChatContextId: "home-context",
    welcomeChatState: state,
    welcomeSetupSubmissionInFlight: false,
    isWorkspaceBusy: () => false,
    flushBeforeProjectSwitch: async () => {
      projectFlushCalls += 1;
      return false;
    },
    flushChatMetadataBeforeProjectSwitch: async () => { metadataFlushCalls += 1; },
    flushWelcomeChatBeforeProjectSwitch: async () => {},
    withProjectTransition: async (action: () => Promise<void>) => action(),
    newId: () => "unused",
    window: {
      demoCreator: {
        beginWelcomeProjectCreation: async () => {
          creationCalls += 1;
          return { creationId: "created" };
        }
      }
    }
  };
  const api = loadFunctions(rendererSource, ["createWelcomeProjectFromProposal"], context);

  await api.createWelcomeProjectFromProposal();

  assert.equal(projectFlushCalls, 1);
  assert.equal(metadataFlushCalls, 0);
  assert.equal(creationCalls, 0);
  assert.equal(context.project, project);
  assert.equal(context.welcomeProposal, proposal);
  const welcomeChatState = context.welcomeChatState as WelcomeChatState;
  assert.equal(welcomeChatState.projectName, "New project");
  assert.equal(welcomeChatState.projectDescription, "New project description.");
});
