import { createHash } from "node:crypto";
import path from "node:path";
import { referenceLinkMetadataSchema, type ReferenceLinkMetadata, type RetainedThumbnail } from "../shared/reference-preview.js";
import { intakeResources } from "./resource-intake.js";
import { classifyReferenceUrl, isSignInRequiredUrl, publicOembedUrl } from "./reference-links.js";
import { SafeLinkFetcher, SignInRequiredError, linkFetchLimits, type LinkFetchOptions } from "./safe-link-fetch.js";
import { rasterDimensions } from "./raster-image.js";

interface PageMetadata {
  title?: string;
  description?: string;
  siteName?: string;
  thumbnailUrl?: string;
  durationSeconds?: number;
}

export class LinkMetadataService {
  constructor(private readonly fetcher = new SafeLinkFetcher()) {}

  async resolve(sourceUrl: string, projectDirectory: string, options: Pick<LinkFetchOptions, "allowHttp" | "signal"> = {}): Promise<ReferenceLinkMetadata> {
    const classified = classifyReferenceUrl(sourceUrl);
    const base: ReferenceLinkMetadata = {
      schemaVersion: 1, sourceUrl, ...classified, status: "metadata-only",
      treatment: ["video", "youtube", "vimeo", "loom", "microsoft-stream"].includes(classified.kind)
        ? "metadata-and-thumbnail" : classified.kind === "figma" ? "sign-in-later" : "text-only"
    };
    const budget = { remainingMs: linkFetchLimits.milliseconds };
    try {
      const requestOptions = { ...options, budget };
      if (isSignInRequiredUrl(sourceUrl)) throw new SignInRequiredError();
      let metadata: PageMetadata = {};
      const oembed = publicOembedUrl(sourceUrl);
      if (oembed) {
        const response = await this.fetcher.fetch(oembed, { ...requestOptions, mode: "json" });
        if (response.status < 200 || response.status >= 300 || response.contentType !== "application/json") {
          if (classified.kind === "figma" || [401, 403].includes(response.status)) throw new SignInRequiredError();
          throw new Error("This service did not return public preview metadata.");
        }
        metadata = parseOembedMetadata(JSON.parse(response.bytes.toString("utf8")), sourceUrl);
      } else {
        const headersOnly = ["video", "pdf"].includes(classified.kind) || /\.(?:docx?|xlsx?|pptx?)$/i.test(new URL(sourceUrl).pathname);
        const response = await this.fetcher.fetch(sourceUrl, { ...requestOptions, mode: headersOnly ? "headers" : "page" });
        base.resolvedUrl = response.url;
        if ([401, 403].includes(response.status)) throw new SignInRequiredError();
        if (response.status < 200 || response.status >= 300) throw new Error(`The preview server returned HTTP ${response.status}.`);
        if (["image/png", "image/jpeg", "image/webp"].includes(response.contentType)) {
          const thumbnail = await retainImage(projectDirectory, response.bytes, response.contentType, options.signal);
          return referenceLinkMetadataSchema.parse({ ...base, kind: "image", treatment: "retained-image", status: "ready",
            thumbnail, title: filenameTitle(sourceUrl),
            notice: "The linked image was retained locally. No model request was sent." });
        }
        if (response.contentType.startsWith("video/")) {
          base.kind = "video";
          base.treatment = "metadata-and-thumbnail";
        } else if (response.contentType === "text/html") {
          metadata = parseHtmlMetadata(response.bytes.toString("utf8"), response.url);
        } else if (!headersOnly) throw new Error("This content type has no supported public preview.");
      }
      const { thumbnailUrl, ...fields } = metadata;
      let thumbnail: RetainedThumbnail | undefined;
      let thumbnailNotice = "";
      if (thumbnailUrl) {
        try {
          const response = await this.fetcher.fetch(thumbnailUrl, { ...requestOptions, mode: "image", maxBytes: linkFetchLimits.thumbnailBytes });
          if (response.status < 200 || response.status >= 300) throw new Error("The preview image is unavailable.");
          thumbnail = await retainImage(projectDirectory, response.bytes, response.contentType, options.signal);
        } catch { thumbnailNotice = " The preview image was unavailable or failed its safety checks."; }
      }
      return referenceLinkMetadataSchema.parse({ ...base, ...fields,
        title: fields.title || filenameTitle(sourceUrl), status: "ready",
        ...(thumbnail ? { thumbnail } : {}),
        notice: `Public link metadata was fetched without sign-in. No video was downloaded or sent to a model.${thumbnailNotice}` });
    } catch (error) {
      if (error instanceof SignInRequiredError) return referenceLinkMetadataSchema.parse({
        ...base, status: "sign-in-needed", treatment: "sign-in-later",
        notice: "Needs sign-in to read. Authenticated reading is not available in this app yet."
      });
      return referenceLinkMetadataSchema.parse({ ...base, status: "not-fetched", treatment: "link-only",
        notice: `The link was retained without a preview. ${error instanceof Error ? error.message : "The preview is unavailable."}`.slice(0, 1000) });
    }
  }
}

