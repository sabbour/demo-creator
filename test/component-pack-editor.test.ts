import assert from "node:assert/strict";
import { mkdir, readFile, rm } from "node:fs/promises";
import test from "node:test";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import {
  componentPackComparisonTarget,
  dependencyDisplay,
  evidencePreviewKind,
  coverageCompletion,
  coverageNextAction,
  coverageReadyStatus,
} from "../src/renderer/component-pack-editor/editor.js";
import {
  componentResultStatus,
  componentPackCoverageGroups,
  componentPackEditorModel,
  createComponentPackEditorState,
  patternResultStatus,
} from "../src/renderer/component-pack-editor/model.js";
import { componentPackCaptureHistoryFixture, componentPackEditorFixture } from "./component-pack-editor-fixture.js";
import { componentPackCoverage } from "../src/shared/pack-component-coverage.js";
import { packCoveragePlanSchemaV1 } from "../src/shared/pack-creator.js";
import { packPatternsSchemaV1 } from "../src/shared/packs.js";
import { makeTestDirectory } from "./helpers.js";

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

test("required page coverage is screen-first and keeps legacy thresholds", () => {
  const snapshot = componentPackEditorFixture();
  const patternsFile = snapshot.candidate!.output.files.find((item) =>
    item.path === "design/patterns.json")!;
  const patterns = packPatternsSchemaV1.parse(JSON.parse(patternsFile.content));
  const first = patterns.patterns.find((item) => item.patternId === "storage-accounts")!;
  snapshot.candidate!.output.components = snapshot.candidate!.output.components.filter(
    (component) => first.componentIds.includes(component.componentId));
  snapshot.coveragePlan!.components = snapshot.coveragePlan!.components.filter(
    (component) => first.componentIds.includes(component.componentId));
  const second = structuredClone(first);
  second.patternId = "storage-accounts-detail";
  second.name = "Storage accounts detail";
  second.evidence = second.evidence.map((example, index) => ({
    ...example,
    evidenceId: `evidence-required-second-${index}`,
  }));
  patterns.patterns = [first, second];
  patternsFile.content = JSON.stringify(patterns);
  const secondEvidence = second.evidence.map((example, index) => {
    const profile = snapshot.brief.requestedCompatibility.renderProfiles.find(
      (item) => item.profileId === example.profileId)!;
    const receipt = structuredClone(snapshot.selectedEvidence.find(
      (item) => item.evidenceId === "evidence-pattern-storage-accounts-desktop")!);
    receipt.evidenceId = example.evidenceId;
    receipt.filePath = `evidence/${receipt.evidenceId}.png`;
    receipt.sha256 = index === 0 ? "b".repeat(64) : "c".repeat(64);
    receipt.renderProfile = profile;
    receipt.captureGeometry = {
      cssWidth: profile.width,
      cssHeight: profile.height,
      pixelRatio: profile.dpr,
      crop: null,
    };
    assert.notEqual(receipt.provenance!.kind, "accepted-pack");
    if (receipt.provenance!.kind !== "accepted-pack") {
      receipt.provenance!.captureContext!.targetId = second.patternId;
      receipt.provenance!.captureContext!.profileId = profile.profileId;
      receipt.provenance!.captureContext!.stateId = "default";
    }
    return receipt;
  });
  snapshot.selectedEvidence.push(...secondEvidence);
  snapshot.candidate!.output.selectedEvidenceIds.push(
    ...secondEvidence.map((item: typeof snapshot.selectedEvidence[number]) => item.evidenceId));
  for (const receipt of snapshot.selectedEvidence.filter((item: typeof snapshot.selectedEvidence[number]) =>
    item.evidenceId.startsWith("evidence-pattern-storage-accounts-"))) {
    const profile = receipt.renderProfile!;
    receipt.captureGeometry = {
      cssWidth: profile.width,
      cssHeight: profile.height,
      pixelRatio: profile.dpr,
      crop: null,
    };
    receipt.sha256 = profile.profileId === "desktop" ? "a".repeat(64) : "d".repeat(64);
    assert.notEqual(receipt.provenance!.kind, "accepted-pack");
    if (receipt.provenance!.kind !== "accepted-pack") {
      receipt.provenance!.captureContext!.targetId = first.patternId;
    }
  }
  snapshot.coveragePlan!.pages = {
    "list-browse": {
      status: "planned",
      patternIds: [first.patternId, second.patternId],
      requiredPatternIds: [first.patternId, second.patternId],
    },
  };
  const parsed = packCoveragePlanSchemaV1.parse(snapshot.coveragePlan!);
  assert.deepEqual(parsed.pages["list-browse"], snapshot.coveragePlan!.pages["list-browse"]);
  assert.throws(() => packCoveragePlanSchemaV1.parse({
    ...snapshot.coveragePlan,
    pages: {
      "list-browse": {
        status: "planned", patternIds: [first.patternId], requiredPatternIds: [second.patternId],
      },
    },
  }), /listed in patternIds/u);

  const page = () => componentPackCoverage(snapshot).pages.find(
    (item) => item.itemId === "list-browse")!;
  assert.deepEqual([page().count, page().target], [2, 2]);
  const duplicate = snapshot.selectedEvidence.find(
    (item) => item.evidenceId === secondEvidence[0]!.evidenceId)!;
  duplicate.sha256 = snapshot.selectedEvidence.find(
    (item) => item.evidenceId === "evidence-pattern-storage-accounts-desktop")!.sha256;
  const alternate = secondEvidence[1]!;
  alternate.captureGeometry!.crop = { x: 1, y: 1, width: 10, height: 10 };
  const otherFirstReceipt = snapshot.selectedEvidence.find(
    (item) => item.evidenceId.startsWith("evidence-pattern-storage-accounts-") &&
      item.evidenceId !== "evidence-pattern-storage-accounts-desktop")!;
  const otherFirstHash = otherFirstReceipt.sha256;
  otherFirstReceipt.sha256 = duplicate.sha256;
  assert.equal(page().count, 1);
  assert.match(componentPackCoverage(snapshot).gaps.find((gap) =>
    gap.missing.includes(second.patternId))?.suggestedNextAction ?? "", /Capture required pattern ID/u);
  alternate.captureGeometry!.crop = null;
  otherFirstReceipt.sha256 = otherFirstHash;
  duplicate.sha256 = "b".repeat(64);
  duplicate.captureGeometry!.crop = { x: 1, y: 1, width: 10, height: 10 };
  assert.deepEqual([page().count, page().target], [2, 2],
    "the second required screen still has another exact layout");
  assert.ok(componentPackCoverage(snapshot).fidelityMissing.some((gap) =>
    gap.includes("Storage accounts detail: link a reviewed full-viewport screenshot")),
    "a valid example on another profile cannot waive the cropped case");
  snapshot.coveragePlan!.components[0]!.states.invalid = { status: "capture", stateId: "requested-invalid" };
  assert.match(componentPackCoverage(snapshot).blockers.join("\n"), /invalid/u);
  assert.notEqual(duplicate.provenance!.kind, "accepted-pack");
  if (duplicate.provenance!.kind !== "accepted-pack") {
    duplicate.provenance!.captureContext!.targetId = "another-screen";
  }
  secondEvidence[1]!.captureGeometry!.crop = { x: 1, y: 1, width: 10, height: 10 };
  assert.equal(page().count, 1);
  assert.match(page().gap ?? "", /storage-accounts-detail/u);

  snapshot.coveragePlan!.pages = {
    "list-browse": {
      status: "planned", patternIds: [first.patternId, second.patternId],
    },
  };
  assert.deepEqual([page().count, page().target], [1, 1],
    "legacy multiple IDs retain the one-example threshold");
});

