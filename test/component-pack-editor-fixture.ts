import type { PackWorkspaceSnapshotV1 } from "../src/shared/pack-creator.js";
import { packRuntimeProfileV1, type PackCandidateOutputV1 } from "../src/shared/packs.js";
import { componentFidelityInputKey } from "../src/shared/pack-component-coverage.js";

const profiles = [
  { profileId: "desktop", width: 1440, height: 900, dpr: 1, uiScale: 100 as const, theme: "light" as const },
  { profileId: "narrow", width: 640, height: 900, dpr: 1, uiScale: 100 as const, theme: "light" as const },
];
const stateIds = [
  "default", "hover", "focus-visible", "pressed", "open",
  "selected", "disabled", "invalid", "loading", "empty",
];
const componentNames = [
  ["resource-group-picker", "Resource group picker"],
  ["command-bar", "Command bar"],
  ["resource-grid", "Resource grid"],
  ["validation-message", "Validation message"],
  ["location-selector", "Location selector"],
  ["status-badge", "Status badge"],
  ["breadcrumb", "Breadcrumb"],
  ["wizard-steps", "Wizard steps"],
  ["resource-overview", "Resource overview"],
  ["page-title", "Page title"],
  ["subscription-picker", "Subscription picker"],
  ["storage-name-field", "Storage name field"],
] as const;
const patternDefinitions = [
  ["storage-accounts", "Storage accounts", "list-browse"],
  ["storage-overview", "Storage account overview", "detail-overview"],
  ["create-storage-account", "Create storage account", "wizard"],
  ["networking-settings", "Networking settings", "settings"],
  ["tags-side-panel", "Tags side panel", "side-panel"],
] as const;

const objectSchema = {
  type: "object" as const,
  required: [],
  properties: {},
  additionalProperties: false as const,
};
const stringSchema = { type: "string" as const, minLength: 1, maxLength: 128 };
const components = componentNames.map(([componentId, name], index) => ({
  componentId,
  name,
  sourceEntry: `src/${componentId}.tsx`,
  stylePaths: [`src/${componentId}.css`],
  fixtureSchema: objectSchema,
  stateSchema: objectSchema,
  initialState: { value: "rg-storage-demo" },
  testFixtures: [{
    fixtureId: `${componentId}-sample`,
    purpose: "test-data" as const,
    values: { value: "rg-storage-demo", valueReplaced: true },
  }],
  controls: [{
    controlId: `${componentId}-control`,
    targetId: `${componentId}-target`,
    operation: "select" as const,
    payloadSchema: stringSchema,
    preconditions: [],
    assignments: [{ field: "value", from: { kind: "payload" as const, field: "value" } }],
    visibleResult: { description: `${name} changes local state.`, stateFields: ["value"] },
    semanticTags: [index < 5 ? "inputs" : index < 8 ? "navigation" : index < 10 ? "data-display" : "feedback"],
  }],
  targets: [`${componentId}-target`],
  supportedStates: stateIds.map((stateId) => ({ stateId, values: { stateId } })),
  dependencies: { shells: [], tokens: ["design/values.json"], themes: [], layouts: [], icons: [] },
  evidenceIds: stateIds.map((stateId) => `evidence-${componentId}-${stateId}-desktop`),
  assetIds: [],
}));

