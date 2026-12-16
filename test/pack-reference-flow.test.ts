import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import { composePackAnswerDraft } from "../src/shared/pack-intake.js";
import {
  applyPackChatActivityEvent,
  createPackChatActivityState,
  finalizePackChatActivity,
} from "../src/shared/pack-chat-activity.js";
import { rendererErrorText } from "../src/renderer/renderer-error-text.js";
import {
  browserDriverStatusText,
  systemOneDriverIndicatorState,
} from "../src/renderer/browser-canvas.js";
import { parsePackSlashCommand } from "../src/renderer/pack-browser-access.js";
import { shouldAdoptActivePackChatRequest } from "../src/renderer/pack-chat-request.js";

const source = readFileSync("src/renderer/index.ts", "utf8");
const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
const names = ["bindPackConversationWorkspace", "updatePackWorkspace", "openPackReference", "openPackCreatorReference", "closePackWorkspace",
  "runPackOperation", "renderPackReferencePanel", "renderPackChatLiveCard",
  "iconWorkspaceBinding", "queuePackChatDraftSave", "flushPackChatDraft", "savePackIntakeForReturn",
  "packChatComposerTargetKey", "mergePackChatDraft",
  "preparePackChatMessage", "preparePackIntakeMessage", "sendReviewedPackChat",
  "sendReviewedPackIntake", "clearAcceptedPackComposerDraft", "finishPackChatActivity", "packChatActivityOutcome",
  "markPackChatMessageAccepted",
  "refreshActivePackChatRequest", "adoptActivePackChatRequest", "settleAdoptedPackChatRequest",
  "insertChatMention", "removeChatMention", "currentPackReferences",
  "getPackReferenceMessageError",
  "renderPackChatChangeSet", "renderPackChatA2UISurface", "handleWindowCloseRequest"];
const declarations = names.map((name) => {
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === name);
  assert.ok(declaration, `Missing ${name}`);
  return declaration.getText();
}).join("\n");
const code = ts.transpileModule(declarations, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
}).outputText;

test("Pack mention insertion and removal use the real draft-save path before render", async () => {
  let timer: (() => void) | null = null;
  const saves: unknown[] = [];
  const input = {
    value: "Add @",
    selectionStart: 5,
    selectionEnd: 5,
    focus() {},
    setSelectionRange(start: number, end: number) {
      this.selectionStart = start;
      this.selectionEnd = end;
    },
  };
  const snapshot = { workspaceId: "workspace-pack", revision: 4 };
  const context: any = {
    packScreen: true,
    packIntakeState: null,
    packChatWorkspaceSnapshot: snapshot,
    packChatState: {
      schemaVersion: 1, workspaceId: snapshot.workspaceId,
      revision: 1, draft: "Add @", messages: [], changeSets: [],
    },
    packChatDraftGeneration: 0,
    packChatDraftSaveTimer: null as number | null,
    packChatDraftSaveOperation: null as Promise<void> | null,
    packLandingChatDraft: "",
    packMentionChoices: [{
      packId: "fixture-icons-primary",
      version: "2.0.0",
      contentHash: "a".repeat(64),
      name: "Shared Icons",
      iconCount: 1,
    }],
    mentionInsertionRange: { start: 4, end: 5 },
    chatMentions: [] as Record<string, unknown>[],
    chatMessageInput: input,
    composerValueBeforeInput: input.value,
    packChatWorkspaceBinding: () => ({
      workspaceId: snapshot.workspaceId,
      expectedWorkspaceRevision: snapshot.revision,
    }),
    window: {
      setTimeout: (callback: () => void) => { timer = callback; return 9; },
      clearTimeout: () => { timer = null; },
      demoCreator: {
        savePackChatDraft: async (...args: unknown[]) => {
          saves.push(args);
          return context.packChatState;
        },
      },
    },
    markComposerDraftChange: () => {},
    isHomeDestination: () => true,
    updateMentionRanges: () => {},
    validPackBrowserMention: () => null,
    getMentionDisplayLabel: () => null,
    project: null,
    getReferenceRepresentation: () => null,
    closeMentionPicker: () => {},
    recordComposerSelection: () => {},
    resizeChatComposer: () => {},
    renderChatPanel: () => {
      assert.notEqual(context.chatMessageInput.value, "Add @");
    },
    renderMentionTokens: () => {},
    setNotice: () => {},
    replacePackChatState: (state: typeof context.packChatState) => {
      context.packChatState = state;
    },
  };
  const actions = runInNewContext(`${code}; ({ insertChatMention, removeChatMention })`, context) as {
    insertChatMention(value: string): void;
    removeChatMention(mention: Record<string, unknown>): void;
  };
  actions.insertChatMention(
    `pack:fixture-icons-primary@2.0.0:${"a".repeat(64)}`,
  );
  assert.equal(input.value, "Add ");
  assert.equal(context.packChatState.draft, input.value);
  if (timer) (timer as () => void)();
  await context.packChatDraftSaveOperation;
  assert.equal((saves[0] as unknown[])[1], input.value);
  assert.equal(((saves[0] as unknown[])[2] as unknown[]).length, 1);

  actions.removeChatMention(context.chatMentions[0]!);
  assert.equal(input.value, "Add ");
  assert.equal(context.packChatState.draft, "Add ");
});

test("chip-only Pack mentions pass renderer Send validation", async () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const validation = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "getPackReferenceMessageError");
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "preparePackChatMessage");
  assert.ok(validation && declaration);
  const code = ts.transpileModule(
    `${validation.getText()}\n${declaration.getText()}`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } },
  ).outputText;
  const mention = {
    kind: "pack", packId: "fixture-icons", version: "1.0.0",
    contentHash: "a".repeat(64), packName: "Fixture Icons",
    label: "Fixture Icons 1.0.0", start: 4, end: 4,
  };
  const context: any = {
    packChatWorkspaceSnapshot: { workspaceId: "workspace", revision: 1 },
    packChatState: { workspaceId: "workspace", draft: "Use ", messages: [] },
    packChatBusy: false,
    packChatRequestActive: false,
    copilotReady: true,
    selectedModelId: "model-live",
    localVoiceController: null,
    chatMessageInput: { value: "Use " },
    chatMentions: [mention],
    packChatExecutionMode: "interactive",
    packChatDraftSaveTimer: null,
    packChatDraftSaveOperation: null,
    packMentionChoicesLoaded: true,
    packMentionChoices: [{
      packId: mention.packId, version: mention.version,
      contentHash: mention.contentHash, name: mention.packName,
    }],
    disposePackCreator: { flushCanvasEdits: async () => true },
    getPackBrowserMessageError: () => null,
    currentPackReferences: () => [{
      packId: mention.packId, version: mention.version,
      contentHash: mention.contentHash, name: mention.packName,
      label: mention.label, start: 4, end: 4,
    }],
    packMessageBrowserContext: () => "",
    packChatWorkspaceBinding: (snapshot: unknown) => snapshot,
    replacePackChatState: () => {},
    renderChatPanel: () => {},
    resizeChatComposer: () => {},
    sendReviewedPackChat: async () => { context.sent = true; },
    window: { demoCreator: {
      preparePackChat: async () => ({
        prepared: true,
        reviewId: "review", binding: context.packChatWorkspaceSnapshot,
        message: "Use ",
      }),
      loadPackChat: async () => context.packChatState,
    } },
  };
  const prepare = runInNewContext(`${code}; preparePackChatMessage`, context) as
    () => Promise<void>;
  const validate = runInNewContext(
    `${code}; getPackReferenceMessageError`, context,
  ) as (message: string) => string | null;
  assert.equal(validate("Use "), null);
  await prepare();
  assert.equal(context.sent, true);
  assert.equal(context.packChatNotice, "");
});

test("legacy Pack mentions keep original offsets when Send trims leading whitespace", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "getPackReferenceMessageError");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const raw = "  Use @Azure Icons @ 1.0.0";
  const label = "Azure Icons @ 1.0.0";
  const context = {
    chatMessageInput: { value: raw },
    chatMentions: [{
      kind: "pack", packId: "azure-icons", version: "1.0.0",
      contentHash: "a".repeat(64), packName: "Azure Icons",
      label, start: 6, end: 6 + label.length + 1,
    }],
    packMentionChoicesLoaded: true,
    packMentionChoices: [{
      packId: "azure-icons", version: "1.0.0",
      contentHash: "a".repeat(64), name: "Azure Icons",
    }],
  };
  const validate = runInNewContext(`${code}; getPackReferenceMessageError`, context) as
    (message: string) => string | null;
  assert.equal(validate(raw.trim()), null);
});

type IntakeState = { intakeId: string; revision: number; draft: string };

test("renderer errors remove Electron IPC prefixes and map stale Browser failures", () => {
  assert.equal(rendererErrorText(
    new Error("Error invoking remote method 'pack-chat:send': Error: The model request failed."),
  ), "The model request failed.");
  assert.equal(rendererErrorText(
    new Error("Error invoking remote method 'reference-browser:layout': Error: This fixture browser is not available to this window."),
    "",
    { silentBrowserUnavailable: true },
  ), "");
});

function intakeSaveHarness(options: {
  saveDraft?: (draft: string) => Promise<IntakeState>;
  saveIntake?: () => Promise<IntakeState>;
} = {}) {
  const calls: string[] = [];
  const timers = new Map<number, () => void>();
  const initial: IntakeState = { intakeId: "intake", revision: 1, draft: "" };
  let persistedDraft = "";
  let revision = initial.revision;
  let timerId = 0;
  const context = {
    packChoiceResolutionInFlight: false,
    window: {
      setTimeout: (callback: () => void) => {
        const id = ++timerId;
        timers.set(id, callback);
        return id;
      },
      clearTimeout: (id: number) => { timers.delete(id); },
      demoCreator: {
        savePackIntakeDraft: async (_intakeId: string, draft: string) => {
          calls.push(`draft:${draft}`);
          const state = options.saveDraft
            ? await options.saveDraft(draft)
            : { ...initial, revision: ++revision, draft };
          persistedDraft = state.draft;
          revision = state.revision;
          return state;
        },
        savePackIntake: async (_intakeId: string) => {
          calls.push("save-intake");
          return options.saveIntake
            ? options.saveIntake()
            : { ...initial, revision: ++revision, draft: persistedDraft };
        },
      },
    },
    packIntakeState: initial,
    packChatWorkspaceSnapshot: null as { workspaceId: string; revision: number } | null,
    packChatState: null,
    packChatWorkspaceId: "",
    packChatDraftGeneration: 0,
    packChatDraftSaveTimer: null as number | null,
    packChatDraftSaveOperation: null as Promise<void> | null,
    chatMessageInput: { value: "" },
    packScreen: true,
    packChatNotice: "",
    packChatComposerTarget: null,
    packChatComposerTargetKey: () => "intake",
    renderChatPanel: () => {},
  };
  const actions = runInNewContext(`${code}; ({queuePackChatDraftSave, flushPackChatDraft, savePackIntakeForReturn})`,
    context) as {
      queuePackChatDraftSave(): void;
      flushPackChatDraft(): Promise<void>;
      savePackIntakeForReturn(intakeId: string): Promise<IntakeState>;
    };
  return { actions, context, calls, timers };
}

class FakeElement {
  static activeElement: FakeElement | null = null;
  children: FakeElement[] = [];
  id = "";
  className = "";
  hidden = false;
  disabled = false;
  connected = false;
  scrollTop = 0;
  scrollHeight = 0;
  clientHeight = 0;
  parentElement: FakeElement | null = null;
  text = "";
  style = { minHeight: "" };
  constructor(readonly label = "", readonly action?: () => unknown) {}
  get isConnected(): boolean {
    return this.connected || this.parentElement?.isConnected === true;
  }
  append(...children: FakeElement[]) {
    for (const child of children) child.remove();
    this.children.push(...children);
    for (const child of children) child.parentElement = this;
  }
  prepend(...children: FakeElement[]) {
    for (const child of children.reverse()) this.insertBefore(child, this.children[0] ?? null);
  }
  dataset: Record<string, string> = {};
  replaceChildren(...children: FakeElement[]) {
    for (const child of this.children) child.parentElement = null;
    this.children = [];
    this.append(...children);
  }
  addEventListener() {}
  attributes = new Map<string, string>();
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  insertBefore(element: FakeElement, before: FakeElement | null) {
    element.remove();
    const next = before ? this.children.indexOf(before) : -1;
    element.parentElement = this;
    if (next >= 0) this.children.splice(next, 0, element);
    else this.children.push(element);
  }
  remove() {
    if (!this.parentElement) return;
    if (FakeElement.activeElement && this.contains(FakeElement.activeElement)) {
      FakeElement.activeElement = null;
    }
    const index = this.parentElement.children.indexOf(this);
    if (index >= 0) this.parentElement.children.splice(index, 1);
    this.parentElement = null;
  }
  contains(element: FakeElement): boolean {
    return element === this || this.children.some((child) => child.contains(element));
  }
  focus() {
    FakeElement.activeElement = this;
  }
  click() {
    if (this.disabled) return;
    this.action?.();
  }
  querySelectorAll(selector: string): FakeElement[] {
    const matches = (element: FakeElement): FakeElement[] => [
      ...(selector === "button" && element.label ? [element] : []),
      ...element.children.flatMap(matches),
    ];
    return matches(this);
  }
  get classList() {
    return {
      add: (...tokens: string[]) => {
        this.className = [...new Set([...this.className.split(/\s+/u).filter(Boolean), ...tokens])].join(" ");
      },
    };
  }
  set textContent(value: string) { this.text = value; }
  get textContent() { return this.text || `${this.label}${this.children.map((child) => child.textContent).join("")}`; }
  find(label: string): FakeElement | undefined {
    if (this.label === label) return this;
    return this.children.map((child) => child.find(label)).find(Boolean);
  }
  findId(id: string): FakeElement | undefined {
    if (this.id === id) return this;
    return this.children.map((child) => child.findId(id)).find(Boolean);
  }
}

function harness() {
  const owner = { workspaceId: "workspace", revision: 1, ownerGeneration: 7 };
  const snapshot = { workspaceId: owner.workspaceId, revision: owner.revision };
  const state = { kind: "ready", browserId: "browser", ownerGeneration: owner.ownerGeneration };
  const cleanup = new Set<string>();
  const closed: string[] = [];
  const ownedRequests: unknown[] = [];
  let savedReferences: Array<{ referenceId: string; url: string }> = [];
  const closedIconBindings: unknown[] = [];
  let a2uiOptions: Record<string, (action: string, componentId: string) => unknown> | null = null;
  const chatLiveCard = new FakeElement();
  const api = {
    packWorkspace: {
      owner: async () => owner,
      references: async (_owner: typeof owner) => savedReferences,
      addReference: async (url: string, _owner: typeof owner) => {
        savedReferences = [{ referenceId: "ref", url }];
        return "ref";
      },
      openReference: async (_reference: string, _owner: typeof owner) => state,
      close: async (_owner: typeof owner | null) => true
    },
    getPackWorkspace: async () => snapshot,
    getPackLibraryChat: async () => ({
      schemaVersion: 1,
      revision: 0,
      draft: "",
      messages: [],
    }),
    savePackLibraryChatDraft: async (draft: string) => ({
      schemaVersion: 1,
      revision: 1,
      draft,
      messages: [],
    }),
    closePackIconCollection: async (binding: unknown) => {
      closedIconBindings.push(binding);
      return true;
    },
    referenceBrowser: {
      packOwner: async (): Promise<
        | { kind: "pack-workspace"; workspaceId: string; revision: number; ownerGeneration: number }
        | { kind: "pack-intake"; intakeId: string; revision: number; ownerGeneration: number }
        | { kind: "pack-library"; revision: 0; ownerGeneration: number }
      > => ({ ...owner, kind: "pack-workspace" }),
      openOwned: async (request: unknown) => {
        ownedRequests.push(request);
        return state;
      },
      stateV3: async (_id: string) => state,
      close: async (id: string) => { closed.push(id); return { kind: "closed" }; }
    }
  };
  const context = {
    window: {
      setTimeout: () => 1,
      clearTimeout: () => {},
      demoCreator: api,
    },
    activeProjectFilePath: null as string | null,
    project: null,
    version: "",
    requestAnimationFrame: (_callback: () => void) => {},
    packScreen: true, packSnapshot: null as typeof snapshot | null,
    packExitGuard: null as ((appExit?: boolean) => Promise<boolean>) | null,
    packOwner: null as typeof owner | null, packReferences: [] as unknown[],
    packReferenceGeneration: 0, packView: "references", packNotice: "",
    packChatBusy: false, packChatRequestActive: false, packIntakeRequestActive: false,
    packLibraryChatState: null as unknown,
    packLibraryChatLoadGeneration: 0,
    rendererErrorText,
    shouldAdoptActivePackChatRequest,
    packChatState: null as any, packChatDraftSaveTimer: null, packChatDraftSaveOperation: null,
    packChatDraftGeneration: 0, packChatComposerTarget: "library", packReturnComposer: null, packChatNotice: "",
    packChatWorkspaceSnapshot: null as typeof snapshot | null,
    packConversation: {
      state: { packId: null as string | null, selected: null, replyToTask: false, loading: false, error: null },
      setPackId(packId: string | null) { this.state.packId = packId; },
      refresh: async () => {},
      inspect: async () => {},
      send: async () => {},
    },
    packIntakeState: null as IntakeState | null, packIntakeReview: null,
    packIntakeStartPromise: null,
    packIntakeContinuation: null,
    packLandingChatDraft: "",
    packChatActivityState: null,
    packChatActivityWidget: null,
    finalizePackChatActivity,
    packChatWorkspaceId: "", packChatReview: null as unknown,
    modelChoices: [],
    chatLiveCard,
    localVoiceController: null,
    usedPackChatA2UIActions: new Set<string>(),
    composePackAnswerDraft,
    packChatWorkspaceBinding: () => ({
      workspaceId: owner.workspaceId,
      expectedWorkspaceRevision: owner.revision,
      requestId: null,
      candidateId: null,
      expectedCandidateRevision: null,
      candidateHash: null,
      browserEpoch: null,
    }),
    renderA2UISurface: (_root: string, _components: unknown, options: typeof a2uiOptions) => {
      a2uiOptions = options;
      return new FakeElement("A2UI");
    },
    chatMessageInput: { value: "", focus() {} },
    composerValueBeforeInput: "",
    resizeChatComposer: () => {},
    queuePackChatDraftSave: () => {},
    m1dBrowserPaneOpen: false, m1dBrowserNotice: "",
    canvasPanelCollapsed: false,
    m1dReferenceBrowserState: null as typeof state | null,
    m1dBrowserOpening: null as Promise<void> | null,
    m1dBrowserCleanup: {
      get size() { return cleanup.size; },
      remember: (id: string) => cleanup.add(id),
      activate: (id: string) => cleanup.delete(id),
      complete: (id: string) => cleanup.delete(id)
    },
    m1dBrowserCleanupRestoring: false, m1dBrowserCleanupRestoreError: null,
    m1dBrowserOperationPending: false,
    m1dBrowserTabActive: false,
    canvasTabSelectionSequence: 0,
    m1dBrowserAgentState: { browserId: null, sharing: false, error: null },
    m1dOpeningClosePending: new Set<string>(), m1dDialogs: { busy: false },
    m1dAddressValue: "",
    updateM1dCleanupButton: () => {}, clearM1dPageData: () => {}, navigationNotice: () => null,
    render: () => {}, closeM1dReferenceBrowser: async () => {},
    setPackWorkspaceNotice: () => {},
    disposePackCreator: null, packCreatorHost: null, packEditorPanel: null,
    packReferencePanel: null, packTabs: [],
    packAddress: "https://example.test/", packBusy: false, packOperation: null,
    flushPackChatDraft: async () => {},
    liveAgentBrowserId: () => null,
    cancelVoiceBeforeComposerSwitch: () => true,
    document: {
      createElement: () => new FakeElement(),
      getElementById: () => null,
    },
    textElement: (_tag: string, text: string) => new FakeElement(text),
    makeSection: (name: string) => new FakeElement(name),
    inputField: () => new FakeElement("address"),
    labelFor: (_label: string, input: FakeElement) => input,
    button: (label: string, action: () => unknown) => new FakeElement(label, action),
    run: async (action: () => unknown) => action(),
    renderChatPanel: () => {},
    refreshCopilotUsage: () => {},
    getPackBrowserMessageError: () => null,
    startPackChatActivityTracking: () => {},
    stopPackChatActivityTracking: () => {},
    chatRequestStatus: { textContent: "" },
    clearPackChatActivityState: () => {},
  };
  const actions = runInNewContext(`${code}; ({updatePackWorkspace, openPackReference, openPackCreatorReference, closePackWorkspace, renderPackReferencePanel, renderPackChatLiveCard, renderPackChatChangeSet, renderPackChatA2UISurface, handleWindowCloseRequest})`, context) as {
    updatePackWorkspace(value: typeof snapshot | null): Promise<void>;
    openPackReference(referenceId: string): Promise<void>;
    openPackCreatorReference(referenceId: string): Promise<void>;
    closePackWorkspace(appExit?: boolean): Promise<boolean>;
    handleWindowCloseRequest(): Promise<void>;
    renderPackReferencePanel(page: FakeElement): void;
    renderPackChatLiveCard(): void;
    renderPackChatChangeSet(changeSet: Record<string, unknown>): FakeElement;
    renderPackChatA2UISurface(surface: {
      binding: unknown;
      requestId: string;
      surfaceId: string;
      root: string;
      components: Array<unknown>;
    }): FakeElement;
  };
  return {
    owner, snapshot, state, api, context, actions, closed, closedIconBindings,
    cleanup, ownedRequests, chatLiveCard,
    get a2uiOptions() { return a2uiOptions; },
  };
}

