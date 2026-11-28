import type { Frame, Page } from "playwright-core";
import type { PackEvidenceAutoMaskV1 } from "../shared/packs.js";
import { listReadableFrames, type CaptureFrameOriginCheck } from "./capture-frames.js";
import {
  isGenericUiLabel,
  looksLikeStandalonePersonaOrOrg,
  redactPlaceholder,
  scrubSnapshotText,
  type DomSensitiveHint,
  type SyntheticValueShape,
} from "./capture-redaction.js";
import { decodeRgbaPng, encodeRgbaPng } from "./component-capture-tools.js";

/**
 * Automatic pixel masking for agent screenshots (ADR 0030, amendment of 2026-11-27).
 *
 * The host reads the visible text, form values, and account controls of the top page and
 * of every readable frame, runs the same detection as the text redaction, and paints an
 * opaque mask over each region that the text redaction would replace. When any part of the
 * page cannot be checked, the plan is "pending" and the capture waits for author review.
 */

export interface CaptureMaskRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type CaptureMaskCandidate =
  | { kind: "field"; rect: CaptureMaskRect; value: string; shape: SyntheticValueShape; placeholder: string }
  | { kind: "account"; rect: CaptureMaskRect; text: string; image: boolean }
  | {
    kind: "text"; rects: CaptureMaskRect[]; text: string; accountContext: boolean; bannerControl: boolean;
    /** Computed text styles of the run's parent element, for the fidelity text check. */
    style?: CaptureTextStyle;
  }
  // Icons are not masked; comparisons use them to render the captured icon (capture-content.ts).
  | { kind: "icon"; rect: CaptureMaskRect; viewBox: string; path: string };

export interface CaptureTextStyle {
  fontFamily: string;
  fontSize: string;
  fontWeight: string;
  color: string;
  lineHeight: string;
}

export interface CaptureMaskScan {
  address: string;
  viewport: { width: number; height: number };
  scroll: { x: number; y: number };
  framesChecked: number;
  candidates: CaptureMaskCandidate[];
  failure: string | null;
}

export type CaptureMaskPlan =
  | { status: "masked"; framesChecked: number; masks: PackEvidenceAutoMaskV1["masks"] }
  | { status: "pending"; framesChecked: number; reason: string };

export const captureAutoMaskLimits = Object.freeze({
  elements: 30_000,
  texts: 8_000,
  textChars: 4_000,
  rectsPerText: 24,
  masks: 512,
  paddingPixels: 2,
  largeAccountAreaRatio: 0.25,
});

interface RawFrameScan {
  width: number;
  height: number;
  scrollX: number;
  scrollY: number;
  truncated: boolean;
  candidates: CaptureMaskCandidate[];
}

