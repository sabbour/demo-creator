import { Resvg } from "@resvg/resvg-js";
import { lstat, open, readFile } from "node:fs/promises";
import path from "node:path";
import type { ReferenceKind } from "../shared/model.js";

const imageExtensions = new Set([".png", ".jpg", ".jpeg", ".webp", ".svg"]);
const videoExtensions = new Set([".mp4", ".webm"]);

export async function assertMediaFile(filePath: string, kind: ReferenceKind): Promise<void> {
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

export function renderSafeSvg(source: Buffer): Buffer {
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
    return Buffer.from(new Resvg(svg, { font: { loadSystemFonts: false } }).render().asPng());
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
