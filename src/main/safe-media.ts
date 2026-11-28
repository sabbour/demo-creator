import { Resvg } from "@resvg/resvg-js";
import { DOMParser } from "@xmldom/xmldom";
import { lstat, open, readFile } from "node:fs/promises";
import path from "node:path";
import type { ReferenceKind } from "../shared/model.js";
import { assertImageDimensions } from "./raster-image.js";

const imageExtensions = new Set([".png", ".jpg", ".jpeg", ".webp", ".svg"]);
const videoExtensions = new Set([".mp4", ".webm"]);
const documentExtensions = new Set([".docx", ".md", ".markdown", ".txt"]);
const svgNamespace = "http://www.w3.org/2000/svg";
const xlinkNamespace = "http://www.w3.org/1999/xlink";
const xhtmlNamespace = "http://www.w3.org/1999/xhtml";
const svgFragmentPattern = /^#[^\r\n\t"'<>\\`\u0000-\u001f\u007f]+$/u;
const activeOrExternalSvgMessage = "This SVG has active or external content and cannot be previewed safely.";
const definitionSvgElements = new Set([
  "linearGradient", "radialGradient", "pattern", "clipPath", "mask", "filter", "marker",
]);
const idRefListAttributes = new Set(["aria-labelledby", "aria-describedby"]);

const disallowedSvgElements = new Set([
  "script", "foreignobject", "iframe", "object", "embed", "audio", "video",
  "animate", "animatemotion", "animatetransform", "animatecolor", "set",
  "discard", "mpath", "style", "handler", "listener", "link", "meta",
  "base", "canvas", "portal",
]);

const safeSvgElements = new Set([
  "svg", "g", "defs", "symbol", "use", "switch", "title", "desc",
  "path", "rect", "circle", "ellipse", "line", "polyline", "polygon",
  "linearGradient", "radialGradient", "stop", "pattern", "clipPath", "mask", "marker",
  "text", "tspan", "textPath",
  "filter", "feBlend", "feColorMatrix", "feComponentTransfer", "feComposite",
  "feConvolveMatrix", "feDiffuseLighting", "feDisplacementMap", "feDistantLight",
  "feDropShadow", "feFlood", "feFuncA", "feFuncB", "feFuncG", "feFuncR",
  "feGaussianBlur", "feImage", "feMerge", "feMergeNode", "feMorphology",
  "feOffset", "fePointLight", "feSpecularLighting", "feSpotLight", "feTile",
  "feTurbulence", "image",
]);

const safeSvgAttributes = new Set([
  "id", "class", "tabindex", "lang", "xml:space", "version", "baseProfile",
  "viewBox", "preserveAspectRatio", "x", "y", "x1", "y1", "x2", "y2",
  "cx", "cy", "r", "rx", "ry", "fx", "fy", "fr", "width", "height",
  "d", "points", "pathLength", "dx", "dy", "rotate", "textLength",
  "lengthAdjust", "startOffset", "method", "spacing",
  "transform", "gradientTransform", "patternTransform", "transform-origin",
  "gradientUnits", "patternUnits", "patternContentUnits", "clipPathUnits",
  "maskUnits", "maskContentUnits", "filterUnits", "primitiveUnits", "spreadMethod",
  "offset", "stop-color", "stop-opacity",
  "href", "xlink:href", "style",
  "fill", "fill-opacity", "fill-rule",
  "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin",
  "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset", "stroke-opacity",
  "opacity", "color", "color-interpolation", "color-interpolation-filters", "color-rendering",
  "display", "visibility", "overflow", "clip", "clip-path", "clip-rule",
  "mask", "mask-type", "filter", "mix-blend-mode", "isolation",
  "marker-start", "marker-mid", "marker-end", "markerWidth", "markerHeight",
  "markerUnits", "refX", "refY", "orient",
  "paint-order", "shape-rendering", "image-rendering", "text-rendering", "vector-effect",
  "font-family", "font-size", "font-size-adjust", "font-stretch",
  "font-style", "font-variant", "font-weight",
  "letter-spacing", "word-spacing", "text-anchor", "text-decoration",
  "dominant-baseline", "alignment-baseline", "baseline-shift", "direction",
  "unicode-bidi", "writing-mode",
  "in", "in2", "result", "mode", "type", "values", "tableValues",
  "slope", "intercept", "amplitude", "exponent", "operator",
  "k1", "k2", "k3", "k4", "order", "kernelMatrix", "divisor", "bias",
  "targetX", "targetY", "edgeMode", "kernelUnitLength", "preserveAlpha",
  "surfaceScale", "specularConstant", "specularExponent", "diffuseConstant",
  "azimuth", "elevation", "pointsAtX", "pointsAtY", "pointsAtZ", "limitingConeAngle",
  "stdDeviation", "radius", "baseFrequency", "numOctaves", "seed", "stitchTiles",
  "scale", "xChannelSelector", "yChannelSelector",
  "flood-color", "flood-opacity", "lighting-color",
  "role", "aria-hidden", "aria-label", "aria-labelledby", "aria-describedby", "focusable",
  "data-icon-id", "data-icon-name", "data-id",
]);