/** Runs inside the page or frame. It must not reference anything outside its own body. */
function collectFrameMaskCandidates(limits: {
  elements: number;
  texts: number;
  textChars: number;
  rectsPerText: number;
}): RawFrameScan {
  (globalThis as unknown as { __name?: <T>(value: T) => T }).__name ??= <T>(value: T) => value;
  const width = window.innerWidth;
  const height = window.innerHeight;
  const clip = (rect: { left: number; top: number; right: number; bottom: number }) => {
    const left = Math.max(0, rect.left);
    const top = Math.max(0, rect.top);
    const right = Math.min(width, rect.right);
    const bottom = Math.min(height, rect.bottom);
    return right - left >= 0.5 && bottom - top >= 0.5
      ? { x: left, y: top, width: right - left, height: bottom - top }
      : null;
  };
  const accountSignal = /\b(account|profile|persona|avatar|user[-_ ]?(?:menu|info|profile|button|badge|card|name)|tenant|directory|subscription|signed[-_ ]?in|me[-_ ]?control|current[-_ ]?user)\b/iu;
  const emailRe = /^[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}$/u;
  const guidRe = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
  const isAccountElement = (element: Element) => {
    const signals = [
      element.id,
      typeof (element as HTMLElement).className === "string" ? (element as HTMLElement).className : "",
      element.getAttribute("aria-label") ?? "",
      element.getAttribute("title") ?? "",
      element.getAttribute("alt") ?? "",
      ...Array.from(element.attributes)
        .filter((attribute) => attribute.name.startsWith("data-"))
        .map((attribute) => `${attribute.name}=${attribute.value}`),
    ].join(" ");
    return accountSignal.test(signals);
  };
  const parentOf = (node: Node): Element | null => {
    if (node.parentElement) return node.parentElement;
    const root = node.getRootNode();
    return root instanceof ShadowRoot ? root.host : null;
  };
  const accountCache = new Map<Element, boolean>();
  const inAccountContext = (start: Element | null): boolean => {
    const path: Element[] = [];
    let current = start;
    let result = false;
    for (let depth = 0; current && depth < 64; depth++) {
      const cached = accountCache.get(current);
      if (cached !== undefined) { result = cached; break; }
      path.push(current);
      if (isAccountElement(current)) { result = true; break; }
      current = parentOf(current);
    }
    for (const item of path) accountCache.set(item, result);
    return result;
  };
  const shown = (element: Element) => {
    const check = (element as Element & {
      checkVisibility?: (options: Record<string, boolean>) => boolean;
    }).checkVisibility;
    return typeof check === "function"
      ? check.call(element, { opacityProperty: true, visibilityProperty: true })
      : true;
  };
  const candidates: CaptureMaskCandidate[] = [];
  const styles = new Map<Element, CaptureTextStyle>();
  const textStyle = (element: Element): CaptureTextStyle => {
    let style = styles.get(element);
    if (!style) {
      const computed = getComputedStyle(element);
      style = {
        fontFamily: computed.fontFamily, fontSize: computed.fontSize, fontWeight: computed.fontWeight,
        color: computed.color, lineHeight: computed.lineHeight,
      };
      styles.set(element, style);
    }
    return style;
  };
  let elements = 0;
  let texts = 0;
  let truncated = false;
  const range = document.createRange();
  const skipped = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "META", "LINK"]);
  const roots: Array<Document | ShadowRoot> = [document];
  while (roots.length && !truncated) {
    const root = roots.shift()!;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => node.nodeType === Node.ELEMENT_NODE && skipped.has((node as Element).tagName)
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = (node.nodeValue ?? "").replace(/\s+/gu, " ").trim();
        if (!text) continue;
        const parent = parentOf(node);
        if (parent && !shown(parent)) continue;
        range.selectNodeContents(node);
        const rects = Array.from(range.getClientRects())
          .map((rect) => clip(rect))
          .filter((rect): rect is NonNullable<typeof rect> => rect !== null);
        if (!rects.length) continue;
        if (++texts > limits.texts) { truncated = true; break; }
        candidates.push({
          kind: "text",
          text: text.slice(0, limits.textChars + 1),
          rects: rects.length > limits.rectsPerText
            ? [{
                x: Math.min(...rects.map((rect) => rect.x)),
                y: Math.min(...rects.map((rect) => rect.y)),
                width: Math.max(...rects.map((rect) => rect.x + rect.width)) - Math.min(...rects.map((rect) => rect.x)),
                height: Math.max(...rects.map((rect) => rect.y + rect.height)) - Math.min(...rects.map((rect) => rect.y)),
              }]
            : rects,
          accountContext: inAccountContext(parent),
          ...(parent ? { style: textStyle(parent) } : {}),
          bannerControl: Boolean(parent?.closest("header, [role='banner']") &&
            parent.closest("button, a, [role='button'], [role='menuitem'], [role='link']")),
        });
        continue;
      }
      const element = node as Element;
      if (++elements > limits.elements) { truncated = true; break; }
      if (element.shadowRoot) roots.push(element.shadowRoot);
      if (element.tagName.toLowerCase() === "svg" && !parentOf(element)?.closest("svg") && shown(element)) {
        const rect = clip(element.getBoundingClientRect());
        if (rect && rect.width <= 160 && rect.height <= 160) {
          const use = element.querySelector("use");
          const reference = (use?.getAttribute("href") ?? use?.getAttribute("xlink:href") ?? "").replace(/^#/u, "");
          const root = element.getRootNode() as Document | ShadowRoot;
          const symbol = reference ? root.getElementById?.(reference) ?? document.getElementById(reference) : null;
          const source = symbol ?? element;
          const path = Array.from(source.querySelectorAll("path"))
            .map((item) => item.getAttribute("d") ?? "").filter(Boolean).join(" ").slice(0, 8_000);
          const viewBox = element.getAttribute("viewBox") ?? symbol?.getAttribute("viewBox") ??
            `0 0 ${Math.round(rect.width)} ${Math.round(rect.height)}`;
          if (path) candidates.push({ kind: "icon", rect, viewBox: viewBox.slice(0, 100), path });
        }
      }
      const isField = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ||
        element instanceof HTMLSelectElement ||
        (element instanceof HTMLElement && element.isContentEditable &&
          !(element.parentElement?.isContentEditable));
      const accountElement = !isField && isAccountElement(element);
      if (!isField && !accountElement) continue;
      if (!shown(element)) continue;
      const rect = clip(element.getBoundingClientRect());
      if (!rect) continue;
      if (isField) {
        let value = "";
        let shape: SyntheticValueShape = "text";
        if (element instanceof HTMLInputElement) {
          const type = element.type.toLowerCase();
          if (["button", "submit", "reset", "checkbox", "radio", "hidden", "image", "range", "color"].includes(type)) continue;
          value = element.value ?? "";
          if (type === "password") shape = "password";
          else if (emailRe.test(value.trim())) shape = "email";
          else if (guidRe.test(value.trim())) shape = "guid";
        } else if (element instanceof HTMLTextAreaElement) {
          value = element.value ?? "";
          if (value.includes("\n") || value.length > 40) shape = "multiline";
        } else if (element instanceof HTMLSelectElement) {
          value = Array.from(element.selectedOptions).map((option) => option.textContent ?? "").join(", ");
        } else {
          value = (element as HTMLElement).innerText ?? element.textContent ?? "";
        }
        candidates.push({
          kind: "field",
          rect,
          value: value.slice(0, limits.textChars),
          shape: value ? shape : "empty",
          placeholder: (element.getAttribute("placeholder") ?? "").slice(0, 300),
        });
        continue;
      }
      const tag = element.tagName.toLowerCase();
      const style = getComputedStyle(element);
      candidates.push({
        kind: "account",
        rect,
        text: ((element as HTMLElement).innerText || element.textContent || element.getAttribute("alt") || "")
          .replace(/\s+/gu, " ").trim().slice(0, 300),
        image: ["img", "svg", "picture", "canvas", "video"].includes(tag) ||
          Boolean(element.querySelector("img, picture, canvas")) ||
          (style.backgroundImage !== "" && style.backgroundImage !== "none"),
      });
    }
  }
  range.detach();
  return {
    width,
    height,
    scrollX: window.scrollX,
    scrollY: window.scrollY,
    truncated,
    candidates,
  };
}