async function retainImage(directory: string, bytes: Buffer, mimeType: string, signal?: AbortSignal): Promise<RetainedThumbnail> {
  signal?.throwIfAborted();
  if (!["image/png", "image/jpeg", "image/webp"].includes(mimeType) || bytes.length > linkFetchLimits.imageBytes) {
    throw new Error("Preview images must be bounded PNG, JPEG, or WebP files.");
  }
  if (rasterDimensions(bytes).mimeType !== mimeType) throw new Error("The preview image type does not match its bytes.");
  const result = await intakeResources(directory, [{ type: "image", bytes, mimeType: mimeType as "image/png" | "image/jpeg" | "image/webp" }]);
  const image = result.successes[0];
  if (!image) throw new Error(result.failures[0]?.message ?? "The preview image failed validation.");
  return { uri: image.uri, mimeType: mimeType as RetainedThumbnail["mimeType"], byteLength: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex") };
}

export function parseHtmlMetadata(html: string, baseUrl: string): PageMetadata {
  // Metadata is inert text. Never execute scripts or accept an oEmbed HTML fragment.
  const inert = removeActiveBlocks(html);
  const end = inert.toLowerCase().indexOf("</head>");
  const head = inert.slice(0, end < 0 ? inert.length : end + 7);
  const fields = new Map<string, string>();
  const tokens = /<(meta|title)\b/gi;
  let titleText: string | undefined;
  for (let tag = tokens.exec(head); tag; tag = tokens.exec(head)) {
    let stop = tokens.lastIndex, quote = "";
    for (; stop < Math.min(head.length, tokens.lastIndex + 8192); stop++) {
      const character = head[stop]!;
      if (quote) { if (character === quote) quote = ""; }
      else if (character === '"' || character === "'") quote = character;
      else if (character === ">") break;
    }
    const start = tokens.lastIndex;
    tokens.lastIndex = stop + 1;
    if (head[stop] !== ">") continue;
    if (tag[1]!.toLowerCase() === "title") {
      if (titleText === undefined) {
        const close = head.toLowerCase().indexOf("</title", stop + 1);
        titleText = head.slice(stop + 1, close < 0 ? stop + 1 : Math.min(close, stop + 8192));
      }
      continue;
    }
    const attributes = parseAttributes(head.slice(start, stop));
    const key = attributes.get("property") ?? attributes.get("name");
    if (key && attributes.has("content") && !fields.has(key.toLowerCase())) fields.set(key.toLowerCase(), attributes.get("content")!);
  }
  const title = cleanText(fields.get("og:title") ?? fields.get("twitter:title") ?? titleText, 512);
  const description = cleanText(fields.get("og:description") ?? fields.get("twitter:description") ?? fields.get("description"), 4000);
  const siteName = cleanText(fields.get("og:site_name") ?? fields.get("twitter:site"), 128);
  const thumbnailUrl = resolvedHttpUrl(fields.get("og:image:secure_url") ?? fields.get("og:image") ?? fields.get("twitter:image"), baseUrl);
  const durationSeconds = boundedDuration(fields.get("video:duration") ?? fields.get("og:video:duration"));
  return { ...(title ? { title } : {}), ...(description ? { description } : {}), ...(siteName ? { siteName } : {}),
    ...(thumbnailUrl ? { thumbnailUrl } : {}), ...(durationSeconds !== undefined ? { durationSeconds } : {}) };
}

export function parseOembedMetadata(value: unknown, baseUrl: string): PageMetadata {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The oEmbed metadata is not valid.");
  const object = value as Record<string, unknown>;
  const title = cleanText(object.title, 512), description = cleanText(object.description, 4000);
  const siteName = cleanText(object.provider_name, 128);
  const thumbnailUrl = resolvedHttpUrl(object.thumbnail_url, baseUrl);
  const durationSeconds = boundedDuration(object.duration);
  return { ...(title ? { title } : {}), ...(description ? { description } : {}), ...(siteName ? { siteName } : {}),
    ...(thumbnailUrl ? { thumbnailUrl } : {}), ...(durationSeconds !== undefined ? { durationSeconds } : {}) };
}

function cleanText(value: unknown, maximum: number): string | undefined {
  if (typeof value !== "string") return undefined;
  let text = "", insideTag = false;
  for (const character of value.slice(0, 32768)) {
    if (character === "<") insideTag = true;
    else if (character === ">" && insideTag) insideTag = false;
    else if (!insideTag) text += character;
  }
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|amp|quot|apos|lt|gt|nbsp);/gi, (whole, entity: string) => {
    if (entity.startsWith("#")) {
      const point = parseInt(entity.slice(entity[1]?.toLowerCase() === "x" ? 2 : 1), entity[1]?.toLowerCase() === "x" ? 16 : 10);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : "";
    }
    return ({ amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " } as Record<string, string>)[entity.toLowerCase()] ?? whole;
  }).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, maximum) || undefined;
}