// CSS properties that a class rule in a <style> element may set. Each one is also an
// SVG presentation attribute, so the rule renders the same when it moves to a style attribute.
const safeSvgStyleProperties = new Set([
  "fill", "fill-opacity", "fill-rule",
  "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin",
  "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset", "stroke-opacity",
  "opacity", "color", "display", "visibility", "overflow",
  "clip-path", "clip-rule", "mask", "mask-type", "filter", "mix-blend-mode", "isolation",
  "marker-start", "marker-mid", "marker-end", "paint-order",
  "shape-rendering", "image-rendering", "text-rendering", "vector-effect",
  "stop-color", "stop-opacity", "flood-color", "flood-opacity", "lighting-color",
  "font-family", "font-size", "font-style", "font-variant", "font-weight", "font-stretch",
  "letter-spacing", "word-spacing", "text-anchor", "text-decoration",
  "dominant-baseline", "alignment-baseline", "baseline-shift",
]);
const unsafeStyleValuePattern =
  /\\|\/\*|\bimport\b|@import|expression|behavior|-moz-binding|javascript:|vbscript:|data:|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/iu;
const classSelectorPattern = /^\.([A-Za-z_-][A-Za-z0-9_-]*)$/u;

interface SvgClassRule {
  className: string;
  declarations: string[];
}

export class UnsafeSvgContentError extends Error {
  constructor(message = activeOrExternalSvgMessage) {
    super(message);
    this.name = "UnsafeSvgContentError";
  }
}

export async function assertDocumentFile(filePath: string): Promise<void> {
  const info = await lstat(filePath);
  if (!info.isFile() || info.isSymbolicLink() || !documentExtensions.has(path.extname(filePath).toLowerCase())) {
    throw new Error("Documents must be regular DOCX, Markdown, or text files, not links.");
  }
  if (path.extname(filePath).toLowerCase() !== ".docx") {
    decodeResourceText(await readFile(filePath));
  }
}

export function decodeResourceText(bytes: Buffer): string {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (text.includes("\0")) {
      throw new Error("Binary text");
    }
    return text;
  } catch {
    throw new Error("Text and Markdown resources must use UTF-8 without null bytes.");
  }
}

export async function readDocument(filePath: string): Promise<{ bytes: Buffer; mimeType: string }> {
  await assertDocumentFile(filePath);
  return {
    bytes: await readFile(filePath),
    mimeType: path.extname(filePath).toLowerCase() === ".docx"
      ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      : path.extname(filePath).toLowerCase() === ".txt" ? "text/plain" : "text/markdown"
  };
}

export async function assertMediaFile(filePath: string, kind: ReferenceKind): Promise<void> {
  if (kind !== "screenshot" && kind !== "walkthroughVideo") {
    throw new Error("Choose an image or video for media validation.");
  }
  const fileInfo = await lstat(filePath);
  if (!fileInfo.isFile() || fileInfo.isSymbolicLink()) {
    throw new Error("Reference media must be a regular file, not a link.");
  }
  const extension = path.extname(filePath).toLowerCase();
  const allowed = kind === "screenshot" ? imageExtensions : videoExtensions;
  if (!allowed.has(extension)) {
    throw new Error(`The selected file type does not match ${kind}.`);
  }

  const file = await open(filePath, "r");
  try {
    const header = Buffer.alloc(32);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    const bytes = header.subarray(0, bytesRead);
    const valid = extension === ".png"
      ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : extension === ".jpg" || extension === ".jpeg"
        ? bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
        : extension === ".webp"
          ? bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" &&
            bytes.toString("ascii", 8, 12) === "WEBP"
          : extension === ".mp4"
            ? bytes.length >= 12 && bytes.toString("ascii", 4, 8) === "ftyp"
            : extension === ".webm"
              ? bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
              : extension === ".svg"
                ? await looksLikeSvg(filePath)
                : false;
    if (!valid) {
      throw new Error(`The file contents do not match ${extension}.`);
    }
  } finally {
    await file.close();
  }
}

