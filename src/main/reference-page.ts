import { createHash } from "node:crypto";
import { deflateSync, inflateSync } from "node:zlib";

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const maximumPngBytes = 8 * 1024 * 1024;
const maximumTextBytes = 65_536;

export interface VisiblePageRead {
  text: string;
  title?: string;
  documentsEncountered?: number;
  omissions: Array<"cross-origin-frame" | "form-value" | "canvas">;
  pageRevision: number;
  viewport: { widthCss: number; heightCss: number; dpr: number };
}

export function sanitizePageText(value: string): string {
  if (typeof value !== "string") throw new Error("The page text is invalid.");
  const sanitized = value
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu, "[REDACTED]")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/giu, "[REDACTED]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/giu, "[REDACTED]")
    .replace(/\b(password|passwd|secret|client[_ -]?secret|access[_ -]?token|refresh[_ -]?token|api[_ -]?key)\s*[:=]\s*["']?[^,;\s"']+/giu, "$1=[REDACTED]")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/gu, "[REDACTED]");
  const bytes = Buffer.byteLength(sanitized, "utf8");
  if (bytes > maximumTextBytes) throw new Error("The visible page text exceeds the 65,536-byte limit.");
  return sanitized;
}

export function safePageSource(value: string): { origin: string; path: string } {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("The page source is unavailable.");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") ||
      !url.hostname || url.username || url.password) {
    throw new Error("Only an HTTP or HTTPS page without credentials can be supplied as a reference.");
  }
  const path = url.pathname.split("/").map((segment) => {
    if (!segment) return "";
    if (/[.@]/u.test(segment) ||
        /^[0-9a-f]{8}-[0-9a-f-]{27,}$/iu.test(segment) ||
        /^[A-Za-z0-9_-]{32,}$/u.test(segment) ||
        /(?:token|secret|key|password|credential)/iu.test(segment)) {
      return "[REDACTED]";
    }
    return segment.replace(/[\u0000-\u001f\u007f]/gu, "");
  }).join("/");
  return { origin: url.origin, path: path || "/" };
}

export function canonicalJson(value: unknown): string {
  const sort = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(sort);
    if (item && typeof item === "object") {
      return Object.fromEntries(Object.keys(item).sort().map((key) => [
        key,
        sort((item as Record<string, unknown>)[key])
      ]));
    }
    return item;
  };
  return JSON.stringify(sort(value));
}

