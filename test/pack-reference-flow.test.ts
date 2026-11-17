import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";

const source = readFileSync("src/renderer/index.ts", "utf8");
const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
const names = ["updatePackWorkspace", "openPackReference", "closePackWorkspace",
  "runPackOperation", "renderPackReferencePanel", "renderPackChatLiveCard",
  "queuePackChatDraftSave", "flushPackChatDraft", "savePackIntakeForReturn"];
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
    packChatWorkspaceSnapshot: null,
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
    window: { demoCreator: api },
    packScreen: true, packSnapshot: null as typeof snapshot | null,
    packExitGuard: null as (() => Promise<boolean>) | null,
    packOwner: null as typeof owner | null, packReferences: [] as unknown[],
    packReferenceGeneration: 0, packView: "references", packNotice: "",
    packChatBusy: false, packChatRequestActive: false, packIntakeRequestActive: false,
    packChatState: null, packChatDraftSaveTimer: null, packChatDraftSaveOperation: null,
    packChatDraftGeneration: 0, packReturnComposer: null, packChatNotice: "",
    packChatWorkspaceSnapshot: null,
    packIntakeState: null, packIntakeReview: null,
    packChatWorkspaceId: "", packChatReview: null as unknown,
    modelChoices: [],
    chatLiveCard,
    localVoiceController: null,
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
    chatMessageInput: { focus() {} },
    renderChatPanel: () => {},
  };
  const actions = runInNewContext(`${code}; ({updatePackWorkspace, openPackReference, closePackWorkspace, renderPackReferencePanel, renderPackChatLiveCard})`, context) as {
    updatePackWorkspace(value: typeof snapshot | null): Promise<void>;
    openPackReference(referenceId: string): Promise<void>;
    closePackWorkspace(): Promise<boolean>;
    renderPackReferencePanel(page: FakeElement): void;
    renderPackChatLiveCard(): void;
  };
  return { owner, snapshot, state, api, context, actions, closed, cleanup, ownedRequests, chatLiveCard };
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

test("a stale owner during opening closes the browser rather than showing it", async () => {
  const h = harness();
  let release!: (value: typeof h.state) => void;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => { started = resolve; });
  h.api.referenceBrowser.stateV3 = () => new Promise((resolve) => { release = resolve; started(); });
  await h.actions.updatePackWorkspace(h.snapshot);
  const opening = h.actions.openPackReference("ref");
  await ready;
  h.context.packSnapshot = { ...h.snapshot, revision: 2 };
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