const patterns = {
  schemaVersion: 1,
  patterns: patternDefinitions.map(([patternId, name, type], index) => ({
    patternId,
    name,
    type,
    evidence: profiles.map((profile) => ({
      sourceUrl: "https://portal.azure.com",
      evidenceId: `evidence-pattern-${patternId}-${profile.profileId}`,
      profileId: profile.profileId,
      stateId: index === 2 ? "invalid" : "default",
    })),
    layouts: profiles.map((profile) => ({
      profileId: profile.profileId,
      stateId: index === 2 ? "invalid" : "default",
      breakpoint: { minWidth: profile.width, maxWidth: profile.width },
      regions: [{
        regionId: `${patternId}-content`,
        role: index === 2 ? "form" : "content",
        parentRegionId: null,
        order: 0,
        bounds: { x: 0, y: 0, width: profile.width, height: 360 },
        columns: profile.profileId === "narrow" ? 1 : 2,
        alignment: "stretch" as const,
        density: "comfortable" as const,
        scroll: "vertical" as const,
        sticky: false,
        spacingTokenIds: ["space-16"],
        componentPlacementIds: [`${patternId}-placement`],
      }],
      placements: [{
        placementId: `${patternId}-placement`,
        componentId: components[index]?.componentId ?? components[0]!.componentId,
        regionId: `${patternId}-content`,
        variantId: "default",
        stateId: index === 2 ? "invalid" : "default",
        order: 0,
        bounds: { x: 16, y: 16, width: profile.width - 32, height: 40 },
      }],
      form: index === 2 ? {
        groups: [{ groupId: "instance", name: "Instance details", order: 0, fieldPlacementIds: [`${patternId}-placement`] }],
        steps: [
          { stepId: "basics", name: "Basics", order: 0, current: true, groupIds: ["instance"], navigationActionPlacementIds: [] },
          { stepId: "networking", name: "Networking", order: 1, current: false, groupIds: [], navigationActionPlacementIds: [] },
          { stepId: "review", name: "Review", order: 2, current: false, groupIds: [], navigationActionPlacementIds: [] },
        ],
        fields: [{
          placementId: `${patternId}-placement`,
          labelPlacement: "top" as const,
          requiredMarkerPosition: "label-end" as const,
          width: profile.width - 32,
          column: 1,
          helpPosition: "bottom" as const,
          validationPosition: "bottom" as const,
          spacingTokenIds: ["space-8"],
          states: ["empty" as const, "filled" as const, "invalid" as const, "disabled" as const],
        }],
        actions: [],
      } : null,
    })),
    componentIds: [components[index]?.componentId ?? components[0]!.componentId],
    tokenIds: ["space-8", "space-16"],
  })),
};

const designCategories = [
  ["color-neutrals", "Canvas", "#FFFFFF"],
  ["color-brand", "Action", "#006CBE"],
  ["color-semantic", "Success", "#107C10"],
  ["color-states", "Selected fill", "#EBF3FC"],
  ["color-borders", "Control border", "#777777"],
  ["focus-rings", "Keyboard focus", "#0067B8"],
  ["typography", "Body", "Segoe UI · 14 / 20"],
  ["spacing", "Content gap", "16px"],
  ["radius", "Control corner", "4px"],
  ["borders", "Control outline", "1px solid"],
  ["elevation", "Menu shadow", "0 2px 6px #0003"],
  ["layers", "Dialog layer", "400"],
  ["motion", "Menu open", "150ms ease-out"],
  ["icons", "Action icon", "16px outline"],
  ["breakpoints", "Desktop", "1440px"],
  ["density", "Standard row", "36px"],
] as const;
const values = {
  schemaVersion: 1,
  categories: Object.fromEntries(designCategories.map(([id, role, value]) => [
    id,
    [{ role, value, evidenceId: "evidence-resource-group-picker-open-desktop", valueReplaced: id === "typography" }],
  ])),
};
const selectedEvidenceIds = [
  ...components.flatMap((component) => stateIds.map((stateId) =>
    `evidence-${component.componentId}-${stateId}-desktop`)),
  ...patternDefinitions.flatMap(([id]) => profiles.map((profile) =>
    `evidence-pattern-${id}-${profile.profileId}`)),
];
const output: PackCandidateOutputV1 = {
  schemaVersion: 1,
  identity: {
    packId: "azure-storage-portal",
    name: "Azure Storage Portal",
    version: "1.2.0",
    product: { productId: "azure-storage", name: "Azure Storage Portal" },
  },
  compatibility: { runtime: packRuntimeProfileV1, renderProfiles: profiles },
  dependencies: [],
  components,
  files: [
    ...components.flatMap((component) => [
      {
        path: component.sourceEntry,
        role: "source" as const,
        content: `export default function ${component.name.replace(/\W+/gu, "")}(){ return <div className="component" data-demo-target="${component.componentId}">${component.name}</div>; }`,
      },
      {
        path: component.stylePaths[0]!,
        role: "style" as const,
        content: ".component{display:block;border:1px solid #777;background:#fff;color:#242424;padding:6px 8px;border-radius:2px}",
      },
    ]),
    { path: "design/values.json", role: "tokens", content: JSON.stringify(values) },
    { path: "design/patterns.json", role: "layout", content: JSON.stringify(patterns) },
  ],
  selectedEvidenceIds,
  selectedAssetIds: [],
  findings: [],
};

