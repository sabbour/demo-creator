import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import {
  directorActiveWork,
  directorNavigation,
  directorStateLabel,
} from "../src/renderer/director-shell.js";
import type { DirectorProjection } from "../src/shared/director.js";

test("Director navigation keeps the agreed order and has no Home destination", () => {
  assert.deepEqual(
    directorNavigation.map((item) => item.label),
    ["Chief Director", "Decision inbox", "Task board", "Active work", "Hierarchy"],
  );
  assert.equal(directorNavigation.some((item) => (item.label as string) === "Home"), false);
});

test("Director active work keeps Needs you separate from idle work", () => {
  const projection = {
    revision: 1,
    coverage: [],
    owners: [],
    work: [
      { id: "needs", state: "needs-you" },
      { id: "idle", state: "idle" },
      { id: "running", state: "running" },
    ],
  } as unknown as DirectorProjection;

  assert.deepEqual(
    directorActiveWork(projection).map((group) => [group.state, group.rows.length]),
    [["needs-you", 1], ["running", 1], ["completed", 0], ["interrupted", 0]],
  );
  assert.equal(directorStateLabel("needs-you"), "Needs you");
});

test("renderer opens Pack rows directly and applies shared 14 pixel chat text", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const css = readFileSync("src/renderer/styles.css", "utf8");

  assert.ok(source.includes("button(row.name, () => { void openSidebarPack(row); }"));
  assert.equal(source.includes('button("Chat", () => { void openSidebarPackChat(row); }'), false);
  assert.match(css, /\.chat-message-body \{[^}]*font-size: 14px;[^}]*line-height: 1\.5;/);
  assert.match(css, /\.chat-composer \.fui-Textarea textarea \{[^}]*font-size: 14px;[^}]*line-height: 1\.5;/);
});

test("sidebar collapse always keeps the rail visible and closes stale flyouts", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const parsed = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = parsed.statements.find((statement) =>
    ts.isFunctionDeclaration(statement) &&
    statement.name?.text === "syncSidebarCollapseMode");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const classes = new Set<string>();
  const flyout = { classList: { remove: (name: string) => closed.delete(name) } };
  const closed = new Set(["flyout-open"]);
  const overlay: Array<[object, boolean]> = [];
  const context = {
    workspace: { classList: {
      contains: (name: string) => classes.has(name),
      toggle: (name: string, value: boolean) => {
        if (value) classes.add(name);
        else classes.delete(name);
      },
    } },
    sidebar: {
      hidden: true,
      querySelectorAll: () => closed.size ? [flyout] : [],
    },
    projectsSplitter: { hidden: false },
    closeSidebarFlyout: (item: object) => {
      flyout.classList.remove("flyout-open");
      overlay.push([item, false]);
    },
  };
  const sync = runInNewContext(`${code}\nsyncSidebarCollapseMode`, context) as
    (collapsed: boolean) => void;

  sync(true);
  assert.equal(context.sidebar.hidden, false);
  assert.equal(context.projectsSplitter.hidden, true);
  assert.equal(classes.has("compact-rail"), true);
  assert.equal(closed.size, 0);
  assert.equal(overlay.length, 1);

  sync(false);
  assert.equal(context.sidebar.hidden, false);
  assert.equal(context.projectsSplitter.hidden, false);
  assert.equal(classes.has("compact-rail"), false);
});

test("expanded and compact sidebar section labels do not collide with actions", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const css = readFileSync("src/renderer/styles.css", "utf8");

  assert.match(source, /updateFluentButton\(packsToggle, \{ children: \[[\s\S]*?fluentTextElement\("span", "Packs", "nav-label"\)/);
  assert.match(source, /updateFluentButton\(sectionToggle, \{ children: \[[\s\S]*?fluentTextElement\("span", "Projects", "nav-label"\)/);
  assert.match(css, /\.sidebar-header > \.fluent-react-root \{[^}]*min-width: 0;[^}]*flex: 1 1 auto;/);
  assert.match(css, /\.workspace\.compact-rail \.sidebar \.sidebar-section-toggle \.nav-label,[\s\S]*?display: none;/);
});

test("Chief Director shell follows the mock thread and glance layout", () => {
  const source = readFileSync("src/renderer/index.ts", "utf8");
  const css = readFileSync("src/renderer/styles.css", "utf8");

  assert.ok(source.includes('{ label: "Workspace", destination: () => selectDirectorDestination("chief-director") }'));
  assert.ok(source.includes("selectDirectorDestination(previous.destination, false)"));
  assert.ok(source.includes('const previousDestination = isHomeDestination() ? directorDestination : null;'));
  assert.ok(source.includes('layout.className = "director-welcome director-mock-split"'));
  assert.ok(source.includes('composer.className = "director-composer"'));
  assert.match(source, /disabled: true/);
  assert.match(source, /textElement\("h2", "Work at a glance"\)/);
  assert.ok(source.includes("back.hidden = false"));
  assert.ok(source.includes('destination.icon as FluentIconName'));
  assert.ok(source.includes('destination.id === "decision-inbox"'));
  assert.ok(source.includes('fluentIcon("director", "director-title-icon")'));
  assert.ok(source.includes('className = "director-composer-controls"'));
  assert.match(css, /\.director-welcome \{[^}]*grid-template-columns: minmax\(0, 1fr\) min\(48%, clamp\(315px, 35vw, 420px\)\)/);
  assert.match(css, /\.sidebar \.sidebar-director-link\.active \{[^}]*var\(--colorBrandBackground2\)/);
});

test("Task board keeps the approved lane and ticket scale", () => {
  const source = readFileSync("src/renderer/director-board.ts", "utf8");
  const css = readFileSync("src/renderer/styles.css", "utf8");
  assert.match(source, /className = "board"/);
  assert.match(source, /"Move to next"/);
  assert.match(source, /if \(ticketValue\.canStart && ticketValue\.runState === "queued"\) \{\s+foot\.append\(actionButton\("Start now"/);
  assert.match(css, /\.director-board-queue \.lane h2 \{[^}]*font-size: 17px;/);
  assert.match(css, /\.director-board-queue \.lane > p \{[^}]*font-size: 13px;/);
  assert.match(css, /\.director-board-queue \.ticket p \{[^}]*font-size: 13px;[^}]*line-height: 19\.5px;/);
  assert.match(css, /\.director-board-queue \.director-ticket-title \{[^}]*font: 600 16px\/1\.375/);
  assert.match(css, /\.director-board-queue \.director-ticket-select select \{[^}]*font-size: 12px;/);
  assert.match(css, /\.director-board-queue \.ticket-foot button \{[^}]*font-size: 12px;/);
});
