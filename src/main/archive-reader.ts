import { createReadStream, createWriteStream } from "node:fs";
import { lstat, mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { crc32, createGunzip } from "node:zlib";
import { open, type Entry, type ZipFile } from "yauzl";

export const ARCHIVE_LIMITS = Object.freeze({
  maxZipDownloadBytes: 512 * 1024 * 1024,
  maxIconFileBytes: 32 * 1024 * 1024,
  maxTreeEntries: 200_000,
  maxTreeExpandedBytes: 1024 * 1024 * 1024,
  maxEntryExpandedBytes: 32 * 1024 * 1024,
  maxExpansionRatio: 200,
  maxArchiveLevels: 2,
  maxDirectoryDepth: 16,
  maxRelativePathLength: 240,
  listPageSize: 64,
});

export type ArchiveErrorCode =
  | "ARCHIVE_INVALID"
  | "ARCHIVE_UNSAFE_PATH"
  | "ARCHIVE_DUPLICATE_PATH"
  | "ARCHIVE_ENCRYPTED"
  | "ARCHIVE_LIMIT"
  | "ARCHIVE_DEPTH_LIMIT"
  | "FILE_TYPE_UNSUPPORTED"
  | "CANCELLED";

export class ArchiveReaderError extends Error {
  readonly code: ArchiveErrorCode;
  readonly entryPath: string | undefined;
  readonly limit: number | undefined;
  readonly limitBytes: number | undefined;

  constructor(
    code: ArchiveErrorCode,
    message: string,
    details?: { entryPath?: string; limit?: number; limitBytes?: number },
  ) {
    super(message);
    this.name = "ArchiveReaderError";
    this.code = code;
    this.entryPath = details?.entryPath;
    this.limit = details?.limit;
    this.limitBytes = details?.limitBytes;
  }
}

export type ArchiveEntryType =
  | "directory"
  | "zip"
  | "svg"
  | "png"
  | "webp"
  | "jpeg"
  | "other";

export interface IndexedArchiveEntry {
  readonly entryId: string;
  readonly path: string;
  readonly normalizedKey: string;
  readonly normalizedSegments: readonly string[];
  readonly folderSegments: readonly string[];
  readonly fileName: string;
  readonly stem: string;
  readonly sizeBytes: number;
  readonly compressedSizeBytes: number;
  readonly crc32: number;
  readonly type: ArchiveEntryType;
  readonly isDirectory: boolean;
}

export interface ArchiveTreeBudget {
  entriesUsed: number;
  declaredExpandedBytesUsed: number;
  streamedBytesUsed: number;
}

export interface ArchiveReaderLimits {
  readonly maxZipDownloadBytes: number;
  readonly maxTreeEntries: number;
  readonly maxTreeExpandedBytes: number;
  readonly maxEntryExpandedBytes: number;
  readonly maxExpansionRatio: number;
  readonly maxArchiveLevels: number;
}

export interface IndexedZipArchive {
  readonly archiveId: string;
  readonly format?: "zip" | "tgz";
  readonly depth: number;
  readonly scratchFilePath: string;
  readonly treeBudget: ArchiveTreeBudget;
  readonly limits?: ArchiveReaderLimits;
  readonly entries: readonly IndexedArchiveEntry[];
  readonly entriesById: ReadonlyMap<string, IndexedArchiveEntry>;
  readonly entriesByPath: ReadonlyMap<string, IndexedArchiveEntry>;
}

interface ValidatedEntryPath {
  readonly path: string;
  readonly isDirectory: boolean;
  readonly segments: readonly string[];
  readonly normalizedKey: string;
  readonly normalizedSegments: readonly string[];
  readonly folderSegments: readonly string[];
  readonly fileName: string;
  readonly stem: string;
  readonly type: ArchiveEntryType;
}

const windowsDeviceNamePattern = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/iu;
const invalidSegmentCharsPattern = /[<>:"/\\|?*\u0000-\u001f\u007f]/u;

export function createArchiveTreeBudget(): ArchiveTreeBudget {
  return {
    entriesUsed: 0,
    declaredExpandedBytesUsed: 0,
    streamedBytesUsed: 0,
  };
}

export function normalizeArchiveComparisonText(value: string): string {
  return value.normalize("NFKC").toLowerCase();
}

export function safeErrorEntryPath(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f]/gu, "?")
    .slice(0, ARCHIVE_LIMITS.maxRelativePathLength);
}

export function entryTypeFromFileName(fileName: string): Exclude<ArchiveEntryType, "directory"> {
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0) return "other";
  const ext = fileName.slice(dot + 1).toLowerCase();
  switch (ext) {
    case "zip":
      return "zip";
    case "svg":
      return "svg";
    case "png":
      return "png";
    case "webp":
      return "webp";
    case "jpg":
    case "jpeg":
      return "jpeg";
    default:
      return "other";
  }
}

export function validateArchiveEntryPath(rawFileName: string): ValidatedEntryPath {
  const safePath = safeErrorEntryPath(rawFileName);
  if (!rawFileName || /[\u0000-\u001f\u007f]/u.test(rawFileName) || /\p{Cf}/u.test(rawFileName)) {
    throw new ArchiveReaderError(
      "ARCHIVE_UNSAFE_PATH",
      "The archive contains an entry with invalid control or hidden format characters.",
      { entryPath: safePath },
    );
  }
  const nfcFileName = rawFileName.normalize("NFC");
  if (rawFileName.length > ARCHIVE_LIMITS.maxRelativePathLength ||
      nfcFileName.length > ARCHIVE_LIMITS.maxRelativePathLength) {
    throw new ArchiveReaderError(
      "ARCHIVE_UNSAFE_PATH",
      "An archive entry path exceeds the 240-character limit.",
      { entryPath: safePath, limit: ARCHIVE_LIMITS.maxRelativePathLength },
    );
  }
  if (nfcFileName.includes("\\") || nfcFileName.startsWith("/") || /^[a-zA-Z]:/u.test(nfcFileName)) {
    throw new ArchiveReaderError(
      "ARCHIVE_UNSAFE_PATH",
      "The archive contains an unsafe absolute, drive, or backslash path.",
      { entryPath: safePath },
    );
  }

  const isDirectory = nfcFileName.endsWith("/");
  const withoutTrailingSlash = isDirectory ? nfcFileName.slice(0, -1) : nfcFileName;
  if (!withoutTrailingSlash || withoutTrailingSlash.endsWith("/")) {
    throw new ArchiveReaderError(
      "ARCHIVE_UNSAFE_PATH",
      "The archive contains an empty or malformed entry path.",
      { entryPath: safePath },
    );
  }

  const segments = withoutTrailingSlash.split("/");
  const directoryDepth = isDirectory ? segments.length : segments.length - 1;
  if (directoryDepth > ARCHIVE_LIMITS.maxDirectoryDepth) {
    throw new ArchiveReaderError(
      "ARCHIVE_LIMIT",
      "The archive exceeds the 16-level directory depth limit.",
      { entryPath: safePath, limit: ARCHIVE_LIMITS.maxDirectoryDepth },
    );
  }

  for (const segment of segments) {
    if (!segment || segment === "." || segment === "..") {
      throw new ArchiveReaderError(
        "ARCHIVE_UNSAFE_PATH",
        "The archive contains a path traversal or empty segment.",
        { entryPath: safePath },
      );
    }
    if (invalidSegmentCharsPattern.test(segment) || /[. ]$/u.test(segment)) {
      throw new ArchiveReaderError(
        "ARCHIVE_UNSAFE_PATH",
        "The archive contains an entry name with invalid characters or trailing dots or spaces.",
        { entryPath: safePath },
      );
    }
    const basePart = segment.split(".", 1)[0] ?? "";
    if (windowsDeviceNamePattern.test(basePart) ||
        windowsDeviceNamePattern.test(basePart.normalize("NFKC"))) {
      throw new ArchiveReaderError(
        "ARCHIVE_UNSAFE_PATH",
        "The archive contains a reserved Windows device name.",
        { entryPath: safePath },
      );
    }
  }

  const normalizedSegments = segments.map(normalizeArchiveComparisonText);
  const normalizedKey = normalizedSegments.join("/");
  if (isDirectory) {
    return {
      path: `${withoutTrailingSlash}/`,
      isDirectory: true,
      segments,
      normalizedKey,
      normalizedSegments,
      folderSegments: segments,
      fileName: "",
      stem: "",
      type: "directory",
    };
  }

  const fileName = segments.at(-1)!;
  const dot = fileName.lastIndexOf(".");
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  return {
    path: withoutTrailingSlash,
    isDirectory: false,
    segments,
    normalizedKey,
    normalizedSegments,
    folderSegments: segments.slice(0, -1),
    fileName,
    stem,
    type: entryTypeFromFileName(fileName),
  };
}