export function renderSafeSvg(source: Buffer, displaySize?: number, pixelRatio = 1): Buffer {
  const targetWidth = displaySize === undefined
    ? undefined
    : Math.max(1, Math.ceil(displaySize * Math.max(pixelRatio, 2)));
  return Buffer.from(safeSvgRenderer(source, targetWidth).render().asPng());
}

export function transformSafeSvgIds(source: Buffer, prefix: string): Buffer {
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(prefix)) {
    throw new Error("The SVG asset prefix is invalid.");
  }
  const transformed = sanitizeSafeSvg(source, prefix);
  const result = Buffer.from(transformed, "utf8");
  safeSvgRenderer(result);
  return result;
}

export function safeSvgRenderer(source: Buffer, targetWidth?: number): Resvg {
  const sanitizedSvg = sanitizeSafeSvg(source);
  try {
    const rendererOptions = { font: { loadSystemFonts: false } };
    const renderer = new Resvg(sanitizedSvg, rendererOptions);
    assertImageDimensions(Math.ceil(renderer.width), Math.ceil(renderer.height));
    if (!targetWidth) return renderer;
    const scale = targetWidth / renderer.width;
    assertImageDimensions(targetWidth, Math.ceil(renderer.height * scale));
    return new Resvg(sanitizedSvg, {
      ...rendererOptions,
      fitTo: { mode: "width", value: targetWidth },
    });
  } catch {
    throw new Error("This SVG could not be rendered safely.");
  }
}

interface SvgIdRewriteContext {
  firstIdMap: Map<string, string>;
  defIdMap: Map<string, string>;
  elementNewId: Map<Element, string>;
}

function buildSvgIdRewriteContext(root: Element, prefix: string): SvgIdRewriteContext {
  const firstIdMap = new Map<string, string>();
  const defIdMap = new Map<string, string>();
  const elementNewId = new Map<Element, string>();
  const assignedIds = new Set<string>();

  const visit = (element: Element) => {
    const localName = element.localName || element.nodeName;
    const isAllowedElement = (!element.namespaceURI || element.namespaceURI === svgNamespace) &&
      safeSvgElements.has(localName);
    if (isAllowedElement) {
      const rawId = element.getAttribute("id");
      if (rawId !== null) {
        const sanitizedBase = rawId.trim()
          .replace(/[^A-Za-z0-9_.:-]+/gu, "_")
          .replace(/^[^A-Za-z0-9_]+/u, "") || "el";
        let candidate = `${prefix}-${sanitizedBase}`;
        let suffix = 2;
        while (assignedIds.has(candidate)) {
          candidate = `${prefix}-${sanitizedBase}-${suffix++}`;
        }
        assignedIds.add(candidate);
        elementNewId.set(element, candidate);
        if (!firstIdMap.has(rawId)) {
          firstIdMap.set(rawId, candidate);
        }
        if (definitionSvgElements.has(localName)) {
          defIdMap.set(rawId, candidate);
        }
      }
    }
    for (let child = element.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 1) {
        visit(child as Element);
      }
    }
  };
  visit(root);
  return { firstIdMap, defIdMap, elementNewId };
}