test("required screen retry handles a previous whole-screen capture before a candidate exists", () => {
  const snapshot = componentPackEditorFixture();
  const attempt = snapshot.selectedEvidence.find(
    (item) => item.evidenceId === "evidence-pattern-storage-accounts-desktop")!;
  const profile = snapshot.brief.requestedCompatibility.renderProfiles[0]!;
  attempt.groupId = "capture-home";
  attempt.sourceId = "portal";
  attempt.captureGeometry = {
    cssWidth: profile.width,
    cssHeight: profile.height,
    pixelRatio: profile.dpr,
    crop: null,
  };
  attempt.provenance = {
    kind: "public-web",
    url: "https://portal.azure.com",
    workspaceId: snapshot.workspaceId,
    workspaceRevision: snapshot.revision,
    workspaceGeneration: 1,
    browserId: "00000000-0000-4000-0000-000000000000",
    browserOwnerGeneration: 1,
    navigationGeneration: 1,
    captureContext: {
      referenceId: "portal",
      surfaceId: "home",
      targetId: "portal-home",
      profileId: profile.profileId,
      stateDescription: "Portal Home",
      stateId: "default",
    },
  };
  snapshot.selectedEvidence = [attempt];
  snapshot.brief.sourceIds = ["portal"];
  snapshot.brief.surfaces = [{ surfaceId: "home", description: "Portal Home" }];
  snapshot.coveragePlan = {
    schemaVersion: 1,
    pages: {
      "list-browse": {
        status: "planned",
        patternIds: ["portal-home"],
        requiredPatternIds: ["portal-home"],
      },
    },
    components: [],
  };
  snapshot.captureSession = {
    sessionId: "session-home",
    origin: "https://portal.azure.com",
    frozen: false,
    digest: null,
    tuples: [{
      groupId: "capture-home",
      documentUrl: "https://portal.azure.com/",
      documentHash: null,
      resources: [],
      reason: "document-body-missing",
    }],
  };
  snapshot.candidate = null;

  const gap = componentPackCoverage(snapshot).gaps.find(
    (item) => item.missing.includes("portal-home"))!;
  assert.match(gap.suggestedNextAction,
    /Use pack_capture_evidence once after a new approved page load.*targetId portal-home.*Capture the full viewport\./u);
});

test("Component Pack history keeps 37 decisions and minimum coverage distinct", () => {
  const snapshot = componentPackCaptureHistoryFixture();
  const model = componentPackEditorModel(snapshot);
  assert.equal(snapshot.selectedEvidence.length, 37);
  assert.deepEqual(["auto-masked", "reviewed", "rejected"].map((review) =>
    snapshot.selectedEvidence.filter((item) => item.review === review).length), [20, 14, 3]);
  assert.deepEqual(model.coverage.blockers, []);
  assert.deepEqual(model.coverage.fidelityMissing, []);
  assert.deepEqual(model.coverage.residualGaps, []);
  assert.equal(model.components.length, 8);
  assert.equal(model.coverage.design.filter((item) => item.count).length, 7);
});