test("saved Pack references open in the shared browser without leaving the editor view", async () => {
  const h = harness();
  const referenceId = await h.api.packWorkspace.addReference("https://example.test/saved", h.owner);
  h.context.packReferences = [{ referenceId, url: "https://example.test/saved" }];
  let observedOwner: typeof h.owner | undefined;
  h.api.packWorkspace.openReference = async (_reference, owner) => {
    observedOwner = owner;
    return h.state;
  };
  await h.actions.updatePackWorkspace(h.snapshot);
  const panel = new FakeElement();
  h.actions.renderPackReferencePanel(panel);
  await panel.find("Add reference in Pack Chat")?.action?.();
  assert.match(h.context.packChatNotice, /Paste the reference URL in Pack Chat/u);
  assert.equal(h.context.packReferences.length, 1);
  h.actions.renderPackReferencePanel(panel);
  panel.find("Open in browser")?.action?.();
  await h.context.packOperation;
  assert.equal(observedOwner, h.owner);
  assert.deepEqual(JSON.parse(JSON.stringify(h.ownedRequests)), [{
    kind: "pack",
    expectedRevision: h.owner.revision,
    expectedOwnerGeneration: h.owner.ownerGeneration
  }]);
  assert.equal(h.context.packView, "references");
  assert.equal(h.context.m1dBrowserPaneOpen, true);
  assert.equal(h.context.m1dReferenceBrowserState?.browserId, "browser");
  assert.equal(h.cleanup.size, 0);
  h.actions.renderPackReferencePanel(panel);
  assert.equal(panel.findId("m1d-reference-browser-viewport"), undefined);
});

test("Pack address submission opens and navigates the owned browser", async () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "submitM1dBrowserAddress");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const context = {
    m1dReferenceBrowserState: null as { kind: string } | null,
    m1dBrowserOperationPending: false,
    normalizeBrowserAddress: (value: string) => value ? "https://example.com/" : null,
    openSharedBrowser: async () => {
      context.m1dReferenceBrowserState = { kind: "ready" };
    },
    navigateM1dReferenceBrowser: async (_value: string) => {},
  };
  const submit = runInNewContext(`${code}; submitM1dBrowserAddress`, context) as
    (value: string) => Promise<void>;
  let navigated = "";
  context.navigateM1dReferenceBrowser = async (value: string) => { navigated = value; };

  await submit("example.com");

  assert.equal(context.m1dReferenceBrowserState?.kind, "ready");
  assert.equal(navigated, "example.com");
});

test("New Pack intake opens the browser with sharing off by default", async () => {
  const h = harness();
  const intake = { intakeId: "intake-open", revision: 4, draft: "" };
  h.context.packIntakeState = intake;
  h.context.packChatWorkspaceSnapshot = null;
  h.context.packOwner = null;
  h.api.referenceBrowser.packOwner = async () => ({
    kind: "pack-intake", intakeId: intake.intakeId, revision: intake.revision, ownerGeneration: 11,
  });
  h.api.referenceBrowser.openOwned = async (request: unknown) => {
    h.ownedRequests.push(request);
    return { ...h.state, ownerGeneration: 11 };
  };
  h.api.referenceBrowser.stateV3 = async () => ({ ...h.state, ownerGeneration: 11 });
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const declaration = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true)
    .statements.find((item) => ts.isFunctionDeclaration(item) && item.name?.text === "openSharedBrowser");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const open = runInNewContext(`${code}; openSharedBrowser`, h.context) as () => Promise<void>;
  await open();
  assert.deepEqual(JSON.parse(JSON.stringify(h.ownedRequests)), [{
    kind: "pack-intake", expectedRevision: intake.revision, expectedOwnerGeneration: 11,
  }]);
});

test("library browser opens without creating a Pack intake", async () => {
  const h = harness();
  h.context.packIntakeState = null;
  h.context.packChatWorkspaceSnapshot = null;
  h.context.packLibraryChatState = { schemaVersion: 1, revision: 0, draft: "", messages: [] };
  h.api.referenceBrowser.packOwner = async () => ({
    kind: "pack-library", revision: 0, ownerGeneration: 11,
  });
  h.api.referenceBrowser.openOwned = async (request: unknown) => {
    h.ownedRequests.push(request);
    return { ...h.state, ownerGeneration: 11 };
  };
  h.api.referenceBrowser.stateV3 = async () => ({ ...h.state, ownerGeneration: 11 });
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const declaration = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true)
    .statements.find((item) => ts.isFunctionDeclaration(item) && item.name?.text === "openSharedBrowser");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const open = runInNewContext(`${code}; openSharedBrowser`, h.context) as () => Promise<void>;
  await open();
  assert.deepEqual(JSON.parse(JSON.stringify(h.ownedRequests)), [{
    kind: "pack-library", expectedRevision: 0, expectedOwnerGeneration: 11,
  }]);
  assert.equal(h.context.packIntakeState, null);
});
test("shared Pack browser uses the current workspace owner while the renderer catch-up is pending", async () => {
  const h = harness();
  h.context.packChatWorkspaceSnapshot = h.snapshot;
  h.context.packOwner = null;
  h.api.referenceBrowser.packOwner = async () => ({
    ...h.owner,
    kind: "pack-workspace" as const,
  });
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "openSharedBrowser");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const open = runInNewContext(`${code}; openSharedBrowser`, h.context) as () => Promise<void>;

  await open();

  assert.equal(h.context.m1dReferenceBrowserState?.browserId, "browser");
  assert.deepEqual(h.context.packOwner, {
    ...h.owner,
    kind: "pack-workspace",
  });
  assert.equal(h.closed.length, 0);
});

test("shared Pack browser retries cleanup pending from the closed owner tab", async () => {
  const h = harness();
  const intake = { intakeId: "intake-reopen", revision: 2, draft: "" };
  h.context.packIntakeState = intake;
  h.context.packOwner = null;
  h.api.referenceBrowser.packOwner = async () => ({
    kind: "pack-intake",
    intakeId: intake.intakeId,
    revision: intake.revision,
    ownerGeneration: 11,
  });
  h.api.referenceBrowser.openOwned = async (request: unknown): Promise<
    { kind: string; browserId: string; ownerGeneration: number }
  > => {
    h.ownedRequests.push(request);
    return h.ownedRequests.length === 1
      ? { kind: "cleanup-pending", browserId: "closed-browser", ownerGeneration: 11 }
      : { ...h.state, ownerGeneration: 11 };
  };
  h.api.referenceBrowser.stateV3 = async () => ({ ...h.state, ownerGeneration: 11 });
  const retryIds: string[] = [];
  Object.assign(h.api.referenceBrowser, {
    retryCleanup: async (browserId: string) => {
      retryIds.push(browserId);
      return { kind: "closed" as const };
    },
  });
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "openSharedBrowser");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const open = runInNewContext(`${code}; openSharedBrowser`, h.context) as () => Promise<void>;

  await open();

  assert.deepEqual(retryIds, ["closed-browser"]);
  assert.equal(h.ownedRequests.length, 2);
  assert.equal(h.context.m1dReferenceBrowserState?.browserId, "browser");
  assert.equal(h.cleanup.size, 0);
});

test("shared Pack browser refreshes a stale intake revision before reopening", async () => {
  const h = harness();
  const stale = { intakeId: "intake-refresh", revision: 2, draft: "" };
  const current = { ...stale, revision: 3 };
  h.context.packIntakeState = stale;
  h.context.packOwner = null;
  h.api.referenceBrowser.packOwner = async () => ({
    kind: "pack-intake",
    intakeId: current.intakeId,
    revision: current.revision,
    ownerGeneration: 11,
  });
  h.api.referenceBrowser.openOwned = async (request: unknown) => {
    h.ownedRequests.push(request);
    return { ...h.state, ownerGeneration: 11 };
  };
  h.api.referenceBrowser.stateV3 = async () => ({ ...h.state, ownerGeneration: 11 });
  Object.assign(h.api, { getPackIntake: async () => current });
  Object.assign(h.context, { disposePackCreator: { refresh: () => {} } });
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "openSharedBrowser");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const open = runInNewContext(`${code}; openSharedBrowser`, h.context) as () => Promise<void>;

  await open();

  assert.deepEqual(JSON.parse(JSON.stringify(h.ownedRequests)), [{
    kind: "pack-intake",
    expectedRevision: 3,
    expectedOwnerGeneration: 11,
  }]);
  assert.equal(h.context.packIntakeState, current);
});

test("shared Pack browser refreshes an intake owner that changes during open", async () => {
  const h = harness();
  const stale = { intakeId: "intake-race", revision: 2, draft: "" };
  const current = { ...stale, revision: 3 };
  h.context.packIntakeState = stale;
  h.context.packOwner = null;
  let ownerCalls = 0;
  h.api.referenceBrowser.packOwner = async () => {
    ownerCalls += 1;
    const revision = ownerCalls === 1 ? stale.revision : current.revision;
    return {
      kind: "pack-intake",
      intakeId: stale.intakeId,
      revision,
      ownerGeneration: revision === stale.revision ? 11 : 12,
    };
  };
  h.api.referenceBrowser.openOwned = async (request: unknown) => {
    h.ownedRequests.push(request);
    if (h.ownedRequests.length === 1) throw new Error("The Pack workspace owner changed.");
    return { ...h.state, ownerGeneration: 12 };
  };
  h.api.referenceBrowser.stateV3 = async () => ({ ...h.state, ownerGeneration: 12 });
  Object.assign(h.api, { getPackIntake: async () => current });
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "openSharedBrowser");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const open = runInNewContext(`${code}; openSharedBrowser`, h.context) as () => Promise<void>;

  await open();

  assert.equal(h.ownedRequests.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(h.ownedRequests[1])), {
    kind: "pack-intake",
    expectedRevision: 3,
    expectedOwnerGeneration: 12,
  });
  assert.equal(h.context.packIntakeState, current);
});

test("unbound Pack controls keep the draft and create one provisional intake owner", async () => {
  const parsed = ts.createSourceFile("index.ts", readFileSync("src/renderer/index.ts", "utf8"),
    ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "ensurePackIntake");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const calls: string[] = [];
  let opens = 0;
  const context = {
    packScreen: true,
    packChatWorkspaceSnapshot: null,
    packIntakeState: null as { intakeId: string; revision: number; draft: string } | null,
    packIntakeStartPromise: null,
    copilotReady: true,
    packChatNotice: "",
    packIntakeReview: null,
    packLandingChatDraft: "",
    chatMessageInput: { value: "Create an icon Pack from the shared page." },
    composerValueBeforeInput: "",
    window: { demoCreator: {
      startPackIntake: async () => {
        calls.push("start");
        return { intakeId: "intake-provisional", revision: 0, draft: "" };
      },
      savePackIntakeDraft: async (_id: string, draft: string) => {
        calls.push(`draft:${draft}`);
        return { intakeId: "intake-provisional", revision: 1, draft };
      },
    } },
    newId: () => "provisional-id",
    disposePackCreator: { openIntake: () => { opens += 1; } },
    render: () => {},
    renderChatPanel: () => {},
  };
  const ensure = runInNewContext(`${code}; ensurePackIntake`, context) as
    () => Promise<typeof context.packIntakeState>;

  const [first, second] = await Promise.all([ensure(), ensure()]);

  assert.equal(first, second);
  assert.deepEqual(calls, [
    "start",
    "draft:Create an icon Pack from the shared page.",
  ]);
  assert.equal(opens, 1);
  assert.equal(context.packIntakeState?.intakeId, "intake-provisional");
  assert.equal(context.packIntakeState?.draft, "Create an icon Pack from the shared page.");
  assert.equal(context.chatMessageInput.value, context.packIntakeState?.draft);
});

test("Pack intake starter replaces a different provisional intake kind", async () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  assert.match(source,
    /onStartPackIntake: async \(kind = "components"\)[\s\S]*?packIntakeState\.kind === kind/u);
  assert.match(source,
    /onStartPackIntake: async \(kind = "components"\)[\s\S]*?cancelPackIntake\(packIntakeState\.intakeId\)/u);
});

test("unbound Pack Chat exposes an editable, sendable composer", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "renderPackChatControls");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const elements = new Map<string, FakeElement>();
  const element = (id: string) => {
    const item = elements.get(id) ?? new FakeElement();
    item.id = id;
    elements.set(id, item);
    return item;
  };
  const sendUpdates: Array<{
    disabled?: boolean;
    icon?: string;
    ariaLabel?: string;
    tooltip?: string;
  }> = [];
  const input = Object.assign(new FakeElement(), {
    value: "Create an icon Pack from this page.",
    disabled: true,
  });
  const context = {
    packIntakeState: null as { intakeId: string; revision: number; draft: string } | null,
    packChatWorkspaceSnapshot: null as { workspaceId: string; revision: number } | null,
    packChatState: null as { workspaceId: string; draft: string } | null,
    packLibraryChatState: null,
    packLibraryChatRequestActive: false,
    packBrowserAllSitesEnabled: false,
    packLandingChatDraft: input.value,
    packIntakeRequestActive: false,
    packChatRequestActive: false,
    packChatAdmissionPending: false,
    packChatBusy: false,
    copilotReady: true,
    selectedModelId: "model-live",
    localVoiceController: null,
    chatMessageInput: input,
    composerValueBeforeInput: "",
    chatModeSelect: { disabled: true },
    chatContextSummary: element("chat-context-summary"),
    chatContextButton: element("chat-context-button"),
    chatContextMenu: element("chat-context-menu"),
    chatImageTiles: element("chat-image-tiles"),
    chatStateStatus: element("chat-state-status"),
    chatPreview: element("chat-preview"),
    chatRequestStatus: element("chat-request-status"),
    retryChatStateButton: element("retry-chat-state"),
    chatMentionTokensContainer: element("chat-mention-tokens"),
    chatStopButton: element("chat-stop"),
    chatStopButtonHost: element("chat-stop-host"),
    markComposerDraftChange: () => {},
    resizeChatComposer: () => {},
    getPackBrowserMentionError: () => null,
    getPackBrowserMessageError: () => null,
    renderChatMentionPicker: () => {},
    renderMentionTokens: () => {},
    getMentionOptions: () => [],
    updateFluentButton: (target: FakeElement, value: typeof sendUpdates[number]) => {
      target.disabled = Boolean(value.disabled);
      if (target.id === "chat-send") sendUpdates.push(value);
    },
    mustGet: (selector: string) => element(selector.slice(1)),
    chatBusy: false,
    packChoiceResolutionInFlight: false,
    parsePackSlashCommand,
  };
  const render = runInNewContext(`${code}; renderPackChatControls`, context) as () => void;

  render();

  assert.equal(input.disabled, false);
  assert.equal(input.value, "Create an icon Pack from this page.");
  assert.equal(element("chat-send").disabled, false);
  assert.equal(sendUpdates.at(-1)?.tooltip, "Send this message");

  context.packIntakeState = { intakeId: "intake", revision: 1, draft: input.value };
  context.packIntakeRequestActive = true;
  context.packChatBusy = false;
  render();
  assert.deepEqual(
    {
      disabled: element("chat-send").disabled,
      icon: sendUpdates.at(-1)?.icon,
      ariaLabel: sendUpdates.at(-1)?.ariaLabel,
    },
    { disabled: false, icon: "stop", ariaLabel: "Stop response" },
  );
  assert.equal(element("chat-stop-host").hidden, true);

  context.packIntakeState = null;
  context.packIntakeRequestActive = false;
  context.packChatWorkspaceSnapshot = { workspaceId: "workspace", revision: 1 };
  context.packChatState = { workspaceId: "workspace", draft: input.value };
  context.packChatRequestActive = true;
  render();
  assert.deepEqual(
    {
      disabled: element("chat-send").disabled,
      icon: sendUpdates.at(-1)?.icon,
      ariaLabel: sendUpdates.at(-1)?.ariaLabel,
    },
    { disabled: false, icon: "send", ariaLabel: "Send steering message" },
  );
  assert.equal(element("chat-stop-host").hidden, false);
});

test("sending from Packs Chat uses library conversation before admission", async () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "sendCurrentChatRequest");
  assert.ok(declaration);
  const javascript = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  let librarySends = 0;
  const context = {
    localVoiceController: null,
    packScreen: true,
    packIntakeState: null as { intakeId: string } | null,
    packChatWorkspaceSnapshot: null,
    packIntakeRequestActive: false,
    packChatRequestActive: false,
    packLibraryChatRequestActive: false,
    chatMessageInput: { value: "Create an icon Pack from the shared tab." },
    ensurePackIntake: async () => { throw new Error("library Send created an intake"); },
    preparePackIntakeMessage: async () => { throw new Error("library Send used intake"); },
    preparePackChatMessage: async () => { throw new Error("The unbound request used workspace Chat."); },
    preparePackLibraryChatMessage: async () => { librarySends += 1; },
    stopPackIntakeRequest: async () => {},
    stopPackChatRequest: async () => {},
    isClearChatCommand: () => false,
    isHomeDestination: () => false,
  };
  const send = runInNewContext(`${javascript}; sendCurrentChatRequest`, context) as () => Promise<void>;

  await send();

  assert.equal(librarySends, 1);
  assert.equal(context.packIntakeState, null);
});