async function frameBox(frame: Frame): Promise<CaptureMaskRect | null | "unknown"> {
  try {
    const element = await frame.frameElement();
    try {
      const box = await element.boundingBox();
      if (!box) return null;
      const inset = await element.evaluate((node) => {
        const style = getComputedStyle(node as Element);
        const check = (node as Element & {
          checkVisibility?: (options: Record<string, boolean>) => boolean;
        }).checkVisibility;
        return {
          visible: typeof check === "function"
            ? check.call(node, { opacityProperty: true, visibilityProperty: true })
            : true,
          x: (node as Element).clientLeft + (Number.parseFloat(style.paddingLeft) || 0),
          y: (node as Element).clientTop + (Number.parseFloat(style.paddingTop) || 0),
          right: Number.parseFloat(style.paddingRight) || 0,
          bottom: Number.parseFloat(style.paddingBottom) || 0,
        };
      });
      const rect = {
        x: box.x + inset.x,
        y: box.y + inset.y,
        width: Math.max(0, box.width - inset.x - inset.right),
        height: Math.max(0, box.height - inset.y - inset.bottom),
      };
      // A hidden or tiny frame cannot show readable content.
      return inset.visible && rect.width >= 4 && rect.height >= 4 ? rect : null;
    } finally {
      await element.dispose().catch(() => undefined);
    }
  } catch {
    return "unknown";
  }
}

