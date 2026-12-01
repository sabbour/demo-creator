import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import { chromium } from "playwright-core";

type TestContext = Record<string, unknown>;
type TestFunction = (...args: unknown[]) => unknown;

async function readRenderer(): Promise<string> {
  return readFile(path.join(process.cwd(), "src", "renderer", "index.ts"), "utf8");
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
  context.actionFormDraft ??= null;
  context.reviewSavePendingEditionId ??= null;
  const declaration = findFunction(source, name);
  const javascript = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  runInNewContext(`${javascript}\nglobalThis[${JSON.stringify(name)}] = ${name};`, context);
  return context[name] as TestFunction;
}

function createStory() {
  const edition = {
    id: "edition-working",
    name: "Working edition",
    referenceIds: ["reference-1"],
    reviewState: "draft",
    description: "Private edition notes",
    story: {
      cues: [{
        id: "cue-internal",
        narration: "Working narration\nwith Unicode: café 🧭",
        actions: [
          { id: "action-internal", kind: "altTab", target: "  ", summary: "Switch window" },
          { id: "action-two", kind: "click", target: "Button", summary: "Click it" }
        ],
        componentRef: { packId: "pack-private", packVersion: "1", componentId: "component-private" }
      }]
    }
  };
  const project = {
    id: "project-working",
    name: "Working project",
    description: "Private project notes",
    references: [{ id: "reference-1", uri: "file:///private/asset.png", sha256: "private-hash" }],
    editions: [edition],
    hiddenMetadata: { token: "private-token" }
  };
  return { project, edition };
}

function createControls(editionId: string) {
  const classes = new Map<string, boolean>();
  const button = {
    dataset: { editionId },
    disabled: false,
    focusCalls: 0,
    focus() { this.focusCalls++; }
  };
  const status = {
    textContent: "",
    hidden: true,
    classList: { toggle: (name: string, value: boolean) => classes.set(name, value) }
  };
  const content = {
    querySelector(selector: string) {
      if (selector === "#copy-review-button") return button;
      if (selector === "#copy-review-status") return status;
      return null;
    }
  };
  return { button, status, content, classes };
}

test("review copy captures only the active working edition fields", async () => {
  const source = await readRenderer();
  const createPayload = loadFunction(source, "createReviewScriptPayload", {});
  const { project, edition } = createStory();
  const savedProject = { name: "Older saved name", editions: [] };
  const result = createPayload(project, edition) as unknown;
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    projectName: "Working project",
    editionName: "Working edition",
    cues: [{
      narration: "Working narration\nwith Unicode: café 🧭",
      actions: [
        { kind: "altTab", summary: "Switch window", target: "  " },
        { kind: "click", summary: "Click it", target: "Button" }
      ]
    }]
  });
  assert.doesNotMatch(JSON.stringify(result), /project-working|edition-working|cue-internal|action-internal|reference-1|Private|private-token|private-hash|file:\/\//);
  assert.notEqual(project.name, savedProject.name);
});

test("review copy freezes working edits and reports the captured save state", async () => {
  const source = await readRenderer();
  const { project, edition } = createStory();
  const { button, status, content } = createControls(edition.id);
  let resolveCopy!: (result: { kind: "formatted" | "plain" }) => void;
  const response = new Promise<{ kind: "formatted" | "plain" }>((resolve) => { resolveCopy = resolve; });
  const calls: unknown[] = [];
  const updates: number[] = [];
  const context: TestContext = {
    project,
    savedProject: { name: "Older saved name" },
    savedFingerprint: "older-fingerprint",
    view: { kind: "edition", id: edition.id },
    selectedCueId: "cue-internal",
    selectedActionId: "action-internal",
    chatCandidate: { id: "candidate" },
    chatUndoId: "undo",
    projectAutosaveState: {
      status: "error", error: "Save failed.", pending: true,
      savedAt: null, version: null, canUndo: true, canRedo: false
    },
    autosaveQueued: 1,
    reviewCopyInFlight: false,
    reviewCopyStatus: null,
    isDirty: () => true,
    isWorkspaceBusy: () => false,
    updateReviewCopyControls: () => { updates.push(1); },
    createReviewScriptPayload: loadFunction(source, "createReviewScriptPayload", {}),
    window: {
      demoCreator: {
        copyReviewScript: async (payload: unknown) => {
          calls.push(payload);
          return response;
        }
      }
    },
    content
  };
  const copy = loadFunction(source, "copyActiveScriptForReview", context);
  const projectBefore = JSON.stringify(project);
  const savedBefore = JSON.stringify(context.savedProject);
  const authoringStateBefore = JSON.stringify({
    selectedCueId: context.selectedCueId,
    selectedActionId: context.selectedActionId,
    chatCandidate: context.chatCandidate,
    chatUndoId: context.chatUndoId,
    projectAutosaveState: context.projectAutosaveState
  });

  const pending = copy(edition) as Promise<void>;
  assert.equal(context.reviewCopyInFlight, true);
  assert.equal(button.focusCalls, 0);
  assert.equal(JSON.stringify(project), projectBefore);
  assert.equal(JSON.stringify(context.savedProject), savedBefore);
  assert.equal(JSON.stringify({
    selectedCueId: context.selectedCueId,
    selectedActionId: context.selectedActionId,
    chatCandidate: context.chatCandidate,
    chatUndoId: context.chatUndoId,
    projectAutosaveState: context.projectAutosaveState
  }), authoringStateBefore);
  assert.equal(calls.length, 1);
  const captured = JSON.stringify(calls[0]);
  assert.equal(JSON.parse(captured).projectName, "Working project");

  project.name = "Later project edit";
  edition.name = "Later edition edit";
  edition.story.cues[0]!.narration = "Later narration";
  context.view = { kind: "settings" };
  resolveCopy({ kind: "formatted" });
  await pending;

  assert.equal(JSON.stringify(calls[0]), captured);
  assert.equal(context.view && (context.view as { kind: string }).kind, "settings");
  assert.equal(context.reviewCopyInFlight, false);
  assert.deepEqual(
    JSON.parse(JSON.stringify(context.reviewCopyStatus)),
    {
      projectId: "project-working",
      editionId: "edition-working",
      message: "Script copied for review. Some project edits are not saved."
    }
  );
  assert.equal(JSON.stringify({
    selectedCueId: context.selectedCueId,
    selectedActionId: context.selectedActionId,
    chatCandidate: context.chatCandidate,
    chatUndoId: context.chatUndoId,
    projectAutosaveState: context.projectAutosaveState
  }), authoringStateBefore);
  assert.equal(JSON.stringify(context.savedProject), savedBefore);
  assert.equal(updates.length, 2);
  assert.equal(button.focusCalls, 0);
});

