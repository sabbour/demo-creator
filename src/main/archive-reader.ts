import { createWriteStream } from "node:fs";
import { lstat, mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { crc32 } from "node:zlib";
import { open, type Entry, type ZipFile } from "yauzl";

export const ARCHIVE_LIMITS = Object.freeze({
  maxZipDownloadBytes: 128 * 1024 * 1024,
  maxIconFileBytes: 32 * 1024 * 1024,
  maxTreeEntries: 10_000,
  maxTreeExpandedBytes: 256 * 1024 * 1024,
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
  if (unixMode === 0xa000 || (entry.externalFileAttributes & 0x400) !== 0) {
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
          if (options.treeBudget.entriesUsed + pendingEntries.length + 1 > limits.maxTreeEntries) {
            throw new ArchiveReaderError(
              "ARCHIVE_LIMIT",
              `The archive exceeds the ${limits.maxTreeEntries.toLocaleString("en-US")}-entry limit.`,
              { limit: limits.maxTreeEntries },
            );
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
          if (pendingEntries.length === 1 || pendingEntries.length % 200 === 0) {
            options.onProgress?.(pendingEntries.length);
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

  if (pendingEntries.length !== zip.entryCount) {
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

  options.treeBudget.entriesUsed += pendingEntries.length;
  options.treeBudget.declaredExpandedBytesUsed += archiveDeclaredExpanded;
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
