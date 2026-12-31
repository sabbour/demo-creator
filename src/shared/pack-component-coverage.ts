import { z } from "zod";
import { captureIdentityTupleReason } from "./pack-capture-identity.js";
import {
  packCoveragePageTypes, packCoverageStates,
  type PackComponentFidelityResultV1, type PackWorkspaceSnapshotV1,
} from "./pack-creator.js";
import {
  packComponentFullyMaskedEvidenceV1,
  packComponentBuildingBlockTaxonomy,
  packComponentTextOnlyEvidenceV1,
  packFullyMaskedComparisonReasonV1,
  packFullyMaskedComparisonRecoveryV1,
  type PackComponentBuildingBlockId,
} from "./pack-usability.js";
import { isAcceptedPackEvidenceReview, packIdSchema, packPatternsSchemaV1, packTextSchema,
  type PackEvidenceReceiptV1, type PackFormat3Reference } from "./packs.js";

export const packDesignCategories = {
  "color-neutrals": "Neutral colors",
  "color-brand": "Brand colors",
  "color-semantic": "Semantic colors",
  "color-states": "State colors",
  "color-borders": "Border colors",
  "focus-rings": "Focus rings",
  typography: "Typography scale",
  spacing: "Spacing scale",
  radius: "Corner radii",
  borders: "Border widths and styles",
  elevation: "Elevation and shadows",
  layers: "Stacking layers",
  motion: "Motion durations and easing",
  icons: "Iconography",
  breakpoints: "Breakpoints",
  density: "Density",
} as const;

export const packComponentBuildingBlockLabels: Readonly<Record<
  PackComponentBuildingBlockId,
  string
>> = Object.freeze({
  "app-shell": "App shell",
  "top-bar": "Top bar",
  "side-navigation": "Side navigation",
  breadcrumb: "Breadcrumb",
  "page-header": "Page header",
  "toolbar-command-bar": "Toolbar or command bar",
  tabs: "Tabs",
  "table-list": "Table or list",
  filters: "Filters",
  search: "Search",
  "detail-panel": "Detail panel",
  "key-value-summary": "Key-value summary",
  "form-field": "Form field",
  "form-section": "Form section",
  "multi-step-flow": "Multi-step flow",
  "confirmation-dialog": "Confirmation dialog",
  "status-badge": "Status badge",
  "toast-banner": "Toast or banner",
  "empty-state": "Empty state",
  "loading-state": "Loading state",
  "list-page": "List page",
  "detail-overview-page": "Detail or overview page",
  "create-edit-flow-page": "Create or edit flow page",
  "settings-page": "Settings page",
  "dashboard-page": "Dashboard page",
});

/** The record in design/values.json. */
export const packDesignValuesSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  categories: z.partialRecord(z.enum(Object.keys(packDesignCategories) as
    Array<keyof typeof packDesignCategories>), z.array(z.strictObject({
    role: packTextSchema,
    value: z.string().trim().min(1).max(512)
      .refine((value) => !/^(unknown|todo|tbd|n\/a|not (measured|captured|available))$/iu.test(value)),
    evidenceId: packIdSchema.nullable(),
  })).max(128)),
});

const minimumExamples = 1;
const maxComparisons = 128;
const key = (...parts: string[]) => parts.join("\0");
const stateLabels: Record<(typeof packCoverageStates)[number], string> = {
  default: "default",
  hover: "hover",
  "focus-visible": "keyboard focus",
  pressed: "pressed",
  open: "open",
  selected: "selected",
  disabled: "disabled",
  invalid: "error",
  loading: "loading",
  empty: "empty",
};

const displayId = (id: string) => id
  .replaceAll("-", " ")
  .replace(/\b\w/gu, (character) => character.toUpperCase());
const stateLabel = (id: string) => stateLabels[id as keyof typeof stateLabels] ?? id;

function readJson(content?: string): unknown {
  try { return content ? JSON.parse(content) : null; } catch { return null; }
}

const fidelityPolicyVersion = "component-fidelity-policy-v2";

export function isFullViewportCapture(
  geometry: NonNullable<PackEvidenceReceiptV1["captureGeometry"]>,
): boolean {
  const { crop, cssWidth, cssHeight, pixelRatio } = geometry;
  return !crop || (crop.x === 0 && crop.y === 0 &&
    Math.abs(crop.width - Math.round(cssWidth * pixelRatio)) <= 1 &&
    Math.abs(crop.height - Math.round(cssHeight * pixelRatio)) <= 1);
}

type ComponentFidelityCase = { componentId: string; profileId: string; stateId: string };
type ComponentFidelityReceipt = Pick<PackEvidenceReceiptV1,
  "representation" | "captureGeometry" | "provenance" | "renderProfile" | "review" | "autoMask">;
type RenderProfile = NonNullable<PackEvidenceReceiptV1["renderProfile"]>;

function matchesComponentRegion(
  receipt: ComponentFidelityReceipt, item: ComponentFidelityCase, profile: RenderProfile,
): boolean {
  const provenance = receipt.provenance;
  const capture = provenance?.kind !== "accepted-pack" ? provenance?.captureContext : undefined;
  const capturedProfile = receipt.renderProfile;
  return receipt.representation === "screenshot" &&
    receipt.captureGeometry !== undefined && !isFullViewportCapture(receipt.captureGeometry) &&
    capture !== undefined && (capture.targetId ?? capture.surfaceId) === item.componentId &&
    capture.profileId === item.profileId && capturedProfile?.profileId === item.profileId &&
    capturedProfile.width === profile.width && capturedProfile.height === profile.height &&
    capturedProfile.dpr === profile.dpr && capturedProfile.theme === profile.theme &&
    capturedProfile.uiScale === profile.uiScale &&
    (capture.stateId ?? "default") === item.stateId;
}

export function isComponentFidelityEvidence(
  receipt: ComponentFidelityReceipt | undefined, item: ComponentFidelityCase, profile: RenderProfile | undefined,
): boolean {
  return receipt !== undefined && profile !== undefined && isAcceptedPackEvidenceReview(receipt) &&
    matchesComponentRegion(receipt, item, profile);
}

