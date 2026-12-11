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
  context.directorDestination ??= "chief-director";
  context.directorProjection ??= null;
  context.isWorkspaceBusy ??= () => false;
  context.directorNavigation ??= [];
  context.m1dViewportMenuOverlayTokens ??= new Set();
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
  attributes: Record<string, string>;
  listeners: Record<string, Array<(event: { preventDefault(): void }) => void>>;
  parentElement: HostNode | null;
  isConnected: boolean;
  classList: { toggle(name: string, force?: boolean): void; add(...names: string[]): void };
  append(...items: HostNode[]): void;
  replaceChildren(...items: HostNode[]): void;
  addEventListener(name: string, listener: (event: { target?: HostNode; key?: string; preventDefault(): void }) => void): void;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  removeAttribute(name: string): void;
  click(): void;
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
    parentElement: null,
    isConnected: true,
    classList: { toggle() {}, add() {} },
    append(...items) {
      for (const item of items) item.parentElement = this;
      this.children.push(...items);
    },
    replaceChildren(...items) {
      for (const item of this.children) item.parentElement = null;
      for (const item of items) item.parentElement = this;
      this.children = [...items];
    },
    addEventListener(name, listener) {
      (this.listeners[name] ??= []).push(listener);
    },
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    getAttribute(name) {
      return this.attributes[name] ?? null;
    },
    removeAttribute(name) {
      delete this.attributes[name];
    },
    attributes: {},
    listeners: {},
    click() {
      for (const listener of this.listeners.click ?? []) {
        listener({ preventDefault() {} });
      }
    },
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
    directorNavigation: [{ id: "chief-director", label: "Chief Director" }],
    directorDestination: "chief-director",
    welcomeSetupOpen: false,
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

function nodeText(node: HostNode): string {
  return `${node.textContent}${node.children.map(nodeText).join("")}`;
}

