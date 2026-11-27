import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  componentPackEditorModel,
  createComponentPackEditorState,
} from "../src/renderer/component-pack-editor/model.js";
import { componentPackEditorFixture } from "./component-pack-editor-fixture.js";

test("Component Pack editor model opens Overview and exposes the ten-state grid", () => {
  const snapshot = componentPackEditorFixture();
  const state = createComponentPackEditorState(snapshot);
  const model = componentPackEditorModel(snapshot);
  assert.equal(state.view, "overview");
  assert.equal(model.components.length, 12);
  assert.equal(model.components[0]?.supportedStates.length, 10);
  assert.equal(model.patterns.length, 5);
  assert.equal(model.values["color-brand"]?.[0]?.value, "#006CBE");
  assert.equal(model.sampleValue, true);
});

test("Component Pack editor keeps comparison failures below the pixel limit", () => {
  const model = componentPackEditorModel(componentPackEditorFixture());
  const pattern = [...model.patternResults.values()]
    .find((item) => item.status === "differences-found")!;
  assert.equal(pattern.differingPixelRatio! < pattern.threshold, true);
  assert.equal(pattern.structureDifferences.length, 1);
});

test("Component Pack editor actions and views are present without inline site markup", async () => {
  const source = await readFile("src/renderer/component-pack-editor/editor.ts", "utf8");
  for (const view of ["Overview", "Design values", "Components", "Pages and forms", "Coverage"]) {
    assert.match(source, new RegExp(view, "u"));
  }
  assert.match(source, /Ask to recapture/u);
  assert.match(source, /Original capture/u);
  assert.match(source, /Pack rebuild/u);
  assert.match(source, /Regions/u);
  assert.match(source, /Pixel overlay/u);
  assert.match(source, /Sample value/u);
  assert.match(source, /component-pack-state-preview/u);
  assert.match(source, /mountIsolatedPreview/u);
  assert.match(source, /loadArtifact/u);
  assert.doesNotMatch(source, /insertAdjacentHTML|innerHTML/u);
});