const receipt = (evidenceId: string, profileId: string, stateId: string) => ({
  schemaVersion: 1 as const,
  evidenceId,
  sourceId: "source-portal",
  assetId: null,
  representation: "screenshot" as const,
  filePath: `evidence/${evidenceId}.png`,
  byteCount: 1,
  sha256: "0".repeat(64),
  sourceRevision: 1,
  captureRevision: 1,
  locator: { kind: "public-url" as const, value: "https://portal.azure.com" },
  capturedAt: "2026-11-26T22:30:00.000Z",
  productBuild: "fixture",
  renderProfile: profiles.find((profile) => profile.profileId === profileId)!,
  redaction: "not-required" as const,
  review: "reviewed" as const,
  supplyPurposes: ["local-review" as const],
  provenance: {
    kind: "synthetic-browser-fixture" as const,
    fixtureId: "component-pack-editor",
    workspaceId: "component-editor-fixture",
    workspaceRevision: 1,
    workspaceGeneration: 1,
    browserId: "00000000-0000-4000-8000-000000000000",
    browserOwnerGeneration: 1,
    navigationGeneration: 1,
    captureContext: {
      referenceId: "portal",
      surfaceId: evidenceId.includes("-pattern-")
        ? evidenceId.split("-pattern-")[1]!.split("-")[0]!
        : evidenceId.split("evidence-")[1]!.split("-")[0]!,
      profileId,
      stateDescription: stateId,
      stateId,
    },
  },
});