function intersect(a: CaptureMaskRect, b: CaptureMaskRect): CaptureMaskRect | null {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return right - left >= 0.5 && bottom - top >= 0.5
    ? { x: left, y: top, width: right - left, height: bottom - top }
    : null;
}

function placeCandidate(
  candidate: CaptureMaskCandidate,
  offset: { x: number; y: number },
  clipRect: CaptureMaskRect,
): CaptureMaskCandidate | null {
  const move = (rect: CaptureMaskRect) =>
    intersect({ ...rect, x: rect.x + offset.x, y: rect.y + offset.y }, clipRect);
  if (candidate.kind === "text") {
    const rects = candidate.rects.map(move).filter((rect): rect is CaptureMaskRect => rect !== null);
    return rects.length ? { ...candidate, rects } : null;
  }
  const rect = move(candidate.rect);
  return rect ? { ...candidate, rect } : null;
}

/**
 * Reads the mask candidates of the top page and every readable frame, in top-page CSS pixels.
 * A visible frame that cannot be read sets `failure`, because its content cannot be checked.
 */
export async function scanPageForCaptureMasks(
  page: Page,
  isFrameAllowed: CaptureFrameOriginCheck,
): Promise<CaptureMaskScan> {
  const address = page.url();
  const empty = (failure: string, framesChecked = 0): CaptureMaskScan => ({
    address,
    viewport: { width: 0, height: 0 },
    scroll: { x: 0, y: 0 },
    framesChecked,
    candidates: [],
    failure,
  });
  if (typeof (page as { mainFrame?: unknown }).mainFrame !== "function") {
    return empty("The page frames could not be listed.");
  }
  const inventory = listReadableFrames(page, isFrameAllowed);
  const readable = new Set(inventory.readable.map((entry) => entry.frame));
  const limits = {
    elements: captureAutoMaskLimits.elements,
    texts: captureAutoMaskLimits.texts,
    textChars: captureAutoMaskLimits.textChars,
    rectsPerText: captureAutoMaskLimits.rectsPerText,
  };
  let top: RawFrameScan;
  try {
    top = await page.mainFrame().evaluate(collectFrameMaskCandidates, limits);
  } catch {
    return empty("The page could not be checked for sensitive content.");
  }
  if (top.truncated) return empty("The page has too much content to check for sensitive content.", 1);
  const viewport: CaptureMaskRect = { x: 0, y: 0, width: top.width, height: top.height };
  const candidates: CaptureMaskCandidate[] = top.candidates
    .map((candidate) => placeCandidate(candidate, { x: 0, y: 0 }, viewport))
    .filter((candidate): candidate is CaptureMaskCandidate => candidate !== null);
  let framesChecked = 1;
  for (const entry of inventory.readable) {
    for (const child of entry.frame.childFrames()) {
      if (readable.has(child) || child.isDetached()) continue;
      const box = await frameBox(child);
      if (box === "unknown" || (box && intersect(box, viewport))) {
        return empty("A visible frame from another site cannot be read, so its content cannot be masked.", framesChecked);
      }
    }
    if (entry.frame === page.mainFrame()) continue;
    const box = await frameBox(entry.frame);
    if (box === "unknown") return empty("A frame position could not be measured.", framesChecked);
    const visible = box ? intersect(box, viewport) : null;
    if (!visible) continue;
    let scan: RawFrameScan;
    try {
      scan = await entry.frame.evaluate(collectFrameMaskCandidates, limits);
    } catch {
      return empty("A frame could not be checked for sensitive content.", framesChecked);
    }
    framesChecked++;
    if (scan.truncated) return empty("A frame has too much content to check for sensitive content.", framesChecked);
    for (const candidate of scan.candidates) {
      const placed = placeCandidate(candidate, { x: box!.x, y: box!.y }, visible);
      if (placed) candidates.push(placed);
    }
  }
  return {
    address,
    viewport: { width: top.width, height: top.height },
    scroll: { x: top.scrollX, y: top.scrollY },
    framesChecked,
    candidates,
    failure: null,
  };
}

