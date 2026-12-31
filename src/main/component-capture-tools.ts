import { deflateSync, inflateSync } from "node:zlib";
import type { ElementHandle, Frame, Locator, Page } from "playwright-core";
import {
  redactCapturedComponentNodes,
  redactComponentLayoutResult,
  redactToolJsonValue,
  type AccountControlKind,
  type RawCapturedComponentNode,
  type RawLayoutResult,
} from "./capture-redaction.js";
import { inspectComponentCss, type CssInspectState } from "./component-css-inspect.js";
import { browserLocator } from "./browser-locator.js";
import {
  frameOffset,
  layoutChildFrames,
  resolveCaptureScope,
  withFrameCoordinates,
  captureFrameLimits,
  type CaptureFrameOptions,
  type CaptureFrameOriginCheck,
  type CaptureScope,
} from "./capture-frames.js";
import { currentCaptureSignal, trackCaptureDrain, throwIfCaptureStopped } from "./pack-capture-coordinator.js";
import { packDescribeTextDifference } from "../shared/pack-creator.js";
import {
  packFidelityPolicyDefaultsV1,
  packFidelityPolicyVersionV1,
  packFullyMaskedComparisonReasonV1,
  packFullyMaskedComparisonRecoveryV1,
} from "../shared/pack-usability.js";
import { sanitizeSiteBuildId } from "../shared/packs.js";
import { CaptureTargetFailures } from "./capture-target-failures.js";

export const componentCaptureToolNames = [
  "browser_component_styles",
  "browser_component_fonts",
  "browser_component_snapshot",
  "browser_component_state",
  "browser_component_breakpoints",
  "browser_component_css",
  "browser_compare_component_screenshots",
  "browser_compare_pattern_screenshots",
] as const;

export type ComponentCaptureToolName = typeof componentCaptureToolNames[number];

export const componentCaptureLimits = Object.freeze({
  elements: 48,
  regions: 24,
  placements: 96,
  fields: 96,
  depth: 5,
  textChars: 20_000,
  stylesChars: 256_000,
  outputBytes: 18_000,
  widths: 8,
  pngBytes: 8 * 1024 * 1024,
  differingPixelRatio: packFidelityPolicyDefaultsV1.maxDifferingPixelRatio,
  colorThreshold: 0.1,
  maskBandPixels: 3,
  positionToleranceCssPixels: packFidelityPolicyDefaultsV1.maxPositionOrSizeDeltaCssPixels,
  fidelityPolicyVersion: packFidelityPolicyVersionV1,
});

const allowedProperties = [
  "display", "position", "color", "background-color", "font-family", "font-size", "font-style",
  "font-weight", "font-variation-settings", "line-height", "letter-spacing", "text-align",
  "white-space", "width", "min-width", "max-width", "height", "min-height", "max-height",
  "margin-top", "margin-right", "margin-bottom", "margin-left",
  "padding-top", "padding-right", "padding-bottom", "padding-left",
  "gap", "row-gap", "column-gap", "align-items", "justify-content", "flex-direction", "flex-wrap",
  "grid-template-columns", "grid-template-rows", "overflow", "overflow-x", "overflow-y",
  "border-top-width", "border-right-width", "border-bottom-width", "border-left-width",
  "border-top-style", "border-right-style", "border-bottom-style", "border-left-style",
  "border-top-color", "border-right-color", "border-bottom-color", "border-left-color",
  "border-radius", "box-shadow", "outline-color", "outline-width", "outline-style", "outline-offset",
  "z-index", "fill", "stroke", "stroke-width", "opacity", "transform",
  "transition-property", "transition-duration", "transition-delay", "transition-timing-function",
  "animation-duration", "animation-delay", "animation-timing-function",
] as const;

const cdpCommandTimeoutMs = 15_000;
const captureScopeTimeoutMs = 20_000;
const captureReadTimeoutMs = 15_000;
const childFrameReadTimeoutMs = 5_000;
const childFrameBudgetMs = 25_000;
const snapshotTimeoutMs = 55_000;

async function boundedCaptureOperation<T>(
  operation: Promise<T>,
  timeoutMs: number,
  description: string,
): Promise<T> {
  trackCaptureDrain(operation);
  const signal = currentCaptureSignal();
  throwIfCaptureStopped();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopped = new Promise<never>((_resolve, reject) => {
    signal?.addEventListener("abort", () => reject(
      signal.reason instanceof Error ? signal.reason : new Error("The Pack capture stopped."),
    ), { once: true });
  });
  try {
    return await Promise.race([
      operation,
      stopped,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`The ${description} timed out.`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function resolveCaptureScopeBounded(
  page: Page,
  selector: string,
  options: CaptureFrameOptions = {},
): Promise<CaptureScope> {
  return boundedCaptureOperation(
    resolveCaptureScope(page, selector, options),
    captureScopeTimeoutMs,
    "component scope lookup",
  );
}

function locatorCountBounded(locator: Locator): Promise<number> {
  return boundedCaptureOperation(locator.count(), captureReadTimeoutMs, "component selector count");
}

async function visibleCaptureTarget(locator: Locator, count: number): Promise<void> {
  if (count !== 1) throw new Error(count === 0
    ? "The component selector must match exactly one visible region (matched 0 elements; check if the element is inside a frame or still loading)."
    : `The component selector must match exactly one visible region (matched ${count} elements; narrow the selector to 1 element, or pass "body" for a layout read).`);
  if (typeof locator.isVisible === "function" && !await locator.isVisible()) {
    throw new Error("The component selector matches a hidden element. Choose one visible region from browser_snapshot.");
  }
}

async function waitForBodyLoad(scope: CaptureScope, selector: string): Promise<void> {
  if (selector !== "body") return;
  const wait = (scope.target as Page | Frame).waitForLoadState?.("domcontentloaded", {
    timeout: 5_000,
  });
  if (wait) {
    await boundedCaptureOperation(wait, 5_000, "body document load")
      .catch(() => undefined);
  }
}

async function boundedCdpCommand<T>(command: Promise<T>, method: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      command,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`The ${method} browser protocol command timed out.`)),
          cdpCommandTimeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface ComponentScreenshotComparison {
  status: "matched" | "warning" | "differences-found" | "evidence-missing";
  threshold: number;
  /** The pixelmatch-style YIQ color threshold (0 to 1) above which a pixel differs. */
  colorThreshold: number;
  width: number | null;
  height: number | null;
  comparedPixels: number;
  differingPixels: number;
  differingPixelRatio: number | null;
  maskedPixels: number;
  maskedPixelRatio: number | null;
  /** The share of the image outside masks and the band around them. Text boxes do not change it. */
  unmaskedShare?: number;
  /** The share of the image that the pixel check counted, after masks, bands, and text boxes. */
  countedShare?: number;
  /** Pixels in captured text boxes that the pixel check left out; the text check covers them. */
  textExcludedPixels?: number;
  /** A complete text check covered every unmasked pixel; a null pixel ratio can then be a match. */
  textCoversUnmaskedPixels?: boolean;
  /** Text runs whose text, computed style, or position differs from the source (PACK-51). */
  textDifferences?: TextRunDifference[];
  /** Pixels in the band around masks that the comparison left out. */
  maskBandPixels?: number;
  /** Changed pixels that the comparison classed as anti-aliasing and did not count. */
  antiAliasedPixels?: number;
  dimensionDelta: { width: number | null; height: number | null };
  gap: string | null;
  nextStep?: string | undefined;
  overlayPng: Uint8Array | null;
  /** The largest areas that differ, in image pixels, when the comparison fails. */
  hotspots?: Array<{ x: number; y: number; width: number; height: number; differingPixels: number }>;
  /** The repair state of this case, when the host tracks repairs. */
  repair?: { repaired: boolean; repairAttempt: number; attemptsLeft: number; nextStep: string };
}

export interface PatternStructureComparison {
  status: "matched" | "differences-found";
  differences: Array<{
    field: "region-order" | "component-placement" | "form-group" | "form-action" | "wizard-step" | "text";
    expected: string;
    actual: string;
  }>;
}

type StructureBox = { x: number; y: number; width: number; height: number };
type StructureRecord = Record<string, unknown>;

const structureBox = (value: unknown): StructureBox | null => {
  const box = value as Partial<StructureBox> | null | undefined;
  return box && [box.x, box.y, box.width, box.height].every((item) => typeof item === "number" && Number.isFinite(item))
    ? box as StructureBox : null;
};
const describeBox = (box: StructureBox | null) => box
  ? `${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}x${Math.round(box.height)}`
  : "no box";
/** Boxes match when each edge is within 8 CSS pixels or 5% of the expected size. */
const boxesMatch = (expected: StructureBox | null, actual: StructureBox | null) => {
  if (!expected || !actual) return true;
  const near = (a: number, b: number, size: number) => Math.abs(a - b) <= Math.max(8, size * 0.05);
  return near(expected.x, actual.x, expected.width) && near(expected.y, actual.y, expected.height) &&
    near(expected.width, actual.width, expected.width) && near(expected.height, actual.height, expected.height);
};
const list = (value: unknown): StructureRecord[] =>
  Array.isArray(value) ? value.filter((item): item is StructureRecord => !!item && typeof item === "object") : [];
const text = (value: unknown) => value === null || value === undefined ? "" : String(value);

/**
 * Compares a captured page pattern with the structure of its isolated preview. Each difference
 * names one region, placement, or form item with its expected and actual position, so the agent
 * can repair the code without guessing.
 */
export function comparePatternStructure(
  expected: Record<string, unknown>,
  actual: Record<string, unknown>,
): PatternStructureComparison {
  const differences: PatternStructureComparison["differences"] = [];
  const add = (field: PatternStructureComparison["differences"][number]["field"], want: string, got: string) => {
    if (differences.length < 20) differences.push({ field, expected: want.slice(0, 4096), actual: got.slice(0, 4096) });
  };

  const expectedRegions = list(expected.regions);
  const actualRegions = list(actual.regions);
  const usedRegions = new Set<StructureRecord>();
  const regionMatches = expectedRegions.map((region) => {
    const match = actualRegions.find((item) => !usedRegions.has(item) && text(item.regionId) === text(region.regionId)) ??
      actualRegions.find((item) => !usedRegions.has(item) && text(item.role) === text(region.role));
    if (match) usedRegions.add(match);
    return { region, match };
  });
  // Actual region IDs by expected region ID, so placements in a renamed region still match.
  const regionAlias = new Map(regionMatches.flatMap(({ region, match }) =>
    match ? [[text(match.regionId), text(region.regionId)] as const] : []));
  let lastIndex = -1;
  for (const { region, match } of regionMatches) {
    const id = text(region.regionId);
    const role = text(region.role);
    const tokens = Array.isArray(region.spacingTokenIds)
      ? (region.spacingTokenIds as unknown[]).map(String).join(", ") : "";
    const want = `region ${id} (${role}) at ${describeBox(structureBox(region.bounds))}` +
      (tokens ? ` with spacing ${tokens}` : "");
    if (!match) {
      add("region-order", want, `missing: render an element with id="${id}" and data-region-role="${role}"`);
      continue;
    }
    const index = actualRegions.indexOf(match);
    const actualParent = text(match.parentRegionId);
    const parent = regionAlias.get(actualParent) ?? actualParent;
    const spacing = match.spacing as { gap?: unknown; padding?: unknown } | undefined;
    const got = `region ${text(match.regionId)} (${text(match.role)}) at ${describeBox(structureBox(match.bounds))}` +
      (spacing ? `, gap ${text(spacing.gap) || "0"}, padding ${text(spacing.padding) || "0"}` : "");
    if (parent !== text(region.parentRegionId)) {
      add("region-order", `${want} inside ${text(region.parentRegionId) || "the page"}`, `${got} inside ${parent || "the page"}`);
    } else if (index < lastIndex) {
      add("region-order", `${want} after the previous region`, `${got} is before it (misordered)`);
    } else if (!boxesMatch(structureBox(region.bounds), structureBox(match.bounds))) {
      add("region-order", want, `${got} (misplaced)`);
    }
    lastIndex = Math.max(lastIndex, index);
  }
  for (const extra of actualRegions.filter((item) => !usedRegions.has(item)).slice(0, 5)) {
    add("region-order", "no region", `extra region ${text(extra.regionId)} (${text(extra.role)})`);
  }

  const expectedPlacements = list(expected.placements);
  const actualPlacements = list(actual.placements);
  const usedPlacements = new Set<StructureRecord>();
  const actualRegionOf = (item: StructureRecord) => regionAlias.get(text(item.regionId)) ?? text(item.regionId);
  const actualPlacement = new Map<string, string>();
  for (const placement of expectedPlacements) {
    const componentId = text(placement.componentId);
    const regionId = text(placement.regionId);
    const match = actualPlacements.find((item) => !usedPlacements.has(item) &&
        text(item.placementId) === text(placement.placementId) && text(item.componentId) === componentId) ??
      actualPlacements.find((item) => !usedPlacements.has(item) && text(item.componentId) === componentId &&
        actualRegionOf(item) === regionId) ??
      actualPlacements.find((item) => !usedPlacements.has(item) && text(item.componentId) === componentId);
    const want = `${componentId} in region ${regionId} at order ${text(placement.order)}, ` +
      `box ${describeBox(structureBox(placement.bounds))}`;
    if (!match) {
      add("component-placement", want,
        `missing: render it inside region ${regionId} with data-component-id="${componentId}"`);
      continue;
    }
    usedPlacements.add(match);
    actualPlacement.set(text(match.placementId), text(placement.placementId));
    const got = `${text(match.componentId)} in region ${actualRegionOf(match) || "none"}, ` +
      `box ${describeBox(structureBox(match.bounds))}`;
    if (actualRegionOf(match) !== regionId) {
      add("component-placement", want, `${got} (wrong region)`);
    } else if (!boxesMatch(structureBox(placement.bounds), structureBox(match.bounds))) {
      add("component-placement", want, `${got} (misplaced)`);
    }
  }
  for (const regionId of new Set(expectedPlacements.map((item) => text(item.regionId)))) {
    const expectedOrder = expectedPlacements.filter((item) => text(item.regionId) === regionId)
      .sort((a, b) => Number(a.order) - Number(b.order))
      .map((item) => text(item.placementId));
    const actualOrder = actualPlacements.filter((item) => usedPlacements.has(item) && actualRegionOf(item) === regionId)
      .map((item) => actualPlacement.get(text(item.placementId)) ?? text(item.placementId));
    const expectedMatched = expectedOrder.filter((item) => actualOrder.includes(item));
    if (expectedMatched.join("|") !== actualOrder.filter((item) => expectedMatched.includes(item)).join("|")) {
      add("component-placement", `region ${regionId} order ${expectedMatched.join(", ")}`,
        `region ${regionId} order ${actualOrder.join(", ")} (misordered)`);
    }
  }

  // Match repeated instances by placement, while native capture IDs can differ from saved IDs.
  const actualComponent = new Map(actualPlacements.map((item) => [text(item.placementId), text(item.componentId)]));
  const components = (ids: unknown, names: Map<string, string>) =>
    (Array.isArray(ids) ? ids : [ids]).map((id) => names.get(text(id)) ?? text(id)).join("+");
  const expectedNames = new Map(expectedPlacements.map((item) => [text(item.placementId), text(item.placementId)]));
  const actualNames = new Map(actualPlacements.map((item) => [text(item.placementId),
    actualPlacement.get(text(item.placementId)) ?? actualComponent.get(text(item.placementId)) ?? text(item.placementId)]));
  const current = (item: StructureRecord) => item.current === true ? "true" : "false";
  const forms = [
    ["groups", "form-group", (item: StructureRecord, names: Map<string, string>) =>
      `${text(item.groupId)}[${components(item.fieldPlacementIds, names)}]`],
    ["actions", "form-action", (item: StructureRecord, names: Map<string, string>) =>
      `${components(item.placementId, names)}:${text(item.role)}`],
    ["steps", "wizard-step", (item: StructureRecord, names: Map<string, string>) =>
      `${text(item.stepId)}[groups=${components(item.groupIds, new Map())}; ` +
      `actions=${components(item.navigationActionPlacementIds, names)}; ` +
      `current=${current(item)}]`],
  ] as const;
  for (const [key, field, describe] of forms) {
    const expectedForm = (expected.form ?? {}) as StructureRecord;
    const actualForm = (actual.form ?? {}) as StructureRecord;
    const want = list(expectedForm[key]).map((item) => describe(item, expectedNames));
    const got = list(actualForm[key]).map((item) => describe(item, actualNames));
    if (want.join("|") !== got.join("|")) {
      const missing = want.filter((item) => !got.includes(item));
      const extra = got.filter((item) => !want.includes(item));
      add(field, want.join(", ") || "none",
        `${got.join(", ") || "none"}${missing.length ? `; missing ${missing.join(", ")}` : ""}` +
        `${extra.length ? `; extra ${extra.join(", ")}` : ""}${!missing.length && !extra.length ? " (misordered)" : ""}`);
    }
  }
  return { status: differences.length ? "differences-found" : "matched", differences };
}

export interface ComponentCaptureToolOptions {
  captureObservation?: (
    page: Page,
    target: { selector?: string; elementId?: string; frame?: string },
  ) => Promise<ComponentCaptureObservation>;
  compare(
    args: {
      evidenceId: string;
      componentId: string;
      profileId: string;
      stateId: string;
    },
  ): Promise<ComponentScreenshotComparison>;
  restoreViewport?(): Promise<{ width: number; height: number } | null | void>;
  expectedViewport?(): { width: number; height: number } | null;
  comparePattern?(args: {
    evidenceId: string;
    patternId: string;
    profileId: string;
    stateId: string;
  }): Promise<{
    status: "matched" | "warning" | "differences-found" | "evidence-missing";
    differingPixelRatio: number | null;
    structureDifferences: PatternStructureComparison["differences"];
    reason?: string | null;
    nextStep?: string;
  }>;
  /** Decides whether a frame on another origin is readable. Without it, only same-origin frames are read. */
  isFrameAllowed?: CaptureFrameOriginCheck;
  /** Provides host-owned pinning, cancellation, and one-action approval for `browser_component_state`. */
  componentStateGate?: (invocation?: { signal?: AbortSignal }, page?: Page) => ComponentStateGateOptions;
}

export interface ComponentCaptureObservation {
  snapshot: {
    browserId: string;
    tabId: string;
    documentKey: string;
    revision: number;
  };
  scopeKey: string;
  selector?: string;
  frame?: string | undefined;
  viewport: { width: number; height: number; scale: number };
}

export interface PairedComponentStructure {
  status: "paired" | "gap";
  targetChanged?: boolean;
  captureTargets?: Array<{ selector: string; frame?: string }>;
  observation?: {
    browserId: string;
    tabId: string;
    documentKey: string;
    revision: number;
    viewport: { width: number; height: number; scale: number };
  };
  data?: Record<string, unknown>;
  siteBuildId?: string | null;
  gap?: string;
}

export type PairedComponentTarget = {
  selector?: string;
  elementId?: string;
  frame?: string;
  projection?: "viewport-layout";
};

export function pairedComponentStructureDataGap(
  data: Record<string, unknown> | undefined,
  rootRetained?: boolean,
): string | null {
  const recovery = "Demo Creator could not read the selected element. Select a visible region and capture it again.";
  if (rootRetained === false) {
    return recovery;
  }
  if (!data || !Array.isArray(data.nodes) || data.nodes.length === 0) {
    return recovery;
  }
  if (data.projection === "viewport-layout" && data.nodes.length < 2) {
    return "Demo Creator could not read a visible page region. Capture the current tab again after the page loads.";
  }
  if (!Array.isArray(data.styles) || data.styles.length === 0) {
    return recovery;
  }

  const styles = data.styles;
  for (const style of styles) {
    if (!style || typeof style !== "object" || Array.isArray(style) ||
        !Object.values(style).some((value) => typeof value === "string" && value.trim())) {
      return recovery;
    }
  }
  const nodes = data.nodes as Array<Record<string, unknown>>;
  for (const [index, node] of nodes.entries()) {
    if (!node || typeof node !== "object" || Array.isArray(node)) {
      return recovery;
    }
    const styleIndex = node.styleIndex;
    if (!Number.isInteger(styleIndex) || (styleIndex as number) < 0 || (styleIndex as number) >= styles.length) {
      return recovery;
    }
    const parentIndex = node.parentIndex;
    if (index === 0) {
      if (parentIndex !== null) return recovery;
    } else if (!Number.isInteger(parentIndex) || (parentIndex as number) < 0 || (parentIndex as number) >= index) {
      return recovery;
    }
  }
  return null;
}

export async function readSiteBuildId(page: Page): Promise<string | null> {
  const raw = await boundedCaptureOperation(
    page.evaluate(() => document.querySelector('meta[name="build-id"]')?.getAttribute("content") ?? null),
    captureReadTimeoutMs,
    "site build ID read",
  ).catch(() => null);
  return sanitizeSiteBuildId(raw);
}

export async function capturePairedComponentSnapshot<T>(input: {
  page: Page;
  target: PairedComponentTarget;
  observe: NonNullable<ComponentCaptureToolOptions["captureObservation"]>;
  capture: () => Promise<T>;
  frameOptions?: CaptureFrameOptions;
  readTimeoutMs?: number;
}): Promise<{ capture: T; structure: PairedComponentStructure }> {
  let before: ComponentCaptureObservation | null = null;
  let beforeBuildId: string | null = null;
  let raw: string | null = null;
  let viewportLayout: Awaited<ReturnType<typeof readViewportLayout>> | undefined;
  let scrollChanged = false;
  let readGap: string | null = null;
  let deadline = Date.now() + (input.readTimeoutMs ?? captureReadTimeoutMs);
  const read = <R>(operation: () => Promise<R>) =>
    boundedCaptureOperation(operation(), Math.max(1, deadline - Date.now()), "paired capture read");
  try {
    before = await read(() => input.observe(input.page, input.target));
    beforeBuildId = await read(() => readSiteBuildId(input.page));
    const selector = before?.selector ?? input.target.selector;
    if (!selector) throw new Error("The selected browser region is no longer available.");
    if (input.target.projection === "viewport-layout") {
      viewportLayout = await read(() => readViewportLayout(input.page));
      raw = JSON.stringify(viewportLayout.data);
    } else {
      raw = await read(() => captureComponentSnapshot(input.page, selector, "component", {
        ...input.frameOptions, ...(before?.frame ? { frame: before.frame } : {}),
      }, true));
    }
  } catch (error) {
    readGap = error instanceof Error ? error.message : String(error);
  }

  const capture = await input.capture();
  let after: ComponentCaptureObservation | null = null;
  let afterBuildId: string | null = null;
  deadline = Date.now() + (input.readTimeoutMs ?? captureReadTimeoutMs);
  try {
    if (before) {
      after = await read(() => input.observe(input.page, input.target));
      afterBuildId = await read(() => readSiteBuildId(input.page));
      if (viewportLayout) {
        const scroll = await read(() => input.page.evaluate(() => [window.scrollX, window.scrollY]));
        scrollChanged = scroll[0] !== viewportLayout.scrollX || scroll[1] !== viewportLayout.scrollY;
      }
    }
  } catch (error) {
    readGap ??= error instanceof Error ? error.message : String(error);
  }

  if (!before || !after || !sameObservation(before, after) || beforeBuildId !== afterBuildId || scrollChanged) {
    return {
      capture,
      structure: {
        status: "gap",
        ...(before && (!after || !sameObservation(before, after) || beforeBuildId !== afterBuildId || scrollChanged)
          ? { targetChanged: true } : {}),
        gap: readGap ?? "The selected browser region changed between the structural read and image capture.",
      },
    };
  }
  if (readGap || !raw) {
    return { capture, structure: {
      status: "gap", siteBuildId: beforeBuildId, gap: readGap ?? "The structural read failed.",
    } };
  }

  const complete = JSON.parse(compactComponentCaptureStructure(raw)) as Record<string, unknown>;
  const rootRetained = complete.__rootRetained === true;
  delete complete.__rootRetained;
  const observation = {
    browserId: before.snapshot.browserId,
    tabId: before.snapshot.tabId,
    documentKey: before.snapshot.documentKey,
    revision: before.snapshot.revision,
    viewport: before.viewport,
  };
  const captureTargets = !viewportLayout && (complete.truncated === true ||
    Buffer.byteLength(JSON.stringify(complete)) > componentCaptureLimits.outputBytes)
    ? await boundedCaptureOperation(captureChildTargets(input.page, before.selector ?? input.target.selector ?? "body", {
        ...input.frameOptions, ...(before.frame ? { frame: before.frame } : {}),
      }, complete.truncated === true), 1_000, "capture child targets").catch(() => [])
    : [];
  if (complete.truncated === true) {
    return {
      capture,
      structure: {
        status: "gap",
        observation,
        data: complete,
        siteBuildId: beforeBuildId,
        ...(captureTargets.length ? { captureTargets } : {}),
        gap: viewportLayout
          ? "The viewport layout scan reached its limit. Close unrelated panels and capture the current tab again."
          : "The structural read reached its limit. Capture the missing required parts in smaller child regions.",
      },
    };
  }
  const dataGap = pairedComponentStructureDataGap(complete, rootRetained);
  if (dataGap) {
    return {
      capture,
      structure: {
        status: "gap",
        observation,
        data: complete,
        siteBuildId: beforeBuildId,
        gap: dataGap,
      },
    };
  }
  return { capture, structure: { status: "paired", observation, data: complete, siteBuildId: beforeBuildId,
    ...(captureTargets.length ? { captureTargets } : {}) } };
}

async function readViewportLayout(page: Page) {
  return page.evaluate(async ({ scanLimit, regionLimit, properties }) => {
    (globalThis as unknown as { __name?: <T>(value: T) => T }).__name ??=
      <T>(value: T) => value;
    const root = document.body;
    const width = window.innerWidth;
    const height = window.innerHeight;
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;
    const viewport = { x: 0, y: 0, width, height };
    const landmarkTags = /^(header|nav|main|aside|footer|form|dialog|iframe|h[1-6])$/;
    const landmarkRoles = /^(banner|navigation|main|complementary|contentinfo|form|dialog|alertdialog|heading|region|search|toolbar)$/;
    const walker = document.createTreeWalker(root ?? document.documentElement, NodeFilter.SHOW_ELEMENT);
    const candidates = new Map<Element, { tag: string; role: string; order: number; landmark: boolean }>();
    let scanned = 0;
    let node = walker.nextNode();
    for (; node && scanned < scanLimit; node = walker.nextNode()) {
      const element = node as Element;
      const order = scanned++;
      const tag = element.localName;
      const role = element.getAttribute("role") ?? "";
      const landmark = landmarkTags.test(tag) || landmarkRoles.test(role);
      if (!landmark && tag !== "div" && tag !== "section" && tag !== "article") continue;
      if (!landmark) {
        let depth = 1;
        for (let parent = element.parentElement; parent && parent !== root && depth <= 4; parent = parent.parentElement) depth++;
        if (depth > 4) continue;
      }
      if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) continue;
      const rect = element.getBoundingClientRect();
      if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= width || rect.top >= height) continue;
      candidates.set(element, {
        tag: landmarkTags.test(tag) || !landmark ? tag : "div",
        role: landmarkRoles.test(role) ? role : "", order, landmark,
      });
    }

    // The browser accounts for scroll containers and overflow clipping in these bounds.
    const intersections = node || !candidates.size ? [] : await new Promise<IntersectionObserverEntry[]>((resolve, reject) => {
      const observer = new IntersectionObserver((entries) => {
        observer.disconnect();
        clearTimeout(timer);
        if (entries.length === candidates.size) resolve(entries);
        else reject(new Error("The page changed during the viewport layout read. Capture the current tab again."));
      });
      const timer = setTimeout(() => {
        observer.disconnect();
        reject(new Error("The viewport layout read timed out."));
      }, 500);
      for (const element of candidates.keys()) observer.observe(element);
    });
    const retained = intersections.flatMap(({ target: element, intersectionRect }) => {
      const candidate = candidates.get(element);
      const { x, y, width: visibleWidth, height: visibleHeight } = intersectionRect;
      const area = visibleWidth * visibleHeight;
      return candidate && area > 0 && (candidate.landmark || area >= width * height * 0.04)
        ? [{ ...candidate, element, bounds: { x, y, width: visibleWidth, height: visibleHeight }, area }]
        : [];
    }).sort((a, b) => Number(b.landmark) - Number(a.landmark) || b.area - a.area || a.order - b.order)
      .slice(0, regionLimit - 1).sort((a, b) => a.order - b.order);

    const indexes = new Map<Element, number>();
    const measure = (element: Element, tag: string, role: string, bounds: typeof viewport) => {
      let parentIndex: number | null = null;
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const index = indexes.get(parent);
        if (index !== undefined) {
          parentIndex = index;
          break;
        }
      }
      indexes.set(element, indexes.size);
      const computed = getComputedStyle(element);
      return {
        tag, text: "", attributes: role ? { role } : {}, bounds, parentIndex,
        properties: Object.fromEntries(properties.map((property) => [property, computed.getPropertyValue(property)])),
      };
    };
    const nodes = root && width > 0 && height > 0 && root.checkVisibility()
      ? [measure(root, "body", "", viewport), ...retained.map(({ element, tag, role, bounds }) =>
          measure(element, tag, role, bounds))]
      : [];
    return {
      scrollX,
      scrollY,
      data: {
        selector: "body", projection: "viewport-layout", nodes, truncated: node !== null, __rootRetained: nodes.length > 0,
      },
    };
  }, {
    scanLimit: 8192,
    regionLimit: componentCaptureLimits.regions,
    properties: [
      "display", "position", "background-color", "color", "font-size", "font-weight", "line-height",
      "gap", "padding-top", "padding-right", "padding-bottom", "padding-left", "overflow-x", "overflow-y",
      "align-items", "justify-content", "flex-direction", "border-radius",
    ],
  });
}