test("renderCanvasHost keeps Home and Pack content visible and switches to the active browser", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  const canvasTabs = hostNode();
  const canvasWorkArea = hostNode();
  const browserHost = hostNode();
  const canvasTitle = hostNode();
  const closeCanvas = hostNode();
  const canvasHost = hostNode();
  const canvasBreadcrumb = hostNode();
  let openedPackList = 0;
  const context: TestContext = {
    project: null,
    homeSelected: false,
    welcomeSetupOpen: false,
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
    content: canvasWorkArea,
    canvasTitle,
    canvasPanelCollapsed: false,
    isHomeDestination: () => !context.project || context.homeSelected,
    document: {
      activeElement: null,
      createElement: () => hostNode(),
      getElementById: () => null
    },
    HTMLElement: class HTMLElement {},
    HTMLInputElement: class HTMLInputElement {},
    HTMLTextAreaElement: class HTMLTextAreaElement {},
    mustGet: (selector: string) => selector === "#close-canvas"
      ? closeCanvas
      : selector === "#canvas-breadcrumb" ? canvasBreadcrumb : canvasHost,
    button: (label: string, _onClick: unknown, options: { className?: string; disabled?: boolean } = {}) =>
      Object.assign(hostNode(), {
        textContent: label,
        className: options.className ?? "",
        disabled: options.disabled ?? false,
      }),
    browserIconButton: (_label: string, _icon: string, _action: unknown, _disabled: boolean, id: string) =>
      Object.assign(hostNode(), { id }),
    packView: "editor",
    packSnapshot: null,
    packIntakeState: null,
    packChatWorkspaceSnapshot: null,
    packComponentName: null,
    disposePackCreator: null,
    packOwner: null,
    selectPackViewTab: () => {},
    runPackOperation: () => {},
    closePackWorkspace: async () => true,
    fluentTextElement: (_tag: string, text: string) => Object.assign(hostNode(), { textContent: text }),
    updateFluentButton: () => {},
    canvasLabel: () => "Editor",
    getMentionDisplayLabel: () => null,
    selectWorkspaceCanvasTab: () => {},
    selectBrowserCanvasTab: () => {},
    createM1dReferenceBrowserPanel: () => hostNode(),
    updateM1dReferenceBrowserPanel: () => {}
  };
  context.isM1dBrowserVisible = loadFunction(source, "isM1dBrowserVisible", context);
  const renderCanvasHost = loadFunction(source, "renderCanvasHost", context);
  const renderSharedBrowserPane = loadFunction(source, "renderSharedBrowserPane", context);
  context.renderBreadcrumb = loadFunction(source, "renderBreadcrumb", context);
  context.leavePackForList = () => { openedPackList++; };
  context.openProjectOverview = () => {};
  context.renderWorkspaceBreadcrumb = loadFunction(source, "renderWorkspaceBreadcrumb", context);
  const render = () => {
    renderCanvasHost();
    renderSharedBrowserPane();
  };

  render();
  assert.equal(nodeText(canvasBreadcrumb), "Home");
  assert.equal(canvasTitle.textContent, "Project");
  assert.equal(canvasWorkArea.hidden, false);
  assert.equal(browserHost.hidden, true);

  context.packScreen = true;
  render();
  assert.equal(nodeText(canvasBreadcrumb), "Packs");
  assert.equal(canvasTitle.textContent, "Pack workspace");
  assert.equal(canvasWorkArea.hidden, false);
  assert.equal(browserHost.hidden, true);
  assert.equal(nodeText(findTab(canvasTabs, "canvas-tab-pack-editor")!), "Packs");
  assert.equal(findTab(canvasTabs, "canvas-tab-pack-editor")!.getAttribute("aria-selected"), "true");
  assert.equal(findTab(canvasTabs, "canvas-tab-pack-editor")!.getAttribute("tabindex"), "0");
  assert.deepEqual(tabIds(canvasTabs), [
    "canvas-tab-pack-editor",
    "canvas-tab-browser",
  ]);
  assert.equal(canvasWorkArea.getAttribute("role"), "tabpanel");
  assert.equal(canvasWorkArea.getAttribute("aria-labelledby"), "canvas-tab-pack-editor");
  assert.equal(browserHost.getAttribute("role"), "tabpanel");
  assert.equal(browserHost.getAttribute("aria-labelledby"), "canvas-tab-browser");
  assert.equal(findTab(canvasTabs, "canvas-tab-browser")!.disabled, false);

  context.packChatWorkspaceSnapshot = {
    workspaceId: "workspace-1",
    revision: 0,
    brief: { product: { name: "Azure Portal" } },
  };
  render();
  assert.equal(nodeText(canvasBreadcrumb), "Packs›Azure Portal");
  assert.equal(nodeText(findTab(canvasTabs, "canvas-tab-pack-editor")!), "Editor");
  context.packChatWorkspaceSnapshot = null;
  context.packIntakeState = { intakeId: "intake-1", kind: "component", scope: { productName: "New Pack" } };
  render();
  assert.equal(nodeText(findTab(canvasTabs, "canvas-tab-pack-editor")!), "Editor");
  context.packIntakeState = null;
  context.packChatWorkspaceSnapshot = {
    workspaceId: "workspace-1",
    revision: 0,
    brief: { product: { name: "Azure Portal" } },
  };
  render();
  const packsLink = canvasBreadcrumb.children[0]?.children[0]?.children[0];
  assert.equal(packsLink?.className, "workspace-breadcrumb-link");
  assert.deepEqual(tabIds(canvasTabs), [
    "canvas-tab-pack-editor",
    "canvas-tab-browser",
  ]);
  assert.match(findTab(canvasTabs, "canvas-tab-pack-editor")!.className, /active/u);
  assert.equal(findTab(canvasTabs, "canvas-tab-browser")!.disabled, true);
  context.packComponentName = "Button";
  let openedOverview = 0;
  context.disposePackCreator = {
    openOverview: () => { openedOverview++; },
  };
  render();
  assert.equal(nodeText(canvasBreadcrumb), "Packs›Azure Portal›Button");
  assert.equal(nodeText(findTab(canvasTabs, "canvas-tab-pack-editor")!), "Editor");
  const packLink = canvasBreadcrumb.children[0]?.children[2]?.children[0];
  assert.equal(packLink?.className, "workspace-breadcrumb-link");
  const currentItem = canvasBreadcrumb.children[0]?.children.at(-1);
  assert.equal(currentItem?.getAttribute("aria-current"), "page");
  packLink?.click();
  assert.equal(openedOverview, 1);
  const componentTrailPacksLink = canvasBreadcrumb.children[0]?.children[0]?.children[0];
  componentTrailPacksLink?.click();
  assert.equal(openedPackList, 1);
  context.packComponentName = null;

  context.packOwner = { workspaceId: "workspace-1", revision: 0, ownerGeneration: 1 };
  render();
  assert.equal(findTab(canvasTabs, "canvas-tab-browser")!.disabled, false);

  context.m1dBrowserPaneOpen = true;
  context.m1dBrowserTabActive = true;
  render();
  assert.equal(canvasTitle.textContent, "Pack workspace");
  assert.equal(canvasWorkArea.hidden, true);
  assert.equal(browserHost.hidden, false);
  const browserTab = findTab(canvasTabs, "canvas-tab-browser")!;
  const browserGroup = browserTab.parentElement;
  assert.ok(browserGroup);
  assert.match(browserGroup.className, /canvas-browser-tab.*active/u);
  assert.equal(browserGroup.children.length, 2);
  assert.equal(browserGroup.children[1]!.id, "close-browser-tab");
  assert.doesNotMatch(findTab(canvasTabs, "canvas-tab-pack-editor")!.className, /active/u);
  context.packChatWorkspaceSnapshot = null;
  context.packOwner = null;

  context.m1dBrowserPaneOpen = false;
  context.m1dBrowserTabActive = false;
  render();
  assert.equal(nodeText(findTab(canvasTabs, "canvas-tab-pack-editor")!), "Packs");
  assert.match(findTab(canvasTabs, "canvas-tab-pack-editor")!.className, /active/u);
  assert.equal(findTab(canvasTabs, "canvas-tab-pack-editor")!.getAttribute("aria-controls"), "content");

  context.packScreen = false;
  context.project = {
    id: "project-1",
    name: "Demo",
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
  context.m1dBrowserPaneOpen = true;
  context.m1dBrowserTabActive = true;
  render();
  assert.equal(canvasTitle.textContent, "Launch");
  assert.equal(nodeText(canvasBreadcrumb), "Projects›Demo›Editions›Launch");
  assert.equal(canvasWorkArea.hidden, true);
  assert.equal(browserHost.hidden, false);
  context.view = { kind: "references" };
  render();
  assert.equal(nodeText(canvasBreadcrumb), "Projects›Demo›References");
  context.view = { kind: "project" };
  render();
  assert.equal(nodeText(canvasBreadcrumb), "Projects›Demo");
});