function classifyYauzlError(error: unknown): ArchiveReaderError {
  if (error instanceof ArchiveReaderError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (/strong encryption|encrypted/iu.test(message)) {
    return new ArchiveReaderError("ARCHIVE_ENCRYPTED", "Encrypted ZIP archives are not supported.");
  }
  if (/invalid characters in fileName|absolute path|invalid relative path/iu.test(message)) {
    return new ArchiveReaderError("ARCHIVE_UNSAFE_PATH", "The archive contains an unsafe entry path.");
  }
  return new ArchiveReaderError("ARCHIVE_INVALID", "The ZIP archive is invalid or damaged.");
}

async function openYauzlZip(filePath: string, maxFileBytes: number): Promise<ZipFile> {
  let info;
  try {
    info = await lstat(filePath);
  } catch (error) {
    throw new ArchiveReaderError("ARCHIVE_INVALID", "The archive file is no longer available.", {
      ...(error instanceof Error ? {} : {}),
    });
  }
  if (!info.isFile() || info.isSymbolicLink()) {
    throw new ArchiveReaderError("ARCHIVE_INVALID", "The archive must be a regular file.");
  }
  if (info.size < 22 || info.size > maxFileBytes) {
    throw new ArchiveReaderError(
      info.size > maxFileBytes ? "ARCHIVE_LIMIT" : "ARCHIVE_INVALID",
      info.size > maxFileBytes
        ? "The archive file exceeds the allowed byte limit."
        : "The ZIP archive is invalid or empty.",
      info.size > maxFileBytes ? { limitBytes: maxFileBytes } : undefined,
    );
  }

  return new Promise<ZipFile>((resolve, reject) => {
    open(
      filePath,
      { lazyEntries: true, autoClose: false, strictFileNames: true, validateEntrySizes: true },
      (error, zip) => {
        if (error || !zip) {
          reject(classifyYauzlError(error ?? new Error("Could not open ZIP archive.")));
          return;
        }
        resolve(zip);
      },
    );
  });
}

function isZipSymbolicLinkEntry(entry: Entry): boolean {
  const unixMode = (entry.externalFileAttributes >>> 16) & 0xf000;
  return unixMode === 0xa000 || (entry.externalFileAttributes & 0x400) !== 0;
}

function assertEntryMetadataAllowed(
  entry: Entry,
  validated: ValidatedEntryPath,
  limits: ArchiveReaderLimits = ARCHIVE_LIMITS,
): void {
  const safePath = validated.path;
  if (entry.isEncrypted() || (entry.generalPurposeBitFlag & 0x40) !== 0) {
    throw new ArchiveReaderError("ARCHIVE_ENCRYPTED", "Encrypted ZIP entries are not supported.", {
      entryPath: safePath,
    });
  }

  const unixMode = (entry.externalFileAttributes >>> 16) & 0xf000;
  if (isZipSymbolicLinkEntry(entry)) {
    throw new ArchiveReaderError("ARCHIVE_UNSAFE_PATH", "Symbolic links are not allowed in archives.", {
      entryPath: safePath,
    });
  }
  if (unixMode !== 0 && unixMode !== 0x8000 && unixMode !== 0x4000) {
    throw new ArchiveReaderError("ARCHIVE_INVALID", "Special files are not allowed in archives.", {
      entryPath: safePath,
    });
  }
  if ((entry.externalFileAttributes & 0x40) !== 0) {
    throw new ArchiveReaderError("ARCHIVE_INVALID", "Device entries are not allowed in archives.", {
      entryPath: safePath,
    });
  }
  if (validated.isDirectory && unixMode === 0x8000) {
    throw new ArchiveReaderError("ARCHIVE_INVALID", "A directory entry has regular-file attributes.", {
      entryPath: safePath,
    });
  }
  if (!validated.isDirectory && unixMode === 0x4000) {
    throw new ArchiveReaderError("ARCHIVE_INVALID", "A file entry has directory attributes.", {
      entryPath: safePath,
    });
  }

  if (entry.compressionMethod !== 0 && entry.compressionMethod !== 8) {
    throw new ArchiveReaderError("ARCHIVE_INVALID", "The archive uses an unsupported compression method.", {
      entryPath: safePath,
    });
  }
  if (!Number.isSafeInteger(entry.uncompressedSize) || entry.uncompressedSize < 0 ||
      !Number.isSafeInteger(entry.compressedSize) || entry.compressedSize < 0) {
    throw new ArchiveReaderError("ARCHIVE_INVALID", "The archive entry has an invalid size.", {
      entryPath: safePath,
    });
  }
  if (validated.isDirectory && entry.uncompressedSize !== 0) {
    throw new ArchiveReaderError("ARCHIVE_INVALID", "Directory entries must have zero expanded size.", {
      entryPath: safePath,
    });
  }
  if (entry.uncompressedSize > limits.maxEntryExpandedBytes) {
    throw new ArchiveReaderError(
      "ARCHIVE_LIMIT",
      `An archive entry exceeds the ${Math.round(limits.maxEntryExpandedBytes / (1024 * 1024))} MiB expanded size limit.`,
      { entryPath: safePath, limitBytes: limits.maxEntryExpandedBytes },
    );
  }
  if (!validated.isDirectory && entry.uncompressedSize > 0) {
    if (entry.compressedSize === 0 ||
        entry.uncompressedSize > entry.compressedSize * limits.maxExpansionRatio) {
      throw new ArchiveReaderError(
        "ARCHIVE_LIMIT",
        `An archive entry exceeds the ${limits.maxExpansionRatio}:1 expansion ratio limit.`,
        { entryPath: safePath, limit: limits.maxExpansionRatio },
      );
    }
  }
}

export async function indexZipArchive(options: {
  archiveId: string;
  filePath: string;
  depth: number;
  treeBudget: ArchiveTreeBudget;
  mintEntryId: () => string;
  limits?: Partial<ArchiveReaderLimits>;
  signal?: AbortSignal;
  onProgress?: (entriesChecked: number) => void;
}): Promise<IndexedZipArchive> {
  const limits: ArchiveReaderLimits = {
    maxZipDownloadBytes: options.limits?.maxZipDownloadBytes ?? ARCHIVE_LIMITS.maxZipDownloadBytes,
    maxTreeEntries: options.limits?.maxTreeEntries ?? ARCHIVE_LIMITS.maxTreeEntries,
    maxTreeExpandedBytes: options.limits?.maxTreeExpandedBytes ?? ARCHIVE_LIMITS.maxTreeExpandedBytes,
    maxEntryExpandedBytes: options.limits?.maxEntryExpandedBytes ?? ARCHIVE_LIMITS.maxEntryExpandedBytes,
    maxExpansionRatio: options.limits?.maxExpansionRatio ?? ARCHIVE_LIMITS.maxExpansionRatio,
    maxArchiveLevels: options.limits?.maxArchiveLevels ?? ARCHIVE_LIMITS.maxArchiveLevels,
  };
  if (options.depth > limits.maxArchiveLevels) {
    throw new ArchiveReaderError(
      "ARCHIVE_DEPTH_LIMIT",
      "Archives nested deeper than two levels cannot be opened.",
      { limit: limits.maxArchiveLevels },
    );
  }
  if (options.signal?.aborted) {
    throw new ArchiveReaderError("CANCELLED", "Archive inspection stopped.");
  }

  const maxFileBytes = options.depth === 1
    ? limits.maxZipDownloadBytes
    : limits.maxEntryExpandedBytes;
  const zip = await openYauzlZip(options.filePath, maxFileBytes);

  const pendingEntries: Array<{ validated: ValidatedEntryPath; entry: Entry }> = [];
  const seenKeys = new Set<string>();
  const fileKeys = new Set<string>();
  const dirKeys = new Set<string>();
  const impliedDirKeys = new Set<string>();
  let entriesSeen = 0;
  let archiveDeclaredExpanded = 0;
  let archiveDeclaredCompressed = 0;

  try {
    if (zip.entryCount > limits.maxTreeEntries - options.treeBudget.entriesUsed) {
      throw new ArchiveReaderError(
        "ARCHIVE_LIMIT",
        `The archive exceeds the ${limits.maxTreeEntries.toLocaleString("en-US")}-entry limit.`,
        { limit: limits.maxTreeEntries },
      );
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (err?: unknown) => {
        if (settled) return;
        settled = true;
        options.signal?.removeEventListener("abort", onAbort);
        if (err !== undefined) reject(classifyYauzlError(err));
        else resolve();
      };
      const onAbort = () => {
        finish(new ArchiveReaderError("CANCELLED", "Archive inspection stopped."));
      };
      options.signal?.addEventListener("abort", onAbort, { once: true });

      zip.once("error", finish);
      zip.once("end", () => finish());
      zip.on("entry", (entry: Entry) => {
        try {
          if (options.signal?.aborted) {
            throw new ArchiveReaderError("CANCELLED", "Archive inspection stopped.");
          }
          entriesSeen++;
          if (options.treeBudget.entriesUsed + entriesSeen > limits.maxTreeEntries) {
            throw new ArchiveReaderError(
              "ARCHIVE_LIMIT",
              `The archive exceeds the ${limits.maxTreeEntries.toLocaleString("en-US")}-entry limit.`,
              { limit: limits.maxTreeEntries },
            );
          }

          if (isZipSymbolicLinkEntry(entry)) {
            archiveDeclaredExpanded += entry.uncompressedSize;
            archiveDeclaredCompressed += entry.compressedSize;
            if (options.treeBudget.declaredExpandedBytesUsed + archiveDeclaredExpanded >
                limits.maxTreeExpandedBytes) {
              throw new ArchiveReaderError(
                "ARCHIVE_LIMIT",
                `The archive exceeds the ${Math.round(limits.maxTreeExpandedBytes / (1024 * 1024))} MiB expanded byte limit.`,
                { limitBytes: limits.maxTreeExpandedBytes },
              );
            }
            if (entriesSeen === 1 || entriesSeen % 200 === 0) {
              options.onProgress?.(entriesSeen);
            }
            zip.readEntry();
            return;
          }

          const rawName = typeof entry.fileName === "string"
            ? entry.fileName
            : Buffer.from(entry.fileName).toString("utf8");
          const validated = validateArchiveEntryPath(rawName);
          assertEntryMetadataAllowed(entry, validated, limits);

          if (seenKeys.has(validated.normalizedKey)) {
            throw new ArchiveReaderError(
              "ARCHIVE_DUPLICATE_PATH",
              "The archive contains duplicate paths after normalization.",
              { entryPath: validated.path },
            );
          }
          seenKeys.add(validated.normalizedKey);

          if (validated.isDirectory) {
            dirKeys.add(validated.normalizedKey);
            if (fileKeys.has(validated.normalizedKey)) {
              throw new ArchiveReaderError(
                "ARCHIVE_INVALID",
                "The archive contains a file-directory conflict.",
                { entryPath: validated.path },
              );
            }
          } else {
            fileKeys.add(validated.normalizedKey);
            if (dirKeys.has(validated.normalizedKey) || impliedDirKeys.has(validated.normalizedKey)) {
              throw new ArchiveReaderError(
                "ARCHIVE_INVALID",
                "The archive contains a file-directory conflict.",
                { entryPath: validated.path },
              );
            }
          }

          for (let i = 1; i < validated.normalizedSegments.length; i++) {
            const ancestor = validated.normalizedSegments.slice(0, i).join("/");
            impliedDirKeys.add(ancestor);
            if (fileKeys.has(ancestor)) {
              throw new ArchiveReaderError(
                "ARCHIVE_INVALID",
                "The archive contains a file-directory conflict.",
                { entryPath: validated.path },
              );
            }
          }

          archiveDeclaredExpanded += entry.uncompressedSize;
          archiveDeclaredCompressed += entry.compressedSize;
          if (options.treeBudget.declaredExpandedBytesUsed + archiveDeclaredExpanded >
              limits.maxTreeExpandedBytes) {
            throw new ArchiveReaderError(
              "ARCHIVE_LIMIT",
              `The archive exceeds the ${Math.round(limits.maxTreeExpandedBytes / (1024 * 1024))} MiB expanded byte limit.`,
              { entryPath: validated.path, limitBytes: limits.maxTreeExpandedBytes },
            );
          }

          pendingEntries.push({ validated, entry });
          if (entriesSeen === 1 || entriesSeen % 200 === 0) {
            options.onProgress?.(entriesSeen);
          }
          zip.readEntry();
        } catch (error) {
          finish(error);
        }
      });

      if (options.signal?.aborted) onAbort();
      else zip.readEntry();
    });
  } finally {
    zip.close();
  }

  if (entriesSeen !== zip.entryCount) {
    throw new ArchiveReaderError("ARCHIVE_INVALID", "The ZIP central directory entry count is inconsistent.");
  }
  if (archiveDeclaredExpanded > 0 &&
      (archiveDeclaredCompressed === 0 ||
        archiveDeclaredExpanded > archiveDeclaredCompressed * limits.maxExpansionRatio)) {
    throw new ArchiveReaderError(
      "ARCHIVE_LIMIT",
      `The archive exceeds the ${limits.maxExpansionRatio}:1 expansion ratio limit.`,
      { limit: limits.maxExpansionRatio },
    );
  }
  for (const fileKey of fileKeys) {
    if (dirKeys.has(fileKey) || impliedDirKeys.has(fileKey)) {
      throw new ArchiveReaderError("ARCHIVE_INVALID", "The archive contains a file-directory conflict.");
    }
  }

  options.treeBudget.entriesUsed += entriesSeen;
  options.treeBudget.declaredExpandedBytesUsed += archiveDeclaredExpanded;
  options.onProgress?.(entriesSeen);

  pendingEntries.sort((left, right) =>
    left.validated.path < right.validated.path ? -1 : left.validated.path > right.validated.path ? 1 : 0);

  const entries: IndexedArchiveEntry[] = [];
  const entriesById = new Map<string, IndexedArchiveEntry>();
  const entriesByPath = new Map<string, IndexedArchiveEntry>();

  for (const item of pendingEntries) {
    const record: IndexedArchiveEntry = {
      entryId: options.mintEntryId(),
      path: item.validated.path,
      normalizedKey: item.validated.normalizedKey,
      normalizedSegments: item.validated.normalizedSegments,
      folderSegments: item.validated.folderSegments,
      fileName: item.validated.fileName,
      stem: item.validated.stem,
      sizeBytes: item.entry.uncompressedSize,
      compressedSizeBytes: item.entry.compressedSize,
      crc32: item.entry.crc32 >>> 0,
      type: item.validated.type,
      isDirectory: item.validated.isDirectory,
    };
    entries.push(record);
    entriesById.set(record.entryId, record);
    entriesByPath.set(record.path, record);
  }

  return {
    archiveId: options.archiveId,
    format: "zip",
    depth: options.depth,
    scratchFilePath: options.filePath,
    treeBudget: options.treeBudget,
    limits,
    entries,
    entriesById,
    entriesByPath,
  };
}