export function componentCaptureGroup<T extends PackFormat3Reference>(
  receipts: readonly T[], screenshot: T,
): T[] | null {
  if (screenshot.representation !== "screenshot" || screenshot.review !== "reviewed" ||
      !screenshot.groupId || screenshot.groupId !== screenshot.evidenceId) return null;
  const group = receipts.filter((item) => item.groupId === screenshot.groupId);
  if (group.filter((item) => item.representation === "screenshot").length !== 1) return null;
  const dom = group.filter((item) => item.representation === "dom");
  const styles = group.filter((item) => item.representation === "styles");
  if (dom.length !== 1 || styles.length !== 1) return null;
  const context = screenshot.provenance && screenshot.provenance.kind !== "accepted-pack"
    ? screenshot.provenance.captureContext : undefined;
  const matching = (item: T) => {
    const other = item.provenance && item.provenance.kind !== "accepted-pack"
      ? item.provenance.captureContext : undefined;
    return item.review === "reviewed" && item.provenance?.kind === screenshot.provenance?.kind &&
      item.sourceId === screenshot.sourceId &&
      item.sourceRevision === screenshot.sourceRevision && item.captureRevision === screenshot.captureRevision &&
      item.capturedAt === screenshot.capturedAt && item.locator.kind === screenshot.locator.kind &&
      item.locator.value === screenshot.locator.value && item.productBuild === screenshot.productBuild &&
      (item.renderProfile === screenshot.renderProfile || Boolean(item.renderProfile && screenshot.renderProfile &&
        item.renderProfile.profileId === screenshot.renderProfile.profileId &&
        item.renderProfile.width === screenshot.renderProfile.width &&
        item.renderProfile.height === screenshot.renderProfile.height &&
        item.renderProfile.dpr === screenshot.renderProfile.dpr &&
        item.renderProfile.theme === screenshot.renderProfile.theme &&
        item.renderProfile.uiScale === screenshot.renderProfile.uiScale)) &&
      (!context || Boolean(other && other.surfaceId === context.surfaceId &&
        other.targetId === context.targetId && other.profileId === context.profileId &&
        (other.stateId ?? "default") === (context.stateId ?? "default")));
  };
  return matching(dom[0]!) && matching(styles[0]!) ? [screenshot, dom[0]!, styles[0]!] : null;
}

export function reviewedCaptureGroupIds(captures: readonly PackFormat3Reference[]): string[] {
  const screenshots = captures.filter((item) => item.representation === "screenshot");
  if (captures.length !== screenshots.length * 3 ||
      screenshots.some((item) => !componentCaptureGroup(captures, item))) return [];
  return screenshots.map((item) => item.evidenceId);
}

export function incompleteCaptureIds({ captureSession, selectedEvidence }: PackWorkspaceSnapshotV1): Set<string> {
  const failed = new Set<string>();
  for (const tuple of captureSession?.tuples ?? []) {
    const group = selectedEvidence.filter((item) => (item.groupId ?? item.evidenceId) === tuple.groupId);
    if (tuple.obsolete || !group.some((item) => item.representation === "dom") ||
        !group.some((item) => item.representation === "styles") ||
        (captureIdentityTupleReason(tuple) && group.some((item) => item.productBuild === "Product build not recorded."))) {
      for (const item of group) failed.add(item.evidenceId);
    }
  }
  return failed;
}

function matchesCaptureSurface(
  targets: string[], surfaceId: string, brief?: PackWorkspaceSnapshotV1["brief"],
): boolean {
  return targets.includes(surfaceId) || !brief?.surfaces.some((surface) => targets.includes(surface.surfaceId));
}

export function componentCaptureLink(
  snapshot: { selectedEvidence: readonly PackEvidenceReceiptV1[];
    brief?: PackWorkspaceSnapshotV1["brief"];
    candidate?: { output: NonNullable<PackWorkspaceSnapshotV1["candidate"]>["output"] } | null },
  evidenceId: string,
): { component: NonNullable<PackWorkspaceSnapshotV1["candidate"]>["output"]["components"][number]; receipts: PackEvidenceReceiptV1[] } | null {
  const output = snapshot.candidate?.output;
  const screenshot = snapshot.selectedEvidence.find((item) => item.evidenceId === evidenceId);
  if (!output || !screenshot || screenshot.representation !== "screenshot") return null;
  const group = componentCaptureGroup(snapshot.selectedEvidence, screenshot);
  if (screenshot.groupId && !group) return null;
  const capture = screenshot.provenance && screenshot.provenance.kind !== "accepted-pack"
    ? screenshot.provenance.captureContext : undefined;
  if (!capture?.targetId) return null;
  if (snapshot.brief && (capture.referenceId !== screenshot.sourceId ||
      !snapshot.brief.surfaces.some((surface) => surface.surfaceId === capture.surfaceId))) return null;
  const stateId = capture.stateId ?? "default";
  if (!screenshot.groupId) {
    const component = output.components.find((item) => item.componentId === capture.targetId &&
      item.targets.includes(capture.surfaceId));
    return component && screenshot.review !== "rejected" ? { component, receipts: [screenshot] } : null;
  }
  const matches = output.components.filter((component) =>
    capture.targetId === component.componentId &&
    matchesCaptureSurface(component.targets, capture.surfaceId, snapshot.brief) &&
    component.supportedStates.some((state) => state.stateId === stateId) &&
    isComponentFidelityEvidence(screenshot, {
      componentId: component.componentId, profileId: capture.profileId, stateId,
    }, output.compatibility.renderProfiles.find((profile) => profile.profileId === capture.profileId)));
  return matches.length === 1 ? { component: matches[0]!, receipts: group! } : null;
}

export function hasComponentFidelityEvidence(
  snapshot: PackWorkspaceSnapshotV1, item: ComponentFidelityCase & { evidenceId: string },
): boolean {
  const output = snapshot.candidate?.output;
  const component = output?.components.find(({ componentId }) => componentId === item.componentId);
  return !!component?.evidenceIds.includes(item.evidenceId) &&
    component.supportedStates.some(({ stateId }) => stateId === item.stateId) &&
    isComponentFidelityEvidence(
      snapshot.selectedEvidence.find(({ evidenceId }) => evidenceId === item.evidenceId),
      item,
      output?.compatibility.renderProfiles.find(({ profileId }) => profileId === item.profileId),
    );
}

export function componentFidelityCaptureAction({ componentId, profileId, stateId }: ComponentFidelityCase): string {
  return `Review and link a saved region for ${componentId} (${stateId}, ${profileId}) if one exists. ` +
    `Otherwise, request that region once with pack_capture_evidence: set targetId to ${componentId}, ` +
    `stateId to ${stateId}, profileId to ${profileId}, and give the region selector on its Pack surface. ` +
    "If the region is unavailable, report the missing capture and continue other work.";
}

function fingerprint(value: string): string {
  let left = 0x811c9dc5;
  let right = 0x9e3779b9;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    left = Math.imul(left ^ code, 0x01000193);
    right = Math.imul(right ^ ((code << 5) | (code >>> 27)), 0x85ebca6b);
  }
  return `${(left >>> 0).toString(16).padStart(8, "0")}${(right >>> 0)
    .toString(16).padStart(8, "0")}`;
}

type ComponentFidelityPixelFacts = Pick<PackComponentFidelityResultV1,
  "status" | "threshold" | "differingPixelRatio" | "differingPixels" | "comparedPixels">;
type ComponentFidelityHotspot = {
  x: number; y: number; width: number; height: number; differingPixels: number;
};
type ComponentFidelitySafeDiagnostic = {
  status: PackComponentFidelityResultV1["status"];
  threshold: number;
  differingPixelRatio: number;
  differingPixels: number;
  comparedPixels: number;
  hotspots: ComponentFidelityHotspot[];
};

