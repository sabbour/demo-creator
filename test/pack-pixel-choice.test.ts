import assert from "node:assert/strict";
import test from "node:test";
import { componentFidelityInputKey, componentPackCoverage } from "../src/shared/pack-component-coverage.js";
import {
  packComponentFullyMaskedEvidenceV1,
  packComponentTextOnlyEvidenceV1,
  packFidelityPolicyV1,
  packFullyMaskedComparisonReasonV1,
  packFullyMaskedComparisonRecoveryV1,
  packVisualFidelityOutcomeV1,
} from "../src/shared/pack-usability.js";
import {
  advanceFidelityRepair,
  componentPackRemainingGaps,
  fidelityRepairAttemptsPerTurn,
} from "../src/main/pack-creator-workspace.js";
import {
  componentPackCaptureHistoryFixture,
  componentPackEditorFixture,
} from "./component-pack-editor-fixture.js";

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

test("a null pixel score only passes with complete checked text covering unmasked pixels", () => {
  const textOnly = {
    differingPixelRatio: null, comparedPixels: 0, differingPixels: 0, maskedPixelRatio: 0,
    unmaskedShare: 1, textExcludedPixels: 400, textCoversUnmaskedPixels: true, textDifferences: [],
  };
  const outcome = (input = textOnly) => packVisualFidelityOutcomeV1({
    ...visual, differingPixelRatio: input.differingPixelRatio,
    textOnlyEvidence: packComponentTextOnlyEvidenceV1(input),
  });
  assert.equal(outcome(), "matched");
  assert.equal(outcome({ ...textOnly, textCoversUnmaskedPixels: false }), "evidence-missing");
  assert.equal(outcome({ ...textOnly, unmaskedShare: 0 }), "evidence-missing");
  assert.equal(outcome({ ...textOnly, maskedPixelRatio: 1 }), "evidence-missing");
  assert.equal(outcome({ ...textOnly, textExcludedPixels: 0 }), "evidence-missing");
  assert.equal(outcome({ ...textOnly, comparedPixels: 1 }), "evidence-missing");
  assert.equal(outcome({ ...textOnly, differingPixels: 1 }), "evidence-missing");
  assert.equal(packComponentTextOnlyEvidenceV1({ ...textOnly, textDifferences: undefined }), false);
  assert.equal(packVisualFidelityOutcomeV1({ ...visual, differingPixelRatio: null, textOnlyEvidence: true,
    hasBlockingFailure: true }), "differences-found");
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

test("legacy failed comparisons derive safe numeric gaps without inventing locations", () => {
  const snapshot = componentPackEditorFixture();
  const result = snapshot.fidelity![0]!;
  const component = snapshot.candidate!.output.components[0]!;
  snapshot.candidate!.output.components = [component];
  snapshot.coveragePlan!.components = snapshot.coveragePlan!.components.filter((item) =>
    item.componentId === component.componentId);
  const patterns = snapshot.candidate!.output.files.find((file) => file.path === "design/patterns.json")!;
  patterns.content = JSON.stringify({ schemaVersion: 1, patterns: [] });
  const item = {
    componentId: result.componentId,
    evidenceId: result.evidenceId,
    profileId: result.profileId,
    stateId: result.stateId,
  };
  const receipt = snapshot.selectedEvidence.find((entry) => entry.evidenceId === result.evidenceId)!;
  receipt.captureGeometry = {
    cssWidth: 1440, cssHeight: 900, pixelRatio: 1,
    crop: { x: 0, y: 0, width: 100, height: 100 },
  };
  if (receipt.provenance?.kind === "synthetic-browser-fixture" &&
      receipt.provenance.captureContext) {
    receipt.provenance.captureContext.targetId = component.componentId;
  }
  snapshot.fidelity = [{
    ...result,
    status: "differences-found",
    threshold: 0.05,
    differingPixelRatio: 0.08,
    differingPixels: 80,
    comparedPixels: 1000,
    reason: "The source and isolated preview differ beyond the 5% pixel limit.",
    textDifferences: [],
  }];
  snapshot.fidelity[0]!.inputKey = componentFidelityInputKey(snapshot, item);
  const gap = componentPackCoverage(snapshot).residualGaps.find((item) =>
    item.includes(`(${result.profileId}, ${result.stateId})`)) ?? "";
  assert.match(gap, new RegExp(`\\(${result.profileId}, ${result.stateId}\\) Pixel details:`, "u"));
  assert.match(gap, /80 of 1000 counted pixels differ \(8%, threshold 5%\)/u);
  assert.ok(!gap.includes("Largest differing image-pixel areas"));
  snapshot.fidelity[0]!.reason = "Pixel details: 80 of 1000 counted pixels differ (8%, threshold 5%). " +
    "Largest differing image-pixel areas: x=16, y=0, width=48, height=16, differingPixels=70.";
  assert.ok(componentPackCoverage(snapshot).residualGaps.some((item) =>
    item.includes("x=16, y=0, width=48, height=16, differingPixels=70")));
  snapshot.fidelity[0]!.reason = `Private text sentinel. ${snapshot.fidelity[0]!.reason}`;
  assert.ok(componentPackCoverage(snapshot).residualGaps.some((item) => item.includes("Private text sentinel")));
  const modelGaps = componentPackRemainingGaps(snapshot);
  assert.ok(modelGaps.some((item) => item.includes("80 of 1000 counted pixels differ")));
  assert.ok(modelGaps.some((item) => item.includes("x=16, y=0")));
  assert.ok(!JSON.stringify(modelGaps).includes("Private text sentinel"));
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

test("fully masked comparisons keep safe model and action guidance for components and pages", () => {
  const snapshot = componentPackCaptureHistoryFixture();
  const componentResult = snapshot.fidelity![0]!;
  const component = snapshot.candidate!.output.components.find((item) =>
    item.componentId === componentResult.componentId)!;
  snapshot.coveragePlan!.components.find((item) =>
    item.componentId === component.componentId)!.states["focus-visible"] = {
    status: "blocked",
    evidenceIds: [componentResult.evidenceId],
    reason: "The state is unavailable in the reviewed evidence.",
  };
  Object.assign(componentResult, {
    status: "evidence-missing",
    differingPixelRatio: null,
    differingPixels: 0,
    comparedPixels: 0,
    maskedPixelRatio: 1,
    unmaskedShare: 0,
    reason: `Private source sentinel. ${packFullyMaskedComparisonReasonV1}`,
  });
  componentResult.inputKey = componentFidelityInputKey(snapshot, componentResult);

  const componentCoverage = componentPackCoverage(snapshot);
  const blockedStateAction = componentCoverage.gaps.find((item) =>
    item.missing === `${component.name}: The state is unavailable in the reviewed evidence.`);
  assert.equal(
    blockedStateAction?.suggestedNextAction,
    "Repair the mismatch, then run a preview comparison again.",
  );
  const componentAction = componentCoverage.gaps.find((item) =>
    item.missing.startsWith(`${component.name}: (${componentResult.profileId}, ${componentResult.stateId})`));
  assert.equal(componentAction?.suggestedNextAction, packFullyMaskedComparisonRecoveryV1);
  const componentModelGaps = componentPackRemainingGaps(snapshot);
  const componentModelGap = componentModelGaps.find((gap) =>
    gap.startsWith(`${component.name}: (${componentResult.profileId}, ${componentResult.stateId})`));
  assert.match(componentModelGap ?? "", /Masks cover the whole capture/u);
  assert.ok(!componentModelGap?.includes("Private source sentinel"));

  const patternResult = snapshot.patternFidelity![0]!;
  Object.assign(patternResult, {
    status: "evidence-missing",
    differingPixelRatio: null,
    reason: packFullyMaskedComparisonReasonV1,
  });
  patternResult.inputKey = componentFidelityInputKey(snapshot, patternResult);
  const patternFile = snapshot.candidate!.output.files.find((item) =>
    item.path === "design/patterns.json")!;
  const patterns = JSON.parse(patternFile.content) as {
    patterns: Array<{ patternId: string; name: string }>;
  };
  const pattern = patterns.patterns.find((item) => item.patternId === patternResult.patternId)!;
  const patternCoverage = componentPackCoverage(snapshot);
  const patternAction = patternCoverage.gaps.find((item) =>
    item.missing.startsWith(`${pattern.name}: (${patternResult.profileId}, ${patternResult.stateId})`));
  assert.equal(patternAction?.suggestedNextAction, packFullyMaskedComparisonRecoveryV1);
  assert.ok(componentPackRemainingGaps(snapshot).some((gap) =>
    gap === `${pattern.name}: (${patternResult.profileId}, ${patternResult.stateId}) ` +
      packFullyMaskedComparisonReasonV1));
});

test("full-mask detection and repair guidance preserve the other comparison cases", () => {
  const fullMask = {
    status: "evidence-missing" as const,
    differingPixelRatio: null,
    differingPixels: 0,
    comparedPixels: 0,
    maskedPixelRatio: 1,
    unmaskedShare: 0,
  };
  assert.equal(packComponentFullyMaskedEvidenceV1(fullMask), true);
  assert.equal(packComponentFullyMaskedEvidenceV1({ ...fullMask, maskedPixelRatio: 0.5 }), true);
  assert.equal(packComponentFullyMaskedEvidenceV1({ ...fullMask, unmaskedShare: 0.5 }), false);
  assert.equal(packComponentFullyMaskedEvidenceV1({ ...fullMask, maskedPixelRatio: null }), false);
  assert.equal(packComponentFullyMaskedEvidenceV1({ ...fullMask, comparedPixels: 1 }), false);
  const blocked = advanceFidelityRepair(
    undefined, "turn-1", false, false, packFullyMaskedComparisonRecoveryV1,
  );
  assert.equal(blocked.entry.failures, 1);
  assert.equal(blocked.entry.attemptsThisTurn, 0);
  assert.equal(blocked.note.attemptsLeft, fidelityRepairAttemptsPerTurn);
  assert.equal(blocked.note.nextStep, packFullyMaskedComparisonRecoveryV1);
});
