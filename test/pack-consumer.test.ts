import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import * as esbuild from "esbuild";
import ts from "typescript";
import { chromium } from "playwright-core";
import { PackBuildService } from "../src/main/pack-build-service.js";
import { PackCreatorService } from "../src/main/pack-creator-service.js";
import { PackPreviewHost } from "../src/main/pack-preview-host.js";
import { captureComponentSnapshot, comparePatternStructure } from "../src/main/component-capture-tools.js";
import { previewStructureScript } from "../src/main/pack-preview-renderer-host.js";
import type { PackPreviewProcessLeaseV1 } from "../src/shared/pack-preview-process.js";
import type { PackDraftPackageV1, PackStore } from "../src/main/pack-store.js";
import type { PackWorkspaceSnapshotV1 } from "../src/shared/pack-creator.js";
import {
  buildPackConsumerKit,
  checkPackConsumerComposition,
  packConsumerUsabilityFailures,
  packConsumerManifestSchemaV2,
  validatePackConsumerManifest,
} from "../src/shared/pack-consumer.js";
import {
  makeBinding,
  makeCandidate,
  makeEvidenceMap,
  makeReview,
  makeWorkspace,
} from "./pack-creator-fixtures.js";

function consumerCandidate() {
  const snapshot = makeWorkspace();
  const candidate = makeCandidate(snapshot,
    'export default function Overview({ title }: { title: string }) { return <main style={{ gap: "var(--pack-spacing-gap)" }}>{title}</main>; }');
  candidate.components[0]!.fixtureSchema = {
    type: "object",
    properties: { title: { type: "string", minLength: 1, maxLength: 100 } },
    required: ["title"],
    additionalProperties: false,
  };
  candidate.components[0]!.testFixtures = [{
    fixtureId: "new-resource-list",
    purpose: "test-data",
    values: { title: "New resource list" },
  }];
  candidate.files.push(
    {
      path: "DESIGN.md",
      role: "design",
      content: "## Page and form patterns\n\n- Resource list.",
    },
    {
      path: "design/spacing-gap.json",
      role: "tokens",
      content: JSON.stringify({ tokenId: "spacing-gap", value: "16px" }),
    },
    {
      path: "design/values.json",
      role: "tokens",
      content: JSON.stringify({ schemaVersion: 1, categories: {
        spacing: [{ role: "region gap", value: "16px", evidenceId: "evidence-primary" }],
      } }),
    },
    {
      path: "design/patterns.json",
      role: "layout",
      content: JSON.stringify({
        schemaVersion: 1,
        patterns: [{
          patternId: "resource-list",
          name: "Resource list",
          type: "list-browse",
          componentIds: ["overview"],
          tokenIds: ["spacing-gap"],
          evidence: [{
            sourceUrl: "https://example.test/list",
            evidenceId: "evidence-primary",
            profileId: "desktop-light",
            stateId: "default",
          }],
          layouts: [{
            profileId: "desktop-light",
            stateId: "default",
            breakpoint: { minWidth: 1024, maxWidth: 1280 },
            regions: [
              {
                regionId: "heading", role: "heading", parentRegionId: null, order: 0,
                bounds: { x: 0, y: 0, width: 1280, height: 64 }, columns: 1,
                alignment: "stretch", density: "comfortable", scroll: "none", sticky: false,
                spacingTokenIds: ["spacing-gap"], componentPlacementIds: [],
              },
              {
                regionId: "content", role: "content", parentRegionId: null, order: 1,
                bounds: { x: 0, y: 64, width: 1280, height: 736 }, columns: 1,
                alignment: "stretch", density: "comfortable", scroll: "vertical", sticky: false,
                spacingTokenIds: ["spacing-gap"], componentPlacementIds: ["content-placement"],
              },
            ],
            placements: [{
              placementId: "content-placement", componentId: "overview", regionId: "content",
              variantId: null, stateId: "default", order: 0,
              bounds: { x: 16, y: 80, width: 1248, height: 704 },
            }],
            form: {
              groups: [],
              steps: [],
              fields: [{
                placementId: "content-placement",
                labelPlacement: "top",
                requiredMarkerPosition: "label-end",
                width: 320,
                column: 1,
                helpPosition: "bottom",
                validationPosition: "bottom",
                spacingTokenIds: ["spacing-gap"],
                states: ["empty", "filled", "invalid"],
              }],
              actions: [],
            },
          }],
        }],
      }),
    },
  );
  candidate.components[0]!.dependencies.tokens = ["design/spacing-gap.json"];
  return { snapshot, candidate };
}

test("generates and validates the exact public consumer artifact graph", () => {
  const { candidate } = consumerCandidate();
  candidate.components[0]!.testFixtures.unshift({
    fixtureId: "capture-evidence-primary",
    purpose: "test-data",
    values: { title: "$capture.text.0" },
  });
  const { files, manifest } = buildPackConsumerKit(candidate);
  const parsed = packConsumerManifestSchemaV2.parse(manifest);
  assert.equal(parsed.schemaVersion, 2);
  assert.deepEqual(parsed.dependencies, []);
  assert.equal(parsed.components![0]?.componentId, "overview");
  assert.equal(parsed.templates![0]?.patternId, "resource-list");
  assert.ok(parsed.tokens!.some((token) => token.tokenId === "spacing-gap"));
  assert.ok(files.some((file) => file.path === "consumer/templates/resource-list-template.tsx"));
  assert.ok(files.some((file) => file.path === "consumer/templates/resource-list-template.css"));
  assert.ok(files.some((file) => file.path === "consumer/examples/overview.tsx"));
  assert.equal(parsed.api, "consumer/api.json");
  assert.equal(parsed.apiDocs, "consumer/API.md");
  assert.equal(packConsumerManifestSchemaV2.safeParse({
    ...manifest,
    identityMap: undefined,
  }).success, true, "legacy consumer manifests do not need the rendered identity map");
  assert.match(parsed.scopeId!, /sample-pack/u);
  const api = JSON.parse(files.find((file) => file.path === "consumer/api.json")!.content);
  assert.equal(api.components[0].api.props[0].defaultValue, "New resource list");
  assert.doesNotMatch(JSON.stringify(api), /\$capture\.text\.0/u);
  const example = files.find((file) => file.path === "consumer/examples/overview.tsx")!.content;
  assert.match(example, /Synthetic title 1/u);
  assert.doesNotMatch(example, /\$capture\.text/u);
  assert.match(files.find((file) => file.path === "consumer/tokens.css")!.content,
    new RegExp(`\\[data-demo-pack="${parsed.scopeId}"\\]`, "u"));
  assert.match(files.find((file) => file.path === "consumer/templates/resource-list-template.css")!.content,
    new RegExp(`\\[data-demo-pack="${parsed.scopeId}"\\]`, "u"));
  assert.match(files.find((file) => file.path === "consumer/templates/resource-list-template.tsx")!.content,
    /data-pack-identity.*data-pack-component.*data-pack-region/u);
  assert.match(files.find((file) => file.path === "consumer/README.md")!.content,
    /next-stage prototype-building agent/u);
  validatePackConsumerManifest(parsed, candidate, new Map([
    ...candidate.files.map((file) => [file.path, file.content] as const),
    ...files.map((file) => [file.path, file.content] as const),
  ]));
});

test("materializes a referenced empty pattern file when the candidate has none", () => {
  const snapshot = makeWorkspace();
  const candidate = makeCandidate(snapshot);
  const { files, manifest } = buildPackConsumerKit(candidate);
  assert.equal(manifest.patterns, "consumer/patterns.json");
  assert.ok(files.some((file) => file.path === manifest.patterns));
  validatePackConsumerManifest(manifest, candidate, new Map([
    ...candidate.files.map((file) => [file.path, file.content] as const),
    ...files.map((file) => [file.path, file.content] as const),
  ]));
});

