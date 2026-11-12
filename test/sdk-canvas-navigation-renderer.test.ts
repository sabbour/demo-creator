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