export async function readZipEntriesBytes(
  archive: IndexedZipArchive,
  targets: readonly IndexedArchiveEntry[],
  options: {
    signal?: AbortSignal;
    onEntry: (target: IndexedArchiveEntry, bytes: Buffer) => Promise<void> | void;
  },
): Promise<void> {
  if (!targets.length) return;
  const limits = archive.limits ?? ARCHIVE_LIMITS;
  const maxFileBytes = archive.depth === 1
    ? limits.maxZipDownloadBytes
    : limits.maxEntryExpandedBytes;
  const targetsByPath = new Map(targets.map((target) => [target.path, target]));
  const remainingPaths = new Set(targetsByPath.keys());
  const zip = await openYauzlZip(archive.scratchFilePath, maxFileBytes);

  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (err?: unknown) => {
        if (settled) return;
        settled = true;
        options.signal?.removeEventListener("abort", onAbort);
        if (err !== undefined) reject(err);
        else resolve();
      };
      const onAbort = () => {
        finish(new ArchiveReaderError("CANCELLED", "Archive read stopped."));
      };
      options.signal?.addEventListener("abort", onAbort, { once: true });

      zip.once("error", (err) => finish(classifyYauzlError(err)));
      zip.once("end", () => {
        if (remainingPaths.size > 0) {
          finish(new ArchiveReaderError("ARCHIVE_INVALID", "Selected archive entries were not found."));
        } else {
          finish();
        }
      });
      zip.on("entry", (entry: Entry) => {
        const task = (async () => {
          if (options.signal?.aborted) {
            throw new ArchiveReaderError("CANCELLED", "Archive read stopped.");
          }
          const rawName = typeof entry.fileName === "string"
            ? entry.fileName
            : Buffer.from(entry.fileName).toString("utf8");
          const validated = validateArchiveEntryPath(rawName);
          const target = targetsByPath.get(validated.path);
          if (!target) return;
          assertEntryMetadataAllowed(entry, validated, limits);
          if (entry.uncompressedSize !== target.sizeBytes ||
              entry.compressedSize !== target.compressedSizeBytes ||
              (entry.crc32 >>> 0) !== target.crc32) {
            throw new ArchiveReaderError(
              "ARCHIVE_INVALID",
              "The archive entry metadata changed before reading.",
              { entryPath: target.path },
            );
          }

          const bytes = await streamEntryToBuffer(zip, entry, target, archive.treeBudget, limits, options.signal);
          remainingPaths.delete(target.path);
          await options.onEntry(target, bytes);
        })();

        void task.then(
          () => {
            if (settled) return;
            if (remainingPaths.size === 0) {
              finish();
              return;
            }
            if (!options.signal?.aborted) zip.readEntry();
          },
          (err) => finish(err),
        );
      });

      if (options.signal?.aborted) onAbort();
      else zip.readEntry();
    });
  } finally {
    zip.close();
  }
}