test("Component Pack editor model caches snapshots and pre-indexes fidelity status", () => {
  const snapshot = componentPackEditorFixture();
  const model = componentPackEditorModel(snapshot);
  assert.equal(componentPackEditorModel(snapshot), model);

  const componentId = snapshot.fidelity![0]!.componentId;
  const componentResults = snapshot.fidelity!.filter((item) => item.componentId === componentId);
  const expectedComponentStatus = componentResults.some((item) => item.status === "differences-found")
    ? "differences-found"
    : componentResults.some((item) => item.status === "evidence-missing")
      ? "evidence-missing"
      : "matched";
  assert.equal(componentResultStatus(model, componentId), expectedComponentStatus);
  assert.equal(model.componentResultStatuses.get(componentId), expectedComponentStatus);

  const patternId = snapshot.patternFidelity![0]!.patternId;
  const patternResults = snapshot.patternFidelity!.filter((item) => item.patternId === patternId);
  const expectedPatternStatus = patternResults.some((item) => item.status === "differences-found")
    ? "differences-found"
    : patternResults.some((item) => item.status === "evidence-missing")
      ? "evidence-missing"
      : "matched";
  assert.equal(patternResultStatus(model, patternId), expectedPatternStatus);
  assert.equal(model.patternResultStatuses.get(patternId), expectedPatternStatus);
  assert.equal(componentResultStatus(model, "missing-component"), "evidence-missing");
  assert.equal(patternResultStatus(model, "missing-pattern"), "evidence-missing");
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

test("Component Pack comparison navigation resolves component and pattern cases by profile and state", () => {
  const snapshot = componentPackEditorFixture();
  const model = componentPackEditorModel(snapshot);
  const component = model.components[0]!;
  const componentResult = snapshot.fidelity!.find((item) =>
    item.componentId === component.componentId && item.status === "differences-found")!;
  snapshot.fidelity!.unshift({ ...componentResult, profileId: "first-profile", stateId: "first-state" });
  assert.deepEqual(componentPackComparisonTarget(model,
    `${component.name}: (${componentResult.profileId}, ${componentResult.stateId}) failed`), {
    view: "components", componentId: component.componentId,
    profileId: componentResult.profileId, stateId: componentResult.stateId,
  });
  const patternResult = snapshot.patternFidelity!.find((item) => item.status === "differences-found")!;
  const pattern = model.patterns.find((item) => item.patternId === patternResult.patternId)!;
  snapshot.patternFidelity!.unshift({ ...patternResult, profileId: "first-profile", stateId: "first-state" });
  assert.deepEqual(componentPackComparisonTarget(model,
    `${pattern.name}: (${patternResult.profileId}, ${patternResult.stateId}) failed`), {
    view: "patterns", patternId: pattern.patternId,
    profileId: patternResult.profileId, stateId: patternResult.stateId,
  });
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

  test("Component Pack coverage distinguishes supported, absent, and blocked building blocks", () => {
    const fixture = componentPackEditorFixture();
    const evidenceId = fixture.selectedEvidence[0]!.evidenceId;
    fixture.coveragePlan!.buildingBlocks = [
      {
        blockId: "top-bar",
        status: "supported",
        componentIds: [fixture.candidate!.output.components[0]!.componentId],
        patternIds: [fixture.patternFidelity![0]!.patternId],
        evidenceIds: [evidenceId],
        reason: null,
      },
      {
        blockId: "empty-state",
        status: "absent",
        componentIds: [],
        patternIds: [],
        evidenceIds: [evidenceId],
        reason: "The reviewed scope has no empty-state example.",
      },
      {
        blockId: "multi-step-flow",
        status: "blocked",
        componentIds: [],
        patternIds: [],
        evidenceIds: [],
        reason: "The flow requires an unavailable account permission.",
      },
    ];

    const result = componentPackCoverage(fixture);
    const supported = result.buildingBlocks.find((item) => item.blockId === "top-bar")!;
    const absent = result.buildingBlocks.find((item) => item.blockId === "empty-state")!;
    const blocked = result.buildingBlocks.find((item) => item.blockId === "multi-step-flow")!;
    assert.equal(supported.status, "supported");
    assert.equal(supported.mappings.length, 2, "one evidence example maps to several saved Pack parts");
    assert.equal(supported.gap, null);
    assert.equal(absent.status, "absent");
    assert.equal(absent.gap, null);
    assert.match(absent.note!, /^Not present:/u);
    assert.equal(blocked.status, "blocked");
    assert.match(blocked.note!, /unavailable account permission/u);
    assert.match(blocked.gap!, /unavailable account permission/u);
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

test("Component Pack editor caches images and lists dependencies once per render", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const bundle = await build({
      stdin: {
        contents: `
          export { renderComponentPackEditor } from "./src/renderer/component-pack-editor/editor.ts";
          export { componentPackEditorFixture } from "./test/component-pack-editor-fixture.ts";
        `,
        loader: "ts",
        resolveDir: process.cwd(),
      },
      bundle: true,
      format: "iife",
      globalName: "componentPackCacheFixture",
      platform: "browser",
      target: "es2022",
      write: false,
    });
    await page.setContent("<main id=\"host\"></main>");
    await page.addScriptTag({ content: "window.__name = (target) => target;" });
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
    const result = await page.evaluate(async () => {
      const fixture = (window as unknown as {
        componentPackCacheFixture: {
          componentPackEditorFixture(): {
            candidate: { output: { dependencies: Array<Record<string, string>> } };
            fidelity: Array<Record<string, unknown>>;
            patternFidelity: Array<Record<string, unknown>>;
            coveragePlan: {
              components: Array<{
                states: Record<string, { status: string; reason?: string; evidenceIds?: string[] }>;
              }>;
            };
          };
          renderComponentPackEditor(
            host: HTMLElement,
            snapshot: unknown,
            options: Record<string, unknown>,
          ): { state: { view: string } };
        };
      }).componentPackCacheFixture;
      const snapshot = fixture.componentPackEditorFixture();
      snapshot.candidate.output.dependencies = [
        { packId: "icons-a", version: "1.0.0", contentHash: "a".repeat(64) },
        { packId: "icons-b", version: "1.0.0", contentHash: "b".repeat(64) },
      ];
      snapshot.fidelity = snapshot.fidelity.map((result) =>
        ({ ...result, status: "matched", reason: null }));
      snapshot.patternFidelity = snapshot.patternFidelity.map((result) =>
        ({ ...result, status: "matched", reason: null, structureDifferences: [] }));
      for (const component of snapshot.coveragePlan.components) {
        for (const [name, state] of Object.entries(component.states)) {
          if (state.status === "blocked") {
            component.states[name] = { status: "not-applicable", reason: "Not included.", evidenceIds: [] };
          }
        }
      }
      const counts = { dependencies: 0, images: 0, previews: 0, selections: 0 };
      const bytes = new Uint8Array([137, 80, 78, 71]);
      const handle = fixture.renderComponentPackEditor(
        document.querySelector<HTMLElement>("#host")!,
        snapshot,
        {
          onDraftChat: () => undefined,
          onOpenBrowser: () => undefined,
          onRetryPreview: async () => undefined,
          listDependencies: async () => {
            counts.dependencies += 1;
            return snapshot.candidate.output.dependencies.map((pin, index) => ({
              ...pin,
              packId: `available-icons-${index + 1}`,
              name: `Icons ${index + 1}`,
              iconCount: 10,
            }));
          },
          loadEvidence: async () => {
            counts.images += 1;
            return { mimeType: "image/png", bytes };
          },
          loadArtifact: async () => {
            counts.images += 1;
            return { mimeType: "image/png", bytes };
          },
          onPreview: async () => { counts.previews += 1; },
          onComponentSelectionChange: () => { counts.selections += 1; },
        },
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
      const click = (label: string) => {
        const button = Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
          .find((item) => item.textContent?.trim() === label);
        if (!button) throw new Error(`Missing button: ${label}`);
        button.click();
      };
      click("Dependencies");
      await new Promise((resolve) => setTimeout(resolve, 20));
      const dependenciesAfterFirstRender = counts.dependencies;
      click("Dependencies");
      await new Promise((resolve) => setTimeout(resolve, 20));
      const dependenciesAfterSecondRender = counts.dependencies;
      click("Add dependency");
      await new Promise((resolve) => setTimeout(resolve, 20));
      const dependencyPickerRows = Array.from(
        document.querySelector(".component-pack-queue")?.children ?? [],
      ).map((row) => ({
        className: row.className,
        copyCount: row.querySelectorAll(".component-pack-queue-copy").length,
        buttonLabels: Array.from(row.querySelectorAll("button")).map((button) =>
          button.textContent?.trim()),
        copyText: row.querySelector(".component-pack-queue-copy")?.textContent?.trim(),
      }));
      click("Components");
      await new Promise((resolve) => setTimeout(resolve, 20));
      const afterFirstComponentRender = { images: counts.images, previews: counts.previews };
      click("Components");
      await new Promise((resolve) => setTimeout(resolve, 20));
      click("Coverage");
      await new Promise((resolve) => setTimeout(resolve, 20));
      const optionalBreadthVisible = Array.from(document.querySelectorAll("summary"))
        .some((item) => item.textContent?.includes("optional breadth items"));
      return {
        ...counts,
        dependenciesAfterFirstRender,
        dependenciesAfterSecondRender,
        imagesAfterFirstComponentRender: afterFirstComponentRender.images,
        previewsAfterFirstComponentRender: afterFirstComponentRender.previews,
        selection: handle.state.view,
        dependencyPickerRows,
        optionalBreadthVisible,
      };
    });
    assert.equal(result.dependenciesAfterFirstRender, 1);
    assert.equal(result.dependenciesAfterSecondRender, 2);
    assert.equal(result.dependencies, 2);
    assert.equal(result.images, result.imagesAfterFirstComponentRender);
    assert.equal(result.previews, result.previewsAfterFirstComponentRender);
    assert.equal(result.selections, 3, "component selection resets when leaving Components");
    assert.equal(result.optionalBreadthVisible, true,
      "optional breadth stays visible without comparison differences");
    assert.deepEqual(result.dependencyPickerRows, [
      {
        className: "component-pack-queue-row component-pack-queue-row-no-badge",
        copyCount: 1,
        buttonLabels: ["Pin"],
        copyText: "Icons 1 · 1.0.010 icons",
      },
      {
        className: "component-pack-queue-row component-pack-queue-row-no-badge",
        copyCount: 1,
        buttonLabels: ["Pin"],
        copyText: "Icons 2 · 1.0.010 icons",
      },
    ]);
  } finally {
    await browser.close();
  }
});

test("Component Pack Canvas rows use container-aware geometry without overlap", async () => {
  const browser = await chromium.launch({ headless: true });
  const artifact = await makeTestDirectory(undefined, "pack-canvas-layout-");
  const artifactDirectory = artifact.path;
  try {
    const page = await browser.newPage({ viewport: { width: 820, height: 1100 } });
    const bundle = await build({
      stdin: {
        contents: `
          export { renderComponentPackEditor } from "./src/renderer/component-pack-editor/editor.ts";
          export { componentPackEditorFixture } from "./test/component-pack-editor-fixture.ts";
        `,
        loader: "ts",
        resolveDir: process.cwd(),
      },
      bundle: true,
      format: "iife",
      globalName: "componentPackFixture",
      platform: "browser",
      target: "es2022",
      keepNames: false,
      write: false,
    });
    const [appCss, packCss, editorCss] = await Promise.all([
      readFile("src/renderer/styles.css", "utf8"),
      readFile("src/renderer/pack-creator.css", "utf8"),
      readFile("src/renderer/component-pack-editor/component-pack-editor.css", "utf8"),
    ]);
    await page.setContent(`<!doctype html>
      <style>${appCss}\n${packCss}\n${editorCss}
        * { box-sizing: border-box; }
        html, body { margin: 0; background: #f5f5f5; font: 14px/20px "Segoe UI", sans-serif; }
        body { display: grid; place-items: start center; }
        .test-canvas { width: 640px; overflow: hidden; background: #fff; }
        .test-canvas.workspace { display: block; }
        .test-library { margin: 0; }
        .fixture-actions { display: flex; gap: 8px; }
        .fixture-actions button { min-height: 32px; white-space: nowrap; }
      </style>
      <main class="test-canvas workspace pack-creator-open">
        <div id="canvas-host">
          <div class="content">
            <div class="pack-creator-host">
              <div class="component-pack-editor-mount">
                <div class="pack-creator">
                  <header class="pack-creator-header">
                    <div><h1>Azure Portal Resource Overview (E2E Check 3)</h1></div>
                  </header>
                  <section class="pack-workspace-toolbar">
                    <div><p class="pack-muted">Candidate draft saved.</p></div>
                    <button class="component-pack-button">Refresh</button>
                  </section>
                  <div class="component-pack-editor-host"></div>
                  <section class="test-library" aria-label="Pack library">
                    <ul class="pack-library-list">
                      <li class="pack-library-item">
                        <div class="pack-library-item-details">
                          <strong>Azure Portal Resource Overview with a deliberately long title</strong>
                          <span class="pack-library-kind">Component Pack</span>
                          <span class="pack-library-status">1.2.0 · saved for demos</span>
                        </div>
                        <button class="component-pack-button">Open</button>
                        <button aria-label="Delete Pack">Delete</button>
                      </li>
                    </ul>
                  </section>
                  <section class="fixture-variants">
                    <div class="component-pack-queue-row component-pack-queue-row-no-badge">
                      <div class="component-pack-queue-copy"><strong>A pinned icon Pack</strong><span class="component-pack-muted">Version details remain on their own line.</span></div>
                      <div class="component-pack-queue-actions"><button class="component-pack-link">Upgrade</button><button class="component-pack-link">Remove</button></div>
                    </div>
                    <div class="component-pack-queue-row component-pack-queue-row-no-badge">
                      <span>https://portal.azure.com/a/very/long/reference/address</span>
                      <button class="component-pack-link component-pack-queue-action">Open in browser</button>
                    </div>
                  </section>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>`);
    await page.addScriptTag({ content: "window.__name = (target) => target;" });
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
    await page.evaluate(() => {
      const fixture = (window as unknown as {
        componentPackFixture: {
          componentPackEditorFixture: () => Record<string, unknown>;
          renderComponentPackEditor: (
            host: HTMLElement,
            snapshot: Record<string, unknown>,
            options: Record<string, unknown>,
          ) => unknown;
        };
      }).componentPackFixture;
      const snapshot = fixture.componentPackEditorFixture();
      const evidence = (snapshot as { selectedEvidence?: Array<Record<string, unknown>> })
        .selectedEvidence;
      if (evidence?.[0]) evidence[0].review = "pending";
      fixture.renderComponentPackEditor(
        document.querySelector<HTMLElement>(".component-pack-editor-host")!,
        snapshot,
        {
          getReferences: () => [],
          onDraftChat: () => undefined,
          onOpenBrowser: () => undefined,
          onPreview: async () => undefined,
          onRetryPreview: async () => undefined,
          loadEvidence: async () => ({ mimeType: "text/plain", bytes: new Uint8Array() }),
        },
      );
    });

    for (const width of [320, 480, 640, 720]) {
      await page.locator(".test-canvas").evaluate((element, nextWidth) => {
        (element as HTMLElement).style.width = `${nextWidth}px`;
      }, width);
      await page.waitForTimeout(50);
      const geometry = await page.evaluate(() => {
        const host = document.querySelector<HTMLElement>(".pack-creator-host")!;
        const creator = document.querySelector<HTMLElement>(".pack-creator")!;
        const title = creator.querySelector<HTMLElement>("h1")!;
        const canvas = document.querySelector<HTMLElement>("#canvas-host")!;
        const content = canvas.querySelector<HTMLElement>(".content")!;
        const browse = creator.querySelector<HTMLElement>(".component-pack-browse")!;
        const rows = Array.from(creator.querySelectorAll<HTMLElement>(".component-pack-queue-row"));
        const rowResults = rows.map((row) => {
          const copy = row.querySelector<HTMLElement>(".component-pack-queue-copy");
          const action = row.querySelector<HTMLElement>(".component-pack-queue-action");
          const children = Array.from(row.children).map((child) =>
            (child as HTMLElement).getBoundingClientRect());
          let overlap = false;
          for (let left = 0; left < children.length; left += 1) {
            for (let right = left + 1; right < children.length; right += 1) {
              const a = children[left]!;
              const b = children[right]!;
              if (a.left < b.right && a.right > b.left &&
                  a.top < b.bottom && a.bottom > b.top) overlap = true;
            }
          }
          const copyStyle = copy ? getComputedStyle(copy) : null;
          return {
            overlap,
            text: copy?.textContent ?? null,
            copyWidth: copy?.getBoundingClientRect().width ?? null,
            copyLines: copy && copyStyle
              ? copy.getBoundingClientRect().height / Number.parseFloat(copyStyle.lineHeight)
              : null,
            actionWhitespace: action ? getComputedStyle(action).whiteSpace : null,
          };
        });
        const libraryRow = creator.querySelector<HTMLElement>(".pack-library-item")!;
        const titleOffset = title.getBoundingClientRect().left - canvas.getBoundingClientRect().left;
        const libraryOffset = libraryRow.getBoundingClientRect().left - canvas.getBoundingClientRect().left;
        return {
          canvasWidth: host.getBoundingClientRect().width,
          contentPaddingLeft: Number.parseFloat(getComputedStyle(content).paddingLeft),
          contentPaddingTop: Number.parseFloat(getComputedStyle(content).paddingTop),
          titleOffset,
          libraryOffset,
          overflow: Math.max(0, host.scrollWidth - host.clientWidth),
          titleSize: getComputedStyle(title).fontSize,
          bodySize: getComputedStyle(rows[0]!.querySelector<HTMLElement>(".component-pack-muted")!)
            .fontSize,
          inset: Number.parseFloat(getComputedStyle(creator).paddingLeft),
          browseVisible: getComputedStyle(browse).display !== "none",
          rows: rowResults,
          libraryOverflow: Math.max(0, libraryRow.scrollWidth - libraryRow.clientWidth),
        };
      });

      assert.equal(geometry.overflow, 0, `Canvas overflowed at ${width}px.`);
      assert.equal(geometry.libraryOverflow, 0, `Library row overflowed at ${width}px.`);
      assert.equal(geometry.titleSize, "28px");
      assert.equal(geometry.bodySize, "14px");
      assert.equal(geometry.inset, width <= 520 ? 12 : 24);
      assert.equal(geometry.contentPaddingLeft, 0);
      assert.equal(geometry.contentPaddingTop, 0);
      assert.equal(geometry.titleOffset, width <= 520 ? 12 : 24);
      assert.equal(geometry.libraryOffset, width <= 520 ? 12 : 24);
      assert.equal(geometry.browseVisible, width <= 720);
      assert.ok(geometry.rows.every((row) => !row.overlap), `A row overlaps at ${width}px.`);
      assert.ok(geometry.rows.every((row) => row.copyWidth === null || row.copyWidth >= 160),
        `Text column became unreadable at ${width}px.`);
      assert.ok(geometry.rows.every((row) => row.copyLines === null || row.copyLines <= 3.5),
        `Text exceeded three lines at ${width}px: ${JSON.stringify(geometry.rows)}`);
      assert.ok(geometry.rows.every((row) =>
        row.actionWhitespace === null || row.actionWhitespace === "nowrap"));
    }

    await page.locator(".test-canvas").evaluate((element) =>
      { (element as HTMLElement).style.width = "640px"; });
    await page.screenshot({
      path: path.join(artifactDirectory, "desktop-640.png"),
      fullPage: true,
    });
    await page.locator(".test-canvas").evaluate((element) =>
      { (element as HTMLElement).style.width = "480px"; });
    await page.screenshot({
      path: path.join(artifactDirectory, "narrow-480.png"),
      fullPage: true,
    });
    await page.getByRole("button", { name: "Browse Pack", exact: true }).click();
    await page.getByRole("button", { name: "Coverage", exact: true }).click();
    await page.locator(".test-canvas").evaluate((element) =>
      { (element as HTMLElement).style.width = "420px"; });
    const tableGeometry = await page.locator(".component-pack-table-scroll").first().evaluate((scroll) => {
      const heading = scroll.querySelector("th")!;
      heading.textContent = "BuildingBlock".repeat(24);
      const canvas = scroll.closest<HTMLElement>(".test-canvas")!;
      return {
        scroll: scroll.scrollWidth, client: scroll.clientWidth,
        canvasScroll: canvas.scrollWidth, canvasClient: canvas.clientWidth,
        tableScroll: scroll.querySelector("table")!.scrollWidth,
      };
    });
    assert.ok(tableGeometry.scroll > tableGeometry.client, "The wide table must scroll inside its region.");
    assert.ok(tableGeometry.tableScroll > tableGeometry.client, "The table must retain its intrinsic width.");
    assert.equal(tableGeometry.canvasScroll, tableGeometry.canvasClient, "The wide table must not widen the canvas.");
    await page.screenshot({ path: path.join(artifactDirectory, "coverage-table-420.png"), fullPage: true });
    await page.locator(".component-pack-editor-host").evaluate((element) => {
      (element as HTMLElement).hidden = true;
    });
    await page.locator(".fixture-variants").evaluate((element) => {
      (element as HTMLElement).hidden = true;
    });
    await page.locator(".test-canvas").evaluate((element) =>
      { (element as HTMLElement).style.width = "640px"; });
    await page.locator(".test-library").screenshot({
      path: path.join(artifactDirectory, "library-640.png"),
    });
    await page.locator(".test-canvas").evaluate((element) =>
      { (element as HTMLElement).style.width = "480px"; });
    await page.locator(".test-library").screenshot({
      path: path.join(artifactDirectory, "library-480.png"),
    });
  } finally {
    await browser.close();
    await rm(artifactDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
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

test("Component Pack coverage treats unplanned breadth as optional", () => {
  const fixture = componentPackEditorFixture();
  fixture.coveragePlan!.pages = {
    "list-browse": fixture.coveragePlan!.pages["list-browse"]!,
  };
  fixture.coveragePlan!.components = fixture.coveragePlan!.components.slice(0, 1);
  fixture.coveragePlan!.buildingBlocks = [{
    blockId: "top-bar",
    status: "supported",
    componentIds: [fixture.candidate!.output.components[0]!.componentId],
    patternIds: [],
    evidenceIds: [fixture.selectedEvidence[0]!.evidenceId],
    reason: null,
  }];
  const coverage = componentPackCoverage(fixture);

  assert.ok(coverage.optionalGaps.some((gap) => gap.includes("Detail and overview pages")));
  assert.ok(!coverage.blockers.some((gap) => gap.includes("Detail and overview pages")));
  assert.ok(coverage.componentStates.every((item) => item.total === 10),
    "declared component states still count");
  const completion = coverageCompletion(coverage);
  assert.equal(coverage.pages.filter((item) => item.target === 0).length, 9);
  assert.equal(coverage.buildingBlocks.filter((item) => item.status === "missing").length, 24);
  assert.ok(completion.total > 0);
});

test("Component Pack fidelity uses mapped capture state IDs", () => {
  const fixture = componentPackEditorFixture();
  const component = fixture.candidate!.output.components[0]!;
  fixture.candidate!.output.components = [component];
  fixture.coveragePlan!.components = fixture.coveragePlan!.components.filter((item) =>
    item.componentId === component.componentId);
  const states = fixture.coveragePlan!.components.find((item) =>
    item.componentId === component.componentId)!.states;
  states.default = { status: "capture", stateId: "resting" };
  states.hover = { status: "capture", stateId: "hover-highlight" };
  states.disabled = {
    status: "not-applicable",
    reason: "This component never disables.",
    evidenceIds: [],
  };
  component.supportedStates = component.supportedStates.map((state) =>
    state.stateId === "default"
      ? { ...state, stateId: "resting" }
      : state.stateId === "hover"
        ? { ...state, stateId: "hover-highlight" }
        : state);

  const coverage = componentPackCoverage(fixture);
  assert.ok(coverage.fidelityMissing.some((gap) =>
    gap.includes("resting") && gap.startsWith(`${component.name}:`)));
  assert.ok(coverage.fidelityMissing.some((gap) =>
    gap.includes("hover-highlight") && gap.startsWith(`${component.name}:`)));
  assert.equal(coverage.fidelityMissing.some((gap) =>
    gap.startsWith(`${component.name}:`) && gap.includes("disabled state")), false);
});

test("a masked screenshot needs review only while its captured text or styles are pending", () => {
  const snapshot = componentPackEditorFixture();
  const screenshot = snapshot.selectedEvidence[0]!;
  screenshot.review = "auto-masked";
  screenshot.autoMask = { version: 1, status: "masked", reason: null, framesChecked: 1, masks: [] };
  const needsReview = () => componentPackCoverage(snapshot).gaps.some((gap) => gap.itemId === "capture-review");
  assert.equal(needsReview(), false);
  snapshot.selectedEvidence.push({
    ...screenshot,
    evidenceId: "page-text",
    groupId: screenshot.groupId ?? screenshot.evidenceId,
    representation: "dom",
    review: "pending",
  });

  assert.equal(needsReview(), true);
  snapshot.selectedEvidence.at(-1)!.review = "reviewed";
  assert.equal(needsReview(), false);
});

test("coverage identifies durable target-specific evidence without requiring review", () => {
  const snapshot = componentPackEditorFixture();
  snapshot.brief.surfaces = [{
    surfaceId: "storage-route",
    description: "Storage route",
  }];
  const componentTarget = snapshot.selectedEvidence.find((item) =>
    item.evidenceId === "evidence-command-bar-default-desktop");
  const patternTargets = snapshot.selectedEvidence.filter((item) =>
    item.evidenceId.startsWith("evidence-pattern-storage-accounts-"));
  assert.ok(componentTarget);
  assert.equal(patternTargets.length, 2);
  componentTarget.captureGeometry = {
    cssWidth: componentTarget.renderProfile!.width,
    cssHeight: componentTarget.renderProfile!.height,
    pixelRatio: componentTarget.renderProfile!.dpr,
    crop: { x: 0, y: 0, width: 100, height: 100 },
  };
  componentTarget.review = "pending";
  for (const target of patternTargets) target.review = "pending";
  for (const target of [componentTarget, ...patternTargets]) {
    target.provenance = {
      ...target.provenance!,
      captureContext: {
        ...target.provenance!.kind !== "accepted-pack"
          ? target.provenance!.captureContext
          : undefined,
        referenceId: "portal",
        surfaceId: "storage-route",
        targetId: target === componentTarget ? "command-bar" : "storage-accounts",
        profileId: target.renderProfile!.profileId,
        stateDescription: target === componentTarget ? "Default command bar" : "Storage list",
        stateId: "default",
      },
    } as typeof target.provenance;
  }
  const commandBar = snapshot.candidate!.output.components.find((item) =>
    item.componentId === "command-bar")!;
  const peer = snapshot.candidate!.output.components.find((item) =>
    item.componentId === "resource-group-picker")!;
  commandBar.targets = ["storage-route"];
  peer.targets = ["storage-route"];
  commandBar.evidenceIds = [];
  peer.evidenceIds = [];
  const patternsFile = snapshot.candidate!.output.files.find((file) =>
    file.path === "design/patterns.json")!;
  const patterns = JSON.parse(patternsFile.content) as {
    patterns: Array<{ patternId: string; evidence: unknown[] }>;
  };
  patterns.patterns.find((pattern) =>
    pattern.patternId === "storage-accounts")!.evidence = [];
  patternsFile.content = JSON.stringify(patterns);
  snapshot.coveragePlan!.pages = {
    "list-browse": {
      status: "planned",
      patternIds: ["storage-accounts"],
    },
  };
  snapshot.coveragePlan!.components = [
    { componentId: "command-bar", states: { default: { status: "capture", stateId: "default" } } },
    { componentId: "resource-group-picker", states: { default: { status: "capture", stateId: "default" } } },
  ];
  const coverage = componentPackCoverage(snapshot);
  const pageGap = coverage.gaps.find((item) => item.itemId === "list-browse");
  const componentGap = coverage.gaps.find((item) => item.itemId === "command-bar");
  const peerGap = coverage.gaps.find((item) => item.itemId === "resource-group-picker");
  assert.match(pageGap?.suggestedNextAction ?? "", /Review and link the existing/u);
  assert.match(componentGap?.suggestedNextAction ?? "", /Review and link the existing/u);
  assert.match(peerGap?.suggestedNextAction ?? "", /targetId to resource-group-picker/u);
});

test("Component Pack editor does not request review for auto-masked captures", () => {
  const source = readFile(path.join(process.cwd(), "src/renderer/component-pack-editor/editor.ts"), "utf8");
  return source.then((text) => {
    assert.match(text, /receipt\.review === "pending"/u);
    assert.doesNotMatch(text, /receipt\.review !== "reviewed"[^;]*actions\.append\(button\("Accept"/u);
  });
});

test("Component Pack editor discloses reviewed captures and keeps their rejection available", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const bundle = await build({
      stdin: {
        contents: `
          export { renderComponentPackEditor } from "./src/renderer/component-pack-editor/editor.ts";
          export { componentPackEditorFixture } from "./test/component-pack-editor-fixture.ts";
        `,
        loader: "ts",
        resolveDir: process.cwd(),
      },
      bundle: true,
      format: "iife",
      globalName: "componentPackRejectFixture",
      platform: "browser",
      target: "es2022",
      write: false,
    });
    await page.setContent(`<div id="host"></div>`);
    await page.addScriptTag({ content: "window.__name = (target) => target;" });
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
    const result = await page.evaluate(async () => {
      const fixture = (window as unknown as {
        componentPackRejectFixture: {
          componentPackEditorFixture: () => {
            selectedEvidence: Array<Record<string, unknown>>;
          };
          renderComponentPackEditor: (
            host: HTMLElement,
            snapshot: unknown,
            options: Record<string, unknown>,
          ) => unknown;
        };
      }).componentPackRejectFixture;
      const snapshot = fixture.componentPackEditorFixture();
      const first = snapshot.selectedEvidence[0]!;
      first.representation = "screenshot";
      first.review = "auto-masked";
      first.autoMask = { version: 1, status: "masked", masks: [], reason: null, framesChecked: 1 };
      const second = snapshot.selectedEvidence[1]!;
      second.representation = "screenshot";
      second.review = "reviewed";
      second.autoMask = undefined;
      const decisions: Array<{ evidenceId: string; decision: string }> = [];
      fixture.renderComponentPackEditor(
        document.querySelector<HTMLElement>("#host")!,
        snapshot,
        {
          onDraftChat: () => undefined,
          onOpenBrowser: () => undefined,
          onPreview: async () => undefined,
          onRetryPreview: async () => undefined,
          loadEvidence: async () => ({ mimeType: "image/png", bytes: new Uint8Array([137, 80, 78, 71]) }),
          onReviewEvidence: async (evidenceId: string, decision: string) => {
            decisions.push({ evidenceId, decision });
          },
        },
      );
      const buttons = Array.from(document.querySelectorAll("button")).map((button) => button.textContent?.trim());
      const history = document.querySelector<HTMLDetailsElement>(".component-pack-capture-history")!;
      const initiallyClosed = !history.open;
      history.open = true;
      const toggle = new Event("toggle");
      history.dispatchEvent(toggle);
      const rows = history.querySelectorAll<HTMLElement>(".component-pack-agent-capture-row");
      const details = rows[0]!.querySelector<HTMLDetailsElement>("details")!;
      details.open = true;
      details.dispatchEvent(toggle);
      const reject = details.querySelector<HTMLButtonElement>("button")!;
      reject.click();
      const secondDetails = rows[1]!.querySelector<HTMLDetailsElement>("details")!;
      secondDetails.open = true;
      secondDetails.dispatchEvent(toggle);
      secondDetails.querySelector<HTMLButtonElement>("button")!.click();
      return { buttons, decisions, expectedId: first.evidenceId, secondId: second.evidenceId, initiallyClosed };
    });
    assert.equal(result.buttons.includes("Accept"), false);
    assert.equal(result.buttons.includes("Reject"), false);
    assert.equal(result.initiallyClosed, true);
    assert.deepEqual(result.decisions, [
      { evidenceId: result.expectedId, decision: "reject" },
      { evidenceId: result.secondId, decision: "reject" },
    ]);
  } finally {
    await browser.close();
  }
});

test("Component Pack editor puts pending groups first and only loads images for their visible rows", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const bundle = await build({
      stdin: { contents: `
        export { renderComponentPackEditor } from "./src/renderer/component-pack-editor/editor.ts";
        export { componentPackEditorFixture } from "./test/component-pack-editor-fixture.ts";
      `, loader: "ts", resolveDir: process.cwd() },
      bundle: true, format: "iife", globalName: "packPending", platform: "browser", target: "es2022", write: false,
    });
    await page.setContent("<div id='host'></div>");
    await page.addScriptTag({ content: "window.__name = (target) => target;" });
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
    const result = await page.evaluate(async () => {
      const fixture = (window as unknown as { packPending: {
        componentPackEditorFixture(): ReturnType<typeof import("./component-pack-editor-fixture.js").componentPackEditorFixture>;
        renderComponentPackEditor: typeof import("../src/renderer/component-pack-editor/editor.js").renderComponentPackEditor;
      } }).packPending;
      const snapshot = fixture.componentPackEditorFixture();
      const captures = snapshot.selectedEvidence.filter((item) => item.representation === "screenshot");
      const target = captures[1]!;
      target.review = "auto-masked";
      target.autoMask = { version: 1, status: "masked", reason: null, framesChecked: 1, masks: [] };
      target.groupId = "pending-group";
      snapshot.selectedEvidence.push(
        { ...target, evidenceId: "dom", groupId: "pending-group", representation: "dom", review: "pending" },
        { ...target, evidenceId: "styles", groupId: "pending-group", representation: "styles", review: "pending" },
      );
      const first = captures[0]!;
      first.review = "reviewed";
      const decisions: Array<[string, string, boolean | undefined]> = [];
      fixture.renderComponentPackEditor(document.querySelector<HTMLElement>("#host")!, snapshot, {
        onDraftChat() {}, onOpenBrowser() {}, async onPreview() {}, async onRetryPreview() {},
        async loadEvidence(evidenceId) {
          if (evidenceId === "dom") return { mimeType: "application/json", bytes: new TextEncoder().encode(
            '{"projection":"viewport-layout","nodes":[{"tag":"body","text":""},{"tag":"nav","text":""}]}') };
          if (evidenceId === "styles") return { mimeType: "application/json", bytes: new TextEncoder().encode(
            '{"projection":"viewport-layout","styles":[{"display":"block"}]}') };
          return { mimeType: "image/png", bytes: new Uint8Array([137, 80, 78, 71]) };
        },
        async onReviewEvidence(id, decision, textReviewed) { decisions.push([id, decision, textReviewed]); },
      });
      await new Promise((resolve) => setTimeout(resolve, 30));
      const rows = Array.from(document.querySelectorAll<HTMLElement>(".component-pack-agent-capture-row"));
      const history = document.querySelector<HTMLDetailsElement>(".component-pack-capture-history")!;
      const buttons = Array.from(rows[0]!.querySelectorAll<HTMLButtonElement>("button"));
      const heading = document.querySelector<HTMLElement>("[data-component-pack-focus='capture-pending']")!;
      heading.focus();
      buttons.find((button) => button.textContent === "Accept")!.click();
      return {
        pending: rows.length, first: rows[0]!.textContent, history: history.querySelectorAll(".component-pack-agent-capture-row").length,
        next: document.querySelector(".component-pack-next")!.textContent, decisions,
        focus: heading === document.activeElement,
      };
    });
    assert.equal(result.pending, 1);
    assert.match(result.first, /Needs review/u);
    assert.match(result.first, /page structure and styles.*screenshot passed automatic masking/u);
    assert.match(result.first, /Captured page layout and styles.*Navigation.*2 layout boxes/u);
    assert.equal(result.history, 0);
    assert.match(result.next, /Review pending captures/u);
    assert.equal(result.focus, true);
    assert.deepEqual(result.decisions, [["evidence-resource-group-picker-hover-desktop", "accept", true]]);
  } finally { await browser.close(); }
});

test("Pack acceptance stays available across real editor navigation and capture focus advances", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const bundle = await build({
      stdin: { contents: `
        export { mountPackCreator } from "./src/renderer/pack-creator.ts";
        export { componentPackEditorFixture } from "./test/component-pack-editor-fixture.ts";
      `, loader: "ts", resolveDir: process.cwd() },
      bundle: true, format: "iife", globalName: "packIntegration", platform: "browser", target: "es2022", write: false,
    });
    await page.setContent("<main id='host'></main>");
    await page.addScriptTag({ content: "window.__name = (target) => target;" });
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
    const result = await page.evaluate(async () => {
      const fixture = (window as unknown as { packIntegration: {
        componentPackEditorFixture(): ReturnType<typeof import("./component-pack-editor-fixture.js").componentPackEditorFixture>;
        mountPackCreator: typeof import("../src/renderer/pack-creator.js").mountPackCreator;
      } }).packIntegration;
      const snapshot = fixture.componentPackEditorFixture();
      snapshot.selectedEvidence[0]!.review = "pending";
      snapshot.selectedEvidence[1]!.review = "pending";
      const api = new Proxy({
        getPackWorkspace: async () => snapshot,
        getPackIconCollection: async () => null,
        listPackWorkspaces: async () => [],
        listPackIconCollectionDrafts: async () => [],
        listAcceptedPacks: async () => [],
        listPackEvidence: async () => [],
        getPackPreviewSettings: async () => ({ schemaVersion: 1, mode: "isolated", revision: 0,
          capability: { state: "unsupported", reason: "fixture" }, effectiveMode: null }),
        packWorkspace: { owner: async () => ({ workspaceId: snapshot.workspaceId, revision: snapshot.revision }) },
        onPackWorkspaceChanged: () => () => undefined,
        onPackIconCollectionChanged: () => () => undefined,
        onPackPreviewSettingsChanged: () => () => undefined,
        setPackPreviewLayout: async () => undefined,
        readPackEvidence: async () => ({ mimeType: "image/png", bytes: new Uint8Array([137, 80, 78, 71]) }),
        decidePackAgentEvidence: async () => snapshot,
      }, { get: (target, key) => Reflect.get(target, key) ?? (async () => null) });
      const host = document.querySelector<HTMLElement>("#host")!;
      const mounted = fixture.mountPackCreator(host, {
        api: api as unknown as Parameters<typeof fixture.mountPackCreator>[1]["api"],
        getCopilotState: () => ({ state: "ready", ready: true, message: "", models: [], selectedModelId: "model" }),
        refreshCopilot: async () => undefined, getDemoTarget: () => null, addPackToDemo: async () => undefined,
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
      const review = () => Array.from(host.querySelectorAll<HTMLButtonElement>("button")).filter((button) =>
        button.textContent?.trim() === "Review Pack acceptance").length;
      const navigation = (name: string) => Array.from(host.querySelectorAll<HTMLButtonElement>("button"))
        .find((button) => button.textContent?.trim() === name)!.click();
      const initial = review();
      navigation("Coverage");
      const coverage = review();
      navigation("Overview");
      const overview = review();
      navigation("Coverage");
      mounted.openOverview(true);
      const queueFocus = (document.activeElement as HTMLElement)?.dataset.componentPackFocus;
      const first = host.querySelector<HTMLElement>("[data-component-pack-focus^='capture-reject-']")!;
      first.focus();
      first.click();
      await new Promise((resolve) => setTimeout(resolve, 20));
      const focus = (document.activeElement as HTMLElement)?.dataset.componentPackFocus;
      mounted();
      return { initial, coverage, overview, queueFocus, focus };
    });
    assert.deepEqual(result, { initial: 1, coverage: 1, overview: 1,
      queueFocus: "capture-pending",
      focus: "capture-reject-evidence-resource-group-picker-default-desktop" });
  } finally { await browser.close(); }
});

test("Component Pack coverage groups missing work and uses display names", () => {
  const fixture = componentPackEditorFixture();
  fixture.coveragePlan!.components = fixture.coveragePlan!.components.slice(0, 2);
  const coverage = componentPackEditorModel(fixture).coverage;
  const groups = componentPackCoverageGroups(coverage);
  const pageGroup = groups.find((group) => group.title === "Page types")!;
  const stateGroup = groups.find((group) => group.title === "Component states")!;

  assert.match(pageGroup.summary, /^\d+ of 5 selected page types have enough examples$/u);
  assert.ok(pageGroup.missing.every((gap) => !gap.includes("plan two examples")));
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
  assert.equal(groups.length, 5);
  assert.equal(groups[0]!.title, "Building blocks");
});