export function componentPackEditorFixture(): PackWorkspaceSnapshotV1 {
  const fidelity = components.flatMap((component, componentIndex) =>
    stateIds.map((stateId, stateIndex) => ({
      componentId: component.componentId,
      evidenceId: `evidence-${component.componentId}-${stateId}-desktop`,
      profileId: "desktop",
      stateId,
      status: componentIndex === 0 && stateId === "open"
        ? "differences-found" as const
        : componentIndex === 3 && stateId === "focus-visible"
          ? "evidence-missing" as const
          : "matched" as const,
      threshold: 0.01,
      differingPixelRatio: stateIndex === 4 ? 0.0064 : 0.0028,
      differingPixels: stateIndex === 4 ? 64 : 28,
      comparedPixels: 10_000,
      maskedPixelRatio: 0,
      dimensionDelta: { width: 0, height: 0 },
      evidencePaths: componentIndex === 3 && stateId === "focus-visible"
        ? []
        : [`checks/fidelity/fixture-${componentIndex}-${stateId}-preview.png`],
      reason: componentIndex === 0 && stateId === "open"
        ? "The create action moved by 2 pixels."
        : componentIndex === 3 && stateId === "focus-visible"
          ? "Focus-visible capture is missing."
          : null,
      comparedAt: "2026-11-26T22:30:00.000Z",
    })));
  const selectedEvidence = [
    ...components.flatMap((component) => stateIds.map((stateId) =>
      receipt(`evidence-${component.componentId}-${stateId}-desktop`, "desktop", stateId))),
    ...patternDefinitions.flatMap(([id], index) => profiles.map((profile) =>
      receipt(`evidence-pattern-${id}-${profile.profileId}`, profile.profileId,
        index === 2 ? "invalid" : "default"))),
  ].filter((item) => item.evidenceId !== "evidence-validation-message-focus-visible-desktop");
  return {
    schemaVersion: 1,
    workspaceId: "component-editor-fixture",
    revision: 3,
    request: { requestId: "request-fixture", sessionId: null, modelId: "fixture", status: "completed" },
    brief: {
      schemaVersion: 1,
      request: "Build the Azure Storage Component Pack.",
      product: { productId: "azure-storage", name: "Azure Storage Portal" },
      surfaces: [{ surfaceId: "storage", description: "Storage account surfaces" }],
      tasks: [],
      sourceIds: ["source-portal"],
      requestedCompatibility: { runtime: packRuntimeProfileV1, renderProfiles: profiles },
    },
    selectedEvidence,
    plan: null,
    coveragePlan: {
      schemaVersion: 1,
      pages: {
        "list-browse": { status: "planned", patternIds: ["storage-accounts"] },
        "detail-overview": { status: "planned", patternIds: ["storage-overview"] },
        wizard: { status: "planned", patternIds: ["create-storage-account"] },
        settings: { status: "planned", patternIds: ["networking-settings"] },
        "side-panel": { status: "planned", patternIds: ["tags-side-panel"] },
        dialog: { status: "not-present", reason: "No dialogs in the reviewed scope.", evidenceIds: [selectedEvidence[0]!.evidenceId] },
        dashboard: { status: "not-present", reason: "No dashboards in the reviewed scope.", evidenceIds: [selectedEvidence[0]!.evidenceId] },
      },
      components: components.map((component) => ({
        componentId: component.componentId,
        states: Object.fromEntries(stateIds.map((stateId) => [
          stateId,
          stateId === "focus-visible" && component.componentId === "validation-message"
            ? { status: "blocked", reason: "The keyboard state cannot be observed in the saved capture.", evidenceIds: [selectedEvidence[0]!.evidenceId] }
            : { status: "capture", stateId },
        ])),
      })),
    },
    progress: [],
    candidate: {
      candidateId: "candidate-fixture",
      revision: 3,
      contentHash: "f".repeat(64),
      output: structuredClone(output),
    },
    runtime: packRuntimeProfileV1,
    build: null,
    preview: { schemaVersion: 1, status: "not-run" },
    findings: [],
    browser: null,
    fidelity,
    patternFidelity: patternDefinitions.flatMap(([patternId]) => profiles.map((profile) => ({
      patternId,
      evidenceId: `evidence-pattern-${patternId}-${profile.profileId}`,
      profileId: profile.profileId,
      stateId: patternId === "create-storage-account" ? "invalid" : "default",
      status: patternId === "create-storage-account" ? "differences-found" as const : "matched" as const,
      threshold: 0.01,
      differingPixelRatio: patternId === "create-storage-account" ? 0.0064 : 0.0032,
      structureDifferences: patternId === "create-storage-account" ? [{
        field: "component-placement" as const,
        expected: "Storage name → Region",
        actual: "Region → Storage name",
      }] : [],
      evidencePaths: [`checks/fidelity/fixture-pattern-${patternId}-${profile.profileId}-preview.png`],
      reason: patternId === "create-storage-account"
        ? "Field order differs below the pixel limit."
        : null,
      comparedAt: "2026-11-26T22:30:00.000Z",
    }))),
  };
}