test("review copy failure allows a retry and does not change authoring state", async () => {
  const source = await readRenderer();
  const { project, edition } = createStory();
  const { content } = createControls(edition.id);
  const before = JSON.stringify(project);
  let attempts = 0;
  const context: TestContext = {
    project,
    reviewCopyInFlight: false,
    reviewCopyStatus: null,
    projectAutosaveState: {
      status: "saved", error: null, pending: false,
      savedAt: null, version: null, canUndo: false, canRedo: false
    },
    autosaveQueued: 0,
    isDirty: () => false,
    isWorkspaceBusy: () => false,
    updateReviewCopyControls: () => {},
    createReviewScriptPayload: loadFunction(source, "createReviewScriptPayload", {}),
    window: {
      demoCreator: {
        copyReviewScript: async () => {
          attempts++;
          if (attempts === 1) throw new Error("Clipboard unavailable.");
          return { kind: "plain" };
        }
      }
    },
    content
  };
  const copy = loadFunction(source, "copyActiveScriptForReview", context);

  await copy(edition);
  assert.equal(context.reviewCopyInFlight, false);
  assert.match((context.reviewCopyStatus as { message: string }).message, /Could not copy the script\. Try again\./);
  assert.equal(JSON.stringify(project), before);
  await copy(edition);
  assert.equal(attempts, 2);
  assert.equal(context.reviewCopyInFlight, false);
  assert.equal((context.reviewCopyStatus as { message: string }).message, "Script copied as plain text for review.");
});

test("review copy records dirty, queued, pending, saving, and failed-save snapshots", async () => {
  const source = await readRenderer();
  const states = [
    { dirty: true, queued: 0, status: "saved", pending: false, note: true },
    { dirty: false, queued: 1, status: "saved", pending: false, note: true },
    { dirty: false, queued: 0, status: "saved", pending: true, note: true },
    { dirty: false, queued: 0, status: "saving", pending: false, note: true },
    { dirty: false, queued: 0, status: "error", pending: false, note: true },
    { dirty: false, queued: 0, status: "saved", pending: false, note: false }
  ] as const;

  for (const state of states) {
    const { project, edition } = createStory();
    const context: TestContext = {
      project,
      reviewCopyInFlight: false,
      reviewCopyStatus: null,
      projectAutosaveState: {
        status: state.status, error: state.status === "error" ? "Save failed." : null,
        pending: state.pending, savedAt: null, version: null, canUndo: false, canRedo: false
      },
      autosaveQueued: state.queued,
      isDirty: () => state.dirty,
      isWorkspaceBusy: () => false,
      updateReviewCopyControls: () => {},
      createReviewScriptPayload: loadFunction(source, "createReviewScriptPayload", {}),
      window: { demoCreator: { copyReviewScript: async () => ({ kind: "formatted" }) } }
    };
    const copy = loadFunction(source, "copyActiveScriptForReview", context);
    await copy(edition);
    const message = (context.reviewCopyStatus as { message: string }).message;
    assert.equal(message.includes("Some project edits are not saved."), state.note, JSON.stringify(state));
  }
});

