import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createWriteStream } from "node:fs";
import { lstat, rename, rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { crc32, deflateRaw } from "node:zlib";
import {
  PACK_EXCHANGE_LIMITS,
  type PackExchangeStep,
} from "../shared/pack-exchange.js";
import { classifyPackManifestCompatibility } from "../shared/packs.js";
import type { PackLibraryStore } from "./pack-library-store.js";

const deflateRawAsync = promisify(deflateRaw);

export interface ExportPackToZipOptions {
  library: Pick<PackLibraryStore, "loadForExchange">;
  packId: string;
  version: string;
  outputPath: string;
  signal?: AbortSignal;
  onProgress?: (progress: {
    step: PackExchangeStep;
    label: string;
    filesCompleted: number;
    filesTotal: number | null;
    bytesCompleted: number;
    bytesTotal: number | null;
  }) => void;
  beforeRename?: () => Promise<void> | void;
}

export interface ExportPackToZipOutcome {
  filePath: string;
  packId: string;
  version: string;
  contentHash: string;
  fileCount: number;
  byteCount: number;
}

interface CentralEntry {
  nameBuffer: Buffer;
  method: number;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
}

async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error
        ? String(error.code)
        : "";
      if (!["EPERM", "EACCES", "EBUSY"].includes(code) || attempt === 4) throw error;
      await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
    }
  }
}

async function writeChunk(
  stream: ReturnType<typeof createWriteStream>,
  chunk: Buffer,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    throw new Error("Pack ZIP export was cancelled.");
  }
  if (!stream.write(chunk)) {
    await once(stream, "drain");
  }
}

