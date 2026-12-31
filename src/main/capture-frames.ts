import type { Frame, Locator, Page } from "playwright-core";
import { browserLocator } from "./browser-locator.js";

/**
 * Frame access for the read-only capture tools.
 *
 * Many web apps render their working content in iframes, sometimes on other hosts.
 * A capture tool may read a frame only when every frame from the top page down to it
 * passes the trust check. The main process supplies that check (see
 * `BrowserAgentControl.isCaptureFrameOriginAllowed`): the frame has the top page's
 * origin, or it is in the same registrable domain as an origin this Pack approved or
 * a byte host that the approved page loaded files from (ADR 0028, option A).
 * Unapproved third-party frames are skipped and never read.
 */
export const captureFrameLimits = Object.freeze({
  frames: 24,
  depth: 4,
  layoutFrames: 6,
  layoutPlacementsPerFrame: 48,
  skippedFrames: 12,
});

export type CaptureFrameOriginCheck = (frameOrigin: string, topOrigin: string) => boolean;

export interface CaptureFrameOptions {
  /** Frame id from a layout read, such as "1" or "1.2". "main" is the top page. */
  frame?: string | undefined;
  isFrameAllowed?: CaptureFrameOriginCheck | undefined;
}

export interface CaptureFrameInfo {
  id: string;
  origin: string | null;
  /** Position of the frame viewport in top-page CSS pixels. */
  offset: { x: number; y: number };
}

export interface CaptureScope {
  target: Page | Frame;
  locator: Locator;
  /** Null for the top page. Bounds from a framed scope are moved to top-page coordinates. */
  info: CaptureFrameInfo | null;
}

interface ReadableFrame {
  frame: Frame;
  id: string;
  origin: string | null;
  depth: number;
}

export interface FrameInventory {
  readable: ReadableFrame[];
  skipped: Array<{ id: string; origin: string | null }>;
}

function originOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.origin : null;
  } catch {
    return null;
  }
}

function hasFrames(page: Page): boolean {
  return typeof (page as { mainFrame?: unknown }).mainFrame === "function";
}

/** Lists frames that the capture tools may read, in document order, within fixed limits. */
export function listReadableFrames(
  page: Page,
  isFrameAllowed?: CaptureFrameOriginCheck,
): FrameInventory {
  const inventory: FrameInventory = { readable: [], skipped: [] };
  if (!hasFrames(page)) return inventory;
  const main = page.mainFrame();
  const topOrigin = originOf(main.url());
  inventory.readable.push({ frame: main, id: "main", origin: topOrigin, depth: 0 });
  const queue: ReadableFrame[] = [inventory.readable[0]!];
  while (queue.length) {
    const parent = queue.shift()!;
    if (parent.depth >= captureFrameLimits.depth) continue;
    const children = parent.frame.childFrames();
    for (const [index, child] of children.entries()) {
      if (inventory.readable.length >= captureFrameLimits.frames) return inventory;
      if (child.isDetached()) continue;
      const id = parent.id === "main" ? String(index + 1) : `${parent.id}.${index + 1}`;
      const childUrl = child.url();
      // about:blank and about:srcdoc frames run with the origin of the frame that made them.
      const origin = /^about:(?:blank|srcdoc)$/u.test(childUrl) ? parent.origin : originOf(childUrl);
      const allowed = Boolean(origin && topOrigin &&
        (origin === topOrigin || isFrameAllowed?.(origin, topOrigin)));
      if (!allowed) {
        if (inventory.skipped.length < captureFrameLimits.skippedFrames) {
          inventory.skipped.push({ id, origin });
        }
        continue;
      }
      const entry = { frame: child, id, origin, depth: parent.depth + 1 };
      inventory.readable.push(entry);
      queue.push(entry);
    }
  }
  return inventory;
}

export async function frameOffset(frame: Frame): Promise<{ x: number; y: number }> {
  try {
    const element = await frame.frameElement();
    try {
      const box = await element.boundingBox();
      if (!box) return { x: 0, y: 0 };
      const inset = await element.evaluate((node) => {
        const iframe = node as Element;
        const style = getComputedStyle(iframe);
        return {
          x: iframe.clientLeft + (Number.parseFloat(style.paddingLeft) || 0),
          y: iframe.clientTop + (Number.parseFloat(style.paddingTop) || 0),
        };
      });
      return {
        x: Math.round((box.x + inset.x) * 100) / 100,
        y: Math.round((box.y + inset.y) * 100) / 100,
      };
    } finally {
      await element.dispose().catch(() => undefined);
    }
  } catch {
    return { x: 0, y: 0 };
  }
}