export async function extractSingleZipMemberToScratch(
  archive: IndexedZipArchive,
  target: IndexedArchiveEntry,
  destinationFilePath: string,
  options: {
    signal?: AbortSignal;
    onChunkBytes?: (deltaBytes: number) => void;
  } = {},
): Promise<void> {
  if (target.isDirectory) {
    throw new ArchiveReaderError("FILE_TYPE_UNSUPPORTED", "Directories cannot be opened as nested archives.", {
      entryPath: target.path,
    });
  }
  const limits = archive.limits ?? ARCHIVE_LIMITS;
  const maxFileBytes = archive.depth === 1
    ? limits.maxZipDownloadBytes
    : limits.maxEntryExpandedBytes;
  const zip = await openYauzlZip(archive.scratchFilePath, maxFileBytes);
  const temporaryPath = `${destinationFilePath}.part`;
  await mkdir(path.dirname(destinationFilePath), { recursive: true, mode: 0o700 });

  let found = false;
  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (err?: unknown) => {
        if (settled) return;
        settled = true;
        options.signal?.removeEventListener("abort", onAbort);
        if (err !== undefined) reject(classifyYauzlError(err));
        else resolve();
      };
      const onAbort = () => {
        finish(new ArchiveReaderError("CANCELLED", "Archive extraction stopped."));
      };
      options.signal?.addEventListener("abort", onAbort, { once: true });

      zip.once("error", finish);
      zip.once("end", () => {
        if (!found) {
          finish(new ArchiveReaderError("ARCHIVE_INVALID", "The embedded archive entry was not found.", {
            entryPath: target.path,
          }));
        } else {
          finish();
        }
      });
      zip.on("entry", (entry: Entry) => {
        const task = (async () => {
          if (options.signal?.aborted) {
            throw new ArchiveReaderError("CANCELLED", "Archive extraction stopped.");
          }
          const rawName = typeof entry.fileName === "string"
            ? entry.fileName
            : Buffer.from(entry.fileName).toString("utf8");
          const validated = validateArchiveEntryPath(rawName);
          if (validated.path !== target.path) return false;
          assertEntryMetadataAllowed(entry, validated, limits);
          if (entry.uncompressedSize !== target.sizeBytes ||
              entry.compressedSize !== target.compressedSizeBytes ||
              (entry.crc32 >>> 0) !== target.crc32) {
            throw new ArchiveReaderError(
              "ARCHIVE_INVALID",
              "The embedded archive entry metadata changed before reading.",
              { entryPath: target.path },
            );
          }

          found = true;
          await streamEntryToFile(zip, entry, target, archive.treeBudget, limits, temporaryPath, options.signal, options.onChunkBytes);
          await rename(temporaryPath, destinationFilePath);
          return true;
        })();

        void task.then(
          (matched) => {
            if (settled) return;
            if (matched) {
              finish();
              return;
            }
            if (!options.signal?.aborted) zip.readEntry();
          },
          (err) => finish(err),
        );
      });

      if (options.signal?.aborted) onAbort();
      else zip.readEntry();
    });
  } catch (error) {
    await rm(temporaryPath, { force: true }).catch(() => undefined);
    await rm(destinationFilePath, { force: true }).catch(() => undefined);
    throw error;
  } finally {
    zip.close();
  }
}

async function openEntryStream(zip: ZipFile, entry: Entry, entryPath: string): Promise<NodeJS.ReadableStream> {
  return new Promise<NodeJS.ReadableStream>((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error || !stream) {
        reject(error ? classifyYauzlError(error) : new ArchiveReaderError(
          "ARCHIVE_INVALID",
          "The archive entry could not be read.",
          { entryPath },
        ));
        return;
      }
      resolve(stream);
    });
  });
}

function createBoundedVerifierStream(
  target: IndexedArchiveEntry,
  treeBudget: ArchiveTreeBudget,
  limits: ArchiveReaderLimits = ARCHIVE_LIMITS,
  onChunkBytes?: (deltaBytes: number) => void,
): {
  transform: Transform;
  verifyFinished: () => void;
} {
  let actualBytes = 0;
  let runningCrc = 0;
  const maxForEntry = Math.min(target.sizeBytes, limits.maxEntryExpandedBytes);

  const transform = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      actualBytes += chunk.byteLength;
      if (actualBytes > maxForEntry || actualBytes > limits.maxEntryExpandedBytes) {
        callback(new ArchiveReaderError(
          "ARCHIVE_LIMIT",
          "The expanded archive entry exceeds its declared or allowed byte limit.",
          { entryPath: target.path, limitBytes: maxForEntry },
        ));
        return;
      }
      if (target.compressedSizeBytes === 0 && actualBytes > 0) {
        callback(new ArchiveReaderError(
          "ARCHIVE_LIMIT",
          "A nonempty archive entry has zero compressed bytes.",
          { entryPath: target.path, limit: limits.maxExpansionRatio },
        ));
        return;
      }
      if (target.compressedSizeBytes > 0 &&
          actualBytes > target.compressedSizeBytes * limits.maxExpansionRatio) {
        callback(new ArchiveReaderError(
          "ARCHIVE_LIMIT",
          `The archive entry exceeds the ${limits.maxExpansionRatio}:1 expansion ratio limit.`,
          { entryPath: target.path, limit: limits.maxExpansionRatio },
        ));
        return;
      }
      if (treeBudget.streamedBytesUsed + chunk.byteLength > limits.maxTreeExpandedBytes) {
        callback(new ArchiveReaderError(
          "ARCHIVE_LIMIT",
          `The archive exceeds the ${Math.round(limits.maxTreeExpandedBytes / (1024 * 1024))} MiB expanded byte limit.`,
          { entryPath: target.path, limitBytes: limits.maxTreeExpandedBytes },
        ));
        return;
      }
      treeBudget.streamedBytesUsed += chunk.byteLength;
      runningCrc = crc32(chunk, runningCrc);
      try {
        onChunkBytes?.(chunk.byteLength);
      } catch (err) {
        callback(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      callback(null, chunk);
    },
  });

  const verifyFinished = () => {
    if (actualBytes !== target.sizeBytes) {
      throw new ArchiveReaderError(
        "ARCHIVE_INVALID",
        "The archive entry expanded size does not match its declared size.",
        { entryPath: target.path },
      );
    }
    if ((runningCrc >>> 0) !== target.crc32) {
      throw new ArchiveReaderError(
        "ARCHIVE_INVALID",
        "The archive entry failed its CRC-32 checksum check.",
        { entryPath: target.path },
      );
    }
  };

  return { transform, verifyFinished };
}