export async function exportPackToZip(
  options: ExportPackToZipOptions,
): Promise<ExportPackToZipOutcome> {
  if (options.signal?.aborted) {
    throw new Error("Pack ZIP export was cancelled.");
  }
  if (path.extname(options.outputPath).toLowerCase() !== ".zip") {
    throw new Error("Choose a .zip file path.");
  }
  const outputPath = path.resolve(options.outputPath);
  try {
    const existing = await lstat(outputPath);
    if (existing.isSymbolicLink() || existing.isDirectory()) {
      throw new Error("Choose a regular .zip file path.");
    }
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error
      ? String(error.code)
      : "";
    if (code !== "ENOENT") throw error;
  }

  options.onProgress?.({
    step: "checking-files",
    label: "Checking files",
    filesCompleted: 0,
    filesTotal: null,
    bytesCompleted: 0,
    bytesTotal: null,
  });

  const loaded = await options.library.loadForExchange(options.packId, options.version);
  if (options.signal?.aborted) {
    throw new Error("Pack ZIP export was cancelled.");
  }
  const compatibility = classifyPackManifestCompatibility(loaded.manifest);
  if (compatibility.exportReason === "capture-pixels") {
    throw new Error(
      "This Pack version contains capture pixels. Create and accept a clean version before export.",
    );
  }
  if (!compatibility.exportAllowed) {
    throw new Error("This Pack format cannot be exported.");
  }

  const portableRecordBytes = Buffer.from(JSON.stringify(loaded.portableRecord, null, 2), "utf8");
  const manifestBytes = Buffer.from(loaded.manifestYaml, "utf8");
  if (portableRecordBytes.byteLength > PACK_EXCHANGE_LIMITS.maxPortableRecordBytes) {
    throw new Error("The portable Pack record exceeds the 1 MiB limit.");
  }

  const packageBytesTotal = manifestBytes.byteLength +
    loaded.files.reduce((sum, file) => sum + file.bytes.byteLength, 0);
  if (packageBytesTotal > PACK_EXCHANGE_LIMITS.maxExpandedPackageBytes) {
    throw new Error("The Pack exceeds the 512 MiB expanded package limit.");
  }

  const totalEntries = 2 + loaded.files.length;
  if (totalEntries > PACK_EXCHANGE_LIMITS.maxEntries) {
    throw new Error("The Pack exceeds the 65,536-entry exchange limit.");
  }

  const entriesToWrite: Array<{ name: string; data: Uint8Array }> = [
    { name: "library-record.json", data: portableRecordBytes },
    { name: "package/manifest.yaml", data: manifestBytes },
    ...loaded.files.map((file) => ({
      name: `package/${file.path}`,
      data: file.bytes,
    })),
  ];

  const totalRawBytes = entriesToWrite.reduce((sum, entry) => sum + entry.data.byteLength, 0);
  const temporaryPath = `${outputPath}.${randomUUID()}.tmp`;
  const stream = createWriteStream(temporaryPath, { flags: "wx", mode: 0o600 });
  const streamErrors: Error[] = [];
  stream.on("error", (error) => {
    streamErrors.push(error);
  });

  const centralEntries: CentralEntry[] = [];
  let offset = 0;
  let rawBytesCompleted = 0;

  const assertWithinArchiveBudget = (nextBytes: number) => {
    if (offset + nextBytes > PACK_EXCHANGE_LIMITS.maxZipBytes) {
      throw new Error("The Pack ZIP archive exceeds the 520 MiB limit.");
    }
  };

  try {
    for (let index = 0; index < entriesToWrite.length; index++) {
      if (streamErrors.length > 0) throw streamErrors[0]!;
      if (options.signal?.aborted) {
        throw new Error("Pack ZIP export was cancelled.");
      }

      const entry = entriesToWrite[index]!;
      const nameBuffer = Buffer.from(entry.name, "utf8");
      const rawBuffer = Buffer.from(entry.data.buffer, entry.data.byteOffset, entry.data.byteLength);
      const entryCrc = crc32(rawBuffer) >>> 0;
      const useDeflate = rawBuffer.byteLength > 0;
      const payload = useDeflate ? await deflateRawAsync(rawBuffer) : Buffer.alloc(0);
      const method = useDeflate ? 8 : 0;

      const localHeader = Buffer.alloc(30 + nameBuffer.length);
      localHeader.writeUInt32LE(0x04034b50, 0);
      localHeader.writeUInt16LE(20, 4);
      localHeader.writeUInt16LE(0x0800, 6);
      localHeader.writeUInt16LE(method, 8);
      localHeader.writeUInt16LE(0, 10);
      localHeader.writeUInt16LE(0, 12);
      localHeader.writeUInt32LE(entryCrc, 14);
      localHeader.writeUInt32LE(payload.byteLength, 18);
      localHeader.writeUInt32LE(rawBuffer.byteLength, 22);
      localHeader.writeUInt16LE(nameBuffer.length, 26);
      localHeader.writeUInt16LE(0, 28);
      nameBuffer.copy(localHeader, 30);

      assertWithinArchiveBudget(localHeader.byteLength + payload.byteLength);
      const localOffset = offset;
      await writeChunk(stream, localHeader, options.signal);
      offset += localHeader.byteLength;
      if (payload.byteLength > 0) {
        await writeChunk(stream, payload, options.signal);
        offset += payload.byteLength;
      }

      centralEntries.push({
        nameBuffer,
        method,
        crc: entryCrc,
        compressedSize: payload.byteLength,
        uncompressedSize: rawBuffer.byteLength,
        localOffset,
      });

      rawBytesCompleted += rawBuffer.byteLength;
      if (index === 0 || (index + 1) % 64 === 0 || index + 1 === entriesToWrite.length) {
        options.onProgress?.({
          step: "writing-zip",
          label: "Writing ZIP",
          filesCompleted: index + 1,
          filesTotal: entriesToWrite.length,
          bytesCompleted: rawBytesCompleted,
          bytesTotal: totalRawBytes,
        });
      }
    }

    const centralOffset = offset;
    const centralChunks: Buffer[] = [];
    let centralSize = 0;
    for (const entry of centralEntries) {
      const needsZip64Offset = entry.localOffset >= 0xffffffff;
      const extraLen = needsZip64Offset ? 12 : 0;
      const central = Buffer.alloc(46 + entry.nameBuffer.length + extraLen);
      central.writeUInt32LE(0x02014b50, 0);
      central.writeUInt16LE(needsZip64Offset ? 45 : 20, 4);
      central.writeUInt16LE(needsZip64Offset ? 45 : 20, 6);
      central.writeUInt16LE(0x0800, 8);
      central.writeUInt16LE(entry.method, 10);
      central.writeUInt16LE(0, 12);
      central.writeUInt16LE(0, 14);
      central.writeUInt32LE(entry.crc, 16);
      central.writeUInt32LE(entry.compressedSize, 20);
      central.writeUInt32LE(entry.uncompressedSize, 24);
      central.writeUInt16LE(entry.nameBuffer.length, 28);
      central.writeUInt16LE(extraLen, 30);
      central.writeUInt16LE(0, 32);
      central.writeUInt16LE(0, 34);
      central.writeUInt16LE(0, 36);
      central.writeUInt32LE(0, 38);
      central.writeUInt32LE(needsZip64Offset ? 0xffffffff : entry.localOffset, 42);
      entry.nameBuffer.copy(central, 46);
      if (needsZip64Offset) {
        const extraStart = 46 + entry.nameBuffer.length;
        central.writeUInt16LE(0x0001, extraStart);
        central.writeUInt16LE(8, extraStart + 2);
        central.writeBigUInt64LE(BigInt(entry.localOffset), extraStart + 4);
      }
      centralChunks.push(central);
      centralSize += central.byteLength;
    }

    const needsZip64Eocd =
      centralEntries.length >= 0xffff ||
      centralSize >= 0xffffffff ||
      centralOffset >= 0xffffffff;
    const footerSize = (needsZip64Eocd ? 56 + 20 : 0) + 22;
    assertWithinArchiveBudget(centralSize + footerSize);

    for (const chunk of centralChunks) {
      await writeChunk(stream, chunk, options.signal);
      offset += chunk.byteLength;
    }

    if (needsZip64Eocd) {
      const zip64Offset = offset;
      const zip64Eocd = Buffer.alloc(56);
      zip64Eocd.writeUInt32LE(0x06064b50, 0);
      zip64Eocd.writeBigUInt64LE(44n, 4);
      zip64Eocd.writeUInt16LE(45, 12);
      zip64Eocd.writeUInt16LE(45, 14);
      zip64Eocd.writeUInt32LE(0, 16);
      zip64Eocd.writeUInt32LE(0, 20);
      zip64Eocd.writeBigUInt64LE(BigInt(centralEntries.length), 24);
      zip64Eocd.writeBigUInt64LE(BigInt(centralEntries.length), 32);
      zip64Eocd.writeBigUInt64LE(BigInt(centralSize), 40);
      zip64Eocd.writeBigUInt64LE(BigInt(centralOffset), 48);
      await writeChunk(stream, zip64Eocd, options.signal);
      offset += zip64Eocd.byteLength;

      const zip64Locator = Buffer.alloc(20);
      zip64Locator.writeUInt32LE(0x07064b50, 0);
      zip64Locator.writeUInt32LE(0, 4);
      zip64Locator.writeBigUInt64LE(BigInt(zip64Offset), 8);
      zip64Locator.writeUInt32LE(1, 16);
      await writeChunk(stream, zip64Locator, options.signal);
      offset += zip64Locator.byteLength;
    }

    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(centralEntries.length >= 0xffff ? 0xffff : centralEntries.length, 8);
    eocd.writeUInt16LE(centralEntries.length >= 0xffff ? 0xffff : centralEntries.length, 10);
    eocd.writeUInt32LE(centralSize >= 0xffffffff ? 0xffffffff : centralSize, 12);
    eocd.writeUInt32LE(centralOffset >= 0xffffffff ? 0xffffffff : centralOffset, 16);
    eocd.writeUInt16LE(0, 20);
    await writeChunk(stream, eocd, options.signal);
    offset += eocd.byteLength;

    await new Promise<void>((resolve, reject) => {
      stream.once("error", reject);
      stream.end(() => resolve());
    });
    if (streamErrors.length > 0) throw streamErrors[0]!;
    if (options.signal?.aborted) {
      throw new Error("Pack ZIP export was cancelled.");
    }

    await options.beforeRename?.();
    await renameWithRetry(temporaryPath, outputPath);

    return {
      filePath: outputPath,
      packId: loaded.record.packId,
      version: loaded.record.version,
      contentHash: loaded.record.contentHash,
      fileCount: loaded.files.length + 1,
      byteCount: offset,
    };
  } catch (error) {
    stream.destroy();
    await rm(temporaryPath, { force: true }).catch(() => undefined);
    throw error;
  }
}