test("Pack browser sharing controls are enabled for a ready owned page", async () => {
  const source = readFileSync("src/renderer/browser-canvas.ts", "utf8");
  const parsed = ts.createSourceFile("browser-canvas.ts", source, ts.ScriptTarget.Latest, true);
  const names = [
    "browserAgentIsDriving",
    "browserAgentActionStatus",
    "systemOneDriverIndicatorState",
    "createViewportMenu",
    "appendBrowserCanvasControls",
  ];
  const code = ts.transpileModule(names.map((name) => {
    const declaration = parsed.statements.find((item) =>
      ts.isFunctionDeclaration(item) && item.name?.text === name);
    assert.ok(declaration);
    return declaration.getText();
  }).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const sharedState = {
    browserId: "browser",
    sharing: false,
    error: null,
  };
  const buttons = new Map<string, { disabled: boolean; attributes: Map<string, string> }>();
  class Element {
    children: Element[] = [];
    hidden = false;
    className = "";
    disabled = false;
    textContent = "";
    id = "";
    attributes = new Map<string, string>();
    append(...children: Element[]) { this.children.push(...children); }
    prepend(...children: Element[]) { this.children.unshift(...children); }
    setAttribute(name: string, value: string) { this.attributes.set(name, value); }
    addEventListener() {}
    querySelector(_selector: string): Element | null { return null; }
  }
  const button = (_label: string, _action: () => unknown, options: { disabled?: boolean } = {}) => {
    const item = new Element();
    item.disabled = Boolean(options.disabled);
    return item;
  };
  const browserState = {
    kind: "ready",
    browserId: "browser",
    navigationStatus: "loaded",
    controlState: "app",
    visible: true,
    overlayHidden: false,
  };
  const panel = new Element();
  const toolbar = new Element();
  const dependencies = {
    iconButton: (label: string, _icon: string, _action: () => unknown, disabled: boolean, id?: string) => {
      const item = new Element();
      item.disabled = disabled;
      item.id = id ?? label;
      buttons.set(item.id, item);
      return item;
    },
    button,
    textElement: (_tag: string, text: string) => Object.assign(new Element(), { textContent: text }),
    fluentIcon: () => new Element(),
    errorText: (value: string) => value,
    emptyState: () => new Element(),
  };
  const context = {
    browserDriverStatusText,
    systemOneDriverIndicatorState,
    document: {
      createElement: () => new Element(),
      querySelector: () => null,
    },
    HTMLElement: Element,
    HTMLButtonElement: Element,
    exports: {},
  };
  const append = runInNewContext(`${code}; appendBrowserCanvasControls`, context) as
    (panel: Element, toolbar: Element, props: Record<string, unknown>) => void;
  append(panel, toolbar, {
    state: browserState,
    agentState: sharedState,
    operationPending: false,
    packShareEligible: true,
    activeTurn: true,
    dependencies,
    viewportPresets: [
      { id: "desktop-1440", label: "Desktop 1440 × 900", width: 1440, height: 900 }
    ],
    onStopSharing: async () => {},
    onShare: async () => {},
    onHandoff: async () => {},
    onClosePopup: async () => {},
    onCloseBrowser: async () => {},
    onShowAccessInformation: async () => {},
    onSelectViewport: async () => {},
  });

  const share = buttons.get("m1d-browser-share");
  assert.equal(share?.disabled, false);
  assert.equal(share?.attributes.get("aria-pressed"), "false");
  assert.doesNotMatch(panel.textContent, /not available in Pack mode/u);
});

test("Pack Chat A2UI actions reject stale surfaces and ignore replayed choices", () => {
  const h = harness();
  const binding = h.context.packChatWorkspaceBinding();
  h.context.packChatWorkspaceSnapshot = h.snapshot;
  h.context.packChatState = {
    workspaceId: h.owner.workspaceId,
    messages: [{
      role: "assistant",
      requestId: "request-a2ui",
      a2uiSurface: { surfaceId: "surface-a2ui" },
    }],
  };
  const surface = {
    binding,
    requestId: "request-a2ui",
    surfaceId: "surface-a2ui",
    root: "root",
    components: [
      {
        id: "answer",
        component: "Button",
        child: "label",
        action: { functionCall: { "@call": "answerQuestion", args: {} } },
      },
      { id: "label", component: "Text", text: "Use the overview surface" },
    ],
  };
  h.actions.renderPackChatA2UISurface(surface);
  const sentAnswers: string[] = [];
  Object.assign(h.context, {
    preparePackChatMessage: async (draft: string) => { sentAnswers.push(draft); },
  });
  const action = h.a2uiOptions!;
  assert.equal(action.isActionCurrent!("answerQuestion", "answer"), true);
  action.onAction!("answerQuestion", "answer");
  assert.equal(h.context.chatMessageInput.value, "Use the overview surface");
  assert.equal(action.isActionCurrent!("answerQuestion", "answer"), false);
  action.onAction!("answerQuestion", "answer");
  assert.equal(h.context.chatMessageInput.value, "Use the overview surface");
  assert.deepEqual(sentAnswers, ["Use the overview surface"]);

  h.context.usedPackChatA2UIActions.clear();
  h.context.packChatState.messages.push({
    role: "user",
    requestId: "freeform-answer",
  });
  h.actions.renderPackChatA2UISurface(surface);
  const answeredAction = h.a2uiOptions!;
  assert.equal(answeredAction.isActionCurrent!("answerQuestion", "answer"), false);

  h.context.packChatState.messages.push({
    role: "assistant",
    requestId: "newer-request",
    a2uiSurface: { surfaceId: "newer-surface" },
  });
  h.actions.renderPackChatA2UISurface(surface);
  const staleAction = h.a2uiOptions!;
  assert.equal(staleAction.isActionCurrent!("answerQuestion", "answer"), false);
  staleAction.onAction!("answerQuestion", "answer");
  assert.equal(h.context.chatMessageInput.value, "Use the overview surface");
});

test("stale Pack approvals stay visible without active actions", () => {
  const h = harness();
  h.context.packChatWorkspaceSnapshot = h.snapshot;
  const current = h.context.packChatWorkspaceBinding();
  h.context.packChatState = {
    workspaceId: h.owner.workspaceId,
    messages: [{ role: "user", requestId: "old-request" }],
  };
  const stale = h.actions.renderPackChatChangeSet({
    changeSetId: "old-change",
    requestId: "old-request",
    binding: { ...current, workspaceId: "workspace-earlier" },
    summary: "Use the earlier source.",
    change: { kind: "set-source-label", sourceLabel: "Earlier source" },
    changeHash: "a".repeat(64),
    contentHash: "a".repeat(64),
    status: "proposed",
  });
  assert.match(stale.textContent, /out of date/u);
  assert.equal(stale.find("Accept change"), undefined);
  assert.equal(stale.find("Reject change"), undefined);
  assert.ok(stale.find("Retry in Chat"));
  assert.match(stale.className, /chat-proposal-summary-stale/u);

  for (const contentHash of [undefined, "d".repeat(64)]) {
    const unmatched = h.actions.renderPackChatChangeSet({
      changeSetId: "unmatched-change",
      requestId: "old-request",
      binding: current,
      summary: "Use the earlier value.",
      change: { kind: "set-source-label", sourceLabel: "Earlier value" },
      changeHash: "c".repeat(64),
      ...(contentHash ? { contentHash } : {}),
      status: "proposed",
    });
    assert.equal(unmatched.find("Accept change"), undefined);
    assert.ok(unmatched.find("Retry in Chat"));
    assert.match(unmatched.textContent, /out of date/u);
  }

  const active = h.actions.renderPackChatChangeSet({
    changeSetId: "current-change",
    requestId: "current-request",
    binding: current,
    summary: "Use the current source.",
    change: { kind: "set-source-label", sourceLabel: "Current source" },
    changeHash: "b".repeat(64),
    contentHash: "b".repeat(64),
    status: "proposed",
  });
  assert.ok(active.find("Accept change"));
  assert.ok(active.find("Reject change"));
  assert.equal(active.find("Retry in Chat"), undefined);
});

test("inventory proposals say discovered before the author approves", () => {
  const h = harness();
  h.context.packChatWorkspaceSnapshot = h.snapshot;
  const binding = h.context.packChatWorkspaceBinding();
  h.context.packChatState = {
    workspaceId: h.owner.workspaceId,
    messages: [{ role: "user", requestId: "request-inventory" }],
  };
  const card = h.actions.renderPackChatChangeSet({
    changeSetId: "change-inventory",
    requestId: "request-inventory",
    binding,
    summary: "Acquire the discovered icon inventory.",
    change: {
      kind: "acquire-browser-inventory",
      sourceLabel: "Shared page originals",
      pageUrl: "https://example.test/icons",
      inventoryHash: "a".repeat(64),
      expectedCount: 24,
    },
    changeHash: "b".repeat(64),
    status: "proposed",
  });
  assert.match(card.textContent, /Acquire all 24 discovered icons/u);
  assert.doesNotMatch(card.textContent, /24 approved icons/u);
});

test("Pack Chat renders a request proposal once on the assistant response", () => {
  const parsed = ts.createSourceFile("index.ts", readFileSync("src/renderer/index.ts", "utf8"),
    ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "renderPackChatHistory");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const chatHistory = new FakeElement();
  const snapshot = { workspaceId: "workspace", revision: 1 };
  let cards = 0;
  const context = {
    chatHistory,
    isActivityWidgetMounted: (widget: { host: { isConnected: boolean }; isMounted?(): boolean }) =>
      widget.isMounted?.() ?? widget.host.isConnected,
    packChatRequestActive: false,
    packIntakeRequestActive: false,
    packChatRequestId: null,
    packIntakeRequestId: null,
    packChatBusy: false,
    packChatWorkspaceSnapshot: snapshot,
    packIntakeState: null,
    packChatState: {
      workspaceId: snapshot.workspaceId,
      draft: "",
      messages: [
        { role: "user", status: "complete", text: "Use Azure icons", requestId: "request-one" },
        { role: "assistant", status: "complete", text: "Review the update.", requestId: "request-one" },
      ],
      changeSets: [{
        requestId: "request-one",
        changeSetId: "change-one",
        status: "proposed",
      }],
    },
    packChatActivityState: null,
    packChatActivityWidget: null,
    document: {
      createElement: () => new FakeElement(),
      get activeElement() { return FakeElement.activeElement; },
    },
    chatRequestStatus: { textContent: "" },
    textElement: (_tag: string, text: string) => new FakeElement(text),
    fluentIcon: (_name: string, className: string) => Object.assign(new FakeElement(), { className }),
    fluentChatProgress: (text: string) => new FakeElement(text),
    renderChatMarkdown: (text: string) => new FakeElement(text),
    emptyState: (_icon: string, title: string) => new FakeElement(title),
    renderPackChatA2UISurface: () => new FakeElement(),
    renderPackIntakeA2UISurface: () => new FakeElement(),
    renderInlineBrowserOriginApprovals: () => [],
    renderPackChatChangeSet: () => {
      cards += 1;
      return new FakeElement("proposal");
    },
    button: (label: string) => new FakeElement(label),
    run: (action: () => unknown) => action(),
    preparePackChatMessage: () => {},
    preparePackIntakeMessage: () => {},
    window: { demoCreator: { openExternalLink: async () => {} } },
  };
  const render = runInNewContext(`${code}; renderPackChatHistory`, context) as
    (previousScrollTop: number, scrollToEnd: boolean) => void;
  render(0, true);
  assert.equal(cards, 1);
  assert.equal(chatHistory.children[0]?.find("proposal"), undefined);
  assert.ok(chatHistory.children[1]?.find("proposal"));
});

test("Pack Chat renders resolved origin approval after its user message", () => {
  const parsed = ts.createSourceFile("index.ts", readFileSync("src/renderer/index.ts", "utf8"),
    ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "renderPackChatHistory");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const chatHistory = new FakeElement();
  const approval = new FakeElement("Approved for this Pack");
  const context = {
    chatHistory,
    packChatRequestActive: false,
    packIntakeRequestActive: false,
    packChatRequestId: null,
    packIntakeRequestId: null,
    packChatBusy: false,
    packChatWorkspaceSnapshot: { workspaceId: "workspace", revision: 1 },
    packIntakeState: null,
    packChatState: {
      workspaceId: "workspace",
      draft: "",
      messages: [
        { role: "user", status: "complete", text: "Build this icon Pack", requestId: "request-one" },
        { role: "assistant", status: "complete", text: "I found the icons.", requestId: "request-one" },
      ],
      changeSets: [],
    },
    packChatActivityState: null,
    packChatActivityWidget: null,
    document: {
      createElement: () => new FakeElement(),
      get activeElement() { return FakeElement.activeElement; },
    },
    textElement: (_tag: string, text: string) => new FakeElement(text),
    fluentIcon: (_name: string, className: string) => Object.assign(new FakeElement(), { className }),
    fluentChatProgress: (text: string) => new FakeElement(text),
    renderChatMarkdown: (text: string) => new FakeElement(text),
    emptyState: () => new FakeElement(),
    renderPackChatA2UISurface: () => new FakeElement(),
    renderPackIntakeA2UISurface: () => new FakeElement(),
    renderInlineBrowserOriginApprovals: () => [{ node: approval, requestedAt: Number.NaN, pending: false }],
    renderPackChatChangeSet: () => new FakeElement(),
    button: () => new FakeElement(),
    run: (action: () => unknown) => action(),
    preparePackChatMessage() {},
    preparePackIntakeMessage() {},
    window: { demoCreator: { openExternalLink: async () => {} } },
  };
  const render = runInNewContext(`${code}; renderPackChatHistory`, context) as
    (previousScrollTop: number, scrollToEnd: boolean) => void;
  render(0, true);
  assert.equal(chatHistory.children[0]?.className, "chat-message chat-message-user");
  assert.equal(chatHistory.children[1], approval);
  assert.equal(chatHistory.children[2]?.className, "chat-message chat-message-assistant");
});

test("Pack Chat places pending origin approvals after transcript and activity", () => {
  const parsed = ts.createSourceFile("index.ts", readFileSync("src/renderer/index.ts", "utf8"),
    ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "renderPackChatHistory");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const chatHistory = new FakeElement();
  const olderPending = new FakeElement("Allow type on github.com?");
  const newerPending = new FakeElement("Allow type on codeload.github.com?");
  const activity = new FakeElement("Working");
  const context = {
    chatHistory,
    packChatRequestActive: true,
    packIntakeRequestActive: false,
    packChatRequestId: "request-two",
    packIntakeRequestId: null,
    packChatBusy: false,
    packChatWorkspaceSnapshot: { workspaceId: "workspace", revision: 1 },
    packIntakeState: null,
    packChatState: {
      workspaceId: "workspace",
      draft: "",
      messages: [
        { role: "user", status: "complete", text: "Browse the page", requestId: "request-one",
          createdAt: "2026-12-06T10:00:00.000Z" },
        { role: "assistant", status: "complete", text: "I opened the page.", requestId: "request-one",
          createdAt: "2026-12-06T10:01:00.000Z" },
        { role: "user", status: "sending", text: "Type into Search", requestId: "request-two",
          createdAt: "2026-12-06T10:02:00.000Z" },
      ],
      changeSets: [],
    },
    packChatActivityState: {
      requestId: "request-two",
      status: "running",
      lastSequence: 2,
      tools: [{ tool: "type" }],
      intent: "Type",
    },
    packChatActivityWidget: {
      requestId: "request-two",
      host: activity,
      update() {},
      isMounted: () => true,
    },
    packChatStreamNode: null,
    document: {
      createElement: () => new FakeElement(),
      get activeElement() { return FakeElement.activeElement; },
    },
    textElement: (_tag: string, text: string) => new FakeElement(text),
    fluentIcon: (_name: string, className: string) => Object.assign(new FakeElement(), { className }),
    fluentChatProgress: (text: string) => new FakeElement(text),
    renderChatMarkdown: (text: string) => new FakeElement(text),
    emptyState: () => new FakeElement(),
    renderPackChatA2UISurface: () => new FakeElement(),
    renderPackIntakeA2UISurface: () => new FakeElement(),
    renderInlineBrowserOriginApprovals: () => [
      { node: newerPending, requestedAt: Date.parse("2026-12-06T10:04:00.000Z"), pending: true },
      { node: olderPending, requestedAt: Date.parse("2026-12-06T10:03:00.000Z"), pending: true },
    ],
    renderPackChatChangeSet: () => new FakeElement(),
    button: () => new FakeElement(),
    run: (action: () => unknown) => action(),
    preparePackChatMessage() {},
    preparePackIntakeMessage() {},
    window: { demoCreator: { openExternalLink: async () => {} } },
  };
  const render = runInNewContext(`${code}; renderPackChatHistory`, context) as
    (previousScrollTop: number, scrollToEnd: boolean) => void;
  render(0, true);

  assert.deepEqual(
    chatHistory.children.map((child) =>
      child === olderPending ? "older pending"
        : child === newerPending ? "newer pending"
          : child === activity ? "activity"
            : child.className),
    [
      "chat-message chat-message-user",
      "chat-message chat-message-assistant",
      "chat-message chat-message-user",
      "chat-message chat-message-assistant chat-progress",
      "older pending",
      "newer pending",
    ],
  );
});

test("Pack Chat places each origin approval after the user message that started its run", () => {
  const parsed = ts.createSourceFile("index.ts", readFileSync("src/renderer/index.ts", "utf8"),
    ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "renderPackChatHistory");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const chatHistory = new FakeElement();
  const olderApproval = new FakeElement("Allow access to github.com?");
  const newerApproval = new FakeElement("Allow access to codeload.github.com?");
  const context = {
    chatHistory,
    packChatRequestActive: false,
    packIntakeRequestActive: false,
    packChatRequestId: null,
    packIntakeRequestId: null,
    packChatBusy: false,
    packChatWorkspaceSnapshot: { workspaceId: "workspace", revision: 1 },
    packIntakeState: null,
    packChatState: {
      workspaceId: "workspace",
      draft: "",
      messages: [
        { role: "user", status: "complete", text: "Create the Pack", requestId: "one",
          createdAt: "2026-12-06T10:00:00.000Z" },
        { role: "assistant", status: "complete", text: "Created.", requestId: "one",
          createdAt: "2026-12-06T10:05:00.000Z" },
        { role: "user", status: "complete", text: "Include the full icon library.", requestId: "two",
          createdAt: "2026-12-06T11:00:00.000Z" },
      ],
      changeSets: [],
    },
    packChatActivityState: null,
    packChatActivityWidget: null,
    document: {
      createElement: () => new FakeElement(),
      get activeElement() { return FakeElement.activeElement; },
    },
    textElement: (_tag: string, text: string) => new FakeElement(text),
    fluentIcon: (_name: string, className: string) => Object.assign(new FakeElement(), { className }),
    fluentChatProgress: (text: string) => new FakeElement(text),
    renderChatMarkdown: (text: string) => new FakeElement(text),
    emptyState: () => new FakeElement(),
    renderPackChatA2UISurface: () => new FakeElement(),
    renderPackIntakeA2UISurface: () => new FakeElement(),
    renderInlineBrowserOriginApprovals: () => [
      { node: olderApproval, requestedAt: Date.parse("2026-12-06T10:01:00.000Z"), pending: false },
      { node: newerApproval, requestedAt: Date.parse("2026-12-06T11:01:00.000Z"), pending: false },
    ],
    renderPackChatChangeSet: () => new FakeElement(),
    button: () => new FakeElement(),
    run: (action: () => unknown) => action(),
    preparePackChatMessage() {},
    preparePackIntakeMessage() {},
    window: { demoCreator: { openExternalLink: async () => {} } },
  };
  const render = runInNewContext(`${code}; renderPackChatHistory`, context) as
    (previousScrollTop: number, scrollToEnd: boolean) => void;
  render(0, true);
  assert.equal(chatHistory.children[0]?.className, "chat-message chat-message-user");
  assert.equal(chatHistory.children[1], olderApproval);
  assert.equal(chatHistory.children[2]?.className, "chat-message chat-message-assistant");
  assert.equal(chatHistory.children[3]?.className, "chat-message chat-message-user");
  assert.equal(chatHistory.children[4], newerApproval);
});

test("Pack Chat renders tool progress before oldest-first approvals for live and restored turns", () => {
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "renderPackChatHistory");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const olderApproval = new FakeElement("older approval");
  const newerApproval = new FakeElement("newer approval");
  const toolList = new FakeElement("tool list");
  const chatHistory = new FakeElement();
  const requestId = "request-one";
  const activity = {
    requestId,
    status: "running",
    lastSequence: 2,
    tools: [{ tool: "browse" }],
    intent: "Browse",
  };
  const context = {
    chatHistory,
    packChatRequestActive: true,
    packIntakeRequestActive: false,
    packChatRequestId: requestId,
    packIntakeRequestId: null,
    packChatBusy: false,
    packChatWorkspaceSnapshot: { workspaceId: "workspace", revision: 1 },
    packIntakeState: null,
    packChatState: {
      workspaceId: "workspace",
      draft: "",
      messages: [{
        role: "user",
        status: "sending",
        text: "Browse this site",
        requestId,
        createdAt: "2026-12-06T10:00:00.000Z",
      }],
      changeSets: [],
    },
    packChatActivityState: activity,
    packChatActivityWidget: {
      requestId,
      host: toolList,
      update() {},
      isMounted: () => true,
    },
    packChatStreamNode: null,
    document: {
      createElement: () => new FakeElement(),
      get activeElement() { return FakeElement.activeElement; },
    },
    textElement: (_tag: string, text: string) => new FakeElement(text),
    fluentIcon: (_name: string, className: string) => Object.assign(new FakeElement(), { className }),
    fluentChatProgress: (text: string) => new FakeElement(text),
    fluentPackChatActivity: () => ({
      host: toolList,
      update() {},
      isMounted: () => true,
    }),
    renderChatMarkdown: (text: string) => new FakeElement(text),
    emptyState: () => new FakeElement(),
    renderPackChatA2UISurface: () => new FakeElement(),
    renderPackIntakeA2UISurface: () => new FakeElement(),
    renderInlineBrowserOriginApprovals: () => [
      { node: newerApproval, requestedAt: Date.parse("2026-12-06T10:02:00.000Z") },
      { node: olderApproval, requestedAt: Date.parse("2026-12-06T10:01:00.000Z") },
    ],
    renderPackChatChangeSet: () => new FakeElement(),
    button: () => new FakeElement(),
    run: (action: () => unknown) => action(),
    preparePackChatMessage() {},
    preparePackIntakeMessage() {},
    window: { demoCreator: { openExternalLink: async () => {} } },
  };
  const render = runInNewContext(`${code}; renderPackChatHistory`, context) as
    (previousScrollTop: number, scrollToEnd: boolean) => void;
  const labels = () => chatHistory.children.map((child) =>
    child === toolList || child.find("tool list") ? "tool list"
      : child === olderApproval ? "older approval"
        : child === newerApproval ? "newer approval"
          : child.className);

  render(0, true);
  assert.deepEqual(labels(), [
    "chat-message chat-message-user",
    "tool list",
    "older approval",
    "newer approval",
  ]);

  context.packChatRequestActive = false;
  context.packChatRequestId = "";
  activity.status = "complete";
  context.packChatState.messages = [
    {
      ...context.packChatState.messages[0]!,
      status: "complete",
    },
    {
      role: "assistant",
      status: "complete",
      text: "Finished browsing.",
      requestId,
      createdAt: "2026-12-06T10:03:00.000Z",
    },
  ] as typeof context.packChatState.messages;
  render(0, true);
  assert.deepEqual(labels(), [
    "chat-message chat-message-user",
    "tool list",
    "older approval",
    "newer approval",
    "chat-message chat-message-assistant",
  ]);
});

