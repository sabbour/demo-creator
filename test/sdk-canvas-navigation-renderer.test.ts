import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { runInNewContext } from "node:vm";
import test from "node:test";
import * as ts from "typescript";
import type { SdkCanvasNavigation } from "../src/shared/sdk-canvas.js";

type TestContext = Record<string, unknown>;
type TestFunction = (...args: unknown[]) => unknown;

function loadFunction(source: string, name: string, context: TestContext): TestFunction {
  context.actionFormDraft ??= null;
  const file = ts.createSourceFile("renderer.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === name
  );
  assert.ok(declaration && ts.isFunctionDeclaration(declaration), `Expected function ${name}.`);
  const javascript = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  runInNewContext(`${javascript}\nglobalThis.__rendererFunction = ${name};`, context);
  return context.__rendererFunction as TestFunction;
}

type HostNode = {
  hidden: boolean;
  disabled: boolean;
  id: string;
  className: string;
  textContent: string;
  dataset: Record<string, string>;
  children: HostNode[];
  classList: { toggle(name: string, force?: boolean): void; add(...names: string[]): void };
  append(...items: HostNode[]): void;
  replaceChildren(...items: HostNode[]): void;
  setAttribute(name: string, value: string): void;
  contains(node: unknown): boolean;
};

function hostNode(): HostNode {
  return {
    hidden: false,
    disabled: false,
    id: "",
    className: "",
    textContent: "",
    dataset: {},
    children: [],
    classList: { toggle() {}, add() {} },
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = [...items]; },
    setAttribute() {},
    contains: () => false
  };
}

test("SDK canvas navigation acknowledges guarded local application only", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  const cue = { id: "cue-1", actions: [{ id: "action-1" }] };
  const project = {
    id: "project-1",
    editions: [{ id: "edition-1", name: "Launch", story: { cues: [cue] } }]
  };
  const draft = { narration: "Keep this unsaved text." };
  const editorCanvas = {
    instanceId: "editor-1",
    type: "edition",
    projectId: project.id,
    editionId: "edition-1",
    selectedCueId: "previous-cue",
    selectedActionId: "previous-action",
    draft
  };
  const chatState = {
    canvases: [editorCanvas],
    activeCanvasInstanceId: editorCanvas.instanceId,
    selectedEditionId: editorCanvas.editionId
  };
  const sdkCanvasEpochs = new Map([[editorCanvas.instanceId, 1]]);
  const sdkCanvasAvailability = new Map();
  const notices: Array<{ text: string; error: boolean }> = [];
  let busy = false;
  const context: TestContext = {
    project,
    chatState,
    version: "a".repeat(64),
    sdkCanvasEpochs,
    sdkCanvasAvailability,
    view: { kind: "project" },
    chatSelectedEditionId: "",
    canvasReturnFocusId: "",
    packScreen: false,
    canvasOpeners: new Map(),
    document: { getElementById: () => null },
    isWorkspaceBusy: () => busy,
    setNotice: (text: string, error: boolean) => notices.push({ text, error }),
    render: () => {},
    renderCanvasHost: () => {},
    clearChatRequestDetails: () => {},
    persistChatState: async () => {}
  };
  context.openCanvas = loadFunction(source, "openCanvas", context);
  context.markSdkCanvasUnavailable = loadFunction(source, "markSdkCanvasUnavailable", context);
  const receive = loadFunction(source, "receiveSdkCanvasNavigation", context) as
    (navigation: SdkCanvasNavigation) => boolean;
  const navigation: SdkCanvasNavigation = {
    type: "open",
    navigationId: "navigation-1",
    requestId: "request-1",
    projectId: project.id,
    projectVersion: "a".repeat(64),
    editionId: "edition-1",
    instanceId: editorCanvas.instanceId,
    ownerEpoch: 1,
    selectedCueId: cue.id,
    selectedActionId: cue.actions[0]!.id
  };
  const beforeRefusal = structuredClone(chatState);

  busy = true;
  assert.equal(receive(navigation), false);
  assert.deepEqual(chatState, beforeRefusal);
  busy = false;

  assert.equal(receive({ ...navigation, projectVersion: "b".repeat(64) }), false);
  assert.deepEqual(chatState, beforeRefusal);

  sdkCanvasEpochs.set(editorCanvas.instanceId, 2);
  assert.equal(receive(navigation), false);
  assert.deepEqual(chatState, beforeRefusal);

  sdkCanvasEpochs.set(editorCanvas.instanceId, 1);
  assert.equal(receive(navigation), true);
  assert.equal((context.view as { kind: string }).kind, "edition");
  assert.equal((context.view as { id: string }).id, editorCanvas.editionId);
  assert.equal(chatState.activeCanvasInstanceId, editorCanvas.instanceId);
  assert.equal(editorCanvas.selectedCueId, cue.id);
  assert.equal(editorCanvas.selectedActionId, cue.actions[0]!.id);
  assert.equal(editorCanvas.draft, draft);
  assert.equal(notices.length, 2);
});

function tabIds(node: HostNode): string[] {
  return node.children.flatMap((child) => [child.id, ...tabIds(child)]).filter(Boolean);
}

