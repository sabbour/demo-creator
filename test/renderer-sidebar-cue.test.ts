import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import { chromium } from "playwright-core";
import { build } from "esbuild";
import { resetReviewState } from "../src/shared/drafts.js";
import { comparePackVersionPrecedence } from "../src/shared/pack-validation.js";
import { showHomeOnboarding } from "../src/renderer/conversation-model.js";
import { validateReviewedPlan } from "../src/shared/validation.js";
import { workspaceStartupStatus } from "../src/renderer/director-home.js";
import { demoInputText } from "../src/renderer/demo-editor.js";

type Listener = (event: Record<string, unknown>) => void;

class FixtureElement {
  readonly children: FixtureElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly listeners = new Map<string, Listener[]>();
  parentElement: FixtureElement | null = null;
  hidden = false;
  private disabledValue = false;
  draggable = false;
  value = "";
  selectionStart: number | null = null;
  selectionEnd: number | null = null;
  title = "";
  readonly style = {
    values: new Map<string, string>(),
    setProperty: (name: string, value: string) => {
      this.style.values.set(name, value);
    }
  };
  private text = "";
  private elementId = "";

  constructor(
    readonly tagName: string,
    private readonly document: FixtureDocument,
    public className = "",
    text = ""
  ) {
    this.text = text;
  }

  get id(): string {
    return this.elementId;
  }

  get disabled(): boolean {
    return this.disabledValue;
  }

  set disabled(value: boolean) {
    this.disabledValue = value;
  }

  set id(value: string) {
    this.elementId = value;
    if (value) {
      this.attributes.set("id", value);
      this.document.elementsById.set(value, this);
    } else {
      this.attributes.delete("id");
    }
  }

  get classList(): {
    add(...names: string[]): void;
    remove(...names: string[]): void;
    toggle(name: string, force?: boolean): boolean;
    contains(name: string): boolean;
  } {
    const names = () => new Set(this.className.split(/\s+/).filter(Boolean));
    const write = (classes: Set<string>) => { this.className = [...classes].join(" "); };
    return {
      add: (...values) => {
        const classes = names();
        values.forEach(value => classes.add(value));
        write(classes);
      },
      remove: (...values) => {
        const classes = names();
        values.forEach(value => classes.delete(value));
        write(classes);
      },
      toggle: (value, force) => {
        const classes = names();
        const shouldAdd = force ?? !classes.has(value);
        if (shouldAdd) classes.add(value);
        else classes.delete(value);
        write(classes);
        return shouldAdd;
      },
      contains: value => names().has(value)
    };
  }

  get textContent(): string {
    return this.text + this.children.map(child => child.textContent).join("");
  }

  set textContent(value: string) {
    this.text = value;
    this.replaceChildren();
  }

  get firstChild(): FixtureElement | null {
    return this.children[0] ?? null;
  }

  append(...items: FixtureElement[]): void {
    for (const item of items) {
      item.parentElement?.children.splice(item.parentElement.children.indexOf(item), 1);
      item.parentElement = this;
      this.children.push(item);
    }
  }

  insertBefore(item: FixtureElement, reference: FixtureElement | null): void {
    item.parentElement?.children.splice(item.parentElement.children.indexOf(item), 1);
    item.parentElement = this;
    const index = reference ? this.children.indexOf(reference) : -1;
    if (index < 0) this.children.push(item);
    else this.children.splice(index, 0, item);
  }

  replaceChildren(...items: FixtureElement[]): void {
    for (const child of this.children) child.parentElement = null;
    this.children.splice(0, this.children.length);
    this.append(...items);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name.startsWith("data-")) {
      const key = name.slice(5).replace(/-([a-z])/gu, (_match, letter: string) => letter.toUpperCase());
      this.dataset[key] = value;
    }
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(type: string, listener: Listener): void {
    const handlers = this.listeners.get(type) ?? [];
    handlers.push(listener);
    this.listeners.set(type, handlers);
  }

  dispatch(type: string, props: Record<string, unknown> = {}): Record<string, unknown> {
    const event: Record<string, unknown> = {
      type,
      target: this,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      ...props
    };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    return event;
  }

  click(): void {
    if (!this.disabled) this.dispatch("click");
  }

  focus(): void {
    this.document.activeElement = this;
  }

  contains(target: unknown): boolean {
    if (target === this) return true;
    return this.children.some(child => child.contains(target));
  }

  querySelector(selector: string): FixtureElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): FixtureElement[] {
    const matches: FixtureElement[] = [];
    const pending = [...this.children];
    while (pending.length) {
      const child = pending.shift();
      if (!child) continue;
      if (child.matches(selector)) matches.push(child);
      pending.unshift(...child.children);
    }
    return matches;
  }

  getBoundingClientRect(): { top: number; bottom: number; height: number } {
    return { top: 0, bottom: 100, height: 100 };
  }

  private matches(selector: string): boolean {
    if (selector.startsWith(".")) return this.classList.contains(selector.slice(1));
    if (selector.startsWith("#")) return this.attributes.get("id") === selector.slice(1);
    const [tag, ...classes] = selector.split(".");
    return (!tag || this.tagName === tag.toLowerCase()) &&
      classes.every(name => this.classList.contains(name));
  }
}

class FixtureDocument {
  readonly elementsById = new Map<string, FixtureElement>();
  activeElement: FixtureElement | null = null;
  readonly body: FixtureElement;

  constructor() {
    this.body = new FixtureElement("body", this);
  }

  createElement(tagName: string): FixtureElement {
    return new FixtureElement(tagName.toLowerCase(), this);
  }

  getElementById(id: string): FixtureElement | null {
    return this.elementsById.get(id) ?? null;
  }
}

type TestApi = {
  renderContent(): void;
  renderSidebar(): void;
  toggleSidebar(): void;
  refreshRecentProjects(): Promise<{ entries: Array<{ name: string; projectFilePath: string }> }>;
  stableSidebarProjectOrder(
    previous: Array<{ name: string; projectFilePath: string }>,
    next: Array<{ name: string; projectFilePath: string }>,
  ): Array<{ name: string; projectFilePath: string }>;
  sidebarPackRows(): Array<{
    key: string;
    packId: string | null;
    name: string;
    drafts: Array<Record<string, any>>;
    accepted: Array<Record<string, any>>;
  }>;
  refreshPackWorkspaceInventory(): Promise<void>;
  refreshLibraryConversationItems(): Promise<void>;
  renderSidebarPreservingFocus(): void;
  startupSourcesPending(): boolean;
  sidebarPackNavigationReady(row: Record<string, any>): boolean;
  openSidebarPackChat(row: Record<string, any>): Promise<void>;
  startNewPackFromSidebar(): Promise<void>;
  renderProject(): void;
  renderParentChatTaskList(): FixtureElement | null;
  renderCue(edition: Record<string, any>, cue: Record<string, any>, index: number): FixtureElement;
  renderAction(edition: Record<string, any>, cue: Record<string, any>, action: Record<string, any>, index: number): FixtureElement;
  insertCueAt(edition: Record<string, any>, index: number): void;
  insertActionAt(edition: Record<string, any>, cue: Record<string, any>, index: number): void;
  beginActionEdit(edition: Record<string, any>, cue: Record<string, any>, action: Record<string, any>, index: number): void;
  saveActionForm(): void;
  cancelActionForm(): void;
  getActionFormDraft(): Record<string, any> | null;
  planReviewBlockers(edition: Record<string, any>): Array<Record<string, any>>;
  updatePlanReviewControls(): void;
  markReviewed(edition: Record<string, any>): Promise<void>;
  moveCueToIndex(edition: Record<string, any>, from: number, to: number): void;
  clearCueDrag(): void;
  cueDragDataType: string;
  moveActionToIndex(edition: Record<string, any>, cue: Record<string, any>, from: number, to: number): void;
  clearActionDrag(): void;
  actionDragDataType: string;
};

class FluentButtonHostFixture extends FixtureElement {
  readonly control: FixtureElement;

  constructor(document: FixtureDocument) {
    super("div", document);
    this.control = new FixtureElement("button", document);
    super.append(this.control);
  }

  override get id(): string {
    return this.control.id;
  }

  override set id(value: string) {
    this.control.id = value;
  }

  override get disabled(): boolean {
    return this.control.disabled;
  }

  override set disabled(value: boolean) {
    this.control.disabled = value;
  }

  override get textContent(): string {
    return this.control.textContent;
  }

  override set textContent(value: string) {
    this.control.textContent = value;
  }

  override setAttribute(name: string, value: string): void {
    this.control.setAttribute(name, value);
  }

  override getAttribute(name: string): string | null {
    return this.control.getAttribute(name);
  }
}

function fixtureEdition(): Record<string, any> {
  const firstAction = {
    id: "action-first",
    kind: "click",
    target: "Azure portal",
    summary: "Open Kubernetes services in the Azure portal."
  };
  const secondAction = {
    id: "action-second",
    kind: "navigate",
    target: "Automatic Kubernetes cluster configuration for the staging environment",
    summary: "Check the deployment status."
  };
  const thirdAction = {
    id: "action-third",
    kind: "type",
    target: "",
    summary: "Enter the exact authored value."
  };
  return {
    id: "edition-main",
    name: "Main edition",
    reviewState: "reviewed",
    referenceIds: [],
    story: {
      cues: [
        { id: "cue-first", narration: "The opening narration.", actions: [firstAction, secondAction, thirdAction] },
        { id: "cue-second", narration: "The next narration.", actions: [] }
      ]
    }
  };
}