const generatedPixelGap = /^The source and isolated preview differ beyond the [\d.]+% pixel limit\.\s*/u;
const generatedPixelDetails =
  /\s*Pixel details: \d+ of \d+ counted pixels differ \([\d.]+%, threshold [\d.]+%\)\.(?: Largest differing image-pixel areas: .*?)?\s*$/u;
const savedHotspot = /x=(\d+), y=(\d+), width=(\d+), height=(\d+), differingPixels=(\d+)/gu;
const percent = (value: number) => String(Number((value * 100).toFixed(6)));

function componentFidelityPixelFacts(
  result: ComponentFidelityPixelFacts,
  hotspots: readonly ComponentFidelityHotspot[] = [],
): { reason: string; diagnostic: ComponentFidelitySafeDiagnostic } | null {
  if (result.status !== "differences-found" ||
      result.differingPixelRatio === null ||
      result.differingPixelRatio <= result.threshold) return null;
  const boxes = [...hotspots].sort((left, right) =>
    right.differingPixels - left.differingPixels).slice(0, 3).map((item) => ({
    ...item,
    x: Math.trunc(item.x), y: Math.trunc(item.y),
    width: Math.trunc(item.width), height: Math.trunc(item.height),
    differingPixels: Math.trunc(item.differingPixels),
  }));
  const location = boxes.length
    ? ` Largest differing image-pixel areas: ${boxes.map((item) =>
        `x=${item.x}, y=${item.y}, width=${item.width}, height=${item.height}, ` +
        `differingPixels=${item.differingPixels}`).join("; ")}.`
    : "";
  return {
    reason: `Pixel details: ${result.differingPixels} of ${result.comparedPixels} counted pixels differ ` +
      `(${percent(result.differingPixelRatio)}%, threshold ${percent(result.threshold)}%).${location}`,
    diagnostic: {
      status: result.status,
      threshold: result.threshold,
      differingPixelRatio: result.differingPixelRatio,
      differingPixels: result.differingPixels,
      comparedPixels: result.comparedPixels,
      hotspots: boxes,
    },
  };
}

function savedComponentFidelityHotspots(reason: string | null): ComponentFidelityHotspot[] {
  const marker = "Pixel details:";
  const start = reason?.lastIndexOf(marker) ?? -1;
  if (start < 0) return [];
  return [...reason!.slice(start).matchAll(savedHotspot)].map((match) => ({
    x: Number(match[1]), y: Number(match[2]), width: Number(match[3]),
    height: Number(match[4]), differingPixels: Number(match[5]),
  }));
}

export function componentFidelityReason(
  result: ComponentFidelityPixelFacts,
  reason: string | null,
  hotspots: readonly ComponentFidelityHotspot[] = [],
): string | null {
  const facts = componentFidelityPixelFacts(result, hotspots.length ? hotspots : savedComponentFidelityHotspots(reason));
  if (!facts) return reason;
  const explanation = reason?.replace(generatedPixelDetails, "").replace(generatedPixelGap, "").trim();
  return [explanation, facts.reason].filter(Boolean).join(" ");
}

export function componentFidelitySafeDiagnostic(
  result: ComponentFidelityPixelFacts & { reason: string | null },
): ComponentFidelitySafeDiagnostic | null {
  return componentFidelityPixelFacts(result, savedComponentFidelityHotspots(result.reason))?.diagnostic ?? null;
}

export function componentFidelityInputKey(
  snapshot: PackWorkspaceSnapshotV1,
  item: { evidenceId: string; profileId: string; stateId: string } & (
    { componentId: string; patternId?: never } |
    { patternId: string; componentId?: never }
  ),
  legacyComponentEvidenceIds = false,
): string {
  const output = snapshot.candidate?.output;
  const receipt = snapshot.selectedEvidence.find((candidate) =>
    candidate.evidenceId === item.evidenceId);
  const component = "componentId" in item
    ? output?.components.find((candidate) => candidate.componentId === item.componentId)
    : null;
  const { evidenceIds: _evidenceIds, ...componentInputs } = component ?? {};
  const patternRecord = output?.files.find((file) => file.path === "design/patterns.json");
  const importableRoles = new Set([
    "source", "style", "tokens", "theme", "layout", "test-fixture",
  ]);
  const files = output?.files.filter((file) =>
    importableRoles.has(file.role) || file.path === "design/patterns.json",
  ) ?? [];
  return fingerprint(JSON.stringify({
    policy: fidelityPolicyVersion,
    ...(item.componentId !== undefined && !hasComponentFidelityEvidence(snapshot, { ...item, componentId: item.componentId })
      ? { invalidComponentEvidence: true } : {}),
    case: {
      ...("componentId" in item ? { componentId: item.componentId } : { patternId: item.patternId }),
      evidenceId: item.evidenceId,
      profileId: item.profileId,
      stateId: item.stateId,
    },
    evidence: receipt ? {
      evidenceId: receipt.evidenceId,
      sha256: receipt.sha256,
      sourceRevision: receipt.sourceRevision,
      captureRevision: receipt.captureRevision,
      representation: receipt.representation,
      review: receipt.review,
      renderProfile: receipt.renderProfile,
      captureGeometry: receipt.captureGeometry ?? null,
      autoMask: receipt.autoMask ?? null,
      provenance: receipt.provenance,
    } : null,
    component: component ? (legacyComponentEvidenceIds ? component : componentInputs) : null,
    pattern: "patternId" in item ? (() => {
      const parsed = readJson(patternRecord?.content) as {
        patterns?: Array<{ patternId: string }>;
      } | null;
      const patterns = Array.isArray(parsed?.patterns) ? parsed.patterns : [];
      return patterns.find((pattern) => pattern.patternId === item.patternId) ?? null;
    })() : null,
    files,
    dependencies: output?.dependencies ?? [],
    runtime: output?.compatibility.runtime ?? null,
    pack: {
      schemaVersion: snapshot.schemaVersion,
    },
  }));
}

export function captureReviewBlocker(snapshot: PackWorkspaceSnapshotV1): string | null {
  return requiredCaptureReviewEvidenceIds(snapshot).length
    ? "Overview: accept or reject pending captures before the final build."
    : null;
}

