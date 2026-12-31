import type { CaptureMaskRect, CaptureMaskScan, CaptureTextStyle } from "./capture-auto-mask.js";

/**
 * The visible text and icons of one capture (ADR 0030, fidelity amendment of 2026-11-27).
 *
 * The host keeps this content in memory, not in the Pack. A comparison fills the capture
 * fixture's `$capture.*` tokens from it, so the preview renders the captured text and icons.
 * Text under an automatic mask is never returned to the agent; its token renders as a
 * neutral run of the same length, and its pixels are excluded from the count.
 */
export interface CapturedContent {
  texts: Array<{ text: string; masked: boolean; box: CaptureMaskRect; style?: CaptureTextStyle }>;
  icons: Array<{ viewBox: string; path: string; box: CaptureMaskRect }>;
  textScanComplete?: boolean;
}

export const capturedContentLimits = Object.freeze({
  texts: 400,
  icons: 120,
  textChars: 400,
  summaryChars: 5_000,
});

const tokenPattern = /^\$capture\.(text|icon)\.(\d{1,4})(?:\.(path|viewBox))?$/u;

function overlaps(a: CaptureMaskRect, b: CaptureMaskRect) {
  return Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 0.5 &&
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 0.5;
}

function within(rect: CaptureMaskRect, region: CaptureMaskRect) {
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  return x >= region.x && y >= region.y && x <= region.x + region.width && y <= region.y + region.height;
}

function relative(rect: CaptureMaskRect, region: CaptureMaskRect): CaptureMaskRect {
  return { x: rect.x - region.x, y: rect.y - region.y, width: rect.width, height: rect.height };
}

function union(rects: readonly CaptureMaskRect[]): CaptureMaskRect {
  const left = Math.min(...rects.map((rect) => rect.x));
  const top = Math.min(...rects.map((rect) => rect.y));
  return {
    x: left,
    y: top,
    width: Math.max(...rects.map((rect) => rect.x + rect.width)) - left,
    height: Math.max(...rects.map((rect) => rect.y + rect.height)) - top,
  };
}

/**
 * Reads the text runs and icons of a capture region from the mask scan, in DOM order. Boxes are
 * in CSS pixels relative to the region. `masks` are the applied masks in the same CSS pixels.
 */
export function capturedContentFromScan(
  scan: CaptureMaskScan | null,
  region: CaptureMaskRect,
  masks: readonly CaptureMaskRect[],
): CapturedContent | null {
  if (!scan || scan.failure) return null;
  const content: CapturedContent = { texts: [], icons: [], textScanComplete: true };
  for (const candidate of scan.candidates) {
    if (candidate.kind === "text") {
      const box = union(candidate.rects);
      if (!within(box, region)) continue;
      if (content.texts.length >= capturedContentLimits.texts || candidate.text.length > capturedContentLimits.textChars) {
        content.textScanComplete = false;
        continue;
      }
      if (content.texts.length === capturedContentLimits.texts - 1) content.textScanComplete = false;
      content.texts.push({
        text: candidate.text.slice(0, capturedContentLimits.textChars),
        masked: candidate.rects.some((rect) => masks.some((mask) => overlaps(rect, mask))),
        box: relative(box, region),
        ...(candidate.style ? { style: candidate.style } : {}),
      });
    } else if (candidate.kind === "icon") {
      if (content.icons.length >= capturedContentLimits.icons || !within(candidate.rect, region)) continue;
      content.icons.push({ viewBox: candidate.viewBox, path: candidate.path, box: relative(candidate.rect, region) });
    }
  }
  return content;
}

/** The agent-readable list of captured text and icons, with masked text withheld. */
export function summarizeCapturedContent(content: CapturedContent) {
  const texts: string[] = [];
  let chars = 0;
  for (const [index, item] of content.texts.entries()) {
    const line = `${index}: ${item.masked ? `(masked, ${item.text.length} characters)` : JSON.stringify(item.text)}` +
      ` @${Math.round(item.box.x)},${Math.round(item.box.y)}`;
    if (chars + line.length > capturedContentLimits.summaryChars) {
      texts.push(`… ${content.texts.length - index} more; capture a smaller element to see them.`);
      break;
    }
    texts.push(line);
    chars += line.length;
  }
  return {
    texts,
    icons: content.icons.slice(0, 40).map((icon, index) =>
      `${index}: ${Math.round(icon.box.width)}x${Math.round(icon.box.height)} @${Math.round(icon.box.x)},${Math.round(icon.box.y)}`),
  };
}

/**
 * Replaces `$capture.text.N`, `$capture.icon.N.path`, and `$capture.icon.N.viewBox` string values
 * with the captured content. Unknown indexes resolve to an empty string and are listed.
 */
export function resolveCaptureTokens(
  value: unknown,
  content: CapturedContent | null,
): { value: unknown; tokens: number; unresolved: string[] } {
  let tokens = 0;
  const unresolved: string[] = [];
  const visit = (node: unknown): unknown => {
    if (typeof node === "string") {
      const match = tokenPattern.exec(node);
      if (!match) return node;
      tokens++;
      const index = Number(match[2]);
      if (match[1] === "text" && !match[3]) {
        const item = content?.texts[index];
        if (!item) { unresolved.push(node); return ""; }
        // Masked text never leaves the host; a neutral run keeps the layout width close.
        return item.masked ? "x".repeat(Math.min(item.text.length, 64)) : item.text;
      }
      const icon = match[1] === "icon" ? content?.icons[index] : undefined;
      if (!icon || !match[3]) { unresolved.push(node); return ""; }
      return match[3] === "path" ? icon.path : icon.viewBox;
    }
    if (Array.isArray(node)) return node.map(visit);
    if (node && typeof node === "object") {
      return Object.fromEntries(Object.entries(node).map(([key, child]) => [key, visit(child)]));
    }
    return node;
  };
  return { value: visit(value), tokens, unresolved: unresolved.slice(0, 20) };
}

/** The fixture a comparison renders: `capture-<evidenceId>`, then `capture`, when present. */
export function captureFixtureFor(
  fixtures: ReadonlyArray<{ fixtureId: string; values: unknown }>,
  evidenceId: string,
) {
  return fixtures.find((fixture) => fixture.fixtureId === `capture-${evidenceId}`) ??
    fixtures.find((fixture) => fixture.fixtureId === "capture") ?? null;
}

/**
 * Maps the captured text boxes to image pixels of the saved capture, with the same CSS-to-device
 * mapping and crop as the masks. Masked text stays out of the separate text check. Returns null
 * when the capture has no element position to map from.
 */
export function captureTextBoxes(
  content: CapturedContent,
  geometry: {
    pixelRatio: number;
    crop: { x: number; y: number } | null;
    element?: { x: number; y: number } | undefined;
  },
): CaptureMaskRect[] | null {
  if (geometry.crop && !geometry.element) return null;
  const originX = geometry.crop ? geometry.element!.x : 0;
  const originY = geometry.crop ? geometry.element!.y : 0;
  const ratio = geometry.pixelRatio;
  return content.texts.filter((item) => !item.masked).map((item) => ({
    x: (originX + item.box.x) * ratio - (geometry.crop?.x ?? 0),
    y: (originY + item.box.y) * ratio - (geometry.crop?.y ?? 0),
    width: item.box.width * ratio,
    height: item.box.height * ratio,
  }));
}