function createHarness(): {
  api: TestApi;
  context: Record<string, any>;
  document: FixtureDocument;
  sidebar: FixtureElement;
  navigationCalls: { home: number; packs: number; overview: number };
  draftRequests: string[];
  canvasOpens: unknown[][];
  referenceFocusCount: number;
  edition: Record<string, any>;
  project: Record<string, any>;
  selected: unknown[][];
  queuedEdits: number;
  renderCount: number;
  notices: Array<{ text: string; error: boolean }>;
} {
  const source = requireRendererSource();
  const document = new FixtureDocument();
  const edition = fixtureEdition();
  const references = [
    { id: "reference-clipboard", title: "Clipboard image", uri: "references/clipboard.png" },
    { id: "reference-url", title: "Product guide", uri: "https://example.test/guide" }
  ];
  const project = {
    id: "project-main",
    name: "Main project",
    references,
    editions: [edition],
    defaultEditionId: edition.id
  };
  const sidebar = new FixtureElement("nav", document);
  const workspace = new FixtureElement("div", document, "workspace");
  const workspaceBody = new FixtureElement("div", document, "workspace-body");
  const canvasHost = new FixtureElement("section", document);
  const chatPanel = new FixtureElement("aside", document);
  const projectsSplitter = new FixtureElement("div", document);
  const chatSplitter = new FixtureElement("div", document);
  const elements = [
    ["projects-splitter", projectsSplitter],
    ["canvas-host", canvasHost],
    ["chat-panel", chatPanel],
    ["chat-splitter", chatSplitter],
  ] as const;
  for (const [id, element] of elements) element.id = id;
  for (const id of [
    "toggle-sidebar", "maximize-canvas", "maximize-chat", "show-canvas", "show-chat",
    "collapse-canvas", "collapse-chat", "canvas-rail", "chat-rail"
  ]) {
    const element = new FixtureElement("button", document);
    element.id = id;
  }
  const selected: unknown[][] = [];
  const navigationCalls = { home: 0, packs: 0, overview: 0 };
  const draftRequests: string[] = [];
  const canvasOpens: unknown[][] = [];
  const notices: Array<{ text: string; error: boolean }> = [];
  let referenceFocusCount = 0;
  let queuedEdits = 0;
  let renderCount = 0;
  const context: Record<string, any> = {
    HTMLElement: FixtureElement,
    HTMLButtonElement: FixtureElement,
    document,
    sidebar,
    workspace,
    workspaceBody,
    canvasHost,
    chatPanel,
    projectsSplitter,
    chatSplitter,
    content: new FixtureElement("main", document),
    projectLabel: new FixtureElement("span", document),
    project,
    view: { kind: "edition", id: edition.id },
    homeSelected: false,
    welcomeSetupOpen: false,
    packScreen: false,
    packChatWorkspaceSnapshot: null,
    packIntakeState: null,
    disposePackCreator: null,
    packBusy: false,
    packLibraryChatLoadGeneration: 0,
    chatMessageInput: new FixtureElement("textarea", document),
    requestAnimationFrame: (callback: () => void) => callback(),
    runPackOperation: async (action: () => Promise<boolean | void>) =>
      await action() !== false,
    leavePackForListAction: async () => true,
    liveBrowserIdForPackWorkspace: async () => null,
    liveBrowserIdForPackIntake: async () => null,
    openPackWorkspaceAction: async () => { context.packScreen = true; },
    updatePackWorkspace: async (snapshot: unknown) => {
      context.packChatWorkspaceSnapshot = snapshot;
    },
    updateIconPackChat: async (snapshot: unknown) => {
      context.packChatWorkspaceSnapshot = snapshot;
    },
    libraryConversationItems: [],
    libraryConversationLoading: false,
    libraryConversationLoadSucceeded: true,
    libraryConversationError: "",
    libraryIconItems: [],
    libraryIconLoading: false,
    libraryIconLoadSucceeded: true,
    libraryIconError: "",
    libraryAcceptedItems: [],
    libraryAcceptedLoading: false,
    libraryAcceptedLoadSucceeded: true,
    libraryAcceptedError: "",
    directorDecisions: { decisions: [] },
    directorProjection: null,
    directorNavigation: [
      { id: "chief-director", label: "Home", icon: "director" },
    ],
    directorDestination: "chief-director",
    directorBoard: null,
    packSidebarNavigationErrors: new Map<string, string>(),
    packSidebarNavigationGeneration: 0,
    libraryConversationGeneration: 0,
    packWorkspaceInventoryGeneration: 0,
    packIconInventoryGeneration: 0,
    acceptedPackInventoryGeneration: 0,
    rendererErrorText: (error: unknown) =>
      error instanceof Error ? error.message : String(error),
    conversationRecords: [],
    conversationRecordsLoading: false,
    conversationRecordsError: "",
    conversationRecordErrors: [],
    showHomeOnboarding,
    orderConversationInbox: (items: Array<Record<string, any>>) => [...items].sort(
      (left, right) => Number(right.status === "needs-you") - Number(left.status === "needs-you"),
    ),
    renderConversationErrors() {},
    parentConversationTasks: (
      records: Array<Record<string, any>>,
      parentChatId: string,
      inspect: (record: Record<string, any>) => void,
    ) => records
      .filter((record) =>
        record.kind === "agent-task" && record.parentChatId === parentChatId)
      .map((record) => ({ ...record, action: () => inspect(record) })),
    selectedProjectConversation: null,
    selectProjectParentConversation() {},
    selectProjectConversation() {},
    projectConversationRecords: () => [],
    conversationStatusLabel: (status: string) =>
      status === "running" ? "Running"
        : status === "needs-you" ? "Needs you"
          : status === "completed" ? "Completed"
            : status === "interrupted" ? "Interrupted" : "Idle",
    conversationTaskStatusLabel: (record: { taskState?: string; status: string }) =>
      record.taskState === "completed" ? "Completed"
        : record.taskState === "interrupted" || record.taskState === "cancelled"
          ? "Interrupted"
          : record.taskState === "running" ? "Running"
            : record.taskState === "failed" ? "Failed"
              : record.taskState === "idle" ? "Idle"
            : record.taskState === undefined && record.status === "running" ? "Running"
              : record.status === "completed" ? "Completed"
                : record.status === "interrupted" ? "Interrupted" : "Needs you",
    conversationTaskStatusClass: (record: { taskState?: string; status: string }) =>
      record.taskState === "completed" ? "completed"
        : record.taskState === "interrupted" || record.taskState === "cancelled"
          ? "interrupted"
          : record.taskState === "running" ? "running" : record.status,
    recentProjects: [],
    recentProjectsLoading: false,
    recentProjectsInitialLoadComplete: true,
    recentProjectsError: null,
    activeProjectFilePath: null,
    activeCanvas: null,
    chatState: null,
    chatUndoId: null,
    chatAppliedChange: null,
    chatBatchUndoId: null,
    chatBatchAppliedChange: null,
    actionKinds: ["click", "type", "select", "scroll", "altTab", "zoom", "hover", "hold"],
    projectConflict: false,
    structuredClone,
    performance: { now: () => 1000 },
    workspaceStartupStatus,
    announceStartupState() {},
    recordStartupFirstData() {},
    recordStartupSourceTiming() {},
    comparePackVersionPrecedence,
    navigator: { platform: "Win32" },
    window: {
      matchMedia: () => ({ matches: false }),
      innerWidth: 1000,
      innerHeight: 800,
      demoCreator: {
        getRecentProjects: async () => ({ entries: [], error: null }),
      },
    },
    saving: false,
    autosaveQueued: 0,
    projectTransitioning: false,
    projectAutosaveState: { status: "saved", pending: false },
    reviewSavePendingEditionId: null,
    chatCandidate: null,
    chatBatchCandidate: null,
    editionReviewExpanded: new Set<string>(),
    isDirty: () => false,
    localStorage: {
      values: new Map<string, string>(),
      getItem(key: string) { return this.values.get(key) ?? null; },
      setItem(key: string, value: string) { this.values.set(key, value); }
    },
    isActiveProjectPath: () => false,
    isWorkspaceBusy: () => false,
    openNewProject() {},
    openProject() {},
    openPackWorkspace() { navigationCalls.packs += 1; },
    openProjectOverview() { navigationCalls.overview += 1; },
    selectHomeDestination() { navigationCalls.home += 1; },
    isHomeDestination: (): boolean => !context.project || context.homeSelected,
    addEdition() {},
    openSettings() {},
    openCanvas: (...args: unknown[]) => canvasOpens.push(args),
    focusReferenceInput() { referenceFocusCount += 1; },
    descriptionDraftDisabledReason: () => "",
    requestDraft: (editionId: string) => draftRequests.push(editionId),
    run: (action: () => void) => action(),
    boundedSize: (value: number, min: number, max: number) =>
      Math.round(Math.max(min, Math.min(max, value))),
    resizeChatComposer() {},
    layoutM1dReferenceBrowser: async () => {},
    setPanelCollapsed() {},
    removeRecentProject() {},
    explainTreeLabel() {},
    getMentionDisplayLabel: () => undefined,
    selectCanvasItem: (...args: unknown[]) => selected.push(args),
    fluentIcon: () => new FixtureElement("span", document),
    fluentIconContainerElement: (_icon: string, className: string) =>
      new FixtureElement("span", document, className),
    renderPackListPreview: () => null,
    fluentTextElement: (tag: string, label: string, className = "") =>
      new FixtureElement(tag, document, className, label),
    fluentDocumentMenu: (label: string, actions: Array<{ label: string; iconName?: string; onClick(): void }>) => {
      const host = new FixtureElement("div", document, "fluent-react-root sidebar-document-menu");
      const trigger = new FixtureElement("button", document, "document-menu-trigger", "");
      trigger.setAttribute("aria-label", label);
      trigger.addEventListener("click", () => actions[0]?.onClick());
      host.append(trigger);
      return host;
    },
    bindFluentDocumentMenu() {},
    textElement: (tag: string, label: string, className = "") =>
      new FixtureElement(tag, document, className, label),
    button: (label: string, action: () => void, options: Record<string, any> = {}) => {
      const element = new FixtureElement("button", document, options.className ?? "button", label);
      element.disabled = options.disabled ?? false;
      if (options.ariaLabel) {
        element.setAttribute("aria-label", options.ariaLabel);
        element.title = options.ariaLabel;
      }
      if (options.iconName) element.setAttribute("data-icon", options.iconName);
      element.addEventListener("click", action);
      return element;
    },
    inputField: (value: string, callback?: (value: string) => void) => {
      const field = new FixtureElement("textarea", document);
      field.value = value;
      if (callback) field.addEventListener("input", () => callback(field.value));
      return field;
    },
    makeSection: (title: string, description: string) => {
      const section = new FixtureElement("section", document);
      section.append(
        new FixtureElement("h2", document, "", title),
        new FixtureElement("p", document, "", description)
      );
      return section;
    },
    selectField: (_options: unknown, value: string, callback?: (value: string) => void) => {
      const field = new FixtureElement("select", document);
      field.value = value;
      if (callback) field.addEventListener("change", () => callback(field.value));
      return field;
    },
    labelFor: (label: string, control: FixtureElement) => {
      const field = new FixtureElement("label", document);
      field.setAttribute("data-label", label);
      field.append(control);
      return field;
    },
    updateFluentButton: (element: FixtureElement, options: Record<string, any>) => {
      if (options.children) element.replaceChildren(...options.children);
      if (options.icon) element.setAttribute("data-icon", options.icon);
      if (options.ariaLabel) element.setAttribute("aria-label", options.ariaLabel);
    },
    render() {
      renderCount += 1;
      document.body.replaceChildren();
      const renderer = context.__renderer as TestApi | undefined;
      for (const [index, cue] of edition.story.cues.entries()) {
        if (renderer) document.body.append(renderer.renderCue(edition, cue, index));
      }
    },
    openLibraryChat() { navigationCalls.packs += 1; },
    openLibraryConversation() {},
    recentProjectTreeRow(entry: { name: string; projectFilePath: string }) {
      const row = new FixtureElement("div", document, "recent-project-tree");
      row.dataset.projectPath = entry.projectFilePath;
      row.textContent = entry.name;
      return row;
    },
    resetReviewState,
    demoInputText,
    renderProjectPrototypes: () => new FixtureElement("section", document),
    queueProjectEdit() { queuedEdits += 1; },
    updateHeader() {},
    refreshEditorProposalDisplay() {},
    getAddedActionChangesBySavedPosition: () => new Map(),
    renderEditorAddedActions: () => [],
    updateReviewBadge() {
      (context.__renderer as TestApi | undefined)?.updatePlanReviewControls();
    },
    renderChatPanel() {},
    selectDirectorDestination(destination: string) {
      context.directorDestination = destination;
      if (destination === "chief-director") navigationCalls.home += 1;
    },
    findEdition: (id: string) => project.editions.find((item: Record<string, any>) => item.id === id),
    validateReviewedPlan,
    saveProject: async () => {},
    setNotice(text: string, error = false) { notices.push({ text, error }); },
    setChatStateMessage() {},
    newId: () => "action-added",
    mustGet: (selector: string) => {
      if (selector.startsWith("#")) {
        const element = document.getElementById(selector.slice(1));
        if (element) return element;
      }
      throw new Error(`Unexpected mustGet call: ${selector}`);
    }
  };
  const names = new Set([
    "renderContent", "renderSidebar", "renderProject", "renderParentChatTaskList",
    "appendSidebarPackRows", "visibleDirectorCreationState", "sidebarPackSections",
    "sidebarPackRowIsIcon",
    "toggleSidebar", "setPanelCollapsed", "syncPanelLayout", "restorePanelLayout",
    "updateSplitterValue", "boundedSize",
    "sidebarPackRows", "activeSidebarPackKey", "openSidebarPack",
    "openSidebarPackChat", "startNewPackFromSidebar",
    "refreshLibraryConversationItems", "refreshPackWorkspaceInventory", "refreshPackIconInventory",
    "refreshAcceptedPackInventory", "renderSidebarPreservingFocus",
    "startupProgressPanel", "sidebarPackNavigationReady", "startupSourcesPending",
    "stableSidebarProjectOrder", "projectPathIdentity", "refreshRecentProjects",
    "bindTreeGroup", "explainTreeLabel", "renderSettingsFooter",
    "bindProjectTreeKeyboard", "focusParentTreeControl",
    "renderCue", "renderAction", "renderCueInsertMenu", "actionInsertion", "moveCue",
    "moveCueToIndex", "insertCueAt", "insertActionAt", "beginActionEdit",
    "renderActionForm", "saveActionForm", "cancelActionForm", "planReviewBlockers",
    "updatePlanReviewControls", "markReviewed", "clearCueDrag", "moveAction",
    "moveActionToIndex", "clearActionDrag", "removeCue", "removeAction", "changed"
  ]);
  Object.assign(context, {
    forceDirectorThreadToBottom: false,
    syncSidebarCollapseMode(collapsed: boolean) {
      sidebar.hidden = false;
      projectsSplitter.hidden = collapsed;
    },
    queueChatHistoryBottom() {},
    parkFluentControlsBeforeReplace() {},
    chatComposerParking: new FixtureElement("div", document),
    composerSettings: {
      host: new FixtureElement("div", document),
      update() {},
    },
    copilotUsageControl: new FixtureElement("div", document),
    chatMicrophoneHost: new FixtureElement("div", document),
    chatVoiceStatusRow: new FixtureElement("div", document),
    chatVoiceReview: new FixtureElement("div", document),
    directorLoadError: "",
    directorLoading: false,
    directorLoadSucceeded: true,
    directorSelectedWorkerAttemptId: null,
    directorWorkers: { plans: [], attempts: [], approvals: [] },
    buildDirectorTargetOptions: () => [],
    directorSelectedTargetKey: null,
    directorSelectedTargetKeyForDraft: () => null,
    directorDrafts: { get: () => "", set() {} },
    directorVisibleTimelineEntries: () => [],
    directorCreation: { state: null, prepared: null, pending: false },
    directorTimeline: { revision: 0, entries: [], queue: [], conversation: { resetAt: null } },
    directorCreationUserMessages: () => [],
    directorSessionUserMessages: () => [],
    directorSessionMessages: [],
    directorOwnerForRow: () => null,
    directorDisplayOwnerLabel: (owner: { label: string }) => owner.label,
    directorStateLabel: (state: string) => state === "needs-you" ? "Needs you" : "Running",
    directorChatTimelineItems: () => [],
    composerHistoryEntries: () => [],
    directorPackReferenceMentions: new Map(),
    directorPreparedSend: null,
    directorCreationRouteMessage: "",
    directorCreationResultMessage: "",
    directorSendPending: false,
    directorSendError: "",
    directorComposerComposing: false,
    checkingCopilot: false,
    copilotReady: true,
    modelChoices: [],
    selectedModelId: "",
    selectedReasoningEffort: "",
    localVoiceController: null,
    packBrowserAllSitesEnabled: false,
    directorExecutionMode: "agent",
    resizeDirectorComposer() {},
    selectComposerModel() {},
    selectComposerEffort() {},
    getPackSlashCommandSuggestions: () => [],
    renderCopilotUsage() {},
    renderVoiceControllerUi() {},
    restoreScrollHostPosition() {},
    renderChatMarkdown: (value: string) => {
      const host = new FixtureElement("div", document);
      host.textContent = value;
      return host;
    },
  });
  const file = ts.createSourceFile("renderer.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = file.statements.filter(statement => {
    if (ts.isFunctionDeclaration(statement) && statement.name) return names.has(statement.name.text);
    if (!ts.isVariableStatement(statement)) return false;
    return statement.declarationList.declarations.some(declaration =>
      ts.isIdentifier(declaration.name) && [
          "actionDragDataType", "activeActionDrag", "cueDragDataType", "activeCueDrag",
              "collapsedCueIds", "actionFormDraft", "projectsPanelCollapsed",
              "canvasPanelCollapsed", "chatPanelCollapsed", "projectsPanelWidth",
              "projectsPanelHeight", "chatPanelWidth", "chatPanelHeight",
              "maximizedPanel", "panelLayoutBeforeMaximize", "panelFocus"
      ].includes(declaration.name.text)
    );
  });
  const code = [
    ...declarations.map(declaration => declaration.getText(file)),
    `globalThis.__renderer = { ${[...names].join(", ")}, actionDragDataType, cueDragDataType, getActionFormDraft: () => actionFormDraft };`
  ].join("\n");
  const javascript = ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  runInNewContext(javascript, context);
  return {
    api: context.__renderer as TestApi,
    context,
    document,
    sidebar,
    navigationCalls,
    draftRequests,
    canvasOpens,
    notices,
    get referenceFocusCount() { return referenceFocusCount; },
    edition,
    project,
    selected,
    get queuedEdits() { return queuedEdits; },
    get renderCount() { return renderCount; }
  };
}

