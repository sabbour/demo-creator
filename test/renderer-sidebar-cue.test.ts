import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import { resetReviewState } from "../src/shared/drafts.js";

type Listener = (event: Record<string, unknown>) => void;

class FixtureElement {
  readonly children: FixtureElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly listeners = new Map<string, Listener[]>();
  parentElement: FixtureElement | null = null;
  hidden = false;
  disabled = false;
  draggable = false;
  value = "";
  selectionStart: number | null = null;
  selectionEnd: number | null = null;
  title = "";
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

  set id(value: string) {
    this.elementId = value;
    if (value) this.document.elementsById.set(value, this);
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
    if (selector.startsWith("#")) return this.id === selector.slice(1);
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
  renderSidebar(): void;
  renderCue(edition: Record<string, any>, cue: Record<string, any>, index: number): FixtureElement;
  renderAction(edition: Record<string, any>, cue: Record<string, any>, action: Record<string, any>, index: number): FixtureElement;
  insertCueAt(edition: Record<string, any>, index: number): void;
  moveCueToIndex(edition: Record<string, any>, from: number, to: number): void;
  clearCueDrag(): void;
  cueDragDataType: string;
  moveActionToIndex(edition: Record<string, any>, cue: Record<string, any>, from: number, to: number): void;
  clearActionDrag(): void;
  actionDragDataType: string;
};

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
  edition: Record<string, any>;
  project: Record<string, any>;
  selected: unknown[][];
  queuedEdits: number;
  renderCount: number;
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
  const selected: unknown[][] = [];
  let queuedEdits = 0;
  let renderCount = 0;
  const context: Record<string, any> = {
    document,
    sidebar,
    content: new FixtureElement("main", document),
    project,
    view: { kind: "edition", id: edition.id },
    recentProjects: [],
    recentProjectsLoading: false,
    recentProjectsError: null,
    activeProjectFilePath: null,
    activeCanvas: null,
    chatState: null,
    actionKinds: ["click", "navigate", "type", "open"],
    projectConflict: false,
    saving: false,
    chatUndoId: null,
    chatAppliedChange: null,
    chatBatchUndoId: null,
    chatBatchAppliedChange: null,
    localStorage: {
      values: new Map<string, string>(),
      getItem(key: string) { return this.values.get(key) ?? null; },
      setItem(key: string, value: string) { this.values.set(key, value); }
    },
    isActiveProjectPath: () => false,
    isWorkspaceBusy: () => false,
    openNewProject() {},
    openProject() {},
    addEdition() {},
    openSettings() {},
    openCanvas() {},
    focusReferenceInput() {},
    setPanelCollapsed() {},
    removeRecentProject() {},
    explainTreeLabel() {},
    getMentionDisplayLabel: () => undefined,
    selectCanvasItem: (...args: unknown[]) => selected.push(args),
    fluentIcon: () => new FixtureElement("span", document),
    fluentIconContainerElement: (_icon: string, className: string) =>
      new FixtureElement("span", document, className),
    fluentTextElement: (tag: string, label: string, className = "") =>
      new FixtureElement(tag, document, className, label),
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
    inputField: (value: string) => {
      const field = new FixtureElement("textarea", document);
      field.value = value;
      return field;
    },
    selectField: (_options: unknown, value: string) => {
      const field = new FixtureElement("select", document);
      field.value = value;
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
      const renderer = context.__renderer as TestApi | undefined;
      for (const [index, cue] of edition.story.cues.entries()) {
        if (renderer) document.body.append(renderer.renderCue(edition, cue, index));
      }
    },
    resetReviewState,
    queueProjectEdit() { queuedEdits += 1; },
    updateHeader() {},
    refreshEditorProposalDisplay() {},
    getAddedActionChangesBySavedPosition: () => new Map(),
    renderEditorAddedActions: () => [],
    updateReviewBadge() {},
    renderChatPanel() {},
    setChatStateMessage() {},
    newId: () => "action-added",
    mustGet() { throw new Error("Unexpected mustGet call."); }
  };
  const names = new Set([
    "renderSidebar", "bindTreeGroup", "explainTreeLabel", "renderSettingsFooter",
    "renderCue", "renderAction", "renderCueInsertMenu", "actionInsertion", "moveCue",
    "moveCueToIndex", "insertCueAt", "insertActionAt", "clearCueDrag", "moveAction",
    "moveActionToIndex", "clearActionDrag", "removeCue", "removeAction", "changed"
  ]);
  const file = ts.createSourceFile("renderer.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = file.statements.filter(statement => {
    if (ts.isFunctionDeclaration(statement) && statement.name) return names.has(statement.name.text);
    if (!ts.isVariableStatement(statement)) return false;
    return statement.declarationList.declarations.some(declaration =>
      ts.isIdentifier(declaration.name) && [
        "actionDragDataType", "activeActionDrag", "cueDragDataType", "activeCueDrag", "collapsedCueIds"
      ].includes(declaration.name.text)
    );
  });
  const code = [
    ...declarations.map(declaration => declaration.getText(file)),
    `globalThis.__renderer = { ${[...names].join(", ")}, actionDragDataType, cueDragDataType };`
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

test("sidebar renders readable project hierarchy and keeps collapse controls in their regions", () => {
  const harness = createHarness();
  harness.api.renderSidebar();
  const header = harness.document.getElementById("toggle-projects-section")?.parentElement;
  assert.ok(header);
  assert.ok(header?.classList.contains("sidebar-header"));
  assert.equal(findInTree(header, node => node.id === "collapse-projects")?.id, "collapse-projects");
  assert.equal(harness.document.getElementById("settings-button")?.parentElement?.className, "sidebar-footer");
  assert.equal(harness.sidebar.children.at(-1)?.className, "sidebar-footer");

  const tree = harness.document.getElementById("project-children");
  const details = harness.document.getElementById("nav-project");
  const referenceRow = findInTree(harness.sidebar, node => node.classList.contains("project-reference-group"));
  const referenceList = findInTree(harness.sidebar, node => node.classList.contains("project-reference-list"));
  const editions = findInTree(harness.sidebar, node => node.classList.contains("project-editions"));
  const editionList = findInTree(harness.sidebar, node => node.classList.contains("project-edition-list"));
  const clipboard = referenceList && findInTree(referenceList, node => node.classList.contains("nav-item"));
  assert.ok(tree && details && referenceRow && referenceList && clipboard && editions && editionList);
  assert.equal(details.parentElement, tree);
  assert.equal(referenceRow.parentElement, tree);
  assert.equal(referenceList.parentElement, tree);
  assert.equal(clipboard.parentElement, referenceList);
  assert.equal(editions.parentElement, tree);
  assert.equal(editionList.parentElement, editions);

  const projectsToggle = harness.document.getElementById("toggle-projects-section");
  projectsToggle?.click();
  assert.equal(findInTree(harness.sidebar, node => node.classList.contains("sidebar-project-list"))?.hidden, true);
  const projectToggle = harness.document.getElementById("toggle-project-tree");
  projectToggle?.click();
  assert.equal(tree.hidden, true);
  assert.equal(projectToggle?.getAttribute("aria-expanded"), "false");

  const styles = cssSource!;
  assert.match(styles, /\.sidebar-header\s*\{[^}]*display:\s*flex/s);
  assert.match(styles, /\.project-tree-children\s*\{[^}]*border-left/s);
  assert.match(styles, /\.project-reference-list\s*\{[^}]*margin-left/s);
  assert.match(styles, /\.project-edition-list\s*\{[^}]*margin-left/s);
  assert.match(styles, /\.workspace\.projects-collapsed/);
  assert.match(rendererSource!, /id="show-projects"[^>]*aria-label="Show Projects panel"/);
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
  assert.equal(addAction.textContent, "");
  assert.equal(addAction.getAttribute("aria-label"), "Add action");
  addAction.click();
  assert.equal(firstCue.actions.at(-1)?.id, "action-added");
  assert.equal(harness.queuedEdits, 1);
  assert.equal(harness.document.activeElement?.id, "action-type-action-added");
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
  assert.equal(cue.actions.at(-1)?.id, "action-added");
  assert.equal(harness.document.activeElement?.id, "action-type-action-added");

  const insert = descendants(card, `insert-cue-below-${cue.id}`);
  insert.click();
  assert.equal(edition.story.cues[1]?.id, "action-added");
  assert.equal(harness.document.activeElement?.id, "cue-narration-action-added");
});

test("action chips open their summary editor and show only the action type", () => {
  const harness = createHarness();
  const cue = harness.edition.story.cues[0];
  const action = cue.actions[0];
  const row = harness.api.renderAction(harness.edition, cue, action, 0);
  const chip = descendants(row, `action-type-${action.id}`);
  const fields = row.querySelector(".action-fields");
  assert.ok(fields);
  assert.equal(chip.textContent, "Click");
  assert.doesNotMatch(chip.textContent, /Action:/);
  assert.equal(chip.getAttribute("aria-expanded"), "false");
  assert.equal(fields.hidden, true);
  chip.click();
  assert.equal(chip.getAttribute("aria-expanded"), "true");
  assert.equal(fields.hidden, false);
  assert.equal(harness.document.activeElement?.id, `action-summary-${action.id}`);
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
  assert.equal(actionHarness.document.activeElement?.id, `action-type-${firstAction.id}`);
  assert.equal(actionHarness.queuedEdits, 1);
  assert.equal(edition.reviewState, "draft");

  const actionToRemove = cue.actions[0];
  const removeRow = actionHarness.api.renderAction(edition, cue, actionToRemove, 0);
  descendants(removeRow, `remove-action-${actionToRemove.id}`).click();
  assert.equal(cue.actions.some((action: Record<string, unknown>) => action.id === actionToRemove.id), false);
  assert.equal(actionHarness.document.activeElement?.id, "action-type-action-first");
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
  assert.equal(harness.document.activeElement?.id, "action-type-action-first");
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
    assert.equal(harness.document.getElementById(`action-summary-${action.id}`)?.value, action.summary);
    assert.equal(row.querySelectorAll("textarea").length, 2);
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
  assert.match(styles, /@container edition \(inline-size < 700px\)[\s\S]*?\.action-fields\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.doesNotMatch(styles, /content:\s*"—"/);
});
