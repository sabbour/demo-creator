import { randomUUID } from "node:crypto";
import type { CDPSession, Frame, Page } from "playwright-core";
import { resolveCaptureScope, type CaptureFrameOptions } from "./capture-frames.js";
import { redactToolJsonValue } from "./capture-redaction.js";
import { currentCaptureSignal, trackCaptureDrain, throwIfCaptureStopped } from "./pack-capture-coordinator.js";

/**
 * Read-only source CSS and HTML reference for one component. The agent reads which rules style the
 * component, the theme custom properties, media queries, and motion, and writes its own React from
 * them. Nothing on the page changes except a pseudo state that is forced for the read and removed.
 */

export type CssInspectState = "hover" | "focus" | "focus-visible" | "active";

export const cssInspectStates = ["hover", "focus", "focus-visible", "active"] as const;

const cdpCommandTimeoutMs = 10_000;
const cdpAttachTimeoutMs = 5_000;
const fallbackReadTimeoutMs = 5_000;
const cleanupTimeoutMs = 3_000;

async function boundedOperation<T>(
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
        timer = setTimeout(
          () => reject(new Error(`The ${description} browser protocol command timed out.`)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function boundedCdpCommand<T>(command: Promise<T>, method: string): Promise<T> {
  return boundedOperation(command, cdpCommandTimeoutMs, method);
}

function isCdpCommandTimeout(error: unknown): boolean {
  return error instanceof Error && /\bbrowser protocol command timed out\.$/u.test(error.message);
}

export const cssInspectLimits = Object.freeze({
  elements: 10,
  rulesPerElement: 12,
  declarationsPerRule: 24,
  customProperties: 60,
  scopes: 8,
  scopeDeclarations: 40,
  media: 24,
  keyframes: 6,
  outlineNodes: 80,
  outlineDepth: 6,
  frames: 32,
  sheetBytes: 1_500_000,
  totalSheetBytes: 4_000_000,
  outputBytes: 18_000,
});

const forcedClasses: Record<CssInspectState, string[]> = {
  hover: ["hover"],
  focus: ["focus"],
  "focus-visible": ["focus", "focus-visible"],
  active: ["active", "hover"],
};

/** Properties that describe design; other declarations carry no design fact for the Pack. */
const designProperty = /^(--|color$|background|border|outline|box-shadow|opacity|font|line-height|letter-spacing|text-|white-space|width$|min-width$|max-width$|height$|min-height$|max-height$|margin|padding|gap$|row-gap$|column-gap$|display$|position$|top$|right$|bottom$|left$|inset|align-|justify-|flex|grid|overflow|z-index$|transform|transition|animation|cursor$|fill$|stroke|filter$|backdrop-filter$|border-radius|aspect-ratio$|vertical-align$|content$)/u;

interface CdpProperty {
  name: string;
  value: string;
  important?: boolean;
  implicit?: boolean;
  disabled?: boolean;
  parsedOk?: boolean;
}

interface CdpRuleMatch {
  rule: {
    styleSheetId?: string;
    origin: string;
    selectorList: { selectors: Array<{ text: string; specificity?: { a: number; b: number; c: number } }> };
    style: { cssProperties: CdpProperty[] };
    media?: Array<{ text: string }>;
  };
  matchingSelectors: number[];
}

interface CdpKeyframesRule {
  animationName: { text: string };
  keyframes: Array<{ keyText: { text: string }; style: { cssProperties: CdpProperty[] } }>;
}

interface Declaration { name: string; value: string; important?: true; wins?: true }

interface InspectedRule {
  selector: string;
  specificity?: [number, number, number];
  origin: string;
  source: string;
  media?: string;
  declarations: Declaration[];
}

interface OutlineNode {
  tag: string;
  id?: string;
  role?: string;
  classes?: string[];
  aria?: Record<string, string>;
  children?: OutlineNode[];
}

/** Keeps the origin and path of a stylesheet URL, without its query or fragment. */
function sheetSource(url: string | undefined): string {
  if (!url) return "inline <style>";
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? `${parsed.origin}${parsed.pathname}`
      : "inline <style>";
  } catch {
    return "inline <style>";
  }
}

function cleanDeclarations(properties: CdpProperty[]): Declaration[] {
  return properties
    .filter((property) => !property.disabled && property.parsedOk !== false && !property.implicit &&
      property.value !== "" && designProperty.test(property.name))
    .map((property) => ({
      name: property.name,
      value: property.value.slice(0, 300),
      ...(property.important ? { important: true as const } : {}),
    }));
}

/** Marks the declaration that the cascade applies for each property: !important first, then the latest. */
function markWinners(rules: Array<{ declarations: Declaration[] }>): void {
  const winners = new Map<string, Declaration>();
  for (const rule of rules) {
    for (const declaration of rule.declarations) {
      const current = winners.get(declaration.name);
      if (!current || declaration.important || !current.important) winners.set(declaration.name, declaration);
    }
  }
  for (const declaration of winners.values()) declaration.wins = true;
}

async function evaluateIn(session: CDPSession, contextId: number, expression: string): Promise<unknown> {
  const response = await boundedCdpCommand(session.send("Runtime.evaluate", {
    expression, contextId, returnByValue: true, awaitPromise: false,
  }), "Runtime.evaluate") as { result?: { value?: unknown }; exceptionDetails?: unknown };
  return response.exceptionDetails ? undefined : response.result?.value;
}

/** Finds the frame in a CDP session whose document carries the token, with an isolated world in it. */
async function findMarkedFrame(
  session: CDPSession,
  token: string,
): Promise<{ frameId: string; contextId: number } | null> {
  const tree = await boundedCdpCommand(session.send("Page.getFrameTree"), "Page.getFrameTree") as {
    frameTree: { frame: { id: string }; childFrames?: unknown[] };
  };
  const frames: string[] = [];
  const walk = (node: { frame: { id: string }; childFrames?: unknown[] }) => {
    if (frames.length >= cssInspectLimits.frames) return;
    frames.push(node.frame.id);
    for (const child of node.childFrames ?? []) walk(child as typeof node);
  };
  walk(tree.frameTree);
  for (const frameId of frames) {
    try {
      const world = await boundedCdpCommand(session.send("Page.createIsolatedWorld", {
        frameId, worldName: "pack-css-inspect",
      }), "Page.createIsolatedWorld") as { executionContextId: number };
      const found = await evaluateIn(session, world.executionContextId,
        "document.documentElement.getAttribute('data-pack-css-doc')");
      if (found === token) return { frameId, contextId: world.executionContextId };
    } catch (error) {
      if (isCdpCommandTimeout(error)) throw error;
      // A frame that navigated away or is in another process is skipped.
    }
  }
  return null;
}

/** Parses a stylesheet in the page's isolated world and returns theme variables, media, and keyframes. */
const sheetSummaryFunction = `(text, keyframeNames, limits) => {
  const sheet = new CSSStyleSheet();
  try { sheet.replaceSync(text); } catch { return null; }
  const scopes = [];
  const media = new Set();
  const keyframes = [];
  const themeSelector = /(^|,)\\s*(:root|html|body|\\[data-[\\w-]*theme|\\[data-color|\\.(?:theme|dark|light)|\\[class)/iu;
  const visit = (rules, condition) => {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSMediaRule) {
        media.add(rule.conditionText || rule.media.mediaText);
        visit(rule.cssRules, rule.conditionText || rule.media.mediaText);
      } else if (rule instanceof CSSSupportsRule || (typeof CSSLayerBlockRule === "function" && rule instanceof CSSLayerBlockRule)) {
        visit(rule.cssRules, condition);
      } else if (rule instanceof CSSKeyframesRule) {
        if (keyframeNames.includes(rule.name) && keyframes.length < limits.keyframes) {
          keyframes.push({
            name: rule.name,
            steps: Array.from(rule.cssRules).slice(0, 12).map((step) => ({
              offset: step.keyText,
              style: step.style.cssText.slice(0, 400),
            })),
          });
        }
      } else if (rule instanceof CSSStyleRule && themeSelector.test(rule.selectorText)) {
        const declarations = {};
        let count = 0;
        for (let index = 0; index < rule.style.length && count < limits.scopeDeclarations; index++) {
          const name = rule.style.item(index);
          if (!name.startsWith("--")) continue;
          declarations[name] = rule.style.getPropertyValue(name).trim().slice(0, 200);
          count++;
        }
        if (count && scopes.length < limits.scopes) {
          scopes.push({ scope: (condition ? "@media " + condition + " " : "") + rule.selectorText.slice(0, 200), declarations });
        }
      }
    }
  };
  visit(sheet.cssRules, null);
  return { scopes, media: Array.from(media).slice(0, limits.media), keyframes };
}`;

/**
 * Prepares the subtree: numbers the elements to read, tags the document, and builds the outline.
 * The function runs in the page, so it declares no named inner functions; the test build would
 * add a helper for their names that the page does not have.
 */
function prepareSubtree(root: Element, input: { token: string; limit: number; nodes: number; depth: number }) {
  const queue: Element[] = [root];
  const marked: Element[] = [];
  while (queue.length && marked.length < input.limit) {
    const element = queue.shift()!;
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    if (element === root ||
        (style.display !== "none" && style.visibility !== "hidden" && box.width > 0 && box.height > 0)) {
      element.setAttribute("data-pack-css-probe", String(marked.length));
      marked.push(element);
    }
    queue.push(...Array.from(element.children));
  }
  document.documentElement.setAttribute("data-pack-css-doc", input.token);
  const skipped = ["script", "style", "noscript", "template", "link", "meta"];
  const top: Record<string, unknown> = {};
  const stack: Array<{ element: Element; node: Record<string, unknown>; depth: number }> =
    [{ element: root, node: top, depth: 0 }];
  let count = 0;
  while (stack.length && count < input.nodes) {
    const { element, node, depth } = stack.shift()!;
    count++;
    node.tag = element.localName;
    if (element.id) node.id = element.id.slice(0, 80);
    const role = element.getAttribute("role");
    if (role) node.role = role;
    const classes = Array.from(element.classList).slice(0, 8);
    if (classes.length) node.classes = classes;
    const aria: Record<string, string> = {};
    for (const attribute of Array.from(element.attributes)) {
      if (attribute.name.startsWith("aria-")) aria[attribute.name] = attribute.value.slice(0, 80);
    }
    if (Object.keys(aria).length) node.aria = aria;
    if (depth < input.depth && element.localName !== "svg") {
      const children: Array<Record<string, unknown>> = [];
      for (const child of Array.from(element.children)) {
        if (skipped.includes(child.localName)) continue;
        const childNode: Record<string, unknown> = {};
        children.push(childNode);
        stack.push({ element: child, node: childNode, depth: depth + 1 });
      }
      if (children.length) node.children = children;
    }
  }
  const motion = marked.map((element) => ({
    animationName: getComputedStyle(element).animationName,
    transition: getComputedStyle(element).transition.slice(0, 300),
  }));
  return { count: marked.length, outline: top, motion };
}

function cleanupSubtree(root: Element): void {
  for (const element of [root, ...Array.from(root.querySelectorAll("[data-pack-css-probe]"))]) {
    element.removeAttribute("data-pack-css-probe");
  }
  document.documentElement.removeAttribute("data-pack-css-doc");
}

function readComputedSubtree(root: Element) {
  const design = /^(--|color$|background|border|outline|box-shadow|opacity|font|line-height|letter-spacing|text-|white-space|width$|min-width$|max-width$|height$|min-height$|max-height$|margin|padding|gap$|row-gap$|column-gap$|display$|position$|top$|right$|bottom$|left$|inset|align-|justify-|flex|grid|overflow|z-index$|transform|transition|animation|cursor$|fill$|stroke|filter$|backdrop-filter$|border-radius|aspect-ratio$|vertical-align$|content$)/u;
  return [root, ...Array.from(root.querySelectorAll("[data-pack-css-probe]"))]
    .map((element) => {
      const style = getComputedStyle(element);
      const computedStyle: Record<string, string> = {};
      for (const name of Array.from(style)) {
        if (design.test(name)) {
          const value = style.getPropertyValue(name).trim();
          if (value) computedStyle[name] = value.slice(0, 300);
        }
      }
      return {
        index: Number(element.getAttribute("data-pack-css-probe")),
        computedStyle,
        motion: { animationName: style.animationName, transition: style.transition.slice(0, 300) },
      };
    })
    .sort((a, b) => a.index - b.index);
}

const cssInspectQueues = new WeakMap<Page, Promise<unknown>>();

/**
 * Reads one component's source CSS. Calls on the same page run one at a time, because each call
 * marks the document and its elements with its own probe attributes.
 */
export function inspectComponentCss(
  page: Page,
  selector: string,
  state: CssInspectState | undefined,
  frameOptions: CaptureFrameOptions = {},
): Promise<string> {
  const previous = cssInspectQueues.get(page) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(() => inspectComponentCssNow(page, selector, state, frameOptions));
  cssInspectQueues.set(page, run.catch(() => undefined));
  return run;
}

async function inspectComponentCssNow(
  page: Page,
  selector: string,
  state: CssInspectState | undefined,
  frameOptions: CaptureFrameOptions,
): Promise<string> {
  if (state !== undefined && !(cssInspectStates as readonly string[]).includes(state)) {
    throw new Error("The CSS state must be hover, focus, focus-visible, or active.");
  }
  const scope = await boundedOperation(
    resolveCaptureScope(page, selector, frameOptions),
    cdpCommandTimeoutMs,
    "resolveCaptureScope",
  );
  const target = scope.locator;
  const matchCount = await boundedOperation(target.count(), cdpCommandTimeoutMs, "target.count");
  if (matchCount !== 1) {
    throw new Error(matchCount === 0
      ? "The component selector must match exactly one visible region (matched 0 elements; check if the element is inside a frame or still loading)."
      : `The component selector must match exactly one visible region (matched ${matchCount} elements; narrow the selector to 1 element, or pass "body" for a layout read).`);
  }
  const token = randomUUID();
  const prepared = await boundedOperation(target.evaluate(prepareSubtree, {
    token,
    limit: cssInspectLimits.elements,
    nodes: cssInspectLimits.outlineNodes,
    depth: cssInspectLimits.outlineDepth,
  }), cdpCommandTimeoutMs, "target.evaluate(prepareSubtree)");
  let session: CDPSession | null = null;
  let rootNodeId: number | null = null;
  try {
    session = await boundedOperation(
      page.context().newCDPSession(page),
      cdpAttachTimeoutMs,
      "newCDPSession(page)",
    );
    let marked = await boundedCdpCommand(findMarkedFrame(session, token), "findMarkedFrame(page)");
    if (!marked && scope.target !== page) {
      // A frame in another process has its own session.
      await boundedOperation(session.detach(), cdpAttachTimeoutMs, "session.detach")
        .catch(() => undefined);
      session = await boundedOperation(
        page.context().newCDPSession(scope.target as Frame),
        cdpAttachTimeoutMs,
        "newCDPSession(frame)",
      );
      marked = await boundedCdpCommand(findMarkedFrame(session, token), "findMarkedFrame(frame)");
    }
    if (!marked) throw new Error("The component's document could not be inspected.");
    const cdp = session;
    const headers = new Map<string, { sourceURL?: string; frameId: string; length?: number }>();
    cdp.on("CSS.styleSheetAdded", (event: { header: { styleSheetId: string; sourceURL?: string; frameId: string; length?: number } }) => {
      headers.set(event.header.styleSheetId, event.header);
    });
    await boundedCdpCommand(cdp.send("DOM.enable"), "DOM.enable");
    await boundedCdpCommand(cdp.send("CSS.enable"), "CSS.enable");
    await boundedCdpCommand(cdp.send("DOM.getDocument", { depth: 0 }), "DOM.getDocument");
    const list = await boundedCdpCommand(cdp.send("Runtime.evaluate", {
      expression: "Array.from(document.querySelectorAll('[data-pack-css-probe]'))" +
        ".sort((a, b) => Number(a.getAttribute('data-pack-css-probe')) - Number(b.getAttribute('data-pack-css-probe')))",
      contextId: marked.contextId,
    }), "Runtime.evaluate") as { result: { objectId?: string } };
    if (!list.result.objectId) throw new Error("The component elements could not be read.");
    const properties = await boundedCdpCommand(cdp.send("Runtime.getProperties", {
      objectId: list.result.objectId, ownProperties: true,
    }), "Runtime.getProperties") as { result: Array<{ name: string; value?: { objectId?: string } }> };
    const elementIds = properties.result
      .filter((item) => /^\d+$/u.test(item.name) && item.value?.objectId)
      .sort((a, b) => Number(a.name) - Number(b.name))
      .map((item) => item.value!.objectId!);
    const nodeIds: number[] = [];
    for (const objectId of elementIds) {
      const node = await boundedCdpCommand(
        cdp.send("DOM.requestNode", { objectId }),
        "DOM.requestNode",
      ) as { nodeId: number };
      nodeIds.push(node.nodeId);
    }
    rootNodeId = nodeIds[0] ?? null;
    if (rootNodeId === null) throw new Error("The component elements could not be read.");
    if (state) {
      await boundedCdpCommand(cdp.send("CSS.forcePseudoState", {
        nodeId: rootNodeId,
        forcedPseudoClasses: forcedClasses[state],
      }), "CSS.forcePseudoState");
    }

    const mediaInUse = new Set<string>();
    const keyframesFromRules: Array<{ name: string; steps: Array<{ offset: string; style: string }> }> = [];
    const elements = [];
    for (const [index, nodeId] of nodeIds.entries()) {
      const matched = await boundedCdpCommand(cdp.send("CSS.getMatchedStylesForNode", { nodeId }),
        "CSS.getMatchedStylesForNode") as {
        matchedCSSRules?: CdpRuleMatch[];
        inlineStyle?: { cssProperties: CdpProperty[] };
        cssKeyframesRules?: CdpKeyframesRule[];
      };
      const rules: InspectedRule[] = (matched.matchedCSSRules ?? [])
        .filter((match) => match.rule.origin === "regular")
        .map((match) => {
          const selectors = match.matchingSelectors
            .map((position) => match.rule.selectorList.selectors[position])
            .filter((item): item is NonNullable<typeof item> => item !== undefined);
          const specificity = selectors[0]?.specificity;
          const media = match.rule.media?.map((item) => item.text).filter(Boolean).join(" and ");
          if (media) mediaInUse.add(media);
          return {
            selector: selectors.map((item) => item.text).join(", ").slice(0, 300),
            ...(specificity ? { specificity: [specificity.a, specificity.b, specificity.c] as [number, number, number] } : {}),
            origin: match.rule.origin,
            source: sheetSource(match.rule.styleSheetId ? headers.get(match.rule.styleSheetId)?.sourceURL : undefined),
            ...(media ? { media } : {}),
            declarations: cleanDeclarations(match.rule.style.cssProperties).slice(0, cssInspectLimits.declarationsPerRule),
          };
        })
        .filter((rule) => rule.declarations.length > 0);
      const inline = cleanDeclarations(matched.inlineStyle?.cssProperties ?? []);
      const cascade = [...rules, ...(inline.length ? [{ selector: "style attribute", origin: "inline", source: "element", declarations: inline }] : [])];
      markWinners(cascade);
      for (const keyframesRule of matched.cssKeyframesRules ?? []) {
        if (keyframesFromRules.length >= cssInspectLimits.keyframes ||
            keyframesFromRules.some((item) => item.name === keyframesRule.animationName.text)) continue;
        keyframesFromRules.push({
          name: keyframesRule.animationName.text,
          steps: keyframesRule.keyframes.slice(0, 12).map((step) => ({
            offset: step.keyText.text,
            style: cleanDeclarations(step.style.cssProperties).map((item) => `${item.name}: ${item.value}`).join("; "),
          })),
        });
      }
      elements.push({
        index,
        // The most specific rules come last in the cascade; keep those when there are many.
        rules: cascade.slice(-cssInspectLimits.rulesPerElement),
        ...(cascade.length > cssInspectLimits.rulesPerElement
          ? { rulesOmitted: cascade.length - cssInspectLimits.rulesPerElement } : {}),
        motion: prepared.motion[index],
      });
    }

    const computed = await boundedCdpCommand(cdp.send("CSS.getComputedStyleForNode", {
      nodeId: rootNodeId,
    }), "CSS.getComputedStyleForNode") as {
      computedStyle: Array<{ name: string; value: string }>;
    };
    const referenced = new Set<string>();
    for (const element of elements) {
      for (const rule of element.rules) {
        for (const declaration of rule.declarations) {
          for (const match of declaration.value.matchAll(/var\((--[\w-]+)/gu)) referenced.add(match[1]!);
        }
      }
    }
    const customValues = computed.computedStyle
      .filter((item) => item.name.startsWith("--"))
      .sort((a, b) => Number(referenced.has(b.name)) - Number(referenced.has(a.name)))
      .slice(0, cssInspectLimits.customProperties);
    const resolved = Object.fromEntries(customValues.map((item) => [item.name, item.value.trim().slice(0, 200)]));

    const animationNames = [...new Set(prepared.motion.flatMap((item) =>
      item.animationName.split(",").map((name) => name.trim()).filter((name) => name && name !== "none")))];
    const scopes: Array<{ scope: string; declarations: Record<string, string> }> = [];
    const breakpoints = new Set<string>();
    const keyframes = [...keyframesFromRules];
    let readBytes = 0;
    let unreadSheets = 0;
    for (const [styleSheetId, header] of headers) {
      if (header.frameId !== marked.frameId) continue;
      if ((header.length ?? 0) > cssInspectLimits.sheetBytes ||
          readBytes + (header.length ?? 0) > cssInspectLimits.totalSheetBytes) {
        unreadSheets++;
        continue;
      }
      try {
        const sheet = await boundedCdpCommand(
          cdp.send("CSS.getStyleSheetText", { styleSheetId }),
          "CSS.getStyleSheetText",
        ) as { text: string };
        readBytes += sheet.text.length;
        const summary = await evaluateIn(cdp, marked.contextId,
          `(${sheetSummaryFunction})(${JSON.stringify(sheet.text)}, ${JSON.stringify(
            animationNames.filter((name) => !keyframes.some((item) => item.name === name)))}, ${JSON.stringify(cssInspectLimits)})`,
        ) as { scopes: typeof scopes; media: string[]; keyframes: typeof keyframes } | null | undefined;
        if (!summary) continue;
        for (const item of summary.scopes) if (scopes.length < cssInspectLimits.scopes) scopes.push(item);
        for (const item of summary.media) if (breakpoints.size < cssInspectLimits.media) breakpoints.add(item);
        for (const item of summary.keyframes) {
          if (keyframes.length < cssInspectLimits.keyframes && !keyframes.some((known) => known.name === item.name)) {
            keyframes.push(item);
          }
        }
      } catch (error) {
        if (isCdpCommandTimeout(error)) throw error;
        unreadSheets++;
      }
    }

    const result = {
      selector,
      ...(state ? { forcedState: state } : {}),
      ...(scope.info ? { frame: { id: scope.info.id, origin: scope.info.origin } } : {}),
      note: "Reference only. Write the Pack's own React and CSS from these facts; do not copy the source code.",
      elements,
      customProperties: { resolved, scopes },
      media: { matchingRules: [...mediaInUse].slice(0, cssInspectLimits.media), stylesheetBreakpoints: [...breakpoints] },
      keyframes,
      outline: prepared.outline as unknown as OutlineNode,
      ...(unreadSheets ? { stylesheetsNotRead: unreadSheets } : {}),
    };
    return boundedCssResult(redactToolJsonValue(result));
  } catch (error) {
    if (!isCdpCommandTimeout(error)) throw error;
    if (session) {
      await session.detach().catch(() => undefined);
      session = null;
    }
    const elements = await boundedOperation(
      target.evaluate(readComputedSubtree),
      fallbackReadTimeoutMs,
      "target.evaluate(readComputedSubtree)",
    ).catch(() => []);
    const resolved = Object.fromEntries(
      Object.entries(elements[0]?.computedStyle ?? {})
        .filter(([name]) => name.startsWith("--")),
    );
    return boundedCssResult(redactToolJsonValue({
      selector,
      ...(state ? { forcedState: state } : {}),
      ...(scope.info ? { frame: { id: scope.info.id, origin: scope.info.origin } } : {}),
      note: "Reference only. Stylesheet CSS rules were unavailable due to a browser protocol timeout. " +
        "Computed styles and the sanitized HTML outline are included; write the Pack's own React and CSS from these facts.",
      matchedRules: [],
      elements: elements.map((element) => ({
        ...element,
        matchedRules: [],
        rules: [],
      })),
      customProperties: { resolved, scopes: [] },
      media: { matchingRules: [], stylesheetBreakpoints: [] },
      keyframes: [],
      outline: prepared.outline as unknown as OutlineNode,
      stylesheetRulesUnavailable: true,
    }));
  } finally {
    if (session) {
      if (state && rootNodeId !== null) {
        await boundedCdpCommand(session.send("CSS.forcePseudoState", {
          nodeId: rootNodeId,
          forcedPseudoClasses: [],
        }), "CSS.forcePseudoState").catch(() => undefined);
      }
      await boundedOperation(session.detach(), cdpAttachTimeoutMs, "session.detach")
        .catch(() => undefined);
    }
    await boundedOperation(
      target.evaluate(cleanupSubtree),
      cleanupTimeoutMs,
      "target.evaluate(cleanupSubtree)",
    ).catch(() => undefined);
  }
}

/** Shortens the result in steps until it fits the agent's tool output limit. */
export function boundedCssResult(value: unknown, limit = cssInspectLimits.outputBytes): string {
  const copy = JSON.parse(JSON.stringify(value)) as Record<string, unknown> & {
    elements?: Array<{ rules: Array<{ declarations: Declaration[] }> }>;
    customProperties?: { resolved: Record<string, string>; scopes: Array<{ declarations: Record<string, string> }> };
    outline?: unknown;
    keyframes?: unknown[];
  };
  const fits = () => Buffer.byteLength(JSON.stringify(copy)) <= limit;
  if (fits()) return JSON.stringify(copy);
  copy.truncated = true;
  copy.hint = "The result was shortened. Narrow the selector to one control, or ask for one state at a time.";
  const steps: Array<() => void> = [
    () => { delete copy.outline; },
    () => {
      for (const element of copy.elements ?? []) {
        for (const rule of element.rules) rule.declarations = rule.declarations.filter((item) => item.wins);
      }
    },
    () => {
      if (copy.customProperties) {
        copy.customProperties.scopes = copy.customProperties.scopes.slice(0, 2);
        copy.customProperties.resolved = Object.fromEntries(Object.entries(copy.customProperties.resolved).slice(0, 20));
      }
    },
    () => {
      if (copy.elements) copy.elements = copy.elements.slice(0, Math.max(1, Math.ceil(copy.elements.length / 2)));
    },
    () => {
      if (copy.elements) copy.elements = copy.elements.slice(0, 1);
      if (copy.keyframes) copy.keyframes = copy.keyframes.slice(0, 1);
    },
    () => {
      for (const element of copy.elements ?? []) element.rules = element.rules.slice(-4);
      if (copy.customProperties) copy.customProperties.scopes = [];
    },
  ];
  for (const step of steps) {
    step();
    if (fits()) return JSON.stringify(copy);
  }
  return JSON.stringify({
    selector: copy.selector,
    truncated: true,
    hint: copy.hint,
  });
}