let rendererSource: string | undefined;
let cssSource: string | undefined;

function requireRendererSource(): string {
  assert.ok(rendererSource, "Renderer source is loaded before the tests.");
  return rendererSource;
}

function descendants(root: FixtureElement, id: string): FixtureElement {
  const element = root.querySelector(`#${id}`);
  assert.ok(element, `Expected #${id}.`);
  return element;
}

function findInTree(root: FixtureElement, matches: (node: FixtureElement) => boolean): FixtureElement | undefined {
  const pending = [...root.children];
  while (pending.length) {
    const node = pending.shift();
    if (!node) continue;
    if (matches(node)) return node;
    pending.unshift(...node.children);
  }
  return undefined;
}

function createDataTransfer(): {
  effectAllowed: string;
  dropEffect: string;
  types: string[];
  setData(type: string, value: string): void;
  getData(type: string): string;
} {
  const data = new Map<string, string>();
  return {
    effectAllowed: "",
    dropEffect: "",
    get types() { return [...data.keys()]; },
    setData(type, value) { data.set(type, value); },
    getData(type) { return data.get(type) ?? ""; }
  };
}

test.before(async () => {
  rendererSource = await readFile(
    path.join(process.cwd(), "src", "renderer", "index.ts"),
    "utf8"
  );
  cssSource = await readFile(
    path.join(process.cwd(), "src", "renderer", "styles.css"),
    "utf8"
  );
});

test("first-run Home exposes real Pack and Project actions", () => {
  const harness = createHarness();
  const context = harness.context;
  const calls = { createPack: 0, createProject: 0, openPacks: 0, openProject: 0 };
  context.project = null;
  context.homeSelected = true;
  context.startNewPackFromSidebar = () => { calls.createPack += 1; };
  context.openNewProject = () => { calls.createProject += 1; };
  context.openPackWorkspace = () => { calls.openPacks += 1; };
  context.openProject = () => { calls.openProject += 1; };

  harness.api.renderContent();

  const host = context.content as FixtureElement;
  assert.ok(host.querySelector(".director-welcome"));
  assert.equal(host.querySelector(".home-onboarding"), null);
});

test("Home with saved work keeps the populated inbox and removes onboarding", () => {
  const harness = createHarness();
  const context = harness.context;
  context.project = null;
  context.homeSelected = true;
  context.recentProjects = [{ name: "Saved demo", projectFilePath: "C:\\demo\\demo.yaml" }];
  context.conversationRecords = [
    { id: "running", status: "running", ownerLabel: "Pack agent", label: "Building Pack" },
    { id: "needs-you", status: "needs-you", ownerLabel: "Project A", label: "Review changes" },
  ];

  harness.api.renderContent();

  const host = context.content as FixtureElement;
  assert.equal(host.querySelector(".home-onboarding"), null);
  assert.deepEqual(host.querySelectorAll("h2").map((heading) => heading.textContent), [
    "Work at a glance",
  ]);
  assert.ok(host.querySelector(".director-welcome"));
});

test("Home does not treat loading or failed inventories as first run", () => {
  const states = [
    { conversationRecordsLoading: true },
    { libraryConversationLoading: true },
    { recentProjectsError: "Recent projects failed." },
    { libraryAcceptedError: "Accepted Packs failed." },
  ];
  for (const state of states) {
    const harness = createHarness();
    const context = harness.context;
    context.project = null;
    context.homeSelected = true;
    Object.assign(context, state);

    harness.api.renderContent();

    const host = context.content as FixtureElement;
    assert.equal(host.querySelector(".home-onboarding"), null);
    assert.deepEqual(host.querySelectorAll("h2").map((heading) => heading.textContent), [
      "Work at a glance",
    ]);
  }
});

test("global sidebar toggle collapses and expands navigation while preserving section state", () => {
  const harness = createHarness();
  harness.api.renderSidebar();

  const projectsToggle = harness.document.getElementById("toggle-projects-section");
  const packsToggle = harness.document.getElementById("toggle-packs-section");
  const projectList = findInTree(harness.sidebar, node =>
    node.classList.contains("sidebar-project-list"));
  const packList = findInTree(harness.sidebar, node =>
    node.classList.contains("sidebar-pack-list"));
  assert.ok(projectsToggle && packsToggle && projectList && packList);

  projectsToggle.click();
  packsToggle.click();
  assert.equal(projectList.hidden, true);
  assert.equal(packList.hidden, true);

  const toggle = harness.document.getElementById("toggle-sidebar");
  assert.ok(toggle);
  toggle.addEventListener("click", () => harness.api.toggleSidebar());
  toggle.click();

  assert.equal(harness.sidebar.hidden, false);
  assert.equal(harness.context.projectsSplitter.hidden, true);
  assert.equal(harness.context.workspace.classList.contains("projects-collapsed"), true);
  assert.equal(toggle.getAttribute("aria-label"), "Expand sidebar");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(toggle.getAttribute("aria-controls"), "sidebar");
  assert.equal(projectList.hidden, true);
  assert.equal(packList.hidden, true);

  toggle.click();

  assert.equal(harness.sidebar.hidden, false);
  assert.equal(harness.context.projectsSplitter.hidden, false);
  assert.equal(harness.context.workspace.classList.contains("projects-collapsed"), false);
  assert.equal(toggle.getAttribute("aria-label"), "Collapse sidebar");
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(toggle.getAttribute("aria-controls"), "sidebar");
  assert.equal(projectList.hidden, true);
  assert.equal(packList.hidden, true);
});

test("sidebar renders readable project hierarchy and keeps collapse controls in their regions", () => {
  const harness = createHarness();
  harness.project.editions[0]!.name = "Default";
  harness.api.renderSidebar();
  const header = harness.document.getElementById("toggle-projects-section")?.parentElement;
  assert.ok(header);
  assert.ok(header?.classList.contains("sidebar-header"));
  assert.equal(findInTree(header, node => node.id === "collapse-projects"), undefined);
  assert.ok(harness.document.getElementById("toggle-sidebar"));
  assert.equal(harness.document.getElementById("settings-button")?.parentElement?.className, "sidebar-footer");
  assert.equal(harness.sidebar.children.at(-1)?.className, "sidebar-footer");

  const tree = harness.document.getElementById("project-children");
  const projectTitle = harness.document.getElementById("nav-project-overview");
  const referenceRow = findInTree(harness.sidebar, node => node.classList.contains("project-reference-group"));
  const referenceList = findInTree(harness.sidebar, node => node.classList.contains("project-reference-list"));
  const references = findInTree(harness.sidebar, node => node.classList.contains("project-references"));
  const projectChat = findInTree(harness.sidebar, node => node.classList.contains("project-chat"));
  const editions = findInTree(harness.sidebar, node => node.classList.contains("project-editions"));
  const editionList = findInTree(harness.sidebar, node => node.classList.contains("project-edition-list"));
  const clipboard = referenceList && findInTree(referenceList, node => node.classList.contains("nav-item"));
  assert.ok(tree && projectTitle && referenceRow && referenceList && references &&
    projectChat && clipboard && editions && editionList);
  assert.equal(tree.parentElement, harness.document.getElementById("project-nav-group"));
  assert.equal(projectTitle.parentElement?.className, "project-nav-heading");
  assert.equal(projectChat.parentElement, tree);
  assert.equal(references.parentElement, tree);
  assert.equal(referenceRow.parentElement, references);
  assert.equal(referenceList.parentElement, references);
  assert.equal(clipboard.parentElement, referenceList);
  assert.equal(editions.parentElement, tree);
  assert.equal(editionList.parentElement, editions);
  const defaultEdition = findInTree(editionList!, node => node.textContent === "Default");
  assert.ok(defaultEdition);
  assert.equal(editionList?.getAttribute("role"), "group");
  assert.equal(editionList?.getAttribute("aria-label"), "Project editions");
  assert.equal(editionList?.hidden, false);
  assert.equal(harness.document.getElementById("toggle-editions-tree")?.getAttribute("aria-expanded"), "true");

  const projectsToggle = harness.document.getElementById("toggle-projects-section");
  projectsToggle?.click();
  assert.equal(findInTree(harness.sidebar, node => node.classList.contains("sidebar-project-list"))?.hidden, true);
  const packsToggle = harness.document.getElementById("toggle-packs-section");
  packsToggle?.click();
  assert.equal(findInTree(harness.sidebar, node => node.classList.contains("sidebar-pack-list"))?.hidden, true);
  assert.equal(findInTree(harness.sidebar, node => node.classList.contains("sidebar-project-list"))?.hidden, true);
  projectsToggle?.click();
  assert.equal(findInTree(harness.sidebar, node => node.classList.contains("sidebar-project-list"))?.hidden, false);
  assert.equal(findInTree(harness.sidebar, node => node.classList.contains("sidebar-pack-list"))?.hidden, true);
  const projectToggle = harness.document.getElementById("toggle-project-tree");
  projectToggle?.click();
  assert.equal(tree.hidden, true);
  assert.equal(projectToggle?.getAttribute("aria-expanded"), "false");

  const styles = cssSource!;
  assert.match(styles, /\.sidebar-header\s*\{[^}]*display:\s*flex/s);
  assert.match(styles, /\.project-tree-children\s*\{[^}]*border-left/s);
  assert.match(styles, /\.project-reference-list\s*\{[^}]*margin-left/s);
  assert.match(styles, /\.project-edition-list\s*\{[^}]*margin-left:\s*var\(--size160\)/s);
  assert.match(styles, /\.sidebar \.pack-nav-heading\s*\{[^}]*column-gap:\s*var\(--size80\)/s);
  assert.match(styles, /\.sidebar \.pack-nav-heading \.project-nav-title-button\.fui-Button\s*\{[^}]*grid-template-columns:\s*var\(--size160\)\s+minmax\(0,\s*1fr\)[^}]*column-gap:\s*var\(--size80\)/s);
  assert.doesNotMatch(styles, /\.project-nav-heading:has\(\.project-nav-title-button\.active\)\s*\{[^}]*box-shadow:\s*inset 3px/s);
  assert.doesNotMatch(styles, /\.project-nav-title-button\.fui-Button\.active\s*\{[^}]*box-shadow:\s*inset 3px/s);
  assert.match(rendererSource!, /fluentIconContainerElement\("chat", "nav-icon"\)/);
  assert.match(styles, /\.workspace\.projects-collapsed/);
  assert.match(rendererSource!, /id="toggle-sidebar"[^>]*aria-label="Collapse sidebar"/);
  assert.match(rendererSource!, /aria-controls="sidebar"[^>]*aria-expanded="true"/);
  assert.doesNotMatch(rendererSource!, /Collapse Projects panel|collapse-projects/);
});

test("Project sidebar geometry aligns direct children and indents grandchildren", async () => {
  const styles = cssSource!;
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 420, height: 420 } });
    const bundle = await build({
      stdin: {
        contents: `
          import { fluentButton, fluentIconContainerElement, fluentTextElement } from "./src/renderer/fluent.ts";
          function appendButton(id, className, icon, label) {
            const button = fluentButton([
              fluentIconContainerElement(icon, "nav-icon"),
              fluentTextElement("span", label, "nav-label"),
            ], { className, appearance: "transparent" });
            button.id = id;
            return button;
          }
          const tree = document.querySelector("#project-children");
          tree.querySelector("#chat").append(appendButton("chat-button", "nav-item fui-Button", "chat", "Chat"));
          tree.querySelector("#references").append(appendButton("reference-button", "nav-item fui-Button", "link", "References"));
          const editionsButton = fluentButton(
            fluentTextElement("span", "Editions", "nav-label"),
            {
              className: "sidebar-section-toggle project-editions-heading nav-item fui-Button",
              appearance: "transparent",
            },
            "chevron-down",
          );
          editionsButton.id = "editions-button";
          tree.querySelector("#editions").append(editionsButton);
          tree.querySelector("#reference").append(appendButton("reference-item-button", "nav-item fui-Button", "link", "Reference 1"));
          tree.querySelector("#edition").append(appendButton("edition-item-button", "nav-item fui-Button", "edit", "Edition 1"));
        `,
        loader: "ts",
        resolveDir: process.cwd(),
      },
      bundle: true,
      format: "iife",
      platform: "browser",
      target: "es2022",
      write: false,
    });

    await page.setContent(`<!doctype html><style>${styles}
      body { margin: 0; font: 14px/20px "Segoe UI", sans-serif; }
      .sidebar { width: 260px; display: block; }
      .fluent-react-root, .fui-FluentProvider { min-width: 0; }
      button { font: inherit; }
    </style><aside class="sidebar">
      <div id="project-children" class="project-tree-children">
        <div class="project-chat">
          <div id="chat"></div>
          <div class="conversation-children"><button class="conversation-child">Task</button></div>
        </div>
        <div class="project-references">
          <div class="project-nav-row project-reference-group">
            <div id="references"></div>
          </div>
          <div class="project-reference-list"><div id="reference"></div></div>
        </div>
        <div class="project-editions">
          <div class="project-nav-row">
            <div id="editions"></div>
          </div>
          <div class="project-edition-list"><div id="edition"></div></div>
        </div>
      </div>
    </aside>`);
    await page.addScriptTag({ content: "window.__name = (target) => target;" });
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
    await page.waitForFunction(() =>
      document.querySelectorAll(".fui-Button .nav-label").length === 5);
    const geometry = await page.evaluate(() => {
      const labelLeft = (id: string) =>
        document.getElementById(id)!.querySelector<HTMLElement>(".nav-label")!
          .getBoundingClientRect().left;
      return {
        direct: [labelLeft("chat"), labelLeft("references"), labelLeft("editions")],
        references: labelLeft("reference"),
        edition: labelLeft("edition"),
      };
    });
    assert.ok(Math.max(...geometry.direct) - Math.min(...geometry.direct) <= 1,
      JSON.stringify(geometry));
    assert.ok(geometry.references > geometry.direct[0]!);
    assert.ok(geometry.edition > geometry.direct[0]!);
    assert.ok(Math.abs(geometry.references - geometry.edition) <= 1);
  } finally {
    await browser.close();
  }
});

