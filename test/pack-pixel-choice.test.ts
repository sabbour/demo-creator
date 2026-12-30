import assert from "node:assert/strict";
import test from "node:test";
import { componentFidelityInputKey, componentPackCoverage } from "../src/shared/pack-component-coverage.js";
import { packFidelityPolicyV1, packVisualFidelityOutcomeV1 } from "../src/shared/pack-usability.js";
import { advanceFidelityRepair } from "../src/main/pack-creator-workspace.js";
import { componentPackEditorFixture } from "./component-pack-editor-fixture.js";

const visual = {
  strictVisual: true,
  evidenceMissing: false,
  differingPixelRatio: 0.05,
  dimensionDelta: { width: 0, height: 0 },
  hasBlockingFailure: false,
};

test("Pack visual policy defaults to strict and passes inclusive boundaries", () => {
  assert.deepEqual(packFidelityPolicyV1(), {
    policyVersion: "1.0.0",
    strictVisual: true,
    maxDifferingPixelRatio: 0.05,
    maxPositionOrSizeDeltaCssPixels: 4,
  });
  assert.equal(packVisualFidelityOutcomeV1(visual), "matched");
  assert.equal(packVisualFidelityOutcomeV1({ ...visual, differingPixelRatio: 0.050001 }),
    "differences-found");
  assert.equal(packVisualFidelityOutcomeV1({
    ...visual, strictVisual: false, differingPixelRatio: 0.050001,
  }), "warning");
});

test("a visual warning never overrides missing evidence or a separate blocker", () => {
  const warning = { ...visual, strictVisual: false, differingPixelRatio: 0.1 };
  assert.equal(packVisualFidelityOutcomeV1({ ...warning, hasBlockingFailure: true }),
    "differences-found");
  assert.equal(packVisualFidelityOutcomeV1({ ...warning, evidenceMissing: true }),
    "evidence-missing");
  assert.equal(packVisualFidelityOutcomeV1({ ...warning, differingPixelRatio: null }),
    "evidence-missing");
  assert.equal(packVisualFidelityOutcomeV1({
    ...warning, dimensionDelta: { width: 4, height: 0 },
  }), "evidence-missing");
  assert.equal(packVisualFidelityOutcomeV1({
    ...warning, dimensionDelta: { width: null, height: null },
  }), "evidence-missing");
  assert.equal(packVisualFidelityOutcomeV1({
    ...warning, hasPositionOrSizeDifference: true,
  }), "warning");
  assert.equal(packVisualFidelityOutcomeV1({
    ...warning, strictVisual: true, hasPositionOrSizeDifference: true,
  }), "differences-found");
});

test("warnings remain distinct from blockers and the policy belongs to the individual Pack", () => {
  const snapshot = componentPackEditorFixture();
  const result = snapshot.fidelity![0]!;
  const item = {
    componentId: result.componentId,
    evidenceId: result.evidenceId,
    profileId: result.profileId,
    stateId: result.stateId,
  };
  const strictKey = componentFidelityInputKey(snapshot, item);
  snapshot.strictVisual = false;
  const warning = { ...result, status: "warning" as const, differingPixelRatio: 0.1 };
  snapshot.fidelity = [warning];
  snapshot.patternFidelity = [];
  warning.inputKey = componentFidelityInputKey(snapshot, item);
  assert.equal(warning.inputKey, strictKey);
  const coverage = componentPackCoverage(snapshot);
  assert.deepEqual(coverage.fidelityWarnings, [warning]);
  assert.ok(!coverage.residualGaps.some((gap) => gap.startsWith("Resource group picker:")));
  assert.ok(!coverage.gaps.some((gap) => gap.itemId.startsWith("fidelity-mismatch") &&
    gap.missing.startsWith("Resource group picker:")));
  assert.equal(componentFidelityInputKey({ ...snapshot, workspaceId: "another-pack" }, item),
    warning.inputKey);
  const strict = componentPackEditorFixture();
  assert.equal(strict.strictVisual, undefined);
  assert.equal(componentFidelityInputKey(strict, item), strictKey);
});

test("a warning does not start or consume a repair attempt", () => {
  const warning = advanceFidelityRepair(undefined, "turn-1", false, true);
  assert.equal(warning.entry.failures, 0);
  assert.equal(warning.note.nextStep, "None.");
  const failure = advanceFidelityRepair(warning.entry, "turn-1", false);
  const afterFailure = advanceFidelityRepair(failure.entry, "turn-1", false, true);
  assert.equal(afterFailure.entry.attemptsThisTurn, 0);
  assert.equal(afterFailure.note.nextStep, "None.");
  assert.equal(afterFailure.note.repaired, false);
});