async function streamEntryToBuffer(
  zip: ZipFile,
  entry: Entry,
  target: IndexedArchiveEntry,
  treeBudget: ArchiveTreeBudget,
  limits: ArchiveReaderLimits,
  signal?: AbortSignal,
): Promise<Buffer> {
  const input = await openEntryStream(zip, entry, target.path);
  const { transform, verifyFinished } = createBoundedVerifierStream(target, treeBudget, limits);
  const chunks: Buffer[] = [];
  const collect = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      chunks.push(chunk);
      callback();
    },
  });
  try {
    await pipeline(input, transform, collect, signal ? { signal } : {});
  } catch (error) {
    if (error instanceof ArchiveReaderError) throw error;
    if (signal?.aborted) throw new ArchiveReaderError("CANCELLED", "Archive read stopped.");
    if (error instanceof Error && /unexpected number of bytes/iu.test(error.message)) {
      throw new ArchiveReaderError(
        "ARCHIVE_LIMIT",
        "The archive entry expanded size does not match its declared size.",
        { entryPath: target.path },
      );
    }
    throw classifyYauzlError(error);
  }
  verifyFinished();
  return Buffer.concat(chunks);
}

async function streamEntryToFile(
  zip: ZipFile,
  entry: Entry,
  target: IndexedArchiveEntry,
  treeBudget: ArchiveTreeBudget,
  limits: ArchiveReaderLimits,
  destinationPath: string,
  signal?: AbortSignal,
  onChunkBytes?: (deltaBytes: number) => void,
): Promise<void> {
  const input = await openEntryStream(zip, entry, target.path);
  const { transform, verifyFinished } = createBoundedVerifierStream(target, treeBudget, limits, onChunkBytes);
  const output = createWriteStream(destinationPath, { flags: "wx", mode: 0o600 });
  try {
    await pipeline(input, transform, output, signal ? { signal } : {});
  } catch (error) {
    if (error instanceof ArchiveReaderError) throw error;
    if (error instanceof Error && error.name === "PackDownloadSourceError") throw error;
    if (signal?.aborted) throw new ArchiveReaderError("CANCELLED", "Archive extraction stopped.");
    if (error instanceof Error && /unexpected number of bytes/iu.test(error.message)) {
      throw new ArchiveReaderError(
        "ARCHIVE_LIMIT",
        "The archive entry expanded size does not match its declared size.",
        { entryPath: target.path },
      );
    }
    throw classifyYauzlError(error);
  }
  verifyFinished();
}

const TAR_BLOCK_SIZE = 512;
const TAR_MAX_METADATA_BYTES = 64 * 1024;

function isZeroTarBlock(block: Buffer): boolean {
  for (let i = 0; i < block.byteLength; i++) {
    if (block[i] !== 0) return false;
  }
  return true;
}

function readTarString(block: Buffer, start: number, end: number): string {
  const slice = block.subarray(start, end);
  const zeroIndex = slice.indexOf(0);
  return (zeroIndex >= 0 ? slice.subarray(0, zeroIndex) : slice).toString("utf8");
}