test("Pack Open source site failure shows the editor and its error in the rendered canvas", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  const canvasTabs = hostNode();
  const canvasWorkArea = hostNode();
  const browserHost = hostNode();
  const packNoticeNode = hostNode();
  canvasWorkArea.append(packNoticeNode);
  const context: TestContext = {
    project: null,
    homeSelected: false,
    welcomeSetupOpen: false,
    packScreen: true,
    chatState: null,
    view: { kind: "project" },
    m1dBrowserPaneOpen: false,
    m1dReferenceBrowserState: null,
    m1dBrowserTabActive: false,
    m1dBrowserOpening: null,
    m1dBrowserOperationPending: false,
    m1dBrowserCleanupRestoreError: false,
    canvasPanelCollapsed: false,
    canvasTabSelectionSequence: 0,
    sdkCanvasAvailability: new Map(),
    canvasTabs,
    canvasWorkArea,
    browserHost,
    content: canvasWorkArea,
    canvasTitle: hostNode(),
    isHomeDestination: () => !context.project || context.homeSelected,
    document: { activeElement: null, createElement: () => hostNode(), getElementById: () => null },
    HTMLElement: class HTMLElement {},
    HTMLInputElement: class HTMLInputElement {},
    HTMLTextAreaElement: class HTMLTextAreaElement {},
    mustGet: () => hostNode(),
    button: (label: string) => Object.assign(hostNode(), { textContent: label }),
    browserIconButton: (_label: string, _icon: string, _action: unknown, _disabled: boolean, id: string) =>
      Object.assign(hostNode(), { id }),
    packView: "editor",
    packSnapshot: null,
    packIntakeState: null,
    packChatWorkspaceSnapshot: { workspaceId: "workspace-1", revision: 0, brief: { product: { name: "Fluent UI System Icons" } } },
    packComponentName: null,
    packOwner: { workspaceId: "workspace-1", revision: 0, ownerGeneration: 1 },
    packNotice: "",
    disposePackCreator: {
      showNotice: (text: string) => { packNoticeNode.textContent = text; },
    },
    selectPackViewTab: () => {},
    runPackOperation: () => {},
    closePackWorkspace: async () => true,
    fluentTextElement: (_tag: string, text: string) => Object.assign(hostNode(), { textContent: text }),
    updateFluentButton: () => {},
    canvasLabel: () => "Editor",
    getMentionDisplayLabel: () => null,
    selectWorkspaceCanvasTab: () => {},
    selectBrowserCanvasTab: () => {},
    createM1dReferenceBrowserPanel: () => hostNode(),
    updateM1dReferenceBrowserPanel: () => {},
    renderBreadcrumb: () => {},
    renderWorkspaceBreadcrumb: () => {},
    rendererErrorText: (error: Error) => error.message,
    openPackReference: async () => {
      context.m1dBrowserPaneOpen = true;
      context.m1dBrowserTabActive = true;
      (context.render as () => void)();
      throw new Error("Browser start failed.");
    },
  };
  context.isM1dBrowserVisible = loadFunction(source, "isM1dBrowserVisible", context);
  const renderCanvasHost = loadFunction(source, "renderCanvasHost", context);
  const renderSharedBrowserPane = loadFunction(source, "renderSharedBrowserPane", context);
  context.render = () => {
    renderCanvasHost();
    renderSharedBrowserPane();
  };
  const openPackCreatorReference = loadFunction(source, "openPackCreatorReference", context) as
    (referenceId: string) => Promise<void>;

  await assert.rejects(openPackCreatorReference("ref"), /Browser start failed/u);

  assert.equal(canvasWorkArea.hidden, false);
  assert.equal(browserHost.hidden, true);
  assert.equal(findTab(canvasTabs, "canvas-tab-pack-editor")!.getAttribute("aria-selected"), "true");
  assert.match(nodeText(canvasWorkArea), /Browser start failed\./u);
});