type MaskKind = PackEvidenceAutoMaskV1["masks"][number]["kind"];

/**
 * Returns the signed-in user's aliases: email local parts and name words shown in account
 * controls. Resource names often embed them, such as "alias-inference".
 */
function accountAliases(candidates: readonly CaptureMaskCandidate[]): string[] {
  const aliases = new Set<string>();
  for (const candidate of candidates) {
    if (candidate.kind !== "account" || !candidate.text) continue;
    for (const match of candidate.text.matchAll(/([\w.+-]+)@[\w.-]+\.[A-Za-z]{2,}/gu)) {
      const local = match[1]!.toLowerCase();
      if (local.length >= 3) aliases.add(local);
      for (const part of local.split(/[._+-]/u)) if (part.length >= 4) aliases.add(part);
    }
    const name = looksLikeStandalonePersonaOrOrg(candidate.text) === "persona" ? candidate.text : null;
    for (const part of name?.split(/\s+/u) ?? []) {
      const word = part.replace(/[^\p{L}]/gu, "").toLowerCase();
      if (word.length >= 4) aliases.add(word);
    }
  }
  return [...aliases];
}

function containsAlias(text: string, aliases: readonly string[]): boolean {
  if (!aliases.length) return false;
  const lower = text.toLowerCase();
  return aliases.some((alias) => {
    for (let index = lower.indexOf(alias); index >= 0; index = lower.indexOf(alias, index + 1)) {
      const before = lower[index - 1];
      const after = lower[index + alias.length];
      if ((before === undefined || !/[\p{L}\p{N}]/u.test(before)) &&
          (after === undefined || !/[\p{L}]/u.test(after))) return true;
    }
    return false;
  });
}

function maskedCandidateRegions(candidates: readonly CaptureMaskCandidate[], viewport: { width: number; height: number }) {
  const terms: DomSensitiveHint[] = [];
  for (const candidate of candidates) {
    if (candidate.kind === "field" && candidate.value.trim()) {
      terms.push({ text: candidate.value.trim().slice(0, 300), kind: "value", shape: candidate.shape });
    } else if (candidate.kind === "account" && candidate.text) {
      const result = scrubSnapshotText(candidate.text, { isAccountControl: true, extraTerms: terms });
      terms.push(...result.extractedTerms);
      const guess = looksLikeStandalonePersonaOrOrg(candidate.text);
      if (guess) terms.push({ text: candidate.text, kind: guess });
    } else if (candidate.kind === "text") {
      terms.push(...scrubSnapshotText(candidate.text, {
        isAccountControl: candidate.accountContext,
        extraTerms: terms,
      }).extractedTerms);
    }
  }
  const viewportArea = viewport.width * viewport.height;
  const aliases = accountAliases(candidates);
  const regions: Array<{ rect: CaptureMaskRect; kind: MaskKind }> = [];
  for (const candidate of candidates) {
    if (candidate.kind === "field") {
      if (candidate.value.trim() || candidate.shape === "password") {
        regions.push({ rect: candidate.rect, kind: "form-value" });
      } else if (candidate.placeholder && redactPlaceholder(candidate.placeholder, terms).replaced) {
        regions.push({ rect: candidate.rect, kind: "placeholder" });
      }
    } else if (candidate.kind === "account") {
      const small = candidate.rect.width * candidate.rect.height <=
        viewportArea * captureAutoMaskLimits.largeAccountAreaRatio;
      const text = candidate.text;
      const sensitive = candidate.image ||
        /^[A-Z]{1,3}$/u.test(text) ||
        (text !== "" && (scrubSnapshotText(text, { isAccountControl: true, extraTerms: terms }).replaced ||
          looksLikeStandalonePersonaOrOrg(text) !== null));
      if (small && sensitive) regions.push({ rect: candidate.rect, kind: "account-control" });
    } else if (candidate.kind === "text") {
      const sensitive = candidate.text.length > captureAutoMaskLimits.textChars ||
        containsAlias(candidate.text, aliases) ||
        scrubSnapshotText(candidate.text, {
          isAccountControl: candidate.accountContext,
          extraTerms: terms,
        }).replaced ||
        (candidate.bannerControl && !isGenericUiLabel(candidate.text) &&
          looksLikeStandalonePersonaOrOrg(candidate.text) !== null);
      if (sensitive) {
        for (const rect of candidate.rects) regions.push({ rect, kind: "sensitive-text" });
      }
    }
  }
  return regions;
}

