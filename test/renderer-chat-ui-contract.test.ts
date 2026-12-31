import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Listbox, Option } from "@fluentui/react-components";
import {
  DocumentRegular, GlobeRegular, LinkRegular, SquareMultipleRegular,
} from "@fluentui/react-icons";
import * as ts from "typescript";
import { buildStoryDiff } from "../src/shared/chat.js";
import type { Story } from "../src/shared/model.js";
import { finalizePackChatActivity } from "../src/shared/pack-chat-activity.js";
import { rendererErrorText } from "../src/renderer/renderer-error-text.js";

type TestContext = Record<string, unknown>;
type TestFunction = (...args: unknown[]) => unknown;
type RendererDiffEntry = {
  id: string;
  kind: "added" | "changed" | "moved" | "removed";
  label: string;
  subject: "cue" | "action";
  cueId: string;
  actionId?: string;
  before?: string;
  after?: string;
};
type RendererReviewCursor = {
  candidateId: string;
  projectId: string;
  editionId: string;
  projectVersion: string;
  changeId: string;
};

async function readSource(file: string): Promise<string> {
  const ref = process.env.RENDERER_UI_SOURCE_REF;
  if (ref) {
    return execFileSync("git", ["show", `${ref}:src/renderer/${file}`], { encoding: "utf8" });
  }
  return readFile(path.join(process.cwd(), "src", "renderer", file), "utf8");
}

function findFunction(source: string, name: string): ts.FunctionDeclaration {
  const file = ts.createSourceFile("renderer.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === name
  );
  assert.ok(declaration && ts.isFunctionDeclaration(declaration), `Expected function ${name}.`);
  return declaration;
}

function loadFunction(source: string, name: string, context: TestContext): TestFunction {
  context.rendererErrorText ??= rendererErrorText;
  context.isHomeDestination ??= () => !context.project || context.homeSelected === true;
  context.displayedProjectSessionId ??= () => context.currentChatSessionId ?? "";
  context.getActiveChatStream ??= () => context.chatStream ?? null;
  context.renderParentChatTaskList ??= () => null;
  context.fluentIcon ??= () => rendererMockNode("icon");
  context.actionFormDraft ??= null;
  context.reviewSavePendingEditionId ??= null;
  context.editionReviewExpanded ??= new Set();
  context.updatePlanReviewControls ??= () => {};
  context.updateReviewCopyControls ??= () => {};
  context.welcomeChatLoadGeneration ??= 0;
  context.welcomeRenderedMessageNodes ??= new Map();
  context.attachWelcomeCompletedActivity ??= () => {};
  context.updateWelcomeChatStreamNode ??= () => {};
  context.createPackChatActivityState ??= (requestId: string, scope: unknown) => ({
    requestId, scope, status: "running", lastSequence: 0, tools: []
  });
  context.applyPackChatActivityEvent ??= (state: unknown) => state;
  context.finalizePackChatActivity ??= finalizePackChatActivity;
  context.fluentPackChatActivity ??= () => ({ host: {}, update() {} });
  context.bindPackConversationWorkspace ??= () => {};
  context.chatMessageInput ??= { value: "" };
  context.packIntakeState ??= null;
  context.packMentionChoices ??= [];
  context.packMentionChoicesLoaded ??= false;
  context.isChatAtBottom ??= () => true;
  context.packConversation ??= { state: { selected: null, replyToTask: false } };
  context.disposePackCreator ??= null;
  context.refreshActivePackChatRequest ??= () => {};
  context.liveAgentBrowserId = typeof context.liveAgentBrowserId === "function"
    ? context.liveAgentBrowserId
    : () => null;
  context.acceptedPackReferenceKey ??= (reference: { packId: string; version: string; contentHash: string }) =>
    `${reference.packId}@${reference.version}:${reference.contentHash}`;
  context.acceptedPackReferenceLabel ??= (reference: { packId: string; name: string; version: string }, references: Array<typeof reference>) =>
    `${reference.name} ${reference.version}${references.filter((item) =>
      item.name === reference.name && item.version === reference.version).length > 1 ? ` (${reference.packId})` : ""}`;
  context.acceptedPackKindLabel ??= (kind: string) =>
    kind === "icon-collection" ? "Icon Pack" : "Component Pack";
  context.acceptedPackItemLabel ??= (reference: { kind: string; itemCount?: number }) =>
    `${reference.itemCount ?? 0} ${reference.kind === "icon-collection" ? "icons" : "components"}`;
  context.sameStringSet ??= (left: string[], right: string[]) =>
    left.length === right.length && new Set(left).size === left.length &&
    left.every((value) => right.includes(value));
  context.attachCompletedChatActivity ??= () => {};
  context.reconcileChatNodes ??= (nodes: unknown[]) => {
    const history = context.chatHistory as { children: unknown[] } | undefined;
    if (history) history.children.splice(0, history.children.length, ...nodes);
  };
  context.captureActivityFocus ??= () => undefined;
  context.restoreActivityFocus ??= () => {};
  context.resolvePackDraftAfterLoad ??= (saved: string, before: string, current: string) =>
    ({ draft: current || saved || before, persist: current !== "" });
  context.setPackComposerDraft ??= (draft: string) => {
    const input = context.chatMessageInput as { value: string } | undefined;
    if (input) input.value = draft;
  };
  context.restoreChatComposerControls ??= () => {};
  context.isActivityWidgetMounted ??= (widget: { host: { isConnected: boolean }; isMounted?(): boolean }) =>
    widget.isMounted?.() ?? widget.host.isConnected;
  if (["applyChatProposal", "applyChatBatchProposal", "discardChatCandidate", "discardChatBatchCandidate"].includes(name)) {
    context.chatState ??= { messages: [] };
    context.chatProposalHistory ??= new Map();
    context.chatRenderedMessageNodes ??= new Map();
    loadFunction(source, "retireChatProposal", context);
  }
  const declaration = findFunction(source, name);
  const javascript = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  runInNewContext(`${javascript}\nglobalThis.__rendererFunction = ${name};`, context);
  return context.__rendererFunction as TestFunction;
}

test("Pack draft load keeps text typed while workspace state was loading", async () => {
  const source = await readSource("index.ts");
  const resolve = loadFunction(source, "resolvePackDraftAfterLoad", {});

  const typed = resolve("saved before load", "", "typed during load") as
    { draft: string; persist: boolean };
  assert.equal(typed.draft, "typed during load");
  assert.equal(typed.persist, true);
  const loaded = resolve("saved after load", "", "") as
    { draft: string; persist: boolean };
  assert.equal(loaded.draft, "saved after load");
  assert.equal(loaded.persist, false);
});

test("Pack state replies cannot replace a newer draft on the same target", async () => {
  const source = await readSource("index.ts");
  const merge = loadFunction(source, "mergePackChatDraft", {});

  assert.equal(merge("older saved text", "newer typed text", true), "newer typed text");
  assert.equal(merge("target saved text", "previous target text", false), "target saved text");
});

test("a stale Pack workspace response cannot close the current owner's workspace", async () => {
  const source = await readSource("index.ts");
  const closeOwners: unknown[] = [];
  const previousOwner = { workspaceId: "pack-a", revision: 0, ownerGeneration: 1 };
  const currentOwner = { workspaceId: "pack-b", revision: 3, ownerGeneration: 2 };
  const currentSnapshot = { workspaceId: "pack-b", revision: 3 };
  let owner = previousOwner;
  let finishPreviousReferences!: (references: unknown[]) => void;
  let previousReferencesStarted!: () => void;
  const started = new Promise<void>((resolve) => { previousReferencesStarted = resolve; });
  const previousReferences = new Promise<unknown[]>((resolve) => { finishPreviousReferences = resolve; });
  const currentReferences = [{ referenceId: "current-reference", url: "https://example.com/current" }];
  const context: TestContext = {
    HTMLElement: (globalThis as { HTMLElement?: unknown }).HTMLElement ?? class {},
    packReferenceGeneration: 0,
    packScreen: true,
    packSnapshot: null,
    packOwner: null,
    packReferences: [],
    packChatState: null,
    packChatWorkspaceId: "",
    packChatReview: null,
    packIntakeState: null,
    packChatWorkspaceSnapshot: null,
    packChatToolStatus: null,
    packChatToolTaskId: null,
    chatMessageInput: { value: "" },
    composerValueBeforeInput: "",
    packNotice: "",
    resizeChatComposer() {},
    render() {},
    window: { demoCreator: {
      loadPackChat: async () => ({ draft: "" }),
      packWorkspace: {
      owner: async () => owner,
      references: async (requestedOwner: { workspaceId: string }) => {
        if (requestedOwner.workspaceId === previousOwner.workspaceId) {
          previousReferencesStarted();
          return previousReferences;
        }
        return currentReferences;
      },
      close: async (owner: unknown) => { closeOwners.push(owner); return true; }
    } } }
  };
  loadFunction(source, "packChatWorkspaceBinding", context);
  const updatePackWorkspace = loadFunction(source, "updatePackWorkspace", context);
  assert.match(source, /onWorkspaceChange:\s*\(snapshot\)\s*=>\s*\{\s*if \(snapshot && "kind" in snapshot\)[\s\S]*?void updatePackWorkspace\(snapshot\)/);

  const previousUpdate = updatePackWorkspace({ workspaceId: "pack-a", revision: 0 }) as Promise<void>;
  await started;
  owner = currentOwner;
  await updatePackWorkspace(currentSnapshot);
  finishPreviousReferences([{ referenceId: "stale-reference", url: "https://example.com/stale" }]);
  await previousUpdate;

  assert.equal(context.packSnapshot, currentSnapshot);
  assert.equal(context.packOwner, currentOwner);
  assert.equal(context.packReferences, currentReferences);
  assert.equal(context.packChatWorkspaceId, "pack-b");
  assert.equal(context.packNotice, "");
  assert.deepEqual(closeOwners, []);
});

type RendererMockNode = {
  id: string;
  tag: string;
  className: string;
  name: string;
  title: string;
  disabled: boolean;
  hidden: boolean;
  draggable: boolean;
  value: string;
  tabIndex: number;
  focused: boolean;
  attributes: Record<string, string>;
  scrollOptions?: { block: string };
  text?: string;
  dataset: Record<string, string>;
  children: RendererMockNode[];
  parentElement?: { children: RendererMockNode[] } | undefined;
  action?: () => void;
  classList: {
    add(...names: string[]): void;
    remove(...names: string[]): void;
    toggle(name: string, force?: boolean): void;
  };
  addEventListener(type: string, listener: (...args: unknown[]) => void): void;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  append(...items: RendererMockNode[]): void;
  prepend(...items: RendererMockNode[]): void;
  replaceChildren(...items: RendererMockNode[]): void;
  remove(): void;
  querySelectorAll(): RendererMockNode[];
  focus(): void;
  scrollIntoView(options: { block: string }): void;
}

function rendererMockNode(tag: string): RendererMockNode {
  return {
    id: "",
    tag,
    className: "",
    name: "",
    title: "",
    disabled: false,
    hidden: false,
    draggable: false,
    value: "",
    tabIndex: -1,
    focused: false,
    attributes: {},
    dataset: {},
    children: [],
    classList: { add: () => {}, remove: () => {}, toggle: () => {} },
    addEventListener() {},
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; },
    append(...items) {
      for (const item of items) item.parentElement = this;
      this.children.push(...items);
    },
    prepend(...items) {
      for (const item of items) item.parentElement = this;
      this.children.unshift(...items);
    },
    replaceChildren(...items) {
      this.children = [];
      this.append(...items);
    },
    remove() {
      const parent = this.parentElement;
      if (parent) {
        const index = parent.children.indexOf(this);
        if (index >= 0) parent.children.splice(index, 1);
      }
      this.parentElement = undefined;
    },
    querySelectorAll() { return []; },
    focus() { this.focused = true; },
    scrollIntoView(options) { this.scrollOptions = options; }
  };
}

function rendererMockText(node: RendererMockNode): string {
  return [node.text, ...node.children.map(rendererMockText)].filter(Boolean).join(" ");
}

function chat41Stories(): { before: Story; after: Story; changes: RendererDiffEntry[] } {
  const before: Story = {
    cues: [
      {
        id: "cue-a",
        narration: "Before narration\nComponent reference: authored note",
        componentRef: { packId: "hidden-before", packVersion: "1.0", componentId: "before" },
        actions: [
          { id: "action-a", kind: "click", summary: "Before summary", target: "None" },
          { id: "action-b", kind: "scroll", summary: "Keep", target: "Viewport" },
          { id: "action-removed", kind: "type", summary: "Remove this action", target: "Old target" }
        ]
      },
      { id: "cue-b", narration: "Second cue", actions: [] }
    ]
  };
  const after = structuredClone(before);
  const firstCue = after.cues[0]!;
  firstCue.narration = "After narration\nComponent reference: authored update";
  firstCue.componentRef = { packId: "hidden-after", packVersion: "2.0", componentId: "after" };
  firstCue.actions[0]!.summary = "None";
  delete firstCue.actions[0]!.target;
  firstCue.actions.splice(1, 1);
  firstCue.actions.splice(1, 0, {
    id: "action-new",
    kind: "select",
    summary: "Choose row",
    target: "None"
  });
  firstCue.actions.splice(2, 1);
  after.cues.splice(1, 0, {
    id: "cue-new",
    narration: "New cue",
    componentRef: { packId: "hidden-added", packVersion: "1.0", componentId: "added" },
    actions: [{ id: "action-new-cue", kind: "click", summary: "Open item", target: "Card" }]
  });
  const movedAction = structuredClone(before.cues[0]!.actions[1]!);
  movedAction.kind = "select";
  movedAction.summary = "Moved and edited";
  movedAction.target = "New target";
  after.cues[2]!.actions.unshift(movedAction);
  return {
    before,
    after,
    changes: buildStoryDiff(before, after)
  };
}

function createChat41RendererContext(before: Story, after: Story, changes: RendererDiffEntry[]): {
  candidate: {
    candidateId: string;
    projectId: string;
    projectVersion: string;
    editionId: string;
    story: Story;
    diff: RendererDiffEntry[];
    rendererReviewCursor?: RendererReviewCursor;
  };
  edition: {
    id: string;
    name: string;
    story: Story;
    referenceIds: string[];
    reviewState: "draft";
  };
  context: TestContext;
  nodes: RendererMockNode[];
  buttons: RendererMockNode[];
  notices: string[];
} {
  const edition = {
    id: "edition-1",
    name: "Launch",
    story: structuredClone(before),
    referenceIds: [],
    reviewState: "draft" as const
  };
  const project = { id: "project-1", editions: [edition] };
  const candidate: {
    candidateId: string;
    projectId: string;
    projectVersion: string;
    editionId: string;
    story: Story;
    diff: RendererDiffEntry[];
    rendererReviewCursor?: RendererReviewCursor;
  } = {
    candidateId: "candidate-1",
    projectId: "project-1",
    projectVersion: "revision-1",
    editionId: "edition-1",
    story: structuredClone(after),
    diff: changes
  };
  const nodes: RendererMockNode[] = [];
  const buttons: RendererMockNode[] = [];
  const notices: string[] = [];
  const context: TestContext = {
    document: {
      createElement: (tag: string) => {
        const node = rendererMockNode(tag);
        nodes.push(node);
        return node;
      },
      getElementById: (id: string) => nodes.find((node) => node.id === id) ?? null
    },
    project,
    chatCandidate: candidate,
    chatBatchCandidate: null,
    chatAppliedChange: null,
    projectConflict: false,
    version: "revision-1",
    view: { kind: "project" },
    isDirty: () => false,
    isWorkspaceBusy: () => false,
    textElement: (_tag: string, text: string, className = "") =>
      Object.assign(rendererMockNode("text"), { text, className }),
    fluentIcon: () => rendererMockNode("icon"),
    button: (label: string, action: () => void) => {
      const node = Object.assign(rendererMockNode("button"), { text: label, action });
      buttons.push(node);
      return node;
    },
    makeSection: (title: string, description: string) => {
      const section = rendererMockNode("section");
      section.append(
        Object.assign(rendererMockNode("text"), { text: title }),
        Object.assign(rendererMockNode("text"), { text: description })
      );
      return section;
    },
    cueInsertion: (_edition: unknown, index: number) => {
      const node = rendererMockNode("cue-insertion");
      node.dataset.savedPosition = String(index);
      return node;
    },
    actionInsertion: (_edition: unknown, _cue: unknown, index: number) => {
      const node = rendererMockNode("action-insertion");
      node.dataset.savedPosition = String(index);
      return node;
    },
    renderCue: (_edition: unknown, cue: { id: string }) => {
      const node = rendererMockNode("saved-cue");
      node.dataset.cueId = cue.id;
      return node;
    },
    renderAction: (_edition: unknown, cue: { id: string }, action: { id: string }) => {
      const node = rendererMockNode("saved-action");
      node.dataset.cueId = cue.id;
      node.dataset.actionId = action.id;
      return node;
    },
    inputField: () => rendererMockNode("input"),
    labelFor: (label: string) => Object.assign(rendererMockNode("label"), { text: label }),
    selectCanvasItem: () => {},
    moveCue: () => {},
    removeCue: () => {},
    changed: () => {},
    chatState: null,
    render: () => {},
    setNotice: (message: string) => notices.push(message)
  };
  return { candidate, edition, context, nodes, buttons, notices };
}

test("mention suggestions use a direct Fluent listbox with named, typed options", async () => {
  const source = await readSource("fluent.ts");
  const declaration = findFunction(source, "FluentMentionListView");
  assert.match(declaration.getText(), /\bListbox\b/);
  assert.match(declaration.getText(), /\bOption\b/);
  assert.doesNotMatch(declaration.getText(), /\b(?:Dropdown|Combobox)\b/);

  const selected: string[] = [];
  const view = loadFunction(source, "FluentMentionListView", {
    React,
    Listbox,
    Option,
    DocumentRegular,
    GlobeRegular,
    LinkRegular,
    SquareMultipleRegular,
  }) as (props: unknown) => React.ReactElement<{
    id: string;
    "aria-label": string;
    children: React.ReactNode;
    onOptionSelect(event: unknown, data: { optionValue?: string }): void;
  }>;
  const element = view({
    controller: {
      options: [
        { value: "edition:one", label: "Launch", kind: "edition", detail: "saved story" },
        { value: "reference:brief", label: "Brief", kind: "reference", detail: "document · context only" },
        { value: "browser:tab", label: "Shared browser tab", kind: "browser", detail: "shared page" },
        { value: `pack:icons@1.0.0:${"a".repeat(64)}`, label: "Icons @ 1.0.0",
          kind: "pack", detail: "12 icons" }
      ],
      activeValue: "edition:one",
      disabled: false,
      onSelect: (value: string) => selected.push(value)
    }
  });
  assert.equal(element.type, Listbox);
  assert.equal(element.props["aria-label"], "Available chat context");
  assert.equal(element.props.id, "chat-mention-listbox");
  const options = React.Children.toArray(element.props.children) as React.ReactElement[];
  assert.equal(options.length, 4);
  assert.ok(options.every((option) => option.type === Option));
  element.props.onOptionSelect({}, { optionValue: "reference:brief" });
  element.props.onOptionSelect({}, { optionValue: `pack:icons@1.0.0:${"a".repeat(64)}` });
  assert.deepEqual(selected, [
    "reference:brief",
    `pack:icons@1.0.0:${"a".repeat(64)}`,
  ]);

  const markup = renderToStaticMarkup(element);
  assert.match(markup, /role="listbox"/);
  assert.match(markup, /role="option"/);
  assert.match(markup, /Launch/);
  assert.match(markup, /Edition/);
  assert.match(markup, /Brief/);
  assert.match(markup, /Reference/);
  assert.match(markup, /Shared browser tab/);
  assert.match(markup, /Browser/);
  assert.match(markup, /Icons @ 1.0.0/);
  assert.match(markup, /Icon Pack/);
});