function parseTarOctal(block: Buffer, start: number, end: number, allowEmpty = false): number | null {
  const raw = readTarString(block, start, end).trim();
  if (!raw) return allowEmpty ? 0 : null;
  if (!/^[0-7]+$/u.test(raw)) return null;
  const parsed = Number.parseInt(raw, 8);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function parseTarSize(block: Buffer, start: number, end: number): number | null {
  const firstByte = block[start] ?? 0;
  if ((firstByte & 0x80) !== 0) {
    // Base-256 big-endian non-negative integer
    if ((firstByte & 0x40) !== 0) return null; // negative
    let value = BigInt(firstByte & 0x3f);
    for (let i = start + 1; i < end; i++) {
      value = (value << 8n) | BigInt(block[i]!);
    }
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return Number(value);
  }
  return parseTarOctal(block, start, end, true);
}

function verifyTarChecksum(block: Buffer): boolean {
  const expected = parseTarOctal(block, 148, 156, false);
  if (expected === null) return false;
  let unsignedSum = 0;
  for (let i = 0; i < TAR_BLOCK_SIZE; i++) {
    unsignedSum += i >= 148 && i < 156 ? 0x20 : block[i]!;
  }
  return unsignedSum === expected;
}

interface ParsedTarHeader {
  rawName: string;
  mode: number;
  size: number;
  typeflag: string;
  linkname: string;
}

function parseTarHeaderBlock(block: Buffer): ParsedTarHeader {
  if (!verifyTarChecksum(block)) {
    throw new ArchiveReaderError("ARCHIVE_INVALID", "The tar archive contains a corrupt header checksum.");
  }
  const mode = parseTarOctal(block, 100, 108, true);
  const size = parseTarSize(block, 124, 136);
  if (mode === null || size === null) {
    throw new ArchiveReaderError("ARCHIVE_INVALID", "The tar archive contains an invalid entry header.");
  }
  const name = readTarString(block, 0, 100);
  const magic = block.subarray(257, 263).toString("ascii");
  const prefix = magic.startsWith("ustar") ? readTarString(block, 345, 500) : "";
  const rawName = prefix ? `${prefix}/${name}` : name;
  const typeByte = block[156] ?? 0;
  const typeflag = typeByte === 0 ? "0" : String.fromCharCode(typeByte);
  const linkname = readTarString(block, 157, 257);
  return { rawName, mode, size, typeflag, linkname };
}

interface PaxHeaderOverrides {
  path?: string;
  size?: number;
  hasLinkpath?: boolean;
}

function parsePaxHeaderPayload(payload: Buffer): PaxHeaderOverrides {
  const overrides: PaxHeaderOverrides = {};
  let offset = 0;
  while (offset < payload.byteLength) {
    const spaceIdx = payload.indexOf(0x20, offset);
    if (spaceIdx <= offset) {
      throw new ArchiveReaderError("ARCHIVE_INVALID", "The tar archive contains a malformed PAX header.");
    }
    const lenText = payload.subarray(offset, spaceIdx).toString("ascii");
    if (!/^\d+$/u.test(lenText)) {
      throw new ArchiveReaderError("ARCHIVE_INVALID", "The tar archive contains an invalid PAX record length.");
    }
    const recordLen = Number.parseInt(lenText, 10);
    if (!Number.isSafeInteger(recordLen) || recordLen < 5 || offset + recordLen > payload.byteLength) {
      throw new ArchiveReaderError("ARCHIVE_INVALID", "The tar archive contains a truncated PAX record.");
    }
    const recordEnd = offset + recordLen;
    if (payload[recordEnd - 1] !== 0x0a) {
      throw new ArchiveReaderError("ARCHIVE_INVALID", "The tar archive contains an unterminated PAX record.");
    }
    const body = payload.subarray(spaceIdx + 1, recordEnd - 1).toString("utf8");
    const eqIdx = body.indexOf("=");
    if (eqIdx <= 0) {
      throw new ArchiveReaderError("ARCHIVE_INVALID", "The tar archive contains a malformed PAX key.");
    }
    const key = body.slice(0, eqIdx);
    const value = body.slice(eqIdx + 1);
    if (key === "path") {
      if (!value) {
        throw new ArchiveReaderError("ARCHIVE_UNSAFE_PATH", "The tar archive contains an empty PAX path.");
      }
      overrides.path = value;
    } else if (key === "size") {
      if (!/^\d+$/u.test(value)) {
        throw new ArchiveReaderError("ARCHIVE_INVALID", "The tar archive contains an invalid PAX size.");
      }
      const parsedSize = Number.parseInt(value, 10);
      if (!Number.isSafeInteger(parsedSize) || parsedSize < 0) {
        throw new ArchiveReaderError("ARCHIVE_INVALID", "The tar archive contains an out-of-range PAX size.");
      }
      overrides.size = parsedSize;
    } else if (key === "linkpath") {
      overrides.hasLinkpath = true;
    }
    offset = recordEnd;
  }
  return overrides;
}

async function openRegularArchiveFileSize(filePath: string, maxFileBytes: number, minBytes: number): Promise<number> {
  let info;
  try {
    info = await lstat(filePath);
  } catch {
    throw new ArchiveReaderError("ARCHIVE_INVALID", "The archive file is no longer available.");
  }
  if (!info.isFile() || info.isSymbolicLink()) {
    throw new ArchiveReaderError("ARCHIVE_INVALID", "The archive must be a regular file.");
  }
  if (info.size < minBytes || info.size > maxFileBytes) {
    throw new ArchiveReaderError(
      info.size > maxFileBytes ? "ARCHIVE_LIMIT" : "ARCHIVE_INVALID",
      info.size > maxFileBytes
        ? "The archive file exceeds the allowed byte limit."
        : "The archive file is invalid or empty.",
      info.size > maxFileBytes ? { limitBytes: maxFileBytes } : undefined,
    );
  }
  return info.size;
}

class GzipTarReader {
  private readonly readStream: ReturnType<typeof createReadStream>;
  private readonly gunzip = createGunzip();
  private readonly iterator: AsyncIterator<Buffer>;
  private buffered: Buffer = Buffer.alloc(0);
  private eof = false;
  private expandedBytes = 0;
  private closed = false;
  private readonly onAbort: () => void;

  constructor(
    filePath: string,
    private readonly compressedSize: number,
    private readonly baseExpandedBytes: number,
    private readonly limits: ArchiveReaderLimits,
    private readonly signal?: AbortSignal,
  ) {
    this.readStream = createReadStream(filePath);
    this.readStream.on("error", (err) => {
      this.gunzip.destroy(err);
    });
    this.readStream.pipe(this.gunzip);
    this.iterator = this.gunzip[Symbol.asyncIterator]();
    this.onAbort = () => {
      this.destroy(new ArchiveReaderError("CANCELLED", "Archive inspection stopped."));
    };
    this.signal?.addEventListener("abort", this.onAbort, { once: true });
  }

  private checkExpansionBounds(delta: number): void {
    this.expandedBytes += delta;
    if (this.baseExpandedBytes + this.expandedBytes > this.limits.maxTreeExpandedBytes) {
      throw new ArchiveReaderError(
        "ARCHIVE_LIMIT",
        `The archive exceeds the ${Math.round(this.limits.maxTreeExpandedBytes / (1024 * 1024))} MiB expanded byte limit.`,
        { limitBytes: this.limits.maxTreeExpandedBytes },
      );
    }
    if (this.compressedSize === 0 ||
        this.expandedBytes > this.compressedSize * this.limits.maxExpansionRatio) {
      throw new ArchiveReaderError(
        "ARCHIVE_LIMIT",
        `The archive exceeds the ${this.limits.maxExpansionRatio}:1 expansion ratio limit.`,
        { limit: this.limits.maxExpansionRatio },
      );
    }
  }

  private async pullNextChunk(): Promise<boolean> {
    if (this.eof) return false;
    if (this.signal?.aborted) {
      throw new ArchiveReaderError("CANCELLED", "Archive inspection stopped.");
    }
    let next: IteratorResult<Buffer>;
    try {
      next = await this.iterator.next();
    } catch (err) {
      if (err instanceof ArchiveReaderError) throw err;
      if (this.signal?.aborted) {
        throw new ArchiveReaderError("CANCELLED", "Archive inspection stopped.");
      }
      throw new ArchiveReaderError("ARCHIVE_INVALID", "The gzip tar archive is invalid or damaged.");
    }
    if (next.done) {
      this.eof = true;
      return false;
    }
    const chunk = next.value;
    if (chunk.byteLength > 0) {
      this.checkExpansionBounds(chunk.byteLength);
      this.buffered = this.buffered.byteLength === 0
        ? chunk
        : Buffer.concat([this.buffered, chunk]);
    }
    return true;
  }

  async readExactOrEof(length: number): Promise<Buffer | null> {
    if (length === 0) return Buffer.alloc(0);
    while (this.buffered.byteLength < length) {
      const got = await this.pullNextChunk();
      if (!got) {
        if (this.buffered.byteLength === 0) return null;
        throw new ArchiveReaderError("ARCHIVE_INVALID", "The tar archive ended unexpectedly.");
      }
    }
    const out = this.buffered.subarray(0, length);
    this.buffered = this.buffered.subarray(length);
    return out;
  }

  async readExact(length: number): Promise<Buffer> {
    const out = await this.readExactOrEof(length);
    if (out === null) {
      throw new ArchiveReaderError("ARCHIVE_INVALID", "The tar archive ended unexpectedly.");
    }
    return out;
  }

  async streamExact(length: number, onChunk: (chunk: Buffer) => void): Promise<void> {
    let remaining = length;
    while (remaining > 0) {
      if (this.buffered.byteLength === 0) {
        const got = await this.pullNextChunk();
        if (!got) {
          throw new ArchiveReaderError("ARCHIVE_INVALID", "The tar archive ended unexpectedly.");
        }
      }
      const take = Math.min(remaining, this.buffered.byteLength);
      if (take > 0) {
        onChunk(this.buffered.subarray(0, take));
        this.buffered = this.buffered.subarray(take);
        remaining -= take;
      }
    }
  }

  async skipExact(length: number): Promise<void> {
    await this.streamExact(length, () => undefined);
  }

  async drain(): Promise<void> {
    while (await this.pullNextChunk()) {
      this.buffered = Buffer.alloc(0);
    }
    this.buffered = Buffer.alloc(0);
  }

  getExpandedBytes(): number {
    return this.expandedBytes;
  }

  destroy(err?: Error): void {
    if (this.closed) return;
    this.closed = true;
    this.signal?.removeEventListener("abort", this.onAbort);
    this.readStream.destroy(err);
    this.gunzip.destroy(err);
  }
}

export async function indexTgzArchive(options: {
  archiveId: string;
  filePath: string;
  depth: number;
  treeBudget: ArchiveTreeBudget;
  mintEntryId: () => string;
  limits?: Partial<ArchiveReaderLimits>;
  signal?: AbortSignal;
  onProgress?: (entriesChecked: number) => void;
}): Promise<IndexedZipArchive> {
  const limits: ArchiveReaderLimits = {
    maxZipDownloadBytes: options.limits?.maxZipDownloadBytes ?? ARCHIVE_LIMITS.maxZipDownloadBytes,
    maxTreeEntries: options.limits?.maxTreeEntries ?? ARCHIVE_LIMITS.maxTreeEntries,
    maxTreeExpandedBytes: options.limits?.maxTreeExpandedBytes ?? ARCHIVE_LIMITS.maxTreeExpandedBytes,
    maxEntryExpandedBytes: options.limits?.maxEntryExpandedBytes ?? ARCHIVE_LIMITS.maxEntryExpandedBytes,
    maxExpansionRatio: options.limits?.maxExpansionRatio ?? ARCHIVE_LIMITS.maxExpansionRatio,
    maxArchiveLevels: options.limits?.maxArchiveLevels ?? ARCHIVE_LIMITS.maxArchiveLevels,
  };
  if (options.depth !== 1) {
    throw new ArchiveReaderError(
      "ARCHIVE_DEPTH_LIMIT",
      "Nested .tgz archives are not supported.",
      { limit: 1 },
    );
  }
  if (options.signal?.aborted) {
    throw new ArchiveReaderError("CANCELLED", "Archive inspection stopped.");
  }

  const compressedSize = await openRegularArchiveFileSize(options.filePath, limits.maxZipDownloadBytes, 18);
  const reader = new GzipTarReader(
    options.filePath,
    compressedSize,
    options.treeBudget.declaredExpandedBytesUsed,
    limits,
    options.signal,
  );

  interface PendingTgzEntry {
    validated: ValidatedEntryPath;
    sizeBytes: number;
    crc32: number;
  }

  const pendingEntries: PendingTgzEntry[] = [];
  const seenKeys = new Set<string>();
  const fileKeys = new Set<string>();
  const dirKeys = new Set<string>();
  const impliedDirKeys = new Set<string>();
  let recordsSeen = 0;
  let nextPax: PaxHeaderOverrides | null = null;
  let globalPax: PaxHeaderOverrides = {};
  let gnuLongName: string | null = null;

  try {
    while (true) {
      const headerBlock = await reader.readExactOrEof(TAR_BLOCK_SIZE);
      if (headerBlock === null) break;
      if (isZeroTarBlock(headerBlock)) {
        // Consume optional second zero block and drain trailing gzip padding/trailer.
        await reader.drain();
        break;
      }

      const header = parseTarHeaderBlock(headerBlock);
      recordsSeen++;
      if (options.treeBudget.entriesUsed + recordsSeen > limits.maxTreeEntries) {
        throw new ArchiveReaderError(
          "ARCHIVE_LIMIT",
          `The archive exceeds the ${limits.maxTreeEntries.toLocaleString("en-US")}-entry limit.`,
          { limit: limits.maxTreeEntries },
        );
      }

      if (header.typeflag === "x" || header.typeflag === "g" || header.typeflag === "L") {
        if (header.size > TAR_MAX_METADATA_BYTES) {
          throw new ArchiveReaderError(
            "ARCHIVE_LIMIT",
            "A tar metadata header exceeds the allowed byte limit.",
            { limitBytes: TAR_MAX_METADATA_BYTES },
          );
        }
        const payload = await reader.readExact(header.size);
        const padBytes = (TAR_BLOCK_SIZE - (header.size % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE;
        await reader.skipExact(padBytes);
        if (header.typeflag === "L") {
          gnuLongName = payload.toString("utf8").replace(/\0+$/u, "");
        } else {
          const pax = parsePaxHeaderPayload(payload);
          if (header.typeflag === "g") {
            globalPax = { ...globalPax, ...pax };
          } else {
            nextPax = { ...(nextPax ?? {}), ...pax };
          }
        }
        continue;
      }

      const effectivePathRaw = nextPax?.path ?? gnuLongName ?? globalPax.path ?? header.rawName;
      const effectiveSize = nextPax?.size ?? globalPax.size ?? header.size;
      const hasLinkpath = Boolean(nextPax?.hasLinkpath || globalPax.hasLinkpath || header.linkname.length > 0);
      nextPax = null;
      gnuLongName = null;

      if (header.typeflag === "1" || header.typeflag === "2" || hasLinkpath) {
        // Skip symbolic links and hard links during indexing; never list or extract them.
        if (effectiveSize > 0) {
          if (effectiveSize > limits.maxEntryExpandedBytes) {
            throw new ArchiveReaderError(
              "ARCHIVE_LIMIT",
              `An archive entry exceeds the ${Math.round(limits.maxEntryExpandedBytes / (1024 * 1024))} MiB expanded size limit.`,
              { entryPath: safeErrorEntryPath(effectivePathRaw), limitBytes: limits.maxEntryExpandedBytes },
            );
          }
          await reader.skipExact(effectiveSize);
          const padBytes = (TAR_BLOCK_SIZE - (effectiveSize % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE;
          await reader.skipExact(padBytes);
        }
        continue;
      }
      if (header.typeflag !== "0" && header.typeflag !== "5") {
        throw new ArchiveReaderError(
          "ARCHIVE_INVALID",
          "Special files and unsupported tar entries are not allowed in archives.",
          { entryPath: safeErrorEntryPath(effectivePathRaw) },
        );
      }

      const fileTypeBits = header.mode & 0o170000;
      if (header.typeflag === "5") {
        if (fileTypeBits !== 0 && fileTypeBits !== 0o040000) {
          throw new ArchiveReaderError(
            "ARCHIVE_INVALID",
            "A directory entry has non-directory mode bits.",
            { entryPath: safeErrorEntryPath(effectivePathRaw) },
          );
        }
        if (effectiveSize !== 0) {
          throw new ArchiveReaderError(
            "ARCHIVE_INVALID",
            "Directory entries must have zero expanded size.",
            { entryPath: safeErrorEntryPath(effectivePathRaw) },
          );
        }
      } else {
        if (fileTypeBits !== 0 && fileTypeBits !== 0o100000) {
          throw new ArchiveReaderError(
            "ARCHIVE_INVALID",
            "Special files are not allowed in archives.",
            { entryPath: safeErrorEntryPath(effectivePathRaw) },
          );
        }
      }

      if (effectiveSize > limits.maxEntryExpandedBytes) {
        throw new ArchiveReaderError(
          "ARCHIVE_LIMIT",
          `An archive entry exceeds the ${Math.round(limits.maxEntryExpandedBytes / (1024 * 1024))} MiB expanded size limit.`,
          { entryPath: safeErrorEntryPath(effectivePathRaw), limitBytes: limits.maxEntryExpandedBytes },
        );
      }

      const normalizedInputPath = header.typeflag === "5" && !effectivePathRaw.endsWith("/")
        ? `${effectivePathRaw}/`
        : effectivePathRaw;
      const validated = validateArchiveEntryPath(normalizedInputPath);

      if (seenKeys.has(validated.normalizedKey)) {
        throw new ArchiveReaderError(
          "ARCHIVE_DUPLICATE_PATH",
          "The archive contains duplicate paths after normalization.",
          { entryPath: validated.path },
        );
      }
      seenKeys.add(validated.normalizedKey);

      if (validated.isDirectory) {
        dirKeys.add(validated.normalizedKey);
        if (fileKeys.has(validated.normalizedKey)) {
          throw new ArchiveReaderError(
            "ARCHIVE_INVALID",
            "The archive contains a file-directory conflict.",
            { entryPath: validated.path },
          );
        }
      } else {
        fileKeys.add(validated.normalizedKey);
        if (dirKeys.has(validated.normalizedKey) || impliedDirKeys.has(validated.normalizedKey)) {
          throw new ArchiveReaderError(
            "ARCHIVE_INVALID",
            "The archive contains a file-directory conflict.",
            { entryPath: validated.path },
          );
        }
      }

      for (let i = 1; i < validated.normalizedSegments.length; i++) {
        const ancestor = validated.normalizedSegments.slice(0, i).join("/");
        impliedDirKeys.add(ancestor);
        if (fileKeys.has(ancestor)) {
          throw new ArchiveReaderError(
            "ARCHIVE_INVALID",
            "The archive contains a file-directory conflict.",
            { entryPath: validated.path },
          );
        }
      }

      let entryCrc = 0;
      if (effectiveSize > 0) {
        await reader.streamExact(effectiveSize, (chunk) => {
          entryCrc = crc32(chunk, entryCrc);
        });
        const padBytes = (TAR_BLOCK_SIZE - (effectiveSize % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE;
        await reader.skipExact(padBytes);
      }

      pendingEntries.push({
        validated,
        sizeBytes: effectiveSize,
        crc32: entryCrc >>> 0,
      });
      if (pendingEntries.length === 1 || pendingEntries.length % 200 === 0) {
        options.onProgress?.(pendingEntries.length);
      }
    }

    if (nextPax !== null || gnuLongName !== null) {
      throw new ArchiveReaderError("ARCHIVE_INVALID", "The tar archive ended with an incomplete metadata header.");
    }
    if (recordsSeen === 0) {
      throw new ArchiveReaderError("ARCHIVE_INVALID", "The tar archive is empty.");
    }
    for (const fileKey of fileKeys) {
      if (dirKeys.has(fileKey) || impliedDirKeys.has(fileKey)) {
        throw new ArchiveReaderError("ARCHIVE_INVALID", "The archive contains a file-directory conflict.");
      }
    }
  } finally {
    reader.destroy();
  }

  options.treeBudget.entriesUsed += recordsSeen;
  options.treeBudget.declaredExpandedBytesUsed += reader.getExpandedBytes();
  options.onProgress?.(pendingEntries.length);

  pendingEntries.sort((left, right) =>
    left.validated.path < right.validated.path ? -1 : left.validated.path > right.validated.path ? 1 : 0);

  const entries: IndexedArchiveEntry[] = [];
  const entriesById = new Map<string, IndexedArchiveEntry>();
  const entriesByPath = new Map<string, IndexedArchiveEntry>();

  for (const item of pendingEntries) {
    const record: IndexedArchiveEntry = {
      entryId: options.mintEntryId(),
      path: item.validated.path,
      normalizedKey: item.validated.normalizedKey,
      normalizedSegments: item.validated.normalizedSegments,
      folderSegments: item.validated.folderSegments,
      fileName: item.validated.fileName,
      stem: item.validated.stem,
      sizeBytes: item.sizeBytes,
      compressedSizeBytes: 0,
      crc32: item.crc32,
      type: item.validated.type,
      isDirectory: item.validated.isDirectory,
    };
    entries.push(record);
    entriesById.set(record.entryId, record);
    entriesByPath.set(record.path, record);
  }

  return {
    archiveId: options.archiveId,
    format: "tgz",
    depth: options.depth,
    scratchFilePath: options.filePath,
    treeBudget: options.treeBudget,
    limits,
    entries,
    entriesById,
    entriesByPath,
  };
}

export async function readTgzEntriesBytes(
  archive: IndexedZipArchive,
  targets: readonly IndexedArchiveEntry[],
  options: {
    signal?: AbortSignal;
    onEntry: (target: IndexedArchiveEntry, bytes: Buffer) => Promise<void> | void;
  },
): Promise<void> {
  if (!targets.length) return;
  const limits = archive.limits ?? ARCHIVE_LIMITS;
  const compressedSize = await openRegularArchiveFileSize(archive.scratchFilePath, limits.maxZipDownloadBytes, 18);
  const targetsByPath = new Map(targets.map((target) => [target.path, target]));
  const remainingPaths = new Set(targetsByPath.keys());

  const reader = new GzipTarReader(
    archive.scratchFilePath,
    compressedSize,
    archive.treeBudget.streamedBytesUsed,
    limits,
    options.signal,
  );

  let nextPax: PaxHeaderOverrides | null = null;
  let globalPax: PaxHeaderOverrides = {};
  let gnuLongName: string | null = null;

  try {
    while (true) {
      const headerBlock = await reader.readExactOrEof(TAR_BLOCK_SIZE);
      if (headerBlock === null) break;
      if (isZeroTarBlock(headerBlock)) {
        await reader.drain();
        break;
      }

      const header = parseTarHeaderBlock(headerBlock);
      if (header.typeflag === "x" || header.typeflag === "g" || header.typeflag === "L") {
        if (header.size > TAR_MAX_METADATA_BYTES) {
          throw new ArchiveReaderError(
            "ARCHIVE_LIMIT",
            "A tar metadata header exceeds the allowed byte limit.",
            { limitBytes: TAR_MAX_METADATA_BYTES },
          );
        }
        const payload = await reader.readExact(header.size);
        const padBytes = (TAR_BLOCK_SIZE - (header.size % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE;
        await reader.skipExact(padBytes);
        if (header.typeflag === "L") {
          gnuLongName = payload.toString("utf8").replace(/\0+$/u, "");
        } else {
          const pax = parsePaxHeaderPayload(payload);
          if (header.typeflag === "g") {
            globalPax = { ...globalPax, ...pax };
          } else {
            nextPax = { ...(nextPax ?? {}), ...pax };
          }
        }
        continue;
      }

      const effectivePathRaw = nextPax?.path ?? gnuLongName ?? globalPax.path ?? header.rawName;
      const effectiveSize = nextPax?.size ?? globalPax.size ?? header.size;
      const hasLinkpath = Boolean(nextPax?.hasLinkpath || globalPax.hasLinkpath || header.linkname.length > 0);
      nextPax = null;
      gnuLongName = null;

      if (header.typeflag === "1" || header.typeflag === "2" || hasLinkpath) {
        const linkPath = safeErrorEntryPath(effectivePathRaw);
        if (targetsByPath.has(effectivePathRaw) || targetsByPath.has(linkPath)) {
          throw new ArchiveReaderError("ARCHIVE_UNSAFE_PATH", "Links are not allowed in archives.", {
            entryPath: linkPath,
          });
        }
        if (effectiveSize > 0) {
          if (effectiveSize > limits.maxEntryExpandedBytes) {
            throw new ArchiveReaderError(
              "ARCHIVE_LIMIT",
              `An archive entry exceeds the ${Math.round(limits.maxEntryExpandedBytes / (1024 * 1024))} MiB expanded size limit.`,
              { entryPath: linkPath, limitBytes: limits.maxEntryExpandedBytes },
            );
          }
          await reader.skipExact(effectiveSize);
          const padBytes = (TAR_BLOCK_SIZE - (effectiveSize % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE;
          await reader.skipExact(padBytes);
        }
        continue;
      }
      if (header.typeflag !== "0" && header.typeflag !== "5") {
        throw new ArchiveReaderError("ARCHIVE_INVALID", "Special files are not allowed in archives.");
      }

      const normalizedInputPath = header.typeflag === "5" && !effectivePathRaw.endsWith("/")
        ? `${effectivePathRaw}/`
        : effectivePathRaw;
      const validated = validateArchiveEntryPath(normalizedInputPath);
      const target = targetsByPath.get(validated.path);

      if (!target) {
        if (effectiveSize > 0) {
          await reader.skipExact(effectiveSize);
          const padBytes = (TAR_BLOCK_SIZE - (effectiveSize % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE;
          await reader.skipExact(padBytes);
        }
        continue;
      }

      if (effectiveSize !== target.sizeBytes || effectiveSize > limits.maxEntryExpandedBytes) {
        throw new ArchiveReaderError(
          "ARCHIVE_INVALID",
          "The archive entry metadata changed before reading.",
          { entryPath: target.path },
        );
      }

      const bytes = await reader.readExact(effectiveSize);
      const padBytes = (TAR_BLOCK_SIZE - (effectiveSize % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE;
      await reader.skipExact(padBytes);

      if ((crc32(bytes) >>> 0) !== target.crc32) {
        throw new ArchiveReaderError(
          "ARCHIVE_INVALID",
          "The archive entry failed its CRC-32 checksum check.",
          { entryPath: target.path },
        );
      }

      remainingPaths.delete(target.path);
      await options.onEntry(target, bytes);
    }

    if (remainingPaths.size > 0) {
      throw new ArchiveReaderError("ARCHIVE_INVALID", "Selected archive entries were not found.");
    }
  } finally {
    archive.treeBudget.streamedBytesUsed += reader.getExpandedBytes();
    reader.destroy();
  }
}

export async function readArchiveEntriesBytes(
  archive: IndexedZipArchive,
  targets: readonly IndexedArchiveEntry[],
  options: {
    signal?: AbortSignal;
    onEntry: (target: IndexedArchiveEntry, bytes: Buffer) => Promise<void> | void;
  },
): Promise<void> {
  if (archive.format === "tgz") {
    return readTgzEntriesBytes(archive, targets, options);
  }
  return readZipEntriesBytes(archive, targets, options);
}