function resolvedHttpUrl(value: unknown, base: string): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value.replaceAll("&amp;", "&"), base);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

function boundedDuration(value: unknown): number | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const duration = Number(value);
  return Number.isFinite(duration) && duration >= 0 && duration <= 1_209_600 ? duration : undefined;
}

function filenameTitle(value: string): string {
  const url = new URL(value);
  try { return decodeURIComponent(path.posix.basename(url.pathname)).slice(0, 512) || url.hostname; }
  catch { return url.hostname; }
}

function removeActiveBlocks(source: string): string {
  const lower = source.toLowerCase();
  const pattern = /<!--|<(script|style)\b/gi;
  const kept: string[] = [];
  let cursor = 0;
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    kept.push(source.slice(cursor, match.index));
    let close = match[1] ? lower.indexOf(`</${match[1].toLowerCase()}`, pattern.lastIndex) : lower.indexOf("-->", pattern.lastIndex);
    while (match[1] && close >= 0 && !/[\s>]/.test(lower[close + match[1].length + 2] ?? "")) {
      close = lower.indexOf(`</${match[1].toLowerCase()}`, close + 2);
    }
    if (close < 0) return kept.join("");
    const after = match[1] ? lower.indexOf(">", close) + 1 : close + 3;
    if (after <= 0) return kept.join("");
    cursor = pattern.lastIndex = after;
  }
  kept.push(source.slice(cursor));
  return kept.join("");
}

function parseAttributes(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (let index = 0; index < source.length;) {
    while (index < source.length && /[\s/]/.test(source[index]!)) index++;
    const start = index;
    while (index < source.length && !/[\s=/>]/.test(source[index]!)) index++;
    const name = source.slice(start, index).toLowerCase();
    while (index < source.length && /\s/.test(source[index]!)) index++;
    if (source[index] !== "=") { if (index === start) index++; continue; }
    index++;
    while (index < source.length && /\s/.test(source[index]!)) index++;
    const quote = source[index] === '"' || source[index] === "'" ? source[index++] : undefined;
    const valueStart = index;
    if (quote) { while (index < source.length && source[index] !== quote) index++; }
    else { while (index < source.length && !/[\s"'=<>`]/.test(source[index]!)) index++; }
    if (name && !attributes.has(name)) attributes.set(name, source.slice(valueStart, index));
    if (quote || index === valueStart) index++;
  }
  return attributes;
}