export function requiredCaptureReviewEvidenceIds(snapshot: PackWorkspaceSnapshotV1): string[] {
  const failed = incompleteCaptureIds(snapshot);
  const plan = snapshot.coveragePlan;
  const output = snapshot.candidate?.output;
  const patterns = packPatternsSchemaV1.safeParse(
    readJson(output?.files.find((file) => file.path === "design/patterns.json")?.content),
  ).data?.patterns ?? [];
  const linkedEvidenceIds = new Set<string>();
  const linkedTargetIds = new Set<string>();
  const linkedSurfaceIds = new Set<string>();
  for (const component of output?.components ?? []) {
    linkedTargetIds.add(component.componentId);
    component.evidenceIds.forEach((id) => linkedEvidenceIds.add(id));
    component.targets.forEach((id) => linkedSurfaceIds.add(id));
  }
  for (const pattern of patterns) {
    linkedTargetIds.add(pattern.patternId);
    pattern.componentIds.forEach((id) => linkedTargetIds.add(id));
    pattern.evidence.forEach((item) => linkedEvidenceIds.add(item.evidenceId));
  }
  for (const page of Object.values(plan?.pages ?? {})) {
    if (page && "evidenceIds" in page) page.evidenceIds.forEach((id) => linkedEvidenceIds.add(id));
    if (page?.status === "planned") page.patternIds.forEach((id) => linkedTargetIds.add(id));
  }
  for (const block of plan?.buildingBlocks ?? []) {
    block.evidenceIds.forEach((id) => linkedEvidenceIds.add(id));
    if (block.status === "supported") {
      block.componentIds.forEach((id) => linkedTargetIds.add(id));
      block.patternIds.forEach((id) => linkedTargetIds.add(id));
    }
  }
  for (const component of plan?.components ?? []) {
    linkedTargetIds.add(component.componentId);
    for (const state of Object.values(component.states)) {
      if (state && "evidenceIds" in state) state.evidenceIds.forEach((id) => linkedEvidenceIds.add(id));
    }
  }
  const pendingGroups = new Set(snapshot.selectedEvidence
    .filter((item) => item.review === "pending" && (item.representation === "dom" || item.representation === "styles"))
    .map((item) => item.groupId));
  return snapshot.selectedEvidence.filter((item) => {
    if (item.representation !== "screenshot" || item.review === "rejected" || failed.has(item.evidenceId)) return false;
    const pending = item.review === "pending" ||
      pendingGroups.has(item.groupId ?? item.evidenceId);
    if (!pending) return false;
    if (!plan) return true;
    const context = item.provenance && item.provenance.kind !== "accepted-pack"
      ? item.provenance.captureContext
      : undefined;
    return linkedEvidenceIds.has(item.evidenceId) ||
      Boolean(context && (
        context.targetId && context.targetId !== context.surfaceId
          ? linkedTargetIds.has(context.targetId)
          : linkedSurfaceIds.has(context.surfaceId) || linkedTargetIds.has(context.surfaceId)
      )) ||
      Boolean(item.groupId && snapshot.selectedEvidence.some((peer) =>
        peer.groupId === item.groupId && linkedEvidenceIds.has(peer.evidenceId)));
  }).map((item) => item.evidenceId);
}

function matchingDurableCapture(
  snapshot: PackWorkspaceSnapshotV1,
  target: {
    targetId: string;
    evidenceIds: readonly string[];
    surfaceIds: readonly string[];
    uniqueSurfaceIds: readonly string[];
    profileId?: string | undefined;
    stateId?: string | undefined;
  },
) {
  return snapshot.selectedEvidence.some((receipt) => {
    const provenance = receipt.provenance;
    const context = provenance && provenance.kind !== "accepted-pack"
      ? provenance.captureContext
      : undefined;
    if (receipt.representation !== "screenshot" ||
        (target.profileId && context?.profileId !== target.profileId) ||
        (target.stateId && (context?.stateId ?? "default") !== target.stateId)) {
      return false;
    }
    const applicableSurface = Boolean(context &&
      (!target.surfaceIds.length || target.surfaceIds.includes(context.surfaceId)));
    return applicableSurface && (
      context?.targetId === target.targetId ||
      target.evidenceIds.includes(receipt.evidenceId)) ||
      Boolean(context &&
        context.targetId === context.surfaceId &&
        target.surfaceIds.includes(context.surfaceId) &&
        target.uniqueSurfaceIds.includes(context.surfaceId));
  });
}