async function captureChildTargets(
  page: Page, selector: string, frameOptions: CaptureFrameOptions, truncated: boolean,
): Promise<Array<{ selector: string; frame?: string }>> {
  const scope = await resolveCaptureScopeBounded(page, selector, frameOptions);
  const selectors = await scope.locator.evaluate((root, input) => {
    const visible = (element: Element) => {
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" && box.width > 0 && box.height > 0;
    };
    const path = (element: Element): string => {
      const parts: string[] = [];
      let current: Element | null = element;
      while (current && current !== current.ownerDocument.documentElement) {
        let position = 1;
        for (let sibling = current.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
          if (sibling.localName === current.localName) position++;
        }
        parts.unshift(`${CSS.escape(current.localName)}:nth-of-type(${position})`);
        current = current.parentElement;
      }
      const selector = parts.join(" > ");
      return selector.length <= 256 ? selector : "";
    };
    const covered = new Set(input.truncated
      ? [root, ...Array.from(root.querySelectorAll("*")).slice(0, input.limit - 1)] : []);
    const uncovered = (element: Element) => !covered.has(element) ||
      Array.from(element.querySelectorAll("*")).some((child) => !covered.has(child) && visible(child));
    const branches = Array.from(root.children).filter(visible).filter(uncovered);
    const targets: string[] = [];
    const add = (element: Element) => {
      const selector = path(element);
      if (selector && !targets.includes(selector)) {
        targets.push(selector);
        return true;
      }
      return false;
    };
    const find = (element: Element, depth: number): boolean => {
      if (depth > 12 || !uncovered(element)) return false;
      const children = Array.from(element.children).filter(visible);
      if (children.length && (children.length === 1 || element.querySelectorAll("*").length > 40)) {
        for (const child of children) if (find(child, depth + 1)) return true;
        return false;
      }
      return !covered.has(element) && add(element);
    };
    for (const branch of branches) {
      if (targets.length >= 4) break;
      find(branch, 0);
    }
    if (targets.length < 4) {
      for (const branch of branches) {
        if (targets.length >= 4) break;
        const children = Array.from(branch.querySelectorAll("*")).filter(visible);
        for (const child of children) {
          if (targets.length >= 4) break;
          if (!covered.has(child) && child.querySelectorAll("*").length <= 40) add(child);
        }
      }
    }
    return targets;
  }, { truncated, limit: componentCaptureLimits.elements });
  return selectors.map((selector) => ({ selector, ...(scope.info ? { frame: scope.info.id } : {}) }));
}

type ComponentCaptureReadType = "styles" | "fonts" | "snapshot" | "state" | "breakpoints" | "css";

interface CachedComponentCaptureResult {
  id: string;
  key: string;
  scopeKey: string;
  readType: ComponentCaptureReadType;
  snapshot: ComponentCaptureObservation["snapshot"];
  viewport: ComponentCaptureObservation["viewport"];
  target: { selector?: string; elementId?: string; frame?: string };
  result: string;
}

const componentCaptureResultCaches = new WeakMap<Page, {
  byKey: Map<string, CachedComponentCaptureResult>;
  byId: Map<string, CachedComponentCaptureResult>;
  pending: Map<string, Promise<string>>;
  failures: CaptureTargetFailures;
}>();

interface ComponentCaptureToolDefinitionBase {
  name: ComponentCaptureToolName;
  description: string;
  properties: Record<string, unknown>;
  required: string[];
}

/** Reads the shared page. */
export interface LiveComponentCaptureToolDefinition extends ComponentCaptureToolDefinitionBase {
  source?: "page";
  run(
    page: Page,
    args: Record<string, unknown>,
    invocation?: { signal?: AbortSignal },
  ): Promise<string>;
}

/** Compares saved workspace evidence with the isolated preview. It never reads the shared page. */
export interface SavedEvidenceComponentCaptureToolDefinition extends ComponentCaptureToolDefinitionBase {
  source: "saved-evidence";
  runSaved(args: Record<string, unknown>): Promise<ComponentScreenshotComparison | {
    status: "matched" | "warning" | "differences-found" | "evidence-missing";
    differingPixelRatio: number | null;
    structureDifferences: PatternStructureComparison["differences"];
    reason?: string | null;
    nextStep?: string;
  }>;
}

export type ComponentCaptureToolDefinition =
  | LiveComponentCaptureToolDefinition
  | SavedEvidenceComponentCaptureToolDefinition;