test("chat errors render Markdown", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const bundle = await build({
      stdin: {
        contents: `
          import { fluentChatError, installFluentProvider } from "./src/renderer/fluent.ts";
          const app = document.querySelector("#app");
          app.append(fluentChatError("**Try again** with *details*.", "", () => {}, false,
            undefined, () => {}));
          installFluentProvider(app);
        `,
        loader: "ts",
        resolveDir: process.cwd(),
      },
      bundle: true,
      format: "iife",
      platform: "browser",
      target: "es2022",
      write: false,
    });
    await page.setContent("<main id=\"app\"></main>");
    await page.addScriptTag({ content: "window.__name = (target) => target;" });
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
    await page.waitForSelector(".chat-error-text .chat-markdown strong");
    assert.equal(await page.locator(".chat-error-text .chat-markdown strong").textContent(),
      "Try again");
    assert.equal(await page.locator(".chat-error-text .chat-markdown em").textContent(),
      "details");
  } finally {
    await browser.close();
  }
});

test("Pack sidebar rows align preview and ordinary label starts", async () => {
  const styles = cssSource!;
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 420, height: 240 } });
    const bundle = await build({
      stdin: {
        contents: `
          import { fluentButton, fluentIconContainerElement, fluentTextElement } from "./src/renderer/fluent.ts";
          function open(id, label) {
            const control = fluentButton([
              fluentIconContainerElement("folder", "nav-icon"),
              fluentTextElement("span", label, "project-nav-title"),
            ], { className: "project-nav-title-button fui-Button", appearance: "transparent" });
            control.id = id;
            return control;
          }
          const preview = document.querySelector("#pack-preview-heading")!;
          const thumbnail = document.createElement("span");
          thumbnail.className = "pack-list-thumbnail";
          for (let index = 0; index < 4; index += 1) {
            const cell = document.createElement("span");
            cell.className = "pack-list-thumbnail-cell";
            const image = document.createElement("img");
            image.className = "pack-list-thumbnail-image";
            image.src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' rx='2' fill='%230f6cbd'/%3E%3C/svg%3E";
            cell.append(image);
            thumbnail.append(cell);
          }
          preview.append(thumbnail, open(
            "pack-preview-open",
            "Microsoft Azure with an intentionally long Pack name",
          ));
          document.querySelector("#pack-ordinary-heading")!.append(open(
            "pack-ordinary-open",
            "Fluent UI System Icons with an intentionally long Pack name",
          ));
        `,
        loader: "ts",
        resolveDir: process.cwd(),
      },
      bundle: true,
      format: "iife",
      platform: "browser",
      target: "es2022",
      write: false,
    });

    await page.setContent(`<!doctype html><style>${styles}
      body { margin: 0; font: 14px/20px "Segoe UI", sans-serif; }
      .sidebar { width: 260px; display: block; }
      .fluent-react-root, .fui-FluentProvider { min-width: 0; }
      button { font: inherit; }
    </style><aside class="sidebar">
      <div class="sidebar-pack-list">
        <div class="nav-group sidebar-pack-row">
          <div id="pack-preview-heading" class="project-nav-heading pack-nav-heading pack-nav-heading-has-preview"></div>
          <div id="pack-ordinary-heading" class="project-nav-heading pack-nav-heading"></div>
        </div>
      </div>
    </aside>`);
    await page.addScriptTag({ content: "window.__name = (target) => target;" });
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
    await page.waitForFunction(() =>
      document.querySelectorAll(
        "#pack-preview-heading > .fluent-react-root, #pack-ordinary-heading > .fluent-react-root"
      ).length === 2);

    const geometry = await page.evaluate(() => {
      const preview = document.querySelector<HTMLElement>("#pack-preview-open")!;
      const ordinary = document.querySelector<HTMLElement>("#pack-ordinary-open")!;
      const previewLabel = preview.querySelector<HTMLElement>(".project-nav-title")!;
      const ordinaryLabel = ordinary.querySelector<HTMLElement>(".project-nav-title")!;
      const previewRoot = preview.closest<HTMLElement>(".fluent-react-root")!;
      const thumbnail = document.querySelector<HTMLElement>(".pack-list-thumbnail")!;
      const previewRect = previewLabel.getBoundingClientRect();
      const ordinaryRect = ordinaryLabel.getBoundingClientRect();
      const previewRootRect = previewRoot.getBoundingClientRect();
      const thumbnailRect = thumbnail.getBoundingClientRect();
      return {
        previewLabelLeft: previewRect.left,
        ordinaryLabelLeft: ordinaryRect.left,
        previewRootLeft: previewRootRect.left,
        thumbnailRight: thumbnailRect.right,
        previewRootOverflow: getComputedStyle(previewRoot).overflow,
        previewProviderOverflow: getComputedStyle(
          previewRoot.querySelector<HTMLElement>(".fui-FluentProvider")!,
        ).overflow,
        previewLabelWidth: previewRect.width,
        ordinaryLabelWidth: ordinaryRect.width,
        previewClientWidth: previewLabel.clientWidth,
        previewScrollWidth: previewLabel.scrollWidth,
        ordinaryClientWidth: ordinaryLabel.clientWidth,
        ordinaryScrollWidth: ordinaryLabel.scrollWidth,
        previewOverflow: getComputedStyle(previewLabel).textOverflow,
        ordinaryOverflow: getComputedStyle(ordinaryLabel).textOverflow,
        previewColumns: getComputedStyle(preview).gridTemplateColumns,
        thumbnailRect: (() => {
          const rect = document.querySelector<HTMLElement>(".pack-list-thumbnail")!.getBoundingClientRect();
          return { width: rect.width, height: rect.height };
        })(),
        imageRect: (() => {
          const rect = document.querySelector<HTMLElement>(".pack-list-thumbnail-image")!.getBoundingClientRect();
          return { width: rect.width, height: rect.height };
        })(),
      };
    });

    assert.ok(Math.abs(geometry.previewLabelLeft - geometry.ordinaryLabelLeft) <= 1,
      JSON.stringify(geometry));
    assert.ok(geometry.thumbnailRight <= geometry.previewLabelLeft,
      JSON.stringify(geometry));
    assert.ok(geometry.previewRootLeft <= geometry.previewLabelLeft,
      JSON.stringify(geometry));
    assert.equal(geometry.previewRootOverflow, "visible", JSON.stringify(geometry));
    assert.equal(geometry.previewProviderOverflow, "visible", JSON.stringify(geometry));
    assert.ok(geometry.previewLabelWidth > 0 && geometry.ordinaryLabelWidth > 0,
      JSON.stringify(geometry));
    assert.equal(geometry.previewOverflow, "ellipsis");
    assert.equal(geometry.ordinaryOverflow, "ellipsis");
    assert.ok(geometry.previewScrollWidth > geometry.previewClientWidth, JSON.stringify(geometry));
    assert.ok(geometry.ordinaryScrollWidth > geometry.ordinaryClientWidth, JSON.stringify(geometry));
    assert.equal(geometry.thumbnailRect.width, 20, JSON.stringify(geometry));
    assert.equal(geometry.thumbnailRect.height, 20, JSON.stringify(geometry));
    assert.ok(geometry.imageRect.width > 0 && geometry.imageRect.height > 0, JSON.stringify(geometry));
    assert.ok(
      geometry.imageRect.width <= 10 &&
      geometry.imageRect.height <= 10,
      JSON.stringify(geometry),
    );
    assert.equal(
      geometry.previewColumns.trim().split(/\s+/).length,
      1,
      JSON.stringify(geometry),
    );
  } finally {
    await browser.close();
  }
});

test("Project row actions use a real Fluent floating menu and restore focus", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 520, height: 360 } });
    const bundle = await build({
      stdin: {
        contents: `
          import { fluentDocumentMenu, bindFluentDocumentMenu } from "./src/renderer/fluent.ts";
          const row = document.querySelector("#row");
          const menu = fluentDocumentMenu("Actions for Project", [{
            label: "Remove from list",
            iconName: "delete",
            onClick: () => { window.removals += 1; },
          }]);
          menu.classList.add("project-row-menu");
          row.append(menu);
          bindFluentDocumentMenu(row, menu);
        `,
        loader: "ts",
        resolveDir: process.cwd(),
      },
      bundle: true,
      format: "iife",
      platform: "browser",
      target: "es2022",
      write: false,
    });
    await page.setContent(`<!doctype html><style>${cssSource}
      body { margin: 0; }
      #row { position: relative; width: 260px; height: 36px; }
      #outside { position: absolute; left: 400px; top: 200px; }
    </style><div id="row"><button id="title">Project title</button></div><button id="outside">Outside</button>`);
    await page.evaluate(() => { (window as any).removals = 0; });
    await page.addScriptTag({ content: "window.__name = (target) => target;" });
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
    const trigger = page.locator("#row .document-menu-trigger");

    await trigger.click();
    await page.getByRole("menuitem", { name: "Remove from list" }).waitFor();
    assert.equal(await page.getByRole("menuitem").count(), 1);
    await page.keyboard.press("Escape");
    await page.getByRole("menuitem").waitFor({ state: "detached" });
    assert.equal(await trigger.evaluate((element) => document.activeElement === element), true);

    await page.locator("#row").dispatchEvent("contextmenu");
    await page.getByRole("menuitem").waitFor();
    await page.locator("#outside").click();
    await page.getByRole("menuitem").waitFor({ state: "detached" });
    await page.waitForFunction(() =>
      document.activeElement === document.querySelector("#row .document-menu-trigger"));
    assert.equal(await trigger.evaluate((element) => document.activeElement === element), true);

    const title = page.locator("#title");
    await title.focus();
    await page.keyboard.press("Shift+F10");
    await page.getByRole("menuitem").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("menuitem").waitFor({ state: "detached" });
    await page.waitForFunction(() =>
      document.activeElement === document.querySelector("#title"));
    assert.equal(await title.evaluate((element) => document.activeElement === element), true);

    await trigger.click();
    await page.getByRole("menuitem").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("menuitem").waitFor({ state: "detached" });
    await page.waitForFunction(() =>
      document.activeElement === document.querySelector("#row .document-menu-trigger"));
    assert.equal(await trigger.evaluate((element) => document.activeElement === element), true);

    await title.focus();
    await page.keyboard.press("Shift+F10");
    await page.getByRole("menuitem").waitFor();
    await page.getByRole("menuitem").click();
    assert.equal(await page.evaluate(() => (window as any).removals), 1);
  } finally {
    await browser.close();
  }
});

test("Project list order stays stable when a selected project moves to the recent-project front", () => {
  const harness = createHarness();
  const previous = [
    { name: "Alpha", projectFilePath: "C:\\Projects\\alpha.dcproj" },
    { name: "Beta", projectFilePath: "C:\\Projects\\beta.dcproj" },
    { name: "Gamma", projectFilePath: "C:\\Projects\\gamma.dcproj" },
  ];
  const reordered = [
    previous[1]!,
    previous[0]!,
    previous[2]!,
  ];

  const ordered = harness.api.stableSidebarProjectOrder(previous, reordered);
  assert.deepEqual(Array.from(ordered, (entry) => entry.name), ["Alpha", "Beta", "Gamma"]);
  assert.deepEqual(
    Array.from(
      harness.api.stableSidebarProjectOrder(ordered, reordered),
      (entry) => entry.name,
    ),
    ["Alpha", "Beta", "Gamma"],
  );
});

test("Project render keeps DOM order through backend MRU refresh and tree expansion", async () => {
  const harness = createHarness();
  const alpha = { name: "Alpha", projectFilePath: "C:\\Projects\\alpha.dcproj" };
  const beta = { name: "Beta", projectFilePath: "C:\\Projects\\beta.dcproj" };
  const gamma = { name: "Gamma", projectFilePath: "C:\\Projects\\gamma.dcproj" };
  harness.context.recentProjects = [alpha, beta, gamma];
  harness.context.activeProjectFilePath = alpha.projectFilePath;
  harness.context.project.name = "Alpha";
  harness.context.isActiveProjectPath = (filePath: string) =>
    filePath.toLowerCase() === alpha.projectFilePath.toLowerCase();
  const backendResults = [
    [beta, alpha, gamma],
    [beta, alpha, gamma, { name: "Delta", projectFilePath: "C:\\Projects\\delta.dcproj" }],
    [gamma, beta],
  ];
  (harness.context.window as { demoCreator: { getRecentProjects: () => Promise<unknown> } })
    .demoCreator.getRecentProjects = async () => ({
      entries: structuredClone(backendResults.shift() ?? []),
      error: null,
    });
  const projectOrder = () => findInTree(
    harness.sidebar,
    (node) => node.classList.contains("sidebar-project-list"),
  )!.children
    .filter((node) => node.classList.contains("recent-project-tree") ||
      node.classList.contains("nav-group") && node.id === "project-nav-group")
    .map((node) => node.dataset.projectPath ?? "");

  harness.api.renderSidebar();
  assert.deepEqual(Array.from(projectOrder()), [
    alpha.projectFilePath, beta.projectFilePath, gamma.projectFilePath,
  ]);
  const toggle = harness.document.getElementById("toggle-project-tree");
  toggle?.click();
  toggle?.click();
  await harness.api.refreshRecentProjects();
  assert.deepEqual(Array.from(projectOrder()), [
    alpha.projectFilePath, beta.projectFilePath, gamma.projectFilePath,
  ]);
  await harness.api.refreshRecentProjects();
  assert.deepEqual(Array.from(projectOrder()), [
    "C:\\Projects\\delta.dcproj",
    alpha.projectFilePath,
    beta.projectFilePath,
    gamma.projectFilePath,
  ]);
  await harness.api.refreshRecentProjects();
  assert.deepEqual(Array.from(projectOrder()), [
    alpha.projectFilePath, beta.projectFilePath, gamma.projectFilePath,
  ]);
});