test("mention options keep stable IDs, disambiguate duplicate names, and filter by name or type", async () => {
  const source = await readSource("index.ts");
  const context: TestContext = {
    packScreen: false,
    project: {
      name: "Demo",
      editions: [
        { id: "edition-1", name: "Launch" },
        { id: "edition-2", name: "Launch" }
      ],
      references: [
        { id: "reference-1", title: "Brief", uri: "file:brief", kind: "document" },
        { id: "reference-2", title: "Brief", uri: "file:brief-2", kind: "notes" },
        { id: "reference-blocked", title: "Blocked", uri: "file:blocked", kind: "video" }
      ]
    },
    getReferenceRepresentation: (reference: { id: string }) =>
      reference.id === "reference-blocked" ? null : { type: "notes" }
  };
  loadFunction(source, "getMentionDisplayLabel", context);
  const getOptions = loadFunction(source, "getMentionOptions", context);
  const filter = loadFunction(source, "filterChatMentionOptions", context);
  const options = getOptions() as Array<{ value: string; label: string; kind: string; detail: string }>;

  assert.deepEqual(Array.from(options, (option) => option.value), [
    "edition:edition-1",
    "edition:edition-2",
    "reference:reference-1",
    "reference:reference-2"
  ]);
  assert.notEqual(options[0]?.label, options[1]?.label);
  assert.notEqual(options[2]?.label, options[3]?.label);
  assert.equal(options[0]?.kind, "edition");
  assert.match(options[2]?.detail ?? "", /context only/);
  assert.deepEqual(
    JSON.parse(JSON.stringify(filter(options, "REFERENCE 2"))).map((option: { value: string }) => option.value),
    ["reference:reference-2"]
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(filter(options, "launch"))).map((option: { value: string }) => option.value),
    ["edition:edition-1", "edition:edition-2"]
  );
});

test("Pack mentions use the actual shared browser and reject stale or unshared tabs", async () => {
  const source = await readSource("index.ts");
  const state = {
    kind: "ready",
    browserId: "browser-current",
    ownerGeneration: 7,
    navigationGeneration: 4,
    pageRevision: 9,
    navigationStatus: "loaded",
    address: "https://example.test/icons",
  };
  const context: TestContext = {
    packScreen: true,
    packIntakeState: { intakeId: "intake", revision: 0 },
    packChatWorkspaceSnapshot: null,
    packOwner: null,
    m1dReferenceBrowserState: state,
    m1dBrowserAgentState: { browserId: state.browserId, sharing: true, error: null },
    isAllowedPublicReferenceUrl: (value: string) => /^https?:\/\//u.test(value),
    URL,
    project: null,
    packMentionChoices: [],
    chatMentions: [],
    chatMessageInput: { value: "Create from @Shared browser tab" },
  };
  loadFunction(source, "validPackBrowserMention", context);
  loadFunction(source, "sameValidPackBrowserMention", context);
  loadFunction(source, "getPackBrowserMentionError", context);
  const options = loadFunction(source, "getMentionOptions", context)() as Array<{
    value: string;
    label: string;
    kind: string;
    detail: string;
  }>;
  assert.deepEqual(JSON.parse(JSON.stringify(options)), [{
    value: "browser:browser-current",
    label: "Shared browser tab",
    kind: "browser",
    detail: "shared page",
  }]);

  const mention = {
    kind: "browser",
    browserId: state.browserId,
    ownerGeneration: state.ownerGeneration,
    navigationGeneration: state.navigationGeneration,
    pageRevision: state.pageRevision,
    address: state.address,
    label: "Shared browser tab",
    start: 12,
    end: 31,
  };
  context.chatMentions = [mention];
  assert.equal(loadFunction(source, "getPackBrowserMentionError", context)(), null);

  context.m1dBrowserAgentState = { browserId: state.browserId, sharing: false, error: null };
  assert.match(
    loadFunction(source, "getPackBrowserMentionError", context)() as string,
    /closed, unshared, or changed/u,
  );
  context.m1dBrowserAgentState = { browserId: state.browserId, sharing: true, error: null };
  context.m1dReferenceBrowserState = { ...state, pageRevision: state.pageRevision + 1 };
  assert.equal(loadFunction(source, "getPackBrowserMentionError", context)(), null);
  context.m1dReferenceBrowserState = { ...state, ownerGeneration: state.ownerGeneration + 1 };
  assert.match(
    loadFunction(source, "getPackBrowserMentionError", context)() as string,
    /closed, unshared, or changed/u,
  );
  context.m1dReferenceBrowserState = { ...state, navigationStatus: "failed" };
  assert.match(
    loadFunction(source, "getPackBrowserMentionError", context)() as string,
    /closed, unshared, or changed/u,
  );
  context.m1dReferenceBrowserState = { ...state, kind: "stopped" };
  assert.match(
    loadFunction(source, "getPackBrowserMentionError", context)() as string,
    /closed, unshared, or changed/u,
  );
});

test("Component Pack mention picker selects exact icon Pack versions by keyboard and pointer", async () => {
  const source = await readSource("index.ts");
  const hash = "a".repeat(64);
  const choices = [
    { packId: "pack-one", version: "1.0.0", contentHash: hash, name: "Shared Icons", kind: "icon-collection", itemCount: 10 },
    { packId: "pack-two", version: "1.0.0", contentHash: "b".repeat(64), name: "Shared Icons", kind: "icon-collection", itemCount: 20 },
  ];
  const options = loadFunction(source, "getMentionOptions", {
    packScreen: true,
    packChatWorkspaceSnapshot: { workspaceId: "workspace", revision: 1 },
    packMentionChoices: choices,
    validPackBrowserMention: () => null,
    project: null,
  })() as Array<{ value: string; label: string; detail: string }>;
  assert.equal(options.length, 2);
  assert.match(options[0]!.detail, /10 icons/u);
  assert.match(options[1]!.detail, /20 icons/u);
  assert.notEqual(options[0]!.value, options[1]!.value);

  const mentions: unknown[] = [];
  const input = {
    value: "Use @",
    focus() {},
    setSelectionRange() {},
  };
  const context = {
    mentionInsertionRange: { start: 4, end: 5 },
    chatMentions: mentions,
    chatMessageInput: input,
    composerValueBeforeInput: input.value,
    packScreen: true,
    packMentionChoices: choices,
    validPackBrowserMention: () => null,
    project: null,
    isHomeDestination: () => false,
    updateMentionRanges: () => {},
    markComposerDraftChange: () => {},
    closeMentionPicker: () => {},
    resizeChatComposer: () => {},
    recordComposerSelection: () => {},
    renderChatPanel: () => {},
    setNotice: () => {},
    getMentionDisplayLabel: () => null,
    getReferenceRepresentation: () => null,
  };
  const insert = loadFunction(source, "insertChatMention", context);
  insert(options[0]!.value);
  assert.equal(input.value, "Use ");
  assert.deepEqual(JSON.parse(JSON.stringify(mentions))[0], {
    kind: "pack", packId: "pack-one", version: "1.0.0", contentHash: hash,
    packName: "Shared Icons", packKind: "icon-collection",
    label: "Shared Icons 1.0.0 (pack-one)", start: 4, end: 4,
  });
  const serialize = loadFunction(source, "currentPackReferences", {
    chatMessageInput: { value: input.value },
    chatMentions: mentions,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(serialize(input.value))), [{
    packId: "pack-one",
    version: "1.0.0",
    contentHash: hash,
    name: "Shared Icons",
    kind: "icon-collection",
    label: "Shared Icons 1.0.0 (pack-one)",
    start: 4,
    end: 4,
  }]);
});

test("delayed accepted Pack choices cannot update another workspace", async () => {
  const source = await readSource("index.ts");
  let finish!: (value: unknown[]) => void;
  const pending = new Promise<unknown[]>((resolve) => { finish = resolve; });
  const context: TestContext = {
    packScreen: true,
    packReferenceGeneration: 1,
    packChatWorkspaceSnapshot: {
      workspaceId: "workspace-a", revision: 1,
      schemaVersion: 1,
    },
    packMentionChoices: [],
    packMentionChoicesLoaded: false,
    packChatNotice: "",
    chatMentionPicker: { hidden: true },
    renderChatMentionPicker: () => {},
    renderMentionTokens: () => {},
    renderChatPanel: () => {},
    rendererErrorText: (error: unknown) => String(error),
    window: { demoCreator: { listAcceptedPackReferences: () => pending } },
  };
  loadFunction(source, "packChatWorkspaceBinding", context);
  const refresh = loadFunction(source, "refreshPackMentionChoices", context);
  const work = refresh({
    workspaceId: "workspace-a",
    expectedWorkspaceRevision: 1,
    requestId: null,
    candidateId: null,
    expectedCandidateRevision: null,
    candidateHash: null,
    browserEpoch: null,
  }, 1) as Promise<void>;
  context.packReferenceGeneration = 2;
  context.packChatWorkspaceSnapshot = {
    workspaceId: "workspace-b", revision: 0, schemaVersion: 1,
  };
  finish([{ packId: "late", version: "1.0.0", contentHash: "a".repeat(64) }]);
  await work;
  assert.equal((context.packMentionChoices as unknown[]).length, 0);
  assert.equal(context.packMentionChoicesLoaded, false);
});

test("same-workspace revisions refresh accepted Pack choices after Chat is loaded", async () => {
  const source = await readSource("index.ts");
  const refreshes: Array<{ workspaceId: string; expectedWorkspaceRevision: number }> = [];
  const snapshot = { workspaceId: "workspace", revision: 2, schemaVersion: 1 };
  const context: TestContext = {
    packReferenceGeneration: 0,
    packSnapshot: null,
    packOwner: null,
    packReferences: [],
    packScreen: true,
    packIntakeState: null,
    packChatWorkspaceId: "workspace",
    packChatWorkspaceSnapshot: snapshot,
    packChatState: { workspaceId: "workspace", draft: "", revision: 1 },
    packChatReview: null,
    packView: "editor",
    packChatToolStatus: null,
    packChatToolTaskId: null,
    packChatNotice: "",
    render: () => {},
    refreshPackMentionChoices: async (
      binding: { workspaceId: string; expectedWorkspaceRevision: number },
    ) => { refreshes.push(binding); },
    packChatWorkspaceBinding: (value: typeof snapshot) => ({
      workspaceId: value.workspaceId,
      expectedWorkspaceRevision: value.revision,
    }),
    window: { demoCreator: {
      packWorkspace: {
        owner: async () => ({
          workspaceId: "workspace", revision: 2, ownerGeneration: 3,
        }),
        references: async () => [],
      },
    } },
  };
  const update = loadFunction(source, "updatePackWorkspace", context);
  await update(snapshot);
  assert.equal(refreshes.length, 1);
  assert.equal(refreshes[0]!.workspaceId, "workspace");
  assert.equal(refreshes[0]!.expectedWorkspaceRevision, 2);
});

test("loading Pack choices rerenders controls to enable the mention action", async () => {
  const source = await readSource("index.ts");
  let renders = 0;
  const snapshot = { workspaceId: "workspace", revision: 1, schemaVersion: 1 };
  const context: TestContext = {
    packScreen: true,
    packReferenceGeneration: 7,
    packChatWorkspaceSnapshot: snapshot,
    packMentionChoices: [],
    packMentionChoicesLoaded: false,
    packChatNotice: "",
    packChatWorkspaceBinding: (value: typeof snapshot) => ({
      workspaceId: value.workspaceId,
      expectedWorkspaceRevision: value.revision,
      requestId: null,
      candidateId: null,
      expectedCandidateRevision: null,
      candidateHash: null,
      browserEpoch: null,
    }),
    window: { demoCreator: {
      listAcceptedPackReferences: async () => [{
        packId: "fixture-icons",
        version: "1.0.0",
        contentHash: "a".repeat(64),
        name: "Fixture Icons",
        iconCount: 1,
      }],
    } },
    renderChatMentionPicker: () => {},
    renderMentionTokens: () => {},
    renderChatPanel: () => { renders++; },
    rendererErrorText: (error: unknown) => String(error),
  };
  const refresh = loadFunction(source, "refreshPackMentionChoices", context);
  const binding = (context.packChatWorkspaceBinding as (
    value: typeof snapshot,
  ) => unknown)(snapshot);
  await refresh(binding, 7);
  assert.equal(context.packMentionChoicesLoaded, true);
  assert.equal((context.packMentionChoices as unknown[]).length, 1);
  assert.equal(renders, 1);
});

test("switching Pack canvas tabs keeps the shared browser active", async () => {
  const source = await readSource("index.ts");
  let changed = 0;
  let stopped = 0;
  const context: TestContext = {
    packScreen: true,
    m1dBrowserTabActive: true,
    m1dReferenceBrowserState: { browserId: "browser-tab" },
    m1dBrowserAgentState: { browserId: "browser-tab", sharing: true, error: null },
    stopSharingBrowserAgent: async () => { stopped += 1; },
  };
  const leave = loadFunction(source, "leaveBrowserBeforeCanvasChange", context);

  leave(() => { changed += 1; });

  assert.equal(changed, 1);
  assert.equal(stopped, 0);
});