test("Pack origin approvals are scoped to their intake and deduped by request id", () => {
  const selected = ["currentPackOriginApprovalScope", "queueInlineBrowserOriginApproval"].map((name) => {
    const declaration = parsed.statements.find((item) =>
      ts.isFunctionDeclaration(item) && item.name?.text === name);
    assert.ok(declaration, `Missing ${name}`);
    return declaration.getText();
  }).join("\n");
  const code = ts.transpileModule(selected, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const approvals = new Map<string, unknown>();
  const context = {
    packChatWorkspaceSnapshot: null,
    packIntakeState: { intakeId: "intake-current" },
    inlineBrowserOriginApprovals: approvals,
  };
  const queue = runInNewContext(
    `${code}; queueInlineBrowserOriginApproval`,
    context,
  ) as (request: {
    requestId: string;
    origin: string;
    ownerKind: "pack";
    packScopeKey: string;
  }) => "added" | "duplicate" | "stale";
  const request = {
    requestId: "approval-one",
    origin: "https://iconcloud.design",
    ownerKind: "pack" as const,
    packScopeKey: "intake:intake-current",
  };

  assert.equal(queue(request), "added");
  assert.equal(queue(request), "duplicate");
  assert.equal(approvals.size, 1);
  assert.equal(queue({
    ...request,
    requestId: "approval-old",
    packScopeKey: "intake:intake-previous",
  }), "stale");
  assert.equal(approvals.size, 1);
});

test("Pack Chat keeps value-bearing approval inline until the decision completes", () => {
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "renderInlineBrowserOriginApprovals");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const createdAt = "2026-12-06T10:00:00.000Z";
  const requestId = "approval-value-1";
  const decision = {
    id: `browser-approval:${requestId}`,
    sourceKind: "browser-approval",
    sourceId: requestId,
    owner: { id: "pack:workspace", kind: "pack", label: "Pack", routeKey: "pack:workspace" },
    question: "Allow type on Search?",
    reason: "Selected input redacted from the generic inbox.",
    actions: [],
    state: "pending",
    revision: 1,
    createdAt,
    updatedAt: createdAt,
    actionable: false,
  };
  const approval = {
    request: {
      requestId,
      origin: "https://example.com",
      ownerKind: "pack",
      packScopeKey: "pack:workspace",
      kind: "component-action",
      componentAction: {
        site: "https://example.com",
        controlLabel: "Search",
        action: "type",
        inputKind: "type",
        value: "private typed value",
        reason: "Fill the search field.",
      },
    },
    status: "pending",
    requestedAt: Date.parse("2026-12-06T10:05:00.000Z"),
  };
  let genericCards = 0;
  const context = {
    packChatWorkspaceSnapshot: { workspaceId: "workspace" },
    packIntakeState: null,
    directorDecisions: { decisions: [decision] },
    inlineBrowserOriginApprovals: new Map([[requestId, approval]]),
    currentPackOriginApprovalScope: () => "pack:workspace",
    syncPendingInlineBrowserOriginApprovals() {},
    directorDecisionActions: () => ({}),
    renderDirectorDecisionCard: () => {
      genericCards += 1;
      return new FakeElement("generic decision");
    },
    document: { createElement: () => new FakeElement() },
    textElement: (_tag: string, text: string) => new FakeElement(text),
    button: (label: string) => new FakeElement(label),
    URL,
  };
  const render = runInNewContext(
    `${code}; renderInlineBrowserOriginApprovals`,
    context,
  ) as () => Array<{ node: FakeElement; requestedAt: number }>;

  const pending = render();
  assert.equal(genericCards, 0);
  assert.equal(pending.length, 1);
  assert.ok(pending[0]!.node.find("Approve once"));
  assert.match(pending[0]!.node.textContent, /private typed value/u);
  assert.equal(pending[0]!.requestedAt, Date.parse(createdAt));

  decision.state = "answered";
  approval.status = "approved";
  const completed = render();
  assert.equal(genericCards, 1);
  assert.equal(completed.length, 1);
  assert.ok(completed[0]!.node.find("generic decision"));
  assert.equal(completed[0]!.requestedAt, Date.parse(createdAt));
});

test("inline Pack browser approval locks across rerenders and only its failed request re-enables", async () => {
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "renderInlineBrowserOriginApprovals");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const request = (requestId: string) => ({
    request: {
      requestId,
      origin: `https://${requestId}.example`,
      ownerKind: "pack",
      packScopeKey: "pack:workspace",
    },
    status: "pending",
    requestedAt: Date.now(),
  });
  const approvals = new Map([
    ["approval-a", request("approval-a")],
    ["approval-b", request("approval-b")],
  ]);
  let rejectFirst: ((error: Error) => void) | null = null;
  let calls = 0;
  let renders = 0;
  const context = {
    packChatWorkspaceSnapshot: { workspaceId: "workspace" },
    packIntakeState: null,
    directorDecisions: { decisions: [] },
    inlineBrowserOriginApprovals: approvals,
    pendingBrowserOriginApprovals: new Map(),
    packChatNotice: "",
    currentPackOriginApprovalScope: () => "pack:workspace",
    syncPendingInlineBrowserOriginApprovals() {},
    directorDecisionActions: () => ({}),
    renderDirectorDecisionCard: () => new FakeElement(),
    renderChatPanel: () => { renders += 1; },
    rendererErrorText: (error: Error) => error.message,
    window: {
      demoCreator: {
        browserAgent: {
          resolveOriginApproval(requestId: string) {
            calls += 1;
            if (requestId === "approval-a") {
              return new Promise<void>((_resolve, reject) => { rejectFirst = reject; });
            }
            return new Promise<void>(() => undefined);
          },
        },
      },
    },
    document: { createElement: () => new FakeElement() },
    textElement: (_tag: string, text: string) => new FakeElement(text),
    button: (label: string, action: () => void) => new FakeElement(label, action),
    URL,
  };
  const render = runInNewContext(
    `${code}; renderInlineBrowserOriginApprovals`,
    context,
  ) as () => Array<{ node: FakeElement }>;
  const cardA = render().find((card) =>
    card.node.dataset.originApproval === "approval-a")!.node;
  const allowA = cardA.find("Allow for this Pack")!;
  const denyA = cardA.find("Do not allow")!;
  allowA.click();
  allowA.click();
  assert.equal(calls, 1);
  assert.equal(allowA.disabled, true);
  assert.equal(denyA.disabled, true);

  const rerenderedA = render().find((card) =>
    card.node.dataset.originApproval === "approval-a")!.node;
  assert.equal(rerenderedA.find("Allow for this Pack")!.disabled, true);
  assert.equal(rerenderedA.find("Do not allow")!.disabled, true);
  const rerenderedB = render().find((card) =>
    card.node.dataset.originApproval === "approval-b")!.node;
  assert.equal(rerenderedB.find("Allow for this Pack")!.disabled, false);
  rerenderedB.find("Do not allow")!.click();
  assert.equal(calls, 2);

  rejectFirst!(new Error("IPC failed"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(approvals.get("approval-a")!.status, "pending");
  assert.equal("submission" in approvals.get("approval-a")!, false);
  assert.equal(approvals.get("approval-b")!.status, "pending");
  assert.equal(renders, 1);
});

test("background Pack origin approval stays pending when no Pack is open and syncs when opened", async () => {
  const names = [
    "currentPackOriginApprovalScope",
    "clearInlineBrowserOriginApprovals",
    "queueInlineBrowserOriginApproval",
    "syncPendingInlineBrowserOriginApprovals",
  ];
  const selected = names.map((name) => {
    const declaration = parsed.statements.find((item) =>
      ts.isFunctionDeclaration(item) && item.name?.text === name);
    assert.ok(declaration, `Missing ${name}`);
    return declaration.getText();
  }).join("\n");

  const listenerStmt = parsed.statements.find((item) =>
    ts.isExpressionStatement(item) &&
    item.getText().includes("window.demoCreator.browserAgent.onOriginApprovalRequested"));
  assert.ok(listenerStmt, "Missing onOriginApprovalRequested listener");

  const code = ts.transpileModule(`${selected}\n${listenerStmt.getText()}`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;

  let originListener: ((req: {
    requestId: string;
    origin: string;
    ownerKind: "pack";
    packScopeKey: string;
  }) => void) | null = null;
  const resolveCalls: Array<{ requestId: string; resolution: unknown }> = [];
  const pendingFromMain = [{
    requestId: "approval-bg-1",
    origin: "https://iconcloud.design",
    ownerKind: "pack" as const,
    packScopeKey: "pack:icon-workspace-x",
  }];
  const approvals = new Map<string, { request: { packScopeKey?: string }; status: string }>();
  const pendingCallbacks = new Map<string, () => void>();
  let renderCount = 0;

  const context: Record<string, unknown> = {
    packChatWorkspaceSnapshot: null,
    packIntakeState: null,
    inlineBrowserOriginApprovals: approvals,
    pendingBrowserOriginApprovals: pendingCallbacks,
    lastSyncedPackOriginApprovalScope: null,
    pendingOriginApprovalSyncToken: 0,
    chatHistory: { querySelector: () => null },
    CSS: { escape: (value: string) => value },
    requestAnimationFrame: () => 0,
    renderChatPanel: () => {
      renderCount += 1;
    },
    window: {
      demoCreator: {
        browserAgent: {
          onOriginApprovalRequested(listener: typeof originListener) {
            originListener = listener;
          },
          resolveOriginApproval(requestId: string, resolution: unknown) {
            resolveCalls.push({ requestId, resolution });
            return Promise.resolve();
          },
          pendingOriginApprovals(scope?: string) {
            return Promise.resolve(pendingFromMain.filter((item) => item.packScopeKey === scope));
          },
        },
      },
    },
  };

  runInNewContext(code, context);
  const invokeOriginListener = originListener as ((req: {
    requestId: string;
    origin: string;
    ownerKind: "pack";
    packScopeKey: string;
  }) => void) | null;
  assert.ok(invokeOriginListener);

  // When no Pack is open, a Pack-scoped request is NOT rejected with ui-unavailable.
  invokeOriginListener(pendingFromMain[0]!);
  assert.equal(resolveCalls.length, 0);
  assert.equal(approvals.size, 0);

  // A different open Pack must not expose Pack A's scoped prompt as a modal.
  context.packChatWorkspaceSnapshot = { workspaceId: "icon-workspace-y" };
  invokeOriginListener(pendingFromMain[0]!);
  assert.equal(resolveCalls.length, 0);
  assert.equal(approvals.size, 0);
  assert.equal(renderCount, 0);

  // Opening Pack A syncs its still-pending request for that scope.
  context.packChatWorkspaceSnapshot = { workspaceId: "icon-workspace-x" };
  const sync = context.syncPendingInlineBrowserOriginApprovals as (scope: string | null) => void;
  sync("pack:icon-workspace-x");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(approvals.has("approval-bg-1"), true);
  assert.equal(renderCount, 1);

  // A live event racing the pending sync cannot present the same request twice.
  invokeOriginListener(pendingFromMain[0]!);
  assert.equal(approvals.size, 1);
  assert.equal(renderCount, 1);
  assert.equal(resolveCalls.length, 0);

  // Switching intake must not cancel Pack-scoped approvals in main.
  context.packChatWorkspaceSnapshot = null;
  context.packIntakeState = { intakeId: "intake-other" };
  const clear = context.clearInlineBrowserOriginApprovals as () => void;
  clear();
  assert.equal(approvals.size, 0);
  assert.equal(resolveCalls.length, 0);
});

test("starting or opening an intake clears previous Pack origin approvals", () => {
  assert.match(source, /if \(!packIntakeStartPromise\) \{[\s\S]*?clearInlineBrowserOriginApprovals\(\);/u);
  assert.match(source, /onStartPackIntake: async[\s\S]*?clearInlineBrowserOriginApprovals\(\);/u);
  assert.match(source, /onOpenPackIntake: async[\s\S]*?clearInlineBrowserOriginApprovals\(\);/u);
});

test("Pack origin approval focuses its Allow for this Pack button", () => {
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "focusInlineBrowserOriginApproval");
  assert.ok(declaration);
  const functionCode = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const card = new FakeElement();
  const allow = new FakeElement("Allow for this Pack");
  let scrolled = false;
  const target = Object.assign(card, {
    scrollIntoView() { scrolled = true; },
    querySelector(selector: string) {
      return selector === "[data-origin-approval-allow]" ? allow : null;
    },
  });
  const focus = runInNewContext(`${functionCode}; focusInlineBrowserOriginApproval`, {}) as
    (card: unknown) => void;
  focus(target);
  assert.equal(scrolled, true);
  assert.equal(FakeElement.activeElement, allow);
});

test("Pack Chat replaces a detached activity root after an asynchronous teardown", async () => {
  const parsed = ts.createSourceFile("index.ts", readFileSync("src/renderer/index.ts", "utf8"),
    ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "renderPackChatHistory");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const chatHistory = new FakeElement();
  chatHistory.connected = true;
  const staleHost = new FakeElement("stale activity");
  let staleRootMounted = false;
  let replacementRootMounted = true;
  let replacements = 0;
  const state = {
    requestId: "request-activity",
    scope: { kind: "intake", intakeId: "intake", intakeRevision: 1 },
    status: "running",
    lastSequence: 1,
    tools: [],
  };
  const context = {
    chatHistory,
    packChatRequestActive: false,
    packIntakeRequestActive: true,
    packIntakeRequestId: state.requestId as string | null,
    packChatRequestId: null,
    packChatBusy: false,
    packChatWorkspaceSnapshot: null,
    packIntakeState: {
      intakeId: "intake",
      messages: [{
        role: "user",
        status: "sending",
        text: "Create an icon collection.",
        requestId: state.requestId,
      }],
    },
    packChatState: null,
    packChatActivityState: state,
    packChatStreamNode: null,
    packChatStreamText: "",
    packChatActivityWidget: {
      requestId: state.requestId,
      host: staleHost,
      update() {
        if (!staleRootMounted) throw new Error("Cannot update an unmounted root.");
      },
    },
    fluentPackChatActivity: () => {
      replacements += 1;
      const replacement = new FakeElement("activity");
      return {
        host: replacement,
        update() {
          if (!replacementRootMounted) throw new Error("Cannot update an unmounted root.");
        },
      };
    },
    document: { createElement: () => new FakeElement() },
    textElement: (_tag: string, text: string) => new FakeElement(text),
    fluentIcon: () => new FakeElement(),
    fluentChatProgress: (text: string) => new FakeElement(text),
    renderChatMarkdown: (text: string) => new FakeElement(text),
    emptyState: () => new FakeElement(),
    renderPackChatA2UISurface: () => new FakeElement(),
    renderPackIntakeA2UISurface: () => new FakeElement(),
    renderInlineBrowserOriginApprovals: () => [],
    renderPackChatChangeSet: () => new FakeElement(),
    button: () => new FakeElement(),
    run: (action: () => unknown) => action(),
    preparePackChatMessage: () => {},
    preparePackIntakeMessage: () => {},
    window: { demoCreator: { openExternalLink: async () => {} } },
  };
  const render = runInNewContext(`${code}; renderPackChatHistory`, context) as
    (previousScrollTop: number, scrollToEnd: boolean) => void;

  render(0, true);
  assert.equal(replacements, 1);
  assert.ok(chatHistory.find("activity"));
  assert.equal(chatHistory.attributes.get("aria-live"), "off");
  assert.equal(chatHistory.attributes.get("aria-busy"), "true");

  context.packIntakeRequestActive = false;
  context.packIntakeRequestId = null;
  context.packIntakeState = {
    intakeId: "intake",
    messages: [{
      role: "assistant",
      status: "complete",
      text: "The icon collection scope is ready.",
      requestId: state.requestId,
    }],
  };
  context.packChatActivityState.status = "complete";
  render(0, true);

  await Promise.resolve();
  replacementRootMounted = false;
  assert.doesNotThrow(() => render(0, true));
  assert.equal(context.packChatActivityWidget, null);
  assert.equal(replacements, 1);
});

test("late Pack Chat activity rerenders instead of updating a detached root", async () => {
  const parsed = ts.createSourceFile("index.ts", readFileSync("src/renderer/index.ts", "utf8"),
    ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "startPackChatActivityTracking");
  assert.ok(declaration);
  const applyDeclaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "applyTrackedPackChatEvent");
  assert.ok(applyDeclaration);
  const code = ts.transpileModule(
    `${declaration.getText()}\n${applyDeclaration.getText()}`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    },
  ).outputText;
  const scope = { kind: "pack-intake", intakeId: "intake", intakeRevision: 1 };
  let listener: ((event: Record<string, unknown>) => void) | null = null;
  let renders = 0;
  const context = {
    document: { createElement: () => ({
      className: "", dataset: {}, parentElement: null,
      append() {}, prepend() {},
    }) },
    isActivityWidgetMounted: (widget: { host: { isConnected: boolean }; isMounted?(): boolean }) =>
      widget.isMounted?.() ?? widget.host.isConnected,
    stopPackChatActivityTracking: () => {},
    chatRequestStatus: { textContent: "" },
    packChatStreamText: "",
    packChatActivityState: null,
    packChatStreamNode: null,
    packChatActivityUnsubscribe: null,
    packChatActivityWidget: {
      requestId: "request-activity",
      host: { isConnected: false },
      update() { throw new Error("Cannot update an unmounted root."); },
    },
    createPackChatActivityState: (requestId: string, requestScope: unknown) => ({
      requestId,
      scope: requestScope,
      status: "running",
      lastSequence: 0,
      tools: [],
    }),
    applyPackChatActivityEvent: (
      state: Record<string, unknown>,
      event: Record<string, unknown>,
    ) => ({ ...state, lastSequence: event.sequence }),
    sameChatTaskBinding: (left: unknown, right: unknown) =>
      JSON.stringify(left) === JSON.stringify(right),
    markPackChatMessageAccepted: () => {},
    endsAdoptedPackChatRequest: () => false,
    packChatAdoptedRequestId: null,
    settleAdoptedPackChatRequest: () => {},
    renderChatPanel: () => { renders += 1; },
    updatePackChatStreamNode: () => {},
    window: {
      demoCreator: {
        onChatStream: (next: typeof listener) => {
          listener = next;
          return () => {};
        },
      },
    },
  };
  const start = runInNewContext(`${code}; startPackChatActivityTracking`, context) as
    (requestId: string, requestScope: unknown) => void;
  start("request-activity", scope);

  await Promise.resolve();
  assert.doesNotThrow(() =>
    listener?.({
      agent: "Pack",
      requestId: "request-activity",
      sequence: 1,
      type: "start",
      binding: scope,
    }),
  );
  assert.equal(renders, 1);
});