test("Home and Packs stay at the app level while Projects is collapsed", () => {
  const harness = createHarness();
  harness.context.homeSelected = true;
  harness.api.renderSidebar();

  const appNavigation = findInTree(
    harness.sidebar,
    node => node.classList.contains("sidebar-global-navigation")
  );
  const home = appNavigation?.children.find((node) =>
    node.getAttribute("aria-label") === "Home");
  const library = harness.document.getElementById("toggle-packs-section");
  assert.ok(appNavigation && home && library);
  assert.equal(appNavigation.getAttribute("role"), "group");
  assert.equal(home.getAttribute("aria-label"), "Home");
  assert.equal(home.getAttribute("aria-current"), "page");
  assert.equal(library.getAttribute("aria-label"), "Packs");
  assert.equal(library.getAttribute("aria-expanded"), "true");

  home.click();
  library.click();
  assert.equal(harness.navigationCalls.home, 1);
  assert.equal(harness.navigationCalls.packs, 0);

  harness.document.getElementById("toggle-projects-section")?.click();
  assert.equal(findInTree(harness.sidebar, node =>
    node.classList.contains("sidebar-project-list"))?.hidden, true);
  assert.equal(home.parentElement, appNavigation);
  assert.equal(library.getAttribute("aria-label"), "Packs");

  harness.context.packScreen = true;
  harness.api.renderSidebar();
  const selectedLibrary = findInTree(
    harness.sidebar,
    node => node.getAttribute("aria-label") === "Packs"
  );
  assert.equal(selectedLibrary?.id, "toggle-packs-section");
});

test("Pack inventory groups by pack identity and retains chatless and accepted-only Packs", () => {
  const harness = createHarness();
  harness.context.libraryConversationItems = [
    {
      kind: "draft",
      workspaceId: "workspace-components",
      revision: 1,
      name: "Same name",
      packId: "pack-components",
      brief: {},
      candidate: null,
    },
    {
      kind: "draft",
      workspaceId: "workspace-components-2",
      revision: 2,
      name: "Same name",
      packId: "pack-components",
      brief: {},
      candidate: null,
    },
    {
      kind: "intake",
      workspaceId: "setup-icons",
      intakeId: "setup-icons",
      revision: 1,
      intakeKind: "icons",
      name: "Icons setup",
    },
  ];
  harness.context.libraryIconItems = [{
    workspaceId: "workspace-icons",
    name: "Icons",
    revision: 1,
    packId: "pack-icons",
    candidateName: null,
    status: "draft",
  }];
  harness.context.libraryAcceptedItems = [
    { packId: "pack-components", version: "1.0.0-beta", contentHash: "hash-one" },
    { packId: "pack-components", version: "2.0.0", contentHash: "hash-two" },
    { packId: "pack-components", version: "1.0.0", contentHash: "hash-final" },
    { packId: "pack-other", version: "1.0.0", contentHash: "hash-three", name: "Same name" },
  ];

  const rows = harness.api.sidebarPackRows();
  assert.equal(rows.length, 4);
  assert.equal(rows.find((row) => row.packId === "pack-components")?.drafts.length, 2);
  assert.deepEqual(
    Array.from(rows.find((row) => row.packId === "pack-components")?.accepted.map((record) => record.version) ?? []),
    ["2.0.0", "1.0.0", "1.0.0-beta"],
  );
  assert.equal(rows.find((row) => row.packId === "pack-icons")?.drafts.length, 1);
  assert.equal(rows.find((row) => row.key === "workspace:setup-icons")?.drafts[0]?.kind, "setup");
  assert.equal(rows.find((row) => row.packId === "pack-other")?.drafts.length, 0);
  assert.equal(rows.filter((row) => row.name === "Same name").length, 2);
});

test("Pack inventory failures keep healthy rows and retry only the failed source", async () => {
  const harness = createHarness();
  harness.context.libraryAcceptedItems = [{
    packId: "accepted",
    version: "1.0.0",
    contentHash: "hash",
    name: "Accepted",
  }];
  const calls = { workspaces: 0, icons: 0, accepted: 0 };
  harness.context.window.demoCreator.listPackWorkspaces = async () => {
    calls.workspaces += 1;
    if (calls.workspaces === 1) throw new Error("draft failure");
    return [{
      kind: "draft",
      workspaceId: "workspace-draft",
      revision: 1,
      name: "Recovered draft",
      brief: {},
      candidate: null,
    }];
  };
  harness.context.window.demoCreator.listPackIconCollectionDrafts = async () => {
    calls.icons += 1;
    return [];
  };
  harness.context.window.demoCreator.listAcceptedPacks = async () => {
    calls.accepted += 1;
    return [];
  };
  harness.api.renderSidebar();
  await harness.api.refreshPackWorkspaceInventory();
  assert.equal(harness.context.libraryConversationError, "draft failure");
  assert.equal(harness.api.sidebarPackRows()[0]?.packId, "accepted");
  assert.equal(calls.workspaces, 1);
  assert.equal(calls.icons, 0);
  assert.equal(calls.accepted, 0);
  harness.api.renderSidebar();
  findInTree(harness.sidebar, (node) => node.tagName === "button" &&
    node.textContent === "Retry")?.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls.workspaces, 2);
  assert.equal(calls.icons, 0);
  assert.equal(calls.accepted, 0);
  assert.equal(harness.context.libraryConversationError, "");
  assert.ok(harness.api.sidebarPackRows().some((row) =>
    row.drafts.some((draft) => draft.item.workspaceId === "workspace-draft")));
});

test("Pack rows render when accepted inventory is ready but stay gated for draft inventory", async () => {
  const harness = createHarness();
  let resolveWorkspaces!: (items: Array<Record<string, any>>) => void;
  let resolveIcons!: (items: Array<Record<string, any>>) => void;
  let resolveAccepted!: (items: Array<Record<string, any>>) => void;
  harness.context.window.demoCreator.listPackWorkspaces = () =>
    new Promise((resolve) => { resolveWorkspaces = resolve; });
  harness.context.window.demoCreator.listPackIconCollectionDrafts = () =>
    new Promise((resolve) => { resolveIcons = resolve; });
  harness.context.window.demoCreator.listAcceptedPacks = () =>
    new Promise((resolve) => { resolveAccepted = resolve; });
  harness.context.window.demoCreator.listAcceptedPackReferences = async () => [];

  const loading = harness.api.refreshLibraryConversationItems();
  resolveAccepted([{
    packId: "pack-azure",
    version: "2.0.0",
    contentHash: "hash",
    name: "Microsoft Azure",
  }]);
  await new Promise((resolve) => setTimeout(resolve, 0));

  const earlyRow = harness.api.sidebarPackRows()[0];
  assert.equal(earlyRow?.name, "Microsoft Azure");
  assert.equal(harness.api.sidebarPackNavigationReady(earlyRow), true);
  harness.api.renderSidebar();
  const earlyButton = findInTree(harness.sidebar, (node) =>
    node.getAttribute("data-sidebar-focus-key") === "pack:pack-azure:open");
  assert.equal(earlyButton?.disabled, false);
  earlyButton?.click();
  assert.equal(harness.context.packScreen, true);

  resolveWorkspaces([{
    kind: "draft",
    workspaceId: "workspace-azure",
    revision: 2,
    name: "Azure draft",
    packId: "pack-azure",
    brief: {},
    candidate: null,
  }]);
  resolveIcons([]);
  await loading;
  harness.api.renderSidebar();

  const readyButton = findInTree(harness.sidebar, (node) =>
    node.getAttribute("data-sidebar-focus-key") === "pack:pack-azure:open");
  assert.equal(readyButton?.disabled, false);
  assert.equal(harness.api.sidebarPackRows()[0]?.drafts[0]?.item.workspaceId, "workspace-azure");
  let openedWorkspace = "";
  harness.context.window.demoCreator.loadPackWorkspace = async (workspaceId: string) => {
    openedWorkspace = workspaceId;
    return { workspaceId };
  };
  readyButton?.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(openedWorkspace, "workspace-azure");
});

test("active Pack remains navigable while unrelated inventories refresh", async () => {
  const harness = createHarness();
  harness.context.packScreen = true;
  harness.context.packChatWorkspaceSnapshot = {
    schemaVersion: 2,
    kind: "icon-collection",
    workspaceId: "workspace-live",
  };
  harness.context.libraryConversationLoadSucceeded = false;
  harness.context.libraryIconLoadSucceeded = false;
  harness.context.libraryAcceptedLoadSucceeded = false;
  const row = {
    key: "pack:pack-live",
    packId: "pack-live",
    name: "Live icons",
    drafts: [{
      kind: "icon",
      item: {
        workspaceId: "workspace-live",
        status: "draft",
      },
    }],
    accepted: [],
  };
  assert.equal(harness.api.sidebarPackNavigationReady(row), true);
  assert.equal(harness.context.packScreen, true);
});

test("Pack sidebar uses one reserved startup status and stays quiet when listed Packs reload", () => {
  const harness = createHarness();
  const packText = () => harness.sidebar.querySelector("#sidebar-pack-flyout")?.textContent ?? "";
  const startupText = () =>
    harness.sidebar.querySelector(".startup-progress-panel")?.textContent ?? "";
  harness.context.directorLoadSucceeded = false;
  harness.context.directorLoading = true;
  harness.context.libraryConversationLoading = true;
  harness.context.libraryIconLoading = true;
  harness.context.libraryAcceptedLoading = true;
  harness.context.libraryConversationLoadSucceeded = false;
  harness.context.libraryIconLoadSucceeded = false;
  harness.context.libraryAcceptedLoadSucceeded = false;
  harness.context.recentProjectsInitialLoadComplete = false;
  harness.api.renderSidebar();
  assert.equal(startupText(), "Loading workspace…");
  assert.doesNotMatch(packText(), /Loading|elapsed/u);

  harness.context.libraryAcceptedItems = [{
    packId: "pack-azure",
    version: "1.0.0",
    contentHash: "hash",
    name: "Azure",
  }];
  harness.context.libraryAcceptedLoading = false;
  harness.context.libraryAcceptedLoadSucceeded = true;
  harness.api.renderSidebar();
  assert.match(packText(), /Azure/u);
  assert.equal(startupText(), "Loading workspace…");

  Object.assign(harness.context, {
    directorLoading: false,
    directorLoadSucceeded: true,
    libraryConversationLoading: true,
    libraryConversationLoadSucceeded: true,
    libraryIconLoading: true,
    libraryIconLoadSucceeded: true,
    libraryAcceptedLoading: true,
    libraryAcceptedLoadSucceeded: true,
    recentProjectsInitialLoadComplete: true,
    recentProjectsLoading: true,
  });
  harness.api.renderSidebar();
  assert.equal(startupText(), "");
  assert.match(packText(), /Azure/u);
});

test("recent Project refresh retains the list and does not show startup status again", async () => {
  const harness = createHarness();
  harness.context.recentProjects = [{
    name: "Existing project",
    projectFilePath: "C:\\demos\\existing.demo.json",
  }];
  harness.api.renderSidebar();
  let resolve: ((value: { entries: Array<Record<string, string>>; error: null }) => void) | null =
    null;
  harness.context.window.demoCreator.getRecentProjects = () =>
    new Promise<{ entries: Array<Record<string, string>>; error: null }>((complete) => {
      resolve = complete;
    });

  const refresh = harness.api.refreshRecentProjects();
  const projectText = harness.sidebar.querySelector("#sidebar-project-flyout")?.textContent ?? "";
  const startupText =
    harness.sidebar.querySelector(".startup-progress-panel")?.textContent ?? "";
  assert.match(projectText, /Existing project/u);
  assert.doesNotMatch(projectText, /Loading projects/u);
  assert.equal(startupText, "");
  resolve!({
    entries: [{
      name: "Existing project",
      projectFilePath: "C:\\demos\\existing.demo.json",
    }],
    error: null,
  });
  await refresh;
  assert.match(
    harness.sidebar.querySelector("#sidebar-project-flyout")?.textContent ?? "",
    /Existing project/u,
  );
  assert.equal(
    harness.sidebar.querySelector(".startup-progress-panel")?.textContent ?? "",
    "",
  );
});

test("Director-visible icon inventory is refreshed into the Packs sidebar mapping", async () => {
  const harness = createHarness();
  harness.context.directorDecisions = { decisions: [] };
  harness.context.directorNavigation = [];
  harness.context.directorProjection = null;
  harness.context.window.demoCreator.listPackWorkspaces = async () => [];
  harness.context.window.demoCreator.listPackIconCollectionDrafts = async () => [{
    workspaceId: "icon-workspace-d4402c1d-4237-46f6-8b64-aa387a7591ae",
    name: "Fluent UI Icons",
    revision: 0,
    candidateName: null,
    status: "draft",
  }];
  harness.context.window.demoCreator.listAcceptedPacks = async () => [];
  harness.context.window.demoCreator.listAcceptedPackReferences = async () => [];

  await harness.api.refreshLibraryConversationItems();

  const row = harness.api.sidebarPackRows().find((item) =>
    item.drafts.some((draft) =>
      draft.item.workspaceId === "icon-workspace-d4402c1d-4237-46f6-8b64-aa387a7591ae"));
  assert.ok(row);
  assert.equal(row.name, "Fluent UI Icons");
  assert.equal(row.key, "workspace:icon-workspace-d4402c1d-4237-46f6-8b64-aa387a7591ae");
});