export function sha256(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

export function readPngDimensions(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.byteLength < 24 || !Buffer.from(bytes.subarray(0, 8)).equals(pngSignature) ||
      Buffer.from(bytes.subarray(12, 16)).toString("ascii") !== "IHDR") {
    throw new Error("The browser returned an invalid PNG.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (width < 1 || height < 1 || width > 32_768 || height > 32_768) {
    throw new Error("The browser returned invalid PNG dimensions.");
  }
  return { width, height };
}

export function redactPng(
  input: Uint8Array,
  redactions: Array<{ x: number; y: number; width: number; height: number }>
): { data: Uint8Array; width: number; height: number } {
  const result = processPng(input, redactions);
  if (!result.data) throw new Error("The page image could not be redacted.");
  return { ...result, data: result.data };
}

export function validatePagePng(input: Uint8Array): { width: number; height: number } {
  return processPng(input, null);
}

function processPng(
  input: Uint8Array,
  redactions: Array<{ x: number; y: number; width: number; height: number }> | null
): { data?: Uint8Array; width: number; height: number } {
  if (input.byteLength > maximumPngBytes || input.byteLength < 33) {
    throw new Error("The page image exceeds the 8 MiB limit or is invalid.");
  }
  const bytes = Buffer.from(input);
  let compressedInput: Buffer | undefined;
  let inflated: Buffer | undefined;
  let decodedPixels: Buffer | undefined;
  let pixels: Buffer | undefined;
  let scanlines: Buffer | undefined;
  let compressedOutput: Buffer | undefined;
  let imageChunk: Buffer | undefined;
  let output: Buffer | undefined;
  let succeeded = false;
  try {
  if (!bytes.subarray(0, 8).equals(pngSignature)) throw new Error("The page image is not a PNG.");
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let ended = false;
  const idat: Buffer[] = [];
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    if (length > bytes.length - offset - 12) throw new Error("The page image is invalid.");
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    const expectedCrc = bytes.readUInt32BE(offset + 8 + length);
    if (crc32(bytes.subarray(offset + 4, offset + 8 + length)) !== expectedCrc) {
      throw new Error("The page image failed its integrity check.");
    }
    if (type === "IHDR") {
      if (length !== 13) throw new Error("The page image header is invalid.");
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8]!;
      colorType = data[9]!;
      interlace = data[12]!;
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      ended = true;
      break;
    }
    offset += length + 12;
  }
  const bytesPerPixel = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (!ended || width < 1 || height < 1 || width * height > 16_777_216 ||
      bitDepth !== 8 || bytesPerPixel === 0 || interlace !== 0 || !idat.length) {
    throw new Error("The page image format cannot be safely redacted.");
  }
  const rowBytes = width * bytesPerPixel;
  const rgbaRowBytes = width * 4;
  const expectedLength = height * (rowBytes + 1);
  compressedInput = Buffer.concat(idat);
  inflated = inflateSync(compressedInput, { maxOutputLength: expectedLength });
  if (inflated.length !== expectedLength) throw new Error("The page image data is invalid.");
  decodedPixels = Buffer.alloc(height * rowBytes);
  for (let y = 0; y < height; y++) {
    const filter = inflated[y * (rowBytes + 1)]!;
    const sourceStart = y * (rowBytes + 1) + 1;
    const rowStart = y * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const raw = inflated[sourceStart + x]!;
      const left = x >= bytesPerPixel ? decodedPixels[rowStart + x - bytesPerPixel]! : 0;
      const up = y > 0 ? decodedPixels[rowStart - rowBytes + x]! : 0;
      const upperLeft = y > 0 && x >= bytesPerPixel
        ? decodedPixels[rowStart - rowBytes + x - bytesPerPixel]! : 0;
      const predictor = filter === 0 ? 0
        : filter === 1 ? left
          : filter === 2 ? up
            : filter === 3 ? Math.floor((left + up) / 2)
              : filter === 4 ? paeth(left, up, upperLeft)
                : -1;
      if (predictor < 0) throw new Error("The page image uses an unsupported PNG filter.");
      decodedPixels[rowStart + x] = (raw + predictor) & 0xff;
    }
  }
  pixels = Buffer.alloc(height * rgbaRowBytes);
  if (colorType === 6) {
    decodedPixels.copy(pixels);
  } else {
    for (let source = 0, target = 0; source < decodedPixels.length; source += 3, target += 4) {
      pixels[target] = decodedPixels[source]!;
      pixels[target + 1] = decodedPixels[source + 1]!;
      pixels[target + 2] = decodedPixels[source + 2]!;
      pixels[target + 3] = 255;
    }
  }
  decodedPixels.fill(0);
  decodedPixels = undefined;
  if (redactions === null) {
    succeeded = true;
    return { width, height };
  }
  for (const rect of redactions) {
    if (redactions.length > 128 ||
        Object.keys(rect).sort().join(",") !== "height,width,x,y" ||
        ![rect.x, rect.y, rect.width, rect.height].every(Number.isSafeInteger) ||
        rect.x < 0 || rect.y < 0 || rect.width < 1 || rect.height < 1 ||
        rect.x + rect.width > width || rect.y + rect.height > height) {
      throw new Error("An image redaction is outside the page image.");
    }
    for (let y = rect.y; y < rect.y + rect.height; y++) {
      for (let x = rect.x; x < rect.x + rect.width; x++) {
        const index = (y * width + x) * 4;
        pixels[index] = 0;
        pixels[index + 1] = 0;
        pixels[index + 2] = 0;
        pixels[index + 3] = 255;
      }
    }
  }
  scanlines = Buffer.alloc(height * (rgbaRowBytes + 1));
  for (let y = 0; y < height; y++) {
    const destination = y * (rgbaRowBytes + 1);
    scanlines[destination] = 0;
    pixels.copy(scanlines, destination + 1, y * rgbaRowBytes, (y + 1) * rgbaRowBytes);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  compressedOutput = deflateSync(scanlines);
  imageChunk = pngChunk("IDAT", compressedOutput);
  output = Buffer.concat([
    pngSignature,
    pngChunk("IHDR", ihdr),
    imageChunk,
    pngChunk("IEND", Buffer.alloc(0))
  ]);
  if (output.byteLength > maximumPngBytes) throw new Error("The redacted page image exceeds the 8 MiB limit.");
  succeeded = true;
  return { data: output, width, height };
  } finally {
    bytes.fill(0);
    compressedInput?.fill(0);
    inflated?.fill(0);
    decodedPixels?.fill(0);
    pixels?.fill(0);
    scanlines?.fill(0);
    compressedOutput?.fill(0);
    imageChunk?.fill(0);
    if (!succeeded) output?.fill(0);
  }
}

function pngChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 4, "ascii");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, data.length + 8)), data.length + 8);
  return chunk;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function paeth(left: number, up: number, upperLeft: number): number {
  const base = left + up - upperLeft;
  const leftDistance = Math.abs(base - left);
  const upDistance = Math.abs(base - up);
  const upperLeftDistance = Math.abs(base - upperLeft);
  return leftDistance <= upDistance && leftDistance <= upperLeftDistance
    ? left
    : upDistance <= upperLeftDistance ? up : upperLeft;
}
