import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";

const source = readFileSync("src/renderer/index.ts", "utf8");
const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
const names = ["updatePackWorkspace", "openPackReference", "closePackWorkspace",
  "runPackOperation", "renderPackReferencePanel", "renderPackChatLiveCard",
  "iconWorkspaceBinding", "queuePackChatDraftSave", "flushPackChatDraft", "savePackIntakeForReturn",
  "preparePackChatMessage", "preparePackIntakeMessage", "renderPackChatA2UISurface"];
const declarations = names.map((name) => {
  const declaration = parsed.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === name);
  assert.ok(declaration, `Missing ${name}`);
  return declaration.getText();
}).join("\n");
const code = ts.transpileModule(declarations, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
}).outputText;

type IntakeState = { intakeId: string; revision: number; draft: string };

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
  children: FakeElement[] = [];
  id = "";
  className = "";
  hidden = false;
  text = "";
  style = { minHeight: "" };
  constructor(readonly label = "", readonly action?: () => unknown) {}
  append(...children: FakeElement[]) { this.children.push(...children); }
  replaceChildren(...children: FakeElement[]) { this.children = children; }
  addEventListener() {}
  setAttribute() {}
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
    closePackIconCollection: async (binding: unknown) => {
      closedIconBindings.push(binding);
      return true;
    },
    referenceBrowser: {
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
    packScreen: true, packSnapshot: null as typeof snapshot | null,
    packExitGuard: null as (() => Promise<boolean>) | null,
    packOwner: null as typeof owner | null, packReferences: [] as unknown[],
    packReferenceGeneration: 0, packView: "references", packNotice: "",
    packChatBusy: false, packChatRequestActive: false, packIntakeRequestActive: false,
    packChatState: null as any, packChatDraftSaveTimer: null, packChatDraftSaveOperation: null,
    packChatDraftGeneration: 0, packReturnComposer: null, packChatNotice: "",
    packChatWorkspaceSnapshot: null as typeof snapshot | null,
    packIntakeState: null, packIntakeReview: null,
    packChatWorkspaceId: "", packChatReview: null as unknown,
    modelChoices: [],
    chatLiveCard,
    localVoiceController: null,
    usedPackChatA2UIActions: new Set<string>(),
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
    m1dBrowserAgentState: { browserId: null, sharing: false, error: null },
    m1dOpeningClosePending: new Set<string>(), m1dDialogs: { busy: false },
    m1dAddressValue: "",
    updateM1dCleanupButton: () => {}, clearM1dPageData: () => {}, navigationNotice: () => null,
    render: () => {}, closeM1dReferenceBrowser: async () => {},
    disposePackCreator: null, packCreatorHost: null, packEditorPanel: null,
    packReferencePanel: null, packTabs: [],
    packAddress: "https://example.test/", packBusy: false, packOperation: null,
    flushPackChatDraft: async () => {},
    cancelVoiceBeforeComposerSwitch: () => true,
    document: { createElement: () => new FakeElement() },
    textElement: (_tag: string, text: string) => new FakeElement(text),
    makeSection: (name: string) => new FakeElement(name),
    inputField: () => new FakeElement("address"),
    labelFor: (_label: string, input: FakeElement) => input,
    button: (label: string, action: () => unknown) => new FakeElement(label, action),
    run: async (action: () => unknown) => action(),
    renderChatPanel: () => {},
  };
  const actions = runInNewContext(`${code}; ({updatePackWorkspace, openPackReference, closePackWorkspace, renderPackReferencePanel, renderPackChatLiveCard, renderPackChatA2UISurface})`, context) as {
    updatePackWorkspace(value: typeof snapshot | null): Promise<void>;
    openPackReference(referenceId: string): Promise<void>;
    closePackWorkspace(): Promise<boolean>;
    renderPackReferencePanel(page: FakeElement): void;
    renderPackChatLiveCard(): void;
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
  await panel.find("Open in browser")?.action?.();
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
    normalizeBrowserAddress: (value: string) => value ? "https://iconcloud.design/" : null,
    openSharedBrowser: async () => {
      context.m1dReferenceBrowserState = { kind: "ready" };
    },
    navigateM1dReferenceBrowser: async (_value: string) => {},
  };
  const submit = runInNewContext(`${code}; submitM1dBrowserAddress`, context) as
    (value: string) => Promise<void>;
  let navigated = "";
  context.navigateM1dReferenceBrowser = async (value: string) => { navigated = value; };

  await submit("iconcloud.design");

  assert.equal(context.m1dReferenceBrowserState?.kind, "ready");
  assert.equal(navigated, "iconcloud.design");
});