test("shared breadcrumb lives in the workspace command header", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  const commandbar = source.indexOf('<div class="workspace-commandbar">');
  const workspaceBody = source.indexOf('<div class="workspace-body">');
  const breadcrumb = source.indexOf('id="canvas-breadcrumb"');
  const notice = source.indexOf('id="pack-workspace-notice"');

  assert.ok(commandbar >= 0 && workspaceBody > commandbar);
  assert.ok(breadcrumb > commandbar);
  assert.ok(breadcrumb < workspaceBody);
  assert.ok(notice > workspaceBody);
});

test("Pack evidence view explains an empty result and returns to the editor", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  const page = hostNode();
  const context: TestContext = {
    packScreen: true,
    packView: "references",
    packSnapshot: { selectedEvidence: [] },
    packChatWorkspaceSnapshot: null,
    packOwner: null,
    packNotice: "",
    packReferences: [],
    packIntakeState: null,
    document: {
      createElement: () => hostNode(),
    },
    window: { demoCreator: { readPackEvidence: async () => ({ mimeType: "text/plain", bytes: new Uint8Array() }) } },
    textElement: (_tag: string, text: string, className = "") =>
      Object.assign(hostNode(), { textContent: text, className }),
    button: (label: string, action: () => void, options: { className?: string } = {}) =>
      Object.assign(hostNode(), {
        textContent: label,
        className: options.className ?? "",
        action,
      }),
    makeSection: (label: string) => Object.assign(hostNode(), { textContent: label }),
    runPackOperation: () => {},
    openPackReference: () => {},
    updatePackWorkspace: () => {},
    updateIconPackChat: () => {},
    packBusy: false,
  };
  context.selectPackViewTab = (target: string) => {
    context.packView = target;
  };
  const render = loadFunction(source, "renderPackReferencePanel", context);
  const goBack = loadFunction(source, "returnFromPackReferences", context);
  render(page);
  assert.ok(page.children.some((child) => child.textContent.includes("No Pack evidence is saved")));
  assert.doesNotMatch(nodeText(page), /Back/u);
  assert.match(nodeText(page), /Sources and evidence/u);
  goBack();
  assert.equal(context.packView, "editor");
});

test("Pack operation errors use the shared workspace notice", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  const notices: Array<{ message: string; error: boolean | undefined }> = [];
  const context: TestContext = {
    packBusy: false,
    packNotice: "",
    packOperation: null,
    disposePackCreator: {
      showNotice: (message: string, error?: boolean) => notices.push({ message, error }),
    },
    render: () => {},
    rendererErrorText: (error: Error) => error.message,
  };
  const run = loadFunction(source, "runPackOperation", context) as
    (action: () => Promise<void>) => Promise<void>;

  await run(async () => { throw new Error("Coverage refresh failed."); });

  assert.deepEqual(notices, [{
    message: "Coverage refresh failed.",
    error: true,
  }]);
});