test("browser takeover revokes first and claims manual control after fresh confirmation", async () => {
  const source = await readSource("index.ts");
  const ready = {
    kind: "ready",
    browserId: "browser",
    ownerGeneration: 4,
    controlState: "app",
    controlEpoch: 7,
    active: true,
    visible: true,
    overlayHidden: false,
    manualInputEnabled: false,
  };
  type Options = {
    taskBound?: boolean;
    operationPending?: boolean;
    acquisitionPending?: boolean;
    overlay?: boolean;
    share?: (calls: string[], context: TestContext) => Promise<Record<string, unknown>>;
    stateV3?: (
      calls: string[],
      phase: number,
      context: TestContext,
    ) => Promise<Record<string, unknown>>;
    state?: (calls: string[], context: TestContext) => Promise<Record<string, unknown>>;
    takeOver?: (calls: string[], context: TestContext) => Promise<Record<string, unknown>>;
  };
  const run = async (options: Options = {}) => {
    const calls: string[] = [];
    let phase = 0;
    const context: TestContext = {
      m1dReferenceBrowserState: { ...ready, overlayHidden: options.overlay === true },
      m1dBrowserAgentState: { sharing: true, browserId: "browser", error: null },
      m1dPageAcquisitionPending: options.acquisitionPending === true,
      m1dBrowserOperationPending: options.operationPending === true,
      m1dBrowserOperationPromise: null,
      m1dBrowserOpening: null,
      m1dBrowserTakeoverPending: null,
      m1dDialogs: { busy: false },
      m1dBrowserNotice: "",
      updateM1dReferenceBrowserPanel: () => {},
      focusM1dBrowserAfterTakeover: async () => { calls.push("focus"); },
      window: { demoCreator: {
        browserAgent: {
          share: async () => {
            calls.push("share:false");
            return options.share?.(calls, context) ??
              { sharing: false, browserId: "browser", error: null };
          },
        },
        referenceBrowser: {
          stateV3: async () => {
            calls.push("stateV3");
            phase++;
            return options.stateV3?.(calls, phase, context) ?? (phase === 1
              ? { ...ready, overlayHidden: options.overlay === true }
              : {
                  ...ready,
                  controlState: "manual",
                  controlEpoch: 8,
                  manualInputEnabled: true,
                });
          },
          state: async () => {
            calls.push("state");
            return options.state?.(calls, context) ?? {
              kind: "ready",
              protocolVersion: 2,
              browserId: "browser",
              ownerGeneration: 4,
              controlState: "agent",
              controlEpoch: 7,
              taskBound: options.taskBound ?? false,
              visible: true,
              overlayHidden: false,
            };
          },
          takeOver: async () => {
            calls.push("takeover");
            return options.takeOver?.(calls, context) ?? {
              kind: "ready",
              protocolVersion: 2,
              browserId: "browser",
              ownerGeneration: 4,
              controlState: "manual",
              controlEpoch: 8,
              taskBound: options.taskBound ?? false,
            };
          },
        },
      } },
    };
    const takeover = loadFunction(source, "takeOverBrowserAgent", context);
    await takeover("browser");
    return { context, calls };
  };

  for (const taskBound of [false, true]) {
    const { context, calls } = await run({ taskBound });
    assert.deepEqual(calls, ["share:false", "stateV3", "state", "takeover", "stateV3", "focus"]);
    assert.equal(
      (context.m1dReferenceBrowserState as { controlState: string }).controlState,
      "manual",
    );
  }

  for (const gated of [
    { operationPending: true },
    { acquisitionPending: true },
    { overlay: true },
  ]) {
    const { context, calls } = await run(gated);
    assert.deepEqual(calls, ["share:false"]);
    assert.match(String(context.m1dBrowserNotice), /take control again/);
    assert.equal((context.m1dBrowserAgentState as { sharing: boolean }).sharing, false);
  }

  const revokeFailed = await run({
    share: async () => { throw new Error("revoke failed concretely"); },
  });
  assert.deepEqual(revokeFailed.calls, ["share:false"]);
  assert.equal(revokeFailed.context.m1dBrowserNotice, "revoke failed concretely");

  const nativeFailed = await run({
    takeOver: async () => { throw new Error("native takeover failed"); },
  });
  assert.deepEqual(nativeFailed.calls, [
    "share:false", "stateV3", "state", "takeover",
  ]);
  assert.equal(nativeFailed.context.m1dBrowserNotice, "native takeover failed");
  assert.equal(nativeFailed.context.m1dReferenceBrowserState !== null, true);

  for (const bad of [
    { controlEpoch: 9 },
    { ownerGeneration: 5 },
    { controlState: "stopped", kind: "stopped" },
  ]) {
    const result = await run({
      state: async (calls) => ({
        kind: "ready",
        protocolVersion: 2,
        browserId: "browser",
        ownerGeneration: 4,
        controlState: "agent",
        controlEpoch: 7,
        taskBound: false,
        visible: true,
        overlayHidden: false,
        ...bad,
      }),
    });
    assert.equal(result.calls.includes("takeover"), false);
  }

  const staleNativeOwner = await run({
    takeOver: async () => ({
      kind: "ready",
      protocolVersion: 2,
      browserId: "browser",
      ownerGeneration: 5,
      controlState: "manual",
      controlEpoch: 8,
      taskBound: false,
    }),
  });
  assert.equal(staleNativeOwner.calls.includes("focus"), false);
  assert.equal(
    (staleNativeOwner.context.m1dReferenceBrowserState as { controlState: string }).controlState,
    "app",
  );

  const delayedCalls: string[] = [];
  let release!: () => void;
  const revoke = new Promise<void>((resolve) => { release = resolve; });
  const delayedContext: TestContext = {
    m1dReferenceBrowserState: ready,
    m1dBrowserAgentState: { sharing: true, browserId: "browser", error: null },
    m1dPageAcquisitionPending: false,
    m1dBrowserOperationPending: true,
    m1dBrowserOpening: null,
    m1dBrowserTakeoverPending: null,
    m1dBrowserNotice: "",
    m1dDialogs: { busy: false },
    updateM1dReferenceBrowserPanel: () => {},
    window: { demoCreator: {
      browserAgent: { share: async () => {
        delayedCalls.push("share:false");
        await revoke;
        return { sharing: false, browserId: "browser", error: null };
      } },
      referenceBrowser: {},
    } },
  };
  const delayedTakeover = loadFunction(source, "takeOverBrowserAgent", delayedContext);
  const first = delayedTakeover("browser") as Promise<void>;
  const second = delayedTakeover("browser") as Promise<void>;
  await Promise.resolve();
  const receiveState = loadFunction(source, "receiveBrowserAgentState", delayedContext);
  receiveState({ sharing: false, browserId: "browser", error: null });
  assert.equal((delayedContext.m1dBrowserAgentState as { sharing: boolean }).sharing, true);
  assert.deepEqual(delayedCalls, ["share:false"]);
  release();
  await Promise.all([first, second]);
  assert.equal((delayedContext.m1dBrowserAgentState as { sharing: boolean }).sharing, false);

  let releaseOld!: () => void;
  const oldRevocation = new Promise<void>((resolve) => { releaseOld = resolve; });
  const replacementCalls: string[] = [];
  const replacementContext: TestContext = {
    m1dReferenceBrowserState: ready,
    m1dBrowserAgentState: { sharing: true, browserId: "browser", error: null },
    m1dPageAcquisitionPending: false,
    m1dBrowserOperationPending: false,
    m1dBrowserOpening: null,
    m1dBrowserTakeoverPending: null,
    m1dBrowserNotice: "",
    m1dDialogs: { busy: false },
    updateM1dReferenceBrowserPanel: () => {},
    window: { demoCreator: {
      browserAgent: { share: async () => {
        replacementCalls.push("share:false");
        const ownerGeneration = (
          replacementContext.m1dReferenceBrowserState as { ownerGeneration: number }
        ).ownerGeneration;
        if (ownerGeneration === 4) await oldRevocation;
        return { sharing: false, browserId: "browser", error: null };
      } },
      referenceBrowser: {
        stateV3: async () => ({
          ...(replacementContext.m1dReferenceBrowserState as Record<string, unknown>),
        }),
        state: async () => ({
          kind: "ready",
          protocolVersion: 2,
          browserId: "browser",
          ownerGeneration: (
            replacementContext.m1dReferenceBrowserState as { ownerGeneration: number }
          ).ownerGeneration,
          controlState: "agent",
          controlEpoch: 7,
          taskBound: false,
          visible: true,
          overlayHidden: false,
        }),
        takeOver: async () => {
          replacementCalls.push("takeover:new-owner");
          replacementContext.m1dReferenceBrowserState = {
            ...ready,
            ownerGeneration: 5,
            controlState: "manual",
            controlEpoch: 8,
            manualInputEnabled: true,
          };
          return {
            kind: "ready",
            protocolVersion: 2,
            browserId: "browser",
            ownerGeneration: 5,
            controlState: "manual",
            controlEpoch: 8,
          };
        },
      },
    } },
    focusM1dBrowserAfterTakeover: async () => { replacementCalls.push("focus"); },
  };
  const replacementTakeover = loadFunction(
    source,
    "takeOverBrowserAgent",
    replacementContext,
  );
  const oldOwner = replacementTakeover("browser") as Promise<void>;
  await Promise.resolve();
  replacementContext.m1dReferenceBrowserState = { ...ready, ownerGeneration: 5 };
  const newOwner = replacementTakeover("browser") as Promise<void>;
  for (let attempt = 0; attempt < 10 &&
      !replacementCalls.includes("takeover:new-owner"); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.equal(replacementCalls.includes("takeover:new-owner"), true);
  releaseOld();
  await Promise.all([oldOwner, newOwner]);
  assert.equal(replacementCalls.filter((call) => call === "share:false").length, 2);
  assert.equal(replacementCalls.includes("focus"), true);

  const replacement = await run({
    share: async () => {
      return { sharing: false, browserId: "browser", error: null };
    },
    stateV3: async (_calls, phase) => {
      if (phase === 1) {
        return { ...ready, ownerGeneration: 5 };
      }
      return { ...ready, controlState: "manual", controlEpoch: 8, manualInputEnabled: true };
    },
  });
  assert.equal(replacement.calls.includes("takeover"), false);
  assert.equal(
    (replacement.context.m1dReferenceBrowserState as { controlState: string }).controlState,
    "app",
  );

  const replacementDuringRevoke = await run({
    share: async (_calls, context) => {
      context.m1dReferenceBrowserState = {
        ...(context.m1dReferenceBrowserState as Record<string, unknown>),
        ownerGeneration: 5,
      };
      return { sharing: false, browserId: "browser", error: null };
    },
  });
  assert.deepEqual(replacementDuringRevoke.calls, ["share:false"]);

  const replacementDuringNative = await run({
    takeOver: async (_calls, context) => {
      context.m1dReferenceBrowserState = {
        ...(context.m1dReferenceBrowserState as Record<string, unknown>),
        ownerGeneration: 5,
      };
      return {
        kind: "ready",
        browserId: "browser",
        ownerGeneration: 4,
        controlState: "manual",
        controlEpoch: 8,
      };
    },
  });
  assert.equal(replacementDuringNative.calls.includes("stateV3", 4), false);
  assert.equal(replacementDuringNative.calls.includes("focus"), false);

  const replacementDuringConfirmation = await run({
    stateV3: async (_calls, phase, context) => {
      if (phase === 1) return { ...ready };
      context.m1dReferenceBrowserState = {
        ...(context.m1dReferenceBrowserState as Record<string, unknown>),
        ownerGeneration: 5,
      };
      return {
        ...ready,
        controlState: "manual",
        controlEpoch: 8,
        manualInputEnabled: true,
      };
    },
  });
  assert.equal(replacementDuringConfirmation.calls.includes("focus"), false);
  assert.equal(
    (replacementDuringConfirmation.context.m1dReferenceBrowserState as {
      ownerGeneration: number;
    }).ownerGeneration,
    5,
  );

  const inputStillBlocked = await run({
    stateV3: async (_calls, phase) => ({
      ...ready,
      ...(phase === 1
        ? {}
        : {
            controlState: "manual",
            controlEpoch: 8,
            manualInputEnabled: false,
          }),
    }),
  });
  assert.equal(inputStillBlocked.calls.includes("focus"), false);
  assert.equal(
    (inputStillBlocked.context.m1dReferenceBrowserState as { controlState: string }).controlState,
    "app",
  );
  assert.match(String(inputStillBlocked.context.m1dBrowserNotice), /not confirmed/);

  const replacementAfterNative = await run({
    takeOver: async () => {
      throw new Error("native unavailable");
    },
  });
  assert.equal(replacementAfterNative.calls.includes("focus"), false);
});

test("mention keyboard navigation selects a visible row without sending", async () => {
  const source = await readSource("index.ts");
  const options = [
    { value: "edition:one" },
    { value: "reference:two" }
  ];
  let listOptions = options;
  let selectedValue = "edition:one";
  let scrollCount = 0;
  const attributes = new Map<string, string>();
  const context: TestContext = {
    visibleChatMentionOptions: options,
    activeChatMentionValue: selectedValue,
    chatMentionList: {
      disabled: false,
      setOptions: (next: typeof options, active: string) => {
        listOptions = next;
        selectedValue = active;
      },
      querySelector: () => ({
        id: `option-${selectedValue}`,
        scrollIntoView: ({ block }: { block: string }) => {
          assert.equal(block, "nearest");
          scrollCount++;
        }
      })
    },
    chatMessageInput: {
      setAttribute: (name: string, value: string) => attributes.set(name, value),
      removeAttribute: (name: string) => attributes.delete(name)
    },
    chatMentionPicker: { hidden: false },
    insertChatMention: (value: string) => { selectedValue = value; },
    closeMentionPicker: () => { context.chatMentionPicker = { hidden: true }; },
    sendChatRequest: () => { throw new Error("Mention selection must not send."); }
  };
  loadFunction(source, "setActiveChatMention", context);
  const move = loadFunction(source, "moveChatMentionSelection", context);
  const handle = loadFunction(source, "handleChatMentionKeydown", context);
  const key = (keyName: string) => ({
    key: keyName,
    prevented: false,
    preventDefault() { this.prevented = true; }
  });

  const down = key("ArrowDown");
  assert.equal(handle(down), true);
  assert.equal(down.prevented, true);
  assert.equal(selectedValue, "reference:two");
  assert.equal(attributes.get("aria-activedescendant"), "option-reference:two");
  assert.equal(scrollCount, 1);
  assert.equal(listOptions.length, 2);

  const up = key("ArrowUp");
  handle(up);
  assert.equal(selectedValue, "edition:one");
  assert.equal(scrollCount, 2);

  let sent = 0;
  context.sendChatRequest = () => { sent++; };
  const enter = key("Enter");
  handle(enter);
  assert.equal(enter.prevented, true);
  assert.equal(selectedValue, "edition:one");
  assert.equal(sent, 0);

  (context.chatMentionList as { disabled: boolean }).disabled = true;
  const disabledEnter = key("Enter");
  assert.equal(handle(disabledEnter), true);
  assert.equal(disabledEnter.prevented, true);
  assert.equal(selectedValue, "edition:one");

  const escape = key("Escape");
  assert.equal(handle(escape), true);
  assert.equal(escape.prevented, true);
  assert.equal((context.chatMentionPicker as { hidden: boolean }).hidden, true);
  assert.match(source, /if \(handleChatMentionKeydown\(event\)\) \{\s*return;/);
});

test("IME composition bypasses mention selection and chat send handling", async () => {
  const source = await readSource("index.ts");
  const options = [
    { value: "edition:one", label: "Launch", kind: "edition", detail: "saved story" },
    { value: "reference:two", label: "Brief", kind: "reference", detail: "context only" }
  ];
  const insertions: string[] = [];
  let sends = 0;
  const context: TestContext = {
    visibleChatMentionOptions: options,
    activeChatMentionValue: "edition:one",
    chatMentionPicker: { hidden: false },
    chatMentionList: {
      disabled: false,
      setOptions: () => {},
      querySelector: () => ({ id: "active-option", scrollIntoView: () => {} })
    },
    chatMessageInput: {
      setAttribute: () => {},
      removeAttribute: () => {}
    },
    chatImeComposing: false,
    insertChatMention: (value: string) => insertions.push(value),
    closeMentionPicker: () => {
      context.chatMentionPicker = { hidden: true };
    },
    sendChatRequest: () => sends++,
    run: (action: () => void) => action()
  };
  loadFunction(source, "setActiveChatMention", context);
  loadFunction(source, "moveChatMentionSelection", context);
  loadFunction(source, "handleChatMentionKeydown", context);
  const handle = loadFunction(source, "handleChatMessageKeydown", context);
  const key = (name: string, values: Record<string, unknown> = {}) => ({
    key: name,
    repeat: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    isComposing: false,
    keyCode: 0,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
    ...values
  });

  for (const event of [key("ArrowDown", { isComposing: true }), key("Enter", { isComposing: true })]) {
    handle(event);
    assert.equal(event.defaultPrevented, false);
    assert.equal(context.activeChatMentionValue, "edition:one");
  }
  context.chatImeComposing = true;
  const composingArrow = key("ArrowUp");
  handle(composingArrow);
  const composingEnter = key("Enter");
  handle(composingEnter);
  assert.equal(composingArrow.defaultPrevented, false);
  assert.equal(composingEnter.defaultPrevented, false);
  context.chatImeComposing = false;
  context.chatMentionPicker = { hidden: true };
  const composingSend = key("Enter", { isComposing: true });
  handle(composingSend);
  const legacyImeEnter = key("Enter", { keyCode: 229 });
  handle(legacyImeEnter);
  assert.equal(composingSend.defaultPrevented, false);
  assert.equal(legacyImeEnter.defaultPrevented, false);
  assert.deepEqual(insertions, []);
  assert.equal(sends, 0);

  context.chatMentionPicker = { hidden: false };
  const ordinaryArrow = key("ArrowDown");
  handle(ordinaryArrow);
  assert.equal(ordinaryArrow.defaultPrevented, true);
  assert.equal(context.activeChatMentionValue, "reference:two");
  const ordinaryEnter = key("Enter");
  handle(ordinaryEnter);
  assert.equal(ordinaryEnter.defaultPrevented, true);
  assert.deepEqual(insertions, ["reference:two"]);
  assert.equal(sends, 0);
  assert.match(source, /chatMessageInput\.addEventListener\("keydown", handleChatMessageKeydown\)/);
});

test("choosing a mention replaces the typed token with a removable stable-ID tag", async () => {
  const source = await readSource("index.ts");
  const mention = { kind: "edition", editionId: "edition-1", label: "Old", start: 4, end: 8 };
  const chatMentions: unknown[] = [];
  const input = {
    value: "Add @Old",
    focus() {},
    setSelectionRange(start: number, end: number) {
      this.value = this.value.slice(0, start) + this.value.slice(end);
    }
  };
  const context: TestContext = {
    mentionInsertionRange: { start: 4, end: 8 },
    chatMentions,
    chatMessageInput: input,
    composerValueBeforeInput: input.value,
    project: { editions: [{ id: "edition-1", name: "Launch" }], references: [] },
    getMentionDisplayLabel: () => "Launch",
    updateMentionRanges: () => {},
    closeMentionPicker: () => {},
    resizeChatComposer: () => {},
    renderChatPanel: () => {},
    sendChatRequest: () => { throw new Error("Mention selection must not send."); }
  };
  context.markComposerDraftChange = (_previous: string, next: string) => {
    context.composerValueBeforeInput = next;
  };
  context.recordComposerSelection = () => {};
  const insert = loadFunction(source, "insertChatMention", context);
  insert("edition:edition-1");

  assert.equal(input.value, "Add ");
  assert.equal(chatMentions.length, 1);
  assert.deepEqual(
    JSON.parse(JSON.stringify(chatMentions[0])),
    { kind: "edition", editionId: "edition-1", label: "Launch", start: 4, end: 4 }
  );
  assert.match(source, /Remove @\$\{mention\.label\}/);
  assert.match(source, /inputType === "insertText"[\s\S]*?inputEvent\.data === "@"/);
});

test("choosing a Pack browser mention keeps its tab stamp and serializes the shared page", async () => {
  const source = await readSource("index.ts");
  const browser = {
    browserId: "browser-tab",
    ownerGeneration: 8,
    navigationGeneration: 5,
    pageRevision: 11,
    address: "https://example.test/icons",
    label: "Shared browser tab",
  };
  const input = {
    value: "Create @",
    selectionStart: 8,
    selectionEnd: 8,
    focus() {},
    setSelectionRange(start: number, end: number) {
      this.selectionStart = start;
      this.selectionEnd = end;
    },
  };
  const mentions: unknown[] = [];
  const context: TestContext = {
    packScreen: true,
    mentionInsertionRange: { start: 7, end: 8 },
    chatMentions: mentions,
    chatMessageInput: input,
    composerValueBeforeInput: input.value,
    validPackBrowserMention: () => browser,
    sameValidPackBrowserMention: () => true,
    getMentionDisplayLabel: () => null,
    project: null,
    isHomeDestination: () => false,
    updateMentionRanges: () => {},
    markComposerDraftChange: () => {},
    closeMentionPicker: () => {},
    resizeChatComposer: () => {},
    recordComposerSelection: () => {},
    renderChatPanel: () => {},
    setNotice: () => {},
    getReferenceRepresentation: () => null,
  };
  const insert = loadFunction(source, "insertChatMention", context);
  insert("browser:browser-tab");

  assert.equal(input.value, "Create ");
  assert.deepEqual(JSON.parse(JSON.stringify(mentions)), [{
    kind: "browser",
    browserId: "browser-tab",
    ownerGeneration: 8,
    navigationGeneration: 5,
    pageRevision: 11,
    address: "https://example.test/icons",
    label: "Shared browser tab",
    start: 7,
    end: 7,
  }]);
  const serialize = loadFunction(source, "packMessageBrowserContext", context);
  assert.equal(serialize(), "\n\nShared browser tab: https://example.test/icons");
});

test("removing a mention tag removes only its typed token and keeps the remaining draft", async () => {
  const source = await readSource("index.ts");
  const mention = { kind: "edition", editionId: "edition-1", label: "Launch", start: 4, end: 11 };
  const chatMentions = [mention];
  const input = {
    value: "Say @Launch next",
    focus() {},
    setSelectionRange(start: number, end: number) {
      this.selectionStart = start;
      this.selectionEnd = end;
    },
    selectionStart: 0,
    selectionEnd: 0
  };
  const context: TestContext = {
    chatMessageInput: input,
    chatMentions,
    composerValueBeforeInput: input.value,
    resizeChatComposer: () => {},
    renderChatPanel: () => {},
    sendChatRequest: () => { throw new Error("Removing a mention must not send."); }
  };
  context.markComposerDraftChange = (_previous: string, next: string) => {
    context.composerValueBeforeInput = next;
  };
  context.recordComposerSelection = () => {};
  const remove = loadFunction(source, "removeChatMention", context);
  remove(mention);

  assert.equal(input.value, "Say next");
  assert.equal(chatMentions.length, 0);
  assert.equal(context.composerValueBeforeInput, "Say next");
});

test("renamed mentions keep their stable ID and deleted mentions stay blocked", async () => {
  const source = await readSource("index.ts");
  const mention = { kind: "edition", editionId: "edition-1", label: "Old", start: 4, end: 8 };
  const input = { value: "Use @Old now" };
  const mentions = [mention];
  const renameContext: TestContext = {
    project: { editions: [{ id: "edition-1", name: "Renamed" }] },
    chatMessageInput: input,
    composerValueBeforeInput: input.value,
    chatMentions: mentions,
    getMentionDisplayLabel: () => "Renamed"
  };
  renameContext.markComposerDraftChange = (_previous: string, next: string) => {
    renameContext.composerValueBeforeInput = next;
  };
  loadFunction(source, "refreshChatMentions", renameContext)();
  assert.equal(input.value, "Use @Renamed now");
  assert.equal(mention.editionId, "edition-1");
  assert.equal(mention.label, "Renamed");

  const selection = loadFunction(source, "getChatSelection", {
    project: { id: "project", editions: [], references: [] },
    chatMentions: [{ kind: "edition", editionId: "deleted-edition", label: "Deleted", start: 0, end: 8 }],
    voiceMentionState: null,
    chatSelectedEditionId: "",
    selectedResourceContent: new Set<string>(),
    getReferenceRepresentation: () => null
  })() as { editionIds: string[]; error: string | null };
  assert.deepEqual(Array.from(selection.editionIds), ["deleted-edition"]);
  assert.match(selection.error ?? "", /missing or has an unclear ID/);
  assert.match(source, /inputType === "insertText"[\s\S]*?inputEvent\.data === "@"/);
});

test("mention picker and response feedback keep bounded, truthful states", async () => {
  const source = await readSource("index.ts");
  const css = await readSource("styles.css");
  const picker = findFunction(source, "renderChatMentionPicker").getText();
  assert.match(picker, /filterChatMentionOptions/);
  assert.match(picker, /aria-activedescendant/);
  assert.match(css, /\.chat-mention-listbox\s*\{[^}]*max-height:[^;]+;[^}]*overflow-y:\s*auto/s);
  assert.match(css, /\.chat-mention-chip\s*\{[^}]*min-height:[^;]+/s);
  assert.match(css, /\.chat-mention-label\s*\{[^}]*white-space:\s*nowrap/s);
  assert.match(css, /\.fui-Button\.chat-mention-remove,[\s\S]*?width:\s*18px;[\s\S]*?min-height:\s*18px/s);
  assert.doesNotMatch(css, /\.chat-mention-picker\s+\[role="combobox"\]/);

  const pending = loadFunction(source, "chatPendingLabel", {
    chatRequestActive: true,
    generating: false,
    chatRequestDispatched: false,
    chatStream: null
  });
  assert.equal(pending(), "Preparing the request…");
  const dispatched = loadFunction(source, "chatPendingLabel", {
    chatRequestActive: true,
    generating: false,
    chatRequestDispatched: true,
    chatStream: { text: "", terminal: false }
  });
  assert.equal(dispatched(), "Waiting for a response…");
  const streaming = loadFunction(source, "chatPendingLabel", {
    chatRequestActive: true,
    generating: false,
    chatRequestDispatched: true,
    chatStream: { text: "A", terminal: false }
  });
  assert.equal(streaming(), "Receiving response…");
  const complete = loadFunction(source, "chatPendingLabel", {
    chatRequestActive: true,
    generating: false,
    chatRequestDispatched: true,
    chatStream: { text: "A", terminal: true }
  });
  assert.equal(complete(), null);
  const generation = loadFunction(source, "chatPendingLabel", {
    chatRequestActive: true,
    generating: true,
    chatRequestDispatched: true,
    chatStream: null
  });
  assert.equal(generation(), null);
});

test("chat history keeps saved replies and shows pending, streaming, and incomplete states", async () => {
  const source = await readSource("index.ts");
  type MockNode = {
    tag: string;
    className: string;
    title: string;
    text?: string;
    label?: string;
    attributes: Map<string, string>;
    children: MockNode[];
    dataset: Record<string, string>;
    parentElement?: unknown;
    readonly isConnected: boolean;
    contains(element: MockNode): boolean;
    focus(): void;
    setAttribute(name: string, value: string): void;
    append(...items: MockNode[]): void;
    prepend(...items: MockNode[]): void;
    replaceChildren(...items: MockNode[]): void;
    remove(): void;
    querySelector(): null;
    querySelectorAll(): MockNode[];
  };
  let history: ChatHistory;
  let activeNode: MockNode | null = null;
  const node = (tag: string): MockNode => ({
    tag,
    className: "",
    title: "",
    attributes: new Map<string, string>(),
    children: [],
    dataset: {},
    get isConnected() { return Boolean(this.parentElement); },
    setAttribute(name: string, value: string) { this.attributes.set(name, value); },
    append(...items: MockNode[]) {
      this.children.push(...items);
      for (const item of items) item.parentElement = this;
    },
    prepend(...items: MockNode[]) {
      this.children.unshift(...items);
      for (const item of items) item.parentElement = this;
    },
    replaceChildren(...items: MockNode[]) {
      for (const child of this.children) {
        if (activeNode && child.contains(activeNode)) activeNode = null;
        child.parentElement = undefined;
      }
      this.children = [...items];
      for (const item of items) item.parentElement = this;
    },
    remove() {
      if (activeNode && this.contains(activeNode)) activeNode = null;
      const index = history?.children.indexOf(this) ?? -1;
      if (index >= 0) history.children.splice(index, 1);
    },
    contains(element: MockNode) {
      return element === this || this.children.some((child) => child.contains(element));
    },
    focus() { activeNode = this; },
    querySelector() { return null; },
    querySelectorAll() { return []; }
  });
  type ChatHistory = {
    scrollTop: number;
    scrollHeight: number;
    clientHeight: number;
    children: MockNode[];
    attributes: Map<string, string>;
    replaceChildren(): void;
    append(item: MockNode): void;
    setAttribute(name: string, value: string): void;
    insertBefore(item: MockNode, before: MockNode | null): void;
  };
  history = {
    scrollTop: 0,
    scrollHeight: 100,
    clientHeight: 100,
    children: [],
    attributes: new Map<string, string>(),
    replaceChildren() { this.children = []; },
    append(item: MockNode) { item.parentElement = this; this.children.push(item); },
    setAttribute(name: string, value: string) { this.attributes.set(name, value); },
    insertBefore(item: MockNode, before: MockNode | null) {
      item.remove();
      const index = before ? this.children.indexOf(before) : -1;
      if (index < 0) this.children.push(item);
      else this.children.splice(index, 0, item);
      item.parentElement = this;
    }
  };
  const context: TestContext = {
    document: {
      createElement: node,
      getElementById: () => null,
      get activeElement() { return activeNode; },
    },
    packScreen: false,
    chatHistory: history,
    chatState: {
      messages: [{
        id: "saved-reply",
        role: "assistant",
        text: "Saved reply",
        createdAt: "2026-11-06T08:00:00.000Z",
        outcome: "sent",
        sessionId: "00000000-0000-4000-8000-000000000101"
      }]
    },
    currentChatSessionId: "00000000-0000-4000-8000-000000000101",
    syncCurrentChatSession: () => {},
    chatTranscriptQuiet: false,
    chatRenderedMessageNodes: new Map(),
    chatCompletedActivity: new Map(),
    chatProposalHistory: new Map(),
    project: { id: "project-1", editions: [] },
    chatCandidate: null,
    chatBatchCandidate: null,
    chatFailure: null,
    projectConflict: false,
    version: "version-1",
    isDirty: () => false,
    isWorkspaceBusy: () => false,
    chatBusy: true,
    generating: false,
    chatRequestActive: true,
    chatRequestDispatched: true,
    chatStream: null,
    applyPackChatActivityEvent: (state: unknown) => state,
    createPackChatActivityState: (requestId: string, scope: unknown) => ({
      requestId, scope, status: "running", lastSequence: 0, tools: []
    }),
    fluentPackChatActivity: () => ({ host: node("activity"), update() {} }),
    captureActivityFocus: (widget: { host: MockNode }) =>
      activeNode && widget.host.contains(activeNode) ? activeNode : undefined,
    restoreActivityFocus: (control?: MockNode) => control?.focus(),
    fluentChatProgress: (label: string) => Object.assign(node("progress"), { label }),
    renderChatMarkdown: (text: string) => Object.assign(node("markdown"), { text }),
    textElement: (_tag: string, text: string) => Object.assign(node("text"), { text }),
    formatChatTime: () => "time",
    run: () => {},
    window: { demoCreator: { openExternalLink: () => {} } }
  };
  loadFunction(source, "chatPendingLabel", context);
  loadFunction(source, "updateChatStreamNode", context);
  loadFunction(source, "renderChatHistoryEntry", context);
  loadFunction(source, "bindChatStreamNode", context);
  loadFunction(source, "attachCompletedChatActivity", context);
  Object.assign(context, { selectedProjectConversation: null });
  const render = loadFunction(source, "renderChatHistory", context);

  render();
  assert.equal(history.children.some((item) =>
    item.children.some((child) => child.children.some((content) => content.text === "Saved reply"))
  ), true);
  assert.equal(history.children.find((item) => item.className === "chat-message chat-message-assistant chat-progress")
    ?.children[0]?.label, "Waiting for a response…");

  const streamNode = node("article");
  const streamBody = node("div");
  const activityHost = node("activity");
  const activityControl = node("activity-control");
  activityHost.append(activityControl);
  activityControl.focus();
  activityHost.parentElement = streamNode;
  (activityHost as MockNode & { focused?: boolean; expanded?: boolean }).focused = true;
  (activityHost as MockNode & { focused?: boolean; expanded?: boolean }).expanded = true;
  const activityWidget = {
    host: activityHost,
    update() {},
  };
  context.chatTranscriptQuiet = true;
  context.chatStream = {
    requestId: "request-1", sequence: 2, text: "Partial", terminal: false, incomplete: false,
    node: streamNode, body: streamBody,
    messageId: "stream-message",
    activityState: { requestId: "request-1", status: "complete", tools: [] },
    activityWidget: activityWidget,
  };
  render();
  assert.equal(history.attributes.get("aria-live"), "off");
  assert.equal(history.attributes.get("aria-busy"), "true");
  assert.equal(history.children.includes(streamNode), true);
  assert.equal(history.children.some((item) =>
    item.className.includes("chat-streaming") && item.children.some((child) =>
      child.children.some((content) => content.text === "Partial"))
  ), true);
  assert.equal(history.children.find((item) => item.className.includes("chat-progress"))
    ?.children[0]?.label, "Receiving response…");

  Object.assign(context.chatStream as object, {
    sequence: 3, text: "Complete", terminal: true, incomplete: false
  });
  render();
  const completed = history.children.find((item) => item.className.includes("chat-stream-complete"));
  if (!completed) throw new Error("Expected the completed stream text to remain visible until it enters history.");
  assert.equal(completed, streamNode);
  assert.equal(history.children.some((item) => item.className.includes("chat-progress")), false);
  context.chatRenderedMessageNodes = (context.chatRenderedMessageNodes as Map<string, unknown>);
  context.chatCompletedActivity = new Map();
  loadFunction(source, "bindChatStreamNode", context)("assistant-complete");
  context.chatStream = null;
  (context.chatState as { messages: Array<Record<string, unknown>> }).messages.push({
    id: "assistant-complete",
    role: "assistant",
    text: "Complete",
    createdAt: "2026-11-06T08:00:00.000Z",
    outcome: "sent",
    sessionId: "00000000-0000-4000-8000-000000000101",
  });
  render();
  assert.equal(context.chatCompletedActivity && true, true);
  assert.equal(
    (context.chatCompletedActivity as Map<string, { widget: unknown }>).get("assistant-complete")?.widget,
    activityWidget,
  );
  assert.equal((activityHost as MockNode & { focused?: boolean }).focused, true);
  assert.equal((activityHost as MockNode & { expanded?: boolean }).expanded, true);
  assert.equal(activeNode, activityControl);

  context.chatRequestActive = false;
  context.chatTranscriptQuiet = false;
  context.chatStream = {
    requestId: "request-2", sequence: 4, text: "Partial", terminal: true, incomplete: true,
    node: node("article"), body: node("div"), messageId: "stream-incomplete",
  };
  Object.assign(context.chatStream as object, {
    sequence: 4, text: "Partial", terminal: true, incomplete: true
  });
  render();
  const incomplete = history.children.find((item) => item.className.includes("chat-stream-incomplete"));
  if (!incomplete) throw new Error("Expected the stopped response to remain visible as incomplete.");
  assert.equal(history.attributes.get("aria-live"), "polite");
  assert.equal(history.attributes.get("aria-busy"), "false");
  assert.equal(incomplete.children.some((child) => child.text === "Incomplete response."), true);
  assert.equal(history.children.some((item) => item.className.includes("chat-progress")), false);
});

test("stream updates reuse one assistant node and announce status outside the transcript", async () => {
  const source = await readSource("index.ts");
  const attributes = new Map<string, string>();
  const body = {
    dataset: {} as Record<string, string>,
    parentElement: null as unknown,
    children: [] as Array<{ text: string }>,
    replaceChildren(...items: Array<{ text: string }>) { this.children = items; }
  };
  const node = {
    className: "",
    attributes,
    children: [] as unknown[],
    setAttribute(name: string, value: string) { attributes.set(name, value); },
    prepend(item: unknown) {
      this.children = [item];
      body.parentElement = this;
    },
    querySelector() { return null; },
    append(item: unknown) { this.children.push(item); }
  };
  const update = loadFunction(source, "updateChatStreamNode", {
    renderChatMarkdown: (text: string) => ({ text }),
    run: () => {},
    window: { demoCreator: { openExternalLink: () => {} } }
  });
  const stream = {
    node,
    body,
    text: "First chunk",
    incomplete: false,
    terminal: false
  };

  update(stream);
  const originalNode = stream.node;
  stream.text = "First chunk, then more.";
  update(stream);
  assert.equal(stream.node, originalNode);
  assert.equal(body.children[0]?.text, "First chunk, then more.");
  assert.equal(attributes.get("aria-label"), "Assistant response");
  assert.match(source, /id="chat-request-status"[^>]*role="status"[^>]*aria-live="polite"/);
  const transcript = findFunction(source, "renderChatHistory").getText();
  assert.match(transcript, /chatHistory\.setAttribute\("aria-live", chatTranscriptQuiet \? "off" : "polite"\)/);
});

test("a successful follow-up supersedes the old proposal and a no-change reply keeps it", async () => {
  const source = await readSource("index.ts");
  const oldProposal = {
    candidateId: "old-proposal",
    editions: [{ editionId: "edition-1", diff: [{ id: "old-change" }] }]
  };
  const replacement = {
    candidateId: "new-proposal",
    editions: [{ editionId: "edition-1", diff: [{ id: "new-change" }] }]
  };
  const entry = { outcome: "candidate" };
  const context: TestContext = {
    chatCandidate: null,
    chatBatchCandidate: oldProposal,
    chatBatchAppliedChange: { id: "applied-change" },
    chatBatchUndoId: "undo-old"
  };
  const settle = loadFunction(source, "updateChatProposalAfterSend", context);

  const replaced = settle(replacement, null, oldProposal, entry) as {
    hasStoryChanges: boolean;
    keepPriorProposal: boolean;
  };
  assert.equal(replaced.hasStoryChanges, true);
  assert.equal(replaced.keepPriorProposal, false);
  assert.equal(entry.outcome, "superseded");
  assert.equal(context.chatBatchCandidate, replacement);
  assert.equal(context.chatBatchAppliedChange, null);

  const noChange = { candidateId: "no-change", editions: [{ editionId: "edition-1", diff: [] }] };
  const retained = settle(noChange, null, replacement, { outcome: "candidate" }) as {
    hasStoryChanges: boolean;
    keepPriorProposal: boolean;
  };
  assert.equal(retained.hasStoryChanges, false);
  assert.equal(retained.keepPriorProposal, true);
  assert.equal(context.chatBatchCandidate, replacement);
});

test("CHAT-61 discarded proposal controls cannot apply or discard a later proposal", async () => {
  const source = await readSource("index.ts");
  const buttons: RendererMockNode[] = [];
  const node = (tag: string): RendererMockNode => {
    const element = rendererMockNode(tag);
    element.querySelectorAll = () => element.children.flatMap((child) =>
      [child, ...child.querySelectorAll()].filter((item) => item.tag === "button"));
    return element;
  };
  const proposal = (id: string) => ({
    candidateId: id, projectId: "project-1", projectVersion: "version-1", editionId: "edition-1",
    requestId: id, story: { cues: [] }, diff: [{}],
    a2uiSurface: { requestId: id, projectVersion: "version-1" }
  });
  const a = proposal("A");
  const b = proposal("B");
  const entry = { id: "reply-A", role: "assistant", text: "Proposal A", outcome: "candidate",
    createdAt: new Date().toISOString(), sessionId: "session" };
  const article = node("article");
  const calls: string[] = [];
  const operations: Promise<unknown>[] = [];
  const context: TestContext = {
    document: { createElement: node },
    chatState: { messages: [entry] },
    chatCandidate: a,
    chatBatchCandidate: null,
    chatProposalHistory: new Map([["reply-A", a]]),
    chatRenderedMessageNodes: new Map([["reply-A", { node: article, signature: "" }]]),
    project: { id: "project-1", editions: [{ id: "edition-1", name: "Launch" }] },
    version: "version-1", activeProjectFilePath: "project.yaml",
    projectConflict: false, chatBusy: false, isDirty: () => false, isWorkspaceBusy: () => false,
    formatChatTime: () => "", renderChatMarkdown: () => node("markdown"),
    fluentIcon: () => node("icon"),
    textElement: (_tag: string, text: string) => Object.assign(node("text"), { text }),
    button: (text: string, action: () => void, options?: { disabled?: boolean }) => {
      const control = Object.assign(node("button"), { text, action, disabled: options?.disabled ?? false });
      buttons.push(control);
      return control;
    },
    run: (action: () => Promise<void>) => { operations.push(action()); },
    captureChatActionUiState: () => ({}), restoreChatActionUiState: () => {},
    isChatCandidateContextCurrent: () => true, isChatActionOwnerCurrent: () => true,
    updateHeader: () => {}, appendChatMessage: () => {}, render: () => {},
    applyChatProposal: async () => { calls.push(`apply-${(context.chatCandidate as typeof a).candidateId}`); },
    window: { demoCreator: {
      discardChatCandidate: async (id: string) => { calls.push(`discard-${id}`); },
      authorizeChatA2UIAction: async () => { calls.push("authorize"); }
    } }
  };
  const renderEntry = loadFunction(source, "renderChatHistoryEntry", context);
  const discard = loadFunction(source, "discardChatCandidate", context);
  context.discardChatCandidate = discard;
  loadFunction(source, "isA2UIChatSurfaceCurrent", context);
  const activateA2UI = loadFunction(source, "activateA2UIAction", context);
  context.renderA2UIChatSurface = (surface: unknown) => Object.assign(node("button"), {
    action: () => { operations.push(activateA2UI(surface, "openCurrentEditor") as Promise<void>); }
  });
  renderEntry(entry, article, a);
  const originalBody = article.children.find((child) => child.className === "chat-message-body");
  assert.ok(originalBody);
  const applyA = buttons.find((control) => control.text === "Apply changes")!;
  const discardA = buttons.find((control) => control.text === "Discard proposal")!;
  const a2uiA = article.querySelectorAll().at(-1)!;
  applyA.focus();
  discardA.action?.();
  await Promise.all(operations.splice(0));
  assert.equal(entry.outcome, "discarded");
  assert.equal(article.children.find((child) => child.className === "chat-message-body"), originalBody);
  assert.equal(applyA.focused, true);
  assert.equal(applyA.disabled, true);
  assert.equal(discardA.disabled, true);
  assert.equal(a2uiA.disabled, true);
  context.chatCandidate = b;
  applyA.action?.();
  discardA.action?.();
  a2uiA.action?.();
  await Promise.all(operations);
  assert.deepEqual(calls, ["discard-A"]);
  assert.equal(context.chatCandidate, b);

  const entryB = { ...entry, id: "reply-B", outcome: "candidate", text: "Proposal B" };
  const articleB = node("article");
  (context.chatState as { messages: unknown[] }).messages.push(entryB);
  (context.chatProposalHistory as Map<string, unknown>).set(entryB.id, b);
  (context.chatRenderedMessageNodes as Map<string, unknown>).set(entryB.id, { node: articleB, signature: "" });
  Object.assign(context, {
    structuredClone,
    metadataSaveQueue: Promise.resolve(), isCurrentChatProposal: () => true,
    editionCanvasPanes: new Map(), openCanvas: () => {}, applySnapshot: () => {},
    persistChatState: async () => true, setNotice: () => {}, renderChatPanel: () => {}
  });
  (context.window as { demoCreator: Record<string, unknown> }).demoCreator.applyChatCandidate = async (id: string) => {
    calls.push(`apply-${id}`);
    return { undoId: "undo", snapshot: { project: context.project, version: "version-1" }, warnings: [] };
  };
  context.applyChatProposal = loadFunction(source, "applyChatProposal", context);
  renderEntry(entryB, articleB, b);
  const applyB = buttons.filter((control) => control.text === "Apply changes").at(-1)!;
  const bodyB = articleB.children[0];
  applyB.action?.();
  await Promise.all(operations.splice(0));
  assert.equal(entryB.outcome, "applied");
  assert.equal(articleB.children[0], bodyB);
  assert.equal(applyB.disabled, true);
  context.chatCandidate = proposal("C");
  applyB.action?.();
  assert.deepEqual(calls, ["discard-A", "apply-B"]);
});

test("CHAT-59 description drafts use the target session and render the current proposal card", async () => {
  const source = await readSource("index.ts");
  const sessionId = "00000000-0000-4000-8000-000000000101";
  const requestId = "00000000-0000-4000-8000-000000000102";
  const edition = { id: "edition-1", name: "Launch" };
  const candidate = {
    candidateId: "draft", projectId: "project-1", projectVersion: "version-1", editionId: edition.id,
    requestId, story: { cues: [] }, diff: [{}], message: "Here is the draft."
  };
  const history = Object.assign(rendererMockNode("history"), {
    scrollTop: 0, scrollHeight: 100, clientHeight: 100,
    insertBefore(item: RendererMockNode) { history.append(item); }
  });
  const buttons: RendererMockNode[] = [];
  const calls: unknown[][] = [];
  const applied: string[] = [];
  const context: TestContext = {
    project: { id: "project-1", editions: [edition] },
    packScreen: false,
    savedProject: { description: "Description only." }, version: "version-1", view: { kind: "edition", id: edition.id },
    copilotReady: true, selectedModelId: "model", metadataNeedsRetry: false, isWorkspaceBusy: () => false,
    findEdition: () => edition, chatState: { messages: [], sessions: [] },
    chatRequestGeneration: 0, chatFailure: null, chatStream: null, generating: false, chatBusy: false,
    chatTranscriptQuiet: false, chatRequestActive: false, chatRequestDispatched: false,
    chatCandidate: null, chatBatchCandidate: null, chatProposalHistory: new Map(), chatRenderedMessageNodes: new Map(),
    chatRequestStatus: { textContent: "" }, chatHistory: history,
    document: { createElement: rendererMockNode, getElementById: () => null },
    syncCurrentChatSession: () => {}, currentChatSessionId: "", projectConflict: false,
    isDirty: () => false, chatPendingLabel: () => null,
    updateHeader: () => {}, renderContent: () => {}, renderChatPanel: () => {}, render: () => {},
    setNotice: () => {}, persistChatState: async () => true, beginChatStream: () => () => {},
    bindChatStreamNode: () => {}, markChatStreamIncomplete: () => {},
    applyReturnedChatProposal: async () => {}, newId: () => "draft-user", formatChatTime: () => "",
    renderChatMarkdown: (text: string) => Object.assign(rendererMockNode("markdown"), { text }),
    fluentChatProgress: () => rendererMockNode("progress"),
    fluentChatError: (text: string) => { throw new Error(text); },
    textElement: (_tag: string, text: string) => Object.assign(rendererMockNode("text"), { text }),
    run: (action: () => void) => action(),
    applyChatProposal: () => { applied.push((context.chatCandidate as typeof candidate).candidateId); },
    button: (text: string, action: () => void, options?: { disabled?: boolean }) => {
      const control = Object.assign(rendererMockNode("button"), { text, action, disabled: options?.disabled ?? false });
      buttons.push(control);
      return control;
    },
    window: { demoCreator: {
      ensureChatSession: async () => sessionId,
      generateDescriptionDraft: async (...args: unknown[]) => {
        calls.push(args);
        return { candidate, details: { prompt: "Description only." }, sessionId, assistantMessageId: "draft-assistant" };
      }
    } }
  };
  loadFunction(source, "renderChatHistoryEntry", context);
  Object.assign(context, { selectedProjectConversation: null });
  const renderHistory = loadFunction(source, "renderChatHistory", context);
  context.renderChatHistory = renderHistory;
  loadFunction(source, "appendChatMessage", context);
  loadFunction(source, "updateChatOutcome", context);
  await loadFunction(source, "generateDraft", context)();
  renderHistory();
  const state = context.chatState as { messages: Array<{ sessionId: string; targetEditionIds: string[]; text: string }> };
  assert.equal(state.messages.length, 2);
  assert.equal(state.messages.every((entry) => entry.sessionId === sessionId && entry.targetEditionIds[0] === edition.id), true);
  assert.equal(rendererMockText(history).includes(candidate.message), true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [[edition.id, "model", "version-1", sessionId, "draft-user"]]);
  const apply = buttons.find((control) => control.text === "Apply changes");
  assert.ok(apply);
  assert.equal(apply.disabled, false);
  apply.action?.();
  assert.deepEqual(applied, ["draft"]);
});

test("a saved project version refreshes single proposal controls and batch proposals expose refresh", async () => {
  const source = await readSource("index.ts");
  const buttons: RendererMockNode[] = [];
  const history = rendererMockNode("history") as RendererMockNode & {
    scrollTop: number;
    scrollHeight: number;
    clientHeight: number;
    insertBefore(item: RendererMockNode, before: RendererMockNode | null): void;
  };
  history.scrollTop = 0;
  history.scrollHeight = 100;
  history.clientHeight = 100;
  history.replaceChildren = (...items) => {
    history.children = [];
    history.append(...items);
  };
  history.append = (...items) => {
    for (const item of items) {
      item.parentElement = history;
      history.children.push(item);
    }
  };
  history.setAttribute = () => {};
  history.insertBefore = (item, before) => {
    item.remove();
    const index = before ? history.children.indexOf(before) : -1;
    if (index < 0) history.children.push(item);
    else history.children.splice(index, 0, item);
    item.parentElement = history;
  };
  const liveCard = {
    hidden: false,
    children: [] as RendererMockNode[],
    replaceChildren() { this.children = []; },
    append(...items: RendererMockNode[]) { this.children.push(...items); }
  };
  const candidate = {
    candidateId: "candidate-1",
    projectId: "project-1",
    projectVersion: "version-1",
    editionId: "edition-1",
    story: { cues: [] },
    diff: [{ id: "change-1" }]
  };
  const refreshCalls: boolean[] = [];
  const context: TestContext = {
    document: { createElement: rendererMockNode },
    packScreen: false,
    chatHistory: history,
    chatLiveCard: liveCard,
    directorDecisions: null,
    chatState: {
      messages: [{
        id: "candidate-message",
        role: "assistant",
        text: "Proposed changes",
        createdAt: "2026-11-06T08:00:00.000Z",
        outcome: "candidate",
        sessionId: "00000000-0000-4000-8000-000000000102"
      }]
    },
    currentChatSessionId: "00000000-0000-4000-8000-000000000102",
    syncCurrentChatSession: () => {},
    chatTranscriptQuiet: false,
    chatRenderedMessageNodes: new Map(),
    chatProposalHistory: new Map([["candidate-message", candidate]]),
    proposalMatchesChatScope: () => true,
    chatCandidate: candidate,
    chatBatchCandidate: null,
    chatAppliedChange: null,
    chatStream: null,
    chatFailure: null,
    chatBusy: false,
    generating: false,
    chatRequestActive: false,
    chatRequestDispatched: false,
    project: {
      id: "project-1",
      editions: [{ id: "edition-1", name: "Launch" }]
    },
    projectConflict: false,
    version: "version-1",
    isDirty: () => false,
    isWorkspaceBusy: () => false,
    chatPendingLabel: () => null,
    formatChatTime: () => "time",
    renderChatMarkdown: () => rendererMockNode("markdown"),
    textElement: (_tag: string, text: string, className = "") =>
      Object.assign(rendererMockNode("text"), { text, className }),
    button: (label: string, action: () => void, options?: { disabled?: boolean }) => {
      const element = Object.assign(rendererMockNode("button"), {
        text: label,
        action,
        disabled: options?.disabled ?? false
      });
      buttons.push(element);
      return element;
    },
    getMentionDisplayLabel: () => null,
    refreshChatProposal: (batch = false) => { refreshCalls.push(batch); },
    openBatchEditionReview: () => {},
    discardChatBatchCandidate: () => {},
    applyChatBatchProposal: () => {},
    run: () => {},
    window: { demoCreator: { openExternalLink: () => {} } }
  };
  loadFunction(source, "renderChatHistoryEntry", context);
  Object.assign(context, { selectedProjectConversation: null });
  const renderHistory = loadFunction(source, "renderChatHistory", context);
  renderHistory();
  assert.equal(buttons.some((item) => item.text === "Refresh comparison"), false);
  assert.equal(buttons.find((item) => item.text === "Review changes")?.disabled, false);
  assert.equal(buttons.find((item) => item.text === "Apply changes")?.disabled, false);
  context.projectAutosaveState = { status: "saving", pending: true, error: null, version: "version-1" };
  context.autosaveQueued = 0;
  context.lastQueuedFingerprint = JSON.stringify(context.project);
  context.structuredClone = structuredClone;
  context.updateHeader = () => {};
  context.refreshEditorProposalDisplay = () => {};
  context.captureChatActionUiState = () => ({});
  context.restoreChatActionUiState = () => {};
  context.panelRenders = 0;
  context.renderChatPanel = () => {
    context.panelRenders = Number(context.panelRenders) + 1;
    renderHistory();
  };
  loadFunction(source, "receiveAutosaveState", context)({
    status: "saved",
    pending: false,
    error: null,
    version: "version-2"
  });
  const refreshSingle = buttons.filter((item) => item.text === "Refresh comparison").at(-1);
  assert.ok(refreshSingle);
  assert.equal(refreshSingle.disabled, false);
  assert.equal(buttons.filter((item) => item.text === "Review changes").at(-1)?.disabled, true);
  assert.equal(buttons.filter((item) => item.text === "Apply changes").at(-1)?.disabled, true);
  assert.equal(context.panelRenders, 1);
  assert.match(rendererMockText(history), /out of date/);
  refreshSingle.action?.();
  assert.deepEqual(refreshCalls, [false]);

  context.chatCandidate = null;
  context.chatBatchCandidate = {
    candidateId: "batch-1",
    projectId: "project-1",
    projectVersion: "version-1",
    editions: [{
      editionId: "edition-1",
      editionName: "Launch",
      story: { cues: [] },
      diff: [{ id: "change-1" }]
    }]
  };
  const renderLiveCard = loadFunction(source, "renderChatLiveCard", context);
  renderLiveCard();
  const refreshBatch = buttons.filter((item) => item.text === "Refresh comparison").at(-1);
  assert.ok(refreshBatch);
  assert.equal(refreshBatch.disabled, false);
  assert.equal(buttons.filter((item) => item.text === "Apply changes").at(-1)?.disabled, true);
  refreshBatch.action?.();
  assert.deepEqual(refreshCalls, [false, true]);
});

test("refreshing a stale proposal keeps the owning project and updated revision", async () => {
  const source = await readSource("index.ts");
  const candidate = {
    candidateId: "candidate-1",
    projectId: "project-1",
    projectVersion: "version-1"
  };
  const notices: string[] = [];
  const context: TestContext = {
    project: { id: "project-1" },
    version: "version-2",
    activeProjectFilePath: "C:\\projects\\story",
    projectConflict: false,
    isDirty: () => false,
    isWorkspaceBusy: () => false,
    projectPathIdentity: (filePath: string) => filePath.toLowerCase(),
    chatCandidate: candidate,
    chatBatchCandidate: null,
    chatBusy: false,
    metadataSaveQueue: Promise.resolve(),
    captureChatActionUiState: () => ({
      projectId: "project-1",
      projectFilePath: "C:\\projects\\story"
    }),
    restoreChatActionUiState: () => {},
    updateHeader: () => {},
    renderChatPanel: () => {},
    render: () => {},
    setNotice: (message: string) => notices.push(message),
    window: {
      demoCreator: {
        refreshChatCandidate: async () => ({
          ...candidate,
          projectVersion: "version-2"
        })
      }
    }
  };
  loadFunction(source, "isChatActionOwnerCurrent", context);
  loadFunction(source, "isChatCandidateContextCurrent", context);
  const refresh = loadFunction(source, "refreshChatProposal", context);
  await (refresh() as Promise<void>);
  assert.equal((context.chatCandidate as { projectVersion: string }).projectVersion, "version-2");
  assert.ok(notices.some((message) => message.includes("Comparison refreshed")));

  context.chatCandidate = null;
  const batchCandidate = {
    candidateId: "batch-1",
    projectId: "project-1",
    projectVersion: "version-1",
    editions: []
  };
  context.chatBatchCandidate = batchCandidate;
  context.window = {
    demoCreator: {
      refreshChatBatchCandidate: async () => ({
        ...batchCandidate,
        projectVersion: "version-2"
      })
    }
  };
  await (refresh(true) as Promise<void>);
  assert.equal((context.chatBatchCandidate as { projectVersion: string }).projectVersion, "version-2");

  const staleCandidate = {
    candidateId: "candidate-2",
    projectId: "project-1",
    projectVersion: "version-1"
  };
  context.chatBatchCandidate = null;
  context.chatCandidate = staleCandidate;
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  let finishRefresh!: (value: unknown) => void;
  context.window = {
    demoCreator: {
      refreshChatCandidate: () => {
        markStarted();
        return new Promise((resolve) => { finishRefresh = resolve; });
      }
    }
  };
  const refreshingOtherOwner = refresh() as Promise<void>;
  await started;
  context.activeProjectFilePath = "C:\\projects\\other-copy";
  finishRefresh({
    ...staleCandidate,
    projectVersion: "version-2"
  });
  await refreshingOtherOwner;
  assert.equal(context.chatCandidate, staleCandidate);
});

test("review and diff navigation keep Chat focus, select Editor, and fall back without changing the source", async () => {
  const source = await readSource("index.ts");
  const cue: Story["cues"][number] = {
    id: "cue-1",
    narration: "Saved cue",
    actions: [{ id: "action-1", kind: "click", summary: "Open", target: "Button" }]
  };
  const project = {
    id: "project-1",
    editions: [{ id: "edition-1", name: "Launch", story: { cues: [cue] } }]
  };
  project.editions.push({
    id: "edition-2",
    name: "Other edition",
    story: { cues: [cue] }
  });
  const candidate: {
    candidateId: string;
    projectId: string;
    projectVersion: string;
    editionId: string;
    story: Story;
    diff: Array<{ id: string }>;
    rendererReviewCursor?: RendererReviewCursor;
  } = {
    candidateId: "candidate-1",
    projectId: "project-1",
    projectVersion: "version-1",
    editionId: "edition-1",
    story: structuredClone(project.editions[0]!.story),
    diff: [{ id: "change-1" }]
  };
  const chatState = {
    messages: [
      {
        id: "older-candidate",
        role: "assistant",
        text: "Older proposal",
        createdAt: "2026-11-06T07:00:00.000Z",
        outcome: "candidate",
        sessionId: "00000000-0000-4000-8000-000000000103"
      },
      {
        id: "candidate-message",
        role: "assistant",
        text: "Proposed changes",
        createdAt: "2026-11-06T08:00:00.000Z",
        outcome: "candidate",
        sessionId: "00000000-0000-4000-8000-000000000103"
      }
    ],
    canvases: [] as Array<Record<string, unknown>>,
    activeCanvasInstanceId: null as string | null,
    selectedEditionId: null as string | null
  };
  const canvasOpeners = new Map<string, string>();
  const editionCanvasPanes = new Map<string, string>();
  const focusCalls: string[] = [];
  const notices: string[] = [];
  const buttons: RendererMockNode[] = [];
  const sdkSelectionCalls: unknown[][] = [];
  const sdkCloseCalls: string[] = [];
  let canvasNumber = 0;
  const chatMessageInput = { value: "Keep this unsent draft." };
  const sourceStory = structuredClone(project.editions[0]!.story);
  const history = {
    scrollTop: 0,
    scrollHeight: 100,
    clientHeight: 100,
    children: [] as RendererMockNode[],
    replaceChildren() { this.children = []; },
    append(item: RendererMockNode) { item.parentElement = this; this.children.push(item); },
    setAttribute() {},
    insertBefore(item: RendererMockNode, before: RendererMockNode | null) {
      item.remove();
      const index = before ? this.children.indexOf(before) : -1;
      if (index < 0) this.children.push(item);
      else this.children.splice(index, 0, item);
      item.parentElement = this;
    }
  };
  const context: TestContext = {
    document: {
      createElement: rendererMockNode,
      getElementById: (id: string) => ({ focus: () => focusCalls.push(id) })
    },
    chatHistory: history,
    chatState,
    currentChatSessionId: "00000000-0000-4000-8000-000000000103",
    syncCurrentChatSession: () => {},
    chatTranscriptQuiet: false,
    chatRenderedMessageNodes: new Map(),
    chatProposalHistory: new Map([["candidate-message", candidate]]),
    chatBusy: false,
    generating: false,
    chatRequestActive: false,
    chatRequestDispatched: false,
    chatStream: null,
    chatCandidate: candidate,
    chatBatchCandidate: null,
    chatAppliedChange: null,
    chatFailure: null,
    project,
    projectConflict: false,
    version: "version-1",
    chatMessageInput,
    canvasOpeners,
    editionCanvasPanes,
    sdkCanvasAvailability: new Map([["canvas-1", { status: "available", ownerEpoch: 1 }]]),
    sdkCanvasEpochs: new Map([["canvas-1", 1]]),
    canvasReturnFocusId: "",
    chatSelectedEditionId: "",
    packScreen: false,
    m1dBrowserTabActive: false,
    m1dReferenceBrowserState: null,
    m1dBrowserAgentState: { browserId: null, sharing: false, error: null },
    view: { kind: "project" },
    isWorkspaceBusy: () => false,
    isDirty: () => false,
    clearChatRequestDetails: () => {},
    newId: () => `canvas-${++canvasNumber}`,
    render: () => {},
    setNotice: (text: string) => notices.push(text),
    renderCanvasHost: () => {},
    renderContent: () => {},
    persistChatState: async () => true,
    formatChatTime: () => "",
    chatPendingLabel: () => null,
    renderChatMarkdown: () => rendererMockNode("markdown"),
    textElement: (_tag: string, text: string) =>
      Object.assign(rendererMockNode("text"), { text }),
    fluentIcon: () => rendererMockNode("icon"),
    button: (label: string, action: () => void) => {
      const element = Object.assign(rendererMockNode("button"), { text: label, action });
      buttons.push(element);
      return element;
    },
    run: () => {},
    window: {
      demoCreator: {
        openExternalLink: () => {},
        selectChatEditionCanvasItem: (...args: unknown[]) => {
          sdkSelectionCalls.push(args);
          return Promise.resolve();
        },
        closeChatEditionCanvas: (instanceId: string) => {
          sdkCloseCalls.push(instanceId);
          return Promise.resolve();
        }
      }
    }
  };
  loadFunction(source, "openCanvas", context);
  loadFunction(source, "leaveBrowserBeforeCanvasChange", context);
  loadFunction(source, "selectCanvasItem", context);
  loadFunction(source, "closeCanvasInstance", context);
  loadFunction(source, "closeActiveCanvas", context);
  loadFunction(source, "renderChatHistoryEntry", context);
  Object.assign(context, { selectedProjectConversation: null });
  const renderHistory = loadFunction(source, "renderChatHistory", context);
  const renderDiffEntry = loadFunction(source, "renderDiffEntry", context);
  renderHistory();

  const review = buttons.find((button) => button.text === "Review changes");
  assert.equal(review?.id, "chat-review-changes");
  assert.equal(buttons.filter((button) => button.text === "Review changes").length, 1);
  review?.action?.();
  assert.equal(canvasOpeners.get("canvas-1"), "chat-review-changes");
  assert.equal((context.view as { kind: string }).kind, "edition");
  assert.deepEqual(JSON.parse(JSON.stringify(candidate.rendererReviewCursor)), {
    candidateId: "candidate-1",
    projectId: "project-1",
    editionId: "edition-1",
    projectVersion: "version-1",
    changeId: "change-1"
  });

  const change = {
    id: "change-1",
    kind: "changed" as const,
    label: "Narration",
    cueId: "cue-1",
    actionId: "action-1",
    before: "Before",
    after: "After"
  };
  const openDiff = () => {
    renderDiffEntry(change, "edition-1");
    const open = buttons.filter((button) => button.text === "Open in editor").at(-1);
    assert.ok(open);
    open.action?.();
    return open;
  };

  const candidateBefore = context.chatCandidate;
  const actionOpen = openDiff();
  const canvas = chatState.canvases[0]!;
  assert.equal(actionOpen.id, "chat-open-diff-change-1");
  assert.equal((context.view as { kind: string }).kind, "edition");
  assert.equal(canvas.selectedCueId, "cue-1");
  assert.equal(canvas.selectedActionId, "action-1");
  assert.equal(canvasOpeners.get("canvas-1"), "chat-review-changes");
  assert.deepEqual(project.editions[0]!.story, sourceStory);
  assert.equal(context.chatCandidate, candidateBefore);
  assert.equal(chatMessageInput.value, "Keep this unsent draft.");

  cue.actions.splice(0, 1);
  const storyWithoutAction = structuredClone(project.editions[0]!.story);
  openDiff();
  assert.equal(canvas.selectedCueId, "cue-1");
  assert.equal(canvas.selectedActionId, undefined);
  assert.equal(canvasOpeners.get("canvas-1"), "chat-review-changes");
  assert.deepEqual(project.editions[0]!.story, storyWithoutAction);

  project.editions[0]!.story.cues = [];
  const storyWithoutCue = structuredClone(project.editions[0]!.story);
  openDiff();
  assert.equal(canvas.selectedCueId, undefined);
  assert.equal(canvas.selectedActionId, undefined);
  assert.equal((context.view as { kind: string }).kind, "edition");
  assert.equal(canvasOpeners.get("canvas-1"), "chat-review-changes");
  assert.deepEqual(project.editions[0]!.story, storyWithoutCue);
  assert.equal(context.chatCandidate, candidateBefore);
  assert.equal(chatMessageInput.value, "Keep this unsent draft.");

  context.actionFormDraft = { editionId: "edition-1", actionId: "action-1" };
  loadFunction(source, "openCanvas", context)("edition", "edition-2");
  assert.equal((context.view as { id: string }).id, "edition-1");
  assert.equal(chatState.canvases.length, 1);
  assert.equal(notices.at(-1), "Save or cancel the open action before you open another edition.");
  loadFunction(source, "closeActiveCanvas", context)();
  assert.equal(chatState.canvases.length, 1);
  assert.equal(notices.at(-1), "Save or cancel the open action before closing this editor.");
  assert.equal(focusCalls.at(-1), "action-summary-action-1");
  context.actionFormDraft = null;
  loadFunction(source, "closeActiveCanvas", context)();
  assert.equal(focusCalls.at(-1), "chat-review-changes");
  assert.equal(canvasOpeners.has("canvas-1"), false);
  review?.action?.();
  assert.equal(chatState.canvases.at(-1)?.editionId, "edition-1");
  assert.equal((context.view as { kind: string }).kind, "edition");
  assert.doesNotMatch(source, /function selectEditionCanvasPane/);
  assert.doesNotMatch(source, /canvas-tab-changes/);
  assert.equal(canvasOpeners.get("canvas-2"), "chat-review-changes");
  assert.match(source, /setNotice\("The proposal is ready\. Review and apply it to accept these changes\."\)/);
});

test("Editor preview keeps saved cues and actions and places proposal additions at saved positions", async () => {
  const source = await readSource("index.ts");
  const { before, after, changes } = chat41Stories();
  const { candidate, edition, context } = createChat41RendererContext(before, after, changes);
  loadFunction(source, "editorDiffLocation", context);
  loadFunction(source, "renderDiffEntry", context);
  loadFunction(source, "renderEditorDiffEntry", context);
  loadFunction(source, "getAddedCueChangesBySavedPosition", context);
  loadFunction(source, "renderEditorAddedCues", context);
  const renderStoryCues = loadFunction(source, "renderEditorStoryCues", context);
  const cueNodes = renderStoryCues(edition) as RendererMockNode[];

  assert.deepEqual(Array.from(cueNodes, (node) =>
    node.dataset.proposedCueId
      ? `proposal:${node.dataset.proposedCueId}`
      : node.tag === "saved-cue"
        ? `saved:${node.dataset.cueId}`
        : node.tag
  ), [
    "saved:cue-a",
    "proposal:cue-new",
    "saved:cue-b",
  ]);

  loadFunction(source, "getAddedActionChangesBySavedPosition", context);
  loadFunction(source, "renderEditorAddedActions", context);
  loadFunction(source, "renderCueInsertMenu", context);
  const renderCue = loadFunction(source, "renderCue", context);
  Object.assign(context, {
    collapsedCueIds: new Set<string>(),
    cueDragDataType: "application/x-demo-creator-cue",
    activeCueDrag: null,
    clearCueDrag: () => {},
    moveCue: () => {},
    insertCueAt: () => {},
    insertActionAt: () => {},
    changed: () => {},
    newId: () => "new-id"
  });
  const cueCard = renderCue(edition, edition.story.cues[0]!, 0) as RendererMockNode;
  const actionRows: RendererMockNode[] = [];
  const collectActionRows = (node: RendererMockNode) => {
    if (node.dataset.actionId || node.dataset.proposedActionId) actionRows.push(node);
    node.children.forEach(collectActionRows);
  };
  collectActionRows(cueCard);
  assert.deepEqual(actionRows.map((node) => node.dataset.actionId ?? node.dataset.proposedActionId), [
    "action-a",
    "action-new",
    "action-b",
    "action-removed"
  ]);

  assert.deepEqual(
    new Set(changes.map((change) => change.kind)),
    new Set(["added", "changed", "moved", "removed"])
  );
  const renderDiffEntry = loadFunction(source, "renderDiffEntry", context);
  const renderChangeText = (id: string): string => {
    const change = changes.find((item) => item.id === id);
    assert.ok(change, `Expected diff entry ${id}.`);
    return rendererMockText(renderDiffEntry(change, edition.id, false) as RendererMockNode);
  };
  assert.match(renderChangeText("cue:cue-a:narration"), /Before Cue ID cue-a/);
  assert.match(renderChangeText("cue:cue-a:narration"), /Narration Before narration/);
  assert.match(renderChangeText("cue:cue-a:narration"), /Proposed Cue ID cue-a/);
  assert.match(renderChangeText("cue:cue-a:narration"), /Narration After narration/);
  assert.match(renderChangeText("action:action-a:summary"), /Summary Before summary/);
  assert.match(renderChangeText("action:action-a:summary"), /Summary None/);
  assert.match(renderChangeText("action:action-a:target"), /Target None/);
  assert.match(renderChangeText("action:action-a:target"), /Target \(not set\)/);
  assert.match(renderChangeText("action:action-removed:removed"), /Remove this action/);
  assert.match(renderChangeText("action:action-removed:removed"), /Not present/);

  const movedAction = changes.find((change) => change.kind === "moved" && change.actionId === "action-b");
  assert.ok(movedAction);
  assert.equal(movedAction.cueId, "cue-a");
  const renderedMove = renderDiffEntry(movedAction, edition.id, false) as RendererMockNode;
  const moveText = rendererMockText(renderedMove);
  assert.match(moveText, /Cue ID cue-a/);
  assert.match(moveText, /Cue order 1 of 2/);
  assert.match(moveText, /Action ID action-b/);
  assert.match(moveText, /Action order 2 of 3/);
  assert.match(moveText, /Cue ID cue-b/);
  assert.match(moveText, /Cue order 3 of 3/);
  assert.match(moveText, /Action order 1 of 1/);
  assert.match(renderChangeText("action:action-b:kind"), /Kind scroll/);
  assert.match(renderChangeText("action:action-b:kind"), /Kind select/);
  assert.match(renderChangeText("action:action-b:summary"), /Summary Keep/);
  assert.match(renderChangeText("action:action-b:summary"), /Summary Moved and edited/);
  assert.match(renderChangeText("action:action-b:target"), /Target Viewport/);
  assert.match(renderChangeText("action:action-b:target"), /Target New target/);
  assert.equal(candidate.candidateId, renderedMove.dataset.candidateId);
  assert.deepEqual(edition.story, before);

  const emptyStory: Story = { cues: [] };
  const proposedFirstCue: Story = {
    cues: [{ id: "cue-first", narration: "Draft first cue", actions: [] }]
  };
  const emptyFixture = createChat41RendererContext(
    emptyStory,
    proposedFirstCue,
    buildStoryDiff(emptyStory, proposedFirstCue)
  );
  loadFunction(source, "editorDiffLocation", emptyFixture.context);
  loadFunction(source, "renderDiffEntry", emptyFixture.context);
  loadFunction(source, "renderEditorDiffEntry", emptyFixture.context);
  loadFunction(source, "getAddedCueChangesBySavedPosition", emptyFixture.context);
  loadFunction(source, "renderEditorAddedCues", emptyFixture.context);
  const renderEmptyStoryCues = loadFunction(source, "renderEditorStoryCues", emptyFixture.context);
  const emptyPreview = renderEmptyStoryCues(emptyFixture.edition) as RendererMockNode[];
  assert.deepEqual(Array.from(emptyPreview, (node) => node.dataset.proposedCueId), ["cue-first"]);
  const renderEditionSource = findFunction(source, "renderEdition").getText();
  assert.match(renderEditionSource, /const editorCues = renderEditorStoryCues\(edition\)/);
  assert.match(renderEditionSource, /edition\.story\.cues\.length === 0 && editorCues\.length === 0/);

  const appliedChange: RendererDiffEntry = {
    id: "action:action-a:summary",
    kind: "changed",
    label: "Action summary",
    subject: "action",
    cueId: "cue-a",
    actionId: "action-a",
    before: "",
    after: "None"
  };
  edition.story = structuredClone(after);
  context.chatCandidate = null;
  context.chatAppliedChange = {
    projectId: "project-1",
    editionId: edition.id,
    changes: [appliedChange]
  };
  const renderedApplied = renderDiffEntry(appliedChange, edition.id, false, "Saved") as RendererMockNode;
  const appliedText = rendererMockText(renderedApplied);
  assert.match(appliedText, /Before \(empty\)/);
  assert.match(appliedText, /Saved Cue ID cue-a/);
  assert.match(appliedText, /Summary None/);
  assert.doesNotMatch(appliedText, /Story snapshot unavailable/);

  const componentChange: RendererDiffEntry = {
    id: "cue:cue-a:component",
    kind: "changed",
    label: "Component reference changed",
    subject: "cue",
    cueId: "cue-a",
    before: "Component reference: authored note",
    after: "Component reference: authored update"
  };
  const renderedAuthoredText = renderDiffEntry(componentChange, edition.id, false, "Saved") as RendererMockNode;
  const hiddenComponentText = rendererMockText(renderedAuthoredText);
  assert.match(hiddenComponentText, /Stored hidden data/);
  assert.doesNotMatch(hiddenComponentText, /hidden-before|hidden-after|componentId/);

  context.chatAppliedChange = null;
  context.chatBatchAppliedChange = {
    projectId: "project-1",
    editions: [{ editionId: edition.id, changes: [appliedChange] }]
  };
  assert.doesNotThrow(() => renderDiffEntry(appliedChange, edition.id, false, "Saved"));
});

test("Chat apply, discard, and undo ignore stale async contexts and retain UI state", async () => {
  const source = await readSource("index.ts");
  const replacementFocus = {
    id: "",
    isConnected: true,
    tagName: "TEXTAREA",
    focusCalls: 0,
    range: [] as unknown[],
    focus() { this.focusCalls++; },
    getAttribute(name: string) { return name === "aria-label" ? "Action summary" : null; },
    setSelectionRange(start: number, end: number, direction?: string) {
      this.range = [start, end, direction];
    }
  };
  const focusOwner = {
    dataset: { actionId: "action-a" },
    querySelectorAll: () => [replacementFocus]
  };
  const chatFallback = { focusCalls: 0, focus() { this.focusCalls++; } };
  let focusedId = "";
  const focused = {
    id: focusedId,
    isConnected: true,
    tagName: "TEXTAREA",
    selectionStart: 2,
    selectionEnd: 5,
    selectionDirection: "backward",
    focusCalls: 0,
    range: [] as unknown[],
    focus() { this.focusCalls++; },
    setSelectionRange(start: number, end: number, direction?: string) {
      this.range = [start, end, direction];
    },
    getAttribute(name: string) { return name === "aria-label" ? "Action summary" : null; },
    closest() { return focusOwner; }
  };
  const body = {};
  const notices: string[] = [];
  const context: TestContext = {
    document: {
      activeElement: focused,
      body,
      getElementById: (id: string) => id === focusedId ? focused : null
    },
    content: { scrollTop: 18, querySelectorAll: () => [] },
    chatHistory: { scrollTop: 42 },
    chatMessageInput: chatFallback,
    activeProjectFilePath: "C:\\projects\\story",
    navigator: { platform: "Win32" },
    project: { id: "project-1" },
    version: "version-1",
    projectConflict: false,
    isDirty: () => false,
    isWorkspaceBusy: () => false,
    updateHeader: () => {},
    renderChatPanel: () => {},
    render: () => {},
    setNotice: (message: string) => notices.push(message),
    notices,
    chatBusy: false
  };
  loadFunction(source, "projectPathIdentity", context);
  loadFunction(source, "isChatActionOwnerCurrent", context);
  loadFunction(source, "isChatCandidateContextCurrent", context);
  const capture = loadFunction(source, "captureChatActionUiState", context);
  const restore = loadFunction(source, "restoreChatActionUiState", context);
  const uiState = capture() as {
    contentScrollTop: number;
    chatHistoryScrollTop: number;
    selectionStart: number;
    selectionEnd: number;
    selectionDirection: string;
  };
  assert.equal(uiState.contentScrollTop, 18);
  assert.equal(uiState.chatHistoryScrollTop, 42);
  assert.equal(uiState.selectionStart, 2);
  assert.equal(uiState.selectionDirection, "backward");
  context.content = { scrollTop: 0 };
  context.chatHistory = { scrollTop: 0 };
  restore(uiState);
  assert.equal((context.content as { scrollTop: number }).scrollTop, 18);
  assert.equal((context.chatHistory as { scrollTop: number }).scrollTop, 42);
  assert.equal(focused.focusCalls, 1);
  assert.deepEqual(focused.range, [2, 5, "backward"]);
  focused.isConnected = false;
  context.content = { scrollTop: 0, querySelectorAll: () => [focusOwner] };
  restore(uiState);
  assert.equal(replacementFocus.focusCalls, 1);
  assert.deepEqual(replacementFocus.range, [2, 5, "backward"]);
  context.content = { scrollTop: 0, querySelectorAll: () => [] };
  restore(uiState);
  assert.equal(chatFallback.focusCalls, 1);

  const candidate = {
    candidateId: "candidate-1",
    projectId: "project-1",
    projectVersion: "version-1"
  };
  context.chatCandidate = candidate;
  let finishMetadata!: () => void;
  context.metadataSaveQueue = new Promise<void>((resolve) => { finishMetadata = resolve; });
  let applyCalls = 0;
  context.window = { demoCreator: { applyChatCandidate: () => { applyCalls++; } } };
  loadFunction(source, "isCurrentChatProposal", context);
  const apply = loadFunction(source, "applyChatProposal", context);
  const applying = apply() as Promise<void>;
  context.chatCandidate = { ...candidate, candidateId: "replacement" };
  finishMetadata();
  await applying;
  assert.equal(applyCalls, 0);
  assert.equal((context.chatCandidate as { candidateId: string }).candidateId, "replacement");
  assert.ok((context.notices as string[]).some((message) => message.includes("proposal changed")));

  context.chatCandidate = candidate;
  context.version = "version-1";
  context.projectConflict = false;
  context.metadataSaveQueue = Promise.resolve();
  let snapshotCalls = 0;
  context.applySnapshot = () => { snapshotCalls++; };
  context.content = { scrollTop: 0, querySelectorAll: () => [focusOwner] };
  let markPathApplyStarted!: () => void;
  const pathApplyStarted = new Promise<void>((resolve) => { markPathApplyStarted = resolve; });
  let finishPathChangedApply!: (result: unknown) => void;
  context.window = {
    demoCreator: {
      applyChatCandidate: () => {
        markPathApplyStarted();
        return new Promise((resolve) => { finishPathChangedApply = resolve; });
      }
    }
  };
  const applyingDifferentPath = apply() as Promise<void>;
  await pathApplyStarted;
  context.activeProjectFilePath = "C:\\projects\\other-copy";
  finishPathChangedApply({
    snapshot: { project: {}, version: "version-2" },
    warnings: [],
    undoId: "undo-path"
  });
  await applyingDifferentPath;
  assert.equal(context.projectConflict, false);
  assert.equal(snapshotCalls, 0);
  assert.equal((context.content as { scrollTop: number }).scrollTop, 0);
  context.activeProjectFilePath = "C:\\projects\\story";

  context.chatCandidate = candidate;
  context.version = "version-1";
  context.projectConflict = false;
  context.metadataSaveQueue = Promise.resolve();
  let markApplyStarted!: () => void;
  const applyStarted = new Promise<void>((resolve) => { markApplyStarted = resolve; });
  let finishApply!: (result: unknown) => void;
  context.window = {
    demoCreator: {
      applyChatCandidate: () => {
        markApplyStarted();
        return new Promise((resolve) => { finishApply = resolve; });
      }
    }
  };
  const applyingChangedProject = apply() as Promise<void>;
  await applyStarted;
  context.version = "unrelated-version";
  finishApply({ snapshot: { project: {}, version: "version-2" }, warnings: [], undoId: "undo-1" });
  await applyingChangedProject;
  assert.equal(context.projectConflict, true);
  assert.equal(snapshotCalls, 0);

  let finishDiscard!: () => void;
  context.version = "version-1";
  context.projectConflict = false;
  context.chatCandidate = {
    candidateId: "stale-candidate",
    projectId: "project-1",
    projectVersion: "version-1"
  };
  context.version = "stale-version";
  context.isDirty = () => true;
  context.window = {
    demoCreator: {
      discardChatCandidate: () => new Promise<void>((resolve) => { finishDiscard = resolve; })
    }
  };
  const discard = loadFunction(source, "discardChatCandidate", context);
  const discarding = discard() as Promise<void>;
  context.chatCandidate = { ...candidate, candidateId: "replacement-after-discard" };
  finishDiscard();
  await discarding;
  assert.equal((context.chatCandidate as { candidateId: string }).candidateId, "replacement-after-discard");
  assert.ok((context.notices as string[]).some((message) => message.includes("proposal was discarded")));
  const staleDirtyCandidate = {
    candidateId: "stale-dirty-candidate",
    projectId: "project-1",
    projectVersion: "older-version"
  };
  context.chatCandidate = staleDirtyCandidate;
  context.window = { demoCreator: { discardChatCandidate: async () => {} } };
  context.appendChatMessage = () => {};
  await (discard() as Promise<void>);
  assert.equal(context.chatCandidate, null);
  context.isDirty = () => false;

  let finishBatchDiscard!: () => void;
  const batchCandidate = { ...candidate, candidateId: "batch-1" };
  context.chatCandidate = null;
  context.chatBatchCandidate = batchCandidate;
  context.window = {
    demoCreator: {
      discardChatBatchCandidate: () => new Promise<void>((resolve) => { finishBatchDiscard = resolve; })
    }
  };
  const discardBatch = loadFunction(source, "discardChatBatchCandidate", context);
  const discardingBatch = discardBatch() as Promise<void>;
  context.chatBatchCandidate = { ...batchCandidate, candidateId: "batch-replacement" };
  finishBatchDiscard();
  await discardingBatch;
  assert.equal((context.chatBatchCandidate as { candidateId: string }).candidateId, "batch-replacement");

  let finishBatchMetadata!: () => void;
  context.chatBatchCandidate = batchCandidate;
  context.version = "version-1";
  context.projectConflict = false;
  context.metadataSaveQueue = new Promise<void>((resolve) => { finishBatchMetadata = resolve; });
  let applyBatchCalls = 0;
  context.window = { demoCreator: { applyChatBatchCandidate: () => { applyBatchCalls++; } } };
  const applyBatch = loadFunction(source, "applyChatBatchProposal", context);
  const applyingBatch = applyBatch() as Promise<void>;
  await Promise.resolve();
  assert.equal(context.chatBusy, true);
  assert.equal(applyBatchCalls, 0);
  context.chatBatchCandidate = { ...batchCandidate, candidateId: "batch-replacement-after-wait" };
  finishBatchMetadata();
  await applyingBatch;
  assert.equal(applyBatchCalls, 0);

  let finishUndoMetadata!: () => void;
  context.chatCandidate = null;
  context.chatUndoId = "undo-1";
  context.metadataSaveQueue = new Promise<void>((resolve) => { finishUndoMetadata = resolve; });
  let undoCalls = 0;
  context.window = { demoCreator: { undoChatChange: () => { undoCalls++; } } };
  const undo = loadFunction(source, "undoChatChange", context);
  const undoing = undo() as Promise<void>;
  context.chatUndoId = "undo-replaced";
  finishUndoMetadata();
  await undoing;
  assert.equal(undoCalls, 0);
  assert.equal(context.chatUndoId, "undo-replaced");
  assert.ok((context.notices as string[]).some((message) => message.includes("Refresh before undoing")));

  context.projectConflict = false;
  context.version = "version-1";
  context.chatUndoId = "undo-after-ipc";
  context.metadataSaveQueue = Promise.resolve();
  let markUndoStarted!: () => void;
  const undoStarted = new Promise<void>((resolve) => { markUndoStarted = resolve; });
  let finishUndo!: (result: unknown) => void;
  context.window = {
    demoCreator: {
      undoChatChange: () => {
        markUndoStarted();
        return new Promise((resolve) => { finishUndo = resolve; });
      }
    }
  };
  const undoChangedProject = undo() as Promise<void>;
  await undoStarted;
  context.version = "unrelated-version";
  finishUndo({ snapshot: { project: {}, version: "version-2" }, warnings: [] });
  await undoChangedProject;
  assert.equal(context.projectConflict, true);
  assert.equal(context.chatUndoId, "undo-after-ipc");

  context.projectConflict = false;
  context.version = "version-1";
  let finishBatchUndoMetadata!: () => void;
  context.chatBatchUndoId = "batch-undo-1";
  context.metadataSaveQueue = new Promise<void>((resolve) => { finishBatchUndoMetadata = resolve; });
  let undoBatchCalls = 0;
  context.window = { demoCreator: { undoChatBatchChange: () => { undoBatchCalls++; } } };
  const undoBatch = loadFunction(source, "undoChatBatchChange", context);
  const undoingBatch = undoBatch() as Promise<void>;
  context.chatBatchUndoId = "batch-undo-replaced";
  finishBatchUndoMetadata();
  await undoingBatch;
  assert.equal(undoBatchCalls, 0);
  assert.equal(context.chatBatchUndoId, "batch-undo-replaced");
});

test("own save notifications before IPC responses do not block Apply or Undo", async () => {
  const source = await readSource("index.ts");
  const createContext = () => {
    const project = { id: "project-1", editions: [{ id: "edition-1", story: { cues: [] } }] };
    const fingerprint = JSON.stringify(project);
    const context: TestContext = {
      project,
      navigator: { platform: "Win32" },
      structuredClone,
      version: "version-1",
      activeProjectFilePath: "C:\\projects\\story",
      projectConflict: false,
      projectAutosaveState: { status: "saved", pending: false, error: null, version: "version-1" },
      savedProject: structuredClone(project),
      savedFingerprint: fingerprint,
      lastQueuedFingerprint: fingerprint,
      autosaveQueued: 0,
      chatCandidate: null,
      chatBatchCandidate: null,
      chatUndoId: null,
      chatBatchUndoId: null,
      chatBusy: false,
      metadataSaveQueue: Promise.resolve(),
      isDirty: () => false,
      isWorkspaceBusy: () => false,
      projectPathIdentity: (filePath: string) => filePath.toLowerCase(),
      captureChatActionUiState: () => ({}),
      restoreChatActionUiState: () => {},
      updateHeader: () => {},
      renderChatPanel: () => {},
      render: () => {},
      setNotice: () => {},
      appendChatMessage: () => {},
      persistChatState: async () => true,
      editionCanvasPanes: new Map(),
      openCanvas: () => {},
      refreshEditorProposalDisplay: () => {},
      applySnapshot: (snapshot: unknown) => {
        const saved = snapshot as { project: typeof project; version: string };
        context.project = saved.project;
        context.version = saved.version;
      }
    };
    for (const name of [
      "projectPathIdentity",
      "isChatActionOwnerCurrent",
      "isChatCandidateContextCurrent",
      "isCurrentChatProposal"
    ]) {
      loadFunction(source, name, context);
    }
    const receive = loadFunction(source, "receiveAutosaveState", context);
    return {
      context,
      notify: () => receive({
        status: "saved",
        pending: false,
        error: null,
        version: "version-2"
      })
    };
  };
  const successfulResult = (project: unknown) => ({
    snapshot: { project, version: "version-2" },
    warnings: [],
    undoId: "undo-1"
  });
  const appliedProject = {
    id: "project-1",
    editions: [{ id: "edition-1", story: { cues: [{ id: "applied-cue" }] } }]
  };
  const undoneProject = {
    id: "project-1",
    editions: [{ id: "edition-1", story: { cues: [] } }]
  };

  const singleApply = createContext();
  const singleCandidate = {
    candidateId: "candidate-1",
    projectId: "project-1",
    editionId: "edition-1",
    projectVersion: "version-1",
    diff: []
  };
  singleApply.context.chatCandidate = singleCandidate;
  singleApply.context.window = {
    demoCreator: {
      applyChatCandidate: async () => {
        singleApply.notify();
        return successfulResult(appliedProject);
      }
    }
  };
  await (loadFunction(source, "applyChatProposal", singleApply.context)() as Promise<void>);
  assert.equal(singleApply.context.chatCandidate, null);
  assert.equal(singleApply.context.chatUndoId, "undo-1");
  assert.equal(singleApply.context.projectConflict, false);
  assert.equal((singleApply.context.project as typeof appliedProject).editions[0]?.story.cues[0]?.id, "applied-cue");

  const batchApply = createContext();
  const batchCandidate = {
    candidateId: "batch-1",
    projectId: "project-1",
    projectVersion: "version-1",
    editions: [{ editionId: "edition-1", diff: [] }]
  };
  batchApply.context.chatBatchCandidate = batchCandidate;
  batchApply.context.window = {
    demoCreator: {
      applyChatBatchCandidate: async () => {
        batchApply.notify();
        return successfulResult(appliedProject);
      }
    }
  };
  await (loadFunction(source, "applyChatBatchProposal", batchApply.context)() as Promise<void>);
  assert.equal(batchApply.context.chatBatchCandidate, null);
  assert.equal(batchApply.context.chatBatchUndoId, "undo-1");
  assert.equal(batchApply.context.projectConflict, false);
  assert.equal((batchApply.context.project as typeof appliedProject).editions[0]?.story.cues[0]?.id, "applied-cue");

  const singleUndo = createContext();
  singleUndo.context.project = appliedProject;
  singleUndo.context.chatUndoId = "undo-1";
  singleUndo.context.window = {
    demoCreator: {
      undoChatChange: async () => {
        singleUndo.notify();
        return successfulResult(undoneProject);
      }
    }
  };
  await (loadFunction(source, "undoChatChange", singleUndo.context)() as Promise<void>);
  assert.equal(singleUndo.context.chatUndoId, null);
  assert.equal(singleUndo.context.projectConflict, false);
  assert.deepEqual((singleUndo.context.project as typeof undoneProject).editions[0]?.story.cues, []);

  const batchUndo = createContext();
  batchUndo.context.project = appliedProject;
  batchUndo.context.chatBatchUndoId = "batch-undo-1";
  batchUndo.context.window = {
    demoCreator: {
      undoChatBatchChange: async () => {
        batchUndo.notify();
        return successfulResult(undoneProject);
      }
    }
  };
  await (loadFunction(source, "undoChatBatchChange", batchUndo.context)() as Promise<void>);
  assert.equal(batchUndo.context.chatBatchUndoId, null);
  assert.equal(batchUndo.context.projectConflict, false);
  assert.deepEqual((batchUndo.context.project as typeof undoneProject).editions[0]?.story.cues, []);
});

test("a successful autosave refreshes proposal controls without a full render or focus loss", async () => {
  const source = await readSource("index.ts");
  const project = { id: "project-1", name: "Edited" };
  const context: TestContext = {
    project,
    structuredClone,
    chatCandidate: null,
    chatBatchCandidate: null,
    version: "version-1",
    projectConflict: false,
    projectAutosaveState: { status: "saving", pending: true, error: null, version: "version-1" },
    savedFingerprint: JSON.stringify({ id: "project-1", name: "Saved" }),
    lastQueuedFingerprint: JSON.stringify(project),
    autosaveQueued: 0,
    activeProjectFilePath: "C:\\projects\\story",
    focused: true,
    refreshDisabled: true,
    panelRenders: 0,
    fullRenders: 0,
    isDirty: () => true,
    updateHeader: () => {},
    refreshEditorProposalDisplay: () => {},
    captureChatActionUiState: () => ({ focused: context.focused }),
    renderChatPanel: () => {
      context.panelRenders = Number(context.panelRenders) + 1;
      context.refreshDisabled = (context.isDirty as () => boolean)();
      context.focused = false;
    },
    restoreChatActionUiState: (state: unknown) => {
      context.focused = (state as { focused: boolean }).focused;
    },
    render: () => { context.fullRenders = Number(context.fullRenders) + 1; }
  };
  context.isDirty = loadFunction(source, "isDirty", context);
  const receive = loadFunction(source, "receiveAutosaveState", context);
  receive({
    status: "saved",
    pending: false,
    error: null,
    version: "version-2"
  });
  assert.equal((context.isDirty as () => boolean)(), false);
  assert.equal(context.refreshDisabled, false);
  assert.equal(context.panelRenders, 1);
  assert.equal(context.fullRenders, 0);
  assert.equal(context.focused, true);
});

test("refresh clears invalid or missing proposals but keeps retryable failures", async () => {
  const source = await readSource("index.ts");
  const refreshWithError = async (batch: boolean, message: string) => {
    const candidate = {
      candidateId: batch ? "batch-1" : "candidate-1",
      projectId: "project-1",
      projectVersion: "version-1",
      ...(batch ? { editions: [] } : {})
    };
    const context: TestContext = {
      project: { id: "project-1" },
      navigator: { platform: "Win32" },
      version: "version-1",
      activeProjectFilePath: "C:\\projects\\story",
      Error,
      projectConflict: false,
      chatBusy: false,
      chatCandidate: batch ? null : candidate,
      chatBatchCandidate: batch ? candidate : null,
      isDirty: () => false,
      isWorkspaceBusy: () => false,
      metadataSaveQueue: Promise.resolve(),
      captureChatActionUiState: () => ({}),
      restoreChatActionUiState: () => {},
      updateHeader: () => {},
      renderChatPanel: () => {},
      render: () => {},
      setNotice: () => {},
      window: {
        demoCreator: {
          refreshChatCandidate: async () => { throw new Error(message); },
          refreshChatBatchCandidate: async () => { throw new Error(message); }
        }
      }
    };
    for (const name of ["projectPathIdentity", "isChatActionOwnerCurrent", "isChatCandidateContextCurrent"]) {
      loadFunction(source, name, context);
    }
    loadFunction(source, "isInvalidChatProposalRefreshError", context);
    const refresh = loadFunction(source, "refreshChatProposal", context);
    await (refresh(batch) as Promise<void>);
    return { context, candidate };
  };

  const singleStoryChanged = await refreshWithError(
    false,
    "The selected story changed. Prepare a new consented request."
  );
  assert.equal(singleStoryChanged.context.chatCandidate, null);

  const batchSavedVersionChanged = await refreshWithError(
    true,
    "This project changed outside Demo Creator. Reload it before you save."
  );
  assert.equal(batchSavedVersionChanged.context.chatBatchCandidate, null);

  const singleMissing = await refreshWithError(false, "This change proposal is no longer active.");
  assert.equal(singleMissing.context.chatCandidate, null);
  const batchMissing = await refreshWithError(true, "This batch change proposal is no longer active.");
  assert.equal(batchMissing.context.chatBatchCandidate, null);

  const retryable = await refreshWithError(
    false,
    "Wait for the current chat request or save to finish."
  );
  assert.equal(retryable.context.chatCandidate, retryable.candidate);
});

test("saved history keeps 16,000-character replies and the 12,000-character user limit", async () => {
  const source = await readSource("index.ts");
  const messages: Array<{ role: string; text: string; outcome: string }> = [];
  let persisted = 0;
  const append = loadFunction(source, "appendChatMessage", {
    chatState: { messages },
    newId: () => `message-${messages.length + 1}`,
    renderChatHistory: () => {},
    persistChatState: async () => { persisted++; return true; }
  });
  const response = "r".repeat(16000);
  append("assistant", response, "candidate");
  assert.equal(messages[0]?.text.length, 16000);
  assert.equal(messages[0]?.text, response);
  append("user", "u".repeat(16000), "pending");
  assert.equal(messages[1]?.text.length, 12000);
  assert.equal(persisted, 2);
});

test("stream events stop at terminal state and cannot cross request generations", async () => {
  const source = await readSource("index.ts");
  const listeners: Array<(event: Record<string, unknown>) => void> = [];
  let renders = 0;
  const context: TestContext = {
    document: { createElement: () => ({ className: "" }) },
    project: { id: "project-1" },
    version: "version-1",
    chatRequestGeneration: 1,
    chatStream: null,
    newId: () => `stream-${renders}`,
    window: {
      demoCreator: {
        onChatStream: (listener: (event: Record<string, unknown>) => void) => {
          listeners.push(listener);
          return () => {};
        }
      }
    },
    renderChatHistory: () => { renders++; }
  };
  const begin = loadFunction(source, "beginChatStream", context);
  begin(["edition-1"], 1);
  const event = (type: string, sequence: number, extra: Record<string, unknown> = {}) => ({
    requestId: "request-1",
    agent: "Demo",
    binding: {
      kind: "demo-project",
      projectId: "project-1",
      projectVersion: "version-1",
      editionIds: ["edition-1"],
    },
    sequence,
    type,
    ...extra
  });

  listeners[0]!({
    ...event("start", 1),
    binding: {
      kind: "demo-project",
      projectId: "project-1",
      projectVersion: "version-1",
      editionIds: ["edition-1", "edition-1"],
    },
  });
  assert.equal((context.chatStream as { requestId: string }).requestId, "");
  listeners[0]!(event("start", 1));
  listeners[0]!(event("delta", 2, { delta: "Partial" }));
  assert.equal((context.chatStream as { text: string }).text, "Partial");

  context.chatRequestGeneration = 2;
  begin(["edition-1"], 2);
  const currentStream = context.chatStream;
  assert.equal((currentStream as { text: string }).text, "");
  listeners[0]!(event("start", 3, { requestId: "late-request" }));
  assert.equal(context.chatStream, currentStream);
  assert.equal((currentStream as { requestId: string }).requestId, "");

  listeners[1]!(event("start", 1));
  listeners[1]!(event("delta", 2, { delta: "Current" }));
  listeners[1]!(event("error", 3, { message: "Failed" }));
  assert.equal((context.chatStream as { text: string }).text, "Current");
  assert.equal((context.chatStream as { terminal: boolean }).terminal, true);
  assert.equal((context.chatStream as { incomplete: boolean }).incomplete, true);
  const terminalRenders = renders;
  listeners[1]!(event("delta", 4, { delta: "late" }));
  assert.equal((context.chatStream as { text: string }).text, "Current");
  assert.equal(renders, terminalRenders);
  context.chatRequestGeneration = 3;
  begin(["edition-1"], 3);
  listeners[2]!(event("start", 1, { requestId: "request-3" }));
  listeners[2]!(event("complete", 2, {
    requestId: "request-3",
    message: "x".repeat(16050)
  }));
  assert.equal((context.chatStream as { text: string }).text.length, 16050);
  assert.equal((context.chatStream as { terminal: boolean }).terminal, true);
  assert.equal((context.chatStream as { incomplete: boolean }).incomplete, false);
  const failedStream = { requestId: "request-error", sequence: 2, text: "Partial", terminal: false, incomplete: false };
  loadFunction(source, "markChatStreamIncomplete", { chatStream: failedStream })();
  assert.equal(failedStream.terminal, true);
  assert.equal(failedStream.incomplete, true);
  assert.match(source, /chatStream !== stream \|\| generation !== chatRequestGeneration/);
  assert.match(source, /event\.sequence <= stream\.sequence/);
});

test("workspace route labels the agent without adding a picker", async () => {
  const source = await readSource("index.ts");
  const label = loadFunction(source, "chatAgentLabel", {});
  assert.equal(label(true), "Pack agent");
  assert.equal(label(true, true), "Component Pack agent");
  assert.equal(label(false), "Demo agent");
  assert.match(findFunction(source, "renderChatPanel").getText(),
    /chatAgentLabel\(isPackChat,/);
  assert.equal(source.includes('id="chat-agent-label"'), true);
  assert.equal(source.includes('id="chat-agent-label" class="chat-agent-label" aria-label='), false);
  assert.equal(source.includes("<select id=\"chat-agent"), false);
});

test("late Packs parent chat loads cannot overwrite a different destination", async () => {
  const source = await readSource("index.ts");
  let resolve!: (state: { draft: string }) => void;
  const response = new Promise<{ draft: string }>((done) => { resolve = done; });
  const chatMessageInput = {
    value: "Project draft",
    selectionStart: 13,
    selectionEnd: 13,
  };
  const context: TestContext = {
    isWorkspaceBusy: () => false,
    packScreen: false,
    packBusy: false,
    flushBeforeProjectSwitch: async () => true,
    m1dBrowserOpening: null,
    m1dReferenceBrowserState: null,
    canvasPanelCollapsed: false,
    chatMessageInput,
    chatMentions: [],
    structuredClone,
    packChatWorkspaceSnapshot: null,
    packChatState: null,
    packChatReview: null,
    packChatNotice: "",
    packIntakeState: null,
    packLibraryChatState: null,
    packLibraryChatLoadGeneration: 0,
    packLandingChatDraft: "Packs draft",
    composerValueBeforeInput: "Project draft",
    disposePackCreator: null,
    packChatComposerTarget: "library",
    render() {},
    renderChatPanel() { throw new Error("late render"); },
    window: {
      demoCreator: {
        getPackLibraryChat: async () => response,
      },
    },
  };
  const open = loadFunction(source, "openPackWorkspaceAction", context);
  await open();
  assert.equal(chatMessageInput.value, "Packs draft");
  context.packChatWorkspaceSnapshot = { workspaceId: "other-pack" };
  chatMessageInput.value = "Other Pack draft";
  resolve({ draft: "Late parent draft" });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(chatMessageInput.value, "Other Pack draft");
  assert.equal(context.packLibraryChatState, null);
});

test("chat heading identifies Welcome, Packs, named Pack chats, projects, and tasks", async () => {
  const source = await readSource("index.ts");
  assert.doesNotMatch(findFunction(source, "renderChatRecipient").getText(), /Packs chat/u);
  assert.match(findFunction(source, "renderChatRecipient").getText(), /Pack chat/u);
  const stopped = new Error("Heading rendered");
  const cases = [
    { homeSelected: true, welcomeSetupOpen: true, expected: "Project chat" },
    { packScreen: true, expected: "Pack chat" },
    { packScreen: true, packIntakeState: { scope: { productName: "   " } }, expected: "Pack chat" },
    { packScreen: true, packIntakeState: { scope: { productName: "  Azure  " } }, expected: "Azure Pack chat" },
    { packScreen: true, packChatWorkspaceSnapshot: { brief: { product: { name: "Azure" } } }, expected: "Azure Pack chat" },
    { packScreen: true, packChatWorkspaceSnapshot: { brief: { product: { name: "" } } }, expected: "Pack chat" },
    { expected: "Launch chat" },
    { selectedProjectConversation: { kind: "agent-task", label: "Draft story" }, expected: "Draft story" },
  ];
  for (const { expected, ...state } of cases) {
    const heading = { textContent: "" };
    const context: TestContext = {
      project: { name: "Launch" }, homeSelected: false, welcomeSetupOpen: false, packScreen: false,
      selectedProjectConversation: null, packChatWorkspaceSnapshot: null, packIntakeState: null,
      disposePackCreator: null,
      chatPanel: { hidden: false, inert: false, classList: { toggle() {} } },
      workspaceBody: { classList: { toggle() {} } },
      renderChatRecipient() {},
      mustGet: () => heading,
      updateM1dReferenceBrowserPanel() { throw stopped; },
      ...state,
    };
    const renderPanel = loadFunction(source, "renderChatPanel", context);
    assert.throws(() => renderPanel(), (error) => error === stopped);
    assert.equal(heading.textContent, expected);
  }
});

test("completed Demo project activity stays attached to its own reply across a second turn and rerender", async () => {
  const source = await readSource("index.ts");
  const widgetHost = { isConnected: true, parentElement: null as unknown, remove() {} };
  const widget = { host: widgetHost, update() {} };
  const firstBody = { prependCalls: 0, prepend(host: unknown) {
    this.prependCalls += 1;
    widgetHost.parentElement = this;
  } };
  const firstNode = {
    dataset: {},
    querySelector: (selector: string) => selector === ".chat-message-body" ? firstBody : null,
  };
  const context: TestContext = {
    chatRenderedMessageNodes: new Map(),
    chatCompletedActivity: new Map(),
    chatStream: {
      requestId: "request-1",
      messageId: "stream-1",
      node: firstNode,
      activityState: { requestId: "request-1", status: "complete", tools: [] },
      activityWidget: widget,
    },
  };
  loadFunction(source, "bindChatStreamNode", context)("assistant-1");
  loadFunction(source, "attachCompletedChatActivity", context)("assistant-1", firstNode);
  const secondBody = { prepend() {} };
  const secondNode = {
    querySelector: (selector: string) => selector === ".chat-message-body" ? secondBody : null,
  };
  loadFunction(source, "attachCompletedChatActivity", context)("assistant-1", firstNode);
  loadFunction(source, "attachCompletedChatActivity", context)("assistant-2", secondNode);
  assert.equal(firstBody.prependCalls, 1);
  assert.equal((context.chatCompletedActivity as Map<string, unknown>).size, 1);
});

test("completed Demo project activity remounts after navigation unmount and preserves mounted identity", async () => {
  const source = await readSource("index.ts");
  let replacements = 0;
  const replacement = {
    host: { isConnected: true, parentElement: null as unknown },
    update() {},
  };
  const activity = {
    state: { requestId: "request-1", status: "complete", tools: [] },
    widget: {
      host: { isConnected: false, parentElement: null as unknown },
      update() { assert.fail("Detached React root must not be updated."); },
    },
  };
  const body = { prepend(host: unknown) {
    (host as { parentElement: unknown }).parentElement = body;
  } };
  const context: TestContext = {
    chatCompletedActivity: new Map([["assistant-1", activity]]),
    fluentPackChatActivity: () => { replacements += 1; return replacement; },
  };
  const attach = loadFunction(source, "attachCompletedChatActivity", context);
  attach("assistant-1", { querySelector: () => body });
  assert.equal(activity.widget, replacement);
  const identity = activity.widget;
  attach("assistant-1", { querySelector: () => body });
  assert.equal(activity.widget, identity);
  assert.equal(replacements, 1);
});

test("Demo caller outcome finalizes activity when completion events are missing", async () => {
  const source = await readSource("index.ts");
  const activity = {
    requestId: "request-final",
    status: "running",
    tools: [
      { toolCallId: "failed", label: "Failed tool", status: "failed" },
      { toolCallId: "running", label: "Unfinished tool", status: "running" },
    ],
  };
  const node = { dataset: {}, querySelector: () => null };
  const context: TestContext = {
    chatStream: {
      requestId: "request-final",
      messageId: "stream-final",
      node,
      activityState: activity,
      activityWidget: { host: {}, update() {} },
    },
    chatRenderedMessageNodes: new Map(),
    chatCompletedActivity: new Map(),
  };
  loadFunction(source, "bindChatStreamNode", context)("assistant-final", "error");
  const stored = (context.chatCompletedActivity as Map<string, { state: {
    status: string; tools: Array<{ status: string }>;
  }}>).get("assistant-final")!;
  assert.equal(stored.state.status, "error");
  assert.deepEqual(stored.state.tools.map((tool) => tool.status), ["failed", "failed"]);
});

test("Demo finalization remounts a detached activity root", async () => {
  const source = await readSource("index.ts");
  let remounts = 0;
  const detached = {
    host: { isConnected: false },
    update() { assert.fail("A detached React root must not be updated."); },
  };
  const replacement = { host: { isConnected: true }, update() {} };
  const context: TestContext = {
    chatStream: {
      requestId: "request-final",
      messageId: "stream-final",
      node: { dataset: {} },
      activityState: {
        requestId: "request-final",
        status: "running",
        tools: [],
      },
      activityWidget: detached,
    },
    chatRenderedMessageNodes: new Map(),
    chatCompletedActivity: new Map(),
    fluentPackChatActivity: () => { remounts += 1; return replacement; },
  };
  loadFunction(source, "bindChatStreamNode", context)("assistant-final", "complete");
  assert.equal(remounts, 1);
  assert.equal(
    (context.chatCompletedActivity as Map<string, { widget: unknown }>).get("assistant-final")?.widget,
    replacement,
  );
});

test("saved setup resumes into the name field and Back restores focus", async () => {
  const source = await readSource("index.ts");
  let createCount = 0;
  let continueCalls = 0;
  let retireCalls = 0;
  let failNextRetire = true;
  const retiredIntents: string[] = [];
  const nodes: RendererMockNode[] = [];
  const buttons: RendererMockNode[] = [];
  const restoredState = {
    schemaVersion: 1 as const,
    messages: [{
      id: "proposal-message",
      role: "assistant" as const,
      text: "Saved proposal.",
      createdAt: new Date().toISOString(),
      outcome: "sent" as const
    }],
    draft: "Keep this draft.",
    projectName: "Saved project",
    projectDescription: "Saved description.",
    proposalMessageId: "proposal-message"
  };
  const chatHistory = rendererMockNode("div") as RendererMockNode & {
    scrollTop: number;
    scrollHeight: number;
    clientHeight: number;
    replaceChildren(...items: RendererMockNode[]): void;
    querySelector(selector: string): RendererMockNode | null;
  };
  chatHistory.scrollTop = 0;
  chatHistory.scrollHeight = 0;
  chatHistory.clientHeight = 0;
  chatHistory.replaceChildren = (...items) => {
    chatHistory.children = [];
    chatHistory.append(...items);
  };
  chatHistory.querySelector = (selector) => {
    const matches = selector.includes("projectName")
      ? nodes.filter((node) => node.tag === "input" && node.name === "projectName")
      : selector.includes("welcome-continue")
        ? buttons.filter((node) => node.dataset.welcomeContinue === "true")
        : buttons.filter((node) => node.dataset.welcomeReview === "true");
    return matches[matches.length - 1] ?? null;
  };
  const context: TestContext = {
    welcomeChatState: restoredState,
    welcomeChatContextId: "",
    welcomeChatLoading: true,
    welcomeChatStream: null,
    welcomeProposal: null,
    welcomeSetupContinuationInFlight: false,
    welcomeSetupReviewExitInFlight: false,
    welcomeRequestDetails: null,
    welcomeMetadataNeedsRetry: false,
    welcomeRequestActive: false,
    welcomeStopping: false,
    chatHistory,
    chatMessageInput: rendererMockNode("textarea"),
    retryChatStateButton: rendererMockNode("button"),
    composerValueBeforeInput: "",
    setNotice() {},
    render() {},
    isWorkspaceBusy: () => false,
    scheduleWelcomeChatSave() {},
    run: (action: () => unknown) => action(),
    discardWelcomeProposal() {},
    formatChatTime: () => "",
    renderChatMarkdown: (text: string) => {
      const node = rendererMockNode("p");
      node.text = text;
      nodes.push(node);
      return node;
    },
    emptyState: () => rendererMockNode("div"),
    fluentChatProgress: () => rendererMockNode("div"),
    textElement: (tag: string, text: string) => {
      const node = rendererMockNode(tag);
      node.text = text;
      nodes.push(node);
      return node;
    },
    button: (label: string, action: () => unknown, options: { disabled?: boolean } = {}) => {
      const node = rendererMockNode("button");
      node.text = label;
      node.disabled = Boolean(options.disabled);
      node.action = action;
      buttons.push(node);
      return node;
    },
    document: {
      createElement: (tag: string) => {
        const node = rendererMockNode(tag);
        nodes.push(node);
        return node;
      }
    },
    window: {
      demoCreator: {
        loadWelcomeChat: async () => ({ state: restoredState, contextId: "welcome-context", notice: "" }),
        continueWelcomeProjectSetup: async () => ({
          creationIntentId: `intent-${++continueCalls}`,
          messageId: "proposal-message"
        }),
        retireWelcomeProposal: async (_contextId: string, intentId: string) => {
          retireCalls += 1;
          if (failNextRetire) {
            failNextRetire = false;
            throw new Error("Retirement failed.");
          }
          retiredIntents.push(intentId);
        },
        createWelcomeProject: async () => { createCount++; return null; }
      }
    }
  };
  const renderWelcomeProposalCard = loadFunction(source, "renderWelcomeProposalCard", context);
  loadFunction(source, "renderWelcomeSetupContinuation", context);
  loadFunction(source, "renderWelcomeCreationAttemptCard", context);
  const continueSetup = loadFunction(source, "continueWelcomeProjectSetup", context);
  loadFunction(source, "leaveWelcomeProjectSetup", context);
  const renderWelcomeChatHistory = loadFunction(source, "renderWelcomeChatHistory", context);
  const focusWelcomeProjectName = loadFunction(source, "focusWelcomeProjectName", context);
  context.renderChatHistory = () => {
    chatHistory.replaceChildren();
    renderWelcomeChatHistory(0, false);
  };
  const loadState = loadFunction(source, "loadWelcomeChatState", context);
  await loadState();
  assert.equal(context.welcomeProposal, null, "Loading saved details must not restore an active proposal.");
  assert.equal(createCount, 0, "Loading saved details must not create a project.");
  renderWelcomeChatHistory(0, false);
  assert.ok(buttons.some((node) => node.text === "Continue project setup"));

  await continueSetup();
  assert.equal(createCount, 0, "Continue opens review and does not create.");
  assert.equal(chatHistory.querySelector('input[name="projectName"]')?.focused, true);

  const back = buttons.find((node) => node.text === "Back");
  assert.ok(back?.action);
  const backAction = back.action as () => Promise<void>;
  await assert.rejects(backAction(), /Retirement failed/);
  assert.equal((context.welcomeProposal as { creationIntentId: string } | null)?.creationIntentId, "intent-1");
  assert.equal(restoredState.projectName, "Saved project");
  assert.equal(restoredState.projectDescription, "Saved description.");
  assert.equal(restoredState.draft, "Keep this draft.");

  const firstExit = backAction();
  const duplicateExit = backAction();
  await Promise.all([firstExit, duplicateExit]);
  assert.equal(retireCalls, 2, "Repeated Back activation must share one retirement.");
  assert.deepEqual(retiredIntents, ["intent-1"]);
  assert.equal(chatHistory.querySelector("[data-welcome-continue]")?.focused, true);

  const continueOnce = continueSetup();
  const repeatedContinue = continueSetup();
  await Promise.all([continueOnce, repeatedContinue]);
  assert.equal(continueCalls, 2, "Repeated Continue activation must create one review intent.");
  assert.equal((context.welcomeProposal as { creationIntentId: string } | null)?.creationIntentId, "intent-2");
  const secondBack = [...buttons].reverse().find((node) => node.text === "Back");
  assert.ok(secondBack?.action);
  const secondBackAction = secondBack.action as () => Promise<void>;
  await Promise.all([secondBackAction(), secondBackAction()]);
  assert.deepEqual(retiredIntents, ["intent-1", "intent-2"]);
  assert.equal(chatHistory.querySelector("[data-welcome-continue]")?.focused, true);

  const freshProposal = {
    creationIntentId: "intent-3",
    messageId: "proposal-message",
    reviewing: false
  };
  context.welcomeProposal = freshProposal;
  renderWelcomeChatHistory(0, false);
  const review = [...buttons].reverse().find((node) => node.text === "Review project");
  assert.ok(review?.action);
  review.action();
  assert.equal(chatHistory.querySelector('input[name="projectName"]')?.focused, true);
  const reviewBack = [...buttons].reverse().find((node) => node.text === "Back");
  assert.ok(reviewBack?.action);
  reviewBack.action();
  assert.equal(chatHistory.querySelector("[data-welcome-review]")?.focused, true);
  assert.equal(typeof renderWelcomeProposalCard, "function");
  assert.equal(typeof focusWelcomeProjectName, "function");
});

test("text buttons keep the 32px minimum and diff actions use the text-button class", async () => {
  const css = await readSource("styles.css");
  const assertTextButtonMinHeight = (source: string): void => {
    const rule = [...source.matchAll(/(?:^|\n)\s*\.text-button\s*\{([^}]*)\}/g)].at(-1)?.[1];
    assert.ok(rule, "Expected a final .text-button CSS rule.");
    const minHeight = [...rule.matchAll(/\bmin-height:\s*([^;]+);/g)].at(-1)?.[1]?.trim();
    assert.equal(minHeight, "var(--size320)");
  };
  assertTextButtonMinHeight(css);

  const rulePattern = /(?:^|\n)\s*\.text-button\s*\{([^}]*)\}/g;
  const finalRule = [...css.matchAll(rulePattern)].at(-1);
  assert.ok(finalRule, "Expected a final .text-button CSS rule.");
  assert.ok(finalRule.index !== undefined, "Expected the final .text-button rule offset.");
  const faultyRule = finalRule[0].replace(
    /(\bmin-height:\s*)var\(--size320\)/,
    "$1var(--size280)"
  );
  assert.notEqual(faultyRule, finalRule[0], "Expected fault injection to change the final .text-button minimum.");
  const faultyCss = css.slice(0, finalRule.index) + faultyRule +
    css.slice(finalRule.index + finalRule[0].length);
  assert.throws(() => assertTextButtonMinHeight(faultyCss));

  const source = await readSource("index.ts");
  assert.match(
    findFunction(source, "renderDiffEntry").getText(),
    /const open = button\("Open in editor",[\s\S]*?\},\s*\{\s*className:\s*"text-button"/
  );
});
