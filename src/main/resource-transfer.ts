import type { ResourceTransfer } from "../shared/resources.js";
import type { ResourceIntakeInput } from "./resource-intake.js";

export function windowsCopiedFiles(bytes: Buffer): string[] {
  if (!bytes.length) return [];
  const offset = bytes.length >= 20 ? bytes.readUInt32LE(0) : 0;
  if (offset < 20 || offset >= bytes.length || bytes.readUInt32LE(16) === 0 ||
      (bytes.length - offset) % 2 !== 0 || !bytes.subarray(-4).equals(Buffer.alloc(4))) {
    throw new Error("The copied-file list is not supported. Use Add files instead.");
  }
  return bytes.subarray(offset).toString("utf16le").split("\0").filter(Boolean);
}

export function resourceTransferInputs(transfer: ResourceTransfer): ResourceIntakeInput[] {
  if (transfer.paths?.length) {
    return [...new Set(transfer.paths)].map((filePath) => ({ type: "file", path: filePath }));
  }
  const lines = (transfer.text ?? "").split(/\r?\n/).map((line) => line.trim())
    .filter((line) => line && !(transfer.uriList && line.startsWith("#")));
  if (!lines.length || lines.some((line) => {
    try {
      return !/^https?:\/\//i.test(line) || !["http:", "https:"].includes(new URL(line).protocol) ||
        /[\u0000-\u0020\u007f]/.test(line);
    } catch { return true; }
  })) {
    throw new Error("Paste files, an image, or one HTTP(S) URL per line. A title needs a URL.");
  }
  return lines.map((value) => ({ type: "url", value }));
}