test("Pack saved activity remounts after navigation without updating an unmounted root", () => {
  const parsed = ts.createSourceFile("index.ts", readFileSync("src/renderer/index.ts", "utf8"),
    ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "renderPackChatHistory");
  assert.ok(declaration);
  const javascript = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const chatHistory = new FakeElement();
  chatHistory.connected = true;
  const detached = new FakeElement("detached");
  let replacements = 0;
  const oldWidget = {
    host: detached,
    update() { throw new Error("Cannot update an unmounted root."); },
  };
  const replacement = { host: new FakeElement("remounted"), update() {} };
  const state = {
    requestId: "request-activity",
    scope: { kind: "pack-workspace" },
    status: "complete",
    lastSequence: 2,
    tools: [],
    intent: "Finished",
  };
  const streamNode = new FakeElement();
  const context = {
    chatHistory,
    isActivityWidgetMounted: (widget: { host: { isConnected: boolean }; isMounted?(): boolean }) =>
      widget.isMounted?.() ?? widget.host.isConnected,
    packChatRequestActive: false,
    packIntakeRequestActive: false,
    packIntakeRequestId: null,
    packChatRequestId: null,
    packChatBusy: false,
    packChatWorkspaceSnapshot: {
      workspaceId: "workspace", brief: { product: { name: "Pack" } },
    },
    packIntakeState: null,
    packChatState: {
      workspaceId: "workspace",
      messages: [{ role: "assistant", status: "complete", text: "Done", requestId: state.requestId }],
      changeSets: [],
    },
    packChatActivityState: state,
    packChatActivityWidget: { requestId: state.requestId, ...oldWidget },
    packChatStreamNode: {
      requestId: state.requestId,
      node: streamNode,
      body: new FakeElement(),
      widget: oldWidget,
    },
    fluentPackChatActivity: () => { replacements += 1; return replacement; },
    updatePackChatStreamNode() {},
    document: { createElement: () => new FakeElement() },
    textElement: (_tag: string, text: string) => new FakeElement(text),
    fluentIcon: () => new FakeElement(),
    fluentChatProgress: (text: string) => new FakeElement(text),
    renderChatMarkdown: (text: string) => new FakeElement(text),
    emptyState: () => new FakeElement(),
    renderPackChatA2UISurface: () => new FakeElement(),
    renderPackIntakeA2UISurface: () => new FakeElement(),
    renderInlineBrowserOriginApprovals: () => [],
    renderPackChatChangeSet: () => new FakeElement(),
    button: () => new FakeElement(),
    run: (action: () => unknown) => action(),
    preparePackChatMessage() {},
    preparePackIntakeMessage() {},
    window: { demoCreator: { openExternalLink: async () => {} } },
  };
  const render = runInNewContext(`${javascript}; renderPackChatHistory`, context) as
    (top: number, bottom: boolean) => void;
  render(0, false);
  assert.equal(replacements, 1);
  assert.equal(context.packChatStreamNode.widget, replacement);
  assert.ok(chatHistory.find("remounted"));
});

test("Pack completion keeps the connected activity widget and focused state", () => {
  const parsed = ts.createSourceFile("index.ts", readFileSync("src/renderer/index.ts", "utf8"),
    ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "renderPackChatHistory");
  assert.ok(declaration);
  const javascript = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const history = new FakeElement();
  history.connected = true;
  const host = new FakeElement("activity");
  const activityControl = new FakeElement("activity-control");
  host.append(activityControl);
  const widget = { host, update() {} };
  const streamNode = new FakeElement();
  const body = new FakeElement();
  streamNode.append(body, host);
  history.append(streamNode);
  activityControl.focus();
  (host as FakeElement & { focused?: boolean; expanded?: boolean }).focused = true;
  (host as FakeElement & { focused?: boolean; expanded?: boolean }).expanded = true;
  let mounts = 0;
  const state = {
    requestId: "request-complete",
    status: "running",
    lastSequence: 2,
    tools: [],
    intent: "Checking Pack",
  };
  const context = {
    chatHistory: history,
    isActivityWidgetMounted: (widget: { host: { isConnected: boolean }; isMounted?(): boolean }) =>
      widget.isMounted?.() ?? widget.host.isConnected,
    packChatRequestActive: true,
    packIntakeRequestActive: false,
    packIntakeRequestId: null,
    packChatRequestId: state.requestId as string | null,
    packChatBusy: false,
    packChatWorkspaceSnapshot: {
      workspaceId: "workspace", brief: { product: { name: "Pack" } },
    },
    packIntakeState: null,
    packChatState: {
      workspaceId: "workspace",
      messages: [{ role: "user", status: "sending", text: "Update", requestId: state.requestId }],
      changeSets: [],
    },
    packChatActivityState: state,
    packChatActivityWidget: { requestId: state.requestId, ...widget },
    packChatStreamNode: { requestId: state.requestId, node: streamNode, body, widget },
    updatePackChatStreamNode() {},
    fluentPackChatActivity: () => { mounts += 1; return { host: new FakeElement(), update() {} }; },
    document: {
      createElement: () => new FakeElement(),
      get activeElement() { return FakeElement.activeElement; },
    },
    captureActivityFocus: (widget: { host: FakeElement }) =>
      widget.host.contains(FakeElement.activeElement!) ? FakeElement.activeElement ?? undefined : undefined,
    restoreActivityFocus: (control?: FakeElement) => control?.focus(),
    textElement: (_tag: string, text: string) => new FakeElement(text),
    fluentIcon: () => new FakeElement(),
    fluentChatProgress: (text: string) => new FakeElement(text),
    renderChatMarkdown: (text: string) => new FakeElement(text),
    emptyState: () => new FakeElement(),
    renderPackChatA2UISurface: () => new FakeElement(),
    renderPackIntakeA2UISurface: () => new FakeElement(),
    renderInlineBrowserOriginApprovals: () => [],
    renderPackChatChangeSet: () => new FakeElement(),
    button: () => new FakeElement(),
    run: (action: () => unknown) => action(),
    preparePackChatMessage() {},
    preparePackIntakeMessage() {},
    window: { demoCreator: { openExternalLink: async () => {} } },
  };
  const render = runInNewContext(`${javascript}; renderPackChatHistory`, context) as
    (top: number, bottom: boolean) => void;
  render(0, true);
  context.packChatRequestActive = false;
  context.packChatRequestId = null;
  context.packChatState.messages = [{
    role: "assistant", status: "complete", text: "Updated", requestId: state.requestId,
  }];
  state.status = "complete";
  render(0, true);
  assert.equal(context.packChatActivityWidget.host, host);
  assert.equal(host.isConnected, true);
  assert.equal((host as FakeElement & { focused?: boolean }).focused, true);
  assert.equal((host as FakeElement & { expanded?: boolean }).expanded, true);
  assert.equal(FakeElement.activeElement, activityControl);
  assert.equal(mounts, 0);
});

test("Pack intake and workspace live text updates one stable response and rejects stale or terminal deltas", () => {
  const declarations = [
    "startPackChatActivityTracking",
    "applyTrackedPackChatEvent",
    "isScrollHostAtBottom",
    "shouldFollowScrollHostBottom",
    "updatePackChatStreamNode",
    "isChatAtBottom",
    "followChatBottom",
  ].map((name) => {
    const declaration = parsed.statements.find((item) =>
      ts.isFunctionDeclaration(item) && item.name?.text === name);
    assert.ok(declaration);
    return declaration.getText();
  }).join("\n");
  const javascript = ts.transpileModule(declarations, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  for (const scope of [
    { kind: "pack-intake", intakeId: "intake", intakeRevision: 1 },
    { kind: "pack-workspace", workspaceKind: "components", binding: {
      workspaceId: "workspace", expectedWorkspaceRevision: 1, requestId: null,
      candidateId: null, expectedCandidateRevision: null, candidateHash: null,
      browserEpoch: null,
    } },
  ] as const) {
    const events: Array<Record<string, unknown>> = [];
    const documentRoot = new FakeElement();
    documentRoot.connected = true;
    const context = {
      document: { createElement: () => new FakeElement() },
      captureActivityFocus: () => undefined,
      restoreActivityFocus: () => {},
      isActivityWidgetMounted: (widget: { host: { isConnected: boolean }; isMounted?(): boolean }) =>
        widget.isMounted?.() ?? widget.host.isConnected,
      chatRequestStatus: { textContent: "" },
      chatHistory: {
        scrollTop: 80, scrollHeight: 100, clientHeight: 20,
        dataset: {} as Record<string, string>,
      },
      stopPackChatActivityTracking: () => {},
      packChatStreamText: "",
      packChatStreamNode: null as Record<string, unknown> | null,
      packChatActivityState: null,
      packChatActivityUnsubscribe: null,
      packChatActivityWidget: null,
      createPackChatActivityState,
      applyPackChatActivityEvent,
      sameChatTaskBinding: (left: unknown, right: unknown) =>
        JSON.stringify(left) === JSON.stringify(right),
      markPackChatMessageAccepted: () => {},
      endsAdoptedPackChatRequest: () => false,
      packChatAdoptedRequestId: null,
      settleAdoptedPackChatRequest: () => {},
      fluentPackChatActivity: (state: unknown) => ({
        host: new FakeElement("activity"),
        state,
        update(next: unknown) { this.state = next; },
      }),
      renderChatMarkdown: (text: string) => new FakeElement(text),
      run: (action: () => unknown) => action(),
      renderChatPanel: () => {},
      window: {
        demoCreator: {
          openExternalLink: async () => {},
          onChatStream: (listener: (event: Record<string, unknown>) => void) => {
            events.push({ listener });
            return () => {};
          },
        },
      },
    };
    runInNewContext(`${javascript}; Object.assign(globalThis, {
      startPackChatActivityTracking,
      updatePackChatStreamNode
    });`, context);
    const start = (context as unknown as {
      startPackChatActivityTracking(id: string, binding: unknown): void;
    }).startPackChatActivityTracking;
    start("request", scope);
    const listener = events[0]!.listener as (event: Record<string, unknown>) => void;
    const node = context.packChatStreamNode!.node;
    documentRoot.append(node as FakeElement);
    listener({ agent: "Pack", requestId: "request", sequence: 1, binding: scope, type: "start" });
    const widgetIdentity = context.packChatStreamNode!.widget;
    const widgetExpanded = { value: true };
    (widgetIdentity as Record<string, unknown>).expanded = widgetExpanded;
    listener({ agent: "Pack", requestId: "request", sequence: 3, binding: scope,
      type: "delta", delta: " later" });
    listener({ agent: "Pack", requestId: "request", sequence: 2, binding: scope,
      type: "delta", delta: " stale" });
    listener({ agent: "Pack", requestId: "request", sequence: 4, binding: scope,
      type: "complete", message: "Final authoritative response" });
    listener({ agent: "Pack", requestId: "request", sequence: 5, binding: scope,
      type: "delta", delta: " after terminal" });
    assert.equal(context.packChatStreamNode!.node, node);
    assert.equal(context.packChatStreamNode!.widget, widgetIdentity);
    assert.equal((context.packChatStreamNode!.widget as Record<string, unknown>).expanded, widgetExpanded);
    assert.equal(context.packChatStreamText, "Final authoritative response");
    assert.equal((context.packChatStreamNode!.body as FakeElement).textContent,
      "Final authoritative response");
  }
});

test("Canvas save publishes its new binding before the next Pack Chat Send", async () => {
  const h = harness();
  Object.assign(h.context, {
    packChatWorkspaceId: h.snapshot.workspaceId,
    packChatState: { workspaceId: h.snapshot.workspaceId, draft: "Use the edited values." },
  });
  h.owner.revision = h.snapshot.revision + 1;
  const updated = { ...h.snapshot, revision: h.owner.revision };
  const updating = h.actions.updatePackWorkspace(updated);

  const published = h.context.packChatWorkspaceSnapshot as { revision: number } | null;
  assert.equal(published?.revision, updated.revision);
  await updating;
});

test("Pack Chat Send uses the revision saved by the Canvas flush", async () => {
  const snapshot = { workspaceId: "workspace", revision: 1 };
  let latestSnapshot = snapshot;
  const chatState = { workspaceId: "workspace", draft: "" };
  let admitted = false;
  const sent: unknown[] = [];
  let sends = 0;
  let composerAtSend = "";
  const context = {
    window: { demoCreator: {
      preparePackChat: async (request: unknown) => {
        const value = request as { binding: unknown; message: string; modelId: string };
        sent.push(request);
        return {
          reviewId: "review-pack",
          binding: value.binding,
          message: value.message,
          modelId: value.modelId,
        };
      },
      sendPackChat: async () => {
        sends += 1;
        composerAtSend = context.chatMessageInput.value;
        admitted = true;
        return { ...chatState, draft: "" };
      },
      loadPackChat: async () => ({
        ...chatState,
        messages: admitted ? [{
          role: "user", requestId: "review-pack", text: "Use the edited Canvas values.",
        }] : [],
      }),
    } },
    packChatWorkspaceSnapshot: snapshot,
    packChatState: chatState,
    packChatBusy: false,
    copilotReady: true,
    selectedModelId: "model-live",
    localVoiceController: null,
    packChatDraftSaveTimer: null,
    packChatReview: null,
    packChatRequestActive: false,
    packChatRequestId: null,
    packChatRequestBinding: null,
    packChatNotice: "",
    rendererErrorText,
    chatMessageInput: { value: "Add @Icons @ 1.0.0" },
    chatMentions: [{
      kind: "pack", packId: "icons", version: "1.0.0",
      contentHash: "a".repeat(64), packName: "Icons",
      label: "Icons @ 1.0.0", start: 4, end: 18,
    }],
    composerValueBeforeInput: "Add @Icons @ 1.0.0",
    resizeChatComposer: () => {},
    packChatWorkspaceBinding: (value: typeof snapshot) => ({
      workspaceId: value.workspaceId,
      expectedWorkspaceRevision: value.revision,
    }),
    replacePackChatState: () => {},
    renderChatPanel: () => {},
    disposePackCreator: {
      flushCanvasEdits: async () => {
        latestSnapshot = { ...snapshot, revision: 2 };
        Object.assign(context, { packChatWorkspaceSnapshot: latestSnapshot });
        return true;
      },
    },
    getPackBrowserMentionError: () => null,
    getPackBrowserMessageError: () => null,
    getPackReferenceMessageError: () => null,
    packMentionChoicesLoaded: false,
    packMentionChoices: [],
    currentPackReferences: () => [{
      packId: "icons", version: "1.0.0", contentHash: "a".repeat(64),
      name: "Icons", label: "Icons @ 1.0.0", start: 4, end: 18,
    }],
    packMessageBrowserContext: () => "",
    queueChatHistoryBottom: () => {},
    startPackChatActivityTracking: () => {},
    stopPackChatActivityTracking: () => {},
  };
  const actions = runInNewContext(`${code}; ({preparePackChatMessage})`, context) as {
    preparePackChatMessage(): Promise<void>;
  };

  await actions.preparePackChatMessage();
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [{
    binding: { workspaceId: "workspace", expectedWorkspaceRevision: 2 },
    message: "Add @Icons @ 1.0.0",
    modelId: "model-live",
    packReferences: [{
      packId: "icons", version: "1.0.0", contentHash: "a".repeat(64),
      name: "Icons", label: "Icons @ 1.0.0", start: 4, end: 18,
    }],
  }]);
  assert.equal(sends, 1);
  assert.equal(composerAtSend, "Add @Icons @ 1.0.0");
  assert.equal(context.chatMessageInput.value, "");
});

test("Pack intake Send uses the scope revision saved by the Canvas flush", async () => {
  const intake = { intakeId: "intake", revision: 1, draft: "" };
  let latestIntake = intake;
  let admitted = false;
  const sent: unknown[] = [];
  const context = {
    window: {
      clearTimeout: () => {},
      demoCreator: {
        preparePackIntake: async (request: unknown) => {
          const value = request as { intakeId: string; revision: number; message: string; modelId: string };
          sent.push(request);
          return {
            reviewId: "review-intake",
            intakeId: value.intakeId,
            revision: value.revision,
            message: value.message,
            modelId: value.modelId,
          };
        },
        sendPackIntake: async () => {
          admitted = true;
          return { ...latestIntake, draft: "" };
        },
        getPackIntake: async () => ({
          ...latestIntake,
          messages: admitted ? [{
            role: "user", requestId: "review-intake", text: "Use the edited scope.",
          }] : [],
        }),
      },
    },
    packIntakeState: intake,
    packChatWorkspaceSnapshot: null,
    packChatBusy: false,
    copilotReady: true,
    selectedModelId: "model-live",
    localVoiceController: null,
    packChatDraftSaveTimer: null,
    packIntakeReview: null,
    packIntakeRequestActive: false,
    packIntakeRequestId: null,
    packChatNotice: "",
    chatMessageInput: { value: "Use the edited scope." },
    chatMentions: [],
    composerValueBeforeInput: "Use the edited scope.",
    resizeChatComposer: () => {},
    renderChatPanel: () => {},
    disposePackCreator: {
      flushCanvasEdits: async () => {
        latestIntake = { ...intake, revision: 2 };
        Object.assign(context, { packIntakeState: latestIntake });
        return true;
      },
      refresh: () => {},
    },
    getPackBrowserMentionError: () => null,
    getPackBrowserMessageError: () => null,
    packMessageBrowserContext: () => "",
    rendererErrorText,
    queueChatHistoryBottom: () => {},
    startPackChatActivityTracking: () => {},
    stopPackChatActivityTracking: () => {},
  };
  const actions = runInNewContext(`${code}; ({preparePackIntakeMessage})`, context) as {
    preparePackIntakeMessage(): Promise<void>;
  };

  await actions.preparePackIntakeMessage();
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [{
    intakeId: "intake",
    revision: 2,
    message: "Use the edited scope.",
    modelId: "model-live",
  }]);
  assert.equal(context.chatMessageInput.value, "");
});

test("Pack intake Send retains selected Pack references through draft and prepare", async () => {
  const hash = "a".repeat(64);
  const mention = {
    kind: "pack" as const,
    packId: "selected-icons",
    version: "1.0.0",
    contentHash: hash,
    packName: "Selected Icons",
    label: "Selected Icons @ 1.0.0",
    packKind: "icon-collection" as const,
    start: 4,
    end: 28,
  };
  const sentDrafts: unknown[][] = [];
  const prepared: unknown[] = [];
  const intake = { intakeId: "intake", revision: 1, draft: "Use @Selected Icons @ 1.0.0" };
  const context = {
    window: {
      clearTimeout: () => {},
      demoCreator: {
        savePackIntakeDraft: async (...args: unknown[]) => {
          sentDrafts.push(args);
          return { ...intake, draft: args[1], packReferences: args[2] };
        },
        preparePackIntake: async (request: unknown) => {
          prepared.push(request);
          return { reviewId: "review", intakeId: "intake", revision: 2,
            message: (request as { message: string }).message, modelId: "model-live" };
        },
        getPackIntake: async () => intake,
        sendPackIntake: async () => intake,
      },
    },
    packIntakeState: intake,
    packChatWorkspaceSnapshot: null,
    packChatBusy: false,
    copilotReady: true,
    selectedModelId: "model-live",
    localVoiceController: null,
    packChatDraftSaveTimer: null,
    packIntakeReview: null,
    packIntakeRequestActive: false,
    packIntakeRequestId: null,
    packChatNotice: "",
    chatMessageInput: { value: intake.draft },
    chatMentions: [mention],
    composerValueBeforeInput: intake.draft,
    resizeChatComposer: () => {},
    renderChatPanel: () => {},
    disposePackCreator: { flushCanvasEdits: async () => true, refresh: () => {} },
    getPackBrowserMessageError: () => null,
    packMessageBrowserContext: () => "",
    currentPackReferences: () => [{
      packId: mention.packId, version: mention.version, contentHash: hash,
      name: mention.packName, label: mention.label, kind: mention.packKind,
      start: mention.start, end: mention.end,
    }],
    rendererErrorText,
    queueChatHistoryBottom: () => {},
    startPackChatActivityTracking: () => {},
    stopPackChatActivityTracking: () => {},
  };
  const actions = runInNewContext(`${code}; ({preparePackIntakeMessage, queuePackChatDraftSave})`, context) as {
    preparePackIntakeMessage(): Promise<void>;
    queuePackChatDraftSave(): void;
  };
  await actions.preparePackIntakeMessage();
  assert.equal(prepared.length, 1);
  assert.equal((prepared[0] as { packReferences: unknown[] }).packReferences.length, 1);
});