/** Converts the scans taken before and after the screenshot into image-pixel masks. */
export function planCaptureMasks(
  scans: readonly CaptureMaskScan[],
  image: { width: number; height: number; address: string },
): CaptureMaskPlan {
  const framesChecked = Math.min(64, Math.max(0, ...scans.map((scan) => scan.framesChecked)));
  const pending = (reason: string): CaptureMaskPlan => ({ status: "pending", framesChecked, reason });
  if (!scans.length) return pending("The page could not be read to place masks.");
  const failed = scans.find((scan) => scan.failure);
  if (failed) return pending(failed.failure!);
  const first = scans[0]!;
  if (scans.some((scan) => scan.address !== image.address || scan.address !== first.address ||
      scan.viewport.width !== first.viewport.width || scan.viewport.height !== first.viewport.height ||
      Math.abs(scan.scroll.x - first.scroll.x) > 0.5 || Math.abs(scan.scroll.y - first.scroll.y) > 0.5)) {
    return pending("The page moved or changed during capture, so masks could not be placed.");
  }
  if (!first.viewport.width || !first.viewport.height) return pending("The page viewport could not be measured.");
  const scaleX = image.width / first.viewport.width;
  const scaleY = image.height / first.viewport.height;
  if (!Number.isFinite(scaleX) || !Number.isFinite(scaleY) || scaleX <= 0 ||
      Math.abs(scaleX - scaleY) / scaleX > 0.05) {
    return pending("The capture size does not match the page viewport.");
  }
  const pad = captureAutoMaskLimits.paddingPixels;
  const seen = new Set<string>();
  const masks: PackEvidenceAutoMaskV1["masks"] = [];
  for (const scan of scans) {
    for (const region of maskedCandidateRegions(scan.candidates, scan.viewport)) {
      const left = Math.max(0, Math.floor(region.rect.x * scaleX) - pad);
      const top = Math.max(0, Math.floor(region.rect.y * scaleY) - pad);
      const right = Math.min(image.width, Math.ceil((region.rect.x + region.rect.width) * scaleX) + pad);
      const bottom = Math.min(image.height, Math.ceil((region.rect.y + region.rect.height) * scaleY) + pad);
      if (right <= left || bottom <= top) continue;
      const key = `${left},${top},${right},${bottom}`;
      if (seen.has(key)) continue;
      seen.add(key);
      masks.push({ x: left, y: top, width: right - left, height: bottom - top, kind: region.kind });
      if (masks.length > captureAutoMaskLimits.masks) {
        return pending(`The page has more than ${captureAutoMaskLimits.masks} sensitive regions to mask.`);
      }
    }
  }
  return { status: "masked", framesChecked, masks };
}