test("the newest Pack inventory request wins after older responses finish", async () => {
  const harness = createHarness();
  const resolvers: Array<(items: Array<Record<string, any>>) => void> = [];
  harness.context.window.demoCreator.listPackWorkspaces = async () =>
    new Promise<Array<Record<string, any>>>((resolve) => resolvers.push(resolve));

  const older = harness.api.refreshPackWorkspaceInventory();
  const newer = harness.api.refreshPackWorkspaceInventory();
  resolvers[1]!([{
    kind: "draft", workspaceId: "new", revision: 2, name: "New",
    packId: "pack-new", brief: {}, candidate: null,
  }]);
  await newer;
  resolvers[0]!([{
    kind: "draft", workspaceId: "old", revision: 1, name: "Old",
    packId: "pack-old", brief: {}, candidate: null,
  }]);
  await older;

  assert.deepEqual(
    Array.from(harness.context.libraryConversationItems, (item: { name: string }) => item.name),
    ["New"],
  );
});

test("full inventory refresh preserves focus by stable sidebar identity", async () => {
  const harness = createHarness();
  harness.context.libraryConversationItems = [{
    kind: "draft", workspaceId: "first", revision: 1, name: "Same",
    packId: "pack-first", brief: {}, candidate: null,
  }, {
    kind: "draft", workspaceId: "second", revision: 1, name: "Same",
    packId: "pack-second", brief: {}, candidate: null,
  }];
  harness.context.window.demoCreator.listPackWorkspaces = async () =>
    structuredClone(harness.context.libraryConversationItems);
  harness.context.window.demoCreator.listPackIconCollectionDrafts = async () => [];
  harness.context.window.demoCreator.listAcceptedPacks = async () => [];
  harness.api.renderSidebar();
  const second = findInTree(harness.sidebar, (node) =>
    node.getAttribute("data-sidebar-focus-key") === "pack:pack-second:open");
  assert.ok(second);
  second.focus();

  await harness.api.refreshLibraryConversationItems();
  const focused = harness.document.activeElement;
  assert.equal(focused?.getAttribute("data-sidebar-focus-key"), "pack:pack-second:open");
});

test("Pack Chat focus waits for successful guarded navigation", async () => {
  const harness = createHarness();
  const row = {
    key: "pack:target",
    packId: "target",
    name: "Target",
    drafts: [{ kind: "component", item: {
      kind: "draft", workspaceId: "workspace-target", name: "Target",
    } }],
    accepted: [],
  };
  harness.context.packScreen = true;
  harness.context.packChatWorkspaceSnapshot = { workspaceId: "workspace-current" };
  harness.context.leavePackForListAction = async () => false;
  await harness.api.openSidebarPackChat(row);
  assert.notEqual(harness.document.activeElement, harness.context.chatMessageInput);

  harness.context.leavePackForListAction = async () => true;
  harness.context.window.demoCreator.loadPackWorkspace = async () => null;
  await harness.api.openSidebarPackChat(row);
  assert.notEqual(harness.document.activeElement, harness.context.chatMessageInput);
});

test("New Pack leaves accepted details before opening intake", async () => {
  const harness = createHarness();
  const calls: string[] = [];
  harness.context.packScreen = true;
  harness.context.disposePackCreator = {
    activeAcceptedPack: () => ({ packId: "accepted" }),
    startNew: async () => { calls.push("start"); return true; },
  };
  harness.context.leavePackForListAction = async () => {
    calls.push("leave");
    return true;
  };
  await harness.api.startNewPackFromSidebar();
  assert.deepEqual(Array.from(calls), ["leave", "start"]);
});

test("Project task rows show real status chips under the owning project chat", () => {
  const harness = createHarness();
  harness.context.conversationRecords = [{
    id: "task-1",
    kind: "agent-task",
    ownerType: "project",
    ownerId: "project-main",
    ownerLabel: "Main project",
    parentChatId: "project:project-main:chat",
    sessionId: "11111111-1111-4111-8111-111111111111",
    agentTaskId: "task-1",
    recipientId: "project:project-main:chat",
    status: "running",
    label: "Write script",
    updatedAt: "2026-11-30T00:00:00.000Z",
  }];
  harness.context.projectConversationRecords = () => harness.context.conversationRecords;
  harness.api.renderSidebar();

  const task = findInTree(harness.sidebar, node =>
    node.classList.contains("conversation-child") &&
    node.getAttribute("aria-label") === "Open Write script, Running"
  );
  const status = task?.querySelector(".conversation-status");
  assert.ok(task && status);
  assert.equal(status.textContent, "Running");
  assert.equal(status.classList.contains("status-running"), true);
});

test("Project parent chat renders real task links and opens inspection", () => {
  const harness = createHarness();
  const task = {
    id: "task-1",
    kind: "agent-task",
    ownerType: "project",
    ownerId: "project-main",
    ownerLabel: "Main project",
    parentChatId: "project:project-main:chat",
    sessionId: "11111111-1111-4111-8111-111111111111",
    agentTaskId: "task-1",
    recipientId: "project:project-main:chat",
    status: "completed",
    taskState: "completed",
    label: "Write script",
    updatedAt: "2026-11-30T00:00:00.000Z",
  };
  const opened: string[] = [];
  harness.context.chatState = { parentChatId: task.parentChatId };
  harness.context.conversationRecords = [task, { ...task, id: "task-2", parentChatId: "other-chat" }];
  harness.context.selectProjectConversation = (record: { id: string }) => {
    opened.push(record.id);
  };
  const list = harness.api.renderParentChatTaskList();
  const link = list?.querySelector(".parent-chat-task-link");

  assert.ok(list && link);
  assert.equal(list.getAttribute("aria-label"), "Tasks in this chat");
  assert.match(link.getAttribute("aria-label") ?? "", /Write script, Completed/);
  link.click();
  assert.deepEqual(opened, ["task-1"]);
});

test("project overview and project disclosure have separate actions and tree keyboard behavior", () => {
  const harness = createHarness();
  harness.context.view = { kind: "project" };
  harness.api.renderSidebar();

  const title = harness.document.getElementById("nav-project-overview");
  const projectToggle = harness.document.getElementById("toggle-project-tree");
  const tree = harness.document.getElementById("project-children");
  assert.ok(title && projectToggle && tree);
  assert.equal(title.getAttribute("aria-label"), "Open Main project overview");
  assert.equal(title.getAttribute("aria-current"), "page");
  assert.equal(projectToggle.getAttribute("aria-label"), "Expand or collapse Main project");

  projectToggle.click();
  assert.equal(tree.hidden, true);
  assert.equal(harness.navigationCalls.overview, 0);
  title.click();
  assert.equal(harness.navigationCalls.overview, 1);
  projectToggle.click();

  const editionToggle = harness.document.getElementById("toggle-editions-tree");
  editionToggle?.dispatch("keydown", { key: "ArrowRight" });
  const editionList = findInTree(harness.sidebar, node =>
    node.classList.contains("project-edition-list"));
  const edition = editionList?.querySelector(".nav-item");
  assert.equal(editionToggle?.getAttribute("aria-expanded"), "true");
  assert.equal(harness.document.activeElement, edition);

  harness.document.getElementById("project-nav-group")?.dispatch("keydown", {
    key: "ArrowLeft",
    target: edition
  });
  assert.equal(harness.document.activeElement, editionToggle);
});

test("the project overview has one primary first-story action and keeps manual writing secondary", () => {
  const harness = createHarness();
  harness.project.references = [];
  harness.edition.story.cues = [];
  harness.api.renderProject();

  const buttons = harness.context.content.querySelectorAll("button") as FixtureElement[];
  const draft = buttons.find(button => button.textContent === "Draft your first story");
  const manual = buttons.find(button => button.textContent === "Write a story manually");
  const references = buttons.find(button => button.textContent === "Add references");
  const disclosures = findInTree(harness.context.content, node =>
    node.classList.contains("project-draft-disclosure"));
  assert.ok(draft && manual && references && disclosures);
  assert.equal(buttons.filter(button => button.textContent === "Draft your first story").length, 1);
  assert.equal(draft.classList.contains("button-primary"), true);
  assert.equal(manual.classList.contains("button-quiet"), true);
  assert.match(disclosures.textContent, /saved description/);

  draft.click();
  manual.click();
  references.click();
  assert.deepEqual(harness.draftRequests, [harness.edition.id]);
  assert.deepEqual(harness.canvasOpens, [
    ["edition", harness.edition.id],
    ["references"]
  ]);
  assert.equal(harness.referenceFocusCount, 1);
  assert.equal(findInTree(harness.context.content, node =>
    node.classList.contains("story-prompt-examples")), undefined);
});

test("a populated project overview renders real cues and opens the selected cue in the edition editor", () => {
  const harness = createHarness();
  harness.api.renderProject();

  const rows = harness.context.content.querySelectorAll(
    ".project-storyboard-row"
  ) as FixtureElement[];
  const storyboard = harness.context.content.querySelector(".project-storyboard");
  const details = harness.context.content.querySelector(".project-details");
  assert.ok(storyboard && details);
  assert.equal(rows.length, harness.edition.story.cues.length);
  assert.match(rows[0]!.textContent, /01.*The opening narration\./);
  assert.match(rows[1]!.textContent, /02.*The next narration\./);
  assert.match(storyboard.textContent, new RegExp(`${harness.edition.story.cues.length} cues`));
  assert.doesNotMatch(storyboard.textContent, /Updated|Done|fake/);
  assert.equal(details.querySelector("#project-name")?.textContent, "");

  rows[1]!.click();
  assert.deepEqual(harness.selected, [[harness.edition.id, "cue-second"]]);
});

test("cue and action controls are compact, accessible, and respect boundaries", () => {
  const harness = createHarness();
  const edition = harness.edition;
  const firstCue = edition.story.cues[0];
  const cue = harness.api.renderCue(edition, firstCue, 0);
  assert.equal(cue.querySelectorAll(".action-insertion-line").length, 1);
  assert.equal(cue.querySelectorAll(".document-menu-trigger").length, 0);
  const selectCue = descendants(cue, "select-cue-cue-first");
  assert.equal(selectCue.textContent, "Cue 1");
  selectCue.click();
  assert.deepEqual(harness.selected.at(-1), [edition.id, firstCue.id]);

  const cueButtons = cue.querySelector(".cue-heading-actions")?.querySelectorAll("button") ?? [];
  assert.equal(cueButtons.length, 3);
  assert.equal(cueButtons[0]?.disabled, true);
  assert.equal(cueButtons[1]?.disabled, false);
  assert.equal(cueButtons[2]?.getAttribute("aria-label"), "Remove cue 1");

  const action = firstCue.actions[0];
  const row = harness.api.renderAction(edition, firstCue, action, 0);
  const controls = row.querySelector(".action-row-controls");
  assert.ok(controls);
  assert.equal(controls.querySelectorAll("button").length, 5);
  const drag = descendants(row, `drag-action-${action.id}`);
  const moveUp = descendants(row, `move-action-up-${action.id}`);
  const moveDown = descendants(row, `move-action-down-${action.id}`);
  const selectAction = descendants(row, `select-action-${action.id}`);
  const remove = descendants(row, `remove-action-${action.id}`);
  assert.equal(drag.getAttribute("aria-label"), "Drag action 1");
  assert.equal(drag.draggable, true);
  assert.equal(drag.getAttribute("data-icon"), "move");
  assert.equal(moveUp.disabled, true);
  assert.equal(moveDown.disabled, false);
  assert.equal(moveUp.textContent, "");
  assert.equal(selectAction.title, "Select action 1");
  assert.equal(remove.getAttribute("data-icon"), "delete");

  selectAction.click();
  assert.deepEqual(harness.selected.at(-1), [edition.id, firstCue.id, action.id]);
  const last = firstCue.actions.at(-1)!;
  const lastRow = harness.api.renderAction(edition, firstCue, last, firstCue.actions.length - 1);
  assert.equal(descendants(lastRow, `move-action-up-${last.id}`).disabled, false);
  assert.equal(descendants(lastRow, `move-action-down-${last.id}`).disabled, true);
  const singleCue = { id: "cue-single", narration: "", actions: [last] };
  const singleRow = harness.api.renderAction(edition, singleCue, last, 0);
  assert.equal(descendants(singleRow, `move-action-up-${last.id}`).disabled, true);
  assert.equal(descendants(singleRow, `move-action-down-${last.id}`).disabled, true);

  const addAction = cue.querySelector(".action-insertion-line")?.querySelector("button");
  assert.ok(addAction);
  assert.equal(addAction.textContent, "Add action");
  assert.equal(addAction.getAttribute("aria-label"), "Add action to cue 1");
  addAction.click();
  assert.equal(firstCue.actions.length, 3);
  assert.equal(harness.queuedEdits, 0);
  assert.equal(harness.document.activeElement?.id, "action-summary-action-added");
  const summary = harness.document.getElementById("action-summary-action-added");
  assert.ok(summary);
  summary.value = "Open the saved plan.";
  summary.dispatch("input");
  findInTree(harness.document.body, node =>
    node.tagName === "button" && node.textContent === "Save action"
  )?.click();
  assert.equal(firstCue.actions.at(-1)?.id, "action-added");
  assert.equal(firstCue.actions.at(-1)?.summary, "Open the saved plan.");
  assert.equal(harness.queuedEdits, 1);
  assert.equal(harness.document.activeElement?.id, "edit-action-action-added");
});

