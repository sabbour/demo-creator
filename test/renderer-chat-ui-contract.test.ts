import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Listbox, Option } from "@fluentui/react-components";
import { DocumentRegular, LinkRegular } from "@fluentui/react-icons";
import * as ts from "typescript";

type TestContext = Record<string, unknown>;
type TestFunction = (...args: unknown[]) => unknown;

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
  const declaration = findFunction(source, name);
  const javascript = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  runInNewContext(`${javascript}\nglobalThis.__rendererFunction = ${name};`, context);
  return context.__rendererFunction as TestFunction;
}

type RendererMockNode = {
  id: string;
  tag: string;
  className: string;
  title: string;
  text?: string;
  dataset: Record<string, string>;
  children: RendererMockNode[];
  action?: () => void;
  classList: { add(...names: string[]): void };
  setAttribute(name: string, value: string): void;
  append(...items: RendererMockNode[]): void;
  prepend(...items: RendererMockNode[]): void;
  focus(): void;
};

function rendererMockNode(tag: string): RendererMockNode {
  return {
    id: "",
    tag,
    className: "",
    title: "",
    dataset: {},
    children: [],
    classList: { add: () => {} },
    setAttribute: () => {},
    append(...items) { this.children.push(...items); },
    prepend(...items) { this.children.unshift(...items); },
    focus: () => {}
  };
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
    LinkRegular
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
        { value: "reference:brief", label: "Brief", kind: "reference", detail: "document · context only" }
      ],
      activeValue: "edition:one",
      disabled: false,
      onSelect: (value: string) => selected.push(value)
    }
  });
  assert.equal(element.type, Listbox);
  assert.equal(element.props["aria-label"], "Available editions and References");
  assert.equal(element.props.id, "chat-mention-listbox");
  const options = React.Children.toArray(element.props.children) as React.ReactElement[];
  assert.equal(options.length, 2);
  assert.ok(options.every((option) => option.type === Option));
  element.props.onOptionSelect({}, { optionValue: "reference:brief" });
  assert.deepEqual(selected, ["reference:brief"]);

  const markup = renderToStaticMarkup(element);
  assert.match(markup, /role="listbox"/);
  assert.match(markup, /role="option"/);
  assert.match(markup, /Launch/);
  assert.match(markup, /Edition/);
  assert.match(markup, /Brief/);
  assert.match(markup, /Reference/);
});

test("mention options keep stable IDs, disambiguate duplicate names, and filter by name or type", async () => {
  const source = await readSource("index.ts");
  const context: TestContext = {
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

  assert.equal(input.value, "Add @Launch ");
  assert.equal(chatMentions.length, 1);
  assert.deepEqual(
    JSON.parse(JSON.stringify(chatMentions[0])),
    { kind: "edition", editionId: "edition-1", label: "Launch", start: 4, end: 11 }
  );
  assert.match(source, /Remove @\$\{mention\.label\} \$\{mention\.kind\} mention/);
  assert.match(source, /inputType === "insertText"[\s\S]*?inputEvent\.data === "@"/);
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
    project: { editions: [], references: [] },
    chatMentions: [{ kind: "edition", editionId: "deleted-edition", label: "Deleted", start: 0, end: 8 }],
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
    setAttribute(name: string, value: string): void;
    append(...items: MockNode[]): void;
  };
  const node = (tag: string): MockNode => ({
    tag,
    className: "",
    title: "",
    attributes: new Map<string, string>(),
    children: [],
    setAttribute(name: string, value: string) { this.attributes.set(name, value); },
    append(...items: MockNode[]) {
      this.children.push(...items);
    }
  });
  type ChatHistory = {
    scrollTop: number;
    scrollHeight: number;
    clientHeight: number;
    children: MockNode[];
    replaceChildren(): void;
    append(item: MockNode): void;
  };
  const history: ChatHistory = {
    scrollTop: 0,
    scrollHeight: 100,
    clientHeight: 100,
    children: [],
    replaceChildren() { this.children = []; },
    append(item: MockNode) { this.children.push(item); }
  };
  const context: TestContext = {
    document: { createElement: node },
    chatHistory: history,
    chatState: {
      messages: [{
        id: "saved-reply",
        role: "assistant",
        text: "Saved reply",
        createdAt: "2026-11-06T08:00:00.000Z",
        outcome: "sent"
      }]
    },
    project: { editions: [] },
    chatBusy: true,
    generating: false,
    chatRequestActive: true,
    chatRequestDispatched: true,
    chatStream: null,
    fluentChatProgress: (label: string) => Object.assign(node("progress"), { label }),
    renderChatMarkdown: (text: string) => Object.assign(node("markdown"), { text }),
    textElement: (_tag: string, text: string) => Object.assign(node("text"), { text }),
    formatChatTime: () => "time",
    run: () => {},
    window: { demoCreator: { openExternalLink: () => {} } }
  };
  loadFunction(source, "chatPendingLabel", context);
  const render = loadFunction(source, "renderChatHistory", context);

  render();
  assert.equal(history.children.some((item) =>
    item.children.some((child) => child.children.some((content) => content.text === "Saved reply"))
  ), true);
  assert.equal(history.children.find((item) => item.className === "chat-message chat-message-assistant chat-progress")
    ?.children[0]?.label, "Waiting for a response…");

  context.chatStream = { requestId: "request-1", sequence: 2, text: "Partial", terminal: false, incomplete: false };
  render();
  assert.equal(history.children.some((item) =>
    item.className.includes("chat-streaming") && item.children.some((child) => child.text === "Partial")
  ), true);
  assert.equal(history.children.find((item) => item.className.includes("chat-progress"))
    ?.children[0]?.label, "Receiving response…");

  context.chatStream = { requestId: "request-1", sequence: 3, text: "Complete", terminal: true, incomplete: false };
  render();
  const completed = history.children.find((item) => item.className.includes("chat-stream-complete"));
  if (!completed) throw new Error("Expected the completed stream text to remain visible until it enters history.");
  assert.equal(history.children.some((item) => item.className.includes("chat-progress")), false);

  context.chatRequestActive = false;
  context.chatStream = { requestId: "request-1", sequence: 4, text: "Partial", terminal: true, incomplete: true };
  render();
  const incomplete = history.children.find((item) => item.className.includes("chat-stream-incomplete"));
  if (!incomplete) throw new Error("Expected the stopped response to remain visible as incomplete.");
  assert.equal(incomplete.children.some((child) => child.text === "Incomplete response."), true);
  assert.equal(history.children.some((item) => item.className.includes("chat-progress")), false);
});

