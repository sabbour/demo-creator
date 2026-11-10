import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";

type TestContext = Record<string, unknown>;
type TestFunction = (...args: unknown[]) => unknown;
type MenuAction = { label: string; disabled?: boolean; onClick: () => void };
type MenuHost = { label: string; actions: MenuAction[]; open: boolean };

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
  const javascript = ts.transpileModule(
    declaration.getText().replace(/^export\s+/, ""),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
  ).outputText;
  runInNewContext(`${javascript}\nglobalThis.__testFunction = ${name};`, context);
  return context.__testFunction as TestFunction;
}

function menuState(menu: MenuHost): Array<[string, boolean]> {
  return Array.from(menu.actions, (action) => [action.label, action.disabled === true]);
}

test("project history updates do not replace an open menu", async () => {
  const rendererSource = await readFile(
    path.join(process.cwd(), "src", "renderer", "index.ts"),
    "utf8"
  );
  const fluentSource = await readFile(
    path.join(process.cwd(), "src", "renderer", "fluent.ts"),
    "utf8"
  );
  const updates = new Map<object, (actions: MenuAction[]) => void>();
  const menuContainer: { children: MenuHost[]; replaceChildren(...children: MenuHost[]): void } = {
    children: [],
    replaceChildren(...children) { this.children = children; }
  };
  const retryButton = { hidden: false };
  const openProjectButton = {};
  const newPackButton = { hidden: false };
  const historyCalls: string[] = [];
  const menus: MenuHost[] = [];
  let busy = false;
  const state = {
    status: "saved",
    savedAt: null,
    error: null,
    version: null,
    pending: false,
    canUndo: false,
    canRedo: false
  };
  const context: TestContext = {
    project: { name: "Fixture project" },
    projectAutosaveState: state,
    projectHistoryMenu: null,
    projectConflict: false,
    packScreen: false,
    packBusy: false,
    checkingCopilot: false,
    autosaveQueued: 0,
    projectLabel: { textContent: "" },
    saveState: { textContent: "", classList: { toggle() {} }, setAttribute() {}, title: "" },
    reloadButton: { classList: { toggle() {} } },
    sidebar: { querySelector: () => null },
    checkCopilotButton: {},
    document: { querySelectorAll: () => [] },
    mustGet: (selector: string) => {
      if (selector === "#project-history-menu") return menuContainer;
      if (selector === "#retry-project-save") return retryButton;
      if (selector === "#open-project-button") return openProjectButton;
      if (selector === "#new-pack-button") return newPackButton;
      throw new Error(`Unexpected selector ${selector}.`);
    },
    isDirty: () => false,
    isWorkspaceBusy: () => busy,
    updateFluentButton: () => {},
    updateReviewCopyControls: () => {},
    descriptionDraftDisabledReason: () => undefined,
    lockWorkspace: () => {},
    run: (action: () => void) => action(),
    changeProjectHistory: (direction: string) => historyCalls.push(direction),
    fluentDocumentMenu: (label: string, actions: MenuAction[]) => {
      const menu: MenuHost = { label, actions, open: false };
      menus.push(menu);
      updates.set(menu, (nextActions) => { menu.actions = nextActions; });
      return menu;
    },
    documentMenuUpdates: updates
  };
  context.updateFluentDocumentMenu = loadFunction(
    fluentSource,
    "updateFluentDocumentMenu",
    context
  );
  const updateHeader = loadFunction(rendererSource, "updateHeader", context);

  updateHeader();
  const menu = menuContainer.children[0];
  assert.ok(menu, "The first header update must mount the project menu.");
  assert.equal(menus.length, 1);
  assert.deepEqual(menuState(menu), [["Undo", true], ["Redo", true]]);

  menu.open = true;
  state.canUndo = true;
  updateHeader();

  assert.strictEqual(menuContainer.children[0], menu);
  assert.equal(menu.open, true);
  assert.equal(menus.length, 1);
  assert.deepEqual(menuState(menu), [["Undo", false], ["Redo", true]]);
  menu.actions.find((action) => action.label === "Undo")?.onClick();
  assert.deepEqual(historyCalls, ["undo"]);

  state.canUndo = false;
  state.canRedo = true;
  updateHeader();

  assert.strictEqual(menuContainer.children[0], menu);
  assert.equal(menu.open, true);
  assert.deepEqual(menuState(menu), [["Undo", true], ["Redo", false]]);
  menu.actions.find((action) => action.label === "Redo")?.onClick();
  assert.deepEqual(historyCalls, ["undo", "redo"]);

  busy = true;
  updateHeader();
  assert.deepEqual(menuState(menu), [["Undo", true], ["Redo", true]]);
  assert.deepEqual(historyCalls, ["undo", "redo"]);
});