test("review copy controls explain empty, busy, and in-flight states", async () => {
  const source = await readRenderer();
  const { project, edition } = createStory();
  const { button, status, content, classes } = createControls(edition.id);
  const context: TestContext = {
    project,
    content,
    reviewCopyInFlight: false,
    reviewCopyStatus: null,
    isWorkspaceBusy: () => false
  };
  const update = loadFunction(source, "updateReviewCopyControls", context);

  const readyCue = edition.story.cues[0]!;
  edition.story.cues.splice(0);
  update();
  assert.equal(button.disabled, true);
  assert.equal(status.textContent, "Add a cue to copy the script.");
  assert.equal(status.hidden, false);

  edition.story.cues.push(readyCue);
  context.isWorkspaceBusy = () => true;
  update();
  assert.equal(button.disabled, true);
  assert.equal(status.textContent, "Wait for the current operation to finish.");

  context.isWorkspaceBusy = () => false;
  context.reviewCopyInFlight = true;
  update();
  assert.equal(button.disabled, true);
  assert.equal(status.textContent, "Copying script…");

  context.reviewCopyInFlight = false;
  context.reviewCopyStatus = {
    projectId: project.id,
    editionId: edition.id,
    message: "Could not copy the script. Try again."
  };
  update();
  assert.equal(button.disabled, false);
  assert.equal(status.textContent, "Could not copy the script. Try again.");
  assert.equal(classes.get("copy-review-status-error"), true);
  assert.equal(button.focusCalls, 0);
});

test("the copy button exists only in the active editor heading", async () => {
  const source = await readRenderer();
  const editor = findFunction(source, "renderEdition").getText();
  const changes = findFunction(source, "renderEditionChanges").getText();
  assert.equal((editor.match(/copyButton\.id = "copy-review-button"/g) ?? []).length, 1);
  assert.match(editor, /Copy for review/);
  assert.match(editor, /aria-describedby", "copy-review-status"/);
  assert.match(editor, /aria-live", "polite"/);
  assert.doesNotMatch(changes, /copy-review-button|Copy for review/);

  const css = await readFile(path.join(process.cwd(), "src", "renderer", "styles.css"), "utf8");
  assert.match(css, /\.edition-heading-actions\s*\{[^}]*flex-wrap:\s*nowrap/s);
  assert.match(css, /@container edition \(inline-size < 460px\)[\s\S]*?\.edition-heading-actions/);
});

test("edition heading keeps the title readable and actions on one row at normal width", async () => {
  const styles = await readFile(path.join(process.cwd(), "src", "renderer", "styles.css"), "utf8");
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 300 } });
    await page.setContent(`<!doctype html><style>${styles}
      body { margin: 0; font: 14px/20px "Segoe UI", sans-serif; }
      .edition-document { width: 640px; padding: 24px; box-sizing: border-box; }
      input, button { box-sizing: border-box; font: inherit; min-height: 32px; }
    </style>
      <div class="edition-document" style="container-name: edition; container-type: inline-size">
        <div class="page-heading edition-heading">
          <div><input class="edition-title-input" value="Default edition with a full title"></div>
          <div class="edition-heading-actions">
            <span class="edition-story-count">3 cues · 4 actions</span>
            <button class="button button-primary">Mark reviewed</button>
            <button class="button button-quiet">Copy for review</button>
            <span class="state-badge draft">Draft</span>
            <button class="document-menu-trigger">...</button>
          </div>
        </div>
      </div>`);
    const geometry = await page.evaluate(() => {
      const heading = document.querySelector<HTMLElement>(".edition-heading")!;
      const title = heading.querySelector<HTMLInputElement>(".edition-title-input")!;
      const actions = heading.querySelector<HTMLElement>(".edition-heading-actions")!;
      const titleRect = title.getBoundingClientRect();
      const actionRects = Array.from(actions.children).map((child) =>
        (child as HTMLElement).getBoundingClientRect());
      return {
        titleWidth: titleRect.width,
        titleOverflows: title.scrollWidth > title.clientWidth,
        actionsSameRow: actionRects.every((rect) =>
          Math.abs((rect.top + rect.height / 2) -
            (actionRects[0]!.top + actionRects[0]!.height / 2)) < 4),
        actionsBelowTitle: actions.getBoundingClientRect().top >= titleRect.bottom,
        headingOverflow: heading.scrollWidth > heading.clientWidth,
      };
    });
    assert.ok(geometry.titleWidth >= 200);
    assert.equal(geometry.titleOverflows, false);
    assert.equal(geometry.actionsSameRow, true, JSON.stringify(geometry));
    assert.equal(geometry.actionsBelowTitle, true, JSON.stringify(geometry));
    assert.equal(geometry.headingOverflow, false);
  } finally {
    await browser.close();
  }
});