function findTab(node: HostNode, id: string): HostNode | undefined {
  for (const child of node.children) {
    if (child.id === id) return child;
    const nested = findTab(child, id);
    if (nested) return nested;
  }
  return undefined;
}

test("renderCanvasHost keeps Home and Pack content visible and switches to the active browser", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  const canvasTabs = hostNode();
  const canvasWorkArea = hostNode();
  const browserHost = hostNode();
  const canvasTitle = hostNode();
  const closeCanvas = hostNode();
  const canvasHost = hostNode();
  const context: TestContext = {
    project: null,
    homeSelected: false,
    packScreen: false,
    chatState: null,
    view: { kind: "project" },
    m1dBrowserPaneOpen: false,
    m1dReferenceBrowserState: null,
    m1dBrowserTabActive: false,
    m1dBrowserOperationPending: false,
    m1dBrowserCleanupRestoreError: false,
    sdkCanvasAvailability: new Map(),
    canvasTabs,
    canvasWorkArea,
    browserHost,
    canvasTitle,
    isHomeDestination: () => !context.project || context.homeSelected,
    document: {
      activeElement: null,
      createElement: () => hostNode(),
      getElementById: () => null
    },
    HTMLElement: class HTMLElement {},
    HTMLInputElement: class HTMLInputElement {},
    HTMLTextAreaElement: class HTMLTextAreaElement {},
    mustGet: (selector: string) => selector === "#close-canvas" ? closeCanvas : canvasHost,
    button: (label: string, _onClick: unknown, options: { className?: string; disabled?: boolean } = {}) =>
      Object.assign(hostNode(), {
        textContent: label,
        className: options.className ?? "",
        disabled: options.disabled ?? false,
      }),
    browserIconButton: () => hostNode(),
    packView: "editor",
    packIntakeState: null,
    packChatWorkspaceSnapshot: null,
    packOwner: null,
    selectPackViewTab: () => {},
    fluentTextElement: (_tag: string, text: string) => Object.assign(hostNode(), { textContent: text }),
    updateFluentButton: () => {},
    canvasLabel: () => "Editor",
    getMentionDisplayLabel: () => null,
    selectWorkspaceCanvasTab: () => {},
    selectBrowserCanvasTab: () => {},
    createM1dReferenceBrowserPanel: () => hostNode(),
    updateM1dReferenceBrowserPanel: () => {}
  };
  const renderCanvasHost = loadFunction(source, "renderCanvasHost", context);
  const renderSharedBrowserPane = loadFunction(source, "renderSharedBrowserPane", context);
  const render = () => {
    renderCanvasHost();
    renderSharedBrowserPane();
  };

  render();
  assert.equal(canvasTitle.textContent, "Welcome");
  assert.equal(canvasWorkArea.hidden, false);
  assert.equal(browserHost.hidden, true);

  context.packScreen = true;
  render();
  assert.equal(canvasTitle.textContent, "Pack workspace");
  assert.equal(canvasWorkArea.hidden, false);
  assert.equal(browserHost.hidden, true);
  assert.deepEqual(tabIds(canvasTabs), [
    "canvas-tab-pack-editor",
    "canvas-tab-pack-references",
    "canvas-tab-browser",
  ]);
  assert.equal(findTab(canvasTabs, "canvas-tab-browser")!.disabled, false);

  context.packChatWorkspaceSnapshot = { workspaceId: "workspace-1", revision: 0 };
  render();
  assert.deepEqual(tabIds(canvasTabs), [
    "canvas-tab-pack-editor",
    "canvas-tab-pack-references",
    "canvas-tab-browser",
  ]);
  assert.match(findTab(canvasTabs, "canvas-tab-pack-editor")!.className, /active/u);
  assert.equal(findTab(canvasTabs, "canvas-tab-browser")!.disabled, true);

  context.packOwner = { workspaceId: "workspace-1", revision: 0, ownerGeneration: 1 };
  render();
  assert.equal(findTab(canvasTabs, "canvas-tab-browser")!.disabled, false);

  context.m1dBrowserPaneOpen = true;
  context.m1dBrowserTabActive = true;
  render();
  assert.equal(canvasTitle.textContent, "Pack workspace");
  assert.equal(canvasWorkArea.hidden, true);
  assert.equal(browserHost.hidden, false);
  const browserGroup = canvasTabs.children.find((child) => child.className === "canvas-tab-group");
  assert.ok(browserGroup);
  assert.match(findTab(browserGroup, "canvas-tab-browser")!.className, /active/u);
  assert.doesNotMatch(findTab(canvasTabs, "canvas-tab-pack-editor")!.className, /active/u);
  context.packChatWorkspaceSnapshot = null;
  context.packOwner = null;

  context.packScreen = false;
  context.project = {
    id: "project-1",
    editions: [{ id: "edition-1", name: "Launch" }]
  };
  context.view = { kind: "edition", id: "edition-1" };
  context.chatState = {
    canvases: [{
      instanceId: "editor-1",
      type: "edition",
      editionId: "edition-1"
    }],
    activeCanvasInstanceId: "editor-1"
  };
  render();
  assert.equal(canvasTitle.textContent, "Launch");
  assert.equal(canvasWorkArea.hidden, true);
  assert.equal(browserHost.hidden, false);
});