export function componentCaptureToolDefinitions(
  options: ComponentCaptureToolOptions,
): ComponentCaptureToolDefinition[] {
  const frameProperty = {
    type: "string",
    description: "Optional frame id from a layout read, such as 1 or 1.2. Omit it to search the page and its readable frames.",
  };
  const selectorProperty = {
    type: "string",
    description: "A selector accepted directly by Playwright Locator, matching exactly 1 visible element. " +
      "Prefer an elementId from browser_snapshot. Do not pass locator code or options such as exact=true. " +
      "For a mode: \"layout\" page read, pass \"body\".",
  };
  const frameOptions = (args: Record<string, unknown>, observedFrame?: string): CaptureFrameOptions => ({
    ...(typeof args.frame === "string" ? { frame: requireText(args.frame, "frame") } :
      observedFrame ? { frame: observedFrame } : {}),
    ...(options.isFrameAllowed ? { isFrameAllowed: options.isFrameAllowed } : {}),
  });
  const target = (args: Record<string, unknown>) => {
    const selector = typeof args.selector === "string" ? requireText(args.selector, "selector") : undefined;
    const elementId = typeof args.elementId === "string" ? requireText(args.elementId, "elementId") : undefined;
    if (!selector && !elementId) {
      throw new Error("Pass selector or elementId. Prefer elementId from the current browser_snapshot.");
    }
    return {
      ...(elementId ? { elementId } : {}),
      ...(!elementId && selector ? { selector } : {}),
      ...(typeof args.frame === "string" ? { frame: requireText(args.frame, "frame") } : {}),
    };
  };
  const directRead = async (
    page: Page,
    args: Record<string, unknown>,
    readType: ComponentCaptureReadType,
    readOptions: Record<string, unknown>,
    capture: (selector: string, frame?: string) => Promise<string>,
    compact: (result: string) => string = (result) => result,
  ): Promise<string> => {
    const resultId = typeof args.resultId === "string"
      ? requireText(args.resultId, "resultId")
      : undefined;
    const selected = resultId ? undefined : target(args);
    return captureReusedComponentRead({
      page,
      readType,
      options: readOptions,
      ...(selected ? { target: selected } : {}),
      ...(resultId ? { resultId } : {}),
      capture,
      compact,
      detail: args.detail === true,
      observe: options.captureObservation,
    });
  };
  return [
    {
      name: "browser_component_styles",
      description: "Read bounded computed design values from one visible component region. No raw HTML or form values are returned.",
      properties: {
        selector: selectorProperty,
        elementId: { type: "string", description: "Stable numbered element ID from browser_snapshot." },
        resultId: { type: "string", description: "Reuse a prior capture result by its evidence ID." },
        detail: { type: "boolean", description: "Request omitted style declarations and rules again." },
        frame: frameProperty,
        tabId: { type: "string" },
      },
      required: [],
      run: async (page, args) => directRead(
        page, args, "styles", {}, (selector, frame) =>
          captureComponentStyles(page, selector, frameOptions(args, frame)), compactComponentCaptureResult,
      ),
    },
    {
      name: "browser_component_fonts",
      description: "Report loaded font faces and the declared and rendered font stacks used by one visible component region.",
      properties: {
        selector: selectorProperty,
        elementId: { type: "string", description: "Stable numbered element ID from browser_snapshot." },
        resultId: { type: "string", description: "Reuse a prior capture result by its evidence ID." },
        frame: frameProperty,
        tabId: { type: "string" },
      },
      required: [],
      run: async (page, args) => directRead(
        page, args, "fonts", {}, (selector, frame) =>
          captureComponentFonts(page, selector, frameOptions(args, frame)), compactComponentCaptureResult,
      ),
    },
    {
      name: "browser_component_snapshot",
      description: "Read one visible component, or bounded page/form layout facts in read-only layout mode. Layout mode also summarizes visible frames from approved sites and gives their frame ids. Bounds use top-page coordinates. Form values are replaced with same-shape synthetic values marked valueReplaced: true.",
      properties: {
        selector: selectorProperty,
        elementId: { type: "string", description: "Stable numbered element ID from browser_snapshot." },
        resultId: { type: "string", description: "Reuse a prior capture result by its evidence ID." },
        detail: { type: "boolean", description: "Request omitted node style declarations again." },
        mode: { type: "string", enum: ["component", "layout"], default: "component" },
        frame: frameProperty,
        tabId: { type: "string" },
      },
      required: [],
      run: async (page, args) => directRead(
        page, args, "snapshot", { mode: args.mode === "layout" ? "layout" : "component" },
        (selector, frame) => captureComponentSnapshot(
          page,
          selector,
          args.mode === "layout" ? "layout" : "component",
          frameOptions(args, frame),
        ),
        compactComponentCaptureResult,
      ),
    },
    {
      name: "browser_component_state",
      description: "Observe one fixed hover, focus, or open state and restore the page. The host rejects form submission and navigation.",
      properties: {
        selector: selectorProperty,
        elementId: { type: "string", description: "Stable numbered element ID from browser_snapshot." },
        actionSelector: { type: "string" },
        state: { type: "string", enum: ["hover", "focus", "open"] },
        frame: frameProperty,
        tabId: { type: "string" },
      },
      required: ["state"],
      run: async (page, args, invocation) => directRead(
        page, args, "state", { state: args.state, actionSelector: args.actionSelector ?? null },
        (selector, frame) => captureComponentState(
          page,
          selector,
          args.state as "hover" | "focus" | "open",
          typeof args.actionSelector === "string"
            ? requireText(args.actionSelector, "actionSelector")
            : undefined,
          frameOptions(args, frame),
          undefined,
          options.componentStateGate?.(invocation, page),
        ),
        compactComponentCaptureResult,
      ),
    },
    {
      name: "browser_component_breakpoints",
      description: "Sample one component at declared widths and restore the original viewport. Results are measured ranges, not stylesheet rules.",
      properties: {
        selector: selectorProperty,
        elementId: { type: "string", description: "Stable numbered element ID from browser_snapshot." },
        resultId: { type: "string", description: "Reuse a prior capture result by its evidence ID." },
        widths: { type: "array", items: { type: "integer", minimum: 320, maximum: 2560 }, maxItems: componentCaptureLimits.widths },
        frame: frameProperty,
        tabId: { type: "string" },
      },
      required: ["widths"],
      run: async (page, args) => directRead(
        page, args, "breakpoints", { widths: Array.isArray(args.widths) ? args.widths : [] },
        (selector, frame) => captureComponentBreakpoints(
          page,
          selector,
          Array.isArray(args.widths) ? args.widths : [],
          {
            ...(options.restoreViewport ? { restoreViewport: options.restoreViewport } : {}),
            expectedViewport: options.expectedViewport?.() ?? null,
            ...frameOptions(args, frame),
          },
        ),
        compactComponentCaptureResult,
      ),
    },
    {
      name: "browser_component_css",
      description: "Reference only: read the source CSS rules that style one component and its children (selectors, specificity, " +
        "stylesheet, winning declarations), the theme custom properties, media queries, transitions and keyframes, and a " +
        "sanitized HTML outline. Optional state forces :hover, :focus, :focus-visible, or :active without pointer input. " +
        "Write the Pack's own code from these facts; do not copy the source.",
      properties: {
        selector: selectorProperty,
        elementId: { type: "string", description: "Stable numbered element ID from browser_snapshot." },
        resultId: { type: "string", description: "Reuse a prior capture result by its evidence ID." },
        detail: { type: "boolean", description: "Request omitted CSS declarations and rules again." },
        state: { type: "string", enum: ["hover", "focus", "focus-visible", "active"] },
        frame: frameProperty,
        tabId: { type: "string" },
      },
      required: [],
      run: async (page, args) => directRead(
        page, args, "css", { state: typeof args.state === "string" ? args.state : null },
        (selector, frame) => inspectComponentCss(
          page,
          selector,
          typeof args.state === "string" ? args.state as CssInspectState : undefined,
          frameOptions(args, frame),
        ),
        compactComponentCssResult,
      ),
    },
    {
      name: "browser_compare_component_screenshots",
      description: "Compare a reviewed screenshot of the matching component region, state, and profile with the isolated Pack preview. A page screenshot is context, not component evidence. For a missing region, follow nextStep instead of editing the preview. Full pixels stay local.",
      properties: {
        evidenceId: { type: "string" },
        componentId: { type: "string" },
        profileId: { type: "string" },
        stateId: { type: "string" },
      },
      required: ["evidenceId", "componentId", "profileId", "stateId"],
      source: "saved-evidence",
      runSaved: async (args) => options.compare({
        evidenceId: requireText(args.evidenceId, "evidenceId"),
        componentId: requireText(args.componentId, "componentId"),
        profileId: requireText(args.profileId, "profileId"),
        stateId: requireText(args.stateId, "stateId"),
      }),
    },
    {
      name: "browser_compare_pattern_screenshots",
      description: "Compare one reviewed page-pattern capture with isolated preview pixels and fixed structural probes. The shared fidelity pixel limit and structural order checks both apply.",
      properties: {
        evidenceId: { type: "string" },
        patternId: { type: "string" },
        profileId: { type: "string" },
        stateId: { type: "string" },
      },
      required: ["evidenceId", "patternId", "profileId", "stateId"],
      source: "saved-evidence",
      runSaved: async (args) => {
        if (!options.comparePattern) throw new Error("Pattern screenshot comparison is unavailable.");
        return options.comparePattern({
          evidenceId: requireText(args.evidenceId, "evidenceId"),
          patternId: requireText(args.patternId, "patternId"),
          profileId: requireText(args.profileId, "profileId"),
          stateId: requireText(args.stateId, "stateId"),
        });
      },
    },
  ];
}

export async function captureReusedComponentRead(input: {
  page: Page;
  readType: ComponentCaptureReadType;
  target?: { selector?: string; elementId?: string; frame?: string };
  options: Record<string, unknown>;
  resultId?: string;
  capture: (selector: string, frame?: string) => Promise<string>;
  compact: (result: string) => string;
  detail?: boolean;
  observe?: ComponentCaptureToolOptions["captureObservation"];
}): Promise<string> {
  const state = componentCaptureResultCaches.get(input.page) ?? {
    byKey: new Map<string, CachedComponentCaptureResult>(),
    byId: new Map<string, CachedComponentCaptureResult>(),
    pending: new Map<string, Promise<string>>(),
    failures: new CaptureTargetFailures(),
  };
  componentCaptureResultCaches.set(input.page, state);

  if (!input.observe) {
    const selector = input.target?.selector;
    if (!selector) throw new Error("Pass selector when shared browser observation is unavailable.");
    if (input.resultId) throw new Error("The requested browser capture result is unavailable.");
    return input.compact(await input.capture(selector));
  }

  const previous = input.resultId ? state.byId.get(input.resultId) : undefined;
  if (input.resultId && !previous) {
    throw new Error("The requested browser capture result is unavailable.");
  }
  if (previous && previous.readType !== input.readType) {
    throw new Error("The requested browser capture result belongs to a different read.");
  }
  const requestedTarget = input.target ?? previous?.target;
  if (!requestedTarget) throw new Error("Choose a region or element to capture.");
  if (requestedTarget.frame) {
    if (input.resultId) {
      throw new Error("Frame capture results cannot be reused. Run the frame read again.");
    }
    const selector = requestedTarget.selector ?? requestedTarget.elementId;
    if (!selector) throw new Error("Choose a region or element in the frame.");
    const resolved = input.observe
      ? await input.observe(input.page, requestedTarget)
      : undefined;
    const capture = () => input.capture(resolved?.selector ?? selector, requestedTarget.frame);
    const value = await state.failures.run(
      JSON.stringify([input.readType, requestedTarget, input.options]),
      () => JSON.stringify(resolved?.snapshot ?? null),
      capture,
    );
    return input.detail ? value : input.compact(value);
  }
  let before: ComponentCaptureObservation;
  try {
    before = await input.observe(input.page, requestedTarget);
  } catch (error) {
    if (!input.resultId && requestedTarget.selector) {
      return input.compact(await input.capture(requestedTarget.selector));
    }
    throw error;
  }
  const selector = before.selector;
  if (!selector) throw new Error("The observed browser element is unavailable.");
  const keyOptions = previous && input.resultId ? undefined : {
    ...input.options,
    ...(input.target?.frame ? { frame: input.target.frame } : {}),
  };
  const key = previous && input.resultId ? previous.key : JSON.stringify([
    before.scopeKey,
    before.snapshot.browserId,
    before.snapshot.tabId,
    before.snapshot.documentKey,
    before.snapshot.revision,
    before.viewport,
    input.target?.elementId ?? input.target?.selector,
    input.readType,
    keyOptions,
  ]);
  if (previous && (previous.snapshot.revision !== before.snapshot.revision ||
      previous.snapshot.documentKey !== before.snapshot.documentKey ||
      previous.scopeKey !== before.scopeKey)) {
    throw new Error("The captured browser result is stale. Run the read again.");
  }
  const cached = input.resultId ? previous : state.byKey.get(key);
  if (cached && sameComponentCaptureRevision(cached, before)) {
    return input.resultId || input.detail
      ? attachCaptureMetadata(cached.result, cached.id, true, false)
      : attachCaptureMetadata(input.compact(cached.result), cached.id, true, false);
  }
  if (input.resultId) {
    throw new Error("The captured browser result is stale. Run the read again.");
  }
  if (input.readType === "state") {
    const raw = await input.capture(selector, before.frame);
    return input.compact(raw);
  }
  const pending = state.pending.get(key);
  if (pending) return pending;
  const operation = (async () => {
    const raw = await state.failures.run(
      JSON.stringify([input.readType, requestedTarget, keyOptions, before.scopeKey]),
      () => JSON.stringify([before.snapshot, before.viewport]),
      () => input.capture(selector, before.frame),
    );
    const after = await input.observe!(input.page, requestedTarget);
    if (!sameObservation(before, after)) {
      throw new Error("The page changed while the component was captured.");
    }
    const compacted = input.detail ? raw : input.compact(raw);
    const id = `capture-${before.snapshot.revision}-${createCaptureResultId()}`;
    const entry: CachedComponentCaptureResult = {
      id,
      key,
      scopeKey: before.scopeKey,
      readType: input.readType,
      snapshot: before.snapshot,
      viewport: before.viewport,
      target: requestedTarget,
      result: raw,
    };
    pruneComponentCaptureCache(state);
    state.byKey.set(key, entry);
    state.byId.set(id, entry);
    return attachCaptureMetadata(compacted, id, true, false);
  })();
  state.pending.set(key, operation);
  try {
    return await operation;
  } finally {
    state.pending.delete(key);
  }
}

function sameObservation(
  left: ComponentCaptureObservation,
  right: ComponentCaptureObservation,
): boolean {
  return left.scopeKey === right.scopeKey &&
    left.snapshot.browserId === right.snapshot.browserId &&
    left.snapshot.tabId === right.snapshot.tabId &&
    left.snapshot.documentKey === right.snapshot.documentKey &&
    left.snapshot.revision === right.snapshot.revision &&
    JSON.stringify(left.viewport) === JSON.stringify(right.viewport);
}

function sameComponentCaptureRevision(
  cached: CachedComponentCaptureResult,
  observation: ComponentCaptureObservation,
): boolean {
  return cached.scopeKey === observation.scopeKey &&
    cached.snapshot.browserId === observation.snapshot.browserId &&
    cached.snapshot.tabId === observation.snapshot.tabId &&
    cached.snapshot.documentKey === observation.snapshot.documentKey &&
    cached.snapshot.revision === observation.snapshot.revision &&
    JSON.stringify(cached.viewport) === JSON.stringify(observation.viewport);
}

function createCaptureResultId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function pruneComponentCaptureCache(state: {
  byKey: Map<string, CachedComponentCaptureResult>;
  byId: Map<string, CachedComponentCaptureResult>;
}): void {
  if (state.byKey.size < 32) return;
  const oldest = [...state.byKey.values()].sort((a, b) => a.id.localeCompare(b.id))[0];
  if (!oldest) return;
  state.byKey.delete(oldest.key);
  state.byId.delete(oldest.id);
}

function attachCaptureMetadata(
  result: string,
  evidenceId: string,
  cachedResult: boolean,
  referenceOnly: boolean,
): string {
  if (referenceOnly) return JSON.stringify({ evidenceId, unchanged: true });
  const value = JSON.parse(result) as unknown;
  return boundedResult(value && typeof value === "object" && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>), evidenceId, cachedResult }
    : { result: value, evidenceId, cachedResult }, componentCaptureLimits.outputBytes);
}

export function compactComponentCaptureResult(result: string): string {
  return boundedResult(compactComponentCaptureValue(result), componentCaptureLimits.outputBytes);
}

function compactComponentCaptureStructure(result: string): string {
  return JSON.stringify(compactComponentCaptureValue(result));
}

function compactComponentCaptureValue(result: string): Record<string, unknown> {
  const value = JSON.parse(result) as Record<string, unknown>;
  const copy = structuredClone(value);
  const seen = new Map<string, number>();
  const styles: Array<Record<string, string>> = [];
  const visit = (item: unknown): void => {
    if (Array.isArray(item)) {
      for (const child of item) visit(child);
      return;
    }
    if (!item || typeof item !== "object") return;
    const record = item as Record<string, unknown>;
    const properties = record.properties;
    if (properties && typeof properties === "object" && !Array.isArray(properties)) {
      const key = JSON.stringify(properties);
      let index = seen.get(key);
      if (index === undefined) {
        index = styles.length;
        seen.set(key, index);
        styles.push(properties as Record<string, string>);
      }
      delete record.properties;
      record.styleIndex = index;
    }
    for (const child of Object.values(record)) visit(child);
  };
  visit(copy);
  if (styles.length) copy.styles = styles;
  return copy;
}

export function compactComponentCssResult(result: string): string {
  const value = JSON.parse(result) as Record<string, unknown>;
  const copy = structuredClone(value);
  const declarations = new Map<string, number>();
  for (const element of (copy.elements ?? []) as Array<{
    rules?: Array<{ declarations?: Array<{ name: string; value: string }> }>
  }>) {
    for (const rule of element.rules ?? []) {
      const compact: number[] = [];
      for (const declaration of rule.declarations ?? []) {
        const key = JSON.stringify(declaration);
        let index = declarations.get(key);
        if (index === undefined) {
          index = declarations.size;
          declarations.set(key, index);
        }
        compact.push(index);
      }
      (rule as { declarationIndexes?: number[]; declarations?: unknown }).declarationIndexes = compact;
      delete rule.declarations;
    }
  }
  if (declarations.size) {
    copy.declarations = [...declarations.entries()]
      .sort((a, b) => a[1] - b[1])
      .map(([serialized]) => JSON.parse(serialized));
  }
  return boundedResult(copy, componentCaptureLimits.outputBytes);
}