test("each cue shows its narration, ordered actions, count, and visible Add action path", () => {
  const harness = createHarness();
  const edition = harness.edition;
  const cue = edition.story.cues[0];
  const kinds = ["click", "type", "select", "scroll", "altTab", "zoom", "hover", "hold"];
  cue.actions = kinds.map((kind: string, index: number) => ({
    id: `ordered-${index + 1}`,
    kind,
    summary: `Action ${index + 1} with a long authored summary that must remain visible.`,
    target: `Target ${index + 1} with a long authored target that must wrap.`
  }));
  const card = harness.api.renderCue(edition, cue, 0);
  const list = card.querySelector(".action-list");
  assert.ok(list);
  const rows = list.querySelectorAll(".action-row");
  assert.equal(rows.length, kinds.length);
  assert.deepEqual(rows.map(row => row.dataset.actionId), kinds.map((_, index) => `ordered-${index + 1}`));
  assert.deepEqual(rows.map(row => row.querySelector(".action-type-chip")?.textContent), [
    "Click", "Type", "Select", "Scroll", "Alt+Tab", "Zoom", "Hover", "Hold"
  ]);
  assert.equal(card.querySelector(".cue-action-count")?.textContent, "8 actions");
  assert.equal(card.querySelectorAll(".action-insertion-line").length, 1);
  assert.equal(card.querySelector(".action-insertion-line")?.querySelector("button")?.textContent, "Add action");
  assert.equal(rows[0]?.querySelector(".action-summary-display")?.textContent, cue.actions[0]?.summary);
  assert.equal(rows[0]?.querySelector(".action-target")?.textContent, `Target: ${cue.actions[0]?.target}`);
  assert.ok(rows.every(row => row.dataset.cueId === cue.id));

  const collapse = descendants(card, `toggle-cue-${cue.id}`);
  collapse.click();
  assert.equal(descendants(card, `cue-content-${cue.id}`).hidden, true);
  assert.equal(card.querySelector(".cue-action-count")?.textContent, "8 actions");

  cue.actions = [];
  const narrationOnly = harness.api.renderCue(edition, cue, 0);
  assert.equal(narrationOnly.querySelector(".cue-action-count")?.textContent, "0 actions");
  assert.equal(narrationOnly.querySelector(".cue-empty-actions")?.hidden, false);
  assert.equal(narrationOnly.querySelector(".action-list")?.children.length, 0);
  assert.equal(narrationOnly.querySelectorAll(".action-insertion-line").length, 1);

  assert.match(cssSource!, /\.edition-document \.action-insertion-line \.document-insert\.fui-Button\s*\{[^}]*opacity:\s*1/s);
  assert.match(cssSource!, /\.edition-document \.action-row-controls \.action-row-control\.fui-Button\s*\{[^}]*opacity:\s*1/s);
});

test("clearing valid narration shows the required message and restoring it clears the error", () => {
  const harness = createHarness();
  const cue = harness.edition.story.cues[0];
  const card = harness.api.renderCue(harness.edition, cue, 0);
  const narration = descendants(card, `cue-narration-${cue.id}`);
  const requirement = descendants(card, `narration-required-${cue.id}`);

  assert.equal(requirement.hidden, true);
  narration.value = "";
  narration.dispatch("input");
  assert.equal(requirement.hidden, false);
  assert.equal(requirement.textContent, "Narration is required.");
  assert.equal(narration.getAttribute("aria-invalid"), "true");

  narration.value = "Restored narration.";
  narration.dispatch("input");
  assert.equal(requirement.hidden, true);
  assert.equal(narration.getAttribute("aria-invalid"), "false");
});

test("action forms keep drafts local, reject blank summaries, and commit one valid edit", () => {
  const harness = createHarness();
  const edition = harness.edition;
  const cue = edition.story.cues[0];
  const original = structuredClone(cue.actions[0]);

  harness.api.insertActionAt(edition, cue, cue.actions.length);
  const newSummary = harness.document.getElementById("action-summary-action-added");
  assert.ok(newSummary);
  assert.equal(harness.api.getActionFormDraft()?.kind, "click");
  assert.equal(cue.actions.length, 3);
  assert.equal(harness.queuedEdits, 0);
  harness.api.saveActionForm();
  assert.equal(harness.api.getActionFormDraft()?.error, "Enter an action summary.");
  assert.equal(cue.actions.length, 3);
  assert.equal(harness.queuedEdits, 0);
  harness.api.cancelActionForm();
  assert.equal(cue.actions.length, 3);
  assert.equal(edition.reviewState, "reviewed");

  harness.api.beginActionEdit(edition, cue, cue.actions[0], 0);
  const summary = harness.document.getElementById(`action-summary-${original.id}`);
  assert.ok(summary);
  summary.value = "   ";
  summary.dispatch("input");
  harness.api.saveActionForm();
  assert.deepEqual(cue.actions[0], original);
  assert.equal(harness.queuedEdits, 0);
  harness.api.cancelActionForm();
  assert.deepEqual(cue.actions[0], original);
  assert.equal(edition.reviewState, "reviewed");

  harness.api.beginActionEdit(edition, cue, cue.actions[0], 0);
  const editedSummary = harness.document.getElementById(`action-summary-${original.id}`);
  const target = harness.document.getElementById(`action-target-${original.id}`);
  const kind = findInTree(harness.document.body, node => node.tagName === "select");
  assert.ok(editedSummary && target && kind);
  editedSummary.value = "Keep the exact edited summary.";
  editedSummary.dispatch("input");
  target.value = "";
  target.dispatch("input");
  kind.value = "hover";
  kind.dispatch("change");
  harness.api.saveActionForm();
  assert.deepEqual(JSON.parse(JSON.stringify(cue.actions[0])), {
    id: original.id,
    kind: "hover",
    summary: "Keep the exact edited summary."
  });
  assert.equal(edition.reviewState, "draft");
  assert.equal(harness.queuedEdits, 1);
  assert.equal(harness.document.activeElement?.id, `edit-action-${original.id}`);
});

test("Fluent review host routes edition data to the queried button used by plan readiness", () => {
  const harness = createHarness();
  const edition = harness.edition;
  edition.reviewState = "draft";
  edition.story.cues = [{
    id: "cue-review",
    narration: "A valid narration.",
    actions: [{ id: "action-review", kind: "click", summary: "Open the view.", target: "Main view" }]
  }];
  const reviewHost = new FluentButtonHostFixture(harness.document);
  reviewHost.id = "mark-plan-reviewed";
  reviewHost.setAttribute("data-edition-id", edition.id);
  const readiness = new FixtureElement("div", harness.document);
  readiness.id = "plan-review-readiness";
  harness.context.content = new FixtureElement("main", harness.document);
  harness.context.content.append(reviewHost, readiness);

  const copyHost = new FluentButtonHostFixture(harness.document);
  copyHost.id = "copy-review-button";
  copyHost.setAttribute("data-edition-id", edition.id);
  harness.context.content.append(copyHost);
  assert.equal(reviewHost.dataset.editionId, undefined);
  assert.equal(harness.context.content.querySelector("#mark-plan-reviewed"), reviewHost.control);
  assert.equal(harness.context.content.querySelector("#copy-review-button"), copyHost.control);
  assert.equal(reviewHost.control.dataset.editionId, edition.id);
  assert.equal(copyHost.control.dataset.editionId, edition.id);
  assert.match(rendererSource!, /reviewButton\.setAttribute\("data-edition-id", edition\.id\)/);
  assert.match(rendererSource!, /copyButton\.setAttribute\("data-edition-id", edition\.id\)/);

  harness.api.updatePlanReviewControls();
  assert.equal(reviewHost.control.disabled, false);
  edition.story.cues[0].narration = "";
  harness.api.updatePlanReviewControls();
  assert.equal(reviewHost.control.disabled, true);
  assert.match(readiness.textContent, /Cue 1 needs narration/);
});

test("plan review explains blockers, links to fields, and saves the reviewed state", async () => {
  const harness = createHarness();
  const { edition, project } = harness;
  edition.reviewState = "draft";
  const reviewButton = new FixtureElement("button", harness.document, "button button-primary", "Mark reviewed");
  reviewButton.id = "mark-plan-reviewed";
  reviewButton.dataset.editionId = edition.id;
  const readiness = new FixtureElement("div", harness.document);
  readiness.id = "plan-review-readiness";
  const addCue = new FixtureElement("button", harness.document, "document-insert", "Add cue");
  addCue.id = "add-cue-button";
  harness.context.content.append(reviewButton, readiness, addCue);

  const cue = edition.story.cues[0];
  const savedCues = edition.story.cues.slice();
  edition.story.cues = [];
  harness.api.updatePlanReviewControls();
  assert.equal(reviewButton.disabled, true);
  assert.match(readiness.textContent, /Add at least one cue/);
  findInTree(readiness, node =>
    node.tagName === "button" && node.textContent === "Add cue"
  )?.click();
  assert.equal(harness.document.activeElement?.id, "add-cue-button");
  edition.story.cues = savedCues;

  cue.narration = "";
  harness.api.updatePlanReviewControls();
  assert.equal(reviewButton.disabled, true);
  assert.match(readiness.textContent, /Cue 1 needs narration/);
  findInTree(readiness, node =>
    node.tagName === "button" && node.textContent === "Go to cue 1 narration"
  )?.click();
  assert.equal(harness.document.activeElement?.id, `cue-narration-${cue.id}`);

  cue.narration = "Narration for this plan.";
  const originalSummary = cue.actions[0].summary;
  cue.actions[0].summary = "";
  harness.api.updatePlanReviewControls();
  assert.match(readiness.textContent, /Action 1 in cue 1 needs a summary/);
  findInTree(readiness, node =>
    node.tagName === "button" && node.textContent === "Edit action 1 in cue 1"
  )?.click();
  assert.equal(harness.document.activeElement?.id, `action-summary-${cue.actions[0].id}`);
  assert.equal(harness.api.getActionFormDraft()?.isNew, false);
  harness.api.cancelActionForm();
  cue.actions[0].summary = originalSummary;

  harness.context.chatCandidate = {
    projectId: project.id,
    editionId: edition.id,
    diff: [{ id: "proposal-change" }]
  };
  harness.api.updatePlanReviewControls();
  assert.equal(reviewButton.disabled, true);
  assert.match(readiness.textContent, /Apply or discard proposed changes/);
  findInTree(readiness, node =>
    node.tagName === "button" && node.textContent === "Open proposed changes"
  )?.click();
  assert.equal(harness.context.editionReviewExpanded.has(edition.id), true);

  harness.context.chatCandidate = null;
  harness.context.projectConflict = true;
  harness.api.updatePlanReviewControls();
  assert.match(readiness.textContent, /Resolve the project conflict/);
  assert.equal(reviewButton.disabled, true);
  harness.context.projectConflict = false;
  harness.context.projectAutosaveState = { status: "error", pending: false };
  harness.api.updatePlanReviewControls();
  assert.match(readiness.textContent, /Fix the save error/);
  assert.ok(findInTree(readiness, node =>
    node.tagName === "button" && node.textContent === "Retry save"
  ));

  harness.context.projectAutosaveState = { status: "saved", pending: false };
  harness.context.isDirty = () => true;
  harness.api.updatePlanReviewControls();
  assert.match(readiness.textContent, /Wait for project changes to save/);
  harness.context.isDirty = () => false;
  harness.api.insertActionAt(edition, cue, cue.actions.length);
  harness.api.updatePlanReviewControls();
  assert.match(readiness.textContent, /Save or cancel the open action/);
  assert.equal(reviewButton.disabled, true);
  findInTree(readiness, node =>
    node.tagName === "button" && node.textContent === "Return to action form"
  )?.click();
  assert.equal(harness.document.activeElement?.id, "action-summary-action-added");
  harness.api.cancelActionForm();

  harness.api.updatePlanReviewControls();
  assert.equal(reviewButton.disabled, false);
  assert.match(readiness.textContent, /Plan is ready for review/);
  await harness.api.markReviewed(edition);
  assert.equal(edition.reviewState, "reviewed");
  assert.equal(harness.notices.at(-1)?.text, "Plan reviewed and saved.");
  assert.match(readiness.textContent, /Plan reviewed/);
});

test("a failed review save restores Draft and does not report success", async () => {
  const harness = createHarness();
  const { edition } = harness;
  edition.reviewState = "draft";
  harness.context.saveProject = async () => {
    harness.context.projectAutosaveState = { status: "error", pending: false };
    throw new Error("Save failed.");
  };
  await assert.rejects(harness.api.markReviewed(edition), /Save failed/);
  assert.equal(edition.reviewState, "draft");
  assert.notEqual(harness.notices.at(-1)?.text, "Plan reviewed and saved.");
  assert.equal(harness.notices.at(-1)?.error, undefined);
});

test("story cues collapse, insert from the left gutter, and open the slash menu", () => {
  const harness = createHarness();
  const edition = harness.edition;
  const cue = edition.story.cues[0];
  const card = harness.api.renderCue(edition, cue, 0);
  const toggle = descendants(card, `toggle-cue-${cue.id}`);
  const body = descendants(card, `cue-content-${cue.id}`);
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  toggle.click();
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(body.hidden, true);
  toggle.click();
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(body.hidden, false);

  const narration = descendants(card, `cue-narration-${cue.id}`);
  const menu = descendants(card, `cue-insert-menu-${cue.id}`);
  narration.value = "and";
  narration.selectionStart = narration.selectionEnd = 3;
  narration.dispatch("keydown", { key: "/" });
  assert.equal(menu.hidden, true, "mid-text slash is ordinary narration text");
  narration.selectionStart = narration.selectionEnd = 0;
  narration.dispatch("keydown", { key: "/" });
  assert.equal(menu.hidden, false);
  assert.equal(narration.getAttribute("aria-expanded"), "true");
  assert.equal(harness.document.activeElement?.getAttribute("aria-label"), "Add action");
  menu.querySelector("button")?.click();
  assert.equal(cue.actions.length, 3);
  assert.equal(harness.document.activeElement?.id, "action-summary-action-added");
  findInTree(harness.document.body, node =>
    node.tagName === "button" && node.textContent === "Cancel"
  )?.click();
  assert.equal(cue.actions.length, 3);

  const refreshedCard = harness.api.renderCue(edition, cue, 0);
  const insert = descendants(refreshedCard, `insert-cue-below-${cue.id}`);
  insert.click();
  assert.equal(edition.story.cues[1]?.id, "action-added");
  assert.equal(harness.document.activeElement?.id, "cue-narration-action-added");
});

test("action type stays readable and the explicit Edit action opens its form", () => {
  const harness = createHarness();
  const cue = harness.edition.story.cues[0];
  const action = cue.actions[0];
  const row = harness.api.renderAction(harness.edition, cue, action, 0);
  const chip = row.querySelector(".action-type-chip");
  assert.ok(chip);
  assert.equal(chip.textContent, "Click");
  assert.doesNotMatch(chip.textContent, /Action:/);
  const edit = descendants(row, `edit-action-${action.id}`);
  assert.equal(edit.textContent, "Edit action");
  edit.click();
  assert.equal(harness.document.activeElement?.id, `action-summary-${action.id}`);
  assert.equal(harness.document.getElementById(`action-summary-${action.id}`)?.value, action.summary);
});