export function componentPackCaptureHistoryFixture(): PackWorkspaceSnapshotV1 {
  const snapshot = componentPackEditorFixture();
  const components = snapshot.candidate!.output.components.slice(0, 8);
  snapshot.candidate!.output.components = components;
  snapshot.candidate!.output.compatibility.renderProfiles = [profiles[0]!];
  const design = snapshot.candidate!.output.files.find((item) => item.path === "design/values.json")!;
  const designContent = JSON.parse(design.content);
  for (const [index, entries] of Object.values(designContent.categories).entries()) {
    for (const entry of entries as Array<{ evidenceId: string | null; valueReplaced?: boolean }>) {
      delete entry.valueReplaced;
      if (index >= 7) entry.evidenceId = null;
    }
  }
  design.content = JSON.stringify(designContent);
  const patterns = snapshot.candidate!.output.files.find((item) => item.path === "design/patterns.json")!;
  const patternContent = JSON.parse(patterns.content);
  for (const pattern of patternContent.patterns) {
    pattern.evidence = pattern.evidence.filter((item: { profileId: string }) => item.profileId === "desktop");
    pattern.layouts = pattern.layouts.filter((item: { profileId: string }) => item.profileId === "desktop");
  }
  patterns.content = JSON.stringify(patternContent);
  snapshot.coveragePlan!.components = components.map((component) => ({
    componentId: component.componentId, states: { default: { status: "capture", stateId: "default" } },
  }));
  snapshot.coveragePlan!.buildingBlocks = [{
    blockId: "table-list", status: "supported", componentIds: [components[0]!.componentId],
    patternIds: [], evidenceIds: ["evidence-resource-group-picker-default-desktop"], reason: null,
  }];
  snapshot.fidelity = snapshot.fidelity!.filter((item) => components.some((component) =>
    component.componentId === item.componentId) && item.profileId === "desktop" && item.stateId === "default")
    .map((item) => ({ ...item, status: "matched", reason: null }));
  snapshot.patternFidelity = snapshot.patternFidelity!.filter((item) => item.profileId === "desktop")
    .map((item) => ({ ...item, status: "matched", reason: null, structureDifferences: [] }));
  snapshot.brief.surfaces = [{ surfaceId: "surface-home", description: "Home" }];
  const originals = snapshot.selectedEvidence;
  const important = [
    ...components.map((component) => `evidence-${component.componentId}-default-desktop`),
    ...patternDefinitions.map(([id]) => `evidence-pattern-${id}-desktop`),
    "evidence-resource-group-picker-open-desktop",
  ];
  const history = [...important.map((id) => originals.find((item) => item.evidenceId === id)!),
    ...originals.filter((item) => !important.includes(item.evidenceId)).slice(0, 37 - important.length)];
  snapshot.selectedEvidence = originals.map((item) => {
    const index = history.indexOf(item);
    if (index === -1) return { ...item, representation: "dom" as const };
    const target = components[index]?.componentId;
    const stateId = index < components.length ? "default" : index < 13
      ? index === 10 ? "invalid" : "default" : index % 3 === 0 ? "hover" : "default";
    return {
      ...item,
      ...(target ? {
        captureGeometry: {
          cssWidth: profiles[0]!.width, cssHeight: profiles[0]!.height, pixelRatio: profiles[0]!.dpr,
          crop: { x: 0, y: 0, width: 100, height: 100 },
        },
      } : {}),
      groupId: `group-${index + 1}`,
      review: index < 20 ? "auto-masked" as const : index < 34 ? "reviewed" as const : "rejected" as const,
      autoMask: index < 20 ? {
        version: 1 as const, status: "masked" as const, reason: null, framesChecked: 1, masks: Array.from({ length: 11 }, () => ({
          x: 0, y: 0, width: 10, height: 10, kind: "form-value" as const,
        })),
      } : undefined,
      provenance: item.provenance?.kind === "synthetic-browser-fixture" ? {
        ...item.provenance,
        captureContext: {
          referenceId: "portal", surfaceId: "surface-home", profileId: "desktop",
          stateDescription: stateId === "hover" ? "Hover" : stateId === "invalid" ? "Error" : "Default", stateId,
          ...(target ? { targetId: target } : {}),
        },
      } : undefined,
    };
  }).sort((left, right) => {
    const a = history.findIndex((item) => item.evidenceId === left.evidenceId);
    const b = history.findIndex((item) => item.evidenceId === right.evidenceId);
    return (a < 0 ? 1000 : a) - (b < 0 ? 1000 : b);
  }).filter((item) => item.representation === "screenshot");
  for (const receipt of snapshot.selectedEvidence) {
    if (receipt.evidenceId === "evidence-resource-group-picker-open-desktop" &&
        receipt.provenance?.kind === "synthetic-browser-fixture") {
      receipt.provenance = { ...receipt.provenance, captureContext: {
        referenceId: "portal", surfaceId: "surface-home", profileId: "desktop",
        stateDescription: "Open", stateId: "open",
      } };
    }
  }
  for (const item of snapshot.fidelity) item.inputKey = componentFidelityInputKey(snapshot, item);
  for (const item of snapshot.patternFidelity) item.inputKey = componentFidelityInputKey(snapshot, item);
  return snapshot;
}