export async function captureComponentStyles(
  page: Page,
  selector: string,
  frameOptions: CaptureFrameOptions = {},
): Promise<string> {
  const scope = await resolveCaptureScopeBounded(page, selector, frameOptions);
  const target = scope.locator;
  const matchCount = await locatorCountBounded(target);
  await visibleCaptureTarget(target, matchCount);
  const result = await boundedCaptureOperation(target.evaluate((root, input) => {
    const nodes = [root, ...Array.from(root.querySelectorAll("*"))].filter((element) => {
      const style = getComputedStyle(element);
      const bounds = element.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" &&
        bounds.width > 0 && bounds.height > 0;
    }).slice(0, input.limit);
    const values = nodes.map((element, index) => {
      const computed = getComputedStyle(element);
      const bounds = element.getBoundingClientRect();
      const properties: Record<string, string> = {};
      for (const name of input.allowed as string[]) {
        const value = computed.getPropertyValue(name).trim();
        if (value) properties[name] = value;
      }
      return {
        index,
        tag: element.localName,
        role: element.getAttribute("role"),
        bounds: {
          x: Math.round(bounds.x * 100) / 100, y: Math.round(bounds.y * 100) / 100,
          width: Math.round(bounds.width * 100) / 100, height: Math.round(bounds.height * 100) / 100,
        },
        properties,
      };
    });
    const customProperties = new Set<string>();
    const allElements = [root, ...Array.from(root.querySelectorAll("*"))];
    for (const element of allElements) {
      for (const match of (element.getAttribute("style") ?? "")
          .matchAll(/var\((--[A-Za-z0-9_-]+)/gu)) {
        customProperties.add(match[1]!);
      }
    }
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList;
      try { rules = sheet.cssRules; } catch { continue; }
      for (const rule of Array.from(rules).slice(0, 2_000)) {
        if (rule instanceof CSSStyleRule) {
          try {
            if (!allElements.some((element) => element.matches(rule.selectorText))) continue;
          } catch { continue; }
          for (const match of rule.cssText.matchAll(/var\((--[A-Za-z0-9_-]+)/gu)) {
            customProperties.add(match[1]!);
          }
          for (let index = 0; index < rule.style.length; index++) {
            const name = rule.style.item(index);
            for (const match of rule.style.getPropertyValue(name)
                .matchAll(/var\((--[A-Za-z0-9_-]+)/gu)) {
              customProperties.add(match[1]!);
            }
          }
        }
      }
    }
    return {
      selector: input.selector,
      elementCount: values.length,
      truncated: nodes.length >= input.limit,
      prefersReducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      customPropertyLinks: [...customProperties].sort().slice(0, 256),
      elements: values,
    };
  }, { allowed: [...allowedProperties], limit: componentCaptureLimits.elements, selector }),
  captureReadTimeoutMs, "component style read");
  return boundedResult(redactToolJsonValue(withFrame(result, scope)), componentCaptureLimits.stylesChars);
}

export async function captureComponentFonts(
  page: Page,
  selector: string,
  frameOptions: CaptureFrameOptions = {},
): Promise<string> {
  const scope = await resolveCaptureScopeBounded(page, selector, frameOptions);
  const target = scope.locator;
  const matchCount = await locatorCountBounded(target);
  await visibleCaptureTarget(scope.locator, matchCount);
  await (scope.target as Page).evaluate(async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        document.fonts.ready,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 4_000);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  });
  const result = await boundedCaptureOperation(target.evaluate((root, limit) => {
    const allNodes = [root, ...Array.from(root.querySelectorAll("*"))];
    const nodes = allNodes.filter((element) => {
      const style = getComputedStyle(element);
      const bounds = element.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" &&
        bounds.width > 0 && bounds.height > 0;
    }).slice(0, limit);
    const declared = nodes.map((element, index) => {
      const style = getComputedStyle(element);
      const stack = style.fontFamily.split(",").map((face) => face.trim());
      return {
        index,
        domIndex: allNodes.indexOf(element),
        declaredStack: stack,
        availableFace: stack.find((face) => document.fonts.check(`16px ${face}`)) ?? null,
        weight: style.fontWeight,
        style: style.fontStyle,
        size: style.fontSize,
        lineHeight: style.lineHeight,
        variationAxes: style.fontVariationSettings === "normal" ? null : style.fontVariationSettings,
      };
    });
    const declaredFamilies = new Set(declared.flatMap((entry) =>
      entry.declaredStack.map((face) => face.replace(/^["']|["']$/gu, "").toLowerCase())));
    const faces: Array<Record<string, string | null>> = [];
    document.fonts.forEach((face) => {
      if (faces.length >= 256) return;
      if (!declaredFamilies.has(face.family.replace(/^["']|["']$/gu, "").toLowerCase())) return;
      faces.push({
        family: face.family,
        weight: String(face.weight),
        style: face.style,
        status: face.status,
        unicodeRange: face.unicodeRange || null,
      });
    });
    return { selector: "", declared, faces, truncated: nodes.length >= limit };
  }, componentCaptureLimits.elements), captureReadTimeoutMs, "component font read");
  const typed = result as {
    selector: string;
    declared: Array<Record<string, unknown> & { renderedFace?: string | null; usedFaces?: unknown[] }>;
  };
  const platformFaces = await capturePlatformFonts(page, selector, scope);
  for (const sample of typed.declared) {
    const usedFaces = platformFaces.get(Number(sample.domIndex)) ?? [];
    sample.usedFaces = usedFaces;
    sample.renderedFace = typeof usedFaces[0]?.familyName === "string"
      ? usedFaces[0]!.familyName
      : null;
  }
  typed.selector = selector;
  (typed as Record<string, unknown>).fontEvidence = platformFaces.size
    ? { source: "browser-platform-fonts", gap: null }
    : {
        source: "declared-font-stacks",
        gap: "The browser did not expose the platform font used for the sampled nodes.",
      };
  return boundedResult(redactToolJsonValue(withFrame(result, scope)), componentCaptureLimits.textChars);
}

/** Adds the frame id and origin to a framed result and moves its bounds to top-page coordinates. */
function withFrame<T>(value: T, scope: CaptureScope): T {
  if (!scope.info || !value || typeof value !== "object") return value;
  return { ...withFrameCoordinates(value, scope.info), frame: scope.info } as T;
}

export async function captureComponentSnapshot(
  page: Page,
  selector: string,
  mode: "component" | "layout" = "component",
  frameOptions: CaptureFrameOptions = {},
  preserveStructure = false,
): Promise<string> {
  return boundedCaptureOperation(
    captureComponentSnapshotNow(page, selector, mode, frameOptions, preserveStructure),
    snapshotTimeoutMs,
    "component snapshot",
  );
}

async function captureComponentSnapshotNow(
  page: Page,
  selector: string,
  mode: "component" | "layout" = "component",
  frameOptions: CaptureFrameOptions = {},
  preserveStructure = false,
): Promise<string> {
  const scope = await resolveCaptureScopeBounded(page, selector, frameOptions);
  if (mode !== "layout") return snapshotInScope(scope, selector, preserveStructure);
  await waitForBodyLoad(scope, selector);
  const matchCount = await locatorCountBounded(scope.locator);
  await visibleCaptureTarget(scope.locator, matchCount);
  const layout = withFrame(await captureComponentLayout(scope, selector), scope);
  const childDeadline = Date.now() + childFrameBudgetMs;
  const childWalk = await boundedCaptureOperation(
    layoutChildFrames(page, scope, frameOptions),
    Math.max(1, childDeadline - Date.now()),
    "child frame walk",
  ).catch(() => ({ frames: [], inventory: { readable: [], skipped: [] } }));
  const { frames, inventory } = childWalk;
  const frameLayouts: unknown[] = [];
  for (const { entry, info } of frames) {
    const remaining = childDeadline - Date.now();
    if (remaining <= 0) break;
    try {
      const childScope = { target: entry.frame, locator: entry.frame.locator("body"), info };
      const child = await boundedCaptureOperation((async () => {
        await waitForBodyLoad(childScope, "body");
        return captureComponentLayout(childScope, "body", childFrameReadTimeoutMs);
      })(), Math.min(childFrameReadTimeoutMs, remaining), "child frame layout read") as unknown as {
        regions: unknown[];
        componentPlacements: unknown[];
        form: { present: boolean };
        truncated: boolean;
      };
      const placed = withFrameCoordinates(child, info);
      frameLayouts.push({
        frame: info,
        regions: placed.regions,
        componentPlacements: placed.componentPlacements.slice(0, captureFrameLimits.layoutPlacementsPerFrame),
        formPresent: placed.form.present,
        truncated: placed.truncated ||
          placed.componentPlacements.length > captureFrameLimits.layoutPlacementsPerFrame,
      });
    } catch (error) {
      if (!(error instanceof Error && error.message.endsWith(" timed out."))) {
        frameLayouts.push({ frame: info, gap: "The frame changed while it was read." });
      }
    }
  }
  return boundedResult(redactToolJsonValue({
    ...(frameLayouts.length ? {
      frames: frameLayouts,
      framesNote: "Read one frame in detail by passing its frame id with a body or component selector.",
    } : {}),
    ...(inventory.skipped.length ? { skippedFrameCount: inventory.skipped.length } : {}),
    ...layout,
  }), componentCaptureLimits.stylesChars);
}

async function snapshotInScope(
  scope: CaptureScope,
  selector: string,
  preserveStructure = false,
): Promise<string> {
  const target = scope.locator;
  const matchCount = await locatorCountBounded(target);
  await visibleCaptureTarget(target, matchCount);
  const result = await boundedCaptureOperation(target.evaluate((root, input) => {
    (globalThis as unknown as { __name?: <T>(value: T) => T }).__name ??=
      <T>(value: T) => value;
    const labelTextRegex = /^(?:(?:current|default|primary|active|azure|selected)\s+)?(?:tenant|subscription|directory|account|signed\s+in\s+as|current\s+user|user|e-?mail)(?:\s+(?:id|name|address))?$/iu;
    const interactiveSelector = "button, a, input, select, textarea, [role='button'], [role='link'], [role='menuitem'], [role='tab']";
    const guidRegex = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
    const emailRegex = /^[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}$/u;
    const numberRegex = /^-?\d+(?:[.,]\d+)?$/u;
    const elements = [root, ...Array.from(root.querySelectorAll("*"))].slice(0, input.limit);
    const redactedSubtrees = new Map<Element, string>();
    const accountSignalRegex = /\b(account|profile|persona|avatar|user[-_ ]?(?:menu|info|profile|button|badge|card|name)|tenant|directory|subscription|signed[-_ ]?in|me[-_ ]?control|current[-_ ]?user)\b/iu;
    const detectAccountControl = (element: Element, box: DOMRect): {
      isAccountControl: boolean;
      accountControlKind: AccountControlKind | null;
    } => {
      const inHeaderOrMenu = Boolean(
        element.closest("header, [role='banner'], nav, [role='navigation'], [role='menubar'], [role='menu'], [role='toolbar']"),
      ) || box.top <= 160;
      const isControlOrLeaf = element.matches("button, a, img, [role='button'], [role='link'], [role='menuitem'], [role='img']") ||
        element.children.length === 0;
      if (!isControlOrLeaf) return { isAccountControl: false, accountControlKind: null };
      const ownSignals = [
        element.id,
        typeof element.className === "string" ? element.className : "",
        element.getAttribute("aria-label") ?? "",
        element.getAttribute("title") ?? "",
        element.getAttribute("alt") ?? "",
        ...Array.from(element.attributes)
          .filter((attr) => attr.name.startsWith("data-"))
          .map((attr) => `${attr.name}=${attr.value}`),
      ].join(" ");
      let ancestorSignals = "";
      let cursor: Element | null = element.parentElement;
      for (let steps = 0; cursor && steps < 3; steps++, cursor = cursor.parentElement) {
        const cursorLabel = `${cursor.id} ${typeof cursor.className === "string" ? cursor.className : ""} ${cursor.getAttribute("aria-label") ?? ""} ${Array.from(cursor.attributes).filter((a) => a.name.startsWith("data-")).map((a) => `${a.name}=${a.value}`).join(" ")}`;
        if (inHeaderOrMenu || cursor.matches("button, a, [role='button'], [role='link'], [role='menuitem'], header, [role='banner'], [role='menu'], [role='menubar']") || accountSignalRegex.test(cursorLabel)) {
          ancestorSignals += ` ${cursorLabel}`;
        }
      }
      const combined = `${ownSignals} ${ancestorSignals}`;
      const matched = accountSignalRegex.exec(combined);
      if (!matched) {
        return { isAccountControl: false, accountControlKind: null };
      }
      const token = matched[1]!.toLowerCase();
      const accountControlKind: AccountControlKind = token.includes("tenant")
        ? "tenant"
        : token.includes("directory")
          ? "directory"
          : token.includes("subscription")
            ? "subscription"
            : token.includes("account")
              ? "account"
              : "persona";
      return { isAccountControl: true, accountControlKind };
    };
    const nodes: Array<{
      parentIndex: number | null;
      tag: string;
      attributes: Record<string, string>;
      text: string;
      fieldKind: "input" | "textarea" | "select" | "contenteditable" | null;
      valueShape: "empty" | "password" | "email" | "guid" | "number" | "multiline" | "text";
      valueLength: number;
      redactedLabelKind: string | null;
      isAccountControl: boolean;
      accountControlKind: AccountControlKind | null;
      bounds: { x: number; y: number; width: number; height: number };
      properties: Record<string, string>;
      pseudo?: Record<string, Record<string, string>>;
    }> = [];
    const retainedIndexes = new Map<Element, number>();
    let rootRetained = false;
    for (const element of elements) {
      let depth = 0;
      if (element !== root) {
        for (let parent = element.parentElement; parent && parent !== root; parent = parent.parentElement) depth++;
        depth++;
      }
      const style = getComputedStyle(element);
      const bounds = element.getBoundingClientRect();

      let inheritedLabelKind: string | null = null;
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const found = redactedSubtrees.get(parent);
        if (found) {
          inheritedLabelKind = found;
          break;
        }
        if (parent === root) break;
      }

      let prevSibling: Element | null = element.previousElementSibling;
      for (let steps = 0; prevSibling && steps < 3; steps++) {
        const prevText = (prevSibling.textContent ?? "").replace(/\s+/gu, " ").trim();
        const prevAria = (prevSibling.getAttribute("aria-label") ?? "").trim();
        if (prevText || prevAria) break;
        prevSibling = prevSibling.previousElementSibling;
      }
      let prevLabelKind: string | null = null;
      if (prevSibling) {
        const prevRaw = (prevSibling.textContent ?? "").replace(/\s+/gu, " ").trim();
        const prevHasDelimiter = /[:=]\s*$/u.test(prevRaw);
        const prevInteractive = prevSibling.matches(interactiveSelector);
        if (!prevInteractive || prevHasDelimiter) {
          const prevNormalized = prevRaw.replace(/[:=]+$/u, "").trim();
          const prevAria = (prevSibling.getAttribute("aria-label") ?? "").replace(/\s+/gu, " ").trim().replace(/[:=]+$/u, "").trim();
          const candidateText = (Boolean(prevNormalized) && prevNormalized.length <= 60 && labelTextRegex.test(prevNormalized))
            ? prevNormalized
            : (!prevRaw && Boolean(prevAria) && prevAria.length <= 60 && labelTextRegex.test(prevAria))
              ? prevAria
              : "";
          if (candidateText) {
            const lower = candidateText.toLowerCase();
            prevLabelKind = lower.includes("tenant")
              ? "tenant"
              : lower.includes("subscription")
                ? "subscription"
                : lower.includes("directory")
                  ? "directory"
                  : lower.includes("account")
                    ? "account"
                    : lower.includes("mail")
                      ? "email"
                      : "user";
          }
        }
      }

      const selfAria = (element.getAttribute("aria-label") ?? "").replace(/\s+/gu, " ").trim().replace(/[:=]+$/u, "").trim();
      let selfAriaKind: string | null = null;
      if (!element.matches("button, a, [role='button'], [role='link']") &&
          Boolean(selfAria) && selfAria.length <= 60 && labelTextRegex.test(selfAria)) {
        const lower = selfAria.toLowerCase();
        selfAriaKind = lower.includes("tenant")
          ? "tenant"
          : lower.includes("subscription")
            ? "subscription"
            : lower.includes("directory")
              ? "directory"
              : lower.includes("account")
                ? "account"
                : lower.includes("mail")
                  ? "email"
                  : "user";
      }

      const activeLabelKind = inheritedLabelKind ?? prevLabelKind ?? selfAriaKind;
      if (style.display !== "none" && style.visibility !== "hidden" && activeLabelKind) {
        redactedSubtrees.set(element, activeLabelKind);
      }

      if (depth > input.maxDepth || style.display === "none" || style.visibility === "hidden" ||
          bounds.width <= 0 || bounds.height <= 0) continue;
      if (element === root) rootRetained = true;

      const isEditable = (element as HTMLElement).isContentEditable ||
        Boolean(element.closest("[contenteditable]"));
      const isFormInput = element instanceof HTMLInputElement;
      const isFormTextarea = element instanceof HTMLTextAreaElement;
      const isFormSelect = element instanceof HTMLSelectElement;
      const isOptionInSelect = Boolean(element.closest("select")) && !isFormSelect;

      let fieldKind: "input" | "textarea" | "select" | "contenteditable" | null = null;
      let valueShape: "empty" | "password" | "email" | "guid" | "number" | "multiline" | "text" = "empty";
      let valueLength = 0;
      let redactedLabelKind: string | null = null;
      let text = "";

      if (isFormInput) {
        fieldKind = "input";
        const rawVal = element.value ?? "";
        valueLength = Math.min(rawVal.length, 500);
        if (rawVal.length > 0) {
          const t = element.type.toLowerCase();
          if (t === "password") valueShape = "password";
          else if (t === "email" || emailRegex.test(rawVal.trim())) valueShape = "email";
          else if (guidRegex.test(rawVal.trim())) valueShape = "guid";
          else if (t === "number" || numberRegex.test(rawVal.trim())) valueShape = "number";
          else valueShape = "text";
        }
      } else if (isFormTextarea) {
        fieldKind = "textarea";
        const rawVal = element.value ?? "";
        valueLength = Math.min(rawVal.length, 500);
        if (rawVal.length > 0) {
          valueShape = rawVal.includes("\n") || rawVal.length > 40 ? "multiline" : "text";
        }
      } else if (isFormSelect) {
        fieldKind = "select";
        const selectedText = Array.from(element.selectedOptions)
          .map((opt) => (opt.textContent ?? "").trim())
          .filter(Boolean)
          .join(", ");
        const rawVal = selectedText || element.value || "";
        valueLength = Math.min(rawVal.length, 500);
        if (rawVal.length > 0) {
          if (guidRegex.test(rawVal.trim())) valueShape = "guid";
          else if (emailRegex.test(rawVal.trim())) valueShape = "email";
          else valueShape = "text";
          redactedLabelKind = activeLabelKind ?? "select";
        }
      } else if (isEditable) {
        fieldKind = "contenteditable";
        const rawText = Array.from(element.childNodes)
          .filter((node) => node.nodeType === Node.TEXT_NODE)
          .map((node) => node.textContent ?? "")
          .join(" ")
          .replace(/\s+/gu, " ")
          .trim();
        valueLength = Math.min(rawText.length, 500);
        if (rawText.length > 0) {
          if (emailRegex.test(rawText)) valueShape = "email";
          else if (guidRegex.test(rawText)) valueShape = "guid";
          else if (numberRegex.test(rawText)) valueShape = "number";
          else valueShape = "text";
        }
      } else if (isOptionInSelect) {
        const rawText = (element.textContent ?? "").replace(/\s+/gu, " ").trim();
        valueLength = Math.min(rawText.length, 500);
        if (rawText.length > 0) {
          valueShape = "text";
          redactedLabelKind = "select";
        }
      } else if (activeLabelKind) {
        const raw = Array.from(element.childNodes)
          .filter((node) => node.nodeType === Node.TEXT_NODE)
          .map((node) => node.textContent ?? "")
          .join(" ")
          .replace(/\s+/gu, " ")
          .trim();
        if (raw) {
          valueLength = Math.min(raw.length, 500);
          redactedLabelKind = activeLabelKind;
          if (emailRegex.test(raw) || activeLabelKind === "email") valueShape = "email";
          else if (guidRegex.test(raw)) valueShape = "guid";
          else if (numberRegex.test(raw)) valueShape = "number";
          else valueShape = "text";
        }
      } else {
        const pieces: string[] = [];
        let followingLabelKind: string | null = null;
        for (const node of Array.from(element.childNodes)) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            const child = node as Element;
            const childRaw = (child.textContent ?? "").replace(/\s+/gu, " ").trim();
            const childDelimiter = /[:=]\s*$/u.test(childRaw);
            const childInteractive = child.matches(interactiveSelector);
            const childNormalized = childRaw.replace(/[:=]+$/u, "").trim();
            const childAria = (child.getAttribute("aria-label") ?? "").replace(/\s+/gu, " ").trim().replace(/[:=]+$/u, "").trim();
            const matchedText = (!childInteractive || childDelimiter)
              ? ((Boolean(childNormalized) && childNormalized.length <= 60 && labelTextRegex.test(childNormalized))
                  ? childNormalized
                  : (!childRaw && Boolean(childAria) && childAria.length <= 60 && labelTextRegex.test(childAria))
                    ? childAria
                    : "")
              : "";
            if (matchedText) {
              const lower = matchedText.toLowerCase();
              followingLabelKind = lower.includes("tenant")
                ? "tenant"
                : lower.includes("subscription")
                  ? "subscription"
                  : lower.includes("directory")
                    ? "directory"
                    : lower.includes("account")
                      ? "account"
                      : lower.includes("mail")
                        ? "email"
                        : "user";
            } else {
              followingLabelKind = null;
            }
          } else if (node.nodeType === Node.TEXT_NODE) {
            const chunk = (node.textContent ?? "").replace(/\s+/gu, " ").trim();
            if (chunk) {
              if (followingLabelKind) {
                pieces.push(
                  followingLabelKind === "email"
                    ? "name@example.com"
                    : `Sample ${followingLabelKind}`,
                );
                redactedLabelKind = followingLabelKind;
                valueShape = followingLabelKind === "email" ? "email" : "text";
                valueLength = chunk.length;
              } else {
                pieces.push(chunk);
              }
            }
          }
        }
        text = pieces.join(" ").replace(/\s+/gu, " ").trim();
      }

      const safeAttributes: Record<string, string> = {};
      for (const name of [
        "role",
        "type",
        "placeholder",
        "contenteditable",
        "aria-label",
        "title",
        "alt",
        "aria-invalid",
        "aria-required",
        "aria-expanded",
        "aria-selected",
        "aria-checked",
        "aria-disabled",
        "data-demo-target",
      ]) {
        const value = element.getAttribute(name);
        if (value !== null && (value !== "" || name === "contenteditable")) {
          safeAttributes[name] = value === "" ? "true" : value.slice(0, 200);
        }
      }
      const labelledByText = (element.getAttribute("aria-labelledby") ?? "")
        .split(/\s+/u)
        .filter(Boolean)
        .map((id) => (document.getElementById(id)?.textContent ?? "").replace(/\s+/gu, " ").trim())
        .filter(Boolean)
        .join(" ")
        .slice(0, 200);
      if (labelledByText) safeAttributes["aria-labelledby-text"] = labelledByText;
      const describedByText = (element.getAttribute("aria-describedby") ?? "")
        .split(/\s+/u)
        .filter(Boolean)
        .map((id) => (document.getElementById(id)?.textContent ?? "").replace(/\s+/gu, " ").trim())
        .filter(Boolean)
        .join(" ")
        .slice(0, 200);
      if (describedByText) safeAttributes["aria-describedby-text"] = describedByText;
      let dataCount = 0;
      for (const attr of Array.from(element.attributes)) {
        if (!attr.name.startsWith("data-") || attr.name === "data-demo-target") continue;
        if (dataCount >= 8) break;
        if (attr.value) {
          safeAttributes[attr.name] = attr.value.slice(0, 200);
          dataCount++;
        }
      }
      if (element.hasAttribute("disabled") || (element as HTMLInputElement).disabled) {
        safeAttributes.disabled = "true";
      }
      if (element.hasAttribute("readonly") || (element as HTMLInputElement).readOnly) {
        safeAttributes.readonly = "true";
      }
      if (element.hasAttribute("required") || (element as HTMLInputElement).required) {
        safeAttributes.required = "true";
      }
      if ((isFormInput || isFormTextarea || isFormSelect) && element.matches(":invalid") && !safeAttributes["aria-invalid"]) {
        safeAttributes["aria-invalid"] = "true";
      }
      const accountInfo = detectAccountControl(element, bounds);

      const properties: Record<string, string> = {};
      for (const name of input.properties as string[]) {
        const value = style.getPropertyValue(name).trim();
        if (value) properties[name] = value;
      }
      const pseudo: Record<string, Record<string, string>> = {};
      for (const name of ["::before", "::after"]) {
        const resolved = getComputedStyle(element, name);
        if (resolved.content && resolved.content !== "none" && resolved.content !== '""') {
          pseudo[name] = {};
          for (const property of input.properties as string[]) {
            const value = resolved.getPropertyValue(property).trim();
            if (value) pseudo[name]![property] = value;
          }
        }
      }
      let parentIndex: number | null = null;
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const retainedIndex = retainedIndexes.get(parent);
        if (retainedIndex !== undefined) {
          parentIndex = retainedIndex;
          break;
        }
      }
      retainedIndexes.set(element, nodes.length);
      nodes.push({
        parentIndex,
        tag: element.localName,
        attributes: safeAttributes,
        text,
        fieldKind,
        valueShape,
        valueLength,
        redactedLabelKind,
        isAccountControl: accountInfo.isAccountControl,
        accountControlKind: accountInfo.accountControlKind,
        bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
        properties,
        ...(Object.keys(pseudo).length ? { pseudo } : {}),
      });
    }
    return {
      selector: input.selector,
      nodes,
      truncated: [root, ...Array.from(root.querySelectorAll("*"))].length > input.limit,
      __rootRetained: rootRetained,
    };
  }, {
    selector,
    limit: componentCaptureLimits.elements,
    maxDepth: componentCaptureLimits.depth,
    properties: [...allowedProperties],
  }), captureReadTimeoutMs, "component snapshot read");

  const scrubbedNodes = redactCapturedComponentNodes(result.nodes as RawCapturedComponentNode[]);

  const complete = withFrame({
    selector: result.selector,
    nodes: scrubbedNodes,
    truncated: result.truncated,
    ...(preserveStructure ? { __rootRetained: result.__rootRetained } : {}),
  }, scope);
  return preserveStructure
    ? JSON.stringify(complete)
    : boundedResult(complete, componentCaptureLimits.stylesChars);
}

async function captureComponentLayout(
  scope: CaptureScope,
  selector: string,
  timeoutMs = captureReadTimeoutMs,
) {
  const result = await boundedCaptureOperation(scope.locator.evaluate((root, input) => {
    (globalThis as unknown as { __name?: <T>(value: T) => T }).__name ??=
      <T>(value: T) => value;
    const compact = (value: string | null) =>
      (value ?? "").replace(/\s+/gu, " ").trim().slice(0, 500);
    const allRegions = [root, ...Array.from(root.querySelectorAll(
      "[data-region-role], [role='banner'], [role='navigation'], nav, header, main, aside, footer, " +
      "[role='form'], form, [data-layout-region]",
    ))].filter((item, index, list) => list.indexOf(item) === index);
    const regions = allRegions.filter((element) => {
      const style = getComputedStyle(element);
      const bounds = element.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" &&
        bounds.width > 0 && bounds.height > 0;
    }).slice(0, input.regionLimit);
    const regionIds = new Map<Element, string>();
    for (const [index, element] of regions.entries()) {
      regionIds.set(element, element.id || `region-${index + 1}`);
    }
    const bounds = (element: Element) => {
      const box = element.getBoundingClientRect();
      return {
        x: Math.round(box.x * 100) / 100,
        y: Math.round(box.y * 100) / 100,
        width: Math.round(box.width * 100) / 100,
        height: Math.round(box.height * 100) / 100,
      };
    };
    const roleFor = (element: Element) => {
      const explicit = element.getAttribute("data-region-role")?.trim();
      if (explicit) return explicit;
      const role = element.getAttribute("role")?.trim();
      const semantic: Record<string, string> = {
        HEADER: "header", NAV: "navigation", MAIN: "content", ASIDE: "side-panel",
        FOOTER: "footer", FORM: "form",
      };
      return semantic[element.tagName] ?? role ?? (element === root ? "page" : "region");
    };
    const orderedRegions = regions
      .map((element, order) => ({ element, order, box: element.getBoundingClientRect() }))
      .sort((left, right) => left.box.y - right.box.y || left.box.x - right.box.x ||
        left.order - right.order);
    const parentId = (element: Element) => {
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const id = regionIds.get(parent);
        if (id) return id;
      }
      return null;
    };
    const componentElements = Array.from(root.querySelectorAll(
      "[data-component-id], [data-demo-target], button, [role='button'], input, select, textarea, " +
      "[contenteditable], [role='grid'], [role='table'], [role='menu'], [role='tablist']",
    )).filter((element, index, list) => list.indexOf(element) === index)
      .filter((element) => {
        const style = getComputedStyle(element);
        const box = element.getBoundingClientRect();
        return style.display !== "none" && style.visibility !== "hidden" &&
          box.width > 0 && box.height > 0;
      });
    const logicalElements = componentElements.filter((element) => {
      const wrapper = element.closest("[data-pack-placement][data-pack-component]");
      if (!wrapper) return true;
      if (element.getAttribute("data-component-id") === wrapper.getAttribute("data-pack-component")) return true;
      return !wrapper.querySelector("[data-component-id]") &&
        !componentElements.some((other) => other !== element && other.compareDocumentPosition(element) &
          Node.DOCUMENT_POSITION_FOLLOWING && other.closest("[data-pack-placement][data-pack-component]") === wrapper);
    });
    const ownerRegion = (element: Element) => {
      for (let current: Element | null = element; current; current = current.parentElement) {
        if (regionIds.has(current)) return current;
      }
      return null;
    };
    const placementByRegion = new Map<string, number>();
    const placements = logicalElements.slice(0, input.placementLimit)
      .map((element, order) => {
        const box = element.getBoundingClientRect();
        const region = ownerRegion(element);
        const regionId = region ? regionIds.get(region)! : null;
        const position = placementByRegion.get(regionId ?? "") ?? 0;
        placementByRegion.set(regionId ?? "", position + 1);
        const packPlacement = element.closest("[data-pack-placement][data-pack-component]");
        return {
          element, order, box, regionId,
          placementId: packPlacement?.getAttribute("data-pack-placement") || `placement-${order + 1}`,
          componentId: element.getAttribute("data-component-id") ||
            element.getAttribute("data-demo-target") ||
            packPlacement?.getAttribute("data-pack-component") ||
            `${element.localName}-${position + 1}`,
          kind: element.matches("input, select, textarea, [contenteditable]") ? "field" :
            element.matches("button, [role='button']") ? "action" : "component",
          variant: element.getAttribute("data-variant"),
          state: element.getAttribute("data-state") ||
            (element.hasAttribute("disabled") ? "disabled" :
              element.matches(":invalid") ? "invalid" : "default"),
        };
      })
      .sort((left, right) => left.box.y - right.box.y || left.box.x - right.box.x ||
        left.order - right.order);
    const fieldPlacements = componentElements.filter((element) =>
      element.matches("input, select, textarea, [contenteditable]")).map((element) => ({
        element,
        box: element.getBoundingClientRect(),
        placementId: element.closest("[data-pack-placement][data-pack-component]")?.getAttribute("data-pack-placement") ??
          placements.find((item) => item.element === element)?.placementId ?? `placement-${componentElements.indexOf(element) + 1}`,
      })).sort((left, right) => left.box.y - right.box.y || left.box.x - right.box.x).slice(0, input.fieldLimit);

    const gap = (left: DOMRect, right: DOMRect) => {
      const vertical = Math.max(0, right.top - left.bottom);
      const horizontal = Math.max(0, right.left - left.right);
      return Math.min(
        vertical > 0 ? vertical : Number.POSITIVE_INFINITY,
        horizontal > 0 ? horizontal : Number.POSITIVE_INFINITY,
      );
    };
    const describeRegion = (element: Element, order: number) => {
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      const siblings = orderedRegions.filter((candidate) =>
        candidate.element !== element && parentId(candidate.element) === parentId(element));
      const nearest = siblings
        .filter((candidate) => candidate.box.top >= box.bottom || candidate.box.left >= box.right)
        .map((candidate) => ({ candidate, distance: gap(box, candidate.box) }))
        .sort((left, right) => left.distance - right.distance)[0];
      return {
        regionId: regionIds.get(element)!,
        role: roleFor(element),
        parentRegionId: parentId(element),
        order,
        bounds: bounds(element),
        display: style.display,
        gridColumns: style.display.includes("grid") && style.gridTemplateColumns !== "none"
          ? style.gridTemplateColumns : null,
        flexDirection: style.display.includes("flex") ? style.flexDirection : null,
        alignment: { alignItems: style.alignItems, justifyContent: style.justifyContent },
        density: style.rowGap !== "normal" || style.gap !== "normal"
          ? "spaced" : "compact",
        scroll: {
          overflowX: style.overflowX,
          overflowY: style.overflowY,
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
        },
        sticky: style.position === "sticky" || style.position === "fixed",
        spacingToNext: nearest && Number.isFinite(nearest.distance)
          ? { regionId: regionIds.get(nearest.candidate.element)!, pixels: Math.round(nearest.distance * 100) / 100 }
          : null,
        spacingTokenIds: (style.gap && style.gap !== "normal" ? ["spacing-gap"] : [])
          .concat(style.rowGap !== "normal" ? ["spacing-row-gap"] : [])
          .concat(style.columnGap !== "normal" ? ["spacing-column-gap"] : []),
      };
    };
    const regionEntries = orderedRegions.map(({ element }, order) =>
      describeRegion(element, order));

    const fields = fieldPlacements
      .map(({ element, placementId, box }) => {
        const formElement = element as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
        const explicitLabels = "labels" in formElement
          ? Array.from(formElement.labels ?? []).map((label) => compact(label.textContent)).filter(Boolean)
          : [];
        const labelledByLabels = explicitLabels.length ? [] : (element.getAttribute("aria-labelledby") ?? "")
          .split(/\s+/u)
          .filter(Boolean)
          .map((id) => compact(document.getElementById(id)?.textContent ?? ""))
          .filter(Boolean);
        const labels = explicitLabels.length ? explicitLabels : labelledByLabels;
        const fieldContainer = element.closest("[data-field], .field, .form-field") ?? element.parentElement;
        const describedBy = (element.getAttribute("aria-describedby") ?? "")
          .split(/\s+/u).filter(Boolean)
          .map((id) => document.getElementById(id))
          .filter((node): node is HTMLElement => Boolean(node));
        const validation = describedBy.filter((node) =>
          node.getAttribute("role") === "alert" ||
          node.matches(".error, .validation, [aria-live]") ||
          node.textContent?.match(/\b(error|invalid|required)\b/iu));
        const help = describedBy.filter((node) => !validation.includes(node));
        const rawValue = element instanceof HTMLSelectElement
          ? Array.from(element.selectedOptions).map((option) => option.textContent ?? "").join(", ")
          : element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
            ? element.value
            : compact(element.textContent);
        return {
          placementId,
          type: element.localName,
          labels,
          labelPlacement: fieldContainer?.contains(element)
            ? (Array.from(fieldContainer.querySelectorAll("label")).some((label) =>
                label.getBoundingClientRect().left < box.left - 1) ? "left" :
                Array.from(fieldContainer.querySelectorAll("label")).some((label) =>
                  label.getBoundingClientRect().top < box.top - 1) ? "top" : "inline")
            : "inline",
          required: element.hasAttribute("required") ||
            element.getAttribute("aria-required") === "true",
          requiredMarker: fieldContainer?.textContent?.includes("*") ? "*" : null,
          width: Math.round(box.width * 100) / 100,
          properties: Object.fromEntries((input.properties as string[])
            .map((name) => [name, getComputedStyle(element).getPropertyValue(name).trim()])
            .filter(([, value]) => value)),
          column: styleColumn(element),
          help: help.map((node) => ({ text: compact(node.textContent), position: positionFrom(box, node.getBoundingClientRect()) })),
          validation: validation.map((node) => ({ text: compact(node.textContent), position: positionFrom(box, node.getBoundingClientRect()) })),
          valueShape: rawValue ? (element instanceof HTMLInputElement && element.type === "password"
            ? "password" : /^[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}$/u.test(rawValue) ? "email" :
              /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(rawValue) ? "guid" :
              /^-?\d+(?:[.,]\d+)?$/u.test(rawValue) ? "number" :
              rawValue.includes("\n") || rawValue.length > 40 ? "multiline" : "text") : "empty",
          valueLength: Math.min(rawValue.length, 500),
          rawValue: rawValue.slice(0, 500),
          states: [
            element.hasAttribute("disabled") ? "disabled" : null,
            element.hasAttribute("readonly") ? "readonly" : null,
            element.matches(":invalid") ? "invalid" : null,
            rawValue ? "filled" : "empty",
          ].filter(Boolean),
          spacing: fieldContainer ? Math.round(parseFloat(getComputedStyle(fieldContainer).rowGap || "0") * 100) / 100 : 0,
        };
      });
    function styleColumn(element: Element): number | null {
      const parent = element.parentElement;
      if (!parent) return null;
      const columns = getComputedStyle(parent).gridTemplateColumns;
      if (!columns || columns === "none") return null;
      const left = element.getBoundingClientRect().left;
      return Array.from(parent.children).filter((child) =>
        child.getBoundingClientRect().left < left).length + 1;
    }
    function positionFrom(field: DOMRect, note: DOMRect): "top" | "bottom" | "left" | "right" | "inline" {
      if (note.top >= field.bottom) return "bottom";
      if (note.bottom <= field.top) return "top";
      if (note.right <= field.left) return "left";
      if (note.left >= field.right) return "right";
      return "inline";
    }
    const preserveLines = (value: string | null | undefined) =>
      (value ?? "").split(/\r?\n/u).map((line) => line.replace(/[ \t]+/gu, " ").trim()).filter(Boolean).join("\n").slice(0, 500);
    const accountSignalRegex = /\b(account|profile|persona|avatar|user[-_ ]?(?:menu|info|profile|button|badge|card|name)|tenant|directory|subscription|signed[-_ ]?in|me[-_ ]?control|current[-_ ]?user)\b/iu;
    const actionPlacements = componentElements.filter((element) =>
      element.matches("button, [role='button']")).map((element) => ({
        element,
        box: element.getBoundingClientRect(),
        placementId: element.closest("[data-pack-placement][data-pack-component]")?.getAttribute("data-pack-placement") ??
          placements.find((item) => item.element === element)?.placementId ?? null,
      })).sort((left, right) => left.box.y - right.box.y || left.box.x - right.box.x)
      .slice(0, input.placementLimit);
    const actions = actionPlacements.map(({ element, placementId }, order) => {
      const ariaLabel = preserveLines(element.getAttribute("aria-label"));
      const title = preserveLines(element.getAttribute("title"));
      const labelledBy = (element.getAttribute("aria-labelledby") ?? "")
        .split(/\s+/u)
        .filter(Boolean)
        .map((id) => preserveLines(document.getElementById(id)?.textContent ?? ""))
        .filter(Boolean)
        .join(" ");
      const rawLabel = preserveLines((element as HTMLElement).innerText || element.textContent) || ariaLabel || labelledBy || title;
      let ancestorSignals = "";
      let cursor: Element | null = element.parentElement;
      for (let steps = 0; cursor && steps < 3; steps++, cursor = cursor.parentElement) {
        ancestorSignals += ` ${cursor.id} ${typeof cursor.className === "string" ? cursor.className : ""} ${cursor.getAttribute("aria-label") ?? ""}`;
      }
      const signalSource = [
        element.id,
        typeof element.className === "string" ? element.className : "",
        ariaLabel,
        title,
        labelledBy,
        ancestorSignals,
        ...Array.from(element.attributes)
          .filter((attr) => attr.name.startsWith("data-"))
          .map((attr) => `${attr.name}=${attr.value}`),
      ].join(" ");
      const matched = accountSignalRegex.exec(signalSource);
      const token = matched?.[1]?.toLowerCase() ?? "";
      const accountControlKind: AccountControlKind | null = !matched
        ? null
        : token.includes("tenant")
          ? "tenant"
          : token.includes("directory")
            ? "directory"
            : token.includes("subscription")
              ? "subscription"
              : token.includes("account")
                ? "account"
                : "persona";
      const explicitRole = element.getAttribute("data-pack-form-action") ??
        element.closest("[data-pack-form-action]")?.getAttribute("data-pack-form-action");
      return {
        placementId,
        role: explicitRole === "primary" || explicitRole === "secondary"
          ? explicitRole
          : element.matches("[type='submit'], [data-primary='true']") ||
            (element.textContent ?? "").match(/\b(create|save|next|apply|continue)\b/iu)
            ? "primary" : "secondary",
        order,
        label: rawLabel,
        ...(ariaLabel ? { ariaLabel } : {}),
        ...(title ? { title } : {}),
        ...(matched ? { isAccountControl: true, accountControlKind } : {}),
        placement: element.closest("footer, [data-actions], [role='toolbar']") ? "action-area" : "inline",
      };
    });
    const splitIds = (element: Element, name: string) =>
      (element.getAttribute(name) ?? "").split(",").map((id) => id.trim()).filter(Boolean);
    const groupElements = Array.from(root.querySelectorAll(
      "fieldset, [data-form-group], [data-pack-form-group], section[aria-labelledby]",
    )).filter((element) => getComputedStyle(element).display !== "none")
      .slice(0, input.regionLimit);
    const groupIds = new Map(groupElements.map((group, order) => [group,
      group.getAttribute("data-pack-form-group") || group.getAttribute("data-form-group") || group.id || `group-${order + 1}`]));
    const groups = groupElements.map((group, order) => ({
      groupId: groupIds.get(group)!,
      label: compact(group.getAttribute("aria-label") ??
        group.querySelector("legend, h1, h2, h3")?.textContent ?? ""),
      order,
      fieldPlacementIds: Array.from(new Set([
        ...splitIds(group, "data-pack-form-fields").filter((id) =>
          fieldPlacements.some((item) => item.placementId === id)),
        ...fieldPlacements.filter((item) =>
          group.contains(item.element)).map((item) => item.placementId),
        ...placements.filter((item) =>
          splitIds(item.element.closest("[data-pack-form-groups]") ?? item.element, "data-pack-form-groups").includes(
            group.getAttribute("data-pack-form-group") || group.id,
          )).map((item) => item.placementId),
      ])),
    }));
    const stepElements = Array.from(root.querySelectorAll(
      "[role='step'], [data-wizard-step], [data-pack-form-step], [aria-current='step']",
    )).slice(0, input.regionLimit);
    const steps = stepElements.map((step, order) => ({
      stepId: step.getAttribute("data-pack-form-step") ||
        step.getAttribute("data-wizard-step") || step.id || `step-${order + 1}`,
      label: compact(step.getAttribute("aria-label") ?? step.textContent),
      order,
      current: step.getAttribute("data-pack-form-step-current") === "true" ||
        step.getAttribute("aria-current") === "step" ||
        step.getAttribute("data-state") === "current",
      groupIds: Array.from(new Set([
        ...splitIds(step, "data-pack-form-step-groups"),
        ...groups.filter((group) =>
          groupElements.some((element) => groupIds.get(element) === group.groupId && step.contains(element)))
          .map((group) => group.groupId),
      ])),
      navigationActionPlacementIds: Array.from(new Set([
        ...splitIds(step, "data-pack-form-step-actions"),
        ...actionPlacements
          .filter((item) => step.contains(item.element) ||
            item.element.getAttribute("data-step") === String(order + 1))
          .map((item) => item.placementId),
      ])),
    }));

    return {
      selector: input.selector,
      mode: "layout",
      regions: regionEntries,
      componentPlacements: placements.filter((item, index) =>
        placements.findIndex((candidate) => candidate.placementId === item.placementId) === index).map((item, order) => ({
        placementId: item.placementId,
        componentId: item.componentId,
        regionId: item.regionId,
        order,
        bounds: bounds(item.element),
        variant: item.variant,
        state: item.state,
      })),
      form: {
        present: fields.length > 0,
        groups,
        steps,
        fields,
        actions,
      },
      density: regionEntries.every((region) => region.density === "compact")
        ? "compact" : "spaced",
      truncated: allRegions.length > input.regionLimit ||
        logicalElements.length > input.placementLimit ||
        componentElements.filter((element) => element.matches("input, select, textarea, [contenteditable]")).length > input.fieldLimit ||
        componentElements.filter((element) => element.matches("button, [role='button']")).length > input.placementLimit,
    };
  }, {
    selector,
    regionLimit: componentCaptureLimits.regions,
    placementLimit: componentCaptureLimits.placements,
    fieldLimit: componentCaptureLimits.fields,
    properties: [...allowedProperties],
  }), timeoutMs, "component layout read");
  return redactComponentLayoutResult(result as unknown as RawLayoutResult);
}

export interface ComponentStateActionDecisionRequest {
  site: string;
  controlLabel: string;
  action: "hover" | "focus" | "open";
  inputKind: "hover" | "focus" | "click";
  reason: string;
}

export type ComponentStateActionDecisionResult =
  | { decision: "approve-once" }
  | { decision: "open-myself" }
  | { decision: "skip" }
  | { decision: "cancelled"; reason: string };

export interface ComponentStateGateOptions {
  signal?: AbortSignal | undefined;
  isAutoApproveEnabled?: (() => boolean) | undefined;
  assertValid?: (() => void) | undefined;
  requestActionApproval?: ((
    request: ComponentStateActionDecisionRequest,
  ) => Promise<ComponentStateActionDecisionResult>) | undefined;
  onManualOpenRequested?: (() => Promise<void> | void) | undefined;
  /** Receives whether the open state was observed before capture/evidence runs. */
  onStateObserved?: ((observedOpen: boolean) => void) | undefined;
}

async function evaluateOpenStateHandles(
  actionHandle: ElementHandle<Element>,
  regionHandle: ElementHandle<Element>,
): Promise<{
  alreadyOpen: boolean;
  signal: string | null;
  hasClearOpenSemantics: boolean;
  hasAssociatedPanel: boolean;
  blockReasons: string[];
  shortLabel: string;
}> {
  return actionHandle.evaluate((element, regionEl) => {
    const destructivePattern = /\b(delete|remove|stop|restart|create|save|submit|apply|purchase|sign\s*out|log\s*out)\b/iu;
    const isVisibleEl = (el: Element | null): boolean => {
      if (!el || el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") return false;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const typeAttr = element.getAttribute("type")?.toLowerCase() ?? "";
    const propType = element instanceof HTMLInputElement
      ? element.type.toLowerCase()
      : "";
    const hasExplicitForm = Boolean(element.closest("form")) ||
      element.hasAttribute("form") ||
      Boolean((element as { form?: unknown }).form);
    const autocomplete = element.getAttribute("autocomplete") ?? "";
    const isCredential = typeAttr === "password" ||
      /\b(password|passcode|otp|one-time-code|cc-number|cc-csc|current-password|new-password)\b/iu.test(autocomplete);

    const ownFormAssoc = hasExplicitForm ||
      typeAttr === "submit" || typeAttr === "reset" ||
      propType === "submit" || propType === "reset" ||
      element.matches("form, input:not([type='button']), select, textarea") ||
      Boolean(element.querySelector("form, input, select, textarea, button[type='submit'], button[type='reset']"));

    const hasLink = element.matches("a, [role='link']") ||
      Boolean(element.closest("a[href], [role='link']")) ||
      Boolean(element.querySelector("a[href], [role='link']"));

    const labelledBy = (element.getAttribute("aria-labelledby") ?? "")
      .split(/\s+/u)
      .map((id) => (id ? element.ownerDocument.getElementById(id)?.textContent ?? "" : ""))
      .join(" ")
      .replace(/\s+/gu, " ")
      .trim();
    const ariaLabel = (element.getAttribute("aria-label") ?? "").replace(/\s+/gu, " ").trim();
    const titleAttr = (element.getAttribute("title") ?? "").replace(/\s+/gu, " ").trim();
    const valueAttr = (element instanceof HTMLInputElement || element instanceof HTMLButtonElement)
      ? element.value.replace(/\s+/gu, " ").trim()
      : "";
    const ownText = (element.textContent ?? "").replace(/\s+/gu, " ").trim();
    const accessibleName = labelledBy || ariaLabel || valueAttr || ownText || titleAttr;
    const labelCheckText = [accessibleName, titleAttr, valueAttr].filter(Boolean).join(" ");
    const hasDestructiveLabel = destructivePattern.test(labelCheckText);

    const tag = element.tagName.toLowerCase();
    const role = element.getAttribute("role")?.toLowerCase() ?? "";
    const isControl = element instanceof HTMLButtonElement ||
      tag === "summary" ||
      (element instanceof HTMLInputElement && propType === "button") ||
      ["button", "combobox", "tab", "menuitem"].includes(role);

    const ariaControlsId = element.getAttribute("aria-controls");
    const ariaControlsEl = ariaControlsId ? element.ownerDocument.getElementById(ariaControlsId) : null;
    const ariaOwnsId = element.getAttribute("aria-owns");
    const ariaOwnsEl = ariaOwnsId ? element.ownerDocument.getElementById(ariaOwnsId) : null;
    const dataTargetId = element.getAttribute("data-controls") || element.getAttribute("data-target");
    const dataTargetEl = dataTargetId ? element.ownerDocument.getElementById(dataTargetId) : null;
    const popoverTargetId = element.getAttribute("popovertarget");
    const popoverTargetEl = popoverTargetId ? element.ownerDocument.getElementById(popoverTargetId) : null;

    const hasClearOpenSemantics = isControl && (
      element.hasAttribute("aria-expanded") ||
      element.hasAttribute("aria-haspopup") ||
      Boolean(ariaControlsEl) ||
      Boolean(popoverTargetEl) ||
      role === "combobox" ||
      (tag === "summary" && Boolean(element.closest("details")))
    );

    const popupSelector = "[role='menu'], [role='listbox'], [role='dialog'], [role='tooltip'], [popover], [data-open]";
    const adjacentPopup = element.nextElementSibling?.matches(popupSelector)
      ? element.nextElementSibling
      : null;
    const directParentPopup = element.hasAttribute("data-state") && element.parentElement
      ? Array.from(element.parentElement.children).find((child) =>
          child !== element && child.matches(popupSelector)) ?? null
      : null;

    const hasAssociatedPanel = isControl && (
      Boolean(ariaOwnsEl) ||
      Boolean(dataTargetEl) ||
      Boolean(adjacentPopup) ||
      Boolean(directParentPopup)
    );

    let signal: string | null = null;
    if (element.getAttribute("aria-expanded") === "true") signal = "aria-expanded";
    else if (element.getAttribute("data-state") === "open") signal = "data-state";
    else if (element.matches("details[open]") || element.closest("details[open]") || regionEl.matches("details[open]")) {
      signal = "details[open]";
    } else if (regionEl.getAttribute("data-open") === "true" || regionEl.getAttribute("data-state") === "open") {
      signal = "region-open-attribute";
    } else if (ariaControlsEl && isVisibleEl(ariaControlsEl)) signal = "controlled-popup-visible";
    else if (ariaOwnsEl && isVisibleEl(ariaOwnsEl)) signal = "owned-popup-visible";
    else if (dataTargetEl && isVisibleEl(dataTargetEl)) signal = "target-popup-visible";
    else if (popoverTargetEl && isVisibleEl(popoverTargetEl)) signal = "popover-visible";
    else if (adjacentPopup && isVisibleEl(adjacentPopup)) signal = "adjacent-popup-visible";
    else if (directParentPopup && isVisibleEl(directParentPopup)) signal = "parent-popup-visible";

    const alreadyOpen = signal !== null;

    const blockReasons: string[] = [];
    if (isCredential) blockReasons.push("it is a credential field");
    if (ownFormAssoc) blockReasons.push("it is in a form or contains a form field");
    if (hasLink) blockReasons.push("it is or contains a link");
    if (hasDestructiveLabel) blockReasons.push("its label names an action that changes data or the session");
    if (!alreadyOpen && !isControl) blockReasons.push("it is not a button");
    else if (!alreadyOpen && !hasClearOpenSemantics && !hasAssociatedPanel) {
      blockReasons.push("it has no aria-expanded, aria-haspopup, aria-controls, or associated presentation panel");
    }

    const shortLabel = (accessibleName || element.getAttribute("data-testid") || tag).slice(0, 64);
    return {
      alreadyOpen,
      signal,
      hasClearOpenSemantics,
      hasAssociatedPanel,
      blockReasons,
      shortLabel,
    };
  }, regionHandle);
}

export async function observeComponentOpenState(
  page: Page,
  selector: string,
  actionSelector?: string,
  frameOptions: CaptureFrameOptions = {},
): Promise<{ observedOpen: boolean; signal: string | null }> {
  const scope = await resolveCaptureScopeBounded(page, selector, frameOptions);
  const target = scope.locator;
  if (await locatorCountBounded(target) !== 1) throw new Error("The component selector must match exactly one visible element.");
  if (!(await target.isVisible())) throw new Error("The component selector matched a hidden element.");
  const action = actionSelector ? browserLocator(scope.target, actionSelector) : target;
  if (await locatorCountBounded(action) !== 1) throw new Error("The state action selector must match exactly one visible element.");
  if (!(await action.isVisible())) throw new Error("The state action selector matched a hidden element.");
  const regionHandle = await target.elementHandle();
  const actionHandle = await action.elementHandle();
  try {
    if (!regionHandle || !actionHandle) {
      return { observedOpen: false, signal: null };
    }
    const evaluated = await evaluateOpenStateHandles(actionHandle, regionHandle);
    return { observedOpen: evaluated.alreadyOpen, signal: evaluated.signal };
  } finally {
    await regionHandle?.dispose().catch(() => undefined);
    await actionHandle?.dispose().catch(() => undefined);
  }
}

export async function captureComponentState(
  page: Page,
  selector: string,
  state: "hover" | "focus" | "open",
  actionSelector?: string,
  frameOptions: CaptureFrameOptions = {},
  /** Runs while the state is shown, before the page is restored. */
  whileApplied?: () => Promise<void>,
  gateOptions?: ComponentStateGateOptions,
): Promise<string> {
  if (!["hover", "focus", "open"].includes(state)) throw new Error("The component state is not supported.");
  const assertNotAbortedOrInvalid = () => {
    if (gateOptions?.signal?.aborted) throw new Error("The capture request stopped.");
    gateOptions?.assertValid?.();
  };
  assertNotAbortedOrInvalid();
  const scope = await resolveCaptureScopeBounded(page, selector, frameOptions);
  const target = scope.locator;
  if (await locatorCountBounded(target) !== 1) throw new Error("The component selector must match exactly one visible element.");
  if (!(await target.isVisible())) throw new Error("The component selector matched a hidden element.");
  const action = actionSelector ? browserLocator(scope.target, actionSelector) : target;
  if (await locatorCountBounded(action) !== 1) throw new Error("The state action selector must match exactly one visible element.");
  if (!(await action.isVisible())) throw new Error("The state action selector matched a hidden element.");

  const scopeFrame = scope.target === page ? null : scope.target as Frame;
  const address = page.url();
  const frameAddress = scopeFrame?.url() ?? null;
  const initialHistoryLength = await page.evaluate(() => window.history.length);
  const regionHandle = await target.elementHandle();
  const actionHandle = await action.elementHandle();
  if (!regionHandle || !actionHandle) {
    await regionHandle?.dispose().catch(() => undefined);
    await actionHandle?.dispose().catch(() => undefined);
    throw new Error("The target element is no longer attached to the page.");
  }

  let approvedOnce = false;
  let openedByFocus = false;
  let clickedToOpen = false;
  let navigationOrHistoryChanged = false;

  const verifyPinnedTarget = async () => {
    assertNotAbortedOrInvalid();
    if (page.isClosed()) throw new Error("The shared browser page closed.");
    if (page.url() !== address) throw new Error("The page navigated during the capture.");
    if (scopeFrame && (scopeFrame.isDetached() || scopeFrame.url() !== frameAddress)) {
      throw new Error("The target frame changed during the capture.");
    }
    if ((await locatorCountBounded(target).catch(() => 0)) !== 1 || !(await target.isVisible().catch(() => false))) {
      throw new Error("The component selector no longer matches one visible element.");
    }
    if ((await locatorCountBounded(action).catch(() => 0)) !== 1 || !(await action.isVisible().catch(() => false))) {
      throw new Error("The state action selector no longer matches one visible element.");
    }
    const currentActionHandle = await action.elementHandle().catch(() => null);
    try {
      if (!currentActionHandle) throw new Error("The target control was replaced or removed.");
      const sameElement = await scope.target.evaluate(
        ([pinned, current]) => pinned === current && pinned.isConnected,
        [actionHandle, currentActionHandle] as const,
      ).catch(() => false);
      if (!sameElement) throw new Error("The target control was replaced or reloaded before input.");
    } finally {
      await currentActionHandle?.dispose().catch(() => undefined);
    }
  };

  try {
    const before = await snapshotInScope(scope, selector);
    if (state === "open") {
      const inspectControl = () => evaluateOpenStateHandles(actionHandle, regionHandle);

      const inspection = await inspectControl();
      if (inspection.alreadyOpen) {
        await verifyPinnedTarget();
        gateOptions?.onStateObserved?.(true);
        await whileApplied?.();
        assertNotAbortedOrInvalid();
        return boundedResult(
          redactToolJsonValue({
            selector,
            state,
            before: JSON.parse(before),
            after: JSON.parse(before),
            ...(scope.info ? { frame: scope.info } : {}),
            source: "existing-open-state",
            observedOpen: true,
          }),
          componentCaptureLimits.stylesChars,
        );
      }
      if (inspection.blockReasons.length > 0) {
        throw new Error(
          `The host cannot establish that this open action is safe: ${inspection.blockReasons.join("; ")}. ` +
          "Ask the author to open the state by hand, then capture it again without an interaction.",
        );
      }

      if (!inspection.hasClearOpenSemantics) {
        // Identified presentation control with incomplete open semantics + observable bounded panel.
        if (!gateOptions?.requestActionApproval && !gateOptions?.isAutoApproveEnabled?.()) {
          throw new Error(
            "The host cannot establish that this open action is safe: it lacks explicit aria-expanded, aria-haspopup, or aria-controls semantics. " +
            "Ask the author to approve the action or open the state by hand, then capture it again without an interaction.",
          );
        }
        const autoApproved = Boolean(gateOptions.isAutoApproveEnabled?.());
        if (!autoApproved) {
          let site = address;
          try { site = new URL(address).origin; } catch {}
          const decision = await gateOptions.requestActionApproval!({
            site,
            controlLabel: inspection.shortLabel,
            action: "open",
            inputKind: "click",
            reason: "This control has an associated panel, but lacks explicit expansion attributes.",
          });
          if (decision.decision === "open-myself") {
            await gateOptions.onManualOpenRequested?.();
            throw new Error(
              "Manual capture requested. Open the state in the browser, select Share again, and request a new capture in Chat.",
            );
          }
          if (decision.decision !== "approve-once") {
            throw new Error(
              decision.decision === "skip"
                ? "The author skipped the component open action."
                : `The component open approval ended (${decision.reason}).`,
            );
          }
        }
        approvedOnce = true;
        // Recheck pinning, Allow all, and classification immediately before dispatch.
        await verifyPinnedTarget();
        if (autoApproved && !gateOptions?.isAutoApproveEnabled?.()) {
          throw new Error("Tool permissions Allow all was turned off before the capture action ran.");
        }
        const rechecked = await inspectControl();
        if (rechecked.alreadyOpen) {
          await verifyPinnedTarget();
          gateOptions?.onStateObserved?.(true);
          await whileApplied?.();
          assertNotAbortedOrInvalid();
          return boundedResult(
            redactToolJsonValue({
              selector,
              state,
              before: JSON.parse(before),
              after: JSON.parse(before),
              ...(scope.info ? { frame: scope.info } : {}),
              source: "existing-open-state",
              observedOpen: true,
            }),
            componentCaptureLimits.stylesChars,
          );
        }
        if (rechecked.blockReasons.length > 0) {
          throw new Error(`The control is no longer eligible: ${rechecked.blockReasons.join("; ")}.`);
        }
      }
    }

    await verifyPinnedTarget();
    if (state === "hover") {
      await actionHandle.hover({ timeout: 5_000 });
    } else if (state === "focus") {
      await actionHandle.focus();
    } else {
      if (!approvedOnce) {
        await actionHandle.focus().catch(() => undefined);
        await page.waitForTimeout(50);
        await verifyPinnedTarget();
        const afterFocus = await evaluateOpenStateHandles(actionHandle, regionHandle).catch(() => null);
        openedByFocus = Boolean(afterFocus?.alreadyOpen);
      }
      if (!openedByFocus) {
        await verifyPinnedTarget();
        await actionHandle.click({ timeout: 5_000 });
        clickedToOpen = true;
        await page.waitForTimeout(100);
        const currentUrl = page.url();
        const currentHistoryLength = await page.evaluate(() => window.history.length).catch(() => initialHistoryLength);
        const frameChanged = () => Boolean(scopeFrame &&
          (scopeFrame.isDetached() || scopeFrame.url() !== frameAddress));
        if (currentUrl !== address || currentHistoryLength !== initialHistoryLength || frameChanged()) {
          navigationOrHistoryChanged = true;
          let restored = false;
          try {
            if (currentHistoryLength !== initialHistoryLength) {
              await page.goBack({ waitUntil: "domcontentloaded", timeout: 5_000 }).catch(() => undefined);
            }
            if (page.url() !== address) {
              await page.goto(address, { waitUntil: "domcontentloaded", timeout: 5_000 });
            }
            restored = page.url() === address && !frameChanged();
          } catch {
            restored = page.url() === address && !frameChanged();
          }
          throw new Error(
            restored
              ? "The state action changed the page URL or history and was restored to the approved page."
              : "The state action changed the page URL or history and could not be restored.",
          );
        }
      }
      // Observe that the open state actually appeared on the pinned control/panel before running capture/evidence.
      const observed = await evaluateOpenStateHandles(actionHandle, regionHandle);
      if (!observed.alreadyOpen) {
        throw new Error("The open action ran, but the requested open state was not observed on the page.");
      }
      gateOptions?.onStateObserved?.(true);
    }

    assertNotAbortedOrInvalid();
    await whileApplied?.();
    assertNotAbortedOrInvalid();
    const after = await snapshotInScope(scope, selector);
    const focusVisible = state === "focus"
      ? await actionHandle.evaluate((element) => element.matches(":focus-visible"))
      : null;
    return boundedResult(
      redactToolJsonValue({
        selector,
        state,
        before: JSON.parse(before),
        after: JSON.parse(after),
        ...(scope.info ? { frame: scope.info } : {}),
        ...(focusVisible !== null ? { focusVisible } : {}),
        ...(openedByFocus ? { source: "keyboard-focus" } : {}),
        ...(approvedOnce ? { restored: false, remainingState: "open" } : {}),
      }),
      componentCaptureLimits.stylesChars,
    );
  } finally {
    try {
      if (state === "hover") await page.mouse.move(0, 0);
      if (state === "focus" || openedByFocus) {
        await actionHandle.evaluate((element) => (element as HTMLElement).blur?.()).catch(() => undefined);
      }
      // Approve once authorizes one click only; never send a second toggle click under the same approval.
      if (state === "open" && clickedToOpen && !approvedOnce && !gateOptions?.signal?.aborted &&
          !navigationOrHistoryChanged && page.url() === address) {
        const currentHandle = await action.elementHandle().catch(() => null);
        const sameTarget = currentHandle
          ? await scope.target.evaluate(([pinned, current]) => pinned === current && pinned.isConnected, [actionHandle, currentHandle] as const).catch(() => false)
          : false;
        await currentHandle?.dispose().catch(() => undefined);
        if (sameTarget) {
          await actionHandle.click({ timeout: 5_000 }).catch(async () =>
            page.keyboard.press("Escape").catch(() => undefined));
          await page.waitForTimeout(50);
        }
      }
    } finally {
      await regionHandle.dispose().catch(() => undefined);
      await actionHandle.dispose().catch(() => undefined);
    }
  }
}

export async function captureComponentBreakpoints(
  page: Page,
  selector: string,
  widths: unknown[],
  options: {
    restoreViewport?: (() => Promise<{ width: number; height: number } | null | void>) | undefined;
    expectedViewport?: { width: number; height: number } | null | undefined;
  } & CaptureFrameOptions = {},
): Promise<string> {
  const unique = [...new Set(widths)];
  if (unique.length < 1 || unique.length > componentCaptureLimits.widths ||
      unique.some((width) => !Number.isInteger(width) || Number(width) < 320 || Number(width) > 2560)) {
    throw new Error(`Choose between one and ${componentCaptureLimits.widths} widths from 320 to 2560 pixels.`);
  }
  const scope = await resolveCaptureScopeBounded(page, selector, options);
  const original = typeof page.viewportSize === "function" ? page.viewportSize() : null;
  const initialLayout = typeof page.evaluate === "function"
    ? await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })).catch(() => null)
    : null;
  const context = !original && typeof page.context === "function" ? page.context() : null;
  const cdpSession = context && typeof context.newCDPSession === "function"
    ? await context.newCDPSession(page).catch(() => null)
    : null;
  const samples: unknown[] = [];
  let restored = false;
  let restoredLayout: { width: number; height: number } | null = null;
  try {
    for (const widthValue of unique) {
      const width = Number(widthValue);
      const height = Math.max(200, original?.height ?? initialLayout?.height ?? options.expectedViewport?.height ?? 900);
      if (original || !cdpSession) {
        await page.setViewportSize({ width, height });
      } else {
        await cdpSession.send("Emulation.setDeviceMetricsOverride", {
          width,
          height,
          deviceScaleFactor: 0,
          mobile: false,
        });
      }
      await page.waitForTimeout(50);
      const target = scope.locator;
      if (await locatorCountBounded(target) !== 1) throw new Error("The component selector changed during responsive capture.");
      const geometry = await target.evaluate((element) => {
        const style = getComputedStyle(element);
        const bounds = element.getBoundingClientRect();
        return {
          bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
          display: style.display,
          wrapping: style.flexWrap === "wrap" || style.whiteSpace !== "nowrap" ? "wrap-allowed" : "single-line",
          overflowX: style.overflowX,
          overflowY: style.overflowY,
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
        };
      });
      const placed = scope.info
        ? withFrameCoordinates({ geometry }, { ...scope.info, offset: await frameOffset(scope.target as Frame) }).geometry
        : geometry;
      samples.push({ width, measuredRange: "width-derived", geometry: placed });
    }
  } finally {
    if (original) {
      try {
        await page.setViewportSize(original);
        const current = typeof page.viewportSize === "function" ? page.viewportSize() : null;
        restored = Boolean(current && current.width === original.width && current.height === original.height);
        restoredLayout = current ?? null;
      } catch {
        restored = false;
      }
    } else {
      let clearedCdp = false;
      if (cdpSession) {
        try {
          await cdpSession.send("Emulation.clearDeviceMetricsOverride");
          clearedCdp = true;
        } catch {
          clearedCdp = false;
        } finally {
          await cdpSession.detach().catch(() => undefined);
        }
      }
      let hostViewport: { width: number; height: number } | null | void = null;
      let hostRestored = false;
      if (options.restoreViewport) {
        try {
          hostViewport = await options.restoreViewport();
          hostRestored = true;
        } catch {
          hostRestored = false;
        }
      }
      if (typeof page.waitForTimeout === "function") {
        await page.waitForTimeout(50).catch(() => undefined);
      }
      restoredLayout = typeof page.evaluate === "function"
        ? await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })).catch(() => null)
        : null;
      const targetViewport = options.expectedViewport ??
        (hostViewport && typeof hostViewport === "object" ? hostViewport : null) ??
        initialLayout;
      if (!clearedCdp && !hostRestored) {
        restored = false;
      } else if (targetViewport && restoredLayout) {
        restored = Math.abs(restoredLayout.width - targetViewport.width) <= 1 &&
          Math.abs(restoredLayout.height - targetViewport.height) <= 1;
      } else {
        restored = clearedCdp || hostRestored;
      }
    }
  }
  return boundedResult(
    redactToolJsonValue({
      selector,
      ...(scope.info ? { frame: { id: scope.info.id, origin: scope.info.origin } } : {}),
      samples,
      originalViewport: original ?? initialLayout,
      ...(restoredLayout ? { restoredViewport: restoredLayout } : {}),
      restored,
    }),
    componentCaptureLimits.stylesChars,
  );
}