test("Alt+Arrow keys and cue dragging reorder cues without losing their content", () => {
  const keyboard = createHarness();
  const keyboardEdition = keyboard.edition;
  const firstCue = keyboardEdition.story.cues[0];
  const firstCard = keyboard.api.renderCue(keyboardEdition, firstCue, 0);
  const moveDown = firstCard.dispatch("keydown", { key: "ArrowDown", altKey: true });
  assert.equal(moveDown.defaultPrevented, true);
  assert.deepEqual(keyboardEdition.story.cues.map((cue: Record<string, unknown>) => cue.id), [
    "cue-second", "cue-first"
  ]);
  assert.equal(keyboardEdition.story.cues[1].narration, "The opening narration.");
  assert.equal(keyboard.document.activeElement?.id, "cue-narration-cue-first");

  const dragged = createHarness();
  const draggedEdition = dragged.edition;
  const sourceCue = draggedEdition.story.cues[0];
  const source = dragged.api.renderCue(draggedEdition, sourceCue, 0);
  const target = dragged.api.renderCue(draggedEdition, draggedEdition.story.cues[1], 1);
  const transfer = createDataTransfer();
  descendants(source, `drag-cue-${sourceCue.id}`).dispatch("dragstart", { dataTransfer: transfer });
  const over = target.dispatch("dragover", { dataTransfer: transfer, clientY: 75 });
  assert.equal(over.defaultPrevented, true);
  const drop = target.dispatch("drop", { dataTransfer: transfer });
  assert.equal(drop.defaultPrevented, true);
  assert.deepEqual(draggedEdition.story.cues.map((cue: Record<string, unknown>) => cue.id), [
    "cue-second", "cue-first"
  ]);
  assert.equal(draggedEdition.story.cues[1].actions.length, 3);
  assert.equal(dragged.document.activeElement?.id, "cue-narration-cue-first");
});

test("keyboard action and cue controls reuse edit, selection, removal, and focus handlers", () => {
  const actionHarness = createHarness();
  const edition = actionHarness.edition;
  const cue = edition.story.cues[0];
  const firstAction = cue.actions[0];
  const actionRow = actionHarness.api.renderAction(edition, cue, firstAction, 0);
  descendants(actionRow, `move-action-down-${firstAction.id}`).click();
  assert.deepEqual(cue.actions.map((action: Record<string, unknown>) => action.id), [
    "action-second", "action-first", "action-third"
  ]);
  assert.equal(actionHarness.document.activeElement?.id, `edit-action-${firstAction.id}`);
  assert.equal(actionHarness.queuedEdits, 1);
  assert.equal(edition.reviewState, "draft");

  const actionToRemove = cue.actions[0];
  const removeRow = actionHarness.api.renderAction(edition, cue, actionToRemove, 0);
  descendants(removeRow, `remove-action-${actionToRemove.id}`).click();
  assert.equal(cue.actions.some((action: Record<string, unknown>) => action.id === actionToRemove.id), false);
  assert.equal(actionHarness.document.activeElement?.id, "edit-action-action-first");
  assert.equal(actionHarness.queuedEdits, 2);

  const cueHarness = createHarness();
  const cueEdition = cueHarness.edition;
  const firstCue = cueEdition.story.cues[0];
  const cueCard = cueHarness.api.renderCue(cueEdition, firstCue, 0);
  descendants(cueCard, `move-cue-down-${firstCue.id}`).click();
  assert.deepEqual(cueEdition.story.cues.map((item: Record<string, unknown>) => item.id), [
    "cue-second", "cue-first"
  ]);
  assert.equal(cueHarness.document.activeElement?.id, "cue-narration-cue-first");
  assert.equal(cueHarness.queuedEdits, 1);

  const removeCueCard = cueHarness.api.renderCue(cueEdition, firstCue, 1);
  descendants(removeCueCard, `remove-cue-${firstCue.id}`).click();
  assert.deepEqual(cueEdition.story.cues.map((item: Record<string, unknown>) => item.id), ["cue-second"]);
  assert.equal(cueHarness.document.activeElement?.id, "cue-narration-cue-second");
  assert.equal(cueHarness.queuedEdits, 2);

  const collapsedHarness = createHarness();
  const collapsedEdition = collapsedHarness.edition;
  const remainingCue = collapsedEdition.story.cues[1];
  const remainingCard = collapsedHarness.api.renderCue(collapsedEdition, remainingCue, 1);
  descendants(remainingCard, `toggle-cue-${remainingCue.id}`).click();
  const removableCard = collapsedHarness.api.renderCue(collapsedEdition, collapsedEdition.story.cues[0], 0);
  descendants(removableCard, `remove-cue-${collapsedEdition.story.cues[0].id}`).click();
  assert.equal(collapsedHarness.document.activeElement?.id, `toggle-cue-${remainingCue.id}`);
});

test("drag reorders actions within a cue and preserves action data, save path, and focus", () => {
  const harness = createHarness();
  const edition = harness.edition;
  const cue = edition.story.cues[0];
  const original = cue.actions.map((action: Record<string, unknown>) => structuredClone(action));
  const source = harness.api.renderAction(edition, cue, cue.actions[0], 0);
  const target = harness.api.renderAction(edition, cue, cue.actions[2], 2);
  const transfer = createDataTransfer();
  const dragHandle = descendants(source, "drag-action-action-first");

  dragHandle.dispatch("dragstart", { dataTransfer: transfer });
  const over = target.dispatch("dragover", { dataTransfer: transfer, clientY: 75 });
  assert.equal(over.defaultPrevented, true);
  assert.equal(target.classList.contains("action-drop-after"), true);
  const drop = target.dispatch("drop", { dataTransfer: transfer });

  assert.equal(drop.defaultPrevented, true);
  assert.deepEqual(cue.actions.map((action: Record<string, unknown>) => action.id), [
    "action-second", "action-third", "action-first"
  ]);
  assert.deepEqual(
    cue.actions.map((action: Record<string, unknown>) => action).sort((a: any, b: any) => a.id.localeCompare(b.id)),
    original.sort((a: any, b: any) => String(a.id).localeCompare(String(b.id)))
  );
  assert.equal(edition.reviewState, "draft");
  assert.equal(harness.queuedEdits, 1);
  assert.equal(harness.renderCount, 1);
  assert.equal(harness.document.activeElement?.id, "edit-action-action-first");
  assert.equal(source.classList.contains("action-row-dragging"), false);
  assert.equal(target.classList.contains("action-drop-after"), false);
});

test("native drag survives pointer handoff, while dragend cancellation blocks later drops", () => {
  const harness = createHarness();
  const edition = harness.edition;
  const cue = edition.story.cues[0];
  const source = harness.api.renderAction(edition, cue, cue.actions[0], 0);
  const target = harness.api.renderAction(edition, cue, cue.actions[2], 2);
  const handle = descendants(source, "drag-action-action-first");
  const transfer = createDataTransfer();

  handle.dispatch("dragstart", { dataTransfer: transfer });
  handle.dispatch("pointercancel");
  const over = target.dispatch("dragover", { dataTransfer: transfer, clientY: 75 });
  assert.equal(over.defaultPrevented, true);
  const drop = target.dispatch("drop", { dataTransfer: transfer });
  assert.equal(drop.defaultPrevented, true);
  assert.deepEqual(cue.actions.map((action: Record<string, unknown>) => action.id), [
    "action-second", "action-third", "action-first"
  ]);
  assert.equal(harness.queuedEdits, 1);
  assert.equal(harness.renderCount, 1);
  handle.dispatch("dragend");
  const repeatedDrop = target.dispatch("drop", { dataTransfer: transfer });
  assert.equal(repeatedDrop.defaultPrevented, false);
  assert.deepEqual(cue.actions.map((action: Record<string, unknown>) => action.id), [
    "action-second", "action-third", "action-first"
  ]);
  assert.equal(harness.queuedEdits, 1);

  const cancelled = createHarness();
  const cancelledCue = cancelled.edition.story.cues[0];
  const cancelledSource = cancelled.api.renderAction(
    cancelled.edition,
    cancelledCue,
    cancelledCue.actions[0],
    0
  );
  const cancelledTarget = cancelled.api.renderAction(
    cancelled.edition,
    cancelledCue,
    cancelledCue.actions[2],
    2
  );
  const cancelledTransfer = createDataTransfer();
  const cancelledIds = cancelledCue.actions.map((action: Record<string, unknown>) => action.id);
  const cancelledHandle = descendants(cancelledSource, "drag-action-action-first");
  cancelledHandle.dispatch("dragstart", { dataTransfer: cancelledTransfer });
  cancelledHandle.dispatch("dragend");
  const cancelledOver = cancelledTarget.dispatch("dragover", {
    dataTransfer: cancelledTransfer,
    clientY: 75
  });
  assert.equal(cancelledOver.defaultPrevented, false);
  const cancelledDrop = cancelledTarget.dispatch("drop", { dataTransfer: cancelledTransfer });
  assert.equal(cancelledDrop.defaultPrevented, false);
  assert.deepEqual(cancelledCue.actions.map((action: Record<string, unknown>) => action.id), cancelledIds);
  assert.equal(cancelled.queuedEdits, 0);
});

test("cancelled, same-position, and cross-cue drops do not reorder or save", () => {
  const harness = createHarness();
  const edition = harness.edition;
  const cue = edition.story.cues[0];
  const source = harness.api.renderAction(edition, cue, cue.actions[1], 1);
  const sameRow = harness.api.renderAction(edition, cue, cue.actions[1], 1);
  const transfer = createDataTransfer();
  const idsBefore = cue.actions.map((action: Record<string, unknown>) => action.id);

  descendants(source, "drag-action-action-second").dispatch("dragstart", { dataTransfer: transfer });
  sameRow.dispatch("dragover", { dataTransfer: transfer, clientY: 90 });
  sameRow.dispatch("drop", { dataTransfer: transfer });
  assert.deepEqual(cue.actions.map((action: Record<string, unknown>) => action.id), idsBefore);
  assert.equal(harness.queuedEdits, 0);

  const otherCue = edition.story.cues[1];
  const otherRow = harness.api.renderAction(edition, otherCue, {
    id: "action-other-cue",
    kind: "click",
    summary: "Another cue",
    target: ""
  }, 0);
  descendants(source, "drag-action-action-second").dispatch("dragstart", { dataTransfer: transfer });
  const crossCueOver = otherRow.dispatch("dragover", { dataTransfer: transfer, clientY: 10 });
  assert.equal(crossCueOver.defaultPrevented, false);
  const crossCueDrop = otherRow.dispatch("drop", { dataTransfer: transfer });
  assert.equal(crossCueDrop.defaultPrevented, false);
  assert.deepEqual(cue.actions.map((action: Record<string, unknown>) => action.id), idsBefore);
  assert.equal(harness.queuedEdits, 0);

  descendants(source, "drag-action-action-second").dispatch("dragstart", { dataTransfer: transfer });
  descendants(source, "drag-action-action-second").dispatch("keydown", { key: "Escape" });
  const afterEscape = sameRow.dispatch("dragover", { dataTransfer: transfer, clientY: 10 });
  assert.equal(afterEscape.defaultPrevented, false);
  assert.equal(source.classList.contains("action-row-dragging"), false);

  descendants(source, "drag-action-action-second").dispatch("dragstart", { dataTransfer: transfer });
  descendants(source, "drag-action-action-second").dispatch("dragend");
  const afterDragEnd = sameRow.dispatch("dragover", { dataTransfer: transfer, clientY: 10 });
  assert.equal(afterDragEnd.defaultPrevented, false);
  assert.equal(source.classList.contains("action-row-dragging"), false);
  assert.deepEqual(cue.actions.map((action: Record<string, unknown>) => action.id), idsBefore);
  assert.equal(harness.queuedEdits, 0);
});

test("long, short, and empty action fields stay authored and wrap at narrow widths", () => {
  const harness = createHarness();
  const cue = harness.edition.story.cues[0];
  const actions = [
    cue.actions[0],
    cue.actions[1],
    { id: "action-empty-target", kind: "click", summary: "Keep this exact.", target: "" }
  ];
  for (const [index, action] of actions.entries()) {
    const row = harness.api.renderAction(harness.edition, cue, action, index);
    assert.equal(row.querySelector(".action-summary-display")?.textContent, action.summary);
    assert.equal(row.querySelector(".action-target")?.textContent,
      action.target.trim() ? `Target: ${action.target}` : undefined);
  }
  assert.equal(cue.actions[0].summary, "Open Kubernetes services in the Azure portal.");
  assert.equal(cue.actions[0].target, "Azure portal");
  assert.equal(cue.actions[1].target, "Automatic Kubernetes cluster configuration for the staging environment");
  assert.equal(actions[2].target, "");

  const styles = cssSource!;
  assert.match(styles, /\.action-row:hover > \.action-row-controls/);
  assert.match(styles, /\.action-row:focus-within > \.action-row-controls/);
  assert.match(styles, /\.action-row-control\.fui-Button\s*\{[^}]*min-width:\s*32px/s);
  assert.match(styles, /\.action-drop-before/);
  assert.match(styles, /\.action-drop-after/);
  assert.match(styles, /@media \(hover: none\)[\s\S]*?\.edition-document \.action-row-control\.fui-Button/);
  assert.doesNotMatch(styles, /\.cue-card:hover[^}]*\.action-row-control/);
  assert.match(styles, /@container edition \(inline-size < 540px\)[\s\S]*?\.action-fields\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(styles, /\.edition-document input\.edition-title-input\s*\{[^}]*font-size:\s*28px/s);
  assert.match(styles, /\.edition-document \.cue-narration-field textarea\s*\{[^}]*font-size:\s*14px/s);
  assert.match(styles, /\.edition-document \.action-form-controls\s*\{[^}]*flex-wrap:\s*nowrap/s);
  assert.doesNotMatch(styles, /content:\s*"—"/);
});
