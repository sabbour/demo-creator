import { Resvg } from "@resvg/resvg-js";
import { lstat, open, readFile } from "node:fs/promises";
import path from "node:path";
import type { ReferenceKind } from "../shared/model.js";
import { assertImageDimensions } from "./raster-image.js";

const imageExtensions = new Set([".png", ".jpg", ".jpeg", ".webp", ".svg"]);
const videoExtensions = new Set([".mp4", ".webm"]);
const documentExtensions = new Set([".docx", ".md", ".markdown", ".txt"]);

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
  safeSvgRenderer(source);
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(prefix)) {
    throw new Error("The SVG asset prefix is invalid.");
  }
  const svg = new TextDecoder("utf-8", { fatal: true }).decode(source);
  const ids = [...svg.matchAll(/(?:^|\s)id=(["'])([^"']+)\1/gu)].map((match) => match[2]!);
  const idPattern = /^[A-Za-z0-9_][A-Za-z0-9_.:-]*$/u;
  if (new Set(ids).size !== ids.length || ids.some((id) => !idPattern.test(id))) {
    throw new Error("This SVG has invalid or duplicate IDs.");
  }
  const idMap = new Map(ids.map((id) => [id, `${prefix}-${id}`]));
  const rewrite = (id: string): string => {
    const mapped = idMap.get(id);
    if (!mapped) throw new Error(`This SVG refers to an unknown ID "${id}".`);
    return mapped;
  };
  for (const match of svg.matchAll(/url\(([^)]*)\)/giu)) {
    const reference = /^\s*(["']?)#([A-Za-z0-9_][A-Za-z0-9_.:-]*)\1\s*$/u.exec(match[1]!);
    if (!reference) throw new Error("This SVG has an unsupported URL reference.");
    rewrite(reference[2]!);
  }
  const transformed = svg
    .replace(/(\s)id=(["'])([^"']+)\2/gu,
      (_match, whitespace: string, quote: string, id: string) =>
        `${whitespace}id=${quote}${rewrite(id)}${quote}`)
    .replace(/url\((\s*)(["']?)#([A-Za-z0-9_][A-Za-z0-9_.:-]*)\2(\s*)\)/gu,
      (_match, before: string, quote: string, id: string, after: string) =>
        `url(${before}${quote}#${rewrite(id)}${quote}${after})`)
    .replace(/\b((?:[\w.-]+:)?href)=(["'])#([^"']+)\2/gu,
      (_match, attribute: string, quote: string, id: string) => `${attribute}=${quote}#${rewrite(id)}${quote}`);
  const result = Buffer.from(transformed, "utf8");
  safeSvgRenderer(result);
  return result;
}

export function safeSvgRenderer(source: Buffer, targetWidth?: number): Resvg {
  const svg = source.toString("utf8");
  if (
    svg.includes("\0") ||
    /<!DOCTYPE|<!ENTITY|<\s*(?:[\w.-]+:)?(?:script|foreignObject|iframe|object|embed|audio|video)\b/i.test(svg) ||
    /\son[a-z][\w:.-]*\s*=/i.test(svg) ||
    /@import\b/i.test(svg) ||
    /(?:[\w.-]+:)?href\s*=\s*(['"])\s*(?!#)/i.test(svg) ||
    /url\(\s*(['"]?)(?!#)/i.test(svg) ||
    !/<svg(?:\s|>)/i.test(svg)
  ) {
    throw new Error("This SVG has active or external content and cannot be previewed safely.");
  }

  try {
    const rendererOptions = { font: { loadSystemFonts: false } };
    const renderer = new Resvg(svg, rendererOptions);
    assertImageDimensions(Math.ceil(renderer.width), Math.ceil(renderer.height));
    if (!targetWidth) return renderer;
    const scale = targetWidth / renderer.width;
    assertImageDimensions(targetWidth, Math.ceil(renderer.height * scale));
    return new Resvg(svg, {
      ...rendererOptions,
      fitTo: { mode: "width", value: targetWidth },
    });
  } catch {
    throw new Error("This SVG could not be rendered safely.");
  }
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