/**
 * Resamples `preview` by `scale` (bilinear) so its pixels match the source capture scale, then
 * crops both images to their shared size when they differ by at most `tolerance` pixels.
 * Larger differences return the images unchanged, so the comparison reports the mismatch.
 */
export function alignPngPair(
  sourcePng: Uint8Array,
  previewPng: Uint8Array,
  scale: number,
  tolerance = 3,
): { source: Uint8Array; preview: Uint8Array } {
  const source = decodeRgbaPng(sourcePng);
  let preview = decodeRgbaPng(previewPng);
  if (Number.isFinite(scale) && scale > 0 && Math.abs(scale - 1) > 0.005) {
    const width = Math.max(1, Math.round(preview.width * scale));
    const height = Math.max(1, Math.round(preview.height * scale));
    const out = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      const sy = Math.min(preview.height - 1, Math.max(0, (y + 0.5) / scale - 0.5));
      const y0 = Math.floor(sy);
      const y1 = Math.min(preview.height - 1, y0 + 1);
      const fy = sy - y0;
      for (let x = 0; x < width; x++) {
        const sx = Math.min(preview.width - 1, Math.max(0, (x + 0.5) / scale - 0.5));
        const x0 = Math.floor(sx);
        const x1 = Math.min(preview.width - 1, x0 + 1);
        const fx = sx - x0;
        for (let channel = 0; channel < 4; channel++) {
          const at = (px: number, py: number) => preview.rgba[(py * preview.width + px) * 4 + channel]!;
          const top = at(x0, y0) * (1 - fx) + at(x1, y0) * fx;
          const bottom = at(x0, y1) * (1 - fx) + at(x1, y1) * fx;
          out[(y * width + x) * 4 + channel] = Math.round(top * (1 - fy) + bottom * fy);
        }
      }
    }
    preview = { width, height, rgba: out };
  }
  const width = Math.min(source.width, preview.width);
  const height = Math.min(source.height, preview.height);
  const crop = (image: DecodedRgba) => {
    if (image.width === width && image.height === height) return encodeRgbaPng(width, height, image.rgba);
    const out = new Uint8Array(width * height * 4);
    for (let row = 0; row < height; row++) {
      out.set(image.rgba.subarray(row * image.width * 4, (row * image.width + width) * 4), row * width * 4);
    }
    return encodeRgbaPng(width, height, out);
  };
  if (Math.abs(source.width - preview.width) > tolerance || Math.abs(source.height - preview.height) > tolerance) {
    return { source: sourcePng, preview: encodeRgbaPng(preview.width, preview.height, preview.rgba) };
  }
  return { source: crop(source), preview: crop(preview) };
}