test("one shared-tab intake Send serializes context and retains the icon continuation", async () => {
  const parsed = ts.createSourceFile("index.ts", readFileSync("src/renderer/index.ts", "utf8"),
    ts.ScriptTarget.Latest, true);
  const helper = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "packMessageBrowserContext");
  assert.ok(helper);
  const helperCode = ts.transpileModule(helper.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const browser = {
    kind: "browser" as const,
    browserId: "browser-shared",
    ownerGeneration: 6,
    navigationGeneration: 3,
    pageRevision: 8,
    address: "https://example.test/icons",
    label: "Shared browser tab",
    start: 12,
    end: 25,
  };
  const rawMessage = "Create an icon Pack from @Shared browser tab";
  const serializedMessage = `${rawMessage}\n\nShared browser tab: ${browser.address}`;
  let prepared = "";
  let sends = 0;
  let admitted = false;
  const base = {
    intakeId: "intake-shared",
    kind: "components",
    revision: 2,
    draft: rawMessage,
  };
  const finalState = {
    ...base,
    kind: "icons",
    revision: 4,
    draft: "",
    messages: [
      { role: "user", status: "complete", requestId: "review-shared", text: serializedMessage },
      { role: "assistant", status: "complete", requestId: "review-shared", text: "The icon scope is ready." },
    ],
  };
  const context = {
    window: {
      clearTimeout: () => {},
      demoCreator: {
        preparePackIntake: async (request: { message: string }) => {
          prepared = request.message;
          return {
            reviewId: "review-shared",
            intakeId: base.intakeId,
            revision: 2,
            message: request.message,
            modelId: "model-live",
          };
        },
        getPackIntake: async () => admitted
          ? finalState
          : { ...base, draft: prepared, messages: [] },
        sendPackIntake: async () => {
          sends += 1;
          admitted = true;
          return finalState;
        },
      },
      setTimeout: (callback: () => void) => { callback(); return 1; },
    },
    structuredClone,
    finalizePackChatActivity,
    isActivityWidgetMounted: (widget: { host: { isConnected: boolean } }) => widget.host.isConnected,
    packIntakeState: base,
    packChatWorkspaceSnapshot: null,
    packChatBusy: false,
    copilotReady: true,
    selectedModelId: "model-live",
    localVoiceController: null,
    packChatDraftSaveTimer: null,
    packIntakeReview: null,
    packIntakeRequestActive: false,
    packIntakeRequestId: null,
    packIntakeContinuation: null as Record<string, unknown> | null,
    packChatNotice: "",
    chatMessageInput: { value: rawMessage },
    composerValueBeforeInput: rawMessage,
    chatMentions: [browser],
    resizeChatComposer: () => {},
    renderChatPanel: () => {},
    disposePackCreator: { flushCanvasEdits: async () => true, refresh: () => {} },
    getPackBrowserMentionError: () => null,
    getPackBrowserMessageError: () => null,
    packChatActivityState: {
      ...createPackChatActivityState("review-shared", {
        kind: "pack-intake",
        intakeId: "intake-shared",
        intakeRevision: 2,
      }),
      agent: "Pack",
      tools: [{ toolCallId: "missing-result", label: "Inspecting shared page", status: "running" }],
    } as import("../src/shared/pack-chat-activity.js").PackChatActivityState,
    packChatActivityWidget: null,
    packChatStreamNode: null,
    rendererErrorText,
    queueChatHistoryBottom: () => {},
    startPackChatActivityTracking: () => {},
    stopPackChatActivityTracking: () => {},
    sameValidPackBrowserMention: () => true,
    validPackBrowserMention: () => browser,
  };
  runInNewContext(`${helperCode}; globalThis.packMessageBrowserContext = packMessageBrowserContext;`, context);
  const actions = runInNewContext(`${code}; ({preparePackIntakeMessage})`, context) as {
    preparePackIntakeMessage(): Promise<void>;
  };

  await actions.preparePackIntakeMessage();

  assert.equal(sends, 1);
  assert.equal(prepared, serializedMessage);
  assert.equal(context.packIntakeContinuation, null);
  assert.equal(context.chatMessageInput.value, "");
  assert.equal(context.chatMentions.length, 0);
  assert.equal(context.packChatActivityState?.status, "complete");
  assert.equal(context.packChatActivityState?.tools[0]?.status, "unknown");
  assert.match(finalState.messages.at(-1)?.text ?? "", /icon scope is ready/u);
});

test("a stale or unshared browser mention blocks Pack Send", async () => {
  let prepares = 0;
  const context = {
    packIntakeState: { intakeId: "intake-stale", revision: 0, draft: "Create from the tab." },
    packChatWorkspaceSnapshot: null,
    packChatBusy: false,
    copilotReady: true,
    selectedModelId: "model-live",
    localVoiceController: null,
    chatMessageInput: { value: "Create from the tab." },
    packChatNotice: "",
    packChatDraftSaveTimer: null,
    getPackBrowserMessageError: () => "The shared page is closed or unshared.",
    getPackBrowserMentionError: () => "The shared page is closed or unshared.",
    packMessageBrowserContext: () => "",
    disposePackCreator: { flushCanvasEdits: async () => true },
    renderChatPanel: () => {},
    window: { demoCreator: {
      preparePackIntake: async () => { prepares += 1; },
    } },
  };
  const prepare = runInNewContext(`${code}; ({preparePackIntakeMessage})`, context)
    .preparePackIntakeMessage as () => Promise<void>;

  await prepare();

  assert.equal(prepares, 0);
  assert.equal(context.chatMessageInput.value, "Create from the tab.");
  assert.match(context.packChatNotice, /closed or unshared/u);
});

test("the bound icon workspace retains the original shared-tab request", async () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "preparePackChatMessage");
  assert.ok(declaration);
  const javascript = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const snapshot = {
    workspaceId: "icon-workspace",
    revision: 0,
    schemaVersion: 2,
    kind: "icon-collection",
  };
  const original =
    "Create an icon Pack from @Shared browser tab\n\nShared browser tab: https://example.test/icons";
  const browser = {
    kind: "browser",
    browserId: "browser-shared",
    ownerGeneration: 6,
    navigationGeneration: 3,
    pageRevision: 8,
    address: "https://example.test/icons",
    label: "Shared browser tab",
    start: 0,
    end: 13,
  };
  const draft = "Keep this later draft.";
  const binding = {
    workspaceId: snapshot.workspaceId,
    expectedWorkspaceRevision: snapshot.revision,
  };
  const prepares: unknown[] = [];
  let sends = 0;
  let admitted = false;
  const initialState = {
    workspaceId: snapshot.workspaceId,
    draft,
    revision: 2,
    messages: [],
    changeSets: [],
  };
  const finalState = {
    ...initialState,
    revision: 4,
    messages: [
      { messageId: "message-continuation-user", role: "user", status: "complete",
        requestId: "review-continuation", text: original },
      { messageId: "message-continuation-assistant", role: "assistant", status: "complete",
        requestId: "review-continuation",
        text: "Review the discovered page icons." },
    ],
    changeSets: [{
      changeSetId: "change-discovery",
      requestId: "review-continuation",
      status: "proposed",
      binding,
      summary: "Acquire the requested shared-page icons.",
      change: {
        kind: "acquire-browser-assets",
        sourceLabel: "Shared page originals",
        assets: [{ name: "Requested icon", selector: "svg[data-icon]" }],
      },
    }],
  };
  let servedState = finalState;
  const context = {
    packIntakeContinuation: {
      intakeId: "intake-shared",
      workspaceId: snapshot.workspaceId,
      message: original,
      modelId: "model-live",
      browser,
    } as Record<string, unknown> | null,
    window: {
      setTimeout: (callback: () => void) => { callback(); return 1; },
      clearTimeout: () => {},
      demoCreator: {
        preparePackChat: async (request: unknown) => {
          prepares.push(request);
          return {
            reviewId: "review-continuation",
            binding,
            message: original,
            modelId: "model-live",
          };
        },
        loadPackChat: async () => admitted ? servedState : initialState,
        sendPackChat: async () => {
          sends += 1;
          admitted = true;
          servedState = {
            ...finalState,
            revision: finalState.revision + sends,
            messages: finalState.messages.map((message) => ({
              ...message,
              messageId: `${message.messageId}-${sends}`,
            })),
          };
          return servedState;
        },
      },
    },
    packChatWorkspaceSnapshot: snapshot,
    packOwner: {
      workspaceId: snapshot.workspaceId,
      revision: snapshot.revision,
      ownerGeneration: 6,
    },
    packChatState: initialState,
    packChatWorkspaceId: snapshot.workspaceId,
    packChatReview: null,
    packChatDraftSaveTimer: null,
    packChatBusy: false,
    packChatRequestActive: false,
    packChatRequestId: null,
    packChatRequestBinding: null,
    packChatNotice: "",
    rendererErrorText,
    selectedModelId: "model-current",
    copilotReady: true,
    localVoiceController: null,
    chatMessageInput: { value: draft },
    composerValueBeforeInput: draft,
    chatMentions: [],
    resizeChatComposer: () => {},
    disposePackCreator: { flushCanvasEdits: async () => true },
    packChatWorkspaceBinding: () => binding,
    replacePackChatState: (state: typeof initialState) => { context.packChatState = state; },
    getPackBrowserMentionError: () => null,
    getPackBrowserMessageError: () => null,
    packMessageBrowserContext: () => "",
    sameValidPackBrowserMention: () => true,
    renderChatPanel: () => {},
    queueChatHistoryBottom: () => {},
    startPackChatActivityTracking: () => {},
    stopPackChatActivityTracking: () => {},
  };
  const prepare = runInNewContext(`${javascript}\n${code}; preparePackChatMessage`, context) as
    (message: string, preserveDraft: boolean, modelId: string) => Promise<void>;
  await prepare(original, true, "model-live");
  assert.equal(sends, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(prepares)), [{
    binding,
    message: original,
    modelId: "model-live",
    packReferences: [],
    preserveDraft: true,
  }]);
  assert.equal(context.chatMessageInput.value, draft);
  assert.equal(
    (context.packChatState as { changeSets: Array<{ status: string }> }).changeSets[0]?.status,
    "proposed",
  );

});

test("Pack Chat keeps the draft when Send admission fails", async () => {
  const snapshot = { workspaceId: "workspace", revision: 1 };
  const review = {
    reviewId: "review-admission",
    binding: { workspaceId: snapshot.workspaceId, expectedWorkspaceRevision: snapshot.revision },
    message: "Keep this draft.",
    modelId: "model-live",
  };
  const context = {
    window: {
      setTimeout: (callback: () => void, delay: number) => setTimeout(callback, delay),
      demoCreator: {
        preparePackChat: async () => review,
        loadPackChat: async () => ({
          workspaceId: snapshot.workspaceId,
          draft: review.message,
          messages: [],
        }),
        sendPackChat: async () => { throw new Error("The Pack workspace changed."); },
      },
    },
    packChatWorkspaceSnapshot: snapshot,
    packChatState: { workspaceId: snapshot.workspaceId, draft: review.message },
    packChatBusy: false,
    copilotReady: true,
    selectedModelId: "model-live",
    localVoiceController: null,
    packChatDraftSaveTimer: null,
    packChatReview: null,
    packChatRequestActive: false,
    packChatRequestId: null,
    packChatRequestBinding: null,
    packChatNotice: "",
    chatMessageInput: { value: review.message },
    chatMentions: [],
    composerValueBeforeInput: review.message,
    resizeChatComposer: () => {},
    packChatWorkspaceBinding: () => review.binding,
    replacePackChatState: () => {},
    renderChatPanel: () => {},
    refreshCopilotUsage: () => {},
    disposePackCreator: { flushCanvasEdits: async () => true },
    getPackBrowserMentionError: () => null,
    getPackBrowserMessageError: () => null,
    packMessageBrowserContext: () => "",
    rendererErrorText,
    queueChatHistoryBottom: () => {},
    startPackChatActivityTracking: () => {},
    stopPackChatActivityTracking: () => {},
  };
  const send = runInNewContext(`${code}; ({ preparePackChatMessage })`, context)
    .preparePackChatMessage as () => Promise<void>;

  await send();

  assert.equal(context.chatMessageInput.value, review.message);
  assert.equal(context.packChatNotice, "The Pack workspace changed.");
  assert.equal(context.packChatReview, null);
});

test("Pack intake clears the composer before its pending response and restores only failed admission", async () => {
  const review = {
    reviewId: "review-intake-pending",
    intakeId: "intake-pending",
    revision: 1,
    message: "Build a Pack from the shared Canvas.",
    modelId: "model-live",
  };
  const submitted = review.message;
  const context = {
    window: {
      setTimeout: (callback: () => void) => { callback(); return 1; },
      demoCreator: {
        sendPackIntake: () => new Promise((resolve) => {
          Object.assign(context, { resolveIntake: resolve });
        }),
        getPackIntake: () => {
          if ("resolveAdmission" in context) return Promise.resolve(context.packIntakeState);
          return new Promise((resolve) => {
            Object.assign(context, { resolveAdmission: resolve });
          });
        },
      },
    },
    packIntakeReview: review,
    packIntakeState: { intakeId: review.intakeId, revision: 1, draft: submitted, messages: [] },
    packChatWorkspaceSnapshot: null,
    packChatBusy: false,
    packIntakeRequestActive: false,
    packIntakeRequestId: null,
    packChatNotice: "",
    localVoiceController: null,
    chatMessageInput: { value: submitted },
    chatMentions: [],
    composerValueBeforeInput: submitted,
    resizeChatComposer: () => {},
    renderChatPanel: () => {},
    refreshCopilotUsage: () => {},
    queueChatHistoryBottom: () => {},
    getPackBrowserMessageError: () => null,
    rendererErrorText,
    startPackChatActivityTracking: () => {},
    stopPackChatActivityTracking: () => {},
    disposePackCreator: { refresh: () => {} },
  };
  const send = runInNewContext(`${code}; sendReviewedPackIntake`, context) as
    (preserveDraft?: boolean) => Promise<void>;
  const sending = send();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(context.chatMessageInput.value, "");
  assert.equal(context.packIntakeRequestActive, true);

  context.chatMessageInput.value = "A newer draft.";
  const activeState = {
    ...context.packIntakeState,
    revision: 2,
    draft: "",
    messages: [{ role: "user", requestId: review.reviewId }],
  };
  (context as unknown as { resolveAdmission(value: unknown): void }).resolveAdmission(activeState);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(context.chatMessageInput.value, "A newer draft.");
  (context as unknown as { resolveIntake(value: unknown): void }).resolveIntake({
    ...activeState,
    revision: 3,
    messages: [
      ...activeState.messages,
      { role: "assistant", requestId: review.reviewId, status: "complete" },
    ],
  });
  await sending;
  assert.equal(context.chatMessageInput.value, "A newer draft.");

  const failureContext = {
    ...context,
    window: {
      setTimeout: (callback: () => void) => { callback(); return 1; },
      demoCreator: {
        sendPackIntake: async () => { throw new Error("Admission failed."); },
        getPackIntake: async () => ({
          ...context.packIntakeState,
          messages: [],
        }),
      },
    },
    packIntakeReview: review,
    packChatBusy: false,
    packIntakeRequestActive: false,
    chatMessageInput: { value: submitted },
    composerValueBeforeInput: submitted,
  };
  const failedSend = runInNewContext(`${code}; sendReviewedPackIntake`, failureContext) as
    (preserveDraft?: boolean) => Promise<void>;
  await failedSend();
  assert.equal(failureContext.chatMessageInput.value, submitted);
  assert.equal(failureContext.packChatNotice, "Admission failed.");
});