test("Pack browser sharing controls are enabled for a ready owned page", async () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const names = ["appendBrowserAgentControls", "updateM1dReferenceBrowserPanel"];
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
    setAttribute(name: string, value: string) { this.attributes.set(name, value); }
    addEventListener() {}
    querySelector(selector: string) { return selector === "#m1d-browser-overflow-menu" ? null : null; }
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
  const context = {
    packScreen: true,
    m1dBrowserAgentState: sharedState,
    m1dBrowserOperationPending: false,
    document: {
      createElement: () => new Element(),
      querySelector: () => null,
    },
    browserIconButton: (label: string, _icon: string, _action: () => unknown, disabled: boolean, id?: string) => {
      const item = new Element();
      item.disabled = disabled;
      item.id = id ?? label;
      buttons.set(item.id, item);
      return item;
    },
    button,
    textElement: (_tag: string, text: string) => Object.assign(new Element(), { textContent: text }),
    stopSharingBrowserAgent: async () => {},
    shareBrowserWithAgent: async () => {},
    handoffM1dBrowser: async () => {},
    browserSafetyDialog: { showModal() {} },
    closeM1dPopup: async () => {},
    closeM1dReferenceBrowser: async () => {},
    fluentIcon: () => new Element(),
    HTMLElement: Element,
    HTMLButtonElement: Element,
    m1dReferenceBrowserState: browserState,
    m1dBrowserCleanup: {},
    m1dPageAcquisitionRequest: null,
    m1dCancelledPageRequestId: null,
    updateFluentButton: (item: Element, options: { disabled: boolean }) => { item.disabled = options.disabled; },
  };
  const append = runInNewContext(`${code}; appendBrowserAgentControls`, context) as
    (panel: Element, toolbar: Element, state: typeof browserState) => void;
  append(panel, toolbar, browserState);

  assert.equal(buttons.get("m1d-browser-share")?.disabled, false);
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
      { id: "answer", component: "Button", child: "label" },
      { id: "label", component: "Text", text: "Use the overview surface" },
    ],
  };
  h.actions.renderPackChatA2UISurface(surface);
  const action = h.a2uiOptions!;
  assert.equal(action.isActionCurrent!("answerQuestion", "answer"), true);
  action.onAction!("answerQuestion", "answer");
  assert.equal(h.context.chatMessageInput.value, "Use the overview surface");
  assert.equal(action.isActionCurrent!("answerQuestion", "answer"), false);
  action.onAction!("answerQuestion", "answer");
  assert.equal(h.context.chatMessageInput.value, "Use the overview surface");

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
  const sent: unknown[] = [];
  const context = {
    window: { demoCreator: {
      preparePackChat: async (request: unknown) => { sent.push(request); return {}; },
      loadPackChat: async () => chatState,
    } },
    packChatWorkspaceSnapshot: snapshot,
    packChatState: chatState,
    packChatBusy: false,
    copilotReady: true,
    selectedModelId: "model-live",
    localVoiceController: null,
    packChatDraftSaveTimer: null,
    packChatReview: null,
    packChatNotice: "",
    chatMessageInput: { value: "Use the edited Canvas values." },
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
  };
  const actions = runInNewContext(`${code}; ({preparePackChatMessage})`, context) as {
    preparePackChatMessage(): Promise<void>;
  };

  await actions.preparePackChatMessage();
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [{
    binding: { workspaceId: "workspace", expectedWorkspaceRevision: 2 },
    message: "Use the edited Canvas values.",
    modelId: "model-live",
  }]);
});

test("Pack intake Send uses the scope revision saved by the Canvas flush", async () => {
  const intake = { intakeId: "intake", revision: 1, draft: "" };
  let latestIntake = intake;
  const sent: unknown[] = [];
  const context = {
    window: {
      clearTimeout: () => {},
      demoCreator: {
        preparePackIntake: async (request: unknown) => { sent.push(request); return {}; },
        getPackIntake: async () => latestIntake,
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
    packChatNotice: "",
    chatMessageInput: { value: "Use the edited scope." },
    renderChatPanel: () => {},
    disposePackCreator: {
      flushCanvasEdits: async () => {
        latestIntake = { ...intake, revision: 2 };
        Object.assign(context, { packIntakeState: latestIntake });
        return true;
      },
      refresh: () => {},
    },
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

test("cleanup failure blocks leaving until cleanup is complete", async () => {
  const h = harness();
  h.cleanup.add("browser");
  await assert.rejects(h.actions.closePackWorkspace(), /Finish browser cleanup/);
  assert.equal(h.context.packScreen, true);
  h.cleanup.delete("browser");
  await h.actions.closePackWorkspace();
  assert.equal(h.context.packScreen, false);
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

test("workspace review discloses the exact model prompt and selected evidence", () => {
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

  assert.equal(h.chatLiveCard.find("Show exact request")?.label, "Show exact request");
  assert.equal(h.chatLiveCard.find(prompt)?.label, prompt);
  assert.equal(h.chatLiveCard.find("Selected evidence (1)")?.label, "Selected evidence (1)");
  assert.match(h.chatLiveCard.textContent, new RegExp(selectedReference.replaceAll("/", "\\/")));
  assert.match(h.chatLiveCard.textContent, new RegExp(selectedEvidence));
  assert.doesNotMatch(h.chatLiveCard.textContent, new RegExp(unselectedEvidence));
  assert.equal(JSON.stringify(JSON.parse(prompt).canvasChanges).includes("After sign in."), true);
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