export function compareComponentPngs(
  sourcePng: Uint8Array,
  previewPng: Uint8Array,
  options: {
    differingPixelRatio?: number;
    colorThreshold?: number;
    maskBandPixels?: number;
    masks?: Array<{ x: number; y: number; width: number; height: number }>;
    /** Boxes of captured text runs, in image pixels. They are left out of the count without a band. */
    textBoxes?: Array<{ x: number; y: number; width: number; height: number }>;
  } = {},
): ComponentScreenshotComparison {
  const threshold = options.differingPixelRatio ?? componentCaptureLimits.differingPixelRatio;
  const colorThreshold = options.colorThreshold ?? componentCaptureLimits.colorThreshold;
  const band = options.maskBandPixels ?? componentCaptureLimits.maskBandPixels;
  if (threshold < 0 || threshold > 1 || colorThreshold < 0 || colorThreshold > 1 || !Number.isInteger(band) || band < 0) {
    throw new Error("The screenshot comparison limits are invalid.");
  }
  let source: DecodedRgba;
  let preview: DecodedRgba;
  try {
    source = decodeRgbaPng(sourcePng);
    preview = decodeRgbaPng(previewPng);
  } catch (error) {
    return {
      status: "evidence-missing",
      threshold, colorThreshold,
      width: null, height: null,
      comparedPixels: 0, differingPixels: 0, differingPixelRatio: null,
      maskedPixels: 0, maskedPixelRatio: null,
      dimensionDelta: { width: null, height: null },
      gap: error instanceof Error ? error.message : "The screenshot bytes could not be decoded.",
      overlayPng: null,
    };
  }
  if (source.width !== preview.width || source.height !== preview.height) {
    return {
      status: "evidence-missing",
      threshold, colorThreshold,
      width: source.width, height: source.height,
      comparedPixels: 0, differingPixels: 0, differingPixelRatio: null,
      maskedPixels: 0, maskedPixelRatio: null,
      dimensionDelta: {
        width: Math.abs(source.width - preview.width),
        height: Math.abs(source.height - preview.height),
      },
      gap: "The source and preview images use different pixel dimensions.",
      overlayPng: null,
    };
  }
  const { width, height } = source;
  const rectangles = options.masks ?? [];
  const mask = makeMask(width, height, rectangles);
  // The band around each mask holds the mask's soft edge, so it is left out too.
  const excluded = band ? makeMask(width, height, rectangles.map((rectangle) => ({
    x: rectangle.x - band, y: rectangle.y - band,
    width: rectangle.width + band * 2, height: rectangle.height + band * 2,
  }))) : mask;
  let maskedPixels = 0;
  let bandPixels = 0;
  for (let pixel = 0; pixel < width * height; pixel++) {
    if (mask[pixel]) maskedPixels++;
    else if (excluded[pixel]) bandPixels++;
  }
  const maskRatio = width * height ? maskedPixels / (width * height) : 1;
  const unmaskedPixels = width * height - maskedPixels - bandPixels;
  const textMask = options.textBoxes?.length ? makeMask(width, height, options.textBoxes) : null;
  let textExcludedPixels = 0;
  if (textMask) {
    for (let pixel = 0; pixel < width * height; pixel++) {
      if (textMask[pixel] && !excluded[pixel]) textExcludedPixels++;
    }
  }
  // Masked pixels and the band are left out; the policy limit applies to counted pixels only.
  const previewPixels = new Uint8Array(preview.rgba);
  for (let pixel = 0; pixel < width * height; pixel++) {
    if (!excluded[pixel]) continue;
    previewPixels.set(source.rgba.subarray(pixel * 4, pixel * 4 + 4), pixel * 4);
  }
  const overlay = new Uint8Array(preview.rgba);
  const maxDelta = 35215 * colorThreshold * colorThreshold;
  let differingPixels = 0;
  let antiAliasedPixels = 0;
  let comparedPixels = 0;
  const cellColumns = Math.ceil(width / hotspotCell);
  const cellCounts = new Uint32Array(cellColumns * Math.ceil(height / hotspotCell));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x;
      if (excluded[pixel] || textMask?.[pixel]) continue;
      comparedPixels++;
      const offset = pixel * 4;
      if (Math.abs(yiqDelta(source.rgba, previewPixels, offset, offset, false)) <= maxDelta) continue;
      if (antiAliased(source.rgba, x, y, width, height, previewPixels) ||
        antiAliased(previewPixels, x, y, width, height, source.rgba)) {
        antiAliasedPixels++;
        overlay[offset] = 255;
        overlay[offset + 1] = 220;
        overlay[offset + 2] = 0;
        overlay[offset + 3] = 255;
        continue;
      }
      differingPixels++;
      cellCounts[Math.floor(x / hotspotCell) + Math.floor(y / hotspotCell) * cellColumns]! += 1;
      overlay[offset] = 255;
      overlay[offset + 1] = 0;
      overlay[offset + 2] = 255;
      overlay[offset + 3] = 255;
    }
  }
  if (!unmaskedPixels) {
    return {
      status: "evidence-missing",
      threshold, colorThreshold,
      width, height,
      comparedPixels: 0, differingPixels: 0, differingPixelRatio: null,
      maskedPixels, maskedPixelRatio: maskRatio, unmaskedShare: 0, maskBandPixels: bandPixels,
      dimensionDelta: { width: 0, height: 0 },
      gap: packFullyMaskedComparisonReasonV1,
      nextStep: packFullyMaskedComparisonRecoveryV1,
      overlayPng: null,
    };
  }
  if (!comparedPixels) {
    const covers = textExcludedPixels === unmaskedPixels && textExcludedPixels > 0;
    return {
      status: "evidence-missing",
      threshold, colorThreshold,
      width, height,
      comparedPixels: 0, differingPixels: 0, differingPixelRatio: null,
      maskedPixels, maskedPixelRatio: maskRatio, unmaskedShare: unmaskedPixels / (width * height),
      countedShare: 0, textExcludedPixels, maskBandPixels: bandPixels,
      textCoversUnmaskedPixels: false,
      dimensionDelta: { width: 0, height: 0 },
      gap: covers
        ? "Text covers every unmasked pixel. Capture the component again to get a complete source and preview text check."
        : "No pixels remain to compare. Capture the component again for a complete comparison.",
      nextStep: "Capture the component again, then compare it to get a complete text check.",
      overlayPng: null,
    };
  }
  const ratio = differingPixels / comparedPixels;
  return {
    status: ratio <= threshold ? "matched" : "differences-found",
    threshold, colorThreshold,
    width, height,
    comparedPixels, differingPixels, differingPixelRatio: ratio,
    maskedPixels, maskedPixelRatio: maskRatio, unmaskedShare: unmaskedPixels / (width * height),
    countedShare: comparedPixels / (width * height), textExcludedPixels,
    maskBandPixels: bandPixels, antiAliasedPixels,
    dimensionDelta: { width: 0, height: 0 },
    gap: null,
    overlayPng: encodeRgbaPng(width, height, overlay),
    ...(ratio > threshold ? { hotspots: differenceHotspots(cellCounts, cellColumns, width, height) } : {}),
  };
}