test("Settings breadcrumb follows the shared hierarchy", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  const breadcrumb = hostNode();
  const context: TestContext = {
    activeSettingsSection: "copilot",
    settingsProjectFilePath: null,
    project: null,
    document: { createElement: () => hostNode() },
    mustGet: () => breadcrumb,
    knownProjects: () => [{ name: "Demo", projectFilePath: "Q:\\projects\\demo.json" }],
    projectPathIdentity: (value: string) => value.toLowerCase(),
    isActiveProjectPath: () => false,
    selectSettingsSection: () => {},
  };
  context.renderBreadcrumb = loadFunction(source, "renderBreadcrumb", context);
  const renderSettingsBreadcrumb = loadFunction(source, "renderSettingsBreadcrumb", context);

  renderSettingsBreadcrumb();
  assert.equal(nodeText(breadcrumb), "Settings›Copilot");

  context.activeSettingsSection = "voice";
  renderSettingsBreadcrumb();
  assert.equal(nodeText(breadcrumb), "Settings›Voice input");

  context.activeSettingsSection = "project";
  context.settingsProjectFilePath = "Q:\\projects\\demo.json";
  renderSettingsBreadcrumb();
  assert.equal(nodeText(breadcrumb), "Settings›Projects›Demo");
});

test("Pack evidence view displays saved evidence content", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  const page = hostNode();
  let requestedEvidence = "";
  const receipt = {
    evidenceId: "evidence-1",
    representation: "document",
    review: "reviewed",
    capturedAt: "2026-01-01T00:00:00.000Z",
  };
  const context: TestContext = {
    packScreen: true,
    packView: "references",
    packSnapshot: { selectedEvidence: [receipt] },
    packChatWorkspaceSnapshot: null,
    packOwner: null,
    packNotice: "",
    packReferences: [],
    packIntakeState: null,
    document: { createElement: () => hostNode() },
    window: {
      demoCreator: {
        readPackEvidence: async (evidenceId: string) => {
          requestedEvidence = evidenceId;
          return { mimeType: "text/plain", bytes: new TextEncoder().encode("Saved evidence") };
        },
      },
    },
    textElement: (_tag: string, text: string, className = "") =>
      Object.assign(hostNode(), { textContent: text, className }),
    button: (label: string, _action: () => void, options: { className?: string } = {}) =>
      Object.assign(hostNode(), { textContent: label, className: options.className ?? "" }),
    makeSection: (label: string) => Object.assign(hostNode(), { textContent: label }),
    runPackOperation: () => {},
    openPackReference: () => {},
    updatePackWorkspace: () => {},
    updateIconPackChat: () => {},
    packBusy: false,
    TextDecoder,
    returnFromPackReferences: () => {},
  };
  const render = loadFunction(source, "renderPackReferencePanel", context);
  render(page);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(requestedEvidence, "evidence-1");
  const descendants = (node: HostNode): HostNode[] =>
    node.children.flatMap((child) => [child, ...descendants(child)]);
  assert.ok(descendants(page).some((child) => child.textContent === "Saved evidence"));
});

test("Pack navigation leaves Escape available to the active editor", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
  let prevented = false;
  let returned = 0;
  const context: TestContext = {
    packScreen: true,
    packView: "references",
    m1dBrowserTabActive: false,
    returnFromPackReferences: () => { returned++; },
  };
  const handle = loadFunction(source, "handlePackReferenceBackKeydown", context);
  handle({
    defaultPrevented: false,
    key: "Escape",
    preventDefault: () => { prevented = true; },
  });
  assert.equal(returned, 0);
  assert.equal(prevented, false);
  context.m1dBrowserTabActive = true;
  prevented = false;
  handle({
    defaultPrevented: false,
    key: "Escape",
    preventDefault: () => { prevented = true; },
  });
  assert.equal(returned, 0);
  assert.equal(prevented, false);
  context.m1dBrowserTabActive = false;
  handle({
    defaultPrevented: false,
    altKey: true,
    key: "ArrowLeft",
    preventDefault: () => { prevented = true; },
  });
  assert.equal(returned, 0);
  assert.equal(prevented, false);
});