function sanitizeSafeSvg(source: Buffer, idPrefix?: string): string {
  let rawText: string;
  try {
    rawText = new TextDecoder("utf-8", { fatal: true }).decode(source);
  } catch {
    throw new Error("This SVG could not be rendered safely.");
  }
  if (rawText.includes("\0")) {
    throw new UnsafeSvgContentError();
  }
  const svg = rawText.replace(/^\uFEFF/u, "");
  const parseErrors: Array<{ level: string; message: string }> = [];
  const doc = new DOMParser({
    errorHandler: (level, message) => {
      parseErrors.push({ level, message: String(message) });
    },
  }).parseFromString(svg, "image/svg+xml");

  if (doc.doctype) {
    throw new UnsafeSvgContentError();
  }
  for (let child = doc.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 10 || child.nodeType === 5 || child.nodeType === 6 || child.nodeType === 12) {
      throw new UnsafeSvgContentError();
    }
    if (child.nodeType === 7 && child.nodeName.toLowerCase() !== "xml") {
      throw new UnsafeSvgContentError();
    }
  }
  if (parseErrors.some((entry) => /entity not found|doctype/iu.test(entry.message))) {
    throw new UnsafeSvgContentError();
  }
  if (parseErrors.some((entry) => entry.level === "error" || entry.level === "fatalError")) {
    throw new Error("This SVG could not be rendered safely.");
  }
  const root = doc.documentElement;
  if (!root || root.localName !== "svg" ||
      (root.namespaceURI && root.namespaceURI !== svgNamespace)) {
    throw new Error("This SVG could not be rendered safely.");
  }

  const rewriteContext = idPrefix !== undefined ? buildSvgIdRewriteContext(root, idPrefix) : undefined;
  const classRules = readSvgStyleRules(root);
  let usesXlink = false;
  const serializedRoot = serializeSafeSvgElement(root, true, () => {
    usesXlink = true;
  }, rewriteContext, classRules);
  if (!serializedRoot) {
    throw new Error("This SVG could not be rendered safely.");
  }
  if (usesXlink && !serializedRoot.includes(`xmlns:xlink="${xlinkNamespace}"`)) {
    return serializedRoot.replace(/^<svg\b/u, `<svg xmlns:xlink="${xlinkNamespace}"`);
  }
  return serializedRoot;
}

function readSvgStyleRules(root: Element): SvgClassRule[] {
  const rules: SvgClassRule[] = [];
  const visit = (element: Element) => {
    const localName = element.localName || element.nodeName;
    if (localName.toLowerCase() === "style" &&
        (!element.namespaceURI || element.namespaceURI === svgNamespace)) {
      rules.push(...parseSvgStyleElement(element));
    }
    for (let child = element.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 1) visit(child as Element);
    }
  };
  visit(root);
  return rules;
}

/**
 * Accepts only plain class rules, such as `.st1 { fill: #4285f4; }`, that set presentation
 * properties. At-rules, other selectors, escapes, and external URLs make the SVG unsafe.
 */
function parseSvgStyleElement(element: Element): SvgClassRule[] {
  for (let index = 0; index < element.attributes.length; index++) {
    const attr = element.attributes.item(index);
    if (!attr) continue;
    const name = attr.name.toLowerCase();
    if (name === "type" && attr.value.trim().toLowerCase() === "text/css") continue;
    if (name === "id" || name === "xml:space") continue;
    throw new UnsafeSvgContentError();
  }
  let css = "";
  for (let child = element.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 3 || child.nodeType === 4) {
      css += child.nodeValue ?? "";
    } else if (child.nodeType !== 8) {
      throw new UnsafeSvgContentError();
    }
  }
  css = css.replace(/\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\//gu, " ");
  if (/[@\\<>]|\/\*|\*\/|!\s*important/iu.test(css)) {
    throw new UnsafeSvgContentError();
  }
  const rules: SvgClassRule[] = [];
  const rulePattern = /\s*([^{}]+?)\s*\{([^{}]*)\}\s*/uy;
  let offset = 0;
  while (offset < css.length) {
    if (!css.slice(offset).trim()) break;
    rulePattern.lastIndex = offset;
    const match = rulePattern.exec(css);
    if (!match) throw new UnsafeSvgContentError();
    offset = rulePattern.lastIndex;
    const classNames = match[1]!.split(",").map((selector) => {
      const className = classSelectorPattern.exec(selector.trim())?.[1];
      if (!className) throw new UnsafeSvgContentError();
      return className;
    });
    const declarations: string[] = [];
    for (const part of match[2]!.split(";")) {
      if (!part.trim()) continue;
      const colon = part.indexOf(":");
      if (colon <= 0) throw new UnsafeSvgContentError();
      const property = part.slice(0, colon).trim().toLowerCase();
      const value = part.slice(colon + 1).trim();
      if (!value || unsafeStyleValuePattern.test(value)) throw new UnsafeSvgContentError();
      validateSafeUrlReferences(value);
      // A property that is not a presentation property cannot change how the icon renders here.
      if (safeSvgStyleProperties.has(property)) declarations.push(`${property}:${value}`);
    }
    for (const className of classNames) rules.push({ className, declarations });
  }
  return rules;
}

/** Returns the class rule declarations for `element` in CSS cascade order, or null when none match. */
function classStyleFor(element: Element, rules: readonly SvgClassRule[]): string | null {
  if (!rules.length) return null;
  const classes = new Set((element.getAttribute("class") ?? "").trim().split(/\s+/u).filter(Boolean));
  if (!classes.size) return null;
  const declarations = rules
    .filter((rule) => classes.has(rule.className))
    .flatMap((rule) => rule.declarations);
  return declarations.length ? declarations.join(";") : null;
}