// The color delta and anti-aliasing test follow the published pixelmatch algorithm
// (YIQ perceptual delta; Vysniauskas 2009 anti-aliasing detection).
function blendWhite(channel: number, alpha: number) {
  return 255 + (channel - 255) * alpha;
}

function yiqDelta(first: Uint8Array, second: Uint8Array, k: number, m: number, lumaOnly: boolean): number {
  let r1 = first[k]!, g1 = first[k + 1]!, b1 = first[k + 2]!;
  let r2 = second[m]!, g2 = second[m + 1]!, b2 = second[m + 2]!;
  const a1 = first[k + 3]!, a2 = second[m + 3]!;
  if (a1 === a2 && r1 === r2 && g1 === g2 && b1 === b2) return 0;
  if (a1 < 255) { const a = a1 / 255; r1 = blendWhite(r1, a); g1 = blendWhite(g1, a); b1 = blendWhite(b1, a); }
  if (a2 < 255) { const a = a2 / 255; r2 = blendWhite(r2, a); g2 = blendWhite(g2, a); b2 = blendWhite(b2, a); }
  const y1 = r1 * 0.29889531 + g1 * 0.58662247 + b1 * 0.11448223;
  const y2 = r2 * 0.29889531 + g2 * 0.58662247 + b2 * 0.11448223;
  const yDelta = y1 - y2;
  if (lumaOnly) return yDelta;
  const i = (r1 * 0.59597799 - g1 * 0.2741761 - b1 * 0.32180189) - (r2 * 0.59597799 - g2 * 0.2741761 - b2 * 0.32180189);
  const q = (r1 * 0.21147017 - g1 * 0.52261711 + b1 * 0.31114694) - (r2 * 0.21147017 - g2 * 0.52261711 + b2 * 0.31114694);
  const delta = 0.5053 * yDelta * yDelta + 0.299 * i * i + 0.1957 * q * q;
  return y1 > y2 ? -delta : delta;
}

function antiAliased(image: Uint8Array, x1: number, y1: number, width: number, height: number, other: Uint8Array): boolean {
  const x0 = Math.max(x1 - 1, 0), y0 = Math.max(y1 - 1, 0);
  const x2 = Math.min(x1 + 1, width - 1), y2 = Math.min(y1 + 1, height - 1);
  const position = (y1 * width + x1) * 4;
  let zeroes = x1 === x0 || x1 === x2 || y1 === y0 || y1 === y2 ? 1 : 0;
  let min = 0, max = 0, minX = 0, minY = 0, maxX = 0, maxY = 0;
  for (let x = x0; x <= x2; x++) {
    for (let y = y0; y <= y2; y++) {
      if (x === x1 && y === y1) continue;
      const delta = yiqDelta(image, image, position, (y * width + x) * 4, true);
      if (delta === 0) {
        zeroes++;
        if (zeroes > 2) return false;
      } else if (delta < min) {
        min = delta; minX = x; minY = y;
      } else if (delta > max) {
        max = delta; maxX = x; maxY = y;
      }
    }
  }
  if (min === 0 || max === 0) return false;
  return (manySiblings(image, minX, minY, width, height) && manySiblings(other, minX, minY, width, height)) ||
    (manySiblings(image, maxX, maxY, width, height) && manySiblings(other, maxX, maxY, width, height));
}

function manySiblings(image: Uint8Array, x1: number, y1: number, width: number, height: number): boolean {
  const x0 = Math.max(x1 - 1, 0), y0 = Math.max(y1 - 1, 0);
  const x2 = Math.min(x1 + 1, width - 1), y2 = Math.min(y1 + 1, height - 1);
  const position = (y1 * width + x1) * 4;
  let zeroes = x1 === x0 || x1 === x2 || y1 === y0 || y1 === y2 ? 1 : 0;
  for (let x = x0; x <= x2; x++) {
    for (let y = y0; y <= y2; y++) {
      if (x === x1 && y === y1) continue;
      const other = (y * width + x) * 4;
      if (image[position] === image[other] && image[position + 1] === image[other + 1] &&
        image[position + 2] === image[other + 2] && image[position + 3] === image[other + 3]) zeroes++;
      if (zeroes > 2) return true;
    }
  }
  return false;
}