test("Pack Chat clears the admitted message without waiting for the response or replacing a newer draft", async () => {
  for (const newerDraft of ["", "New draft typed while Pack is running."]) {
    const snapshot = { workspaceId: "workspace", revision: 1 };
    let releaseResponse!: () => void;
    const response = new Promise<{
      workspaceId: string;
      draft: string;
      messages: Array<{ role: string; requestId: string }>;
    }>((resolve) => {
      releaseResponse = () => resolve({
        workspaceId: snapshot.workspaceId,
        draft: newerDraft,
        messages: [
          { role: "user", requestId: "review-admitted" },
          { role: "assistant", requestId: "review-admitted" },
        ],
      });
    });
    const admittedState = {
      workspaceId: snapshot.workspaceId,
      draft: newerDraft,
      messages: [{ role: "user", requestId: "review-admitted" }],
    };
    const context = {
      window: {
        setTimeout: (callback: () => void) => { callback(); return 1; },
        demoCreator: {
          preparePackChat: async () => ({
            reviewId: "review-admitted",
            binding: { workspaceId: snapshot.workspaceId, expectedWorkspaceRevision: snapshot.revision },
            message: "Submitted message",
            modelId: "model-live",
          }),
          loadPackChat: async () => admittedState,
          sendPackChat: () => response,
        },
      },
      packChatWorkspaceSnapshot: snapshot,
      packChatState: {
        workspaceId: snapshot.workspaceId,
        draft: "Submitted message",
        messages: [],
        changeSets: [],
      },
      packChatBusy: false,
      copilotReady: true,
      selectedModelId: "model-live",
      localVoiceController: null,
      packChatDraftSaveTimer: null,
      packChatReview: null,
      packChatRequestActive: false,
      packChatRequestId: null,
      packChatRequestBinding: null,
      packChatNotice: "",
      rendererErrorText,
      chatMessageInput: { value: "Submitted message" },
      chatMentions: [{ kind: "browser" }],
      composerValueBeforeInput: "Submitted message",
      resizeChatComposer: () => {},
      packChatWorkspaceBinding: () => ({
        workspaceId: snapshot.workspaceId,
        expectedWorkspaceRevision: snapshot.revision,
      }),
      replacePackChatState: () => {},
      renderChatPanel: () => {},
      refreshCopilotUsage: () => {},
      queueChatHistoryBottom: () => {},
      disposePackCreator: { flushCanvasEdits: async () => true },
      getPackBrowserMessageError: () => null,
      packMessageBrowserContext: () => "",
      startPackChatActivityTracking: () => {},
      stopPackChatActivityTracking: () => {},
      finishPackChatActivity: () => {},
      packChatActivityOutcome: () => "complete",
    };
    const send = runInNewContext(`${code}; ({ preparePackChatMessage })`, context)
      .preparePackChatMessage as () => Promise<void>;
    const sending = send();
    for (let attempt = 0; attempt < 20 && !context.packChatRequestActive; attempt++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(context.packChatRequestActive, true, context.packChatNotice);
    if (newerDraft) context.chatMessageInput.value = newerDraft;
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(context.chatMessageInput.value, newerDraft);
    assert.equal(context.chatMentions.length, 0);
    releaseResponse();
    await sending;
    assert.equal(context.chatMessageInput.value, newerDraft);
  }
});

test("Pack editor Open source site renders the opened browser and shows open failures", async () => {
  const h = harness();
  let renders = 0;
  const notices: Array<[string, boolean]> = [];
  Object.assign(h.context, {
    render: () => { renders += 1; },
    disposePackCreator: { showNotice: (text: string, isError: boolean) => { notices.push([text, isError]); } },
  });
  await h.actions.updatePackWorkspace(h.snapshot);
  renders = 0;
  await h.actions.openPackCreatorReference("ref");
  assert.equal(h.context.m1dBrowserTabActive, true);
  assert.equal(h.context.m1dReferenceBrowserState?.browserId, "browser");
  assert.ok(renders > 0);

  renders = 0;
  notices.length = 0;
  h.context.packOwner = null;
  await assert.rejects(h.actions.openPackCreatorReference("ref"));
  assert.ok(renders > 0);
  assert.equal(notices.length, 1);
  assert.deepEqual(notices[0], [h.context.packNotice, true]);
});

test("Pack editor Open source site keeps the editor selected when the browser fails to open", async () => {
  const h = harness();
  const notices: Array<[string, boolean]> = [];
  Object.assign(h.context, {
    render: () => {},
    disposePackCreator: { showNotice: (text: string, isError: boolean) => { notices.push([text, isError]); } },
  });
  await h.actions.updatePackWorkspace(h.snapshot);
  h.context.m1dBrowserPaneOpen = false;
  h.context.m1dBrowserTabActive = false;
  h.context.m1dReferenceBrowserState = null;
  notices.length = 0;
  let tabWhileOpening: unknown;
  h.api.referenceBrowser.openOwned = async () => {
    tabWhileOpening = h.context.m1dBrowserTabActive;
    throw new Error("Browser start failed.");
  };
  await assert.rejects(h.actions.openPackCreatorReference("ref"), /Browser start failed/);
  assert.equal(tabWhileOpening, true);
  assert.equal(h.context.m1dBrowserPaneOpen, false);
  assert.equal(h.context.m1dBrowserTabActive, false);
  assert.equal(notices.length, 1);
  const [noticeText, noticeIsError] = notices[0]!;
  assert.match(noticeText, /Browser start failed/);
  assert.equal(noticeIsError, true);
});

test("Pack editor Open source site failure keeps a tab the user chose while it was opening", async () => {
  const h = harness();
  Object.assign(h.context, {
    render: () => {},
    disposePackCreator: { showNotice: () => {} },
    suppressCanvasAutoFollow: () => {},
    leaveBrowserBeforeCanvasChange: (change: () => void) => change(),
    openSharedBrowser: async () => {},
  });
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const code = ["selectPackViewTab", "selectBrowserCanvasTab"].map((name) => {
    const declaration = file.statements.find((item) => ts.isFunctionDeclaration(item) && item.name?.text === name);
    assert.ok(declaration);
    return ts.transpileModule(declaration.getText(), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText;
  }).join("\n");
  const select = runInNewContext(`${code}; ({selectPackViewTab, selectBrowserCanvasTab})`, h.context) as {
    selectPackViewTab(target: "editor"): void;
    selectBrowserCanvasTab(): void;
  };
  await h.actions.updatePackWorkspace(h.snapshot);
  h.context.m1dBrowserPaneOpen = false;
  h.context.m1dBrowserTabActive = false;
  h.context.m1dReferenceBrowserState = null;
  h.api.referenceBrowser.openOwned = async () => {
    select.selectPackViewTab("editor");
    select.selectBrowserCanvasTab();
    throw new Error("Browser start failed.");
  };
  await assert.rejects(h.actions.openPackCreatorReference("ref"), /Browser start failed/);
  assert.equal(h.context.m1dBrowserPaneOpen, true);
  assert.equal(h.context.m1dBrowserTabActive, true);
});

test("a stale owner during opening closes the browser rather than showing it", async () => {
  const h = harness();
  let release!: (value: typeof h.state) => void;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => { started = resolve; });
  h.api.referenceBrowser.stateV3 = () => new Promise((resolve) => { release = resolve; started(); });
  await h.actions.updatePackWorkspace(h.snapshot);
  const opening = h.actions.openPackReference("ref");
  await ready;
  const replacement = { ...h.snapshot, revision: 2 };
  h.context.packSnapshot = replacement;
  h.context.packChatWorkspaceSnapshot = replacement;
  release(h.state);
  await assert.rejects(opening, /workspace changed/);
  assert.equal(h.context.m1dReferenceBrowserState, null);
  assert.deepEqual(h.closed, ["browser"]);
  assert.equal(h.context.packView, "references");
});

test("pending cleanup never blocks in-app leaving or window close", async () => {
  const h = harness();
  h.cleanup.add("browser");
  assert.equal(await h.actions.closePackWorkspace(), true);
  assert.equal(h.context.packScreen, false);
  assert.equal(h.cleanup.has("browser"), true);

  const windowHarness = harness();
  const exitGuards: Array<boolean | undefined> = [];
  let browserCloses = 0;
  windowHarness.cleanup.add("browser");
  windowHarness.context.m1dReferenceBrowserState = windowHarness.state;
  windowHarness.context.closeM1dReferenceBrowser = async () => {
    browserCloses++;
    windowHarness.context.m1dReferenceBrowserState = null;
  };
  windowHarness.context.packExitGuard = async (appExit) => {
    exitGuards.push(appExit);
    if (appExit) await windowHarness.context.closeM1dReferenceBrowser();
    return true;
  };
  const closeDecisions: boolean[] = [];
  Object.assign(windowHarness.context, {
    closeRequestActive: false,
    actionFormDraft: null,
    chatBusy: false,
    welcomeRequestActive: false,
    welcomeStopping: false,
    generating: false,
    imageMarkupOpen: false,
    activeSave: null,
    metadataSaveQueue: Promise.resolve(),
    isDirty: () => false,
    queueProjectEdit: () => {},
    autosaveQueue: Promise.resolve(),
    isHomeDestination: () => false,
    metadataNeedsRetry: false,
    chatModelSavePromise: undefined,
    setNotice: () => {},
  });
  Object.assign(windowHarness.context.window.demoCreator, {
    resolveWindowClose: async (allow: boolean) => { closeDecisions.push(allow); },
  });

  await windowHarness.actions.handleWindowCloseRequest();

  assert.deepEqual(exitGuards, [true]);
  assert.equal(browserCloses, 1);
  assert.deepEqual(closeDecisions, [true]);
  assert.equal(windowHarness.context.packScreen, false);
  assert.equal(windowHarness.cleanup.has("browser"), true);
});

test("leaving an icon Pack closes its workspace through the renderer IPC caller", async () => {
  const h = harness();
  const iconSnapshot = {
    schemaVersion: 2,
    kind: "icon-collection",
    workspaceId: "icon-workspace-live",
    revision: 3,
    candidate: {
      candidateId: "candidate-icon",
      revision: 2,
      contentHash: "a".repeat(64),
    },
  };
  h.context.packChatWorkspaceSnapshot = iconSnapshot as never;
  h.owner.workspaceId = iconSnapshot.workspaceId;
  h.owner.revision = iconSnapshot.revision;

  assert.equal(await h.actions.closePackWorkspace(), true);
  assert.deepEqual(JSON.parse(JSON.stringify(h.closedIconBindings)), [{
    workspaceId: iconSnapshot.workspaceId,
    expectedWorkspaceRevision: iconSnapshot.revision,
    requestId: null,
    candidateId: iconSnapshot.candidate.candidateId,
    expectedCandidateRevision: iconSnapshot.candidate.revision,
    candidateHash: iconSnapshot.candidate.contentHash,
    browserEpoch: null,
  }]);
  assert.equal(h.context.packScreen, false);
});

test("clearing a deleted Pack cancels draft saves before leaving", async () => {
  const h = harness();
  const cancelled: number[] = [];
  let saves = 0;
  h.context.packChatWorkspaceSnapshot = h.snapshot;
  h.context.packChatState = { workspaceId: h.snapshot.workspaceId, draft: "Deleted Pack draft" };
  h.context.packChatDraftSaveTimer = 42 as never;
  h.context.window.clearTimeout = (timer?: number) => { cancelled.push(timer!); };
  Object.assign(h.api, {
    getPackWorkspace: async () => null,
    savePackChatDraft: async () => { saves++; throw new Error("Open a Pack workspace before using this operation."); },
  });
  const generation = h.context.packChatDraftGeneration;

  await h.actions.updatePackWorkspace(null);
  assert.deepEqual(cancelled, [42]);
  assert.equal(h.context.packChatDraftGeneration, generation + 1);
  assert.equal(h.context.packChatState, null);
  assert.equal(await h.actions.closePackWorkspace(), true);
  assert.equal(saves, 0);
  assert.equal(h.context.packScreen, false);
});

test("ordinary Pack Chat has no review card after the message is sent", () => {
  const h = harness();
  const selectedReference = "https://example.test/selected/";
  const selectedEvidence = "selected-evidence";
  const unselectedEvidence = "unselected-evidence";
  const prompt = JSON.stringify({
    references: [{ referenceId: "reference-selected", url: selectedReference }],
    canvasChanges: [{
      summary: "Capture the selected page.",
      change: { kind: "capture-setup", stateDescription: "After sign in." },
    }],
    selectedEvidence: [{ evidenceId: selectedEvidence, text: "Approved product copy." }],
    message: "Use the current scope.",
  });
  h.context.packChatReview = {
    reviewId: "review-selected",
    binding: {
      workspaceId: "workspace",
      expectedWorkspaceRevision: 1,
      requestId: null,
      candidateId: null,
      expectedCandidateRevision: null,
      candidateHash: null,
      browserEpoch: null,
    },
    modelId: "model-live",
    message: "Use the current scope.",
    contextSummary: "Pack brief, one selected evidence item",
    evidence: [{ evidenceId: selectedEvidence, sha256: "a".repeat(64) }],
    prompt,
  };
  h.actions.renderPackChatLiveCard();

  assert.equal(h.chatLiveCard.find("Review Pack Chat message"), undefined);
  assert.equal(h.chatLiveCard.find("Send reviewed message"), undefined);
  const review = h.context.packChatReview as { prompt: string };
  assert.match(review.prompt, /selected-evidence/u);
  assert.doesNotMatch(review.prompt, new RegExp(unselectedEvidence));
  assert.match(review.prompt, new RegExp(selectedReference.replaceAll("/", "\\/")));
  assert.equal(JSON.stringify(JSON.parse(prompt).canvasChanges).includes("After sign in."), true);
});

test("idle Pack Chat does not repeat onboarding below the conversation", () => {
  const h = harness();
  h.actions.renderPackChatLiveCard();
  assert.equal(h.chatLiveCard.hidden, true);
  assert.equal(h.chatLiveCard.find("Pack Chat"), undefined);

  h.context.packIntakeState = { intakeId: "intake", revision: 1, draft: "" };
  h.actions.renderPackChatLiveCard();
  assert.equal(h.chatLiveCard.hidden, true);
  assert.equal(h.chatLiveCard.find("Describe the Pack you want."), undefined);

  h.context.packChatNotice = "The draft could not be saved.";
  h.actions.renderPackChatLiveCard();
  assert.equal(h.chatLiveCard.hidden, false);
  assert.match(h.chatLiveCard.textContent, /could not be saved/u);
});

test("active Pack Chat keeps status visible without a second Stop button", () => {
  const h = harness();

  h.context.packIntakeState = { intakeId: "intake", revision: 1, draft: "" };
  h.context.packIntakeRequestActive = true;
  h.actions.renderPackChatLiveCard();
  assert.equal(h.chatLiveCard.hidden, true);
  assert.doesNotMatch(h.chatLiveCard.textContent, /Pack Chat is responding/u);
  assert.equal(h.chatLiveCard.find("Stop response"), undefined);

  h.context.packIntakeRequestActive = false;
  h.context.packIntakeState = null;
  h.context.packChatRequestActive = true;
  h.context.packChatWorkspaceSnapshot = h.snapshot;
  h.actions.renderPackChatLiveCard();
  assert.equal(h.chatLiveCard.hidden, true);
  assert.doesNotMatch(h.chatLiveCard.textContent, /Pack Chat is responding/u);
  assert.equal(h.chatLiveCard.find("Stop response"), undefined);
});

test("Pack Chat failed builds render one retry card and hide the raw live notice", () => {
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "renderPackChatHistory");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const chatHistory = new FakeElement();
  let retries = 0;
  const snapshot = {
    workspaceId: "workspace",
    revision: 1,
    kind: "icon-collection",
    brief: { product: { name: "Azure Icons" } },
    assets: [],
    creationTask: { status: "failed", message: "The source download failed." },
  };
  const context = {
    chatHistory,
    packChatRequestActive: false,
    packIntakeRequestActive: false,
    packChatRequestId: null,
    packIntakeRequestId: null,
    packChatBusy: false,
    packChatWorkspaceSnapshot: snapshot,
    packIntakeState: null,
    packChatState: {
      workspaceId: snapshot.workspaceId,
      draft: "",
      messages: [{
        role: "assistant",
        status: "failed",
        requestId: "failed-request",
        text: "Error invoking remote method 'pack-chat:send': Error: The source download failed.",
      }],
      changeSets: [],
    },
    packChatNotice: "Error invoking remote method 'pack-chat:send': Error: The source download failed.",
    packChatActivityState: null,
    packChatActivityWidget: null,
    document: {
      createElement: () => new FakeElement(),
      get activeElement() { return FakeElement.activeElement; },
    },
    textElement: (_tag: string, text: string) => new FakeElement(text),
    fluentIcon: () => new FakeElement(),
    fluentChatProgress: (text: string) => new FakeElement(text),
    renderChatMarkdown: (text: string) => new FakeElement(text),
    emptyState: (_icon: string, title: string) => new FakeElement(title),
    renderPackChatA2UISurface: () => new FakeElement(),
    renderPackIntakeA2UISurface: () => new FakeElement(),
    renderInlineBrowserOriginApprovals: () => [],
    renderPackChatChangeSet: () => new FakeElement(),
    button: (label: string, action: () => unknown) => new FakeElement(label, action),
    run: (action: () => unknown) => action(),
    preparePackChatMessage: () => { retries += 1; },
    preparePackIntakeMessage: () => {},
    rendererErrorText,
    chatMessageInput: { value: "", focus() {} },
    queuePackChatDraftSave: () => {},
    resizeChatComposer: () => {},
    composerValueBeforeInput: "",
    window: { demoCreator: { openExternalLink: async () => {} } },
  };
  const render = runInNewContext(`${code}; renderPackChatHistory`, context) as
    (previousScrollTop: number, scrollToEnd: boolean) => void;
  render(0, true);
  assert.match(chatHistory.textContent, /The Pack build stopped/u);
  assert.match(chatHistory.textContent, /The source download failed\./u);
  assert.doesNotMatch(chatHistory.textContent, /Error invoking remote method/u);
  assert.equal(chatHistory.textContent.match(/The Pack build stopped/gu)?.length, 1);
  chatHistory.find("Try again")?.action?.();
  assert.equal(retries, 1);
});

test("Pack Chat Retry preserves the failed message Pack references", () => {
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "renderPackChatHistory");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const chatHistory = new FakeElement();
  const references = [{
    packId: "icons",
    version: "1.0.0",
    contentHash: "a".repeat(64),
    name: "Icons",
    kind: "icon-collection" as const,
    label: "Icons @ 1.0.0",
    start: 4,
    end: 20,
  }];
  const prepareCalls: unknown[][] = [];
  const snapshot = {
    workspaceId: "workspace",
    revision: 1,
    kind: "icon-collection",
    brief: { product: { name: "Azure Icons" } },
    assets: [],
    creationTask: null,
  };
  const context = {
    chatHistory,
    packChatRequestActive: false,
    packIntakeRequestActive: false,
    packChatRequestId: null,
    packIntakeRequestId: null,
    packChatBusy: false,
    packChatWorkspaceSnapshot: snapshot,
    packIntakeState: null,
    packChatState: {
      workspaceId: snapshot.workspaceId,
      draft: "",
      messages: [{
        messageId: "message-failed",
        role: "user",
        status: "failed",
        requestId: "failed-request",
        text: "Use @Icons @ 1.0.0",
        createdAt: "2026-12-09T19:00:00.000Z",
        packReferences: references,
      }],
      changeSets: [],
    },
    packChatNotice: "",
    packChatActivityState: null,
    packChatActivityWidget: null,
    shouldCollapsePackChatFailure: () => false,
    currentPackOriginApprovalScope: () => null,
    document: {
      createElement: () => new FakeElement(),
      get activeElement() { return FakeElement.activeElement; },
    },
    textElement: (_tag: string, text: string) => new FakeElement(text),
    fluentIcon: () => new FakeElement(),
    fluentChatProgress: (text: string) => new FakeElement(text),
    renderChatMarkdown: (text: string) => new FakeElement(text),
    emptyState: (_icon: string, title: string) => new FakeElement(title),
    renderPackChatA2UISurface: () => new FakeElement(),
    renderPackIntakeA2UISurface: () => new FakeElement(),
    renderInlineBrowserOriginApprovals: () => [],
    renderPackChatChangeSet: () => new FakeElement(),
    button: (label: string, action: () => unknown) => new FakeElement(label, action),
    run: (action: () => unknown) => action(),
    preparePackChatMessage: (...args: unknown[]) => { prepareCalls.push(args); },
    preparePackIntakeMessage: () => {},
    rendererErrorText,
    chatMessageInput: { value: "", focus() {} },
    queuePackChatDraftSave: () => {},
    resizeChatComposer: () => {},
    composerValueBeforeInput: "",
    window: { demoCreator: { openExternalLink: async () => {} } },
  };
  const render = runInNewContext(`${code}; renderPackChatHistory`, context) as
    (previousScrollTop: number, scrollToEnd: boolean) => void;

  render(0, true);
  chatHistory.find("Retry")?.action?.();

  assert.deepEqual(prepareCalls, [[
    "Use @Icons @ 1.0.0",
    true,
    undefined,
    undefined,
    references,
  ]]);
});

test("Pack Chat suggestions fill the composer without sending", () => {
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "renderPackChatHistory");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const chatHistory = new FakeElement();
  const input = { value: "", focus() {} };
  let saves = 0;
  let sends = 0;
  const context = {
    chatHistory,
    packChatRequestActive: false,
    packIntakeRequestActive: false,
    packChatRequestId: null,
    packIntakeRequestId: null,
    packChatBusy: false,
    packChatWorkspaceSnapshot: {
      workspaceId: "workspace",
      revision: 1,
      kind: "icon-collection",
      brief: { product: { name: "Azure Icons" } },
      assets: [],
      creationTask: null,
    },
    packIntakeState: null,
    packChatState: { workspaceId: "workspace", draft: "", messages: [], changeSets: [] },
    packChatNotice: "",
    packChatActivityState: null,
    packChatActivityWidget: null,
    document: {
      createElement: () => new FakeElement(),
      get activeElement() { return FakeElement.activeElement; },
    },
    textElement: (_tag: string, text: string) => new FakeElement(text),
    fluentIcon: () => new FakeElement(),
    fluentChatProgress: (text: string) => new FakeElement(text),
    emptyState: (_icon: string, title: string) => new FakeElement(title),
    renderChatMarkdown: (text: string) => new FakeElement(text),
    renderPackChatA2UISurface: () => new FakeElement(),
    renderPackIntakeA2UISurface: () => new FakeElement(),
    renderInlineBrowserOriginApprovals: () => [],
    renderPackChatChangeSet: () => new FakeElement(),
    button: (label: string, action: () => unknown) => new FakeElement(label, action),
    run: (action: () => unknown) => action(),
    preparePackChatMessage: () => { sends += 1; },
    preparePackIntakeMessage: () => { sends += 1; },
    rendererErrorText,
    chatMessageInput: input,
    queuePackChatDraftSave: () => { saves += 1; },
    resizeChatComposer: () => {},
    composerValueBeforeInput: "",
    window: { demoCreator: { openExternalLink: async () => {} } },
  };
  const render = runInNewContext(`${code}; renderPackChatHistory`, context) as
    (previousScrollTop: number, scrollToEnd: boolean) => void;
  render(0, true);
  assert.match(chatHistory.textContent, /Ask about Azure Icons/u);
  assert.doesNotMatch(chatHistory.textContent, /Pack Chat uses this icon collection/u);
  chatHistory.find("Try the download again")?.action?.();
  assert.equal(input.value, "Try the download again");
  assert.equal(saves, 1);
  assert.equal(sends, 0);
});

test("Pack terminal outcomes finalize missing completion events without hiding failed tools", () => {
  const h = harness();
  const actions = runInNewContext(
    `${code}; ({finishPackChatActivity, packChatActivityOutcome})`,
    h.context,
  ) as {
    finishPackChatActivity(requestId: string, outcome: "complete" | "error" | "stopped"): void;
    packChatActivityOutcome(
      requestId: string,
      messages: Array<{ requestId: string; role: string; status: string }>,
    ): "complete" | "error" | "stopped" | undefined;
  };
  const activityContext = h.context as unknown as {
    packChatActivityState: {
      requestId: string;
      status: "running" | "complete" | "error" | "stopped";
      lastSequence: number;
      tools: Array<{ toolCallId: string; label: string; status: "running" | "complete" | "failed" | "stopped" }>;
    } | null;
  };
  activityContext.packChatActivityState = {
    requestId: "request-pack",
    status: "running",
    lastSequence: 2,
    tools: [
      { toolCallId: "failed", label: "Failed tool", status: "failed" },
      { toolCallId: "missed", label: "Unfinished tool", status: "running" },
    ],
  };
  const outcome = actions.packChatActivityOutcome("request-pack", [{
    requestId: "request-pack",
    role: "assistant",
    status: "failed",
  }]);
  assert.equal(outcome, "error");
  actions.finishPackChatActivity("request-pack", outcome!);
  assert.equal(activityContext.packChatActivityState?.status, "error");
  assert.deepEqual(activityContext.packChatActivityState?.tools.map((tool) => tool.status), [
    "failed",
    "failed",
  ]);
});

test("Pack finalization remounts a detached activity root", () => {
  const h = harness();
  let remounts = 0;
  const detached = {
    requestId: "request-detached",
    host: { isConnected: false },
    update() { assert.fail("A detached React root must not be updated."); },
  };
  const replacement = {
    host: { isConnected: true },
    update() {},
  };
  Object.assign(h.context, {
    packChatActivityState: {
      requestId: "request-detached",
      status: "running",
      lastSequence: 1,
      tools: [],
    },
    packChatActivityWidget: detached,
    packChatStreamNode: null,
    isActivityWidgetMounted: (widget: { host: { isConnected: boolean } }) => widget.host.isConnected,
    fluentPackChatActivity: () => { remounts += 1; return replacement; },
  });
  const finish = runInNewContext(`${code}; finishPackChatActivity`, h.context) as
    (requestId: string, outcome: "complete") => void;
  finish("request-detached", "complete");
  assert.equal(remounts, 1);
  const remounted = (h.context as unknown as {
    packChatActivityWidget: { host: unknown };
  }).packChatActivityWidget;
  assert.equal(remounted.host, replacement.host);
});