/**
 * The device-pixel rectangle that lies fully inside a CSS box. The edges round inward, so a
 * crop never includes a pixel row or column of a neighboring element.
 */
export function inwardPixelCrop(
  box: { x: number; y: number; width: number; height: number },
  pixelRatio: number,
  image: { width: number; height: number },
): { x: number; y: number; width: number; height: number } {
  // The tolerance absorbs floating-point noise, such as 3.9999999 for an edge at pixel 4.
  const tolerance = 1e-3;
  const left = Math.max(0, Math.ceil(box.x * pixelRatio - tolerance));
  const top = Math.max(0, Math.ceil(box.y * pixelRatio - tolerance));
  const right = Math.min(image.width, Math.floor((box.x + box.width) * pixelRatio + tolerance));
  const bottom = Math.min(image.height, Math.floor((box.y + box.height) * pixelRatio + tolerance));
  return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

/** Crops a PNG to a pixel rectangle that lies inside the image. */
export function cropPng(png: Uint8Array, rect: { x: number; y: number; width: number; height: number }): Uint8Array {
  const image = decodeRgbaPng(png);
  const x = Math.max(0, Math.min(image.width - 1, Math.round(rect.x)));
  const y = Math.max(0, Math.min(image.height - 1, Math.round(rect.y)));
  const width = Math.max(1, Math.min(image.width - x, Math.round(rect.width)));
  const height = Math.max(1, Math.min(image.height - y, Math.round(rect.height)));
  const out = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const start = ((y + row) * image.width + x) * 4;
    out.set(image.rgba.subarray(start, start + width * 4), row * width * 4);
  }
  image.rgba.fill(0);
  return encodeRgbaPng(width, height, out);
}

/** Paints each mask as an opaque fill in the average color of the pixels around it. */
export function applyCaptureMasks(png: Uint8Array, masks: PackEvidenceAutoMaskV1["masks"]): Uint8Array {
  const image = decodeRgbaPng(png);
  const { width, height } = image;
  const rgba = new Uint8Array(image.rgba);
  const ordered = [...masks].sort((a, b) => b.width * b.height - a.width * a.height);
  const painted: typeof masks = [];
  for (const mask of ordered) {
    // A mask inside an already painted mask adds nothing and would only change its fill color.
    if (painted.some((outer) => outer.x <= mask.x && outer.y <= mask.y &&
        outer.x + outer.width >= mask.x + mask.width && outer.y + outer.height >= mask.y + mask.height)) continue;
    painted.push(mask);
    const left = Math.max(0, mask.x);
    const top = Math.max(0, mask.y);
    const right = Math.min(width, mask.x + mask.width);
    const bottom = Math.min(height, mask.y + mask.height);
    if (right <= left || bottom <= top) continue;
    let red = 0;
    let green = 0;
    let blue = 0;
    let samples = 0;
    const sample = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= width || y >= height) return;
      const offset = (y * width + x) * 4;
      red += image.rgba[offset]!;
      green += image.rgba[offset + 1]!;
      blue += image.rgba[offset + 2]!;
      samples++;
    };
    for (let x = left - 1; x <= right; x++) {
      sample(x, top - 1);
      sample(x, bottom);
    }
    for (let y = top; y < bottom; y++) {
      sample(left - 1, y);
      sample(right, y);
    }
    const fill = samples
      ? [Math.round(red / samples), Math.round(green / samples), Math.round(blue / samples)]
      : [128, 128, 128];
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const offset = (y * width + x) * 4;
        rgba[offset] = fill[0]!;
        rgba[offset + 1] = fill[1]!;
        rgba[offset + 2] = fill[2]!;
        rgba[offset + 3] = 255;
      }
    }
  }
  image.rgba.fill(0);
  return encodeRgbaPng(width, height, rgba);
}