test("review and diff navigation keep Chat focus, select Editor, and fall back without changing the source", async () => {
  const source = await readSource("index.ts");
  const cue = { id: "cue-1", actions: [{ id: "action-1" }] };
  const project = {
    id: "project-1",
    editions: [{ id: "edition-1", name: "Launch", story: { cues: [cue] } }]
  };
  const candidate = {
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
        outcome: "candidate"
      },
      {
        id: "candidate-message",
        role: "assistant",
        text: "Proposed changes",
        createdAt: "2026-11-06T08:00:00.000Z",
        outcome: "candidate"
      }
    ],
    canvases: [] as Array<Record<string, unknown>>,
    activeCanvasInstanceId: null as string | null,
    selectedEditionId: null as string | null
  };
  const canvasOpeners = new Map<string, string>();
  const editionCanvasPanes = new Map<string, string>();
  const focusCalls: string[] = [];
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
    append(item: RendererMockNode) { this.children.push(item); }
  };
  const context: TestContext = {
    document: {
      createElement: rendererMockNode,
      getElementById: (id: string) => ({ focus: () => focusCalls.push(id) })
    },
    chatHistory: history,
    chatState,
    chatBusy: false,
    generating: false,
    chatRequestActive: false,
    chatRequestDispatched: false,
    chatStream: null,
    chatCandidate: candidate,
    project,
    version: "version-1",
    chatMessageInput,
    canvasOpeners,
    editionCanvasPanes,
    sdkCanvasAvailability: new Map([["canvas-1", { status: "available", ownerEpoch: 1 }]]),
    sdkCanvasEpochs: new Map([["canvas-1", 1]]),
    canvasReturnFocusId: "",
    chatSelectedEditionId: "",
    view: { kind: "project" },
    isWorkspaceBusy: () => false,
    clearChatRequestDetails: () => {},
    newId: () => `canvas-${++canvasNumber}`,
    render: () => {},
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
  loadFunction(source, "selectEditionCanvasPane", context);
  loadFunction(source, "selectCanvasItem", context);
  loadFunction(source, "closeCanvasInstance", context);
  loadFunction(source, "closeActiveCanvas", context);
  const renderHistory = loadFunction(source, "renderChatHistory", context);
  const renderDiffEntry = loadFunction(source, "renderDiffEntry", context);
  renderHistory();

  const review = buttons.find((button) => button.text === "Review changes");
  assert.equal(review?.id, "chat-review-changes");
  assert.equal(buttons.filter((button) => button.text === "Review changes").length, 1);
  review?.action?.();
  assert.equal(canvasOpeners.get("canvas-1"), "chat-review-changes");
  assert.equal(editionCanvasPanes.get("edition-1"), "changes");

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
  assert.equal(editionCanvasPanes.get("edition-1"), "editor");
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
  assert.equal(editionCanvasPanes.get("edition-1"), "editor");
  assert.equal(canvasOpeners.get("canvas-1"), "chat-review-changes");
  assert.deepEqual(project.editions[0]!.story, storyWithoutCue);
  assert.equal(context.chatCandidate, candidateBefore);
  assert.equal(chatMessageInput.value, "Keep this unsent draft.");

  loadFunction(source, "closeActiveCanvas", context)();
  assert.equal(focusCalls.at(-1), "chat-review-changes");
  assert.equal(canvasOpeners.has("canvas-1"), false);
  review?.action?.();
  assert.equal(chatState.canvases.at(-1)?.editionId, "edition-1");
  assert.equal(editionCanvasPanes.get("edition-1"), "changes");
  assert.equal(canvasOpeners.get("canvas-2"), "chat-review-changes");
  assert.match(source, /setNotice\("Review the proposed changes in the edition's Changes view\. Apply or Discard from Chat\."\)/);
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
    project: { id: "project-1" },
    version: "version-1",
    chatRequestGeneration: 1,
    chatStream: null,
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
    projectId: "project-1",
    projectVersion: "version-1",
    editionIds: ["edition-1"],
    sequence,
    type,
    ...extra
  });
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
  assert.equal((context.chatStream as { text: string }).text.length, 16000);
  assert.equal((context.chatStream as { terminal: boolean }).terminal, true);
  assert.equal((context.chatStream as { incomplete: boolean }).incomplete, false);
  const failedStream = { requestId: "request-error", sequence: 2, text: "Partial", terminal: false, incomplete: false };
  loadFunction(source, "markChatStreamIncomplete", { chatStream: failedStream })();
  assert.equal(failedStream.terminal, true);
  assert.equal(failedStream.incomplete, true);
  assert.match(source, /chatStream !== stream \|\| generation !== chatRequestGeneration/);
  assert.match(source, /event\.sequence <= stream\.sequence/);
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