test("failed Pack Chat message shows warning and retries its saved text", () => {
  const parsed = ts.createSourceFile("index.ts", readFileSync("src/renderer/index.ts", "utf8"),
    ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "renderPackChatHistory");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const chatHistory = new FakeElement();
  const retried: unknown[][] = [];
  const snapshot = { workspaceId: "workspace", revision: 1 };
  const context = {
    chatHistory,
    packChatRequestActive: false,
    packIntakeRequestActive: false,
    packChatRequestId: null,
    packIntakeRequestId: null,
    packChatBusy: false,
    packChatWorkspaceSnapshot: snapshot,
    packIntakeState: null,
    packChatState: {
      workspaceId: snapshot.workspaceId,
      draft: "",
      messages: [
        { role: "user", status: "failed", text: "Retry this exact request", requestId: "request-failed" },
        { role: "assistant", status: "failed", text: "The Copilot runtime could not complete this request.", requestId: "request-failed" },
      ],
      changeSets: [],
    },
    packChatActivityState: null,
    packChatActivityWidget: null,
    document: { createElement: () => new FakeElement() },
    textElement: (_tag: string, text: string) => new FakeElement(text),
    fluentIcon: (_name: string, className: string) => Object.assign(new FakeElement(), { className }),
    fluentChatProgress: (text: string) => new FakeElement(text),
    renderChatMarkdown: (text: string) => new FakeElement(text),
    emptyState: (_icon: string, title: string) => new FakeElement(title),
    renderPackChatA2UISurface: () => new FakeElement(),
    renderPackIntakeA2UISurface: () => new FakeElement(),
    renderInlineBrowserOriginApprovals: () => [],
    renderPackChatChangeSet: () => new FakeElement(),
    button: (label: string, action: () => unknown) => new FakeElement(label, action),
    run: (action: () => unknown) => action(),
    preparePackChatMessage: (...args: unknown[]) => { retried.push(args); },
    preparePackIntakeMessage: (...args: unknown[]) => { retried.push(args); },
    rendererErrorText,
    currentPackOriginApprovalScope: () => `pack:${snapshot.workspaceId}`,
    window: { demoCreator: { openExternalLink: async () => {} } },
  };
  const render = runInNewContext(`${code}; renderPackChatHistory`, context) as
    (previousScrollTop: number, scrollToEnd: boolean) => void;

  render(0, true);
  const failed = chatHistory.children[0]!;
  assert.match(failed.className, /chat-message-failed/u);
  assert.doesNotMatch(failed.textContent, /Failed/u, "the user message does not repeat the failure");
  assert.equal(failed.find("Retry"), undefined);
  const reply = chatHistory.children[1]!;
  assert.match(reply.textContent, /Copilot runtime could not complete.*Failed/su);
  assert.ok(reply.find("Retry"));
  reply.find("Retry")?.action?.();
  assert.deepEqual(retried, [["Retry this exact request", true]]);
});

test("Save and return flushes intake text before the debounce timer", async () => {
  const h = intakeSaveHarness();
  h.context.chatMessageInput.value = "Text typed just before Save and return.";
  h.actions.queuePackChatDraftSave();

  const saved = await h.actions.savePackIntakeForReturn("intake");

  assert.deepEqual(h.calls, [
    "draft:Text typed just before Save and return.",
    "save-intake",
  ]);
  assert.equal(saved.draft, "Text typed just before Save and return.");
});

test("Save and return preserves a newer draft across delayed saves", async () => {
  let releaseFirstDraft!: (state: IntakeState) => void;
  let releaseIntakeSave!: (state: IntakeState) => void;
  let intakeSaveStarted!: () => void;
  const intakeSaveStartedPromise = new Promise<void>((resolve) => { intakeSaveStarted = resolve; });
  let revision = 1;
  const h = intakeSaveHarness({
    saveDraft: (draft) => draft === "First draft"
      ? new Promise((resolve) => { releaseFirstDraft = resolve; })
      : Promise.resolve({ intakeId: "intake", revision: ++revision, draft }),
    saveIntake: () => new Promise((resolve) => {
      releaseIntakeSave = resolve;
      intakeSaveStarted();
    }),
  });
  const runTimer = () => {
    const timerId = h.context.packChatDraftSaveTimer;
    assert.notEqual(timerId, null);
    const callback = h.timers.get(timerId!);
    assert.ok(callback);
    h.timers.delete(timerId!);
    h.context.packChatDraftSaveTimer = null;
    callback();
  };

  h.context.chatMessageInput.value = "First draft";
  h.actions.queuePackChatDraftSave();
  runTimer();
  const saving = h.actions.savePackIntakeForReturn("intake");
  h.context.chatMessageInput.value = "Newer draft before save";
  h.actions.queuePackChatDraftSave();
  releaseFirstDraft({ intakeId: "intake", revision: 2, draft: "First draft" });
  await intakeSaveStartedPromise;

  h.context.chatMessageInput.value = "Newest draft during save";
  h.actions.queuePackChatDraftSave();
  releaseIntakeSave({ intakeId: "intake", revision, draft: "Newer draft before save" });
  await assert.rejects(saving, /changed during save/u);
  assert.equal(h.context.packIntakeState.draft, "Newest draft during save");
  await h.actions.flushPackChatDraft();

  assert.deepEqual(h.calls, [
    "draft:First draft",
    "draft:Newer draft before save",
    "save-intake",
    "draft:Newest draft during save",
  ]);
});

test("Pack References close shows the editor decision and Stay keeps References selected", async () => {
  const h = harness();
  const renderedViews: string[] = [];
  h.context.m1dBrowserTabActive = true;
  h.context.render = () => { renderedViews.push(h.context.packView); };
  h.context.packExitGuard = async () => {
    assert.equal(renderedViews.at(-1), "editor");
    assert.equal(h.context.m1dBrowserTabActive, false);
    return false;
  };

  assert.equal(await h.actions.closePackWorkspace(), false);
  assert.deepEqual(renderedViews, ["editor", "references"]);
  assert.equal(h.context.packScreen, true);
  assert.equal(h.context.packView, "references");
  assert.equal(h.context.m1dBrowserTabActive, true);
});

test("late reference results cannot replace a newer workspace", async () => {
  const h = harness();
  let release!: (value: Array<{ referenceId: string; url: string }>) => void;
  h.api.packWorkspace.references = () => new Promise((resolve) => { release = resolve; });
  const loading = h.actions.updatePackWorkspace(h.snapshot);
  await Promise.resolve();
  await h.actions.updatePackWorkspace(null);
  release([{ referenceId: "old", url: "https://example.test/" }]);
  await loading;
  assert.equal(h.context.packSnapshot, null);
  assert.equal(h.context.packReferences.length, 0);
});

test("a Pack Chat request adopted from a tool status settles on its terminal stream event", async () => {
  const parsed = ts.createSourceFile("index.ts", readFileSync("src/renderer/index.ts", "utf8"),
    ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "startPackChatActivityTracking");
  assert.ok(declaration);
  const applyDeclaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "applyTrackedPackChatEvent");
  assert.ok(applyDeclaration);
  const code = ts.transpileModule(
    `${declaration.getText()}\n${applyDeclaration.getText()}`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } },
  ).outputText;
  const { endsAdoptedPackChatRequest } = await import("../src/shared/pack-chat-activity.js");
  const scope = { kind: "pack-workspace", workspaceKind: "icons", binding: { workspaceId: "workspace", expectedWorkspaceRevision: 3 } };
  // Main started the request at an older workspace revision than the one the renderer adopted it at.
  const requestBinding = { ...scope, binding: { workspaceId: "workspace", expectedWorkspaceRevision: 1 } };
  let listener: ((event: Record<string, unknown>) => void) | null = null;
  let settled = 0;
  const context = {
    document: { createElement: () => ({ className: "", dataset: {}, parentElement: null, append() {}, prepend() {} }) },
    stopPackChatActivityTracking: () => {},
    chatRequestStatus: { textContent: "" },
    packChatStreamText: "",
    packChatActivityState: null,
    packChatStreamNode: null,
    packChatActivityUnsubscribe: null,
    packChatAdoptedRequestId: "request-main",
    createPackChatActivityState: (requestId: string) => ({ requestId, status: "running", lastSequence: 0, tools: [] }),
    // A terminal event that the activity state ignores must still end the adopted request.
    applyPackChatActivityEvent: (state: Record<string, unknown>) => state,
    endsAdoptedPackChatRequest,
    settleAdoptedPackChatRequest: () => { settled += 1; },
    sameChatTaskBinding: (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right),
    markPackChatMessageAccepted: () => {},
    renderChatPanel: () => {},
    updatePackChatStreamNode: () => {},
    window: { demoCreator: { onChatStream: (next: typeof listener) => { listener = next; return () => {}; } } },
  };
  const start = runInNewContext(`${code}; startPackChatActivityTracking`, context) as
    (requestId: string, requestScope: unknown) => void;
  start("request-main", scope);
  listener!({ agent: "Pack", requestId: "request-main", sequence: 5, binding: requestBinding, type: "delta", delta: "x" });
  assert.equal(settled, 0);
  listener!({ agent: "Pack", requestId: "request-main", sequence: 6, binding: requestBinding, type: "complete", message: "Done." });
  assert.equal(settled, 1);
});

test("a main-started Pack request clears renderer busy state after adoption settles", async () => {
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const lifecycleNames = [
    "startPackChatActivityTracking",
    "applyTrackedPackChatEvent",
    "adoptActivePackChatRequest",
    "settleAdoptedPackChatRequest",
    "sendReviewedPackChat",
  ];
  const lifecycleCode = ts.transpileModule(
    lifecycleNames.map((name) => {
      const declaration = parsed.statements.find((item) =>
        ts.isFunctionDeclaration(item) && item.name?.text === name);
      assert.ok(declaration, `Missing ${name}`);
      return declaration.getText();
    }).join("\n"),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } },
  ).outputText;
  const { endsAdoptedPackChatRequest } =
    await import("../src/shared/pack-chat-activity.js");
  let streamListener: ((event: Record<string, unknown>) => void) | null = null;
  const binding = {
    workspaceId: "workspace",
    expectedWorkspaceRevision: 2,
    requestId: null,
    candidateId: null,
    expectedCandidateRevision: null,
    candidateHash: null,
    browserEpoch: null,
  };
  const terminalState = {
    schemaVersion: 1,
    revision: 2,
    workspaceId: "workspace",
    draft: "",
    messages: [],
    changeSets: [],
  };
  const context = {
    packChatBusy: false,
    packChatRequestActive: false,
    packChatRequestId: null as string | null,
    packChatRequestBinding: null as typeof binding | null,
    packChatAdoptedRequestId: null as string | null,
    packChatToolTaskId: null as string | null,
    packChatActivityState: null,
    packChatWorkspaceSnapshot: { workspaceId: "workspace" },
    packChatState: { ...terminalState, messages: [] },
    packChatStreamText: "",
    packChatStreamNode: null,
    packChatActivityUnsubscribe: null,
    chatRequestStatus: { textContent: "" },
    localVoiceController: null,
    packChatReview: {
      reviewId: "request-next",
      binding,
      message: "Continue the Pack.",
    } as unknown,
    chatMessageInput: { value: "" },
    chatMentions: [] as unknown[],
    packChatToolStatus: null,
    packChatNotice: "",
    shouldAdoptActivePackChatRequest,
    createPackChatActivityState: (requestId: string, scope: unknown) => ({
      requestId,
      binding: scope,
      status: "running",
      agent: "Pack",
      lastSequence: 0,
      tools: [],
    }),
    applyPackChatActivityEvent: (state: Record<string, unknown>) => state,
    endsAdoptedPackChatRequest,
    sameChatTaskBinding: () => true,
    getPackBrowserMessageError: () => null,
    getPackReferenceMessageError: () => null,
    queueChatHistoryBottom: () => {},
    clearAcceptedPackComposerDraft: () => false,
    resizeChatComposer: () => {},
    composerValueBeforeInput: "",
    rendererErrorText: (error: unknown) => error instanceof Error ? error.message : String(error),
    packChatActivityOutcome: () => "complete",
    finishPackChatActivity: () => {},
    stopPackChatActivityTracking: () => {},
    markPackChatMessageAccepted: () => {},
    updatePackChatStreamNode: () => {},
    renderChatPanel: () => {},
    refreshCopilotUsage: async () => {},
    replacePackChatState: (state: unknown) => {
      context.packChatState = state as typeof context.packChatState;
    },
    document: {
      createElement: () => ({
        className: "",
        append() {},
      }),
    },
    window: {
      setTimeout: (callback: () => void) => {
        callback();
        return 1;
      },
      demoCreator: {
        onChatStream: (listener: typeof streamListener) => {
          streamListener = listener;
          return () => {};
        },
        loadPackChat: async () => terminalState,
      },
    },
  };
  let nextSendCount = 0;
  (context.window.demoCreator as {
    sendPackChat?: (request: unknown) => Promise<unknown>;
  }).sendPackChat = async () => {
    nextSendCount += 1;
    return {
      ...terminalState,
      messages: [
        {
          role: "user",
          requestId: "request-next",
          status: "complete",
        },
        {
          role: "assistant",
          requestId: "request-next",
          status: "complete",
        },
      ],
    };
  };
  const lifecycle = runInNewContext(
    `${lifecycleCode}; ({
      adopt: adoptActivePackChatRequest,
      settle: settleAdoptedPackChatRequest,
      send: sendReviewedPackChat
    })`,
    context,
  ) as {
    adopt(request: unknown): void;
    settle(): void;
    send(): Promise<void>;
  };
  const request = {
    workspaceId: "workspace",
    workspaceKind: "icons",
    requestId: "request-main",
    startedAt: "2026-12-05T18:00:00.000Z",
    binding,
    message: "Open iconcloud.design",
    events: [],
  };

  lifecycle.adopt(request);
  assert.equal(context.packChatBusy, false);
  assert.equal(context.packChatRequestActive, true);
  assert.ok(streamListener);

  (streamListener as unknown as (event: Record<string, unknown>) => void)({
    agent: "Pack",
    requestId: "request-main",
    sequence: 1,
    binding: { kind: "pack-workspace", workspaceKind: "icons", binding },
    type: "complete",
    message: "Opened the Pack source.",
  });
  assert.equal(context.packChatBusy, false);
  assert.equal(context.packChatRequestActive, false);
  await lifecycle.send();
  assert.equal(nextSendCount, 1);
});

test("adopted Pack continuation keeps Stop enabled and stops from the composer", async () => {
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const functionNames = [
    "adoptActivePackChatRequest",
    "renderPackChatControls",
    "sendCurrentChatRequest",
    "stopPackChatRequest",
  ];
  const javascript = ts.transpileModule(functionNames.map((name) => {
    const declaration = parsed.statements.find((item) =>
      ts.isFunctionDeclaration(item) && item.name?.text === name);
    assert.ok(declaration, `Missing ${name}`);
    return declaration.getText();
  }).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const elements = new Map<string, FakeElement>();
  const element = (id: string) => {
    const item = elements.get(id) ?? new FakeElement();
    item.id = id;
    elements.set(id, item);
    return item;
  };
  const binding = {
    workspaceId: "workspace",
    expectedWorkspaceRevision: 2,
    requestId: null,
    candidateId: null,
    expectedCandidateRevision: null,
    candidateHash: null,
    browserEpoch: null,
  };
  const terminalState = {
    schemaVersion: 1,
    revision: 2,
    workspaceId: "workspace",
    draft: "",
    messages: [],
    changeSets: [],
  };
  const sendButton = element("chat-send");
  const stopButton = element("chat-stop");
  const stopButtonHost = element("chat-stop-host");
  const input = Object.assign(new FakeElement(), { value: "", disabled: false });
  let stopCount = 0;
  let latestSendLabel = "";
  let render = () => {};
  const context = {
    packScreen: true,
    packIntakeState: null,
    packChatWorkspaceSnapshot: { workspaceId: "workspace", revision: 2 },
    packChatState: terminalState,
    packLibraryChatState: null,
    packLandingChatDraft: "",
    packIntakeRequestActive: false,
    packLibraryChatRequestActive: false,
    packChatRequestActive: false,
    packChatAdmissionPending: false,
    packChatBusy: false,
    packChatRequestId: null as string | null,
    packChatRequestBinding: null as typeof binding | null,
    packChatAdoptedRequestId: null as string | null,
    packChatToolTaskId: null as string | null,
    packChatActivityState: null,
    packChoiceResolutionInFlight: false,
    packBrowserAllSitesEnabled: false,
    packChatNotice: "",
    copilotReady: true,
    selectedModelId: "model-live",
    chatBusy: false,
    localVoiceController: null,
    chatMessageInput: input,
    composerValueBeforeInput: "",
    chatModeSelect: { disabled: true },
    chatContextSummary: element("chat-context-summary"),
    chatContextButton: element("chat-context-button"),
    chatContextMenu: element("chat-context-menu"),
    chatImageTiles: element("chat-image-tiles"),
    chatStateStatus: element("chat-state-status"),
    chatPreview: element("chat-preview"),
    chatRequestStatus: element("chat-request-status"),
    retryChatStateButton: element("retry-chat-state"),
    chatMentionTokensContainer: element("chat-mention-tokens"),
    chatStopButton: stopButton,
    chatStopButtonHost: stopButtonHost,
    shouldAdoptActivePackChatRequest,
    parsePackSlashCommand,
    getPackBrowserMessageError: () => null,
    getPackReferenceMessageError: () => null,
    renderChatMentionPicker: () => {},
    renderMentionTokens: () => {},
    getMentionOptions: () => [],
    markComposerDraftChange: () => {},
    resizeChatComposer: () => {},
    startPackChatActivityTracking: () => {},
    markPackChatMessageAccepted: () => {},
    updatePackChatStreamNode: () => {},
    finishPackChatActivity: () => {},
    packChatActivityOutcome: () => "cancelled",
    stopPackChatActivityTracking: () => {},
    refreshCopilotUsage: async () => {},
    replacePackChatState: (state: unknown) => {
      context.packChatState = state as typeof terminalState;
    },
    settleAdoptedPackChatRequest: () => {},
    updateFluentButton: (target: FakeElement, update: {
      disabled?: boolean;
      ariaLabel?: string;
    }) => {
      target.disabled = Boolean(update.disabled);
      if (target.id === "chat-send") latestSendLabel = update.ariaLabel ?? "";
    },
    mustGet: (selector: string) => element(selector.slice(1)),
    renderChatPanel: () => render(),
    rendererErrorText,
    stopPackIntakeRequest: async () => {},
    runSlashToolOrModeCommand: async () => {},
    isClearChatCommand: () => false,
    isHomeDestination: () => false,
    packLibraryChatRequestId: null,
    preparePackIntakeMessage: async () => {},
    preparePackChatMessage: async () => {},
    preparePackLibraryChatMessage: async () => {},
    window: {
      demoCreator: {
        stopPackChat: async () => {
          stopCount += 1;
          return terminalState;
        },
      },
    },
  };
  const actions = runInNewContext(`${javascript}; ({
    adopt: adoptActivePackChatRequest,
    render: renderPackChatControls,
    send: sendCurrentChatRequest,
    stop: stopPackChatRequest
  })`, context) as {
    adopt(request: unknown): void;
    render(): void;
    send(source?: "keyboard" | "submit", event?: SubmitEvent): Promise<void>;
    stop(force?: boolean): Promise<void>;
  };
  render = actions.render;
  actions.adopt({
    workspaceId: "workspace",
    workspaceKind: "icons",
    requestId: "request-main",
    startedAt: "2026-12-05T18:00:00.000Z",
    binding,
    message: "Continue the Pack.",
    events: [],
  });

  assert.equal(context.packChatBusy, false);
  assert.equal(context.packChatRequestActive, true);
  assert.equal(sendButton.disabled, true);
  assert.equal(latestSendLabel, "Send steering message");
  assert.equal(stopButton.disabled, false);
  assert.equal(stopButtonHost.hidden, false);

  await actions.stop(true);
  assert.equal(stopCount, 1);
  assert.equal(context.packChatRequestActive, false);
  assert.equal(context.packChatBusy, false);
});