async function frameVisible(frame: Frame): Promise<boolean> {
  try {
    const element = await frame.frameElement();
    try {
      const box = await element.boundingBox();
      return Boolean(box && box.width > 0 && box.height > 0);
    } finally {
      await element.dispose().catch(() => undefined);
    }
  } catch {
    return false;
  }
}

async function infoFor(entry: ReadableFrame): Promise<CaptureFrameInfo | null> {
  if (entry.id === "main") return null;
  return { id: entry.id, origin: entry.origin, offset: await frameOffset(entry.frame) };
}

/**
 * Finds the one frame where the selector applies. With an explicit frame id, only that
 * readable frame is used. Without one, the selector must match in exactly one readable frame.
 */
export async function resolveCaptureScope(
  page: Page,
  selector: string,
  options: CaptureFrameOptions = {},
): Promise<CaptureScope> {
  if (!hasFrames(page)) return { target: page, locator: browserLocator(page, selector), info: null };
  const inventory = listReadableFrames(page, options.isFrameAllowed);
  const frame = options.frame === "top" ? "main" : options.frame;
  if (frame && frame !== "main") {
    const entry = inventory.readable.find((candidate) => candidate.id === frame);
    if (!entry) {
      throw new Error(`Frame ${frame} is not available, or its site is not approved for this Pack.`);
    }
    return { target: entry.frame, locator: browserLocator(entry.frame, selector), info: await infoFor(entry) };
  }
  const mainLocator = browserLocator(page, selector);
  if (frame === "main" || inventory.readable.length < 2) {
    return { target: page, locator: mainLocator, info: null };
  }
  const topMatches = await mainLocator.count().catch(() => 0) > 0;
  const matches: ReadableFrame[] = [];
  for (const entry of inventory.readable.slice(1)) {
    if (matches.length > 3) break;
    const count = await browserLocator(entry.frame, selector).count().catch(() => 0);
    if (count > 0) matches.push(entry);
  }
  if (matches.length > 1 || (topMatches && matches.length)) {
    throw new Error(`The selector matches in frames ${[
      ...(topMatches ? ["main"] : []), ...matches.map((entry) => entry.id),
    ].join(", ")}. Pass the frame id from the layout read or a current elementId from browser_snapshot.`);
  }
  if (topMatches) return { target: page, locator: mainLocator, info: null };
  const match = matches[0];
  if (!match) return { target: page, locator: mainLocator, info: null };
  return { target: match.frame, locator: browserLocator(match.frame, selector), info: await infoFor(match) };
}

/** Moves every `bounds` rectangle from frame coordinates to top-page coordinates. */
export function withFrameCoordinates<T>(value: T, info: CaptureFrameInfo | null): T {
  if (!info || (info.offset.x === 0 && info.offset.y === 0)) return value;
  const visit = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(visit);
    if (!node || typeof node !== "object") return node;
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(node)) {
      if (key === "bounds" && item && typeof item === "object" &&
          typeof (item as { x?: unknown }).x === "number" &&
          typeof (item as { y?: unknown }).y === "number") {
        const box = item as { x: number; y: number };
        output[key] = {
          ...box,
          x: Math.round((box.x + info.offset.x) * 100) / 100,
          y: Math.round((box.y + info.offset.y) * 100) / 100,
        };
      } else {
        output[key] = visit(item);
      }
    }
    return output;
  };
  return visit(value) as T;
}

/**
 * Lists visible readable frames below the scope frame that sit inside the selected root.
 * Layout reads include a bounded summary of each one.
 */
export async function layoutChildFrames(
  page: Page,
  scope: CaptureScope,
  options: CaptureFrameOptions,
): Promise<{ frames: Array<{ entry: ReadableFrame; info: CaptureFrameInfo }>; inventory: FrameInventory }> {
  const inventory = listReadableFrames(page, options.isFrameAllowed);
  const scopeFrame = scope.target === page && hasFrames(page) ? page.mainFrame() : scope.target as Frame;
  const included = new Set<Frame>();
  const frames: Array<{ entry: ReadableFrame; info: CaptureFrameInfo }> = [];
  for (const entry of inventory.readable) {
    if (frames.length >= captureFrameLimits.layoutFrames) break;
    const parent = entry.frame.parentFrame();
    if (!parent) continue;
    let inside = included.has(parent);
    if (!inside && parent === scopeFrame) {
      inside = await entry.frame.frameElement().then(async (element) => {
        try {
          return await scope.locator.evaluate((root, iframe) => root.contains(iframe as Node), element);
        } finally {
          await element.dispose().catch(() => undefined);
        }
      }).catch(() => false);
    }
    if (!inside || !await frameVisible(entry.frame)) continue;
    included.add(entry.frame);
    frames.push({ entry, info: (await infoFor(entry))! });
  }
  return { frames, inventory };
}
