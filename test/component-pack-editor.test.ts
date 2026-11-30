import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  dependencyDisplay,
  evidencePreviewKind,
  coverageCompletion,
  coverageNextAction,
  coverageReadyStatus,
} from "../src/renderer/component-pack-editor/editor.js";
import {
  componentPackCoverageGroups,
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
  assert.deepEqual(model.dependencies, []);
});

test("Component Pack editor exposes dependency pins in the Dependencies view", () => {
  const fixture = structuredClone(componentPackEditorFixture());
  fixture.candidate!.output.dependencies = [{
    packId: "azure-icons", version: "1.0.0", contentHash: "b".repeat(64),
  }];
  const model = componentPackEditorModel(fixture);
  assert.equal(model.dependencies.length, 1);
  assert.equal(model.dependencies[0]!.packId, "azure-icons");
  const display = dependencyDisplay(model.dependencies[0]!, [{
    packId: "azure-icons",
    version: "1.0.0",
    contentHash: "b".repeat(64),
    name: "Azure Icons",
    iconCount: 120,
  }]);
  assert.equal(display.label, "Azure Icons · 1.0.0");
  assert.match(display.detail, /Pack ID azure-icons/u);
  assert.match(display.detail, /b{64}/u);
  assert.equal(dependencyDisplay(model.dependencies[0]!, []).label,
    "Pinned Pack version not found");
});

test("Component Pack evidence previews only render approved MIME shapes", () => {
  assert.equal(evidencePreviewKind("image/png"), "image");
  assert.equal(evidencePreviewKind("image/svg+xml"), "unsupported");
  assert.equal(evidencePreviewKind("text/html"), "text");
  assert.equal(evidencePreviewKind("application/json"), "text");
  assert.equal(evidencePreviewKind("application/pdf"), "unsupported");
});

test("Component Pack editor keeps comparison failures below the pixel limit", () => {
  const model = componentPackEditorModel(componentPackEditorFixture());
  const pattern = [...model.patternResults.values()]
    .find((item) => item.status === "differences-found")!;
  assert.equal(pattern.differingPixelRatio! < pattern.threshold, true);
  assert.equal(pattern.structureDifferences.length, 1);
});

test("Component Pack editor lists planned components that the draft does not contain yet", () => {
  const fixture = componentPackEditorFixture();
  const savedId = fixture.candidate!.output.components[0]!.componentId;
  const plan = (componentId: string) => ({
    componentId,
    states: {
      default: { status: "capture" as const, stateId: "default" },
      disabled: { status: "not-applicable" as const, reason: "No disabled state.", evidenceIds: [] },
    },
  });
  const coveragePlan = { schemaVersion: 1 as const, pages: {}, components: [plan("planned-widget"), plan(savedId)] };
  const empty = {
    ...fixture,
    candidate: { ...fixture.candidate!, output: { ...fixture.candidate!.output, components: [] } },
    coveragePlan,
  };
  const model = componentPackEditorModel(empty);
  assert.deepEqual(model.plannedComponents.map((item) => item.componentId), ["planned-widget", savedId]);
  assert.equal(model.plannedComponents[0]!.states.get("default"), "capture");
  assert.equal(model.plannedComponents[0]!.states.get("disabled"), "not-applicable");
  assert.equal(createComponentPackEditorState(empty).componentId, "planned-widget");
  assert.deepEqual(componentPackEditorModel({ ...fixture, coveragePlan }).plannedComponents
    .map((item) => item.componentId), ["planned-widget"], "a saved component is not listed as planned");
});

test("Component Pack editor actions and views are present without inline site markup", async () => {
  const source = await readFile("src/renderer/component-pack-editor/editor.ts", "utf8");
  for (const view of ["Overview", "Design values", "Components", "Pages and forms", "Coverage"]) {
    assert.match(source, new RegExp(view, "u"));
  }
  assert.match(source, /Dependencies/u);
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
  assert.match(source, /Sources and evidence/u);
  assert.match(source, /text\.textContent = new TextDecoder/u);
  assert.doesNotMatch(source, /host\.innerHTML|preview\.innerHTML/u);
  assert.doesNotMatch(source, /"References", "references"/u);
  assert.doesNotMatch(source, /component-pack-component-tabs/u);
  assert.doesNotMatch(source, /\["references", "References"\]/u);
  assert.match(source, /openSources\(state, options, render\)/u);
});

test("Component Pack coverage action follows the remaining work", () => {
  const fixture = componentPackEditorFixture();
  const model = componentPackEditorModel(fixture);
  const completion = coverageCompletion(model.coverage);
  assert.ok(completion.covered >= 0);
  assert.ok(completion.total >= completion.covered);
  assert.equal(coverageNextAction({
    ...model.coverage,
    blockers: [],
    fidelityMissing: [],
    residualGaps: [],
  }), "Build the Pack preview.");
  assert.equal(coverageNextAction({
    ...model.coverage,
    blockers: [],
    fidelityMissing: [],
    residualGaps: [],
  }, true), "Review the completed Pack.");
  assert.equal(coverageNextAction({
    ...model.coverage,
    blockers: [],
    fidelityMissing: [],
    residualGaps: ["Button: the page differs from the reviewed screenshot"],
  }), "Review the remaining differences after comparison.");
  assert.equal(coverageNextAction({
    ...model.coverage,
    blockers: ["Button: capture the default state."],
    fidelityMissing: [],
    residualGaps: ["Button: the page differs from the reviewed screenshot"],
  }), "Open an incomplete group and resolve the remaining evidence gaps.");
});

test("Component Pack coverage distinguishes residual-only differences", () => {
  const coverage = componentPackEditorModel(componentPackEditorFixture()).coverage;
  const residualOnly = {
    ...coverage,
    blockers: [],
    fidelityMissing: [],
    residualGaps: ["Button: original and rebuild differ."],
  };

  assert.equal(
    coverageNextAction(residualOnly, true),
    "Review the remaining differences after comparison.",
  );
  assert.equal(
    residualOnly.blockers.length + residualOnly.fidelityMissing.length,
    0,
  );
  assert.equal(coverageReadyStatus(residualOnly, true), null);
  assert.equal(coverageReadyStatus({
    ...residualOnly,
    residualGaps: [],
  }, true), "The Pack preview is ready.");
});

test("Component Pack coverage groups missing work and uses display names", () => {
  const fixture = componentPackEditorFixture();
  fixture.coveragePlan!.components = fixture.coveragePlan!.components.slice(0, 2);
  const coverage = componentPackEditorModel(fixture).coverage;
  const groups = componentPackCoverageGroups(coverage);
  const pageGroup = groups.find((group) => group.title === "Page types")!;
  const stateGroup = groups.find((group) => group.title === "Component states")!;

  assert.match(pageGroup.summary, /^\d+ of 10 page types have enough examples$/u);
  assert.ok(pageGroup.missing.some((gap) => gap.includes("plan two examples")));
  assert.ok(stateGroup.summary.includes("of 12 components"));
  assert.ok(stateGroup.missing.some((gap) => gap.startsWith("Validation message:")));
  assert.ok(!stateGroup.missing.some((gap) => gap.startsWith("validation-message:")));
});

test("Component Pack coverage uses plain labels and one action prompt per group", () => {
  const model = componentPackEditorModel(componentPackEditorFixture());
  const groups = componentPackCoverageGroups(model.coverage);

  for (const group of groups) {
    assert.doesNotMatch(group.missing.join("\n"), /state matrix|distinct reviewed|measured value/u);
    assert.ok(group.prompt.length > 0);
  }
  assert.equal(groups.length, 4);
});
