import assert from "node:assert/strict";
import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright-core";
import * as ts from "typescript";
import { rendererErrorText } from "../src/renderer/renderer-error-text.js";
import { makeTestDirectory } from "./helpers.js";

type MockNode = {
  id: string;
  className: string;
  textContent: string;
  value: string;
  children: MockNode[];
  childNodes: MockNode[];
  attributes: Map<string, string>;
  action?: () => unknown;
  classList: { add(...names: string[]): void };
  append(...items: MockNode[]): void;
  replaceChildren(...items: MockNode[]): void;
  querySelector(selector: string): MockNode | null;
  setAttribute(name: string, value: string): void;
  remove(): void;
};

type RendererContext = Record<string, unknown> & {
  activeProjectFilePath: string | null;
  activeProjectLayoutVersion: 1 | 2 | undefined;
  settingsProjectFilePath: string | null;
  settingsProjectPath: MockNode;
  settingsProjectControls: MockNode;
  project: { id: string; name: string; editions: unknown[] } | null;
  lastDialog?: MockNode;
};

type RendererFunction = (...args: unknown[]) => unknown;

function mockNode(tag: string, textContent = ""): MockNode {
  const children: MockNode[] = [];
  const node: MockNode = {
    id: "",
    className: tag,
    textContent,
    value: "",
    children,
    childNodes: children,
    attributes: new Map<string, string>(),
    classList: {
      add(...names) {
        node.className = [node.className, ...names].filter(Boolean).join(" ");
      }
    },
    append(...items) {
      children.push(...items);
    },
    replaceChildren(...items) {
      children.splice(0, children.length, ...items);
    },
    querySelector(selector) {
      const matches = (item: MockNode) =>
        selector.startsWith(".")
          ? item.className.split(/\s+/u).includes(selector.slice(1))
          : item.id === selector.replace(/^#/u, "");
      const nested: MockNode[] = [];
      const visit = (item: MockNode) => {
        nested.push(item);
        item.children.forEach(visit);
      };
      children.forEach(visit);
      return nested.find(matches) ?? null;
    },
    setAttribute(name, value) { node.attributes.set(name, value); },
    remove() {}
  };
  return node;
}

function loadFunction(
  source: string,
  name: string,
  context: RendererContext
): RendererFunction {
  context.rendererErrorText ??= rendererErrorText;
  const file = ts.createSourceFile("renderer.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === name
  );
  assert.ok(declaration && ts.isFunctionDeclaration(declaration), `Expected function ${name}.`);
  const javascript = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  runInNewContext(`${javascript}\nglobalThis.__rendererFunction = ${name};`, context);
  return context.__rendererFunction as RendererFunction;
}

function makeRendererContext(): RendererContext {
  const context = {
    activeProjectFilePath: null,
    activeProjectLayoutVersion: undefined,
    settingsProjectFilePath: null,
    project: null,
    m1dReferenceBrowserState: null,
    m1dDialogs: { guard() {} },
    savedProject: null,
    savedFingerprint: "",
    version: "",
    lastQueuedFingerprint: "",
    projectAutosaveState: { status: "saved", pending: false, error: null, version: "" },
    projectConflict: false,
    projectPackInspections: [],
    projectPackChoices: [],
    projectPackLoading: false,
    projectPackBusy: false,
    projectPackError: "",
    projectPackLoadedVersion: "version-1",
    projectPackGeneration: 0,
    renderProjectPackReferences: () => new ResourceTestNode("section"),
    welcomeChatLoadGeneration: 0,
    resourceBatch: null,
    resourceDetails: null,
    resourcePolicy: null,
    resourcePolicyPath: "",
    resourceNotice: "",
    resourceIntakeDraft: "",
    selectedResourceContent: new Map(),
    referencePreviews: new Map(),
    previewDialog: { open: false },
    view: { kind: "project" },
    editionCanvasPanes: new Map(),
    chatAppliedChange: null,
    chatBatchAppliedChange: null,
    chatBatchCandidate: null,
    chatBatchUndoId: null,
    editionReviewExpanded: new Set<string>(),
    chatMentions: [],
    chatMessageInput: { value: "", selectionStart: 0, selectionEnd: 0 },
    composerValueBeforeInput: "",
    composerDraftRevision: 0,
    composerSelectionRevision: 0,
    chatState: null,
    chatCandidate: null,
    chatUndoId: null,
    settingsTitle: { textContent: "" },
    settingsProjectPath: mockNode("settings-project-path"),
    settingsProjectControls: mockNode("settings-project-controls"),
    settingsProjectState: null,
    settingsProjectError: "",
    settingsWorkBusy: false,
    activeSettingsSection: "project",
    settingsDialog: { open: true },
    settingsSearchQuery: "",
    recentProjects: [],
    knownProjects: () => [],
    projectPathIdentity: (filePath: string) => filePath.toLocaleLowerCase("en-US"),
    isActiveProjectPath: (filePath: string) => context.activeProjectFilePath === filePath,
    applySettingsSearch() {},
    renderSettingsProjectListSelection() {},
    renderCopilotConnectionCard() {},
    renderCopilotUsage() {},
    updateHeader() {},
    render() {},
    closePreviewDialog() {},
    makeSection: (title: string, description: string) => {
      const section = mockNode("section");
      section.append(mockNode("h2", title), mockNode("p", description));
      return section;
    },
    settingsSection: (title: string, description?: string) => {
      const section = mockNode("section");
      section.className = "panel-section settings-subsection";
      section.append(mockNode("h3", title));
      if (description) section.append(mockNode("p", description));
      return section;
    },
    settingsRow: (label: string, description?: string) => {
      const element = mockNode("div");
      element.className = "settings-connection-row";
      const copy = mockNode("div");
      copy.className = "settings-connection-copy";
      copy.append(mockNode("h4", label));
      if (description) {
        const text = mockNode("p", description);
        text.className = "settings-row-description";
        copy.append(text);
      }
      const controls = mockNode("div");
      controls.className = "settings-row-control";
      element.append(copy, controls);
      return { element, copy, controls };
    },
    fluentInput: (props: Record<string, unknown>) => {
      const wrapper = mockNode("span");
      const input = Object.assign(mockNode("input"), {
        value: String(props.value ?? ""),
        readOnly: Boolean(props.readOnly)
      });
      for (const [name, value] of Object.entries(props)) {
        if (typeof value === "string") input.setAttribute(name, value);
      }
      wrapper.append(input);
      wrapper.querySelector = (selector: string) => selector === "input" ? input : null;
      return wrapper;
    },
    createFluentDropdown: (_options: unknown[], value: string) => {
      return Object.assign(mockNode("select"), { value });
    },
    textElement: (_tag: string, text: string) => mockNode("text", text),
    labelFor: (label: string, control: MockNode) => {
      const field = mockNode("label");
      field.append(mockNode("span", label), control);
      return field;
    },
    button: (label: string, action: () => unknown, options: Record<string, unknown> = {}) => {
      const result = mockNode("button", label);
      result.action = action;
      result.className = String(options.className ?? "");
      result.setAttribute("data-appearance", String(options.appearance ?? ""));
      result.setAttribute("data-icon", String(options.iconName ?? ""));
      return result;
    },
    document: {
      createElement: (tag: string) => mockNode(tag),
      body: { append() {} }
    },
    structuredClone,
    clearChatRequestDetails() {},
    flushChatMetadataBeforeProjectSwitch: async () => {},
    isDirty: () => false,
    isWorkspaceBusy: () => false,
    loadChatState: async () => "",
    setNotice() {},
    window: {
      demoCreator: {
        prepareLayoutMigration: async () => ({
          confirmationId: "migration-1",
          projectName: "Legacy",
          editionCount: 1
        }),
        confirmLayoutMigration: async (_id: string, confirmed: boolean) =>
          confirmed
            ? {
                kind: "migrated",
                snapshot: {
                  project: { id: "project-1", name: "Legacy", editions: [] },
                  version: "version-2",
                  layoutVersion: 2
                },
                warnings: []
              }
            : { kind: "cancelled" }
      }
    },
    fluentDialogFromElement: () => ({
      close() {},
      remove() {},
      addEventListener() {},
      showModal() {}
    })
  } as unknown as RendererContext;
  return context;
}

async function readRendererSource(): Promise<string> {
  return readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
}

test("every Settings destination has a decorative icon and one pane heading", async () => {
  const source = await readRendererSource();
  for (const [section, icon] of [
    ["copilot", "settings-category-icon"],
    ["voice", "settings-category-voice-icon"],
    ["pack-preview", "settings-category-pack-preview-icon"],
    ["video", "settings-category-video-icon"],
    ["permissions", "settings-category-permissions-icon"]
  ]) {
    const navigationItem = new RegExp(
      `<div id="settings-category-${section}"[\\s\\S]*?<span id="${icon}" class="nav-icon" aria-hidden="true"><\\/span>[\\s\\S]*?<span class="nav-label">`,
      "u"
    );
    assert.match(source, navigationItem, `${section} has an icon and visible label.`);
  }
  assert.match(source, /fluentCopilotIcon\("nav-icon"\)/u);
  for (const [icon, name] of [
    ["settings-category-voice-icon", "microphone"],
    ["settings-category-pack-preview-icon", "document"],
    ["settings-category-video-icon", "video"],
    ["settings-category-permissions-icon", "shield"]
  ]) {
    assert.match(source, new RegExp(`\\["${icon}", "${name}", "nav-icon"\\]`, "u"));
  }
  assert.match(source, /fluentIconContainerElement\("folder", "settings-project-icon"\)/u);
  assert.match(source, /<h2 id="settings-title" class="visually-hidden">Copilot<\/h2>/u);
  assert.doesNotMatch(source, /settings-local-voice-title|<h3>Pack preview<\/h3>/u);
});

test("settings search selects the first matching category and checks all categories for empty results", async () => {
  const source = await readRendererSource();
  const node = () => ({
    hidden: false,
    textContent: "",
    attributes: new Map<string, string>(),
    classList: {
      toggle(name: string, enabled: boolean) {
        const values = new Set(this.value.split(/\s+/u).filter(Boolean));
        if (enabled) values.add(name);
        else values.delete(name);
        this.value = [...values].join(" ");
      },
      value: ""
    },
    setAttribute(name: string, value: string) {
      this.attributes.set(name, value);
    },
    removeAttribute(name: string) {
      this.attributes.delete(name);
    }
  });
  const refreshedSections: string[] = [];
  let narrationHidden = 0;
  const context: Record<string, any> = {
    settingsSearchQuery: "voice",
    copilotSettingsSearchTerms: "",
    activeSettingsSection: "video",
    settingsCategory: node(),
    settingsVoiceCategory: node(),
    settingsNarrationCategory: node(),
    settingsNarrationResults: { hidden: true },
    narrationPane: { hide() { narrationHidden++; } },
    settingsPackPreviewCategory: node(),
    settingsVideoCategory: node(),
    settingsPermissionsCategory: node(),
    settingsProjectsHeading: node(),
    settingsProjectList: node(),
    settingsTitle: node(),
    settingsCopilotResults: node(),
    settingsVoiceResults: node(),
    settingsPackPreviewResults: node(),
    videoToolsPane: { host: node() },
    permissionPane: { host: node() },
    settingsProjectResults: node(),
    settingsProjectEmpty: node(),
    settingsSearchNoResults: node(),
    settingsProjectFilePath: null,
    knownProjects: () => [],
    projectPathIdentity: (filePath: string) => filePath,
    isActiveProjectPath: () => false,
    project: null,
    refreshSettingsSection: (section: string) => refreshedSections.push(section)
  };
  context.renderSettingsBreadcrumb = () => {};
  const applySearch = loadFunction(source, "applySettingsSearch", context as RendererContext);

  applySearch();
  assert.equal(context.activeSettingsSection, "voice");
  assert.equal(context.settingsTitle.textContent, "Voice input");
  assert.equal(context.settingsVoiceResults.hidden, false);
  assert.equal(context.settingsSearchNoResults.hidden, true);
  assert.deepEqual(refreshedSections, ["voice"]);

  context.settingsSearchQuery = "azure";
  applySearch();
  assert.equal(context.settingsNarrationResults.hidden, false);
  assert.deepEqual(refreshedSections, ["voice", "narration"]);
  context.activeSettingsSection = "voice";
  context.settingsSearchQuery = "";
  applySearch();
  assert.equal(narrationHidden, 1);
  context.activeSettingsSection = "narration";
  applySearch();
  context.settingsSearchQuery = "not-a-setting";
  applySearch();
  assert.equal(context.settingsSearchNoResults.hidden, false);
  assert.equal(narrationHidden, 2);
});

test("a pending enrichment setting can be reversed by saving the opposite value", async () => {
  const source = await readRendererSource();
  const context = makeRendererContext();
  const filePath = "C:\\projects\\test\\demo.yaml";
  context.settingsProjectFilePath = filePath;
  context.settingsProjectState = { autoEnrichResources: false, status: "pending" };
  context.settingsWorkBusy = false;
  context.settingsProjectError = "";
  context.resourcePolicy = null;
  context.updateSettingsCloseControl = () => {};
  context.renderSettingsProjectListSelection = () => {};
  context.renderSettingsProjectPane = () => {};
  context.isActiveProjectPath = (path: string) => path === filePath;
  const calls: unknown[][] = [];
  (context.window as { demoCreator: Record<string, (...args: unknown[]) => unknown> })
    .demoCreator.setProjectAutoEnrichment = async (...args) => {
      calls.push(args);
      return { autoEnrichResources: true, status: "saved" };
    };

  await loadFunction(source, "saveProjectEnrichmentSetting", context)(true);

  assert.deepEqual(calls, [[filePath, true]]);
  assert.deepEqual(context.settingsProjectState, { autoEnrichResources: true, status: "saved" });
  assert.equal(context.settingsWorkBusy, false);
});

test("project settings show a save error and recovery action when state is already loaded", async () => {
  const source = await readRendererSource();
  const context = makeRendererContext();
  const filePath = "C:\\projects\\test\\demo.yaml";
  context.settingsProjectFilePath = filePath;
  context.settingsProjectState = { autoEnrichResources: true, status: "saved" };
  context.settingsProjectError = "The setting could not be saved.";
  context.knownProjects = () => [{ name: "Test", projectFilePath: filePath }];
  context.projectPathIdentity = (value: string) => value;
  context.isActiveProjectPath = () => false;
  context.projectSettingsStatusText = () => "Saved: On.";
  context.retryProjectEnrichmentSetting = async () => {};
  context.fluentSwitch = () => {
    const input = Object.assign(mockNode("input"), {
      checked: true,
      addEventListener() {}
    });
    return Object.assign(mockNode("label"), {
      querySelector: () => input
    });
  };
  const renderProjectSettings = loadFunction(source, "renderSettingsProjectPane", context);
  renderProjectSettings();

  const allText = (node: MockNode): string =>
    [node.textContent, ...node.children.map(allText)].filter(Boolean).join(" ");
  const hasRetry = (node: MockNode): boolean =>
    (node.id === "retry-project-enrichment" && node.textContent === "Retry settings read") ||
    node.children.some(hasRetry);
  assert.match(allText(context.settingsProjectControls), /The setting could not be saved\./);
  assert.equal(context.settingsProjectControls.children.some(hasRetry), true);
});

test("project Settings shows the full path and a bordered delete action", async () => {
  const source = await readRendererSource();
  const context = makeRendererContext();
  const filePath = "C:\\Users\\author\\Projects\\Customer demo\\demo.yaml";
  context.settingsProjectFilePath = filePath;
  context.knownProjects = () => [{ name: "Customer demo", projectFilePath: filePath }];
  context.isActiveProjectPath = () => false;
  loadFunction(source, "renderSettingsProjectPane", context)();

  const allNodes = (node: MockNode): MockNode[] => [node, ...node.children.flatMap(allNodes)];
  const pathInput = allNodes(context.settingsProjectPath).find((node) => node.value === filePath);
  assert.ok(pathInput, "The complete project path stays visible and selectable in the path field.");
  assert.equal(pathInput.attributes.get("aria-label"), `Project file: ${filePath}`);
  const deletion = allNodes(context.settingsProjectControls).find((node) => node.id === "settings-delete-project");
  assert.ok(deletion);
  assert.equal(deletion.textContent, "Delete project");
  assert.match(deletion.className, /button-danger/u);
  assert.equal(deletion.attributes.get("data-appearance"), "secondary");
  assert.equal(deletion.attributes.get("data-icon"), "delete");
});

test("deleting the viewed project is blocked while its enrichment setting is pending", async () => {
  const source = await readRendererSource();
  const context = makeRendererContext();
  const filePath = "C:\\projects\\inactive\\demo.yaml";
  context.settingsProjectFilePath = filePath;
  context.settingsProjectState = { autoEnrichResources: false, status: "pending" };
  context.isActiveProjectPath = () => false;
  let transitionBlocks = 0;
  context.blockProjectTransitionForSettings = () => {
    transitionBlocks++;
    return true;
  };
  let deletePreparations = 0;
  const api = (context.window as {
    demoCreator: Record<string, (...args: unknown[]) => unknown>;
  }).demoCreator;
  api.prepareProjectDelete = async () => {
    deletePreparations++;
    return { kind: "unavailable" };
  };

  await loadFunction(source, "requestProjectDelete", context)(filePath);

  assert.equal(transitionBlocks, 1);
  assert.equal(deletePreparations, 0);
});

function hasMigrationSetting(context: RendererContext): boolean {
  const containsMigration = (node: MockNode): boolean =>
    node.textContent === "Migrate storage layout" || node.children.some(containsMigration);
  return containsMigration(context.settingsProjectControls);
}

class ResourceTestNode {
  id = "";
  className = "";
  textContent = "";
  value = "";
  disabled = false;
  inert = false;
  checked = false;
  focused = false;
  parentElement: ResourceTestNode | null = null;
  dataset: Record<string, string> = {};
  children: ResourceTestNode[] = [];
  attributes = new Map<string, string>();
  listeners = new Map<string, (...args: unknown[]) => void>();
  action?: () => unknown;

  constructor(readonly tagName: string) {}

  append(...items: ResourceTestNode[]): void {
    for (const item of items) {
      item.parentElement = this;
      this.children.push(item);
    }
  }

  replaceChildren(...items: ResourceTestNode[]): void {
    this.children = [];
    this.append(...items);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  addEventListener(name: string, callback: (...args: unknown[]) => void): void {
    this.listeners.set(name, callback);
  }

  focus(): void { this.focused = true; }
  setSelectionRange(): void {}

  click(): void {
    if (!this.disabled) this.action?.();
  }
}

function resourceTestNodes(root: ResourceTestNode): ResourceTestNode[] {
  return [root, ...root.children.flatMap(resourceTestNodes)];
}

function findResourceTestNode(
  root: ResourceTestNode,
  predicate: (node: ResourceTestNode) => boolean
): ResourceTestNode | undefined {
  return resourceTestNodes(root).find(predicate);
}

async function waitForResourceTest(predicate: () => boolean, message: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  assert.fail(message);
}

function makeResourceRendererContext(
  getProjectSettings: (filePath: string) => Promise<unknown>,
  acquireResources: (...args: unknown[]) => Promise<unknown>
): Record<string, unknown> & {
  content: ResourceTestNode;
  window: { demoCreator: Record<string, unknown> };
  resourceBusy: boolean;
  resourceEnriching: boolean;
  resourcePolicy: unknown;
  resourcePolicyError: string;
} {
  const content = new ResourceTestNode("section");
  const context: Record<string, unknown> & {
    content: ResourceTestNode;
    window: { demoCreator: Record<string, unknown> };
    resourceBusy: boolean;
    resourceEnriching: boolean;
    resourcePolicy: unknown;
    resourcePolicyError: string;
  } = {
    project: { id: "project-1", name: "Test", references: [], editions: [], schemaVersion: 1 },
    savedProject: null,
    view: { kind: "references" },
    activeProjectFilePath: "C:\\projects\\test\\demo.yaml",
    version: "version-1",
    modelChoices: [],
    selectedModelId: "",
    resourceBusy: false,
    resourceFocusGeneration: 0,
    resourceEnriching: false,
    resourceTargetState: "idle",
    resourcePolicy: null,
    resourcePolicyPath: "",
    resourcePolicyError: "",
    resourceNotice: "",
    resourceIntakeDraft: "",
    resourceBatch: null,
    resourceDetails: null,
    resourceRefreshingMetadata: false,
    resourceEnrichmentFailed: false,
    projectConflict: false,
    projectPackInspections: [],
    projectPackChoices: [],
    projectPackLoading: false,
    projectPackBusy: false,
    projectPackError: "",
    projectPackLoadedVersion: "version-1",
    projectPackGeneration: 0,
    renderProjectPackReferences: () => new ResourceTestNode("section"),
    content,
    isWorkspaceBusy: () => context.resourceBusy || context.projectPackBusy,
    openSettings() {},
    inputField: () => new ResourceTestNode("textarea"),
    button: (label: string, action: () => unknown, options: { disabled?: boolean } = {}) => {
      const node = new ResourceTestNode("button");
      node.textContent = label;
      node.action = action;
      node.disabled = Boolean(options.disabled);
      return node;
    },
    labelFor: (label: string, control: ResourceTestNode) => {
      const field = new ResourceTestNode("label");
      const text = new ResourceTestNode("span");
      text.textContent = label;
      field.append(text, control);
      return field;
    },
    textElement: (tag: string, text: string, className = "") => {
      const node = new ResourceTestNode(tag);
      node.textContent = text;
      node.className = className;
      return node;
    },
    fluentChatProgress: (label: string) => {
      const node = new ResourceTestNode("span");
      node.textContent = label;
      return node;
    },
    fluentResourceError: (message: string) => {
      const node = new ResourceTestNode("div");
      node.textContent = message;
      return node;
    },
    selectField: (choices: Array<{ value: string; label: string }>) => {
      const node = new ResourceTestNode("select");
      node.value = choices[0]?.value ?? "";
      return node;
    },
    emptyState: (_icon: string, title: string, description: string) => {
      const node = new ResourceTestNode("section");
      node.textContent = `${title} ${description}`;
      return node;
    },
    document: {
      createElement: (tag: string) => new ResourceTestNode(tag),
      querySelector: (selector: string) => selector === "#resource-intake-input"
        ? findResourceTestNode(content, node => node.id === "resource-intake-input") ?? null : null,
      querySelectorAll: (selector: string) => selector === ".reference-row"
        ? resourceTestNodes(content).filter(node => node.className.split(/\s+/).includes("reference-row")) : []
    },
    window: { demoCreator: {
      getProjectSettings: (filePath: unknown) => getProjectSettings(String(filePath)),
      acquireResources,
      cancelResourceEnrichment: () => {},
      m2ProjectPacks: {
        inspect: async () => [],
        add: async () => { throw new Error("Pack add is not configured."); },
        remove: async () => { throw new Error("Pack remove is not configured."); },
      },
    } },
    render() {},
    lockWorkspace() {},
    flushChatMetadataBeforeProjectSwitch: async () => {},
    flushProjectEdits: async () => {},
    changed() {},
    setNotice() {},
    structuredClone
  };
  return context;
}

test("Project References shows exact Pack pins and status states", async () => {
  const source = await readRendererSource();
  const context = makeResourceRendererContext(async () => ({}), async () => ({}));
  context.projectPackInspections = [
    {
      dependency: { packId: "available", version: "1.0.0", contentHash: "a".repeat(64) },
      status: "available", name: "Available Pack", kind: "components", reason: null,
    },
    {
      dependency: { packId: "missing", version: "1.0.0", contentHash: "b".repeat(64) },
      status: "missing", name: "Missing Pack", kind: "icons", reason: "Restore this exact version.",
    },
    {
      dependency: { packId: "mismatch", version: "2.0.0", contentHash: "c".repeat(64) },
      status: "hash-mismatch", name: "Changed Pack", kind: "components", reason: "The saved hash differs.",
    },
    {
      dependency: { packId: "invalid", version: "3.0.0", contentHash: "d".repeat(64) },
      status: "invalid", name: null, kind: null, reason: "The Pack metadata is invalid.",
    },
  ];
  context.projectPackChoices = [];
  context.projectPackStatusLabel = loadFunction(source, "projectPackStatusLabel", context as unknown as RendererContext);
  const render = loadFunction(source, "renderProjectPackReferences", context as unknown as RendererContext);
  const section = render() as ResourceTestNode;
  const rows = resourceTestNodes(section).filter((node) =>
    node.className.includes("project-pack-reference-row"));
  assert.equal(rows.length, 4);
  assert.match(section.textContent || resourceTestNodes(section).map((node) => node.textContent).join(" "),
    /Pack contents are not added to Chat/u);
  assert.deepEqual(rows.map((row) => row.dataset.packStatus),
    ["available", "missing", "hash-mismatch", "invalid"]);
  assert.match(resourceTestNodes(section).map((node) => node.textContent).join(" "),
    /Available.*Missing.*Hash mismatch.*Invalid/s);
});

test("Project References adds and removes only the exact accepted Pack pin", async () => {
  const source = await readRendererSource();
  const context = makeResourceRendererContext(async () => ({}), async () => ({}));
  const dependency = {
    packId: "pack-one", version: "1.2.3", contentHash: "e".repeat(64),
  };
  const mutations: Array<[string, string, unknown]> = [];
  let schema: 1 | 3 = 1;
  context.projectPackInspections = [];
  context.projectPackChoices = [{
    ...dependency, status: "accepted", schemaVersion: 1, name: "Pack one", kind: "components",
  }];
  context.projectPackLoadedVersion = "version-1";
  context.applySnapshot = () => {};
  context.refreshProjectPackReferences = async () => {};
  context.setNotice = () => {};
  (context.window.demoCreator as Record<string, unknown>).m2ProjectPacks = {
    add: async (expectedVersion: string, value: unknown) => {
      mutations.push(["add", expectedVersion, value]);
      schema = 3;
      context.project = { ...context.project as Record<string, unknown>,
        schemaVersion: 3, packDependencies: [dependency] } as never;
      return { snapshot: { project: context.project, version: "version-2" }, warnings: [] };
    },
    remove: async (expectedVersion: string, value: unknown) => {
      mutations.push(["remove", expectedVersion, value]);
      schema = 1;
      const { packDependencies: _packDependencies, ...base } =
        context.project as Record<string, unknown>;
      context.project = { ...base, schemaVersion: 1 } as never;
      return { snapshot: { project: context.project, version: "version-3" }, warnings: [] };
    },
    inspect: async () => [],
  };
  context.mutateProjectPack = loadFunction(source, "mutateProjectPack", context as unknown as RendererContext);
  context.refreshProjectPackReferences = async () => {};
  const render = loadFunction(source, "renderProjectPackReferences", context as unknown as RendererContext);
  const section = render() as ResourceTestNode;
  findResourceTestNode(section, (node) =>
    node.tagName === "button" && node.textContent === "Link Pack")?.click();
  await waitForResourceTest(() => mutations.length === 1, "The Pack add did not run.");
  assert.deepEqual(JSON.parse(JSON.stringify(mutations[0])), ["add", "version-1", dependency]);
  await waitForResourceTest(() => context.projectPackBusy === false, "The Pack add did not finish.");
  assert.equal((context.window.demoCreator as Record<string, unknown>).sendPackChat, undefined);

  await (context.mutateProjectPack as (...args: unknown[]) => Promise<void>)("remove", dependency);
  assert.deepEqual(JSON.parse(JSON.stringify(mutations[1])), ["remove", "version-1", dependency]);
  assert.equal(schema, 1);
  context.version = "version-3";
  context.projectPackInspections = [];
  context.projectPackLoadedVersion = "version-3";
  const relink = render() as ResourceTestNode;
  assert.ok(findResourceTestNode(relink, (node) =>
    node.tagName === "button" && node.textContent === "Link Pack"));
});

test("obsolete Project Pack mutation cannot replace a different Project", async () => {
  const source = await readRendererSource();
  const context = makeResourceRendererContext(async () => ({}), async () => ({}));
  let resolveMutation!: (value: unknown) => void;
  let applied = 0;
  let notices = 0;
  const pending = new Promise((resolve) => { resolveMutation = resolve; });
  (context.window.demoCreator as Record<string, unknown>).m2ProjectPacks = {
    add: async () => pending,
    remove: async () => pending,
    inspect: async () => [],
  };
  context.applySnapshot = () => { applied += 1; };
  context.setNotice = () => { notices += 1; };
  context.refreshProjectPackReferences = async () => {};
  const mutate = loadFunction(source, "mutateProjectPack", context as unknown as RendererContext);
  const operation = mutate("add", {
    packId: "pack-one", version: "1.0.0", contentHash: "f".repeat(64),
  }) as Promise<void>;
  await Promise.resolve();
  assert.equal((context.isWorkspaceBusy as () => boolean)(), true);
  context.project = { id: "project-2", name: "Other", references: [], editions: [] };
  context.projectPackGeneration = Number(context.projectPackGeneration) + 1;
  resolveMutation({
    snapshot: { project: { id: "project-1", name: "Old", references: [], editions: [] }, version: "version-2" },
    warnings: [],
  });
  await operation;
  assert.equal(applied, 0);
  assert.equal(notices, 0);
  assert.equal((context.project as Record<string, unknown>).id, "project-2");
});

test("obsolete Project Pack inspection retires and the new owner reloads", async () => {
  const source = await readRendererSource();
  const context = makeResourceRendererContext(async () => ({}), async () => ({}));
  const resolvers: Array<(items: unknown[]) => void> = [];
  (context.window.demoCreator as Record<string, unknown>).m2ProjectPacks = {
    inspect: async () => new Promise((resolve) => resolvers.push(resolve)),
    add: async () => { throw new Error("unused"); },
    remove: async () => { throw new Error("unused"); },
  };
  (context.window.demoCreator as Record<string, unknown>).listAcceptedPacks = async () => [];
  const refresh = loadFunction(source, "refreshProjectPackReferences", context as unknown as RendererContext);
  context.projectPackStatusLabel = loadFunction(
    source, "projectPackStatusLabel", context as unknown as RendererContext);
  const renderPacks = loadFunction(
    source, "renderProjectPackReferences", context as unknown as RendererContext);
  context.render = () => { renderPacks(); };
  const oldRefresh = refresh() as Promise<void>;
  context.project = { id: "project-2", name: "Other", references: [], editions: [] };
  context.version = "other-v1";
  context.projectPackGeneration = Number(context.projectPackGeneration) + 1;
  context.projectPackLoading = false;
  context.projectPackLoadedVersion = "";
  resolvers[0]!([]);
  await oldRefresh;
  assert.equal(context.projectPackLoading, false);
  assert.equal(context.projectPackLoadedVersion, "");

  const newRefresh = refresh() as Promise<void>;
  resolvers[1]!([]);
  await newRefresh;
  assert.equal(context.projectPackLoadedVersion, "other-v1");
  assert.equal(context.projectPackLoading, false);

  const versionedRefresh = refresh() as Promise<void>;
  context.version = "other-v2";
  resolvers[2]!([]);
  await versionedRefresh;
  assert.equal(resolvers.length, 4, "A stale response starts exactly one replacement request.");
  await waitForResourceTest(
    () => resolvers.length === 4,
    "The newer Project version did not start a Pack inspection.",
  );
  resolvers[3]!([]);
  await waitForResourceTest(
    () => context.projectPackLoadedVersion === "other-v2",
    "The newer Project version did not finish its Pack inspection.",
  );
  assert.equal(context.projectPackLoading, false);
});

test("storage migration setting needs a known legacy layout and the active project", async () => {
  const source = await readRendererSource();
  const context = makeRendererContext();
  const applySnapshot = loadFunction(source, "applySnapshot", context);
  const renderSettings = loadFunction(source, "renderSettingsProjectPane", context);
  context.migrateStorageLayout = loadFunction(source, "migrateStorageLayout", context);
  context.applySnapshot = applySnapshot;
  context.renderSettingsProjectPane = renderSettings;
  const legacyPath = "C:\\projects\\legacy\\demo.yaml";
  context.settingsProjectFilePath = legacyPath;
  const legacy = { id: "project-1", name: "Legacy", editions: [] };

  applySnapshot({ project: legacy, version: "legacy-v1", layoutVersion: 1 }, false, legacyPath);
  renderSettings();
  assert.equal(hasMigrationSetting(context), true);

  applySnapshot({ project: legacy, version: "legacy-v2" });
  renderSettings();
  assert.equal(hasMigrationSetting(context), true, "same-project snapshots without layoutVersion must keep the known layout");

  applySnapshot({ project: legacy, version: "physical-v1", layoutVersion: 2 });
  renderSettings();
  assert.equal(hasMigrationSetting(context), false);

  applySnapshot({ project: { id: "project-2", name: "Unknown", editions: [] }, version: "unknown-v1" });
  renderSettings();
  assert.equal(context.activeProjectLayoutVersion, undefined);
  assert.equal(hasMigrationSetting(context), false);

  applySnapshot({ project: legacy, version: "moved-v1", layoutVersion: 1 }, false, legacyPath);
  applySnapshot({ project: legacy, version: "moved-v2" }, false, "C:\\projects\\moved\\demo.yaml");
  context.settingsProjectFilePath = "C:\\projects\\moved\\demo.yaml";
  renderSettings();
  assert.equal(context.activeProjectLayoutVersion, undefined, "a project path change must not reuse the previous layout");
  assert.equal(hasMigrationSetting(context), false);

  applySnapshot({ project: legacy, version: "legacy-v3", layoutVersion: 1 }, false, legacyPath);
  context.settingsProjectFilePath = "C:\\projects\\other\\demo.yaml";
  renderSettings();
  assert.equal(hasMigrationSetting(context), false, "inactive project settings must not offer migration");

  const clearDeleted = loadFunction(source, "clearDeletedProjectFromWorkspace", context);
  clearDeleted();
  assert.equal(context.activeProjectLayoutVersion, undefined);
});

test("layout migration keeps the legacy setting on cancel and removes it after success", async () => {
  const source = await readRendererSource();
  const context = makeRendererContext();
  const applySnapshot = loadFunction(source, "applySnapshot", context);
  const renderSettings = loadFunction(source, "renderSettingsProjectPane", context);
  const migrateStorageLayout = loadFunction(source, "migrateStorageLayout", context);
  const filePath = "C:\\projects\\legacy\\demo.yaml";
  context.project = { id: "project-1", name: "Legacy", editions: [] };
  context.savedProject = context.project;
  context.activeProjectFilePath = filePath;
  context.activeProjectLayoutVersion = 1;
  context.settingsProjectFilePath = filePath;
  context.version = "version-1";
  context.applySnapshot = applySnapshot;
  context.migrateStorageLayout = migrateStorageLayout;
  let settingsRenders = 0;
  context.renderSettingsProjectPane = () => {
    settingsRenders++;
    renderSettings();
  };

  context.document = {
    createElement: (tag: string) => {
      const dialog = mockNode(tag);
      context.lastDialog = dialog;
      return dialog;
    },
    body: { append() {} }
  };
  renderSettings();
  assert.equal(hasMigrationSetting(context), true);
  const migration = context.window as {
    demoCreator: { confirmLayoutMigration: (_id: string, confirmed: boolean) => Promise<unknown> }
  };
  let migrationResult: "cancelled" | "migrated" = "cancelled";
  migration.demoCreator.confirmLayoutMigration = async (_id, confirmed) => {
    if (!confirmed || migrationResult === "cancelled") return { kind: "cancelled" };
    return {
      kind: "migrated",
      snapshot: {
        project: { id: "project-1", name: "Legacy", editions: [] },
        version: "version-2",
        layoutVersion: 2
      },
      warnings: []
    };
  };

  await migrateStorageLayout();
  const cancel = context.lastDialog!.children.at(-2)!.action!;
  await cancel();
  assert.equal(context.activeProjectLayoutVersion, 1);
  assert.equal(hasMigrationSetting(context), true);

  migrationResult = "migrated";
  await migrateStorageLayout();
  const confirm = context.lastDialog!.children.at(-1)!.action!;
  const rendersBeforeMigration = settingsRenders;
  await confirm();
  assert.equal(context.activeProjectLayoutVersion, 2);
  assert.equal(settingsRenders > rendersBeforeMigration, true);
  assert.equal(hasMigrationSetting(context), false);
});

test("resource settings failure offers Retry and blocks imports until the retry succeeds", async () => {
  const source = await readRendererSource();
  let settingsReads = 0;
  const imports: unknown[][] = [];
  const context = makeResourceRendererContext(async () => {
    settingsReads++;
    if (settingsReads === 1) throw new Error("Settings are unavailable.");
    return { autoEnrichResources: false, suspendAutomaticEnrichment: false };
  }, async (...args) => {
    imports.push(args);
    return { references: [], failures: [], notice: "" };
  });
  const renderReferences = loadFunction(source, "renderReferences", context as unknown as RendererContext);
  context.render = () => {
    context.content.replaceChildren();
    renderReferences();
  };
  renderReferences();
  await waitForResourceTest(() => Boolean(context.resourcePolicyError), "The failed settings read was not shown.");

  const page = context.content.children[0]!;
  const error = findResourceTestNode(page, node => node.attributes.get("role") === "alert");
  assert.match(error?.textContent ?? "", /policy could not be loaded/i);
  const retry = findResourceTestNode(page, node => node.tagName === "button" && node.textContent === "Retry");
  const browse = findResourceTestNode(page, node => node.tagName === "button" && node.textContent === "Browse");
  const add = findResourceTestNode(page, node => node.tagName === "button" && node.textContent === "Add");
  assert.ok(retry && !retry.disabled, "A failed settings read must expose an enabled Retry button.");
  assert.ok(browse?.disabled && add?.disabled, "Imports must stay blocked while policy settings are unknown.");
  const acquireResources = loadFunction(source, "acquireResources", context as unknown as RendererContext);
  await assert.rejects(async () => await acquireResources({ text: "https://example.test" }), /sending policy/i);
  assert.equal(imports.length, 0, "A failed policy read must not start resource intake.");

  retry.click();
  await waitForResourceTest(() => context.resourcePolicy !== null, "Retry did not load the project policy.");
  assert.equal(settingsReads, 2);
  const loadedPage = context.content.children[0]!;
  const loadedBrowse = findResourceTestNode(loadedPage, node => node.tagName === "button" && node.textContent === "Browse");
  const loadedAdd = findResourceTestNode(loadedPage, node => node.tagName === "button" && node.textContent === "Add");
  assert.ok(loadedBrowse && !loadedBrowse.disabled);
  assert.ok(loadedAdd && !loadedAdd.disabled);
  await acquireResources({ text: "https://example.test" });
  assert.equal(imports.length, 1, "Resource intake starts after the settings retry succeeds.");
});

test("plain-text paste stays in the draft and file/image paste reaches the main selector", async () => {
  const source = await readRendererSource();
  const imports: unknown[][] = [];
  let pending: Promise<unknown> | undefined;
  const context = makeResourceRendererContext(async () => ({}), async (...args) => {
    imports.push(args);
    return {};
  });
  context.resourcePolicy = { autoEnrichResources: false, suspendAutomaticEnrichment: false };
  context.resourcePolicyPath = context.activeProjectFilePath;
  context.acquireResources = async (...args: unknown[]) => { imports.push(args); };
  context.run = (work: () => Promise<unknown>) => { pending = work(); };
  context.document = { createElement: (tag: string) => new ResourceTestNode(tag) };
  loadFunction(source, "renderReferences", context as unknown as RendererContext)();

  const target = findResourceTestNode(context.content, node => node.id === "resource-transfer-target");
  const paste = target?.listeners.get("paste");
  assert.ok(paste);
  let prevented = false;
  paste({ clipboardData: { files: [], types: ["text/plain"], items: [] },
    preventDefault: () => { prevented = true; } });
  assert.equal(prevented, false);
  assert.deepEqual(imports, []);

  paste({ clipboardData: { files: [{}], types: ["Files"], items: [{ kind: "file" }] },
    preventDefault: () => { prevented = true; } });
  await pending;
  assert.equal(prevented, true);
  assert.deepEqual(imports, [[undefined, "paste"]]);
});

test("Cancel enrichment stays reachable while Resources controls are inert", async () => {
  const source = await readRendererSource();
  let cancellations = 0;
  const context = makeResourceRendererContext(async () => ({}), async () => ({}));
  context.resourceBusy = true;
  context.resourceEnriching = true;
  context.resourcePolicy = { autoEnrichResources: false, suspendAutomaticEnrichment: false };
  context.resourcePolicyPath = context.activeProjectFilePath;
  context.window.demoCreator.cancelResourceEnrichment = () => { cancellations++; };
  const renderReferences = loadFunction(source, "renderReferences", context as unknown as RendererContext);
  context.render = () => {
    context.content.replaceChildren();
    renderReferences();
  };
  renderReferences();
  const page = context.content.children[0]!;
  const controls = findResourceTestNode(page, node => node.className === "resource-controls");
  const cancel = findResourceTestNode(page, node => node.tagName === "button" && node.textContent === "Cancel enrichment");
  assert.ok(controls?.inert);
  assert.ok(cancel && !cancel.disabled);
  let ancestor = cancel.parentElement;
  while (ancestor) {
    assert.equal(ancestor.inert, false, "Cancel must not have an inert ancestor.");
    ancestor = ancestor.parentElement;
  }

  Object.assign(context, {
    sidebar: new ResourceTestNode("nav"),
    workspaceBody: new ResourceTestNode("div"),
    chatPanel: new ResourceTestNode("aside"),
    saving: false,
    generating: false,
    chatBusy: false,
    welcomeRequestActive: false,
    welcomeStopping: false,
    chatRequestActive: false,
    projectTransitioning: false,
    imageMarkupOpen: false
  });
  context.isWorkspaceBusy = loadFunction(source, "isWorkspaceBusy", context as unknown as RendererContext);
  const lockWorkspace = loadFunction(source, "lockWorkspace", context as unknown as RendererContext);
  lockWorkspace();
  assert.equal(context.content.inert, false);
  cancel.click();
  assert.equal(cancellations, 1, "Cancel calls the enrichment cancellation action.");
});

function contrastRatio(foreground: string, background: string): number {
  const luminance = (color: string): number => {
    const values = color.match(/\d+/g)?.slice(0, 3).map(Number);
    assert.ok(values?.length === 3, `Expected an RGB color, got ${color}.`);
    const [red, green, blue] = values.map(value => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
  };
  const first = luminance(foreground);
  const second = luminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

test("Resources keeps a usable canvas and reachable controls at 720px wide", async () => {
  const styles = await readFile(path.join(process.cwd(), "src", "renderer", "styles.css"), "utf8");
  const { path: profile } = await makeTestDirectory(undefined, `.resource-layout-${process.pid}-`);
  let browserContext: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | undefined;
  try {
    browserContext = await chromium.launchPersistentContext(profile, { headless: true });
    const page = await browserContext.newPage();
    await page.setContent(`<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${styles}</style></head>
      <body><main class="app-shell">
        <header class="app-topbar" aria-label="Demo Creator window"></header>
        <div id="workspace" class="workspace">
          <nav id="sidebar" class="sidebar" aria-label="Main navigation"><h2>Projects</h2></nav>
          <div id="projects-splitter" class="panel-splitter projects-splitter"></div>
          <div class="main-panel">
            <div class="workspace-commandbar">
              <div class="workspace-command-status"><span class="save-state">Saved</span></div>
              <div class="workspace-command-actions"><span>Workspace controls</span></div>
            </div>
            <div class="workspace-body">
              <section id="canvas-host" class="canvas-host" aria-label="Project canvases">
                <div class="canvas-tabs" role="tablist"><span role="tab">References</span></div>
                <div class="canvas-work-area">
                  <header class="canvas-header"><h2>References</h2></header>
                  <section id="content" class="content">
                    <div class="page">
                      <div class="page-heading"><h1>References</h1><p class="page-description">Add source material.</p></div>
                      <div class="resource-controls">
                        <div id="resource-transfer-target" class="resource-transfer-target" aria-disabled="false">
                          <div class="fui-Textarea"><textarea id="resource-intake-input" aria-label="Add a file or link" rows="2"></textarea></div>
                          <div class="resource-intake-actions"><span class="resource-intake-hint">Add a file or link.</span>
                            <button class="button" type="button">Browse</button><button class="button" type="button">Add</button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </section>
                </div>
              </section>
              <div class="panel-splitter panel-splitter-chat"></div>
              <aside id="chat-panel" class="chat-panel" aria-label="Chat"><header class="chat-header"><h2>Chat</h2></header></aside>
            </div>
          </div>
        </div>
      </main></body></html>`);

    const measurements: Array<{ height: number; canvas: number; resources: number; contrast: number }> = [];
    for (const height of [450, 900]) {
      await page.setViewportSize({ width: 720, height });
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const dimensions = await page.evaluate(() => {
        const canvas = document.querySelector<HTMLElement>("#canvas-host")!;
        const content = document.querySelector<HTMLElement>("#content")!;
        const target = document.querySelector<HTMLElement>("#resource-transfer-target")!;
        return {
          canvasHeight: canvas.getBoundingClientRect().height,
          contentHeight: content.clientHeight,
          documentWidth: document.documentElement.scrollWidth,
          viewportWidth: document.documentElement.clientWidth,
          contentWidth: content.clientWidth,
          contentScrollWidth: content.scrollWidth,
          border: getComputedStyle(target).borderTopColor,
          background: getComputedStyle(target).backgroundColor
        };
      });
      const contrast = contrastRatio(dimensions.border, dimensions.background);
      assert.ok(dimensions.canvasHeight >= 160, `${height}px viewport canvas was ${dimensions.canvasHeight}px high.`);
      assert.ok(dimensions.contentHeight > 0, `${height}px viewport Resources content has no usable height.`);
      assert.ok(dimensions.documentWidth <= dimensions.viewportWidth, `${height}px viewport has horizontal overflow.`);
      assert.ok(dimensions.contentScrollWidth <= dimensions.contentWidth, `${height}px Resources content has horizontal overflow.`);
      assert.ok(contrast >= 3, `The intake border contrast was ${contrast.toFixed(2)}:1.`);
      const input = page.getByRole("textbox", { name: "Add a file or link" });
      await input.scrollIntoViewIfNeeded();
      assert.ok(await input.isVisible(), `${height}px viewport must show the Resources input after scrolling.`);
      for (const label of ["Browse", "Add"]) {
        const action = page.getByRole("button", { name: label });
        await action.scrollIntoViewIfNeeded();
        const bounds = await action.boundingBox();
        assert.ok(bounds && bounds.height > 0 && bounds.width > 0, `${height}px viewport must expose ${label}.`);
      }

      await page.locator("body").click({ position: { x: 1, y: 1 } });
      let intakeFocused = false;
      for (let attempt = 0; attempt < 12 && !intakeFocused; attempt++) {
        await page.keyboard.press("Tab");
        intakeFocused = await input.evaluate(element => document.activeElement === element);
      }
      assert.equal(intakeFocused, true, "Keyboard focus must reach the intake field.");
      const focus = await input.evaluate(element => ({
        outlineWidth: getComputedStyle(element).outlineWidth,
        outlineStyle: getComputedStyle(element).outlineStyle
      }));
      assert.equal(focus.outlineWidth, "2px");
      assert.equal(focus.outlineStyle, "solid");
      measurements.push({
        height,
        canvas: Math.round(dimensions.canvasHeight),
        resources: dimensions.contentHeight,
        contrast: Number(contrast.toFixed(2))
      });
    }
    console.log(`Resources viewport evidence: ${JSON.stringify(measurements)}`);
  } finally {
    await browserContext?.close();
    await rm(profile, { recursive: true, force: true });
  }
});