test("uses raw region IDs as the public template slot keys", () => {
  const { candidate } = consumerCandidate();
  const { files, manifest } = buildPackConsumerKit(candidate);
  const template = manifest.templates![0]!;
  const contentSlot = template.slots.find((slot) => slot.regionId === "content");
  assert.equal(contentSlot?.slotName, "content");
  assert.equal(template.api.slots.find((slot) => slot.name === "content")?.name, "content");

  const source = files.find((file) => file.path === template.sourcePath)!.content;
  const example = files.find((file) => file.path === template.examplePath)!.content;
  assert.match(source, /"content": React\.ReactNode/u);
  assert.match(source, /slots\?\.\["content"\]/u);
  assert.match(example, /variant=\{0\}/u);
  assert.match(example, /variant=\{1\}/u);
});

test("generates component props and unique schema-valid synthetic array values", async () => {
  const { snapshot, candidate } = consumerCandidate();
  const component = candidate.components[0]!;
  component.fixtureSchema = {
    type: "object",
    properties: {
      label: { type: "string", minLength: 1, maxLength: 100 },
      tabs: {
        type: "array",
        minItems: 2,
        maxItems: 2,
        items: {
          type: "object",
          properties: {
            id: { type: "string", minLength: 1, maxLength: 100 },
            label: { type: "string", minLength: 1, maxLength: 100, enum: ["One", "Two"] },
            panelText: { type: "string", minLength: 1, maxLength: 100 },
          },
          required: ["id", "label", "panelText"],
          additionalProperties: false,
        },
      },
    },
    required: ["label", "tabs"],
    additionalProperties: false,
  };
  component.testFixtures = [{
    fixtureId: "resource-tabs-first",
    purpose: "test-data",
    values: {
      label: "Views",
      tabs: [
        { id: "one", label: "One", panelText: "First panel" },
        { id: "two", label: "Two", panelText: "Second panel" },
      ],
    },
  }];
  component.testFixtures.unshift({
    fixtureId: "capture-evidence-primary",
    purpose: "test-data",
    values: {
      label: "Captured private label",
      tabs: [
        { id: "private-one", label: "One", panelText: "Captured private panel one" },
        { id: "private-two", label: "Two", panelText: "Captured private panel two" },
      ],
    },
  });
  candidate.files.find((file) => file.path === component.sourceEntry)!.content =
    "export default function ResourceTabs({ fixture }: { fixture: { label: string; tabs: Array<{ id: string; label: string; panelText: string }> } }) {" +
    " return <main style={{ gap: \"var(--pack-spacing-gap)\" }}>{fixture.label}{fixture.tabs.map(tab => <section key={tab.id}>{tab.id}{tab.label}{tab.panelText}</section>)}</main>; }";
  const generated = buildPackConsumerKit(candidate);
  const example = generated.files.find((file) =>
    file.path === generated.manifest.components![0]!.examplePath)!.content;
  assert.match(example, /fixture=\{\{.*"label".*"tabs"/u);
  assert.doesNotMatch(example, /\{\.\.\.\{"label"/u);
  assert.match(example, /Synthetic id 1-1/u);
  assert.match(example, /Synthetic id 1-2/u);
  assert.match(example, /Synthetic id 2-1/u);
  assert.match(example, /Synthetic id 2-2/u);

  let draft!: PackDraftPackageV1;
  const service = new PackBuildService({
    resolveDirectory: process.cwd(),
    loadEsbuild: async () => esbuild,
  });
  const store = {
    async saveDraft(_snapshot: PackWorkspaceSnapshotV1, value: PackDraftPackageV1) { draft = value; },
  } as unknown as PackStore;
  const second = new PackCreatorService(snapshot, {
    model: { isModelAvailable: () => true, generatePackCandidate: async () => candidate },
    evidenceReader: { read: async (receipt) =>
      makeEvidenceMap(snapshot.selectedEvidence).get(receipt.evidenceId)! },
    store,
  });
  second.start({ binding: makeBinding(snapshot), review: makeReview(snapshot) });
  for (let attempt = 0; attempt < 100 &&
      second.currentSnapshot().request?.status !== "completed"; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.equal(second.currentSnapshot().request?.status, "completed",
    JSON.stringify(second.currentSnapshot().findings));
  await second.saveDraft(makeBinding(second.currentSnapshot()));
  const built = await service.build(second.currentSnapshot(), draft, new AbortController().signal);
  assert.equal(built.result.status, "succeeded", JSON.stringify(built.result));
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const files = new Map(built.draftPackage.files.map((file) => [file.path, file.bytes]));
    await page.route("http://offline.test/**", async (route) => {
      const filePath = new URL(route.request().url()).pathname.slice(1);
      const bytes = files.get(filePath);
      if (!bytes) return route.fulfill({ status: 404, body: "missing" });
      await route.fulfill({
        status: 200,
        contentType: filePath.endsWith(".css") ? "text/css" : "text/javascript",
        body: Buffer.from(bytes),
      });
    });
    await page.setContent('<main id="offline-root"></main>');
    const rendered = await page.evaluate(async () => {
      const moduleUrl = "http://offline.test/build/overview.js";
      const kit = await import(moduleUrl);
      const stop = kit.renderConsumerExample(0, document.getElementById("offline-root"));
      await new Promise((resolve) => setTimeout(resolve, 20));
      const text = document.getElementById("offline-root")?.textContent ?? "";
      stop();
      return text;
    });
    assert.match(rendered, /Synthetic id 1-1/u);
    assert.match(rendered, /Synthetic id 2-2/u);
    assert.doesNotMatch(rendered, /Captured private/u);
  } finally {
    await browser.close();
  }
});

test("empty template regions emit no literal null text", () => {
  const { candidate } = consumerCandidate();
  const patterns = JSON.parse(candidate.files.find((file) =>
    file.path === "design/patterns.json")!.content);
  patterns.patterns[0].layouts[0].placements = [];
  patterns.patterns[0].layouts[0].regions[0].componentPlacementIds = [];
  patterns.patterns[0].layouts[0].regions[1].componentPlacementIds = [];
  candidate.files.find((file) => file.path === "design/patterns.json")!.content =
    JSON.stringify(patterns);
  const { files, manifest } = buildPackConsumerKit(candidate);
  const source = files.find((file) => file.path === manifest.templates![0]!.sourcePath)!.content;
  assert.doesNotMatch(source, /<>null<\/>/u);
  assert.match(source, /\?\? null/u);
});

test("examples and templates pass initialState to a component that reads a state prop", () => {
  const { candidate } = consumerCandidate();
  const component = candidate.components[0]!;
  component.initialState = { selection: "recent" };
  candidate.files.find((file) => file.path === component.sourceEntry)!.content =
    "export default function Tabs({ fixture, state }: { fixture: { label: string }; state: { selection: string } }) {" +
    " return <main>{fixture.label}{state.selection}</main>; }";
  const { files, manifest } = buildPackConsumerKit(candidate);
  const example = files.find((file) => file.path === manifest.components![0]!.examplePath)!.content;
  const template = files.find((file) => file.path === manifest.templates![0]!.sourcePath)!.content;
  assert.match(example, /state=\{\{"selection":"recent"\}\}/u);
  assert.match(template, /state=\{\{"selection":"recent"\}\}/u);

  candidate.files.find((file) => file.path === component.sourceEntry)!.content =
    "export default function Tabs({ fixture }: { fixture: { label: string } }) { return <main>{fixture.label}</main>; }";
  const plain = buildPackConsumerKit(candidate);
  assert.doesNotMatch(plain.files.find((file) =>
    file.path === plain.manifest.templates![0]!.sourcePath)!.content, /state=\{/u);
});

test("checks new offline composition separately from capture fidelity", () => {
  const { candidate } = consumerCandidate();
  const { manifest } = buildPackConsumerKit(candidate);
  const patterns = JSON.parse(candidate.files.find((file) =>
    file.path === "design/patterns.json")!.content);
  const composition = {
    patternId: "resource-list",
    profileId: "desktop-light",
    regions: [
      { regionId: "heading", componentIds: [] },
      { regionId: "content", componentIds: ["overview"] },
    ],
    gaps: [{ tokenId: "spacing-gap", value: 16 }],
    validation: {
      invalid: true,
      recovered: true,
      fieldIds: ["content-placement"],
      errorMessage: "Enter a resource name.",
    },
  };
  assert.deepEqual(checkPackConsumerComposition(patterns, {
    tokens: manifest.tokens!,
  }, composition), { status: "passing", differences: [] });
  assert.deepEqual(checkPackConsumerComposition(patterns, {
    tokens: manifest.tokens!,
  }, { ...composition, regions: [...composition.regions].reverse() }), {
    status: "differences-found",
    differences: ["regions:order"],
  });
  assert.deepEqual(checkPackConsumerComposition(patterns, {
    tokens: manifest.tokens!,
  }, { ...composition, gaps: [{ tokenId: "spacing-gap", value: 20 }] }), {
    status: "differences-found",
    differences: ["gap:spacing-gap:value"],
  });
  assert.deepEqual(checkPackConsumerComposition(patterns, {
    tokens: manifest.tokens!,
  }, { ...composition, validation: {
    invalid: true,
    recovered: true,
    fieldIds: ["missing-field"],
    errorMessage: "",
  } }), {
    status: "differences-found",
    differences: ["form:field", "form:error-message"],
  });
  assert.deepEqual(checkPackConsumerComposition(patterns, {
    tokens: manifest.tokens!,
  }, { ...composition, gaps: [], validation: null }), {
    status: "differences-found",
    differences: ["gap:spacing-gap:missing", "form:validation-recovery"],
  });
});

test("builds generated consumer examples with the pinned offline Pack compiler", async () => {
  const { snapshot, candidate } = consumerCandidate();
  const evidence = makeEvidenceMap(snapshot.selectedEvidence);
  let draft: PackDraftPackageV1 | undefined;
  const creator = new PackCreatorService(snapshot, {
    model: {
      isModelAvailable: () => true,
      generatePackCandidate: async () => candidate,
    },
    evidenceReader: { read: async (receipt) => evidence.get(receipt.evidenceId)! },
    store: {
      async saveDraft(_snapshot: PackWorkspaceSnapshotV1, value: PackDraftPackageV1) { draft = value; },
    } as unknown as PackStore,
  });
  creator.start({ binding: makeBinding(snapshot), review: makeReview(snapshot) });
  for (let attempt = 0; attempt < 100 &&
      creator.currentSnapshot().request?.status !== "completed"; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const generated = creator.currentSnapshot();
  assert.equal(generated.request?.status, "completed", JSON.stringify(generated.findings));
  await creator.saveDraft(makeBinding(generated));
  assert.ok(draft);
  const service = new PackBuildService({
    resolveDirectory: process.cwd(),
    loadEsbuild: async () => esbuild,
  });
  const outcome = await service.build(generated, draft, new AbortController().signal);
  assert.equal(outcome.result.status, "succeeded", JSON.stringify(outcome.result));
  const overviewBuild = outcome.draftPackage.files.find((file) =>
    file.path === "build/overview.js");
  assert.ok(overviewBuild);
  assert.match(Buffer.from(overviewBuild.bytes).toString("utf8"), /consumerExamples/u);
  assert.ok(outcome.draftPackage.files.some((file) => file.path === "consumer/manifest.json"));
  let previewOpened = false;
  const previewHost = new PackPreviewHost({
    isolation: {
      async launch(request) {
        previewOpened = true;
        return {
          binding: request.binding,
          generation: request.generation,
          identity: "actual-build-preview",
          pipe: {
            read: async () => new Promise<Uint8Array | null>(() => undefined),
            write: async () => undefined,
            close: async () => undefined,
          },
          terminateAndWait: async () => true,
        } satisfies PackPreviewProcessLeaseV1;
      },
    },
    isCurrent: () => true,
    onEvent: () => undefined,
    onClosed: () => undefined,
    setInterval: () => 1 as unknown as ReturnType<typeof setInterval>,
    clearInterval: () => undefined,
  });
  const previewService = new PackCreatorService({
    ...generated,
    build: outcome.result,
  }, {
    model: {
      isModelAvailable: () => true,
      generatePackCandidate: async () => candidate,
    },
    evidenceReader: { read: async () => { throw new Error("No evidence read is expected."); } },
    store: {} as PackStore,
    previewHost,
  }, outcome.draftPackage);
  await previewService.requestPreview(
    makeBinding({ ...generated, build: outcome.result }),
    "overview",
    "desktop-light",
  );
  assert.equal(previewOpened, true);

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const files = new Map(outcome.draftPackage.files.map((file) => [file.path, file.bytes]));
    await page.route("http://offline.test/**", async (route) => {
      const url = new URL(route.request().url());
      const filePath = url.pathname.slice(1);
      const bytes = files.get(filePath);
      if (!bytes) return route.fulfill({ status: 404, body: "missing" });
      await route.fulfill({
        status: 200,
        contentType: filePath.endsWith(".css") ? "text/css" : "text/javascript",
        body: Buffer.from(bytes),
      });
    });
    await page.setContent('<main id="offline-root"></main>');
    const rendered = await page.evaluate(async () => {
      const moduleUrl = "http://offline.test/build/overview.js";
      const kit = await import(moduleUrl);
      const stop = kit.renderConsumerExample(0, document.getElementById("offline-root"));
      await new Promise((resolve) => setTimeout(resolve, 20));
      const text = document.getElementById("offline-root")?.textContent ?? "";
      stop();
      return text;
    });
    assert.equal(rendered, "Synthetic title 1Synthetic title 2");
  } finally {
    await browser.close();
  }
});

test("builds and mounts a multi-component saved page layout with supplied capture fixtures", async () => {
  const { snapshot, candidate } = consumerCandidate();
  const header = structuredClone(candidate.components[0]!);
  header.componentId = "header";
  header.name = "Header";
  header.sourceEntry = "src/Header.tsx";
  header.stylePaths = ["src/header.css"];
  header.dependencies.tokens = [];
  candidate.components.push(header);
  candidate.files.push(
    {
      path: "src/Header.tsx",
      role: "source",
      content:
        'export default function Header({ fixture }: { fixture: { title: string } }) { return <header>{fixture.title}</header>; }',
    },
    { path: "src/header.css", role: "style", content: "header { display: block; }" },
  );
  const patternsFile = candidate.files.find((file) => file.path === "design/patterns.json")!;
  const patterns = JSON.parse(patternsFile.content);
  patterns.patterns[0].componentIds = ["header", "overview"];
  patterns.patterns[0].layouts[0].stateId = "page-default";
  patterns.patterns[0].evidence[0].stateId = "page-default";
  const expandedLayout = structuredClone(patterns.patterns[0].layouts[0]);
  expandedLayout.stateId = "page-expanded";
  expandedLayout.regions[1].spacingTokenIds = ["spacing-expanded"];
  expandedLayout.placements[0].bounds.x = 48;
  patterns.patterns[0].layouts.push(expandedLayout);
  patterns.patterns[0].tokenIds.push("spacing-expanded");
  patterns.patterns[0].evidence.push({
    ...patterns.patterns[0].evidence[0],
    stateId: "page-expanded",
  });
  patterns.patterns[0].layouts[0].regions[0].componentPlacementIds = ["heading-placement"];
  patterns.patterns[0].layouts[0].placements.push({
    placementId: "heading-placement",
    componentId: "header",
    regionId: "heading",
    variantId: null,
    stateId: "default",
    order: 0,
    bounds: { x: 0, y: 0, width: 1280, height: 64 },
  });
  expandedLayout.regions[0].componentPlacementIds = ["heading-placement"];
  expandedLayout.placements.push({
    placementId: "heading-placement",
    componentId: "header",
    regionId: "heading",
    variantId: null,
    stateId: "default",
    order: 0,
    bounds: { x: 0, y: 0, width: 1280, height: 64 },
  });
  patternsFile.content = JSON.stringify(patterns);
  candidate.files.push({
    path: "design/spacing-expanded.json",
    role: "tokens",
    content: JSON.stringify({ tokenId: "spacing-expanded", value: "48px" }),
  });
  candidate.components[0]!.dependencies.tokens.push("design/spacing-expanded.json");

  const evidence = makeEvidenceMap(snapshot.selectedEvidence);
  let draft: PackDraftPackageV1 | undefined;
  const creator = new PackCreatorService(snapshot, {
    model: {
      isModelAvailable: () => true,
      generatePackCandidate: async () => candidate,
    },
    evidenceReader: { read: async (receipt) => evidence.get(receipt.evidenceId)! },
    store: {
      async saveDraft(_snapshot: PackWorkspaceSnapshotV1, value: PackDraftPackageV1) {
        draft = value;
      },
    } as unknown as PackStore,
  });
  creator.start({ binding: makeBinding(snapshot), review: makeReview(snapshot) });
  for (let attempt = 0; attempt < 100 &&
      creator.currentSnapshot().request?.status !== "completed"; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const generated = creator.currentSnapshot();
  assert.equal(generated.request?.status, "completed", JSON.stringify(generated.findings));
  await creator.saveDraft(makeBinding(generated));
  const outcome = await new PackBuildService({
    resolveDirectory: process.cwd(),
    loadEsbuild: async () => esbuild,
  }).build(generated, draft!, new AbortController().signal);
  assert.equal(outcome.result.status, "succeeded", JSON.stringify(outcome.result));
  const overviewCss = outcome.draftPackage.files.find((file) =>
    file.path === "build/overview.css")?.bytes ?? new Uint8Array();
  const patternCss = outcome.draftPackage.files.find((file) =>
    file.path === "build/pattern-resource-list-template.css")?.bytes ?? new Uint8Array();
  assert.doesNotMatch(new TextDecoder().decode(overviewCss), /header\s*\{[^}]*display/u);
  assert.match(new TextDecoder().decode(patternCss), /header\s*\{[^}]*display/u);
  assert.match(new TextDecoder().decode(patternCss),
    /data-layout="desktop-light::page-expanded"\]\s+\.pack-region-content\{position:absolute;[^}]*top:64px;width:1280px;height:736px;display:flex;gap:/u);
  assert.match(new TextDecoder().decode(patternCss),
    /data-layout="desktop-light::page-expanded"\]\s+\.pack-placement-content-placement\{position:absolute;[^}]*left:48px;top:16px;/u);
  const templateSource = outcome.draftPackage.files.find((file) =>
    file.path === "consumer/templates/resource-list-template.tsx")?.bytes ?? new Uint8Array();
  assert.match(new TextDecoder().decode(templateSource),
    /<section className="pack-region-content" id="content" data-region="content" data-region-role="[^"]+">/u);
  const virtualRoot = path.resolve(".pack-consumer-typecheck");
  const normalized = (fileName: string) => fileName.replaceAll("\\", "/");
  const typeFiles = new Map<string, string>();
  for (const file of outcome.draftPackage.files) {
    if (/\.(?:tsx?|d\.ts)$/u.test(file.path)) {
      typeFiles.set(normalized(path.resolve(virtualRoot, file.path)),
        new TextDecoder().decode(file.bytes));
    }
  }
  const cssDeclarations = path.resolve(virtualRoot, "css.d.ts");
  typeFiles.set(normalized(cssDeclarations), 'declare module "*.css";');
  const templatePath = path.resolve(
    virtualRoot,
    "consumer/templates/resource-list-template.tsx",
  );
  const examplePath = path.resolve(
    virtualRoot,
    "consumer/examples/resource-list-template.tsx",
  );
  const options: ts.CompilerOptions = {
    noEmit: true,
    strict: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    jsx: ts.JsxEmit.ReactJSX,
  };
  const baseHost = ts.createCompilerHost(options);
  const host: ts.CompilerHost = {
    ...baseHost,
    fileExists: (fileName) => typeFiles.has(normalized(fileName)) || baseHost.fileExists(fileName),
    readFile: (fileName) => typeFiles.get(normalized(fileName)) ?? baseHost.readFile(fileName),
    getSourceFile: (fileName, languageVersion) => {
      const source = typeFiles.get(normalized(fileName));
      return source === undefined
        ? baseHost.getSourceFile(fileName, languageVersion)
        : ts.createSourceFile(fileName, source, languageVersion, true);
    },
    resolveModuleNames: (moduleNames, containingFile) => moduleNames.map((moduleName) => {
      if (moduleName.startsWith(".")) {
        const base = normalized(path.resolve(path.dirname(containingFile), moduleName));
        const exact = [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]
          .map(normalized)
          .find((fileName) => typeFiles.has(fileName));
        if (exact) return { resolvedFileName: exact, extension: ts.Extension.Tsx };
      }
      return ts.resolveModuleName(moduleName, containingFile, options, host).resolvedModule;
    }),
  };
  const program = ts.createProgram([templatePath, examplePath, cssDeclarations], options, host);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  assert.equal(
    diagnostics.length,
    0,
    diagnostics.map((diagnostic) =>
      `${diagnostic.file?.fileName}:${diagnostic.file && diagnostic.start !== undefined ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line + 1 : 0}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`).join("\n"),
  );
  let previewInput: import("../src/main/pack-preview-host.js").PackPreviewHostOpenV1 | undefined;
  const previewService = new PackCreatorService({
    ...generated,
    build: outcome.result,
    preview: { schemaVersion: 1, status: "not-run" },
  }, {
    model: {
      isModelAvailable: () => true,
      generatePackCandidate: async () => candidate,
    },
    evidenceReader: { read: async () => { throw new Error("No evidence read is expected."); } },
    store: {} as PackStore,
    previewHost: {
      async open(input) {
        previewInput = input;
        return {
          binding: input.binding,
          send: () => {},
          close: async () => {},
        };
      },
      closeBinding: async () => {},
    },
  }, outcome.draftPackage);
  await previewService.requestPatternPreview(
    makeBinding({ ...generated, build: outcome.result }),
    "resource-list",
    "desktop-light",
    "page-expanded",
    {
      overview: { title: "Captured body" },
      header: { title: "Captured heading" },
    },
  );
  const patternBinding = previewService.currentSnapshot().preview;
  assert.equal(patternBinding.status, "initializing");
  if (patternBinding.status === "initializing") {
    previewService.handlePreviewEvent({
      schemaVersion: 1,
      binding: patternBinding.binding,
      kind: "ready",
      componentId: previewInput!.component.componentId,
    });
  }
  assert.ok(previewService.currentPatternPreviewBinding(
    "resource-list",
    "desktop-light",
    "page-expanded",
  ));
  assert.equal(previewService.currentPatternPreviewBinding(
    "resource-list",
    "desktop-light",
    "page-default",
  ), null);
  assert.equal(previewInput?.consumerExample?.index, 2);
  assert.deepEqual(previewInput?.consumerExample?.componentFixtures, {
    overview: { title: "Captured body" },
    header: { title: "Captured heading" },
  });
  assert.equal(previewInput?.entryPath, "build/pattern-resource-list-template.js");

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const files = new Map(outcome.draftPackage.files.map((file) => [file.path, file.bytes]));
    await page.route("http://offline.test/**", async (route) => {
      const url = new URL(route.request().url());
      const bytes = files.get(url.pathname.slice(1));
      if (!bytes) return route.fulfill({ status: 404, body: "missing" });
      await route.fulfill({
        status: 200,
        contentType: url.pathname.endsWith(".css") ? "text/css" : "text/javascript",
        body: Buffer.from(bytes),
      });
    });
    await page.setContent('<main id="pack-preview-root"></main>');
    const patternCssText = new TextDecoder().decode(patternCss);
    await page.addStyleTag({ content: patternCssText });
    await page.evaluate("globalThis.__name = (value) => value");
    const rendered = await page.evaluate(async () => {
      const moduleUrl = "http://offline.test/build/pattern-resource-list-template.js";
      const kit = await import(moduleUrl);
      const bridge = {
        onCommand: () => () => {},
        emitEvent: () => {},
      };
      const stop = kit.mountPackConsumerExample(
        bridge,
        { workspaceId: "workspace-main" },
        2,
        {
          header: { title: "Captured heading" },
          overview: { title: "Captured body" },
        },
        "desktop-light",
        "page-expanded",
      );
      await new Promise((resolve) => setTimeout(resolve, 30));
      const root = document.getElementById("pack-preview-root")!;
      const result = {
        text: root.textContent,
        placements: root.querySelectorAll("[data-pack-component]").length,
        componentIds: Array.from(root.querySelectorAll("[data-pack-component]"))
          .map((item) => item.getAttribute("data-pack-component")),
        selectedLayout: root.querySelector("[data-layout]")?.getAttribute("data-layout"),
        selectedGap: getComputedStyle(root.querySelector(".pack-region-content")!)
          .gap,
      };
      stop();
      return result;
    });
    assert.equal(rendered.text, "Captured headingCaptured body");
    assert.equal(rendered.placements, 2);
    assert.deepEqual(rendered.componentIds, ["header", "overview"]);
    assert.equal(rendered.selectedLayout, "desktop-light::page-expanded");
    assert.equal(rendered.selectedGap, "48px");
  } finally {
    await browser.close();
  }
});

test("generated form keeps repeated component ownership, current steps, and action roles", async () => {
  const { candidate } = consumerCandidate();
  const original = candidate.components[0]!;
  const field = (componentId: string) => ({
    ...structuredClone(original),
    componentId,
    name: componentId,
    sourceEntry: `src/${componentId}.tsx`,
    stylePaths: [],
    dependencies: { shells: [], tokens: [], themes: [], layouts: [], icons: [] },
    fixtureSchema: {
      type: "object" as const,
      properties: { label: { type: "string" as const, minLength: 1, maxLength: 100 } },
      required: ["label"],
      additionalProperties: false as const,
    },
    testFixtures: [{
      fixtureId: "synthetic", purpose: "test-data" as const, values: { label: "Synthetic" },
    }],
  });
  candidate.components = [
    field("select-field"),
    field("text-field"),
    field("action"),
  ];
  candidate.files = candidate.files.filter((file) => file.path === "design/patterns.json");
  const sources = {
    "select-field": '<label>{fixture.label}<select><option>One</option></select></label>',
    "text-field": '<label>{fixture.label}<input /></label>',
    action: '<button type="button">{fixture.label}</button>',
  };
  for (const component of candidate.components) {
    candidate.files.push({
      path: component.sourceEntry, role: "source",
      content: `import React from "react"; export default function Component({ fixture }: { fixture: { label: string } }) { return <div data-component-id="${component.componentId}" style={{ height: 40 }}>${sources[component.componentId as keyof typeof sources]}</div>; }`,
    });
  }
  const patterns = JSON.parse(candidate.files.find((file) => file.path === "design/patterns.json")!.content);
  const layout = patterns.patterns[0].layouts[0];
  layout.regions = [{
    regionId: "basics", role: "form", parentRegionId: null, order: 0,
    bounds: { x: 0, y: 0, width: 700, height: 500 }, columns: 1,
    alignment: "stretch", density: "comfortable", scroll: "none", sticky: false,
    spacingTokenIds: [], componentPlacementIds: ["first", "second", "third", "fourth", "back", "cancel", "next"],
  }];
  layout.regions.push({
    regionId: "nested", role: "content", parentRegionId: "basics", order: 1,
    bounds: { x: 0, y: 0, width: 700, height: 500 }, columns: 1,
    alignment: "stretch", density: "comfortable", scroll: "none", sticky: false,
    spacingTokenIds: [], componentPlacementIds: ["first"],
  });
  const placement = (placementId: string, componentId: string, order: number, variantId: string | null = null) => ({
    placementId, componentId, regionId: "basics", variantId, stateId: "default", order,
    bounds: { x: 0, y: order * 50, width: 400, height: 40 },
  });
  layout.placements = [
    placement("first", "select-field", 0, "first-variant"),
    placement("second", "select-field", 1, "second-variant"),
    placement("third", "select-field", 2, "third-variant"),
    placement("fourth", "text-field", 3),
    placement("back", "action", 4), placement("cancel", "action", 5), placement("next", "action", 6),
  ];
  layout.placements[0]!.regionId = "nested";
  layout.regions[0].componentPlacementIds = layout.regions[0].componentPlacementIds.filter((id: string) => id !== "first");
  layout.form = {
    groups: ["first", "second", "third", "fourth"].map((field, order) => ({
      groupId: order === 3 ? "basics" : `group-${order + 1}`, name: order === 3 ? 'Choose "Basics"' : `Group ${order + 1}`,
      order, fieldPlacementIds: [field],
    })),
    steps: [{
      stepId: "basics", name: 'Choose "Basics"', order: 0, current: true,
      groupIds: ["group-1", "group-2", "group-3", "basics"],
      navigationActionPlacementIds: ["next"],
    }, {
      stepId: "empty-step", name: "Empty step", order: 1, current: false,
      groupIds: ["empty"], navigationActionPlacementIds: [],
    }],
    fields: ["first", "second", "third", "fourth"].map((placementId) => ({
      placementId, labelPlacement: "top", requiredMarkerPosition: null, width: 400, column: 1,
      helpPosition: null, validationPosition: null, spacingTokenIds: [], states: ["empty"],
    })),
    actions: ["back", "cancel", "next"].map((placementId, order) => ({
      placementId, role: order === 2 ? "primary" : "secondary", order, placement: "action-area",
    })),
  };
  layout.form.groups.push({ groupId: "empty", name: "Empty", order: 4, fieldPlacementIds: [] });
  patterns.patterns[0].componentIds = candidate.components.map((component) => component.componentId);
  patterns.patterns[0].tokenIds = [];
  patterns.patterns[0].type = "wizard";
  candidate.files.find((file) => file.path === "design/patterns.json")!.content = JSON.stringify(patterns);
  const generated = buildPackConsumerKit(candidate);
  const sourceFiles = new Map([...candidate.files, ...generated.files].map((file) =>
    [path.resolve(file.path).replaceAll("\\", "/"), file]));
  const output = await esbuild.build({
    stdin: {
      contents: 'import React from "react"; import { createRoot } from "react-dom/client"; import { PackResourceListTemplate } from "./consumer/templates/resource-list-template.tsx"; globalThis.mountGenerated = (fixtures) => { const root = createRoot(document.getElementById("root")); root.render(<PackResourceListTemplate componentFixtures={fixtures} />); return () => root.unmount(); };',
      resolveDir: process.cwd(), loader: "tsx",
    },
    bundle: true, write: false, format: "iife", platform: "browser", jsx: "transform",
    plugins: [{
      name: "generated-form-fixture",
      setup(build) {
        build.onResolve({ filter: /^react/ }, (args) => args.namespace === "generated-form"
          ? build.resolve(args.path, { resolveDir: process.cwd(), kind: args.kind })
          : undefined);
        build.onResolve({ filter: /^\./ }, (args) => {
          const key = path.resolve(args.resolveDir, args.path).replaceAll("\\", "/");
          if (sourceFiles.has(key)) return { path: key, namespace: "generated-form" };
        });
        build.onLoad({ filter: /.*/, namespace: "generated-form" }, (args) => {
          const file = sourceFiles.get(args.path)!;
          return file.role === "style"
            ? { contents: `const style = document.createElement("style"); style.textContent = ${JSON.stringify(file.content)}; document.head.appendChild(style);`, loader: "js" }
            : { contents: file.content, loader: "tsx", resolveDir: path.dirname(args.path) };
        });
      },
    }],
  });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await page.setContent('<style>body { margin: 0; }</style><main id="root"></main>');
    await page.addScriptTag({ content: output.outputFiles[0]!.text });
    await page.evaluate(() => (globalThis as unknown as {
      mountGenerated: (fixtures: Record<string, { label: string }>) => void;
    }).mountGenerated({
      "select-field": { label: "Component fallback" },
      "first": { label: "First" }, "second": { label: "Second" }, "third": { label: "Third" },
      "fourth": { label: "Fourth" }, "back": { label: "Back" }, "cancel": { label: "Cancel" },
      "next": { label: "Next" },
    }));
    await page.waitForSelector("select");
    const form = await page.evaluate(previewStructureScript) as {
      regions: Array<{ regionId: string }>;
      placements: Array<{ placementId: string; componentId: string }>;
      form: { groups: Array<{ groupId: string; fieldPlacementIds: string[] }>; steps: Array<{ stepId: string; current: boolean; groupIds: string[]; navigationActionPlacementIds: string[] }>; actions: Array<{ placementId: string; role: string }> };
    };
    assert.deepEqual(form.regions.map((region) => region.regionId), ["basics", "nested"]);
    assert.equal(await page.locator("select").count(), 3);
    assert.equal(await page.locator("input").count(), 1);
    assert.deepEqual(await page.locator("label").evaluateAll((labels) =>
      labels.sort((left, right) => left.getBoundingClientRect().top - right.getBoundingClientRect().top)
        .map((label) => label.textContent)), ["FirstOne", "SecondOne", "ThirdOne", "Fourth"]);
    assert.doesNotMatch(await page.locator("#root").innerText(), /\)/u);
    assert.deepEqual(form.form.groups.map((group) => group.fieldPlacementIds), [["first"], ["second"], ["third"], ["fourth"], []]);
    assert.equal(form.form.groups.length, 5);
    assert.equal(form.form.steps.length, 2);
    assert.equal(form.form.steps[0]!.stepId, "basics");
    assert.equal(form.form.steps[0]!.current, true);
    assert.deepEqual(form.form.actions, [
      { placementId: "back", role: "secondary", order: 0 },
      { placementId: "cancel", role: "secondary", order: 1 },
      { placementId: "next", role: "primary", order: 2 },
    ]);
    const captured = JSON.parse(await captureComponentSnapshot(page, "#root", "layout"));
    assert.deepEqual(captured.form.groups.map((group: { groupId: string; fieldPlacementIds: string[] }) =>
      [group.groupId, group.fieldPlacementIds]), form.form.groups.map((group) => [group.groupId, group.fieldPlacementIds]));
    assert.deepEqual(captured.form.steps.map((step: { stepId: string; current: boolean }) =>
      [step.stepId, step.current]), [["basics", true], ["empty-step", false]]);
    assert.deepEqual(captured.form.actions.map((action: { placementId: string; role: string }) =>
      [action.placementId, action.role]), [["back", "secondary"], ["cancel", "secondary"], ["next", "primary"]]);
    assert.equal(comparePatternStructure(layout, form).status, "matched", JSON.stringify(comparePatternStructure(layout, form)));
    const swapped = structuredClone(form);
    [swapped.form.groups[0]!.fieldPlacementIds, swapped.form.groups[1]!.fieldPlacementIds] =
      [swapped.form.groups[1]!.fieldPlacementIds, swapped.form.groups[0]!.fieldPlacementIds];
    assert.ok(comparePatternStructure(layout, swapped).differences.some((item) => item.field === "form-group"));
    const wrongNavigation = structuredClone(form);
    wrongNavigation.form.steps[0]!.navigationActionPlacementIds = ["cancel"];
    assert.ok(comparePatternStructure(layout, wrongNavigation).differences.some((item) => item.field === "wizard-step"));
    const wrongComponent = structuredClone(form);
    wrongComponent.placements.find((item) => item.placementId === "first")!.componentId = "text-field";
    assert.ok(comparePatternStructure(layout, wrongComponent).differences.some((item) => item.field === "component-placement"));
    for (const [field, mutate] of [
      ["form-group", (value: typeof form) => { value.form.groups.pop(); }],
      ["wizard-step", (value: typeof form) => { value.form.steps = []; }],
      ["form-action", (value: typeof form) => { value.form.actions[2]!.role = "secondary"; }],
    ] as const) {
      const broken = structuredClone(form);
      mutate(broken);
      assert.ok(comparePatternStructure(layout, broken).differences.some((item) => item.field === field), field);
    }
    const semanticIds = await page.locator("[data-pack-form-group], [data-form-group], fieldset, [data-pack-form-step], [data-wizard-step], [role='step']").evaluateAll((elements) =>
      elements.map((element) => element.id));
    assert.equal(new Set(["basics", ...semanticIds]).size, 8);
  } finally {
    await browser.close();
  }
});

test("accepts reusable field roles and rejects positional array content", () => {
  const { candidate, snapshot } = consumerCandidate();
  const rowSchema = {
    type: "array" as const,
    items: {
      type: "object" as const,
      properties: {
        name: { type: "string" as const, minLength: 1, maxLength: 100 },
        state: { type: "string" as const, minLength: 1, maxLength: 50 },
      },
      required: ["name", "state"],
      additionalProperties: false as const,
    },
    minItems: 1,
    maxItems: 4,
  };
  candidate.components[0]!.fixtureSchema = {
    type: "object",
    properties: {
      title: { type: "string", minLength: 1, maxLength: 100 },
      rows: rowSchema,
    },
    required: ["title", "rows"],
    additionalProperties: false,
  };
  candidate.components[0]!.testFixtures = [{
    fixtureId: "rows-first",
    purpose: "test-data",
    values: { title: "First view", rows: [{ name: "Alpha", state: "Ready" }] },
  }, {
    fixtureId: "rows-second",
    purpose: "test-data",
    values: { title: "Second view", rows: [{ name: "Beta", state: "Waiting" }] },
  }];
  candidate.files.find((file) => file.path === "src/Overview.tsx")!.content =
    'export default function Overview({ title, rows }) { return <main style={{ gap: "var(--pack-spacing-gap)" }}>{title}{rows.map(row => <div key={row.name}>{row.name}{row.state}</div>)}</main>; }';
  const generated = buildPackConsumerKit(candidate);
  const fileMap = new Map([...candidate.files, ...generated.files].map((file) =>
    [file.path, file.content]));
  assert.deepEqual(packConsumerUsabilityFailures(generated.manifest, candidate, fileMap), []);

  candidate.components[0]!.fixtureSchema = {
    type: "object",
    properties: {
      labels: {
        type: "array",
        items: { type: "string", minLength: 1, maxLength: 100 },
        minItems: 2,
        maxItems: 4,
      },
    },
    required: ["labels"],
    additionalProperties: false,
  };
  candidate.components[0]!.testFixtures = [{
    fixtureId: "labels-first",
    purpose: "test-data",
    values: { labels: ["Name", "Status"] },
  }, {
    fixtureId: "labels-second",
    purpose: "test-data",
    values: { labels: ["Owner", "State"] },
  }];
  candidate.files.find((file) => file.path === "src/Overview.tsx")!.content =
    "export default function Overview({ labels }) { return <main><h1>{labels[0]}</h1><span>{labels[1]}</span></main>; }";
  const positional = buildPackConsumerKit(candidate);
  assert.ok(packConsumerUsabilityFailures(
    positional.manifest,
    candidate,
    new Map([...candidate.files, ...positional.files].map((file) => [file.path, file.content])),
  ).some((failure) => /positional array values/u.test(failure)));
  assert.equal(snapshot.candidate, null);
});

test("rejects invalid reusable template shapes and reports their IDs", () => {
  const { candidate } = consumerCandidate();
  const makeFailures = () => {
    const generated = buildPackConsumerKit(candidate);
    return packConsumerUsabilityFailures(
      generated.manifest,
      candidate,
      new Map([...candidate.files, ...generated.files].map((file) => [file.path, file.content])),
    );
  };

  const patterns = JSON.parse(candidate.files.find((file) =>
    file.path === "design/patterns.json")!.content);
  patterns.patterns[0].layouts[0].placements = [];
  candidate.files.find((file) => file.path === "design/patterns.json")!.content =
    JSON.stringify(patterns);
  assert.ok(makeFailures().some((failure) =>
    /resource-list-template.*empty required region/u.test(failure)));

  patterns.patterns[0].layouts[0].placements = [{
    placementId: "content-placement",
    componentId: "overview",
    regionId: "content",
    variantId: null,
    stateId: "default",
    order: 0,
    bounds: { x: 16, y: 80, width: 1248, height: 704 },
  }];
  patterns.patterns[0].layouts[0].regions[0].order = 2;
  patterns.patterns[0].layouts[0].regions[1].order = 1;
  candidate.files.find((file) => file.path === "design/patterns.json")!.content =
    JSON.stringify(patterns);
  assert.ok(makeFailures().some((failure) =>
    /resource-list-template.*region order is invalid/u.test(failure)));

  const pageRegions = patterns.patterns[0].layouts[0].regions;
  pageRegions[0].role = "heading";
  pageRegions[0].order = 0;
  pageRegions[1].order = 1;
  candidate.files.find((file) => file.path === "src/Overview.tsx")!.content =
    "export default function ResourcePage() { return <main><header>Title</header><nav>Menu</nav><section>Content</section></main>; }";
  patterns.patterns[0].layouts[0].regions = [pageRegions[0]!, pageRegions[1]!];
  candidate.files.find((file) => file.path === "design/patterns.json")!.content =
    JSON.stringify(patterns);
  assert.ok(makeFailures().some((failure) =>
    /resource-list-template.*one-off page component/u.test(failure)));
});

test("accepts Azure Portal region layouts and rejects a bad sibling order", () => {
  const { candidate } = consumerCandidate();
  const patterns = JSON.parse(candidate.files.find((file) =>
    file.path === "design/patterns.json")!.content);
  const layout = patterns.patterns[0].layouts[0];
  const base = layout.regions[0];
  layout.regions = [
    ["shell", "shell", null],
    ["breadcrumb", "breadcrumb", null],
    ["header", "header", null],
    ["navigation", "navigation", null],
    ["essentials", "summary", null],
    ["tabs", "navigation", null],
    ["toolbar", "toolbar", null],
    ["filters", "filters", null],
    ["content", "content", null],
  ].map(([regionId, role, parentRegionId], order) => ({
    ...base,
    regionId,
    role,
    parentRegionId,
    order,
    componentPlacementIds: regionId === "content" ? ["content-placement"] : [],
  }));
  layout.placements[0].regionId = "content";
  candidate.files.find((file) => file.path === "design/patterns.json")!.content =
    JSON.stringify(patterns);

  const failures = () => {
    const generated = buildPackConsumerKit(candidate);
    return packConsumerUsabilityFailures(
      generated.manifest,
      candidate,
      new Map([...candidate.files, ...generated.files].map((file) =>
        [file.path, file.content])),
    );
  };
  assert.equal(failures().some((failure) => /region order is invalid/u.test(failure)), false);

  layout.regions[1]!.parentRegionId = "shell";
  layout.regions[2]!.parentRegionId = "shell";
  candidate.files.find((file) => file.path === "design/patterns.json")!.content =
    JSON.stringify(patterns);
  assert.equal(failures().some((failure) => /region order is invalid/u.test(failure)), false);

  [layout.regions[1]!.order, layout.regions[2]!.order] =
    [layout.regions[2]!.order, layout.regions[1]!.order];
  candidate.files.find((file) => file.path === "design/patterns.json")!.content =
    JSON.stringify(patterns);
  assert.ok(failures().some((failure) => /resource-list-template.*region order is invalid/u.test(failure)));
});

test("requires named icons from the pinned Pack and allows composite wrappers", () => {
  const { candidate } = consumerCandidate();
  candidate.dependencies = [{
    packId: "named-icons", version: "1.0.0", contentHash: "b".repeat(64),
  }];
  candidate.components[0]!.dependencies.icons = [{
    packId: "named-icons", iconId: "status-ready",
  }];
  candidate.files.find((file) => file.path === "src/Overview.tsx")!.content =
    'export default function Overview({ title }) { return <main><svg><path d="M1 1L2 2" /></svg>{title}</main>; }';
  const generated = buildPackConsumerKit(candidate, {
    dependencies: candidate.dependencies,
    dependencyIcons: [{
      packId: "named-icons", iconId: "status-ready",
      assetId: "ready-icon", filePath: "dependencies/named-icons/status-ready.svg",
    }],
  });
  const fileMap = new Map([...candidate.files, ...generated.files].map((file) =>
    [file.path, file.content]));
  const failures = packConsumerUsabilityFailures(generated.manifest, candidate, fileMap);
  assert.ok(failures.some((failure) => /raw SVG paths/u.test(failure)));

  const wrapper = structuredClone(candidate.components[0]!);
  wrapper.componentId = "overview-row";
  wrapper.name = "Overview row";
  wrapper.sourceEntry = "src/OverviewRow.tsx";
  candidate.components.unshift(wrapper);
  candidate.files.push({
    path: wrapper.sourceEntry,
    role: "source",
    content: 'import Overview from "./Overview"; export default function ReusableFrame({ title }) { return <section><Overview title={title} /></section>; }',
  });
  const patterns = JSON.parse(candidate.files.find((file) =>
    file.path === "design/patterns.json")!.content);
  patterns.patterns[0].componentIds = ["overview-row", "overview"];
  patterns.patterns[0].layouts[0].placements[0].componentId = "overview-row";
  candidate.files.find((file) => file.path === "design/patterns.json")!.content =
    JSON.stringify(patterns);
  candidate.files.find((file) => file.path === "src/Overview.tsx")!.content =
    'export default function Overview({ title }) { return <div>{title} status-ready</div>; }';
  const composite = buildPackConsumerKit(candidate, {
    dependencies: candidate.dependencies,
    dependencyIcons: [{
      packId: "named-icons", iconId: "status-ready",
      assetId: "ready-icon", filePath: "dependencies/named-icons/status-ready.svg",
    }],
  });
  assert.ok(!packConsumerUsabilityFailures(
    composite.manifest,
    candidate,
    new Map([...candidate.files, ...composite.files].map((file) => [file.path, file.content])),
  ).some((failure) => /one-off page component/u.test(failure)));
});

test("consumer kit rejects references from another scope and preserves dependencies", () => {
  const { candidate } = consumerCandidate();
  candidate.dependencies = [{
    packId: "icon-pack",
    version: "1.2.3",
    contentHash: "a".repeat(64),
  }];
  const { files, manifest } = buildPackConsumerKit(candidate, {
    dependencies: candidate.dependencies,
    dependencyIcons: [],
    componentIconUsage: [],
    templateIconUsage: [],
  });
  assert.deepEqual(manifest.dependencies, candidate.dependencies);
  assert.throws(() => validatePackConsumerManifest(
    { ...manifest, packVersion: "9.9.9" },
    candidate,
    new Map([...candidate.files, ...files].map((file) => [file.path, file.content])),
  ), /identity changed/u);
});

test("pattern preview bootstrap emits host ready, heartbeats, stops on close, and rejects invalid entry paths", async () => {
  const { snapshot, candidate } = consumerCandidate();
  const evidence = makeEvidenceMap(snapshot.selectedEvidence);
  let draft: PackDraftPackageV1 | undefined;
  const creator = new PackCreatorService(snapshot, {
    model: {
      isModelAvailable: () => true,
      generatePackCandidate: async () => candidate,
    },
    evidenceReader: { read: async (receipt) => evidence.get(receipt.evidenceId)! },
    store: {
      async saveDraft(_snapshot: PackWorkspaceSnapshotV1, value: PackDraftPackageV1) { draft = value; },
    } as unknown as PackStore,
  });
  creator.start({ binding: makeBinding(snapshot), review: makeReview(snapshot) });
  for (let attempt = 0; attempt < 100 &&
      creator.currentSnapshot().request?.status !== "completed"; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const generated = creator.currentSnapshot();
  assert.equal(generated.request?.status, "completed", JSON.stringify(generated.findings));
  await creator.saveDraft(makeBinding(generated));
  const outcome = await new PackBuildService({
    resolveDirectory: process.cwd(),
    loadEsbuild: async () => esbuild,
  }).build(generated, draft!, new AbortController().signal);
  assert.equal(outcome.result.status, "succeeded", JSON.stringify(outcome.result));

  const bootstrapBuild = await esbuild.build({
    entryPoints: ["src/main/pack-preview-bootstrap.ts"],
    bundle: true,
    define: { "process.env.NODE_ENV": "\"production\"" },
    platform: "browser",
    format: "iife",
    target: ["chrome132"],
    write: false,
  });
  const bootstrapBytes = bootstrapBuild.outputFiles[0]!.contents;
  const files = new Map(outcome.draftPackage.files.map((file) => [file.path, file.bytes]));
  files.set("preview-bootstrap.js", bootstrapBytes);

  const binding = {
    workspaceId: "workspace-main",
    workspaceRevision: 1,
    requestId: "request-pattern",
    candidateId: generated.candidate!.candidateId,
    candidateRevision: generated.candidate!.revision,
    candidateHash: generated.candidate!.contentHash,
    buildHash: outcome.result.buildHash,
    epoch: 1,
  };

  const browser = await chromium.launch({ headless: true });
  try {
    const runBootstrap = async (config: Record<string, unknown>, holdMs = 0) => {
      const page = await browser.newPage();
      await page.route("http://offline.test/**", async (route) => {
        const filePath = new URL(route.request().url()).pathname.slice(1);
        const bytes = files.get(filePath);
        if (!bytes) return route.fulfill({ status: 404, body: "missing" });
        await route.fulfill({
          status: 200,
          contentType: filePath.endsWith(".css") ? "text/css" : "text/javascript",
          body: Buffer.from(bytes),
        });
      });
      await page.goto("http://offline.test/index.html").catch(() => undefined);
      await page.setContent('<main id="pack-preview-root"></main>');
      await page.evaluate((cfg) => {
        (globalThis as Record<string, unknown>).__name = (value: unknown) => value;
        const events: unknown[] = [];
        const listeners = new Set<(command: unknown) => void>();
        (window as unknown as Record<string, unknown>).__events = events;
        (window as unknown as Record<string, unknown>).__dispatchCommand = (command: unknown) => {
          for (const listener of listeners) listener(command);
        };
        (window as unknown as Record<string, unknown>).packPreviewConfig = cfg;
        (window as unknown as Record<string, unknown>).packPreviewBridge = {
          onCommand(listener: (command: unknown) => void) {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
          emitEvent(event: unknown) {
            events.push(event);
          },
        };
      }, config);
      await page.addScriptTag({ url: "http://offline.test/preview-bootstrap.js", type: "module" });
      if (holdMs > 0) {
        await page.waitForFunction(() => {
          const events = (window as unknown as { __events: Array<{ kind: string }> }).__events;
          return events.filter((event) => event.kind === "heartbeat").length >= 2;
        }, undefined, { timeout: 5000 });
        await page.evaluate((b) => {
          (window as unknown as { __dispatchCommand: (cmd: unknown) => void }).__dispatchCommand({
            schemaVersion: 1,
            binding: b,
            kind: "close",
          });
        }, binding);
        const countAtClose = await page.evaluate(() =>
          (window as unknown as { __events: Array<{ kind: string }> }).__events.filter((e) => e.kind === "heartbeat").length);
        await new Promise((resolve) => setTimeout(resolve, holdMs));
        const countAfterWait = await page.evaluate(() =>
          (window as unknown as { __events: Array<{ kind: string }> }).__events.filter((e) => e.kind === "heartbeat").length);
        const events = await page.evaluate(() =>
          (window as unknown as { __events: unknown[] }).__events);
        await page.close();
        return { events, countAtClose, countAfterWait };
      }
      await page.waitForFunction(() =>
        (window as unknown as { __events: unknown[] }).__events.length > 0, undefined, { timeout: 5000 });
      const events = await page.evaluate(() =>
        (window as unknown as { __events: unknown[] }).__events);
      await page.close();
      return { events, countAtClose: 0, countAfterWait: 0 };
    };

    const patternResult = await runBootstrap({
      binding,
      componentId: "overview",
      entryPath: "build/pattern-resource-list-template.js",
      consumerExample: {
        index: 1,
        componentFixtures: { overview: { title: "Captured pattern" } },
        profileId: "desktop-light",
        stateId: "default",
      },
    }, 1500);
    const firstEvent = patternResult.events[0] as { kind: string; componentId?: string };
    assert.equal(firstEvent.kind, "ready");
    assert.equal(firstEvent.componentId, "overview");
    const heartbeats = patternResult.events.filter((event) =>
      (event as { kind: string }).kind === "heartbeat") as Array<{ sequence: number }>;
    assert.ok(heartbeats.length >= 2);
    assert.equal(heartbeats[0]!.sequence, 1);
    assert.equal(heartbeats[1]!.sequence, 2);
    assert.equal(patternResult.countAfterWait, patternResult.countAtClose);

    const badComponentResult = await runBootstrap({
      binding,
      componentId: "overview",
      entryPath: "build/other.js",
    });
    const badComponentEvent = badComponentResult.events[0] as {
      kind: string;
      reason: { code: string; message: string };
    };
    assert.equal(badComponentEvent.kind, "closed");
    assert.equal(badComponentEvent.reason.code, "preview-crash");
    assert.match(badComponentEvent.reason.message, /invalid/i);

    for (const badPatternEntry of ["build/overview.js", "build/pattern-1bad.js"]) {
      const badPatternResult = await runBootstrap({
        binding,
        componentId: "overview",
        entryPath: badPatternEntry,
        consumerExample: {
          index: 1,
          componentFixtures: { overview: { title: "Captured pattern" } },
        },
      });
      const badPatternEvent = badPatternResult.events[0] as {
        kind: string;
        reason: { code: string; message: string };
      };
      assert.equal(badPatternEvent.kind, "closed");
      assert.equal(badPatternEvent.reason.code, "preview-crash");
      assert.match(badPatternEvent.reason.message, /invalid/i);
    }
  } finally {
    await browser.close();
  }
});