export function componentPackCoverage(snapshot: PackWorkspaceSnapshotV1) {
  const failed = incompleteCaptureIds(snapshot);
  const attempts = snapshot.selectedEvidence.filter((item) => failed.has(item.evidenceId) &&
    item.representation === "screenshot" && item.review !== "rejected");
  if (failed.size) snapshot = { ...snapshot, selectedEvidence: snapshot.selectedEvidence.filter((item) => !failed.has(item.evidenceId)) };
  function retryAction(targets: string[], state?: string, profile?: string, fullViewport = false) {
    for (const item of attempts) {
      const context = item.provenance?.kind === "public-web" && item.provenance.captureContext;
      if (!context || !context.targetId || !targets.includes(context.targetId) || !item.captureGeometry ||
          (state && state !== (context.stateId ?? "default")) || (profile && profile !== context.profileId) ||
          (fullViewport && !isFullViewportCapture(item.captureGeometry)) ||
          context.referenceId !== item.sourceId || !snapshot.brief.sourceIds.includes(context.referenceId) ||
          !snapshot.brief.surfaces.some((surface) => surface.surfaceId === context.surfaceId)) continue;
      const current = snapshot.brief.requestedCompatibility.renderProfiles.find((entry) => entry.profileId === context.profileId);
      if (!current) continue;
      const component = components.get(context.targetId);
      if (component && !matchesCaptureSurface(component.targets, context.surfaceId, snapshot.brief)) continue;
      if (component && !matchesComponentRegion(item, {
        componentId: component.componentId, stateId: context.stateId ?? "default", profileId: context.profileId,
      }, current)) continue;
      const tuple = snapshot.captureSession?.tuples.find((entry) => entry.groupId === item.groupId);
      const reason = tuple && captureIdentityTupleReason(tuple);
      const when = reason === "resource-body-missing" || reason === "document-body-missing"
        ? "after a new approved page load" : "after the page is ready";
      return `Use pack_capture_evidence once ${when} with referenceId ${context.referenceId}, ` +
        `surfaceId ${context.surfaceId}, targetId ${context.targetId}, stateId ${context.stateId ?? "default"}, ` +
        `profileId ${context.profileId}. ` + (!isFullViewportCapture(item.captureGeometry)
          ? "Use a current region selector from browser_snapshot." : "Capture the full viewport.");
    }
    return undefined;
  }
  const plan = snapshot.coveragePlan;
  const output = snapshot.candidate?.output;
  const components = new Map((output?.components ?? []).map((item) => [item.componentId, item]));
  const profiles = output?.compatibility.renderProfiles ?? [];
  const file = (path: string) => readJson(output?.files.find((item) => item.path === path)?.content);
  const patterns = packPatternsSchemaV1.safeParse(file("design/patterns.json")).data?.patterns ?? [];
  const values = packDesignValuesSchemaV1.safeParse(file("design/values.json")).data?.categories;
  const reviewed = new Map(snapshot.selectedEvidence
    .filter((item) => isAcceptedPackEvidenceReview(item) && snapshot.brief.sourceIds.includes(item.sourceId))
    .map((item) => [item.evidenceId, item]));
  const selected = new Set(output?.selectedEvidenceIds);
  const blockers: string[] = [];
  const residualGaps: string[] = [];
  const residualRecoveryActions: string[] = [];
  const fidelityMissing: string[] = [];
  const fidelityActions = new Map<number, string>();
  const optionalGaps: string[] = [];
  const review = captureReviewBlocker(snapshot);
  if (review) blockers.push(review);
  if (!plan) blockers.push("Save a Component Pack coverage plan first.");
  const hasEvidence = (ids: string[]) => ids.length > 0 && ids.every((id) => reviewed.has(id));
  const screenshot = (id: string, profileId: string, stateId: string) => {
    const receipt = reviewed.get(id);
    const capturedState = receipt?.provenance &&
      receipt.provenance.kind !== "accepted-pack"
      ? receipt.provenance.captureContext?.stateId
      : undefined;
    return selected.has(id) && receipt?.representation === "screenshot" &&
      receipt.renderProfile?.profileId === profileId &&
      (capturedState === undefined || capturedState === stateId) ? receipt : undefined;
  };
  const matchesPatternCapture = (
    receipt: PackEvidenceReceiptV1 | undefined,
    patternId: string,
    profileId: string,
    stateId: string,
  ) => {
    const profile = (output?.compatibility.renderProfiles ?? snapshot.brief.requestedCompatibility.renderProfiles)
      .find((item) => item.profileId === profileId);
    const context = receipt?.provenance && receipt.provenance.kind !== "accepted-pack"
      ? receipt.provenance.captureContext
      : undefined;
    return receipt?.representation === "screenshot" && profile && context?.targetId === patternId &&
      snapshot.brief.surfaces.some((surface) => surface.surfaceId === context.surfaceId) &&
      context.profileId === profileId &&
      (context.stateId ?? "default") === stateId &&
      receipt.captureGeometry && isFullViewportCapture(receipt.captureGeometry) &&
      receipt.captureGeometry.cssWidth === profile.width &&
      receipt.captureGeometry.cssHeight === profile.height &&
      receipt.captureGeometry.pixelRatio === profile.dpr &&
      receipt.renderProfile?.width === profile.width &&
      receipt.renderProfile?.height === profile.height &&
      receipt.renderProfile?.dpr === profile.dpr &&
      receipt.renderProfile?.theme === profile.theme &&
      receipt.renderProfile?.uiScale === profile.uiScale;
  };
  const exactPatternScreenshot = (
    pattern: (typeof patterns)[number],
    example: (typeof patterns)[number]["evidence"][number],
  ) => {
    const receipt = screenshot(example.evidenceId, example.profileId, example.stateId);
    return matchesPatternCapture(receipt, pattern.patternId, example.profileId, example.stateId) &&
      pattern.layouts.some((layout) =>
        layout.profileId === example.profileId && layout.stateId === example.stateId)
      ? receipt : undefined;
  };
  const requiredPageGaps: Array<{ itemId: string; missing: string; suggestedNextAction: string }> = [];

  const pages = (Object.keys(packCoveragePageTypes) as Array<keyof typeof packCoveragePageTypes>)
    .map((type) => {
      const label = packCoveragePageTypes[type];
      const entry = plan?.pages[type];
      const captured = patterns.filter((pattern) => pattern.type === type);
      if (entry?.status === "not-present" && !captured.length && hasEvidence(entry.evidenceIds)) {
        return {
          itemId: type, label, count: 0, target: 0,
          note: `Not present on this site: ${entry.reason}`, gap: null,
        };
      }
      let gap: string | null = null;
      if (!entry) {
        optionalGaps.push(`${label}: add a page example when the Pack should cover this page type.`);
      }
      else if (entry.status === "not-present") {
        gap = `${label}: review the absence evidence.`;
      }
      if (entry?.status === "not-present") {
        blockers.push(`${label}: add reviewed absence evidence.`);
      }
      const patternIds = new Set(entry?.status === "planned" ? entry.patternIds : []);
      const requiredPatternIds = entry?.status === "planned"
        ? entry.requiredPatternIds
        : undefined;
      if (requiredPatternIds) {
        const candidates = new Map<string, string[]>();
        for (const patternId of requiredPatternIds) {
          const pattern = captured.find((item) => item.patternId === patternId);
          const matches = pattern
            ? pattern.evidence.flatMap((example) => {
                const receipt = exactPatternScreenshot(pattern, example);
                return receipt ? [receipt.sha256] : [];
              })
            : [];
          candidates.set(patternId, matches);
        }
        const owners = new Map<string, string>();
        // Reassign a shared digest when its current screen has another valid capture.
        const assign = (
          patternId: string,
          seen: Set<string>,
          allocation = owners,
          hashes = candidates.get(patternId) ?? [],
        ): boolean => {
          for (const hash of hashes) {
            if (seen.has(hash)) continue;
            seen.add(hash);
            const owner = allocation.get(hash);
            if (!owner || assign(owner, seen, allocation)) {
              allocation.set(hash, patternId);
              return true;
            }
          }
          return false;
        };
        requiredPatternIds.forEach((patternId) => assign(patternId, new Set()));
        const covered = new Set(owners.values());
        for (const patternId of requiredPatternIds) {
          if (covered.has(patternId)) continue;
          const pattern = captured.find((item) => item.patternId === patternId);
          const reusable = [...reviewed.values()].some((receipt) => {
            const profileId = receipt.renderProfile?.profileId;
            const context = receipt.provenance?.kind !== "accepted-pack"
              ? receipt.provenance?.captureContext : undefined;
            const stateId = context?.stateId ?? "default";
            return profileId &&
              matchesPatternCapture(receipt, patternId, profileId, stateId) &&
              (!pattern || pattern.layouts.some((layout) =>
                layout.profileId === profileId && layout.stateId === stateId)) &&
              assign(patternId, new Set(), new Map(owners), [receipt.sha256]);
          });
          const missing = `${label}: required pattern ID "${patternId}" needs distinct reviewed full-viewport evidence.`;
          blockers.push(missing);
          gap ??= missing;
          requiredPageGaps.push({
            itemId: type,
            missing,
            suggestedNextAction: reusable
              ? `Link the existing capture to required pattern ID "${patternId}".`
              : retryAction([patternId], undefined, undefined, true) ??
                `Capture required pattern ID "${patternId}" as a full viewport.`,
          });
        }
        return {
          itemId: type, label, count: covered.size, target: requiredPatternIds.length, note: null, gap,
        };
      }
      const examples = captured.filter((pattern) => patternIds.has(pattern.patternId))
        .map((pattern) => pattern.evidence.flatMap((item) => {
          const receipt = screenshot(item.evidenceId, item.profileId, item.stateId);
          return receipt ? [receipt.sha256] : [];
        })).filter((hashes) => hashes.length);
      const distinct = new Set(examples.flat()).size;
      const count = Math.min(examples.length, distinct, minimumExamples);
      if (entry?.status === "planned" && count < minimumExamples) {
        gap = `${label}: add a reviewed page example.`;
        blockers.push(`${label}: ${count} of ${minimumExamples} distinct reviewed examples.`);
      }
      return {
        itemId: type, label, count, target: entry ? minimumExamples : 0,
        note: null, gap,
      };
    });
  if (!pages.some((page) => page.count > 0)) blockers.push("Capture at least one page type.");
  if (patterns.some((pattern) => pattern.type === "dialog-side-panel")) {
    blockers.push("Classify each saved overlay as a dialog or a side panel.");
  }

  const design = (Object.keys(packDesignCategories) as Array<keyof typeof packDesignCategories>)
    .map((id) => {
      const label = packDesignCategories[id];
      const count = (values?.[id] ?? []).filter((value) =>
        value.evidenceId !== null && selected.has(value.evidenceId) && reviewed.has(value.evidenceId)).length;
      const gap = null;
      if (!count) optionalGaps.push(`${label}: add a measured value linked to reviewed evidence for broader style coverage.`);
      return { itemId: id, label, count, gap };
    });
  if (!design.some((item) => item.count > 0)) {
    blockers.push("Add at least one measured design value linked to reviewed evidence.");
  }

  const buildingBlockEntries = new Map(
    (plan?.buildingBlocks ?? []).map((entry) => [entry.blockId, entry]),
  );
  const buildingBlocks = packComponentBuildingBlockTaxonomy.map((blockId) => {
    const label = packComponentBuildingBlockLabels[blockId];
    const entry = buildingBlockEntries.get(blockId);
    if (!entry) {
      optionalGaps.push(`${label}: map this block when the Pack should support it.`);
      return { blockId, label, status: "missing" as const, mappings: [], note: null, gap: null };
    }
    if (entry.status === "absent") {
      if (!hasEvidence(entry.evidenceIds)) {
        const gap = `${label}: review evidence for the recorded absence.`;
        blockers.push(gap);
        return {
          blockId, label, status: entry.status, mappings: [],
          note: entry.reason, gap,
        };
      }
      return {
        blockId, label, status: entry.status, mappings: [],
        note: `Not present: ${entry.reason}`, gap: null,
      };
    }
    if (entry.status === "blocked") {
      const gap = `${label}: ${entry.reason}`;
      blockers.push(gap);
      return {
        blockId, label, status: entry.status, mappings: [], note: entry.reason, gap,
      };
    }
    const componentIds = entry.componentIds.filter((id) => components.has(id));
    const patternIds = entry.patternIds.filter((id) =>
      patterns.some((pattern) => pattern.patternId === id));
    const mappings = [...componentIds, ...patternIds];
    const missingMappings = entry.componentIds.filter((id) => !components.has(id))
      .concat(entry.patternIds.filter((id) => !patterns.some((pattern) => pattern.patternId === id)));
    if (!mappings.length) {
      const gap = `${label}: map this block to a saved component or page template.`;
      blockers.push(gap);
      return {
        blockId, label, status: entry.status, mappings,
        note: null, gap,
      };
    }
    if (missingMappings.length || !hasEvidence(entry.evidenceIds)) {
      const gap = `${label}: link the saved mappings to reviewed evidence.`;
      blockers.push(gap);
      return {
        blockId, label, status: entry.status, mappings,
        note: mappings.join(", "), gap,
      };
    }
    return {
      blockId, label, status: entry.status, mappings,
      note: mappings.join(", "), gap: null,
    };
  });
  if (!buildingBlocks.some((block) => block.status === "supported" && !block.gap)) {
    blockers.push("Support at least one building block with a saved mapping.");
  }
  const matrix = new Map((plan?.components ?? []).map((item) => [item.componentId, item.states]));
  const componentIds = new Set([...components.keys(), ...matrix.keys()]);
  const componentStates: Array<{
    componentId: string;
    label: string;
    count: number;
    total: number;
    gap: string | null;
  }> = [];
  const missingComponentStates = new Map<string, string>();
  let stateCount = 0;
  if (!components.size) blockers.push("Save a candidate with at least one reusable component.");
  for (const id of componentIds) {
    const component = components.get(id);
    const states = matrix.get(id);
    const label = component?.name ?? displayId(id);
    if (!states || !component) {
      const gap = `${label}: ${states ? "save the planned component" : "add a plan for its states"}.`;
      blockers.push(`${id}: ${states ? "save the planned component" : "add a state matrix"}.`);
      componentStates.push({
        componentId: id, label, count: 0, total: packCoverageStates.length, gap,
      });
      continue;
    }
    const missing: string[] = [];
    const used = new Set<string>();
    const requiredStates = packCoverageStates.filter((name) =>
      name === "default" || states?.[name] !== undefined);
    for (const name of packCoverageStates) {
      const state = states[name];
      if (name !== "default" && !state) continue;
      if (state?.status === "capture") {
        const declared = component.supportedStates.some((item) => item.stateId === state.stateId);
        if (!declared ||
            used.has(state.stateId) ||
            !component.evidenceIds.some((evidenceId) => {
              const receipt = snapshot.selectedEvidence.find((item) => item.evidenceId === evidenceId);
              const context = receipt?.provenance && receipt.provenance.kind !== "accepted-pack"
                ? receipt.provenance.captureContext
                : undefined;
              return receipt?.representation === "screenshot" &&
                isAcceptedPackEvidenceReview(receipt) &&
                (context?.stateId ?? "default") === state.stateId;
            })) {
          missing.push(name);
          if (declared && !used.has(state.stateId) && !missingComponentStates.has(id)) {
            missingComponentStates.set(id, state.stateId);
          }
        }
        used.add(state.stateId);
      } else if (!state || name === "default" ||
          (state.status === "blocked" && !hasEvidence(state.evidenceIds)) ||
          (state.evidenceIds.length > 0 && !hasEvidence(state.evidenceIds))) {
        missing.push(name);
      } else if (state.status === "blocked") {
        residualGaps.push(`${label}: ${state.reason}`);
        residualRecoveryActions.push("Repair the mismatch, then run a preview comparison again.");
      }
    }
    stateCount += requiredStates.length - missing.length;
    const gap = missing.length
      ? `${label}: review ${missing.map(stateLabel).join(", ")}.`
      : null;
    if (missing.length) blockers.push(`${id}: resolve these state matrix entries: ${missing.join(", ")}.`);
    componentStates.push({
      componentId: id,
      label,
      count: requiredStates.length - missing.length,
      total: requiredStates.length,
      gap,
    });
  }

  const componentResults = new Map((snapshot.fidelity ?? []).map((result) =>
    [key(result.componentId, result.profileId, result.stateId), result]));
  const patternResults = new Map((snapshot.patternFidelity ?? []).map((result) =>
    [key(result.patternId, result.profileId, result.stateId, result.evidenceId), result]));
  const requiredPatternIdsByType = new Map<string, Set<string>>(Object.entries(plan?.pages ?? {})
    .flatMap(([type, entry]) =>
      entry?.status === "planned" && entry.requiredPatternIds
        ? [[type, new Set(entry.requiredPatternIds)] as const]
        : []));
  const stateIsCaptured = (componentId: string, stateId: string) => {
    const matrixStates = matrix.get(componentId);
    return packCoverageStates.some((knownState) =>
      matrixStates?.[knownState]?.status === "capture" &&
      matrixStates[knownState].stateId === stateId);
  };
  const componentTotal = [...components.values()].reduce((total, component) =>
    total + profiles.length * component.supportedStates.filter(({ stateId }) =>
      stateIsCaptured(component.componentId, stateId)
    ).length, 0);
  const patternTotal = patterns.reduce((total, pattern) =>
    total + new Set(pattern.evidence.map((item) => key(item.profileId, item.stateId, item.evidenceId))).size, 0);
  let componentCount = 0;
  const componentMatches: string[] = [];
  let patternCount = 0;
  const patternMatches: string[] = [];
  const overLimit = componentTotal + patternTotal > maxComparisons;
  for (const [id, component] of overLimit ? [] : components) {
    for (const profile of profiles) {
      const { profileId } = profile;
      const usedEvidence = new Set<string>();
      for (const { stateId } of component.supportedStates) {
        if (!stateIsCaptured(id, stateId)) continue;
        const item = { componentId: id, profileId, stateId };
        const result = componentResults.get(key(id, profileId, stateId));
        if (!result || !component.evidenceIds.includes(result.evidenceId) ||
            !isComponentFidelityEvidence(screenshot(result.evidenceId, profileId, stateId), item, profile) ||
            usedEvidence.has(result.evidenceId) ||
            result.inputKey !== componentFidelityInputKey(snapshot, {
              componentId: id,
              profileId,
              stateId,
              evidenceId: result.evidenceId,
            })) {
          fidelityMissing.push(`${component.name}: add a current comparison for the ${stateLabel(stateId)} state.`);
          if (!component.evidenceIds.some((evidenceId) =>
            isComponentFidelityEvidence(screenshot(evidenceId, profileId, stateId), item, profile))) {
            fidelityActions.set(fidelityMissing.length - 1,
              retryAction([id], stateId, profileId) ?? componentFidelityCaptureAction(item));
          }
        } else {
          componentCount++;
          usedEvidence.add(result.evidenceId);
          if (result.status === "matched" && result.differingPixelRatio === null &&
              (!packComponentTextOnlyEvidenceV1(result) || result.textDifferences?.length)) {
            residualGaps.push(`${component.name}: (${profileId}, ${stateId}) ${result.reason ??
              "the text check does not cover every unmasked pixel"}`);
            residualRecoveryActions.push("Repair the mismatch, then run a preview comparison again.");
          } else if (result.status === "matched") {
            componentMatches.push(key(id, profileId, stateId));
          } else if (result.status === "differences-found" || result.status === "evidence-missing") {
            residualGaps.push(`${component.name}: (${profileId}, ${stateId}) ${
              componentFidelityReason(result, result.reason) ?? `the ${stateLabel(stateId)} state differs`}`);
            residualRecoveryActions.push(packComponentFullyMaskedEvidenceV1(result)
              ? packFullyMaskedComparisonRecoveryV1
              : "Repair the mismatch, then run a preview comparison again.");
          }
        }
      }
    }
  }
  for (const pattern of overLimit ? [] : patterns) {
    const required = requiredPatternIdsByType.get(pattern.type)?.has(pattern.patternId);
    const examples = new Map(pattern.evidence.map((item) =>
      [key(item.profileId, item.stateId, item.evidenceId), item]));
    for (const layout of pattern.layouts) {
      const root = layout.placements[0];
      const defaultState = root ? matrix.get(root.componentId)?.default : undefined;
      const replayState = root?.stateId ??
        (defaultState?.status === "capture" ? defaultState.stateId : undefined);
      if (!root || !components.get(root.componentId)?.supportedStates.some((state) => state.stateId === replayState)) {
        blockers.push(`${pattern.name}: choose the component and state to rebuild.`);
      }
      if (!pattern.evidence.some((item) =>
        item.profileId === layout.profileId && item.stateId === layout.stateId)) {
        if (required) {
          fidelityActions.set(fidelityMissing.length,
            `Capture pattern "${pattern.patternId}" at ${layout.profileId}, ${stateLabel(layout.stateId)}, as a full viewport.`);
          fidelityMissing.push(`${pattern.name}: link a reviewed full-viewport screenshot for ${layout.profileId}, ${stateLabel(layout.stateId)}.`);
        } else {
          blockers.push(`${pattern.name}: add a reviewed screenshot for this state.`);
        }
      }
    }
    for (const item of examples.values()) {
      const result = patternResults.get(key(pattern.patternId, item.profileId, item.stateId, item.evidenceId));
      if (required && !exactPatternScreenshot(pattern, item)) {
        fidelityActions.set(fidelityMissing.length,
          `Check the saved evidence for pattern "${pattern.patternId}" at ${item.profileId}, ${stateLabel(item.stateId)}. Link a matching viewport capture or capture it now.`);
        fidelityMissing.push(`${pattern.name}: link a reviewed full-viewport screenshot for ${item.profileId}, ${stateLabel(item.stateId)}.`);
      } else if (!result || !screenshot(item.evidenceId, item.profileId, item.stateId) ||
          result.inputKey !== componentFidelityInputKey(snapshot, {
            patternId: pattern.patternId,
            profileId: item.profileId,
            stateId: item.stateId,
            evidenceId: item.evidenceId,
          })) {
        fidelityMissing.push(`${pattern.name}: add a current comparison for this page state.`);
      } else {
        patternCount++;
        if (result.status === "matched") {
          patternMatches.push(key(pattern.patternId, item.profileId, item.stateId, item.evidenceId));
        } else if (result.status === "differences-found" || result.status === "evidence-missing") {
          residualGaps.push(`${pattern.name}: (${item.profileId}, ${item.stateId}) ${
            result.reason ?? "the page differs from the reviewed screenshot"}`);
          residualRecoveryActions.push(result.reason === packFullyMaskedComparisonReasonV1
            ? packFullyMaskedComparisonRecoveryV1
            : "Repair the mismatch, then run a preview comparison again.");
        }
      }
    }
  }
  if (overLimit) {
    blockers.push(`The plan exceeds ${maxComparisons} comparisons. Reduce the capture scope before building.`);
  }
  const pageChecks = pages.flatMap((item) => {
    const entry = plan?.pages[item.itemId as keyof typeof plan.pages];
    if (entry?.status === "planned" && entry.requiredPatternIds) return [];
    const patternIds = entry?.status === "planned" ? entry.patternIds : [];
    const hasDurableTarget = patternIds.some((patternId) => {
      const pattern = patterns.find((candidate) => candidate.patternId === patternId);
      if (!pattern) return matchingDurableCapture(snapshot, {
        targetId: patternId,
        evidenceIds: [],
        surfaceIds: [],
        uniqueSurfaceIds: [],
      });
      return pattern.layouts.some((layout) => {
        const linkedEvidenceIds = pattern.evidence
          .filter((example) =>
            example.profileId === layout.profileId && example.stateId === layout.stateId)
          .map((example) => example.evidenceId);
        const surfaceIds = [...new Set([
          ...linkedEvidenceIds.flatMap((evidenceId) => {
            const provenance = snapshot.selectedEvidence.find((item) =>
              item.evidenceId === evidenceId)?.provenance;
            return provenance && provenance.kind !== "accepted-pack" &&
                provenance.captureContext
              ? [provenance.captureContext.surfaceId]
              : [];
          }),
          ...pattern.componentIds.flatMap((componentId) =>
            components.get(componentId)?.targets.filter((surfaceId) =>
              snapshot.brief.surfaces.some((surface) => surface.surfaceId === surfaceId)) ?? []),
        ])];
        const uniqueSurfaceIds = surfaceIds.filter((surfaceId) => {
          const peers = patterns.filter((candidate) =>
            candidate.layouts.some((candidateLayout) =>
              candidateLayout.profileId === layout.profileId &&
              candidateLayout.stateId === layout.stateId &&
              candidate.componentIds.some((componentId) =>
                components.get(componentId)?.targets.includes(surfaceId))));
          return peers.length === 1;
        });
        return matchingDurableCapture(snapshot, {
          targetId: patternId,
          evidenceIds: linkedEvidenceIds,
          surfaceIds,
          uniqueSurfaceIds,
          profileId: layout.profileId,
          stateId: layout.stateId,
        });
      });
    });
    return [{
      itemId: item.itemId,
      gap: item.gap,
      suggestedNextAction: hasDurableTarget
        ? "Review and link the existing capture before capturing again."
        : retryAction(patternIds) ?? "Add the missing page examples or record reviewed absence evidence.",
    }];
  });
  const plannedPageChecks = pageChecks.filter((item) =>
    plan?.pages?.[item.itemId as keyof typeof plan.pages]?.status === "planned");
  const orderedChecks = [
    ...plannedPageChecks,
    ...pageChecks.filter((item) => !plannedPageChecks.includes(item)),
    ...design.map((item) => ({
      itemId: item.itemId, gap: item.gap,
      suggestedNextAction: "Add a measured value linked to reviewed evidence.",
    })),
    ...buildingBlocks.map((item) => ({
      itemId: item.blockId, gap: item.gap,
      suggestedNextAction: "Resolve this building block in the Coverage checklist.",
    })),
    ...componentStates.map((item) => {
      const component = components.get(item.componentId);
      const surfaceIds = component?.targets.filter((surfaceId) =>
        snapshot.brief.surfaces.some((surface) => surface.surfaceId === surfaceId)) ?? [];
      const stateId = missingComponentStates.get(item.componentId);
      const hasDurableTarget = stateId !== undefined && profiles.some((profile) =>
        snapshot.selectedEvidence.some((receipt) =>
          receipt.review !== "rejected" &&
          matchesComponentRegion(receipt, { componentId: item.componentId, profileId: profile.profileId, stateId }, profile) &&
          (!surfaceIds.length || (receipt.provenance?.kind !== "accepted-pack" &&
            surfaceIds.includes(receipt.provenance?.captureContext?.surfaceId ?? "")))));
      const firstProfile = profiles[0];
      return {
        itemId: item.componentId,
        gap: item.gap,
        suggestedNextAction: hasDurableTarget
          ? "Review and link the existing component capture before capturing again."
          : retryAction([item.componentId], stateId) ?? (stateId && firstProfile ? componentFidelityCaptureAction({
            componentId: item.componentId, stateId, profileId: firstProfile.profileId,
          })
            : "Complete the component state matrix and save its evidence."),
      };
    }),
  ];
  const requiredPageBlockers = new Set(requiredPageGaps.map((gap) => gap.missing));
  const nextGaps = [
    ...(review ? [{ itemId: "capture-review", missing: review, suggestedNextAction: "Wait for the author to review the captures." }] : []),
    ...requiredPageGaps,
    ...orderedChecks.flatMap((check) => {
      const missing = check.gap
        ? blockers.find((item) =>
            item.startsWith(check.gap!.split(":")[0] + ":") ||
            item.startsWith(`${check.itemId}:`))
        : null;
      if (!missing) return [];
      return {
        itemId: check.itemId,
        missing,
        suggestedNextAction: check.suggestedNextAction,
      };
    }),
    ...blockers.filter((missing) => missing !== review && !requiredPageBlockers.has(missing) &&
      !orderedChecks.some((check) => check.gap && missing.startsWith(check.gap.split(":")[0] + ":")))
      .map((missing, index) => ({
        itemId: `coverage-check-${index + 1}`,
        missing,
        suggestedNextAction: "Resolve the first remaining Coverage check.",
      })),
    ...fidelityMissing.map((missing, index) => ({
      itemId: `comparison-${index + 1}`,
      missing,
      suggestedNextAction: fidelityActions.get(index) ??
        "Run pack_build with previewOnly true for the missing comparison.",
    })),
    ...residualGaps.map((missing, index) => ({
      itemId: `fidelity-mismatch-${index + 1}`,
      missing,
      suggestedNextAction: residualRecoveryActions[index] ?? "Repair the mismatch, then run a preview comparison again.",
    })),
  ];
  return {
    buildingBlocks, pages, design, componentStates, blockers, fidelityMissing, residualGaps, optionalGaps,
    fidelityWarnings: [
      ...(snapshot.fidelity ?? []).filter((result) =>
        result.status === "warning" && result.inputKey === componentFidelityInputKey(snapshot, result)),
      ...(snapshot.patternFidelity ?? []).filter((result) =>
        result.status === "warning" && result.inputKey === componentFidelityInputKey(snapshot, result)),
    ],
    gaps: nextGaps,
    states: { count: stateCount, total: componentStates.reduce((total, item) => total + item.total, 0) },
    components: { count: componentCount, matchedCount: componentMatches.length, total: componentTotal },
    patterns: { count: patternCount, matchedCount: patternMatches.length, total: patternTotal },
    matchedCases: [...componentMatches.map((item) => `component:${item}`),
      ...patternMatches.map((item) => `pattern:${item}`)],
  };
}

export function componentCoverageMessage(gaps: string[]): string {
  const visible = gaps.slice(0, 20);
  return [
    "Component Pack coverage is incomplete.",
    ...visible,
    ...(gaps.length > visible.length ? [`See the Canvas for ${gaps.length - visible.length} more gaps.`] : []),
  ].join("\n");
}