export interface TextRun {
  text: string;
  /** CSS pixels relative to the compared component or page origin. */
  box: { x: number; y: number; width: number; height: number };
  style?: { fontFamily: string; fontSize: string; fontWeight: string; color: string; lineHeight: string } | undefined;
  masked?: boolean;
}

export interface TextRunDifference {
  text: string;
  property: "missing" | "extra" | "font-family" | "font-size" | "font-weight" | "color" | "line-height" | "position";
  source: string | null;
  preview: string | null;
}

const textStyleProperties = [
  ["font-family", "fontFamily"],
  ["font-size", "fontSize"],
  ["font-weight", "fontWeight"],
  ["color", "color"],
  ["line-height", "lineHeight"],
] as const;
const safeStyleMeasurement = (property: (typeof textStyleProperties)[number][0], value: string) => {
  if (property === "font-family" || property === "color") return null;
  return /^[-+]?(?:\d+|\d+\.\d+)(?:px)?$/u.test(value) ? value : null;
};

/**
 * Checks the captured text separately from the pixels (PACK-51): each visible, unmasked source
 * run needs a preview run with the same text, the same computed font family, size, weight,
 * color, and line height, and a box within the shared position limit of the source position.
 */
export function compareTextRuns(
  source: readonly TextRun[],
  preview: readonly TextRun[],
  limit = 30,
): TextRunDifference[] {
  const tolerance = componentCaptureLimits.positionToleranceCssPixels;
  const normalize = (text: string) => text.replace(/\s+/gu, " ").trim();
  const overlaps = (a: TextRun["box"], b: TextRun["box"]) =>
    Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) &&
    Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);
  const masked = source.filter((run) => run.masked).map((run) => run.box);
  // Masked text renders as a neutral run in the preview; it stays under the mask rules.
  const candidates = preview.filter((run) => normalize(run.text) && !masked.some((box) => overlaps(box, run.box)));
  const used = new Set<number>();
  const differences: TextRunDifference[] = [];
  const at = (box: TextRun["box"]) => `${Math.round(box.x * 10) / 10},${Math.round(box.y * 10) / 10}`;
  for (const [sourceIndex, run] of source.entries()) {
    const text = normalize(run.text);
    if (run.masked || !text) continue;
    const reference = `$capture.text.${sourceIndex}`;
    let best = -1;
    let bestDistance = Infinity;
    candidates.forEach((candidate, index) => {
      if (used.has(index) || normalize(candidate.text) !== text) return;
      const distance = Math.hypot(candidate.box.x - run.box.x, candidate.box.y - run.box.y);
      if (distance < bestDistance) { best = index; bestDistance = distance; }
    });
    if (best < 0) {
      differences.push({ text: reference, property: "missing", source: at(run.box), preview: null });
      continue;
    }
    used.add(best);
    const match = candidates[best]!;
    if (Math.abs(match.box.x - run.box.x) > tolerance || Math.abs(match.box.y - run.box.y) > tolerance) {
      differences.push({ text: reference, property: "position", source: at(run.box), preview: at(match.box) });
    }
    if (run.style && match.style) {
      for (const [property, key] of textStyleProperties) {
        if (run.style[key] !== match.style[key]) {
          const sourceValue = safeStyleMeasurement(property, run.style[key]);
          const previewValue = safeStyleMeasurement(property, match.style[key]);
          const measured = sourceValue !== null && previewValue !== null;
          differences.push({
            text: reference,
            property,
            source: measured ? sourceValue : null,
            preview: measured ? previewValue : null,
          });
        }
      }
    }
  }
  candidates.forEach((candidate, index) => {
    if (!used.has(index)) {
      const position = at(candidate.box);
      differences.push({ text: position, property: "extra", source: null, preview: position });
    }
  });
  const listed = differences.slice(0, limit);
  if (limit > 0 && listed.length === limit && listed.every((item) => item.property === "position")) {
    const blocking = differences.slice(limit).find((item) => item.property !== "position");
    if (blocking) listed[limit - 1] = blocking;
  }
  return listed.map((item) => ({
    ...item,
    text: item.text.slice(0, 120),
    source: item.source?.slice(0, 200) ?? null,
    preview: item.preview?.slice(0, 200) ?? null,
  }));
}

/** Adds the text check to a pixel comparison: a text difference fails the case (PACK-51). */
export function withTextCheck(
  comparison: ComponentScreenshotComparison,
  text: { differences: TextRunDifference[]; complete?: boolean } | null,
): ComponentScreenshotComparison {
  if (!text) return comparison;
  const differences = text.differences;
  const textOnly = comparison.status === "evidence-missing" && comparison.comparedPixels === 0 &&
    comparison.width !== null && comparison.height !== null && comparison.width * comparison.height > 0 &&
    comparison.textExcludedPixels !== undefined && comparison.textExcludedPixels > 0 &&
    comparison.textExcludedPixels === comparison.width * comparison.height - comparison.maskedPixels -
      (comparison.maskBandPixels ?? 0) && (comparison.unmaskedShare ?? 0) > 0;
  if (textOnly && text.complete && !differences.length) {
    return { ...comparison, status: "matched", gap: null, nextStep: undefined,
      textCoversUnmaskedPixels: true, textDifferences: [] };
  }
  if (textOnly && !differences.length) {
    return { ...comparison, textDifferences: [], textCoversUnmaskedPixels: false };
  }
  if (!differences.length || (comparison.status === "evidence-missing" && !textOnly)) {
    return { ...comparison, textDifferences: differences };
  }
  const listed = differences.slice(0, 3).map(packDescribeTextDifference).join("; ");
  const summary = `The text check found ${differences.length} difference${differences.length === 1 ? "" : "s"}: ${listed}.`;
  return {
    ...comparison,
    status: "differences-found",
    textDifferences: differences,
    ...(textOnly ? { nextStep: undefined } : {}),
    ...(textOnly ? { textCoversUnmaskedPixels: text.complete === true } : {}),
    gap: (comparison.status === "differences-found"
      ? `The source and isolated preview differ beyond the ${comparison.threshold * 100}% pixel limit. ${summary}`
      : summary).slice(0, 900),
  };
}

const hotspotCell = 16;

/**
 * Groups neighboring 16-pixel cells where at least a quarter of the pixels differ and returns
 * the five largest groups as boxes in image pixels.
 */
function differenceHotspots(
  counts: Uint32Array,
  columns: number,
  width: number,
  height: number,
): Array<{ x: number; y: number; width: number; height: number; differingPixels: number }> {
  const rows = Math.ceil(height / hotspotCell);
  const hot = (index: number) => counts[index]! >= (hotspotCell * hotspotCell) / 4;
  const seen = new Uint8Array(counts.length);
  const areas: Array<{ x: number; y: number; width: number; height: number; differingPixels: number }> = [];
  for (let start = 0; start < counts.length; start++) {
    if (seen[start] || !hot(start)) continue;
    let left = columns, top = rows, right = 0, bottom = 0, total = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const index = stack.pop()!;
      const column = index % columns;
      const row = Math.floor(index / columns);
      left = Math.min(left, column); right = Math.max(right, column);
      top = Math.min(top, row); bottom = Math.max(bottom, row);
      total += counts[index]!;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nextColumn = column + dx;
        const nextRow = row + dy;
        if (nextColumn < 0 || nextRow < 0 || nextColumn >= columns || nextRow >= rows) continue;
        const next = nextRow * columns + nextColumn;
        if (!seen[next] && hot(next)) {
          seen[next] = 1;
          stack.push(next);
        }
      }
    }
    const x = left * hotspotCell;
    const y = top * hotspotCell;
    areas.push({
      x, y,
      width: Math.min(width, (right + 1) * hotspotCell) - x,
      height: Math.min(height, (bottom + 1) * hotspotCell) - y,
      differingPixels: total,
    });
  }
  return areas.sort((a, b) => b.differingPixels - a.differingPixels).slice(0, 5);
}

function boundedResult(value: unknown, maxChars: number): string {
  // The agent runtime moves tool results over about 20 KB to a file the agent cannot
  // read, so every capture result stays under that size as valid JSON.
  const limit = Math.min(maxChars, componentCaptureLimits.outputBytes);
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text) <= limit) return text;
  const copy = JSON.parse(text) as unknown;
  let omittedItems = 0;
  // First drop computed values that equal the CSS initial value; they carry no design fact.
  const initialValues = new Set([
    "", "none", "normal", "auto", "0px", "0s", "visible", "static", "nowrap", "row",
    "start", "ease", "all", "rgba(0, 0, 0, 0)",
  ]);
  const dropInitial = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) dropInitial(item);
    } else if (node && typeof node === "object") {
      for (const [key, item] of Object.entries(node)) {
        if (key === "properties" && item && typeof item === "object" && !Array.isArray(item)) {
          for (const [name, value] of Object.entries(item)) {
            if (typeof value === "string" && initialValues.has(value)) {
              delete (item as Record<string, unknown>)[name];
            }
          }
        } else {
          dropInitial(item);
        }
      }
    }
  };
  dropInitial(copy);
  const arrays = (node: unknown, found: unknown[][] = []): unknown[][] => {
    if (Array.isArray(node)) {
      found.push(node);
      for (const item of node) arrays(item, found);
    } else if (node && typeof node === "object") {
      for (const item of Object.values(node)) arrays(item, found);
    }
    return found;
  };
  let stylesOmittedItems = 0;
  const render = () => JSON.stringify(copy && typeof copy === "object" && !Array.isArray(copy)
    ? {
        ...copy,
        initialValuesOmitted: true,
        ...(stylesOmittedItems || omittedItems ? { truncated: true } : {}),
        ...(stylesOmittedItems ? { stylesOmittedItems } : {}),
        ...(omittedItems ? { omittedItems } : {}),
      }
    : copy);
  let fitted = render();
  // Items that share one style set point to the first item with it. This loses nothing.
  if (Buffer.byteLength(fitted) > limit) {
    for (const items of arrays(copy)) {
      const firstWithStyles = new Map<string, number>();
      for (const [index, item] of items.entries()) {
        const properties = item && typeof item === "object"
          ? (item as { properties?: unknown }).properties
          : undefined;
        if (!properties || typeof properties !== "object" || !Object.keys(properties).length) continue;
        const key = JSON.stringify(properties);
        const first = firstWithStyles.get(key);
        if (first === undefined) {
          firstWithStyles.set(key, index);
        } else {
          (item as { properties: object; stylesSameAsIndex?: number }).properties = {};
          (item as { stylesSameAsIndex?: number }).stylesSameAsIndex = first;
        }
      }
    }
    fitted = render();
  }
  // Next, keep every item but drop the style values of later items, so structure,
  // text, and states stay visible. Read those items again with a narrower selector.
  for (let round = 0; round < 64 && Buffer.byteLength(fitted) > limit; round++) {
    const styled = arrays(copy)
      .map((items) => items.filter((item) => item && typeof item === "object" &&
        Object.keys((item as { properties?: object }).properties ?? {}).length > 0) as
        Array<{ properties?: object; propertiesOmitted?: boolean }>)
      .filter((items) => items.length > 0)
      .sort((left, right) => right.length - left.length)[0];
    if (!styled) break;
    for (const item of styled.slice(Math.floor(styled.length / 2))) {
      item.properties = {};
      item.propertiesOmitted = true;
      stylesOmittedItems++;
    }
    fitted = render();
  }
  for (let round = 0; round < 200 && Buffer.byteLength(fitted) > limit; round++) {
    // Trim the array with the most items first, so the frame list keeps its entries.
    const longest = arrays(copy).filter((items) => items.length > 1)
      .sort((left, right) => right.length - left.length ||
        JSON.stringify(right).length - JSON.stringify(left).length)[0];
    if (!longest) break;
    const keep = Math.max(1, Math.floor(longest.length / 2));
    omittedItems += longest.length - keep;
    longest.splice(keep);
    fitted = render();
  }
  if (Buffer.byteLength(fitted) <= limit) return fitted;
  return JSON.stringify({
    truncated: true,
    result: text.slice(0, Math.floor(limit / 2)),
    omittedChars: text.length - Math.floor(limit / 2),
  });
}

async function capturePlatformFonts(
  page: Page,
  selector: string,
  scope?: CaptureScope,
): Promise<Map<number, Array<{ familyName: string; isCustomFont: boolean; glyphCount: number }>>> {
  const output = new Map<number, Array<{
    familyName: string; isCustomFont: boolean; glyphCount: number;
  }>>();
  // A CDP session can attach to an out-of-process frame. Same-process frames report a font gap.
  const sessionTarget = scope && scope.target !== page ? scope.target as Frame : page;
  const session = await page.context().newCDPSession(sessionTarget).catch(() => null);
  if (!session) return output;
  try {
    await boundedCdpCommand(session.send("DOM.enable"), "DOM.enable");
    await boundedCdpCommand(session.send("CSS.enable"), "CSS.enable");
    await boundedCdpCommand(session.send("DOM.getDocument"), "DOM.getDocument");
    const quoted = JSON.stringify(selector);
    for (let index = 0; index < componentCaptureLimits.elements; index++) {
      const expression = index === 0
        ? `document.querySelector(${quoted})`
        : `document.querySelector(${quoted})?.querySelectorAll("*")[${index - 1}]`;
      const evaluated = await boundedCdpCommand(session.send("Runtime.evaluate", { expression }), "Runtime.evaluate") as {
        result?: { objectId?: string; subtype?: string };
      };
      if (!evaluated.result?.objectId || evaluated.result.subtype === "null") break;
      const requested = await boundedCdpCommand(session.send("DOM.requestNode", {
        objectId: evaluated.result.objectId,
      }), "DOM.requestNode") as { nodeId?: number };
      if (requested.nodeId) {
        const fonts = await boundedCdpCommand(session.send("CSS.getPlatformFontsForNode", {
          nodeId: requested.nodeId,
        }), "CSS.getPlatformFontsForNode") as {
          fonts?: Array<{ familyName: string; isCustomFont: boolean; glyphCount: number }>;
        };
        output.set(index, fonts.fonts ?? []);
      }
      await boundedCdpCommand(session.send("Runtime.releaseObject", {
        objectId: evaluated.result.objectId,
      }), "Runtime.releaseObject").catch(() => undefined);
    }
  } catch {
    output.clear();
  } finally {
    await session.detach().catch(() => undefined);
  }
  return output;
}

function requireText(value: unknown, name: string): string {
  if (typeof value !== "string" || value.length > 4_000 || !value.trim()) {
    throw new Error(`The ${name} is invalid.`);
  }
  return value.trim();
}

function makeMask(
  width: number,
  height: number,
  masks: Array<{ x: number; y: number; width: number; height: number }>,
): Uint8Array {
  const output = new Uint8Array(width * height);
  for (const rectangle of masks) {
    const left = Math.max(0, Math.floor(rectangle.x));
    const top = Math.max(0, Math.floor(rectangle.y));
    const right = Math.min(width, Math.ceil(rectangle.x + rectangle.width));
    const bottom = Math.min(height, Math.ceil(rectangle.y + rectangle.height));
    for (let y = top; y < bottom; y++) {
      output.fill(1, y * width + left, y * width + right);
    }
  }
  return output;
}

export interface DecodedRgba {
  width: number;
  height: number;
  rgba: Uint8Array;
}

export function decodeRgbaPng(input: Uint8Array): DecodedRgba {
  if (input.byteLength > componentCaptureLimits.pngBytes ||
      input.byteLength < 33 ||
      input[0] !== 0x89 || input[1] !== 0x50 || input[2] !== 0x4e || input[3] !== 0x47) {
    throw new Error("The screenshot is not a supported PNG.");
  }
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat: Buffer[] = [];
  let offset = 8;
  while (offset + 12 <= input.byteLength) {
    const length = readU32(input, offset);
    const typeOffset = offset + 4;
    const dataOffset = offset + 8;
    const end = dataOffset + length;
    if (length > componentCaptureLimits.pngBytes || end + 4 > input.byteLength) {
      throw new Error("The screenshot PNG is invalid.");
    }
    const type = Buffer.from(input.subarray(typeOffset, typeOffset + 4)).toString("ascii");
    if (type === "IHDR") {
      if (length !== 13) throw new Error("The screenshot PNG header is invalid.");
      width = readU32(input, dataOffset);
      height = readU32(input, dataOffset + 4);
      bitDepth = input[dataOffset + 8]!;
      colorType = input[dataOffset + 9]!;
      interlace = input[dataOffset + 12]!;
    } else if (type === "IDAT") {
      idat.push(Buffer.from(input.subarray(dataOffset, end)));
    } else if (type === "IEND") {
      break;
    }
    offset = end + 4;
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (!width || !height || width > 16_384 || height > 16_384 ||
      width * height > 16_777_216 || bitDepth !== 8 || interlace !== 0 || !channels || !idat.length) {
    throw new Error("The screenshot PNG uses an unsupported format.");
  }
  const stride = width * channels;
  const expected = (stride + 1) * height;
  const filtered = inflateSync(Buffer.concat(idat), { maxOutputLength: expected });
  if (filtered.byteLength !== expected) throw new Error("The screenshot PNG data is incomplete.");
  const bytes = new Uint8Array(stride * height);
  let outputOffset = 0;
  let inputOffset = 0;
  for (let y = 0; y < height; y++) {
    const filter = filtered[inputOffset++]!;
    for (let x = 0; x < stride; x++) {
      const raw = filtered[inputOffset++]!;
      const left = x >= channels ? bytes[outputOffset - channels]! : 0;
      const up = y > 0 ? bytes[outputOffset - stride]! : 0;
      const upLeft = y > 0 && x >= channels ? bytes[outputOffset - stride - channels]! : 0;
      let reconstructed = raw;
      if (filter === 1) reconstructed += left;
      else if (filter === 2) reconstructed += up;
      else if (filter === 3) reconstructed += Math.floor((left + up) / 2);
      else if (filter === 4) reconstructed += paeth(left, up, upLeft);
      else if (filter !== 0) throw new Error("The screenshot PNG filter is invalid.");
      bytes[outputOffset++] = reconstructed & 255;
    }
  }
  const rgba = channels === 4 ? bytes : new Uint8Array(width * height * 4);
  if (channels === 3) {
    for (let pixel = 0; pixel < width * height; pixel++) {
      rgba[pixel * 4] = bytes[pixel * 3]!;
      rgba[pixel * 4 + 1] = bytes[pixel * 3 + 1]!;
      rgba[pixel * 4 + 2] = bytes[pixel * 3 + 2]!;
      rgba[pixel * 4 + 3] = 255;
    }
  }
  return { width, height, rgba };
}

export function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    raw.set([0], y * (width * 4 + 1));
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  }
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(data.byteLength + 12);
  out.writeUInt32BE(data.byteLength, 0);
  out.write(type, 4, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.byteLength)), 8 + data.byteLength);
  return out;
}

function crc32(bytes: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      value = (value >>> 1) ^ (0xedb88320 & -(value & 1));
    }
  }
  return (value ^ 0xffffffff) >>> 0;
}

function readU32(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset]! * 2 ** 24) +
    (bytes[offset + 1]! << 16) +
    (bytes[offset + 2]! << 8) +
    bytes[offset + 3]!) >>> 0;
}

function paeth(left: number, up: number, upperLeft: number): number {
  const prediction = left + up - upperLeft;
  const leftDistance = Math.abs(prediction - left);
  const upDistance = Math.abs(prediction - up);
  const upperLeftDistance = Math.abs(prediction - upperLeft);
  return leftDistance <= upDistance && leftDistance <= upperLeftDistance
    ? left
    : upDistance <= upperLeftDistance ? up : upperLeft;
}