function validateSafeUrlReferences(value: string): void {
  if (/url/iu.test(value) && /\\|\/\*/u.test(value)) {
    throw new UnsafeSvgContentError();
  }
  const urlOpenMatches = value.match(/url\s*\(/giu);
  if (!urlOpenMatches) return;
  const closedUrlMatches = [...value.matchAll(/url\(([^)]*)\)/giu)];
  if (closedUrlMatches.length !== urlOpenMatches.length) {
    throw new UnsafeSvgContentError();
  }
  for (const match of closedUrlMatches) {
    const inner = /^\s*(["']?)(.*?)\1\s*$/u.exec(match[1] ?? "");
    if (!inner || !svgFragmentPattern.test(inner[2]!.trim())) {
      throw new UnsafeSvgContentError();
    }
  }
}

function rewriteUrlReferences(
  value: string,
  rewriteContext: SvgIdRewriteContext,
): string | null {
  let hadUrl = false;
  let allDropped = true;
  const rewritten = value.replace(/url\(\s*(["']?)#([^)"']+)\1\s*\)/giu, (_match, quote: string, rawId: string) => {
    hadUrl = true;
    const id = rawId.trim();
    const mapped = rewriteContext.defIdMap.get(id) ?? rewriteContext.firstIdMap.get(id);
    if (!mapped) return "";
    allDropped = false;
    return `url(${quote}#${mapped}${quote})`;
  });
  if (!hadUrl) return value;
  const normalized = rewritten.replace(/\s+/gu, " ").trim();
  if (!normalized || allDropped) {
    return normalized || null;
  }
  return normalized;
}

function rewriteStyleAttribute(
  value: string,
  rewriteContext: SvgIdRewriteContext,
): string | null {
  const kept: string[] = [];
  for (const part of value.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(":");
    if (colon <= 0) {
      kept.push(trimmed);
      continue;
    }
    const prop = trimmed.slice(0, colon).trim();
    const propValue = trimmed.slice(colon + 1).trim();
    if (/url\s*\(/iu.test(propValue)) {
      const updated = rewriteUrlReferences(propValue, rewriteContext);
      if (updated === null) continue;
      kept.push(`${prop}:${updated}`);
    } else {
      kept.push(`${prop}:${propValue}`);
    }
  }
  return kept.length ? kept.join(";") : null;
}

function serializeSafeSvgElement(
  element: Element,
  isRoot: boolean,
  onXlink: () => void,
  rewriteContext?: SvgIdRewriteContext,
  classRules: readonly SvgClassRule[] = [],
): string {
  const localName = element.localName || element.nodeName;
  if (localName.toLowerCase() === "style" && !isRoot &&
      (!element.namespaceURI || element.namespaceURI === svgNamespace)) {
    // readSvgStyleRules already checked this element; its rules move to style attributes.
    return "";
  }
  if (disallowedSvgElements.has(localName.toLowerCase()) ||
      element.namespaceURI === xhtmlNamespace) {
    throw new UnsafeSvgContentError();
  }

  const serializedAttrs: string[] = [];
  if (isRoot) {
    serializedAttrs.push(`xmlns="${svgNamespace}"`);
  }
  const classStyle = classStyleFor(element, classRules);
  let wroteStyle = false;
  const safeStyleValue = (raw: string): string | null => {
    if (unsafeStyleValuePattern.test(raw)) {
      throw new UnsafeSvgContentError();
    }
    validateSafeUrlReferences(raw);
    return rewriteContext ? rewriteStyleAttribute(raw, rewriteContext) : raw;
  };

  for (let index = 0; index < element.attributes.length; index++) {
    const attr = element.attributes.item(index);
    if (!attr) continue;
    const rawName = attr.name;
    const attrLocal = (attr.localName || rawName).toLowerCase();
    if (rawName === "xmlns") {
      if (attr.value === xhtmlNamespace) {
        throw new UnsafeSvgContentError();
      }
      continue;
    }
    if (rawName.startsWith("xmlns:")) {
      if (attr.value === xhtmlNamespace) {
        throw new UnsafeSvgContentError();
      }
      continue;
    }
    if (/^on[a-z]/iu.test(attrLocal) ||
        attrLocal === "src" || attrLocal === "data" ||
        attrLocal === "action" || attrLocal === "formaction" || attrLocal === "poster") {
      throw new UnsafeSvgContentError();
    }

    let canonicalName = rawName;
    let value: string | null = attr.value;
    if (attrLocal === "href") {
      if (attr.namespaceURI && attr.namespaceURI !== xlinkNamespace) {
        throw new UnsafeSvgContentError();
      }
      const trimmed = value.trim();
      if (!svgFragmentPattern.test(trimmed)) {
        throw new UnsafeSvgContentError();
      }
      const targetId = trimmed.slice(1);
      if (rewriteContext) {
        const mapped = definitionSvgElements.has(localName)
          ? rewriteContext.defIdMap.get(targetId) ?? rewriteContext.firstIdMap.get(targetId)
          : rewriteContext.firstIdMap.get(targetId);
        if (!mapped) {
          value = null;
        } else {
          value = `#${mapped}`;
        }
      } else {
        value = trimmed;
      }
      if (value !== null) {
        if (attr.prefix === "xlink" || attr.namespaceURI === xlinkNamespace) {
          canonicalName = "xlink:href";
          onXlink();
        } else {
          canonicalName = "href";
        }
      }
    } else if (attrLocal === "style") {
      // Inline declarations follow the class declarations so that they win, as in CSS.
      value = safeStyleValue(classStyle ? `${classStyle};${value}` : value);
      canonicalName = "style";
      wroteStyle = true;
    } else {
      validateSafeUrlReferences(value);
      if (rewriteContext) {
        if (canonicalName === "id") {
          value = rewriteContext.elementNewId.get(element) ?? value;
        } else if (idRefListAttributes.has(canonicalName)) {
          const mappedTokens = value.trim().split(/\s+/u)
            .map((token) => rewriteContext.firstIdMap.get(token))
            .filter((token): token is string => Boolean(token));
          value = mappedTokens.length ? mappedTokens.join(" ") : null;
        } else if (/url\s*\(/iu.test(value)) {
          value = rewriteUrlReferences(value, rewriteContext);
        }
      }
    }

    if (value !== null && safeSvgAttributes.has(canonicalName)) {
      serializedAttrs.push(`${canonicalName}="${escapeXmlAttribute(value)}"`);
    }
  }
  if (classStyle && !wroteStyle) {
    const value = safeStyleValue(classStyle);
    if (value !== null) serializedAttrs.push(`style="${escapeXmlAttribute(value)}"`);
  }

  const children: string[] = [];
  for (let child = element.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 1) {
      const serializedChild = serializeSafeSvgElement(
        child as Element, false, onXlink, rewriteContext, classRules);
      if (serializedChild) children.push(serializedChild);
    } else if (child.nodeType === 3 || child.nodeType === 4) {
      const text = child.nodeValue ?? "";
      if (text) children.push(escapeXmlText(text));
    } else if (child.nodeType === 5 || child.nodeType === 7) {
      throw new UnsafeSvgContentError();
    }
    // Comments (nodeType === 8) are dropped.
  }

  const isAllowedElement = (!element.namespaceURI || element.namespaceURI === svgNamespace) &&
    safeSvgElements.has(localName);
  if (!isAllowedElement) {
    return "";
  }
  const attrText = serializedAttrs.length ? ` ${serializedAttrs.join(" ")}` : "";
  return children.length
    ? `<${localName}${attrText}>${children.join("")}</${localName}>`
    : `<${localName}${attrText}/>`;
}

function escapeXmlAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function escapeXmlText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export async function readMedia(filePath: string, kind: ReferenceKind): Promise<{
  mimeType: string;
  bytes: Buffer;
}> {
  await assertMediaFile(filePath, kind);
  const extension = path.extname(filePath).toLowerCase();
  const bytes = await readFile(filePath);
  if (extension === ".svg") {
    return { mimeType: "image/png", bytes: renderSafeSvg(bytes) };
  }

  const mimeType = extension === ".png"
    ? "image/png"
    : extension === ".jpg" || extension === ".jpeg"
      ? "image/jpeg"
      : extension === ".webp"
        ? "image/webp"
        : extension === ".mp4"
          ? "video/mp4"
          : "video/webm";
  return { mimeType, bytes };
}

async function looksLikeSvg(filePath: string): Promise<boolean> {
  const text = (await readFile(filePath)).subarray(0, 4096).toString("utf8");
  return /^\uFEFF?\s*(?:<\?xml[\s\S]*?\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg(?:\s|>)/i.test(text);
}
