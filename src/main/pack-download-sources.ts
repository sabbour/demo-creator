import { createHash, randomUUID } from "node:crypto";
import dns from "node:dns/promises";
import { createWriteStream } from "node:fs";
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, rmdir, unlink, writeFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import type { Tool } from "@microsoft/copilot-sdk";
import { z } from "zod";
import { packLimitsIconCollectionV2 } from "../shared/packs.js";
import { isAllowedPublicReferenceUrl } from "../shared/reference-browser.js";
import {
  ARCHIVE_LIMITS,
  ArchiveReaderError,
  createArchiveTreeBudget,
  extractSingleZipMemberToScratch,
  indexTgzArchive,
  indexZipArchive,
  normalizeArchiveComparisonText,
  readArchiveEntriesBytes,
  safeErrorEntryPath,
  type ArchiveTreeBudget,
  type IndexedArchiveEntry,
  type IndexedZipArchive,
} from "./archive-reader.js";
import {
  isPrivateOrLoopbackHost,
  resolvePublicHostAddresses,
  safeOrigin,
} from "./browser-agent-control.js";
import { rasterDimensions } from "./raster-image.js";
import type { FileDownloadSandbox } from "./file-download-sandbox.js";
import type { ReferenceBrowserWindow } from "./reference-browser.js";
import {
  renderSafeSvg,
  safeSvgRenderer,
  transformSafeSvgIds,
  UnsafeSvgContentError,
} from "./safe-media.js";

export const DOWNLOAD_SOURCE_LIMITS = Object.freeze({
  maxZipBytes: 512 * 1024 * 1024,
  maxStandaloneIconBytes: 32 * 1024 * 1024,
  maxPackScratchBytes: 1024 * 1024 * 1024,
  maxGlobalScratchBytes: 2 * 1024 * 1024 * 1024,
  maxTopLevelDownloads: 4,
  maxRedirects: 5,
  inactivityTimeoutMs: 10_000,
  firstResponseTimeoutMs: 120_000,
  operationQueueTimeoutMs: 60_000,
  maxPlanExactEntryIds: 256,
  maxPlanRuleItems: 32,
  maxPlanSummaryCategories: 16,
  maxCollectionAssets: packLimitsIconCollectionV2.assets,
  maxCollectionBytes: packLimitsIconCollectionV2.aggregateBytes,
});

export type DownloadSourceFormat = "zip" | "tgz" | "svg" | "png" | "webp" | "jpeg";
export type IconMimeType = "image/svg+xml" | "image/png" | "image/webp" | "image/jpeg";

function isArchiveFormat(format: DownloadSourceFormat): format is "zip" | "tgz" {
  return format === "zip" || format === "tgz";
}

function formatDownloadBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = units[0]!;
  for (let index = 1; index < units.length && value >= 1024; index++) {
    value /= 1024;
    unit = units[index]!;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1).replace(/\.0$/u, "")} ${unit}`;
}

export type PackDownloadSourceErrorCode =
  | "SOURCE_NOT_APPROVED"
  | "SITE_DENIED"
  | "REDIRECT_BLOCKED"
  | "LINK_NOT_FOUND"
  | "DOWNLOAD_FAILED"
  | "TIMEOUT"
  | "DOWNLOAD_TOO_LARGE"
  | "SCRATCH_LIMIT"
  | "FILE_TYPE_UNSUPPORTED"
  | "ARCHIVE_INVALID"
  | "ARCHIVE_UNSAFE_PATH"
  | "ARCHIVE_DUPLICATE_PATH"
  | "ARCHIVE_ENCRYPTED"
  | "ARCHIVE_LIMIT"
  | "ARCHIVE_DEPTH_LIMIT"
  | "SELECTION_EMPTY"
  | "SELECTION_AMBIGUOUS"
  | "ICON_INVALID"
  | "COLLECTION_LIMIT"
  | "INVALID_INPUT"
  | "STALE_HANDLE"
  | "BUSY"
  | "CANCELLED"
  | "CLEANUP_PENDING";

export interface PackDownloadSourceErrorDetails {
  host?: string;
  entryPath?: string;
  limitBytes?: number;
  limit?: number;
  conflictingPaths?: string[];
  unsafeSvg?: boolean;
}

export class PackDownloadSourceError extends Error {
  readonly code: PackDownloadSourceErrorCode;
  readonly host: string | undefined;
  readonly entryPath: string | undefined;
  readonly limitBytes: number | undefined;
  readonly limit: number | undefined;
  readonly conflictingPaths: string[] | undefined;
  readonly unsafeSvg: boolean;

  constructor(
    code: PackDownloadSourceErrorCode,
    message: string,
    details?: PackDownloadSourceErrorDetails,
  ) {
    super(message);
    this.name = "PackDownloadSourceError";
    this.code = code;
    this.host = details?.host;
    this.entryPath = details?.entryPath;
    this.limitBytes = details?.limitBytes;
    this.limit = details?.limit;
    this.conflictingPaths = details?.conflictingPaths?.slice(0, 16);
    this.unsafeSvg = details?.unsafeSvg === true;
  }
}

const SANDBOX_ERROR_CODES = new Set<PackDownloadSourceErrorCode>([
  "SOURCE_NOT_APPROVED",
  "SITE_DENIED",
  "REDIRECT_BLOCKED",
  "DOWNLOAD_FAILED",
  "TIMEOUT",
  "DOWNLOAD_TOO_LARGE",
  "FILE_TYPE_UNSUPPORTED",
  "INVALID_INPUT",
  "CANCELLED",
]);

function coerceSandboxDownloadError(error: unknown, signal: AbortSignal): PackDownloadSourceError {
  if (error instanceof PackDownloadSourceError) return error;
  if (signal.aborted || (error instanceof Error && error.name === "AbortError")) {
    return new PackDownloadSourceError("CANCELLED", "Download stopped.");
  }
  const code = error && typeof error === "object" && "code" in error && typeof error.code === "string" &&
      SANDBOX_ERROR_CODES.has(error.code as PackDownloadSourceErrorCode)
    ? (error.code as PackDownloadSourceErrorCode)
    : "DOWNLOAD_FAILED";
  const message = error instanceof Error && error.message
    ? error.message
    : "The sandbox download failed.";
  return new PackDownloadSourceError(code, message);
}

function isUnsafeSvgImportError(error: unknown): error is PackDownloadSourceError {
  return error instanceof PackDownloadSourceError && error.unsafeSvg;
}

const importPlanExampleHint =
  'Minimal valid examples: ' +
  '{"action":"plan","sourceId":"archive-1","selection":{"includeGlobs":["SVG/**/*.svg"],"excludeGlobs":["**/.DS_Store"],"preferFormats":["svg","png"]}} ' +
  'or {"action":"plan","sourceId":"archive-1","selection":{"entryPaths":["compute/vm.svg"]}} ' +
  'or {"action":"commit","planId":"plan-1"}.';

function formatZodInvalidInputMessage(error: z.ZodError, toolName?: string): string {
  const issue = error.issues[0];
  let detail = "The tool arguments are invalid.";
  if (issue) {
    const field = issue.path.length ? issue.path.join(".") : "input";
    if (issue.code === "unrecognized_keys" && "keys" in issue && Array.isArray(issue.keys)) {
      detail = `Unknown field "${issue.keys.join(", ")}" at ${field}.`;
    } else if (issue.code === "invalid_union") {
      detail = `Invalid ${field}: pass action "plan" (with sourceId and optional selection) or "commit" (with planId).`;
    } else {
      detail = `Invalid ${field}: ${issue.message}.`;
    }
  }
  return toolName === "pack_import_source_icons"
    ? `${detail} ${importPlanExampleHint}`
    : detail;
}

export function formatPackDownloadToolError(
  error: unknown,
  toolName?: string,
): {
  ok: false;
  error: {
    code: PackDownloadSourceErrorCode;
    message: string;
    host?: string;
    entryPath?: string;
    limitBytes?: number;
    limit?: number;
    conflictingPaths?: string[];
  };
} {
  if (error instanceof PackDownloadSourceError) {
    const message = error.code === "INVALID_INPUT" &&
        toolName === "pack_import_source_icons" &&
        !error.message.includes("Minimal valid examples:")
      ? `${error.message} ${importPlanExampleHint}`
      : error.message;
    return {
      ok: false,
      error: {
        code: error.code,
        message,
        ...(error.host ? { host: error.host } : {}),
        ...(error.entryPath ? { entryPath: safeErrorEntryPath(error.entryPath) } : {}),
        ...(error.limitBytes !== undefined ? { limitBytes: error.limitBytes } : {}),
        ...(error.limit !== undefined ? { limit: error.limit } : {}),
        ...(error.conflictingPaths?.length
          ? { conflictingPaths: error.conflictingPaths.slice(0, 16).map(safeErrorEntryPath) }
          : {}),
      },
    };
  }
  if (error instanceof ArchiveReaderError) {
    return {
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        ...(error.entryPath ? { entryPath: safeErrorEntryPath(error.entryPath) } : {}),
        ...(error.limitBytes !== undefined ? { limitBytes: error.limitBytes } : {}),
        ...(error.limit !== undefined ? { limit: error.limit } : {}),
      },
    };
  }
  if (error instanceof z.ZodError) {
    return {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: formatZodInvalidInputMessage(error, toolName),
      },
    };
  }
  console.error("Pack download operation failed:", error);
  return {
    ok: false,
    error: {
      code: "DOWNLOAD_FAILED",
      message: "The download operation failed.",
    },
  };
}

export interface PackDownloadPageContext {
  browserId: string;
  generation: number;
  tabId: string;
  pageUrl: string;
  origin: string;
  scopeKey: string;
  approved: boolean;
  denied: boolean;
}

export interface PackDownloadBrowserHost {
  getPackDownloadPageContext(window: ReferenceBrowserWindow, tabId: string): PackDownloadPageContext;
  findPackDownloadLink(
    window: ReferenceBrowserWindow,
    tabId: string,
    targetUrl: string,
  ): Promise<{ matchedUrl: string; selector: string } | null>;
  isOriginApprovedForPack(window: ReferenceBrowserWindow, urlOrOrigin: string, scopeKey: string): boolean;
  isSiteDeniedForPack(window: ReferenceBrowserWindow, scopeKey: string, urlOrOrigin: string): boolean;
  isPackDownloadOriginPermitted(
    window: ReferenceBrowserWindow,
    scopeKey: string,
    referringOrigin: string,
    targetUrl: string,
  ): boolean;
  getPackDownloadPermittedOrigins(
    window: ReferenceBrowserWindow,
    scopeKey: string,
    referringOrigin: string,
  ): string[];
  ensurePackOriginApproved(
    window: ReferenceBrowserWindow,
    targetOrigin: string,
    scopeKey: string,
  ): Promise<void>;
  getDownloadTransportOptions?(window: ReferenceBrowserWindow): {
    dnsLookup?: ((
      hostname: string,
      options: { all: true; verbatim: true },
    ) => Promise<Array<{ address: string; family: number }>>) | undefined;
    iconHopTransport?: ((request: {
      url: URL;
      remainingBudget: number;
      name: string;
      signal?: AbortSignal | undefined;
    }) => Promise<{
      status: number;
      headers: Record<string, string | undefined>;
      body?: Uint8Array;
    }>) | undefined;
    createConnection?: http.ClientRequestArgs["createConnection"];
  };
}

export interface PackDownloadWorkspaceContext {
  workspaceId: string;
  ownerGeneration: number;
  requestId: string;
  draftRevision: number;
  existingAssetCount: number;
  existingAssetBytes: number;
  existingAssetNames: ReadonlySet<string>;
  signal?: AbortSignal;
  onStatusMessage?(message: string, status?: "running" | "completed" | "failed" | "stopped"): void;
  onToolProgress?(toolCallId: string, completed: number, total?: number, unit?: "bytes"): void;
  onToolStatus?(requestId: string, toolCallId: string, message: string): void;
  onToolExecutionContext?(
    requestId: string,
    toolCallId: string,
    executionContext: "sandbox",
  ): void;
  importIcons(
    items: ReadonlyArray<{
      name: string;
      category?: string;
      keywords?: string[];
      sourceName: string;
      sourceUrl: string;
      selector: string;
      mime: IconMimeType;
      bytes: Uint8Array;
      validatedSvg?: { sha256: string; width: number; height: number };
    }>,
    pageUrl: string,
    sourceLabel: string,
    signal?: AbortSignal,
    skipped?: ReadonlyArray<{ name: string; source: string; reason: string }>,
  ): Promise<{ addedCount: number; inventoryCount: number }>;
}

export interface PackDownloadSourceServiceOptions {
  userDataDirectory: string;
  browserHost: PackDownloadBrowserHost;
  resolveWorkspaceContext(window: ReferenceBrowserWindow): PackDownloadWorkspaceContext | null;
  decodeImage(bytes: Uint8Array): { width: number; height: number } | null;
  removeEntry?(targetPath: string): Promise<void>;
  fileDownloadSandbox?: FileDownloadSandbox;
  hostDownloadForTests?: boolean;
  limits?: Partial<{
    maxZipBytes: number;
    maxStandaloneIconBytes: number;
    maxPackScratchBytes: number;
    maxGlobalScratchBytes: number;
    inactivityTimeoutMs: number;
    firstResponseTimeoutMs: number;
    operationQueueTimeoutMs: number;
  }>;
}

interface DownloadedSourceFile {
  readonly fileId: string;
  readonly workspaceId: string;
  readonly ownerGeneration: number;
  readonly requestId: string;
  readonly shareGeneration: number;
  readonly browserId: string;
  readonly tabId: string;
  readonly scopeKey: string;
  readonly pageUrl: string;
  readonly sanitizedPageUrl: string;
  readonly pageOrigin: string;
  readonly targetOrigin: string;
  readonly targetUrl: string;
  readonly finalUrl: string;
  readonly sanitizedFinalUrl: string;
  readonly finalOrigin: string;
  readonly selector: string;
  readonly format: DownloadSourceFormat;
  readonly name: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly scratchFilePath: string;
}

interface OpenedArchiveRecord {
  readonly archiveId: string;
  readonly sourceFile: DownloadedSourceFile;
  readonly parentArchiveId: string | null;
  readonly parentEntryId: string | null;
  readonly index: IndexedZipArchive;
  readonly sizeOnDiskBytes: number;
  readonly embeddedByEntryId: Map<string, OpenedArchiveRecord>;
}

interface PlannedImportEntry {
  readonly entryId: string | null;
  readonly archivePath: string | null;
  readonly sizeBytes: number;
  readonly sha256: string | null;
  readonly format: Exclude<DownloadSourceFormat, "zip" | "tgz">;
  readonly mime: IconMimeType;
  readonly name: string;
  readonly category?: string;
  readonly keywords: string[];
  readonly sourceName: string;
}

interface ImportPlanRecord {
  readonly planId: string;
  readonly workspaceId: string;
  readonly ownerGeneration: number;
  readonly requestId: string;
  readonly draftRevision: number;
  readonly shareGeneration: number;
  readonly browserId: string;
  readonly tabId: string;
  readonly scopeKey: string;
  readonly pageUrl: string;
  readonly pageOrigin: string;
  readonly targetOrigin: string;
  readonly targetUrl: string;
  readonly finalOrigin: string;
  readonly finalUrl: string;
  readonly sourceId: string;
  readonly sourceKind: "archive" | "file";
  readonly sourceFile: DownloadedSourceFile;
  readonly archive: OpenedArchiveRecord | null;
  readonly entries: readonly PlannedImportEntry[];
  readonly scratchManifestPath: string;
  readonly scratchManifestBytes: number;
  committed: boolean;
}

interface PackScratchState {
  readonly workspaceId: string;
  readonly scratchDir: string;
  activeOperation: AbortController | null;
  activeOperationName: string | null;
  queueTail: Promise<void>;
  readonly queuedWaiters: Set<AbortController>;
  readonly topLevelDownloads: Map<string, DownloadedSourceFile>;
  readonly archives: Map<string, OpenedArchiveRecord>;
  readonly plans: Map<string, ImportPlanRecord>;
  committedScratchBytes: number;
  inFlightScratchBytes: number;
}

const fetchSourceFileArgsSchema = z.strictObject({
  tabId: z.string().trim().min(1).max(128),
  url: z.string().trim().min(1).max(4000),
  format: z.enum(["zip", "tgz", "svg", "png", "webp", "jpeg"]),
  requestLinkedSiteApproval: z.boolean().optional(),
});

const listArchiveEntriesArgsSchema = z.strictObject({
  fileId: z.string().trim().min(1).max(128),
  entryId: z.string().trim().min(1).max(128).optional(),
  pathPrefix: z.string().max(ARCHIVE_LIMITS.maxRelativePathLength).optional(),
  cursor: z.string().trim().min(1).max(256).optional(),
});

const selectionSchema = z.strictObject({
  entryIds: z.array(z.string().trim().min(1).max(128))
    .min(1, "entryIds must contain at least 1 entryId")
    .max(DOWNLOAD_SOURCE_LIMITS.maxPlanExactEntryIds)
    .refine((ids) => new Set(ids).size === ids.length, "entryIds must be unique")
    .optional(),
  entryPaths: z.array(z.string().trim().min(1).max(ARCHIVE_LIMITS.maxRelativePathLength))
    .min(1, "entryPaths must contain at least 1 archive path")
    .max(DOWNLOAD_SOURCE_LIMITS.maxPlanExactEntryIds)
    .refine((paths) => new Set(paths).size === paths.length, "entryPaths must be unique")
    .optional(),
  includePrefixes: z.array(z.string().max(ARCHIVE_LIMITS.maxRelativePathLength))
    .max(DOWNLOAD_SOURCE_LIMITS.maxPlanRuleItems)
    .optional(),
  excludePrefixes: z.array(z.string().max(ARCHIVE_LIMITS.maxRelativePathLength))
    .max(DOWNLOAD_SOURCE_LIMITS.maxPlanRuleItems)
    .optional(),
  includeGlobs: z.array(z.string().trim().min(1).max(ARCHIVE_LIMITS.maxRelativePathLength))
    .max(DOWNLOAD_SOURCE_LIMITS.maxPlanRuleItems)
    .optional(),
  excludeGlobs: z.array(z.string().trim().min(1).max(ARCHIVE_LIMITS.maxRelativePathLength))
    .max(DOWNLOAD_SOURCE_LIMITS.maxPlanRuleItems)
    .optional(),
  preferFormats: z.array(z.enum(["svg", "png", "webp", "jpeg"]))
    .min(1, "preferFormats must contain at least one of: svg, png, webp, jpeg")
    .max(4)
    .optional(),
  preferVariantFolders: z.array(z.string().max(120))
    .max(DOWNLOAD_SOURCE_LIMITS.maxPlanRuleItems)
    .optional(),
}).superRefine((val, ctx) => {
  const hasExact = val.entryIds !== undefined || val.entryPaths !== undefined;
  const hasRule = val.includePrefixes !== undefined ||
    val.excludePrefixes !== undefined ||
    val.includeGlobs !== undefined ||
    val.excludeGlobs !== undefined ||
    val.preferFormats !== undefined;
  if (val.entryIds !== undefined && val.entryPaths !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["entryPaths"],
      message: "pass either entryIds or entryPaths, not both",
    });
  }
  if (hasExact && hasRule) {
    ctx.addIssue({
      code: "custom",
      message: "cannot mix exact selection (entryIds/entryPaths) with rule filters (includePrefixes/includeGlobs/preferFormats)",
    });
  }
});

type ArchiveSelectionInput = z.infer<typeof selectionSchema>;

const importSourceIconsArgsSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("plan"),
    sourceId: z.string().trim().min(1, "sourceId must be a non-empty archiveId or fileId").max(128),
    selection: selectionSchema.optional(),
  }),
  z.strictObject({
    action: z.literal("commit"),
    planId: z.string().trim().min(1, "planId must be a non-empty plan ID from action:\"plan\"").max(128),
  }),
]);

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function sanitizeProvenanceUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  return `${parsed.origin}${parsed.pathname}`;
}

function formatToMime(format: Exclude<DownloadSourceFormat, "zip" | "tgz">): IconMimeType {
  switch (format) {
    case "svg":
      return "image/svg+xml";
    case "png":
      return "image/png";
    case "webp":
      return "image/webp";
    case "jpeg":
      return "image/jpeg";
  }
}

function formatMiB(bytes: number): string {
  const mib = bytes / (1024 * 1024);
  if (mib >= 10 || Number.isInteger(mib)) return String(Math.round(mib));
  if (mib >= 1) return mib.toFixed(1).replace(/\.0$/u, "");
  return mib.toFixed(2).replace(/0+$/u, "").replace(/\.$/u, "");
}

function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function linkedFileLabel(segment: string): string {
  const words = decodeSegment(segment).replace(/[-_.\s]+/gu, " ").trim().slice(0, 120);
  return words ? `${words[0]!.toUpperCase()}${words.slice(1)}` : "";
}

function iconSearchKeywords(name: string, categoryPath: readonly string[]): string[] {
  const words = [name, ...categoryPath]
    .flatMap((value) => value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((word) => word.length > 1);
  return [...new Set(words)];
}

function safeDownloadDisplayName(finalUrl: string, format: DownloadSourceFormat): string {
  const parsed = new URL(finalUrl);
  const rawLast = parsed.pathname.split("/").filter(Boolean).at(-1) ?? "";
  const decoded = decodeSegment(rawLast).replace(/[\u0000-\u001f\u007f\\/:"*?<>|]/gu, "_").trim();
  if (decoded && decoded !== "." && decoded !== "..") {
    return decoded.slice(0, 120);
  }
  return `download.${format === "jpeg" ? "jpg" : format}`;
}

function isSupportedContentTypeForFormat(contentTypeHeader: string | undefined, format: DownloadSourceFormat): boolean {
  const mediaType = contentTypeHeader?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  switch (format) {
    case "zip":
      return mediaType === "application/zip" ||
        mediaType === "application/x-zip-compressed" ||
        mediaType === "application/octet-stream";
    case "tgz":
      return mediaType === "application/gzip" ||
        mediaType === "application/x-gzip" ||
        mediaType === "application/octet-stream";
    case "svg":
      return mediaType === "image/svg+xml";
    case "png":
      return mediaType === "image/png";
    case "webp":
      return mediaType === "image/webp";
    case "jpeg":
      return mediaType === "image/jpeg";
  }
}

function hasValidFormatSignature(bytes: Uint8Array, format: DownloadSourceFormat): boolean {
  if (!bytes.byteLength) return false;
  switch (format) {
    case "zip":
      if (bytes.byteLength < 4) return false;
      return (bytes[0] === 0x50 && bytes[1] === 0x4b &&
        ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
         (bytes[2] === 0x05 && bytes[3] === 0x06) ||
         (bytes[2] === 0x07 && bytes[3] === 0x08)));
    case "tgz":
      return bytes.byteLength >= 3 && bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 0x08;
    case "png":
      return bytes.byteLength >= 8 &&
        Buffer.from(bytes.subarray(0, 8)).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    case "jpeg":
      return bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case "webp":
      return bytes.byteLength >= 12 &&
        Buffer.from(bytes.subarray(0, 4)).toString("ascii") === "RIFF" &&
        Buffer.from(bytes.subarray(8, 12)).toString("ascii") === "WEBP";
    case "svg": {
      const sample = Buffer.from(bytes.subarray(0, 4096));
      if (sample.includes(0)) return false;
      const text = sample.toString("utf8");
      return /^\uFEFF?\s*(?:<\?xml[\s\S]*?\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg(?:\s|>)/iu.test(text);
    }
  }
}

function normalizeFilterPrefix(rawPrefix: string, fieldName = "prefix"): string[] {
  const trimmed = rawPrefix.trim().replace(/^\/+|\/+$/gu, "");
  if (!trimmed) {
    throw new PackDownloadSourceError(
      "INVALID_INPUT",
      `Invalid selection.${fieldName}: prefix filters cannot be empty strings.`,
    );
  }
  if (trimmed.includes("*") || trimmed.includes("?")) {
    throw new PackDownloadSourceError(
      "INVALID_INPUT",
      `Invalid selection.${fieldName}: "${rawPrefix}" contains wildcards (* or ?). Use selection.includeGlobs or selection.excludeGlobs for wildcard patterns.`,
    );
  }
  if (trimmed.includes("\\") || trimmed.includes(":") || /[\u0000-\u001f\u007f]/u.test(trimmed)) {
    throw new PackDownloadSourceError(
      "INVALID_INPUT",
      `Invalid selection.${fieldName}: prefix filter contains invalid path characters.`,
    );
  }
  const segments = trimmed.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new PackDownloadSourceError(
      "INVALID_INPUT",
      `Invalid selection.${fieldName}: prefix filter contains invalid path segments.`,
    );
  }
  return segments.map(normalizeArchiveComparisonText);
}

function normalizeGlobPattern(rawGlob: string, fieldName: string): string[] {
  const trimmed = rawGlob.trim().replace(/^\/+|\/+$/gu, "");
  if (!trimmed || trimmed.includes("\\") || trimmed.includes(":") || /[\u0000-\u001f\u007f]/u.test(trimmed)) {
    throw new PackDownloadSourceError(
      "INVALID_INPUT",
      `Invalid selection.${fieldName}: glob "${rawGlob}" must be a relative archive path pattern using forward slashes.`,
    );
  }
  const segments = trimmed.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new PackDownloadSourceError(
      "INVALID_INPUT",
      `Invalid selection.${fieldName}: glob "${rawGlob}" contains empty or traversal segments.`,
    );
  }
  return segments.map(normalizeArchiveComparisonText);
}

function matchGlobSegment(pattern: string, text: string): boolean {
  const pLen = pattern.length;
  const tLen = text.length;
  let prev = new Array<boolean>(tLen + 1).fill(false);
  prev[0] = true;
  for (let i = 1; i <= pLen; i++) {
    const ch = pattern[i - 1]!;
    const curr = new Array<boolean>(tLen + 1).fill(false);
    if (ch === "*") {
      curr[0] = prev[0]!;
      for (let j = 1; j <= tLen; j++) {
        curr[j] = prev[j]! || curr[j - 1]!;
      }
    } else {
      for (let j = 1; j <= tLen; j++) {
        curr[j] = prev[j - 1]! && (ch === "?" || ch === text[j - 1]!);
      }
    }
    prev = curr;
  }
  return prev[tLen]!;
}

function matchesGlobSegments(
  entrySegments: readonly string[],
  patternSegments: readonly string[],
): boolean {
  const pLen = patternSegments.length;
  const eLen = entrySegments.length;
  let prev = new Array<boolean>(eLen + 1).fill(false);
  prev[0] = true;
  for (let i = 1; i <= pLen; i++) {
    const pSeg = patternSegments[i - 1]!;
    const curr = new Array<boolean>(eLen + 1).fill(false);
    if (pSeg === "**") {
      curr[0] = prev[0]!;
      for (let j = 1; j <= eLen; j++) {
        curr[j] = prev[j]! || curr[j - 1]!;
      }
    } else {
      for (let j = 1; j <= eLen; j++) {
        curr[j] = prev[j - 1]! && matchGlobSegment(pSeg, entrySegments[j - 1]!);
      }
    }
    prev = curr;
  }
  return prev[eLen]!;
}

function normalizeVariantFolderName(rawFolder: string): string {
  const trimmed = rawFolder.trim();
  if (!trimmed || trimmed.includes("/") || trimmed.includes("\\") || /[\u0000-\u001f\u007f]/u.test(trimmed)) {
    throw new PackDownloadSourceError("INVALID_INPUT", "Variant folder names must be single folder names.");
  }
  return normalizeArchiveComparisonText(trimmed);
}

function matchesPrefixSegments(
  entrySegments: readonly string[],
  prefixSegments: readonly string[],
): boolean {
  if (entrySegments.length < prefixSegments.length) return false;
  for (let i = 0; i < prefixSegments.length; i++) {
    if (entrySegments[i] !== prefixSegments[i]) return false;
  }
  return true;
}

export class PackDownloadSourceService {
  readonly scratchRoot: string;
  private readonly limits: {
    maxZipBytes: number;
    maxStandaloneIconBytes: number;
    maxPackScratchBytes: number;
    maxGlobalScratchBytes: number;
    inactivityTimeoutMs: number;
    firstResponseTimeoutMs: number;
    operationQueueTimeoutMs: number;
  };
  private readonly statesByPack = new Map<string, PackScratchState>();
  private readonly pendingCleanupPaths = new Set<string>();
  private startupCleanupPending = false;
  private handleSequence = 0;

  constructor(private readonly options: PackDownloadSourceServiceOptions) {
    this.scratchRoot = path.resolve(options.userDataDirectory, "pack-download-scratch");
    this.limits = {
      maxZipBytes: options.limits?.maxZipBytes ?? DOWNLOAD_SOURCE_LIMITS.maxZipBytes,
      maxStandaloneIconBytes: options.limits?.maxStandaloneIconBytes ?? DOWNLOAD_SOURCE_LIMITS.maxStandaloneIconBytes,
      maxPackScratchBytes: options.limits?.maxPackScratchBytes ?? DOWNLOAD_SOURCE_LIMITS.maxPackScratchBytes,
      maxGlobalScratchBytes: options.limits?.maxGlobalScratchBytes ?? DOWNLOAD_SOURCE_LIMITS.maxGlobalScratchBytes,
      inactivityTimeoutMs: options.limits?.inactivityTimeoutMs ?? DOWNLOAD_SOURCE_LIMITS.inactivityTimeoutMs,
      firstResponseTimeoutMs: options.limits?.firstResponseTimeoutMs ?? DOWNLOAD_SOURCE_LIMITS.firstResponseTimeoutMs,
      operationQueueTimeoutMs: options.limits?.operationQueueTimeoutMs ?? DOWNLOAD_SOURCE_LIMITS.operationQueueTimeoutMs,
    };
  }

  private globalScratchBytesUsed(): number {
    let total = 0;
    for (const state of this.statesByPack.values()) {
      total += this.scratchBytesUsed(state);
    }
    return total;
  }

  private assertScratchBudgetAvailable(state: PackScratchState, additionalBytes: number): void {
    if (this.scratchBytesUsed(state) + additionalBytes > this.limits.maxPackScratchBytes) {
      throw new PackDownloadSourceError(
        "SCRATCH_LIMIT",
        "This Pack has reached the 1 GiB scratch storage limit.",
        { limitBytes: this.limits.maxPackScratchBytes },
      );
    }
    if (this.globalScratchBytesUsed() + additionalBytes > this.limits.maxGlobalScratchBytes) {
      throw new PackDownloadSourceError(
        "SCRATCH_LIMIT",
        "Download scratch has reached the 2 GiB global storage limit across all Packs.",
        { limitBytes: this.limits.maxGlobalScratchBytes },
      );
    }
  }

  private mintId(prefix: string): string {
    return `${prefix}-${++this.handleSequence}-${randomUUID().replaceAll("-", "").slice(0, 8)}`;
  }

  private async safeDeleteEntry(targetPath: string): Promise<void> {
    if (this.options.removeEntry) {
      await this.options.removeEntry(targetPath);
      return;
    }
    let info;
    try {
      info = await lstat(targetPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    if (info.isSymbolicLink()) {
      // Never follow links or junctions into external targets; remove only the link node itself.
      try {
        await unlink(targetPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EPERM" ||
            (error as NodeJS.ErrnoException).code === "EISDIR") {
          await rmdir(targetPath);
        } else {
          throw error;
        }
      }
      return;
    }
    if (info.isDirectory()) {
      const children = await readdir(targetPath, { withFileTypes: true });
      for (const child of children) {
        await this.safeDeleteEntry(path.join(targetPath, child.name));
      }
      await rmdir(targetPath);
      return;
    }
    await unlink(targetPath);
  }

  private async safeClearDirectoryChildren(directory: string): Promise<void> {
    let info;
    try {
      info = await lstat(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new Error("Download scratch directory is not a regular directory.");
    }
    const canonicalRoot = await realpath(directory);
    const children = await readdir(directory, { withFileTypes: true });
    for (const child of children) {
      const childPath = path.join(directory, child.name);
      const childInfo = await lstat(childPath);
      if (!childInfo.isSymbolicLink()) {
        const canonicalChild = await realpath(childPath);
        const rel = path.relative(canonicalRoot, canonicalChild);
        if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
          throw new Error("Download scratch cleanup path escapes its root.");
        }
      }
      try {
        await this.safeDeleteEntry(childPath);
      } catch (error) {
        this.pendingCleanupPaths.add(childPath);
        throw error;
      }
    }
  }

  async cleanupAtStartup(): Promise<{ ok: boolean }> {
    this.startupCleanupPending = false;
    try {
      await this.safeClearDirectoryChildren(this.scratchRoot);
      this.pendingCleanupPaths.clear();
      return { ok: true };
    } catch {
      this.startupCleanupPending = true;
      return { ok: false };
    }
  }

  hasPendingCleanup(workspaceId?: string): boolean {
    if (this.startupCleanupPending || this.pendingCleanupPaths.size > 0) return true;
    if (workspaceId) {
      const state = this.statesByPack.get(workspaceId);
      if (state && this.pendingCleanupPaths.has(state.scratchDir)) return true;
    }
    return false;
  }

  private async ensureCleanupReady(context: PackDownloadWorkspaceContext): Promise<void> {
    if (!this.hasPendingCleanup(context.workspaceId)) return;
    let failed = false;
    if (this.startupCleanupPending) {
      const res = await this.cleanupAtStartup();
      if (!res.ok) failed = true;
    }
    for (const target of [...this.pendingCleanupPaths]) {
      try {
        await this.safeDeleteEntry(target);
        this.pendingCleanupPaths.delete(target);
      } catch {
        failed = true;
      }
    }
    if (failed || this.hasPendingCleanup(context.workspaceId)) {
      context.onStatusMessage?.("Download cleanup is pending. The files will not be reused.", "failed");
      throw new PackDownloadSourceError(
        "CLEANUP_PENDING",
        "Download cleanup is pending. The files will not be reused.",
      );
    }
  }

  private getOrCreatePackState(workspaceId: string): PackScratchState {
    let state = this.statesByPack.get(workspaceId);
    if (!state) {
      state = {
        workspaceId,
        scratchDir: path.join(this.scratchRoot, randomUUID()),
        activeOperation: null,
        activeOperationName: null,
        queueTail: Promise.resolve(),
        queuedWaiters: new Set(),
        topLevelDownloads: new Map(),
        archives: new Map(),
        plans: new Map(),
        committedScratchBytes: 0,
        inFlightScratchBytes: 0,
      };
      this.statesByPack.set(workspaceId, state);
    }
    return state;
  }

  private scratchBytesUsed(state: PackScratchState): number {
    return state.committedScratchBytes + state.inFlightScratchBytes;
  }

  private abortPackOperations(state: PackScratchState): void {
    state.activeOperation?.abort();
    for (const waiter of state.queuedWaiters) {
      waiter.abort();
    }
  }

  private async runExclusivePackOperation<T>(
    window: ReferenceBrowserWindow,
    operationName: string,
    initialContext: PackDownloadWorkspaceContext,
    fn: (state: PackScratchState, signal: AbortSignal, currentContext: PackDownloadWorkspaceContext) => Promise<T>,
  ): Promise<T> {
    const state = this.getOrCreatePackState(initialContext.workspaceId);
    const previousTail = state.queueTail;
    let releaseQueue!: () => void;
    const myTail = new Promise<void>((resolve) => {
      releaseQueue = resolve;
    });
    state.queueTail = previousTail.then(() => myTail, () => myTail);

    const waiterAbort = new AbortController();
    state.queuedWaiters.add(waiterAbort);
    let timedOut = false;
    let timeoutTimer: NodeJS.Timeout | undefined;
    const onOuterAbort = () => waiterAbort.abort();
    if (initialContext.signal?.aborted) waiterAbort.abort();
    else initialContext.signal?.addEventListener("abort", onOuterAbort, { once: true });

    try {
      await Promise.race([
        previousTail,
        new Promise<void>((_resolve, reject) => {
          const rejectWait = (err: PackDownloadSourceError) => reject(err);
          if (waiterAbort.signal.aborted) {
            rejectWait(new PackDownloadSourceError("CANCELLED", "Operation stopped while waiting."));
            return;
          }
          waiterAbort.signal.addEventListener("abort", () => {
            rejectWait(new PackDownloadSourceError("CANCELLED", "Operation stopped while waiting."));
          }, { once: true });
          timeoutTimer = setTimeout(() => {
            timedOut = true;
            const running = state.activeOperationName ?? "download";
            rejectWait(new PackDownloadSourceError(
              "BUSY",
              `Another ${running} operation for this Pack is running; call again after it finishes.`,
            ));
          }, this.limits.operationQueueTimeoutMs);
        }),
      ]);
    } catch (error) {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      initialContext.signal?.removeEventListener("abort", onOuterAbort);
      state.queuedWaiters.delete(waiterAbort);
      // Release our queue slot immediately when our wait fails, without holding later waiters.
      releaseQueue();
      if (timedOut) throw error;
      throw error;
    }

    if (timeoutTimer) clearTimeout(timeoutTimer);
    initialContext.signal?.removeEventListener("abort", onOuterAbort);
    state.queuedWaiters.delete(waiterAbort);

    const latestContext = this.options.resolveWorkspaceContext(window);
    if (!latestContext || latestContext.workspaceId !== initialContext.workspaceId ||
        latestContext.ownerGeneration !== initialContext.ownerGeneration) {
      releaseQueue();
      throw new PackDownloadSourceError("STALE_HANDLE", "The Pack workspace changed before this operation could start.");
    }

    try {
      await this.ensureCleanupReady(latestContext);
    } catch (error) {
      releaseQueue();
      throw error;
    }

    const controller = new AbortController();
    state.activeOperation = controller;
    state.activeOperationName = operationName;
    const onActiveOuterAbort = () => controller.abort();
    if (latestContext.signal?.aborted) controller.abort();
    else latestContext.signal?.addEventListener("abort", onActiveOuterAbort, { once: true });

    try {
      return await fn(state, controller.signal, latestContext);
    } finally {
      latestContext.signal?.removeEventListener("abort", onActiveOuterAbort);
      if (state.activeOperation === controller) {
        state.activeOperation = null;
        state.activeOperationName = null;
      }
      releaseQueue();
    }
  }

  cancelActiveForPack(workspaceId: string): void {
    const state = this.statesByPack.get(workspaceId);
    if (state) this.abortPackOperations(state);
  }

  async endRequest(workspaceId: string, requestId: string): Promise<void> {
    const state = this.statesByPack.get(workspaceId);
    if (!state) return;
    this.abortPackOperations(state);

    const filesToDelete = new Set<string>();
    for (const [planId, plan] of state.plans.entries()) {
      if (plan.requestId === requestId) {
        filesToDelete.add(plan.scratchManifestPath);
        state.committedScratchBytes = Math.max(0, state.committedScratchBytes - plan.scratchManifestBytes);
        state.plans.delete(planId);
      }
    }
    for (const [archiveId, archive] of state.archives.entries()) {
      if (archive.sourceFile.requestId === requestId) {
        if (archive.parentArchiveId !== null) {
          filesToDelete.add(archive.index.scratchFilePath);
          state.committedScratchBytes = Math.max(0, state.committedScratchBytes - archive.sizeOnDiskBytes);
        }
        state.archives.delete(archiveId);
      }
    }
    for (const [fileId, file] of state.topLevelDownloads.entries()) {
      if (file.requestId === requestId) {
        filesToDelete.add(file.scratchFilePath);
        state.committedScratchBytes = Math.max(0, state.committedScratchBytes - file.sizeBytes);
        state.topLevelDownloads.delete(fileId);
      }
    }

    for (const filePath of filesToDelete) {
      try {
        await this.safeDeleteEntry(filePath);
      } catch {
        this.pendingCleanupPaths.add(filePath);
      }
    }

    if (!state.topLevelDownloads.size && !state.archives.size && !state.plans.size) {
      await this.removePackScratchDir(state);
    }
  }

  async onShareChanged(workspaceId: string): Promise<void> {
    const state = this.statesByPack.get(workspaceId);
    if (!state) return;
    this.abortPackOperations(state);
    await this.clearPackScratchHandles(state);
  }

  async onTabNavigated(workspaceId: string, tabId: string): Promise<void> {
    const state = this.statesByPack.get(workspaceId);
    if (!state) return;
    this.abortPackOperations(state);
    const filesToDelete = new Set<string>();
    for (const [planId, plan] of state.plans.entries()) {
      if (plan.tabId === tabId) {
        filesToDelete.add(plan.scratchManifestPath);
        state.committedScratchBytes = Math.max(0, state.committedScratchBytes - plan.scratchManifestBytes);
        state.plans.delete(planId);
      }
    }
    for (const [archiveId, archive] of state.archives.entries()) {
      if (archive.sourceFile.tabId === tabId) {
        if (archive.parentArchiveId !== null) {
          filesToDelete.add(archive.index.scratchFilePath);
          state.committedScratchBytes = Math.max(0, state.committedScratchBytes - archive.sizeOnDiskBytes);
        }
        state.archives.delete(archiveId);
      }
    }
    for (const [fileId, file] of state.topLevelDownloads.entries()) {
      if (file.tabId === tabId) {
        filesToDelete.add(file.scratchFilePath);
        state.committedScratchBytes = Math.max(0, state.committedScratchBytes - file.sizeBytes);
        state.topLevelDownloads.delete(fileId);
      }
    }
    for (const filePath of filesToDelete) {
      try {
        await this.safeDeleteEntry(filePath);
      } catch {
        this.pendingCleanupPaths.add(filePath);
      }
    }
  }

  async onSiteRevoked(scopeKeyOrOrigin: string): Promise<void> {
    for (const state of this.statesByPack.values()) {
      let affected = false;
      for (const file of state.topLevelDownloads.values()) {
        if (file.scopeKey === scopeKeyOrOrigin ||
            file.pageOrigin === scopeKeyOrOrigin ||
            file.targetOrigin === scopeKeyOrOrigin ||
            file.finalOrigin === scopeKeyOrOrigin) {
          affected = true;
          break;
        }
      }
      if (affected) {
        this.abortPackOperations(state);
        await this.clearPackScratchHandles(state);
      }
    }
  }

  async closePack(workspaceId: string): Promise<void> {
    const state = this.statesByPack.get(workspaceId);
    if (!state) return;
    this.abortPackOperations(state);
    await this.clearPackScratchHandles(state);
    this.statesByPack.delete(workspaceId);
  }

  async deletePack(workspaceId: string): Promise<void> {
    await this.closePack(workspaceId);
  }

  private async clearPackScratchHandles(state: PackScratchState): Promise<void> {
    state.plans.clear();
    state.archives.clear();
    state.topLevelDownloads.clear();
    state.committedScratchBytes = 0;
    await this.removePackScratchDir(state);
  }

  private async removePackScratchDir(state: PackScratchState): Promise<void> {
    try {
      await this.safeDeleteEntry(state.scratchDir);
      this.pendingCleanupPaths.delete(state.scratchDir);
    } catch {
      this.pendingCleanupPaths.add(state.scratchDir);
    }
  }

  private requireActiveContext(window: ReferenceBrowserWindow): PackDownloadWorkspaceContext {
    const context = this.options.resolveWorkspaceContext(window);
    if (!context) {
      throw new PackDownloadSourceError("STALE_HANDLE", "Open an icon Pack workspace before using download tools.");
    }
    return context;
  }

  private assertBoundSiteApprovalsCurrent(
    window: ReferenceBrowserWindow,
    bound: { scopeKey: string; pageOrigin: string; targetOrigin: string; targetUrl: string; finalOrigin: string; finalUrl: string; tabId: string; browserId: string; shareGeneration: number; pageUrl: string },
  ): void {
    let pageCtx: PackDownloadPageContext;
    try {
      pageCtx = this.options.browserHost.getPackDownloadPageContext(window, bound.tabId);
    } catch {
      throw new PackDownloadSourceError("STALE_HANDLE", "The shared browser page is no longer available.");
    }
    if (pageCtx.denied) {
      throw new PackDownloadSourceError("SITE_DENIED", "This site is not allowed for this Pack.", {
        host: new URL(pageCtx.origin).hostname,
      });
    }
    if (!pageCtx.approved) {
      throw new PackDownloadSourceError("SOURCE_NOT_APPROVED", "This site is not allowed for this Pack.", {
        host: new URL(pageCtx.origin).hostname,
      });
    }
    if (pageCtx.browserId !== bound.browserId ||
        pageCtx.generation !== bound.shareGeneration ||
        pageCtx.pageUrl !== bound.pageUrl) {
      throw new PackDownloadSourceError("STALE_HANDLE", "The shared browser page changed. Re-check the page and try again.");
    }
    if (this.options.browserHost.isSiteDeniedForPack(window, bound.scopeKey, bound.targetOrigin)) {
      throw new PackDownloadSourceError("SITE_DENIED", "The download site is not allowed for this Pack.", {
        host: new URL(bound.targetOrigin).hostname,
      });
    }
    if (!this.options.browserHost.isPackDownloadOriginPermitted(
      window,
      bound.scopeKey,
      bound.pageUrl,
      bound.targetUrl,
    )) {
      throw new PackDownloadSourceError("SOURCE_NOT_APPROVED", "The download site is no longer allowed for this Pack.", {
        host: new URL(bound.targetOrigin).hostname,
      });
    }
    if (bound.finalOrigin !== bound.targetOrigin) {
      if (this.options.browserHost.isSiteDeniedForPack(window, bound.scopeKey, bound.finalOrigin)) {
        throw new PackDownloadSourceError("SITE_DENIED", "The download site is not allowed for this Pack.", {
          host: new URL(bound.finalOrigin).hostname,
        });
      }
      if (!this.options.browserHost.isPackDownloadOriginPermitted(
        window,
        bound.scopeKey,
        bound.targetUrl,
        bound.finalUrl,
      )) {
        throw new PackDownloadSourceError("REDIRECT_BLOCKED", "The download host is no longer permitted for this Pack.", {
          host: new URL(bound.finalOrigin).hostname,
        });
      }
    }
  }

  private summarizePackHandles(state: PackScratchState): {
    downloadedFiles: Array<{
      fileId: string;
      name: string;
      format: DownloadSourceFormat;
      sizeBytes: number;
      archiveId: string | null;
    }>;
    openArchives: Array<{
      archiveId: string;
      fileId: string;
      name: string;
      parentArchiveId?: string;
      entryCount: number;
    }>;
  } {
    const archivesByFileId = new Map<string, string>();
    for (const archive of state.archives.values()) {
      if (archive.parentArchiveId === null) {
        archivesByFileId.set(archive.sourceFile.fileId, archive.archiveId);
      }
    }
    return {
      downloadedFiles: [...state.topLevelDownloads.values()].map((file) => ({
        fileId: file.fileId,
        name: file.name,
        format: file.format,
        sizeBytes: file.sizeBytes,
        archiveId: archivesByFileId.get(file.fileId) ?? null,
      })),
      openArchives: [...state.archives.values()].map((archive) => {
        const parent = archive.parentArchiveId ? state.archives.get(archive.parentArchiveId) : undefined;
        const memberName = parent && archive.parentEntryId
          ? parent.index.entriesById.get(archive.parentEntryId)?.path ?? archive.sourceFile.name
          : archive.sourceFile.name;
        return {
          archiveId: archive.archiveId,
          fileId: archive.sourceFile.fileId,
          name: memberName,
          ...(archive.parentArchiveId ? { parentArchiveId: archive.parentArchiveId } : {}),
          entryCount: archive.index.entries.length,
        };
      }),
    };
  }

  async fetchSourceFile(
    window: ReferenceBrowserWindow,
    rawArgs: unknown,
    toolCallId?: string,
  ): Promise<{
    ok: true;
    fileId: string;
    name: string;
    format: DownloadSourceFormat;
    sizeBytes: number;
    downloadedFiles: Array<{
      fileId: string;
      name: string;
      format: DownloadSourceFormat;
      sizeBytes: number;
      archiveId: string | null;
    }>;
  }> {
    const args = fetchSourceFileArgsSchema.parse(rawArgs);
    const initialContext = this.requireActiveContext(window);

    return this.runExclusivePackOperation(window, "download", initialContext, async (state, signal, context) => {
      if (state.topLevelDownloads.size >= DOWNLOAD_SOURCE_LIMITS.maxTopLevelDownloads) {
        throw new PackDownloadSourceError(
          "SCRATCH_LIMIT",
          "This Pack has reached the 4-download scratch limit.",
          { limit: DOWNLOAD_SOURCE_LIMITS.maxTopLevelDownloads },
        );
      }

      let parsedTarget: URL;
      try {
        parsedTarget = new URL(args.url);
      } catch {
        throw new PackDownloadSourceError("INVALID_INPUT", "Use a valid public HTTP or HTTPS URL.");
      }
      if ((parsedTarget.protocol !== "http:" && parsedTarget.protocol !== "https:") ||
          parsedTarget.username || parsedTarget.password) {
        throw new PackDownloadSourceError("INVALID_INPUT", "Use an HTTP or HTTPS URL without embedded credentials.");
      }
      if (!isAllowedPublicReferenceUrl(parsedTarget.href) || isPrivateOrLoopbackHost(parsedTarget.hostname)) {
        throw new PackDownloadSourceError("REDIRECT_BLOCKED", "Private or loopback download hosts are blocked.", {
          host: parsedTarget.hostname,
        });
      }

      let pageCtx: PackDownloadPageContext;
      try {
        pageCtx = this.options.browserHost.getPackDownloadPageContext(window, args.tabId);
      } catch (error) {
        throw new PackDownloadSourceError(
          "STALE_HANDLE",
          error instanceof Error ? error.message : "The shared browser tab is not available.",
        );
      }
      if (pageCtx.denied) {
        throw new PackDownloadSourceError("SITE_DENIED", "This site is not allowed for this Pack.", {
          host: new URL(pageCtx.origin).hostname,
        });
      }
      if (!pageCtx.approved) {
        throw new PackDownloadSourceError("SOURCE_NOT_APPROVED", "Allow this site for the Pack before downloading.", {
          host: new URL(pageCtx.origin).hostname,
        });
      }

      initialContext.onStatusMessage?.(
        `Resolving the approved download link for ${safeDownloadDisplayName(parsedTarget.href, args.format)}.`,
        "running",
      );
      if (toolCallId) initialContext.onToolStatus?.(initialContext.requestId, toolCallId, "Resolving download link");
      const matchedLink = await this.options.browserHost.findPackDownloadLink(
        window,
        args.tabId,
        parsedTarget.href,
      );
      if (!matchedLink) {
        throw new PackDownloadSourceError(
          "LINK_NOT_FOUND",
          "The requested download URL was not found as a link in the shared page.",
          { host: parsedTarget.hostname },
        );
      }

      const targetOrigin = parsedTarget.origin;
      if (new URL(pageCtx.pageUrl).protocol === "https:" && parsedTarget.protocol === "http:") {
        throw new PackDownloadSourceError(
          "REDIRECT_BLOCKED",
          "Downgrading from HTTPS to HTTP is not allowed.",
          { host: parsedTarget.hostname },
        );
      }

      if (this.options.browserHost.isSiteDeniedForPack(window, pageCtx.scopeKey, targetOrigin)) {
        throw new PackDownloadSourceError("SITE_DENIED", "This site is not allowed for this Pack.", {
          host: parsedTarget.hostname,
        });
      }

      const alreadyPermitted = this.options.browserHost.isPackDownloadOriginPermitted(
        window,
        pageCtx.scopeKey,
        pageCtx.origin,
        targetOrigin,
      );
      if (!alreadyPermitted) {
        if (!args.requestLinkedSiteApproval) {
          throw new PackDownloadSourceError("SOURCE_NOT_APPROVED", "This site is not allowed for this Pack.", {
            host: parsedTarget.hostname,
          });
        }
        await this.ensureOriginApprovedForPackDownload({
          window,
          scopeKey: pageCtx.scopeKey,
          origin: targetOrigin,
          hostname: parsedTarget.hostname,
          tabId: args.tabId,
          pageCtx,
          context,
          signal,
          staleErrorCode: "STALE_HANDLE",
          staleMessage: "The Pack workspace changed before download.",
        });
      }

      if (signal.aborted) {
        throw new PackDownloadSourceError("CANCELLED", "Download stopped.");
      }
      const afterApprovalPage = this.options.browserHost.getPackDownloadPageContext(window, args.tabId);
      if (afterApprovalPage.browserId !== pageCtx.browserId ||
          afterApprovalPage.generation !== pageCtx.generation ||
          afterApprovalPage.pageUrl !== pageCtx.pageUrl ||
          afterApprovalPage.denied ||
          !afterApprovalPage.approved) {
        throw new PackDownloadSourceError("STALE_HANDLE", "The shared browser page changed before download.");
      }

      const maxFileBytes = isArchiveFormat(args.format)
        ? this.limits.maxZipBytes
        : this.limits.maxStandaloneIconBytes;
      const permittedOrigins = new Set<string>(
        this.options.browserHost.getPackDownloadPermittedOrigins(
          window,
          pageCtx.scopeKey,
          pageCtx.origin,
        ),
      );
      permittedOrigins.add(pageCtx.origin);
      permittedOrigins.add(targetOrigin);
      const approvedRedirectOrigins = new Set<string>();

      await mkdir(this.scratchRoot, { recursive: true, mode: 0o700 });
      await mkdir(state.scratchDir, { recursive: true, mode: 0o700 });
      const fileId = this.mintId("file");
      const tempPath = path.join(state.scratchDir, `${fileId}.part`);
      const finalPath = path.join(state.scratchDir, `${fileId}.bin`);
      const displayName = safeDownloadDisplayName(parsedTarget.href, args.format);

      if (!this.options.fileDownloadSandbox) {
        if (this.options.hostDownloadForTests ||
            this.options.browserHost.getDownloadTransportOptions?.(window)?.iconHopTransport) {
          const transport = this.options.browserHost.getDownloadTransportOptions?.(window) ?? {};
          const result = await this.downloadWithRedirects({
            initialUrl: matchedLink.matchedUrl,
            referringProtocol: new URL(pageCtx.pageUrl).protocol,
            permittedOrigins,
            maxFileBytes,
            state,
            format: args.format,
            displayName,
            destinationPath: tempPath,
            signal,
            dnsLookup: transport.dnsLookup,
            iconHopTransport: transport.iconHopTransport,
            createConnection: transport.createConnection,
            onProgress: () => {},
            isOriginPermitted: (origin, url) =>
              permittedOrigins.has(origin) ||
              this.options.browserHost.isPackDownloadOriginPermitted(
                window, pageCtx.scopeKey, matchedLink.matchedUrl, url),
            approveRedirectOrigin: async (origin, hostname) => {
              await this.ensureOriginApprovedForPackDownload({
                window, scopeKey: pageCtx.scopeKey, origin, hostname,
                tabId: args.tabId, pageCtx, context, signal,
                staleErrorCode: "CANCELLED",
                staleMessage: "The Pack workspace changed during download.",
              }).catch((error) => {
                initialContext.onStatusMessage?.(
                  `Download failed: ${error instanceof Error ? error.message : "The download did not complete."}`,
                  "failed",
                );
                throw error;
              });
              approvedRedirectOrigins.add(origin);
            },
            assertStillCurrent: () => {},
          });
          const downloadedBytes = await readFile(tempPath);
          if (downloadedBytes.byteLength !== result.sizeBytes ||
              sha256Hex(downloadedBytes) !== result.sha256 ||
              !hasValidFormatSignature(downloadedBytes, args.format)) {
            throw new PackDownloadSourceError("FILE_TYPE_UNSUPPORTED", "The downloaded file is invalid.");
          }
          const finalParsed = new URL(result.finalUrl);
          const currentPage = this.options.browserHost.getPackDownloadPageContext(window, args.tabId);
          if (currentPage.denied || !currentPage.approved) {
            await this.safeDeleteEntry(tempPath).catch(() => undefined);
            throw new PackDownloadSourceError("SITE_DENIED", "This site is not allowed for this Pack.", {
              host: new URL(currentPage.origin).hostname,
            });
          }
          this.assertBoundSiteApprovalsCurrent(window, {
            scopeKey: pageCtx.scopeKey,
            pageOrigin: pageCtx.origin,
            targetOrigin,
            targetUrl: matchedLink.matchedUrl,
            finalOrigin: finalParsed.origin,
            finalUrl: result.finalUrl,
            tabId: args.tabId,
            browserId: pageCtx.browserId,
            shareGeneration: pageCtx.generation,
            pageUrl: pageCtx.pageUrl,
          });
          await rename(tempPath, finalPath);
          const record: DownloadedSourceFile = {
            fileId, workspaceId: context.workspaceId, ownerGeneration: context.ownerGeneration,
            requestId: context.requestId, shareGeneration: pageCtx.generation,
            browserId: pageCtx.browserId, tabId: args.tabId, scopeKey: pageCtx.scopeKey,
            pageUrl: pageCtx.pageUrl, sanitizedPageUrl: sanitizeProvenanceUrl(pageCtx.pageUrl),
            pageOrigin: pageCtx.origin, targetOrigin, targetUrl: matchedLink.matchedUrl,
            finalUrl: result.finalUrl, sanitizedFinalUrl: sanitizeProvenanceUrl(result.finalUrl),
            finalOrigin: finalParsed.origin, selector: matchedLink.selector, format: args.format,
            name: safeDownloadDisplayName(result.finalUrl, args.format), sizeBytes: result.sizeBytes,
            sha256: result.sha256, scratchFilePath: finalPath,
          };
          state.topLevelDownloads.set(fileId, record);
          state.committedScratchBytes += result.sizeBytes;
          return {
            ok: true, fileId, name: record.name, format: args.format,
            sizeBytes: record.sizeBytes,
            downloadedFiles: this.summarizePackHandles(state).downloadedFiles,
          };
        }
        throw new PackDownloadSourceError(
          "DOWNLOAD_FAILED",
          "The sandbox file download worker is unavailable.",
        );
      }
      context.onStatusMessage?.(`Downloading ${displayName} in the sandbox.`, "running");
      let result: Awaited<ReturnType<NonNullable<typeof this.options.fileDownloadSandbox>["download"]>>;
      try {
        result = await this.options.fileDownloadSandbox.download({
          url: matchedLink.matchedUrl,
          format: args.format,
          maxBytes: maxFileBytes,
          destinationPath: tempPath,
          signal,
          onExecutionStarted: () => {
            if (toolCallId) {
              context.onToolExecutionContext?.(context.requestId, toolCallId, "sandbox");
            }
          },
          onProgress: (progress) => {
            if (progress.phase === "approval") {
              context.onStatusMessage?.(`Waiting for download approval for ${displayName}.`, "running");
              if (toolCallId) context.onToolStatus?.(context.requestId, toolCallId, "Waiting for approval");
            } else if (progress.phase === "starting") {
              context.onStatusMessage?.(`Starting the sandbox for ${displayName}.`, "running");
              if (toolCallId) context.onToolStatus?.(context.requestId, toolCallId, "Starting sandbox");
            } else if (progress.phase === "downloading") {
              const amount = formatDownloadBytes(progress.bytes ?? 0) +
                (progress.totalBytes === undefined
                  ? " received"
                  : ` of ${formatDownloadBytes(progress.totalBytes)}`);
              context.onStatusMessage?.(`Downloading ${displayName}: ${amount}.`, "running");
              if (toolCallId) {
                context.onToolProgress?.(
                  toolCallId,
                  progress.bytes ?? 0,
                  progress.totalBytes,
                  "bytes",
                );
              }
            }
          },
          authorizeOrigin: async (request) => {
          const parsedRequest = new URL(request.url);
          if (!isAllowedPublicReferenceUrl(request.url) ||
              isPrivateOrLoopbackHost(parsedRequest.hostname) ||
              (new URL(pageCtx.pageUrl).protocol === "https:" && parsedRequest.protocol === "http:")) {
            throw new PackDownloadSourceError(
              "REDIRECT_BLOCKED",
              "The download left permitted public hosts.",
              { host: request.hostname },
            );
          }
          const originPermitted = permittedOrigins.has(request.origin) ||
            this.options.browserHost.isPackDownloadOriginPermitted(
              window,
              pageCtx.scopeKey,
              matchedLink.matchedUrl,
              request.url,
            );
          if (!originPermitted) {
            await this.ensureOriginApprovedForPackDownload({
              window,
              scopeKey: pageCtx.scopeKey,
              origin: request.origin,
              hostname: request.hostname,
              tabId: args.tabId,
              pageCtx,
              context,
              signal,
              staleErrorCode: "CANCELLED",
              staleMessage: "The Pack workspace changed during download.",
            });
            approvedRedirectOrigins.add(request.origin);
          }
          const latest = this.options.resolveWorkspaceContext(window);
          if (!latest || latest.workspaceId !== context.workspaceId ||
              latest.ownerGeneration !== context.ownerGeneration) {
            throw new PackDownloadSourceError("CANCELLED", "The Pack workspace changed during download.");
          }
          this.assertBoundSiteApprovalsCurrent(window, {
            scopeKey: pageCtx.scopeKey,
            pageOrigin: pageCtx.origin,
            targetOrigin,
            targetUrl: matchedLink.matchedUrl,
            finalOrigin: targetOrigin,
            finalUrl: matchedLink.matchedUrl,
            tabId: args.tabId,
            browserId: pageCtx.browserId,
            shareGeneration: pageCtx.generation,
            pageUrl: pageCtx.pageUrl,
          });
          for (const redirectOrigin of approvedRedirectOrigins) {
            if (this.options.browserHost.isSiteDeniedForPack(window, pageCtx.scopeKey, redirectOrigin)) {
              throw new PackDownloadSourceError("SITE_DENIED", "The download site is not allowed for this Pack.", {
                host: new URL(redirectOrigin).hostname,
              });
            }
            if (!this.options.browserHost.isPackDownloadOriginPermitted(
              window,
              pageCtx.scopeKey,
              pageCtx.origin,
              redirectOrigin,
            )) {
              throw new PackDownloadSourceError("REDIRECT_BLOCKED", "The download host is no longer permitted for this Pack.", {
                host: new URL(redirectOrigin).hostname,
              });
            }
          }
          if (this.options.browserHost.isSiteDeniedForPack(window, pageCtx.scopeKey, request.origin) ||
              (!permittedOrigins.has(request.origin) &&
               !this.options.browserHost.isPackDownloadOriginPermitted(
                 window, pageCtx.scopeKey, matchedLink.matchedUrl, request.url))) {
            throw new PackDownloadSourceError("SITE_DENIED", "The download site is not allowed for this Pack.", {
              host: request.hostname,
            });
          }
        },
        });
      } catch (error) {
        throw coerceSandboxDownloadError(error, signal);
      }
      context.onStatusMessage?.(`Downloaded ${displayName}. Checking the file.`, "running");
      if (toolCallId) context.onToolStatus?.(context.requestId, toolCallId, "Checking downloaded file");
      const downloadedBytes = await readFile(tempPath).catch(() => null);
      if (!downloadedBytes ||
          downloadedBytes.byteLength !== result.sizeBytes ||
          sha256Hex(downloadedBytes) !== result.sha256 ||
          downloadedBytes.byteLength > maxFileBytes ||
          !hasValidFormatSignature(downloadedBytes, args.format)) {
        await this.safeDeleteEntry(tempPath).catch(() => undefined);
        throw new PackDownloadSourceError(
          "FILE_TYPE_UNSUPPORTED",
          "The sandbox returned invalid or unexpected file output.",
        );
      }

      const finalParsed = new URL(result.finalUrl);
      try {
        const latest = this.options.resolveWorkspaceContext(window);
        if (!latest || latest.workspaceId !== context.workspaceId ||
            latest.ownerGeneration !== context.ownerGeneration) {
          throw new PackDownloadSourceError("CANCELLED", "The Pack workspace changed during download.");
        }
        this.assertBoundSiteApprovalsCurrent(window, {
          scopeKey: pageCtx.scopeKey,
          pageOrigin: pageCtx.origin,
          targetOrigin,
          targetUrl: matchedLink.matchedUrl,
          finalOrigin: finalParsed.origin,
          finalUrl: result.finalUrl,
          tabId: args.tabId,
          browserId: pageCtx.browserId,
          shareGeneration: pageCtx.generation,
          pageUrl: pageCtx.pageUrl,
        });
        await rename(tempPath, finalPath);
      } catch (error) {
        await this.safeDeleteEntry(tempPath).catch(() => undefined);
        if (error instanceof PackDownloadSourceError) throw error;
        throw new PackDownloadSourceError(
          "DOWNLOAD_FAILED",
          error instanceof Error ? error.message : "Could not save downloaded file to scratch.",
        );
      }
      const finalName = safeDownloadDisplayName(result.finalUrl, args.format);
      const record: DownloadedSourceFile = {
        fileId,
        workspaceId: context.workspaceId,
        ownerGeneration: context.ownerGeneration,
        requestId: context.requestId,
        shareGeneration: pageCtx.generation,
        browserId: pageCtx.browserId,
        tabId: args.tabId,
        scopeKey: pageCtx.scopeKey,
        pageUrl: pageCtx.pageUrl,
        sanitizedPageUrl: sanitizeProvenanceUrl(pageCtx.pageUrl),
        pageOrigin: pageCtx.origin,
        targetOrigin,
        targetUrl: matchedLink.matchedUrl,
        finalUrl: result.finalUrl,
        sanitizedFinalUrl: sanitizeProvenanceUrl(result.finalUrl),
        finalOrigin: finalParsed.origin,
        selector: matchedLink.selector,
        format: args.format,
        name: finalName,
        sizeBytes: result.sizeBytes,
        sha256: result.sha256,
        scratchFilePath: finalPath,
      };
      state.topLevelDownloads.set(fileId, record);
      state.committedScratchBytes += result.sizeBytes;

      return {
        ok: true,
        fileId,
        name: finalName,
        format: args.format,
        sizeBytes: result.sizeBytes,
        downloadedFiles: this.summarizePackHandles(state).downloadedFiles,
      };
    });
  }

  private async ensureOriginApprovedForPackDownload(params: {
    window: ReferenceBrowserWindow;
    scopeKey: string;
    origin: string;
    hostname: string;
    tabId: string;
    pageCtx: PackDownloadPageContext;
    context: PackDownloadWorkspaceContext;
    signal: AbortSignal;
    staleErrorCode: "STALE_HANDLE" | "CANCELLED";
    staleMessage: string;
  }): Promise<void> {
    if (this.options.browserHost.isSiteDeniedForPack(params.window, params.scopeKey, params.origin)) {
      throw new PackDownloadSourceError("SITE_DENIED", "This site is not allowed for this Pack.", {
        host: params.hostname,
      });
    }
    try {
      await this.options.browserHost.ensurePackOriginApproved(
        params.window,
        params.origin,
        params.scopeKey,
      );
    } catch (error) {
      if (error instanceof PackDownloadSourceError) throw error;
      if (params.signal.aborted) {
        throw new PackDownloadSourceError("CANCELLED", "Download stopped.");
      }
      const latest = this.options.resolveWorkspaceContext(params.window);
      if (!latest || latest.workspaceId !== params.context.workspaceId ||
          latest.ownerGeneration !== params.context.ownerGeneration) {
        throw new PackDownloadSourceError(params.staleErrorCode, params.staleMessage);
      }
      let afterPage: PackDownloadPageContext;
      try {
        afterPage = this.options.browserHost.getPackDownloadPageContext(params.window, params.tabId);
      } catch {
        throw new PackDownloadSourceError("STALE_HANDLE", "The shared browser page is no longer available.");
      }
      if (afterPage.browserId !== params.pageCtx.browserId ||
          afterPage.generation !== params.pageCtx.generation ||
          afterPage.pageUrl !== params.pageCtx.pageUrl ||
          afterPage.denied ||
          !afterPage.approved) {
        throw new PackDownloadSourceError("STALE_HANDLE", "The shared browser page changed. Re-check the page and try again.");
      }
      if (this.options.browserHost.isSiteDeniedForPack(params.window, params.scopeKey, params.origin)) {
        throw new PackDownloadSourceError("SITE_DENIED", "This site is not allowed for this Pack.", {
          host: params.hostname,
        });
      }
      if (error instanceof Error && error.name === "BrowserOriginApprovalTimeoutError") {
        throw new PackDownloadSourceError("TIMEOUT", error.message, {
          host: params.hostname,
        });
      }
      throw new PackDownloadSourceError("SOURCE_NOT_APPROVED", "This site is not allowed for this Pack.", {
        host: params.hostname,
      });
    }
    if (params.signal.aborted) {
      throw new PackDownloadSourceError("CANCELLED", "Download stopped.");
    }
    const latest = this.options.resolveWorkspaceContext(params.window);
    if (!latest || latest.workspaceId !== params.context.workspaceId ||
        latest.ownerGeneration !== params.context.ownerGeneration) {
      throw new PackDownloadSourceError(params.staleErrorCode, params.staleMessage);
    }
    let afterPage: PackDownloadPageContext;
    try {
      afterPage = this.options.browserHost.getPackDownloadPageContext(params.window, params.tabId);
    } catch {
      throw new PackDownloadSourceError("STALE_HANDLE", "The shared browser page is no longer available.");
    }
    if (afterPage.browserId !== params.pageCtx.browserId ||
        afterPage.generation !== params.pageCtx.generation ||
        afterPage.pageUrl !== params.pageCtx.pageUrl ||
        afterPage.denied ||
        !afterPage.approved) {
      throw new PackDownloadSourceError("STALE_HANDLE", "The shared browser page changed. Re-check the page and try again.");
    }
    if (this.options.browserHost.isSiteDeniedForPack(params.window, params.scopeKey, params.origin)) {
      throw new PackDownloadSourceError("SITE_DENIED", "This site is not allowed for this Pack.", {
        host: params.hostname,
      });
    }
    if (!this.options.browserHost.isPackDownloadOriginPermitted(
      params.window,
      params.scopeKey,
      params.pageCtx.origin,
      params.origin,
    )) {
      throw new PackDownloadSourceError("SOURCE_NOT_APPROVED", "This site is not allowed for this Pack.", {
        host: params.hostname,
      });
    }
  }

  private async downloadWithRedirects(params: {
    initialUrl: string;
    referringProtocol: string;
    permittedOrigins: ReadonlySet<string>;
    maxFileBytes: number;
    state: PackScratchState;
    format: DownloadSourceFormat;
    displayName: string;
    destinationPath: string;
    signal: AbortSignal;
    dnsLookup?: ((
      hostname: string,
      options: { all: true; verbatim: true },
    ) => Promise<Array<{ address: string; family: number }>>) | undefined;
    iconHopTransport?: ((request: {
      url: URL;
      remainingBudget: number;
      name: string;
      signal?: AbortSignal | undefined;
    }) => Promise<{
      status: number;
      headers: Record<string, string | undefined>;
      body?: Uint8Array;
    }>) | undefined;
    createConnection?: http.ClientRequestArgs["createConnection"];
    onProgress: (receivedBytes: number, totalBytes: number | null) => void;
    isOriginPermitted?: (origin: string, url: string) => boolean;
    approveRedirectOrigin?: (origin: string, hostname: string) => Promise<void>;
    assertStillCurrent: () => void;
  }): Promise<{ finalUrl: string; sizeBytes: number; sha256: string }> {
    let currentUrl = params.initialUrl;
    let sawHttps = params.referringProtocol === "https:";
    const lookupFn = params.dnsLookup ?? ((hostname, opts) => dns.lookup(hostname, opts));

    for (let hop = 0; hop <= DOWNLOAD_SOURCE_LIMITS.maxRedirects; hop++) {
      if (params.signal.aborted) {
        throw new PackDownloadSourceError("CANCELLED", "Download stopped.");
      }
      params.assertStillCurrent();

      let parsed: URL;
      try {
        parsed = new URL(currentUrl);
      } catch {
        throw new PackDownloadSourceError("REDIRECT_BLOCKED", "The download redirected to an invalid URL.");
      }
      if (!isAllowedPublicReferenceUrl(currentUrl) || isPrivateOrLoopbackHost(parsed.hostname)) {
        throw new PackDownloadSourceError("REDIRECT_BLOCKED", "The download left permitted public hosts.", {
          host: parsed.hostname,
        });
      }
      if (sawHttps && parsed.protocol === "http:") {
        throw new PackDownloadSourceError("REDIRECT_BLOCKED", "The download attempted an insecure HTTP downgrade.", {
          host: parsed.hostname,
        });
      }
      const originPermitted = params.isOriginPermitted
        ? params.isOriginPermitted(parsed.origin, parsed.href)
        : params.permittedOrigins.has(parsed.origin);
      if (!originPermitted) {
        if (!params.approveRedirectOrigin) {
          throw new PackDownloadSourceError("REDIRECT_BLOCKED", "The download redirected outside the permitted sites.", {
            host: parsed.hostname,
          });
        }
        await params.approveRedirectOrigin(parsed.origin, parsed.hostname);
        if (params.signal.aborted) {
          throw new PackDownloadSourceError("CANCELLED", "Download stopped.");
        }
        params.assertStillCurrent();
        const permittedAfter = params.isOriginPermitted
          ? params.isOriginPermitted(parsed.origin, parsed.href)
          : params.permittedOrigins.has(parsed.origin);
        if (!permittedAfter) {
          throw new PackDownloadSourceError("REDIRECT_BLOCKED", "The download redirected outside the permitted sites.", {
            host: parsed.hostname,
          });
        }
      }
      if (parsed.protocol === "https:") {
        sawHttps = true;
      }

      this.assertScratchBudgetAvailable(params.state, 1);
      const remainingScratchBudget = Math.min(
        this.limits.maxPackScratchBytes - this.scratchBytesUsed(params.state),
        this.limits.maxGlobalScratchBytes - this.globalScratchBytesUsed(),
      );

      if (params.iconHopTransport) {
        try {
          await resolvePublicHostAddresses(parsed.hostname, lookupFn, params.displayName);
        } catch {
          throw new PackDownloadSourceError(
            "REDIRECT_BLOCKED",
            "The download host resolved to a blocked or unknown address.",
            { host: parsed.hostname },
          );
        }

        const hopResult = await this.invokeTransportHopWithTimeout(
          params.iconHopTransport,
          {
            url: parsed,
            remainingBudget: Math.min(params.maxFileBytes, remainingScratchBudget),
            name: params.displayName,
            signal: params.signal,
          },
        );
        const normalizedHeaders: Record<string, string | undefined> = {};
        for (const [key, value] of Object.entries(hopResult.headers)) {
          normalizedHeaders[key.toLowerCase()] = value;
        }
        if (hopResult.status >= 300 && hopResult.status < 400) {
          const location = normalizedHeaders["location"];
          if (!location || hop === DOWNLOAD_SOURCE_LIMITS.maxRedirects) {
            throw new PackDownloadSourceError(
              "REDIRECT_BLOCKED",
              "The download exceeded the 5-redirect limit.",
              { host: parsed.hostname, limit: DOWNLOAD_SOURCE_LIMITS.maxRedirects },
            );
          }
          currentUrl = new URL(location, currentUrl).href;
          continue;
        }
        if (hopResult.status < 200 || hopResult.status >= 300) {
          throw new PackDownloadSourceError("DOWNLOAD_FAILED", "The file could not be downloaded.", {
            host: parsed.hostname,
          });
        }
        this.validateResponseHeadersBeforeWrite(normalizedHeaders, params.format, params.maxFileBytes, params.state, parsed.hostname);
        const body = hopResult.body ?? new Uint8Array();
        if (!body.byteLength) {
          throw new PackDownloadSourceError("DOWNLOAD_FAILED", "The downloaded file is empty.", {
            host: parsed.hostname,
          });
        }
        if (body.byteLength > params.maxFileBytes) {
          throw new PackDownloadSourceError(
            "DOWNLOAD_TOO_LARGE",
            `The download exceeds the ${isArchiveFormat(params.format) ? "512 MiB" : "32 MiB"} limit.`,
            { host: parsed.hostname, limitBytes: params.maxFileBytes },
          );
        }
        this.assertScratchBudgetAvailable(params.state, body.byteLength);
        if (!hasValidFormatSignature(body, params.format)) {
          throw new PackDownloadSourceError("FILE_TYPE_UNSUPPORTED", "The downloaded file contents do not match the requested format.", {
            host: parsed.hostname,
          });
        }
        await writeFile(params.destinationPath, body, { flag: "wx", mode: 0o600 });
        return {
          finalUrl: currentUrl,
          sizeBytes: body.byteLength,
          sha256: sha256Hex(body),
        };
      }

      const hopOutcome = await this.streamHttpHop({
        url: parsed,
        format: params.format,
        maxFileBytes: params.maxFileBytes,
        state: params.state,
        destinationPath: params.destinationPath,
        signal: params.signal,
        displayName: params.displayName,
        lookupFn,
        createConnection: params.createConnection,
        onProgress: params.onProgress,
        assertStillCurrent: params.assertStillCurrent,
      });

      if (hopOutcome.kind === "redirect") {
        if (!hopOutcome.location || hop === DOWNLOAD_SOURCE_LIMITS.maxRedirects) {
          throw new PackDownloadSourceError(
            "REDIRECT_BLOCKED",
            "The download exceeded the 5-redirect limit.",
            { host: parsed.hostname, limit: DOWNLOAD_SOURCE_LIMITS.maxRedirects },
          );
        }
        currentUrl = new URL(hopOutcome.location, currentUrl).href;
        continue;
      }

      return {
        finalUrl: currentUrl,
        sizeBytes: hopOutcome.sizeBytes,
        sha256: hopOutcome.sha256,
      };
    }

    throw new PackDownloadSourceError(
      "REDIRECT_BLOCKED",
      "The download exceeded the 5-redirect limit.",
      { limit: DOWNLOAD_SOURCE_LIMITS.maxRedirects },
    );
  }

  private async invokeTransportHopWithTimeout<T>(
    fn: (request: { url: URL; remainingBudget: number; name: string; signal?: AbortSignal | undefined }) => Promise<T>,
    request: { url: URL; remainingBudget: number; name: string; signal?: AbortSignal | undefined },
  ): Promise<T> {
    const timeoutMs = this.limits.firstResponseTimeoutMs;
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        fn(request),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(new PackDownloadSourceError("TIMEOUT",             "The server did not answer the download request.", {
              host: request.url.hostname,
            }));
          }, timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private validateResponseHeadersBeforeWrite(
    headers: Record<string, string | undefined>,
    format: DownloadSourceFormat,
    maxFileBytes: number,
    state: PackScratchState,
    hostname: string,
  ): number | null {
    const contentEncoding = headers["content-encoding"]?.trim().toLowerCase();
    if (contentEncoding && contentEncoding !== "identity") {
      throw new PackDownloadSourceError(
        "DOWNLOAD_FAILED",
        "Compressed HTTP transfer encodings are not supported.",
        { host: hostname },
      );
    }

    let declaredLength: number | null = null;
    const rawContentLength = headers["content-length"];
    if (rawContentLength !== undefined) {
      if (!/^\d+$/u.test(rawContentLength.trim())) {
        throw new PackDownloadSourceError("DOWNLOAD_FAILED", "The server sent an invalid Content-Length.", {
          host: hostname,
        });
      }
      declaredLength = Number(rawContentLength.trim());
      if (!Number.isSafeInteger(declaredLength) || declaredLength > maxFileBytes) {
        throw new PackDownloadSourceError(
          "DOWNLOAD_TOO_LARGE",
          `The download exceeds the ${isArchiveFormat(format) ? "512 MiB" : "32 MiB"} limit.`,
          { host: hostname, limitBytes: maxFileBytes },
        );
      }
      this.assertScratchBudgetAvailable(state, declaredLength);
    }

    if (!isSupportedContentTypeForFormat(headers["content-type"], format)) {
      throw new PackDownloadSourceError(
        "FILE_TYPE_UNSUPPORTED",
        "The server returned an unsupported file type.",
        { host: hostname },
      );
    }
    return declaredLength;
  }

  private streamHttpHop(params: {
    url: URL;
    format: DownloadSourceFormat;
    maxFileBytes: number;
    state: PackScratchState;
    destinationPath: string;
    signal: AbortSignal;
    displayName: string;
    lookupFn: (
      hostname: string,
      options: { all: true; verbatim: true },
    ) => Promise<Array<{ address: string; family: number }>>;
    createConnection?: http.ClientRequestArgs["createConnection"];
    onProgress: (receivedBytes: number, totalBytes: number | null) => void;
    assertStillCurrent: () => void;
  }): Promise<
    | { kind: "redirect"; location: string | undefined }
    | { kind: "complete"; sizeBytes: number; sha256: string }
  > {
    return new Promise((resolve, reject) => {
      if (params.signal.aborted) {
        reject(new PackDownloadSourceError("CANCELLED", "Download stopped."));
        return;
      }

      let settled = false;
      let req: http.ClientRequest | undefined;
      let fileStream: ReturnType<typeof createWriteStream> | undefined;
      let lookupRejection: PackDownloadSourceError | null = null;
      let bytesWritten = 0;
      let inactivityTimer: NodeJS.Timeout | undefined;

      const clearTimers = () => {
        if (inactivityTimer) clearTimeout(inactivityTimer);
      };

      const cleanupPartial = async () => {
        params.state.inFlightScratchBytes = 0;
        if (fileStream && !fileStream.destroyed) {
          await new Promise<void>((done) => fileStream!.close(() => done())).catch(() => undefined);
        }
        await this.safeDeleteEntry(params.destinationPath).catch(() => undefined);
      };

      const finishReject = (error: PackDownloadSourceError) => {
        if (settled) return;
        settled = true;
        clearTimers();
        params.signal.removeEventListener("abort", onAbort);
        req?.destroy();
        void cleanupPartial().finally(() => reject(error));
      };

      const finishResolve = (
        value:
          | { kind: "redirect"; location: string | undefined }
          | { kind: "complete"; sizeBytes: number; sha256: string },
      ) => {
        if (settled) return;
        settled = true;
        clearTimers();
        params.signal.removeEventListener("abort", onAbort);
        params.state.inFlightScratchBytes = 0;
        resolve(value);
      };

      const resetInactivityTimer = (firstResponse = false) => {
        if (inactivityTimer) clearTimeout(inactivityTimer);
        inactivityTimer = setTimeout(() => {
          finishReject(new PackDownloadSourceError("TIMEOUT", firstResponse
            ? "The server did not answer the download request."
            : "The download stopped sending data.", {
            host: params.url.hostname,
          }));
        }, firstResponse ? this.limits.firstResponseTimeoutMs : this.limits.inactivityTimeoutMs);
      };

      const onAbort = () => {
        finishReject(new PackDownloadSourceError("CANCELLED", "Download stopped."));
      };

      params.signal.addEventListener("abort", onAbort, { once: true });
      resetInactivityTimer(true);

      const customLookup: NonNullable<http.RequestOptions["lookup"]> = (
        hostname,
        opts,
        callback,
      ) => {
        void resolvePublicHostAddresses(hostname, params.lookupFn, params.displayName).then(
          (addresses) => {
            if (settled) {
              callback(new Error("Cancelled") as NodeJS.ErrnoException, "", 4);
              return;
            }
            const family = typeof opts === "object" && opts ? opts.family : undefined;
            const filtered = family === 4 || family === 6
              ? addresses.filter((item) => item.family === family)
              : addresses;
            if (!filtered.length) {
              const err = new PackDownloadSourceError("REDIRECT_BLOCKED", "The download host could not be resolved.", {
                host: hostname,
              });
              lookupRejection = err;
              callback(err as unknown as NodeJS.ErrnoException, "", 4);
              return;
            }
            if (typeof opts === "object" && opts?.all) {
              (callback as (
                err: NodeJS.ErrnoException | null,
                addresses: Array<{ address: string; family: 4 | 6 }>,
              ) => void)(null, filtered);
            } else {
              callback(null, filtered[0]!.address, filtered[0]!.family);
            }
          },
          () => {
            const err = new PackDownloadSourceError(
              "REDIRECT_BLOCKED",
              "The download host resolved to a blocked or unknown address.",
              { host: hostname },
            );
            lookupRejection = err;
            callback(err as unknown as NodeJS.ErrnoException, "", 4);
          },
        );
      };

      const transport = params.url.protocol === "https:" ? https : http;
      req = transport.request(
        params.url,
        {
          method: "GET",
          ...(params.createConnection
            ? { createConnection: params.createConnection }
            : { agent: false, lookup: customLookup }),
          headers: {
            "accept-encoding": "identity",
            "user-agent": "DemoCreator/1.0",
          },
        },
        (res) => {
          resetInactivityTimer();
          try {
            params.assertStillCurrent();
          } catch (error) {
            finishReject(error instanceof PackDownloadSourceError
              ? error
              : new PackDownloadSourceError("CANCELLED", "The download was cancelled."));
            res.destroy();
            return;
          }
          const headers: Record<string, string | undefined> = {};
          for (const [key, value] of Object.entries(res.headers)) {
            headers[key.toLowerCase()] = Array.isArray(value) ? value[0] : value;
          }
          const status = res.statusCode ?? 0;
          if (status >= 300 && status < 400) {
            res.resume();
            finishResolve({ kind: "redirect", location: headers["location"] });
            return;
          }
          if (status < 200 || status >= 300) {
            res.resume();
            finishReject(new PackDownloadSourceError("DOWNLOAD_FAILED", "The file could not be downloaded.", {
              host: params.url.hostname,
            }));
            return;
          }

          let declaredLength: number | null;
          try {
            declaredLength = this.validateResponseHeadersBeforeWrite(
              headers,
              params.format,
              params.maxFileBytes,
              params.state,
              params.url.hostname,
            );
          } catch (error) {
            finishReject(error instanceof PackDownloadSourceError
              ? error
              : new PackDownloadSourceError("DOWNLOAD_FAILED", "The download response is invalid.", {
                  host: params.url.hostname,
                }));
            res.destroy();
            return;
          }

          const hash = createHash("sha256");
          const headerProbe: Buffer[] = [];
          let headerProbeLen = 0;
          let signatureChecked = false;
          let lastProgressBytes = 0;

          fileStream = createWriteStream(params.destinationPath, { flags: "wx", mode: 0o600 });
          fileStream.on("error", () => {
            finishReject(new PackDownloadSourceError("DOWNLOAD_FAILED", "Could not write downloaded file to scratch."));
            res.destroy();
          });

          res.on("data", (chunk: Buffer) => {
            if (settled) return;
            resetInactivityTimer();
            if (bytesWritten + chunk.byteLength > params.maxFileBytes) {
              finishReject(new PackDownloadSourceError(
                "DOWNLOAD_TOO_LARGE",
                `The download exceeds the ${isArchiveFormat(params.format) ? "512 MiB" : "32 MiB"} limit.`,
                { host: params.url.hostname, limitBytes: params.maxFileBytes },
              ));
              res.destroy();
              return;
            }
            try {
              params.assertStillCurrent();
              this.assertScratchBudgetAvailable(params.state, chunk.byteLength);
            } catch (error) {
              finishReject(error instanceof PackDownloadSourceError
                ? error
                : new PackDownloadSourceError("CANCELLED", "The download was cancelled."));
              res.destroy();
              return;
            }

            if (!signatureChecked) {
              headerProbe.push(chunk);
              headerProbeLen += chunk.byteLength;
              const minHeader = params.format === "svg" ? 64 : 12;
              if (headerProbeLen >= minHeader) {
                const probe = Buffer.concat(headerProbe);
                signatureChecked = true;
                if (!hasValidFormatSignature(probe, params.format)) {
                  finishReject(new PackDownloadSourceError(
                    "FILE_TYPE_UNSUPPORTED",
                    "The downloaded file contents do not match the requested format.",
                    { host: params.url.hostname },
                  ));
                  res.destroy();
                  return;
                }
              }
            }

            bytesWritten += chunk.byteLength;
            params.state.inFlightScratchBytes = bytesWritten;
            hash.update(chunk);
            if (!fileStream!.write(chunk)) {
              res.pause();
              fileStream!.once("drain", () => {
                if (!settled && !res.destroyed) res.resume();
              });
            }
            if (bytesWritten - lastProgressBytes >= 256 * 1024 ||
                (declaredLength !== null && bytesWritten === declaredLength)) {
              lastProgressBytes = bytesWritten;
              params.onProgress(bytesWritten, declaredLength);
            }
          });

          res.on("end", () => {
            if (settled) return;
            if (!res.complete || bytesWritten === 0) {
              finishReject(new PackDownloadSourceError("DOWNLOAD_FAILED", "The file download was incomplete.", {
                host: params.url.hostname,
              }));
              return;
            }
            if (declaredLength !== null && bytesWritten !== declaredLength) {
              finishReject(new PackDownloadSourceError("DOWNLOAD_FAILED", "The downloaded byte count did not match Content-Length.", {
                host: params.url.hostname,
              }));
              return;
            }
            if (!signatureChecked) {
              const probe = Buffer.concat(headerProbe);
              if (!hasValidFormatSignature(probe, params.format)) {
                finishReject(new PackDownloadSourceError(
                  "FILE_TYPE_UNSUPPORTED",
                  "The downloaded file contents do not match the requested format.",
                  { host: params.url.hostname },
                ));
                return;
              }
            }
            fileStream!.end(() => {
              if (settled) return;
              params.onProgress(bytesWritten, declaredLength);
              finishResolve({
                kind: "complete",
                sizeBytes: bytesWritten,
                sha256: hash.digest("hex"),
              });
            });
          });

          res.on("error", () => {
            finishReject(new PackDownloadSourceError("DOWNLOAD_FAILED", "The file could not be downloaded.", {
              host: params.url.hostname,
            }));
          });
        },
      );

      req.on("error", (error) => {
        if (lookupRejection) {
          finishReject(lookupRejection);
          return;
        }
        if (params.signal.aborted) {
          finishReject(new PackDownloadSourceError("CANCELLED", "Download stopped."));
          return;
        }
        if (error instanceof PackDownloadSourceError) {
          finishReject(error);
          return;
        }
        finishReject(new PackDownloadSourceError("DOWNLOAD_FAILED", "The file could not be downloaded.", {
          host: params.url.hostname,
        }));
      });
      req.end();
    });
  }

  async listArchiveEntries(
    window: ReferenceBrowserWindow,
    rawArgs: unknown,
    toolCallId?: string,
  ): Promise<{
    ok: true;
    archiveId: string;
    entryCount: number;
    matches: number;
    entries: Array<{
      entryId: string;
      path: string;
      sizeBytes: number;
      type: IndexedArchiveEntry["type"];
    }>;
    nextCursor: string | null;
    openArchives: Array<{
      archiveId: string;
      fileId: string;
      name: string;
      parentArchiveId?: string;
      entryCount: number;
    }>;
  }> {
    const args = listArchiveEntriesArgsSchema.parse(rawArgs);
    const initialContext = this.requireActiveContext(window);

    return this.runExclusivePackOperation(window, "archive listing", initialContext, async (state, signal, context) => {
      const normalizedPrefix = args.pathPrefix?.trim()
        ? normalizeFilterPrefix(args.pathPrefix)
        : [];
      const prefixKey = normalizedPrefix.join("/");

      let archive: OpenedArchiveRecord | undefined;
      const topLevelFile = state.topLevelDownloads.get(args.fileId);
      const parentArchive = state.archives.get(args.fileId);

      if (topLevelFile) {
        if (args.entryId !== undefined) {
          throw new PackDownloadSourceError(
            "INVALID_INPUT",
            "Pass entryId only when opening an embedded ZIP inside an archiveId.",
          );
        }
        if (topLevelFile.requestId !== context.requestId ||
            topLevelFile.ownerGeneration !== context.ownerGeneration) {
          throw new PackDownloadSourceError("STALE_HANDLE", "The downloaded file handle is no longer current.");
        }
        this.assertBoundSiteApprovalsCurrent(window, topLevelFile);
        if (!isArchiveFormat(topLevelFile.format)) {
          throw new PackDownloadSourceError("FILE_TYPE_UNSUPPORTED", "Only ZIP and .tgz downloads can be listed as archives.");
        }
        archive = [...state.archives.values()].find(
          (item) => item.sourceFile.fileId === topLevelFile.fileId && item.parentArchiveId === null,
        );
        if (!archive) {
          const fileBytes = await readFile(topLevelFile.scratchFilePath).catch(() => null);
          if (!fileBytes || sha256Hex(fileBytes) !== topLevelFile.sha256) {
            throw new PackDownloadSourceError("STALE_HANDLE", "The downloaded file is no longer intact in scratch.");
          }
          const archiveId = this.mintId("archive");
          const archiveFormat = topLevelFile.format as "zip" | "tgz";
          const treeBudget = createArchiveTreeBudget();
          const indexOptions = {
            archiveId,
            filePath: topLevelFile.scratchFilePath,
            depth: 1,
            treeBudget,
            mintEntryId: () => this.mintId("entry"),
            signal,
            onProgress: (checked: number) => {
              context.onStatusMessage?.(`Checking the archive: ${checked} entries checked.`, "running");
              if (toolCallId) context.onToolProgress?.(toolCallId, checked, ARCHIVE_LIMITS.maxTreeEntries);
            },
          };
          const sandboxIndex = this.options.fileDownloadSandbox?.inspectArchive;
          const index = sandboxIndex
            ? await (async () => {
                if (toolCallId) context.onToolStatus?.(context.requestId, toolCallId, "Checking archive");
                const inspected = await sandboxIndex.call(this.options.fileDownloadSandbox, {
                  sourcePath: topLevelFile.scratchFilePath,
                  format: archiveFormat,
                  signal,
                  onExecutionStarted: () => {
                    if (toolCallId) {
                      context.onToolExecutionContext?.(context.requestId, toolCallId, "sandbox");
                    }
                  },
                });
                const entries = inspected.entries.map((entry) => ({
                  ...entry,
                  normalizedSegments: [...entry.normalizedSegments],
                  folderSegments: [...entry.folderSegments],
                }));
                return {
                  archiveId,
                  format: archiveFormat,
                  depth: 1,
                  scratchFilePath: topLevelFile.scratchFilePath,
                  treeBudget: {
                    entriesUsed: inspected.entriesUsed,
                    declaredExpandedBytesUsed: inspected.declaredExpandedBytesUsed,
                    streamedBytesUsed: inspected.streamedBytesUsed,
                  },
                  entries,
                  entriesById: new Map(entries.map((entry) => [entry.entryId, entry])),
                  entriesByPath: new Map(entries.map((entry) => [entry.path, entry])),
                } satisfies IndexedZipArchive;
              })()
            : archiveFormat === "tgz"
            ? await indexTgzArchive(indexOptions)
            : await indexZipArchive(indexOptions);
          const openedArchive: OpenedArchiveRecord = {
            archiveId,
            sourceFile: topLevelFile,
            parentArchiveId: null,
            parentEntryId: null,
            index,
            sizeOnDiskBytes: topLevelFile.sizeBytes,
            embeddedByEntryId: new Map(),
          };
          archive = openedArchive;
          state.archives.set(archiveId, openedArchive);
        }
      } else if (parentArchive) {
        if (!args.entryId) {
          throw new PackDownloadSourceError(
            "INVALID_INPUT",
            "Specify entryId to open an embedded ZIP inside an archive.",
          );
        }
        if (parentArchive.sourceFile.requestId !== context.requestId ||
            parentArchive.sourceFile.ownerGeneration !== context.ownerGeneration) {
          throw new PackDownloadSourceError("STALE_HANDLE", "The archive handle is no longer current.");
        }
        this.assertBoundSiteApprovalsCurrent(window, parentArchive.sourceFile);
        if (parentArchive.index.format === "tgz") {
          const targetEntry = parentArchive.index.entriesById.get(args.entryId);
          throw new PackDownloadSourceError(
            "ARCHIVE_DEPTH_LIMIT",
            "Nested archives inside .tgz downloads cannot be opened.",
            {
              limit: 1,
              ...(targetEntry ? { entryPath: targetEntry.path } : {}),
            },
          );
        }
        if (parentArchive.index.depth >= ARCHIVE_LIMITS.maxArchiveLevels) {
          const targetEntry = parentArchive.index.entriesById.get(args.entryId);
          throw new PackDownloadSourceError(
            "ARCHIVE_DEPTH_LIMIT",
            "Archives nested deeper than two levels cannot be opened.",
            {
              limit: ARCHIVE_LIMITS.maxArchiveLevels,
              ...(targetEntry ? { entryPath: targetEntry.path } : {}),
            },
          );
        }
        const member = parentArchive.index.entriesById.get(args.entryId);
        if (!member) {
          throw new PackDownloadSourceError("INVALID_INPUT", "The requested archive entry does not exist.", {
            entryPath: args.entryId,
          });
        }
        if (member.type !== "zip") {
          throw new PackDownloadSourceError("FILE_TYPE_UNSUPPORTED", "The selected archive entry is not a ZIP file.", {
            entryPath: member.path,
          });
        }
        archive = parentArchive.embeddedByEntryId.get(member.entryId);
        if (!archive) {
          this.assertScratchBudgetAvailable(state, member.sizeBytes);
          const childArchiveId = this.mintId("archive");
          const extractedPath = path.join(state.scratchDir, `${childArchiveId}.zip`);
          try {
            if (this.options.fileDownloadSandbox?.extractArchiveEntries) {
              if (toolCallId) context.onToolStatus?.(context.requestId, toolCallId, "Extracting nested archive");
              const extracted = await this.options.fileDownloadSandbox.extractArchiveEntries({
                sourcePath: parentArchive.sourceFile.scratchFilePath,
                format: parentArchive.sourceFile.format as "zip" | "tgz",
                paths: [member.path],
                signal,
                onExecutionStarted: () => {
                  if (toolCallId) {
                    context.onToolExecutionContext?.(context.requestId, toolCallId, "sandbox");
                  }
                },
              });
              const bytes = extracted[0]?.bytes;
              if (!bytes || extracted.length !== 1 || bytes.byteLength !== member.sizeBytes) {
                throw new PackDownloadSourceError("ARCHIVE_INVALID", "The sandbox archive output is invalid.");
              }
              await writeFile(extractedPath, bytes, { flag: "wx", mode: 0o600 });
            } else {
              await extractSingleZipMemberToScratch(parentArchive.index, member, extractedPath, {
                signal,
                onChunkBytes: (delta) => {
                  this.assertScratchBudgetAvailable(state, delta);
                  state.inFlightScratchBytes += delta;
                },
              });
            }
          } finally {
            state.inFlightScratchBytes = 0;
          }

          let childIndex: IndexedZipArchive;
          try {
            childIndex = await indexZipArchive({
              archiveId: childArchiveId,
              filePath: extractedPath,
              depth: parentArchive.index.depth + 1,
              treeBudget: parentArchive.index.treeBudget,
              mintEntryId: () => this.mintId("entry"),
              signal,
              onProgress: (checked) => {
                context.onStatusMessage?.(`Checking the archive: ${checked} entries checked.`, "running");
              },
            });
          } catch (error) {
            await this.safeDeleteEntry(extractedPath).catch(() => undefined);
            throw error;
          }
          state.committedScratchBytes += member.sizeBytes;
          archive = {
            archiveId: childArchiveId,
            sourceFile: parentArchive.sourceFile,
            parentArchiveId: parentArchive.archiveId,
            parentEntryId: member.entryId,
            index: childIndex,
            sizeOnDiskBytes: member.sizeBytes,
            embeddedByEntryId: new Map(),
          };
          parentArchive.embeddedByEntryId.set(member.entryId, archive);
          state.archives.set(childArchiveId, archive);
        }
      } else {
        throw new PackDownloadSourceError("STALE_HANDLE", "The file or archive handle is missing or expired.");
      }
      if (!archive) {
        throw new PackDownloadSourceError("STALE_HANDLE", "The archive is no longer available.");
      }

      const matching = normalizedPrefix.length
        ? archive.index.entries.filter((entry) => matchesPrefixSegments(entry.normalizedSegments, normalizedPrefix))
        : archive.index.entries;

      let offset = 0;
      if (args.cursor !== undefined) {
        const parsedCursor = this.parseListCursor(args.cursor, archive.archiveId, prefixKey);
        if (parsedCursor === null || parsedCursor > matching.length) {
          throw new PackDownloadSourceError("INVALID_INPUT", "The archive listing cursor is invalid for this query.");
        }
        offset = parsedCursor;
      }

      const page = matching.slice(offset, offset + ARCHIVE_LIMITS.listPageSize);
      const nextOffset = offset + page.length;
      const nextCursor = nextOffset < matching.length
        ? this.formatListCursor(archive.archiveId, prefixKey, nextOffset)
        : null;

      return {
        ok: true,
        archiveId: archive.archiveId,
        entryCount: archive.index.entries.length,
        matches: matching.length,
        entries: page.map((entry) => ({
          entryId: entry.entryId,
          path: entry.path,
          sizeBytes: entry.sizeBytes,
          type: entry.type,
        })),
        nextCursor,
        openArchives: this.summarizePackHandles(state).openArchives,
      };
    });
  }

  private formatListCursor(archiveId: string, prefixKey: string, offset: number): string {
    return Buffer.from(JSON.stringify({ archiveId, prefixKey, offset }), "utf8").toString("base64url");
  }

  private parseListCursor(cursor: string, archiveId: string, prefixKey: string): number | null {
    try {
      const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as {
        archiveId?: unknown;
        prefixKey?: unknown;
        offset?: unknown;
      };
      if (parsed.archiveId !== archiveId || parsed.prefixKey !== prefixKey ||
          typeof parsed.offset !== "number" || !Number.isInteger(parsed.offset) || parsed.offset < 0) {
        return null;
      }
      return parsed.offset;
    } catch {
      return null;
    }
  }

  async importSourceIcons(
    window: ReferenceBrowserWindow,
    rawArgs: unknown,
    toolCallId?: string,
  ): Promise<
    | {
        ok: true;
        planId: string;
        selectedCount: number;
        omittedVariants: number;
        categories: Array<{ name: string; count: number }>;
        openArchives: Array<{
          archiveId: string;
          fileId: string;
          name: string;
          parentArchiveId?: string;
          entryCount: number;
        }>;
      }
    | {
        ok: true;
        addedCount: number;
        inventoryCount: number;
        skippedCount: number;
        skippedIcons: Array<{ name: string; source: string; reason: string }>;
        openArchives: Array<{
          archiveId: string;
          fileId: string;
          name: string;
          parentArchiveId?: string;
          entryCount: number;
        }>;
      }
  > {
    const args = importSourceIconsArgsSchema.parse(rawArgs);
    const initialContext = this.requireActiveContext(window);

    return this.runExclusivePackOperation(window, "icon import", initialContext, async (state, signal, context) => {
      const handles = this.summarizePackHandles(state);
      if (args.action === "plan") {
        const planned = await this.planImport(window, context, state, args.sourceId, args.selection);
        return { ...planned, openArchives: handles.openArchives };
      }
      const committed = await this.commitImport(window, context, state, args.planId, signal, toolCallId);
      return { ...committed, openArchives: handles.openArchives };
    });
  }

  private async planImport(
    window: ReferenceBrowserWindow,
    context: PackDownloadWorkspaceContext,
    state: PackScratchState,
    sourceId: string,
    selection: ArchiveSelectionInput | undefined,
  ): Promise<{
    ok: true;
    planId: string;
    selectedCount: number;
    omittedVariants: number;
    categories: Array<{ name: string; count: number }>;
  }> {
    const archive = state.archives.get(sourceId);
    const standaloneFile = state.topLevelDownloads.get(sourceId);

    if (archive) {
      if (archive.sourceFile.requestId !== context.requestId ||
          archive.sourceFile.ownerGeneration !== context.ownerGeneration) {
        throw new PackDownloadSourceError("STALE_HANDLE", "The archive handle is no longer current.");
      }
      this.assertBoundSiteApprovalsCurrent(window, archive.sourceFile);
      if (!selection) {
        throw new PackDownloadSourceError("INVALID_INPUT", "Provide a selection when planning an archive import.");
      }
      const { chosen, omittedVariants } = this.selectArchiveEntries(archive, selection, context);
      return this.persistPlan(context, state, {
        sourceId,
        sourceKind: "archive",
        sourceFile: archive.sourceFile,
        archive,
        entries: chosen,
        omittedVariants,
      });
    }

    if (standaloneFile) {
      if (standaloneFile.requestId !== context.requestId ||
          standaloneFile.ownerGeneration !== context.ownerGeneration) {
        throw new PackDownloadSourceError("STALE_HANDLE", "The file handle is no longer current.");
      }
      this.assertBoundSiteApprovalsCurrent(window, standaloneFile);
      if (isArchiveFormat(standaloneFile.format)) {
        throw new PackDownloadSourceError(
          "INVALID_INPUT",
          "List the archive with pack_list_archive_entries and pass its archiveId to plan.",
        );
      }
      if (selection !== undefined) {
        throw new PackDownloadSourceError("INVALID_INPUT", "Omit selection when importing a standalone icon file.");
      }
      if (context.existingAssetCount + 1 > DOWNLOAD_SOURCE_LIMITS.maxCollectionAssets) {
        throw new PackDownloadSourceError(
          "COLLECTION_LIMIT",
          "Importing this icon would exceed the 32,000-icon collection limit.",
          { limit: DOWNLOAD_SOURCE_LIMITS.maxCollectionAssets },
        );
      }
      if (context.existingAssetBytes + standaloneFile.sizeBytes > DOWNLOAD_SOURCE_LIMITS.maxCollectionBytes) {
        throw new PackDownloadSourceError(
          "COLLECTION_LIMIT",
          "Importing this icon would exceed the 256 MiB collection byte limit.",
          { limitBytes: DOWNLOAD_SOURCE_LIMITS.maxCollectionBytes },
        );
      }
      const rawStem = path.parse(standaloneFile.name).name || standaloneFile.name;
      const baseName = linkedFileLabel(rawStem) || standaloneFile.name;
      const name = this.assignUniqueIconName(baseName, "Icons", new Set(context.existingAssetNames));
      const planned: PlannedImportEntry = {
        entryId: null,
        archivePath: null,
        sizeBytes: standaloneFile.sizeBytes,
        sha256: standaloneFile.sha256,
        format: standaloneFile.format,
        mime: formatToMime(standaloneFile.format),
        name,
        keywords: iconSearchKeywords(name, []),
        sourceName: standaloneFile.name,
      };
      return this.persistPlan(context, state, {
        sourceId,
        sourceKind: "file",
        sourceFile: standaloneFile,
        archive: null,
        entries: [planned],
        omittedVariants: 0,
      });
    }

    throw new PackDownloadSourceError("STALE_HANDLE", "The source handle is missing or expired.");
  }

  private selectArchiveEntries(
    archive: OpenedArchiveRecord,
    selection: ArchiveSelectionInput,
    context: PackDownloadWorkspaceContext,
  ): { chosen: PlannedImportEntry[]; omittedVariants: number } {
    const iconFormats = new Set<string>(["svg", "png", "webp", "jpeg"]);
    const variantList = (selection.preferVariantFolders ?? []).map(normalizeVariantFolderName);
    const variantSet = new Set(variantList);

    const buildCandidate = (entry: IndexedArchiveEntry, formatOrder: readonly string[]) => {
      const categorySegments = entry.folderSegments.filter(
        (seg) => !variantSet.has(normalizeArchiveComparisonText(seg)),
      );
      const categoryPath = categorySegments.map(linkedFileLabel).filter(Boolean);
      const categoryKey = categorySegments.map(normalizeArchiveComparisonText).join("/");
      const stemKey = normalizeArchiveComparisonText(entry.stem);
      const iconKey = `${categoryKey}\0${stemKey}`;
      const formatRank = formatOrder.indexOf(entry.type);
      const matchingVariantRanks = entry.folderSegments
        .map((seg) => variantList.indexOf(normalizeArchiveComparisonText(seg)))
        .filter((rank) => rank >= 0);
      const variantRank = matchingVariantRanks.length
        ? Math.min(...matchingVariantRanks)
        : variantList.length;
      return { entry, categoryPath, iconKey, formatRank, variantRank };
    };

    type Candidate = ReturnType<typeof buildCandidate>;
    const selectedCandidates: Candidate[] = [];
    let omittedVariants = 0;

    if (selection.entryIds !== undefined || selection.entryPaths !== undefined) {
      const exactEntries: IndexedArchiveEntry[] = [];
      if (selection.entryIds) {
        for (const entryId of selection.entryIds) {
          const entry = archive.index.entriesById.get(entryId);
          if (!entry) {
            throw new PackDownloadSourceError("STALE_HANDLE", "An exact entryId does not exist in this archive.", {
              entryPath: entryId,
            });
          }
          exactEntries.push(entry);
        }
      } else if (selection.entryPaths) {
        const byNormalizedKey = new Map<string, IndexedArchiveEntry>();
        for (const entry of archive.index.entries) {
          byNormalizedKey.set(entry.normalizedKey, entry);
        }
        for (const rawPath of selection.entryPaths) {
          const normalizedInput = rawPath.trim().replace(/^\/+/u, "").normalize("NFC");
          const entry = archive.index.entriesByPath.get(normalizedInput) ??
            byNormalizedKey.get(normalizeArchiveComparisonText(normalizedInput));
          if (!entry) {
            throw new PackDownloadSourceError(
              "INVALID_INPUT",
              `Archive entry path "${safeErrorEntryPath(rawPath)}" was not found in archive ${archive.archiveId}.`,
              { entryPath: rawPath },
            );
          }
          exactEntries.push(entry);
        }
      }

      const groups = new Map<string, Candidate[]>();
      for (const entry of exactEntries) {
        if (!iconFormats.has(entry.type)) {
          throw new PackDownloadSourceError(
            "FILE_TYPE_UNSUPPORTED",
            "Exact selection entries must be supported icon files.",
            { entryPath: entry.path },
          );
        }
        const cand = buildCandidate(entry, ["svg", "png", "webp", "jpeg"]);
        const list = groups.get(cand.iconKey) ?? [];
        list.push(cand);
        groups.set(cand.iconKey, list);
      }
      const conflicts: string[] = [];
      for (const list of groups.values()) {
        if (list.length > 1) {
          for (const item of list) {
            if (conflicts.length < 16) conflicts.push(item.entry.path);
          }
        } else {
          selectedCandidates.push(list[0]!);
        }
      }
      if (conflicts.length) {
        throw new PackDownloadSourceError(
          "SELECTION_AMBIGUOUS",
          "Exact selection contains multiple variants for the same icon.",
          { conflictingPaths: conflicts },
        );
      }
    } else {
      const includePrefixes = (selection.includePrefixes ?? []).map((p) => normalizeFilterPrefix(p, "includePrefixes"));
      const excludePrefixes = (selection.excludePrefixes ?? []).map((p) => normalizeFilterPrefix(p, "excludePrefixes"));
      const includeGlobs = (selection.includeGlobs ?? []).map((g) => normalizeGlobPattern(g, "includeGlobs"));
      const excludeGlobs = (selection.excludeGlobs ?? []).map((g) => normalizeGlobPattern(g, "excludeGlobs"));
      const formatOrder = [...new Set(selection.preferFormats ?? ["svg", "png", "webp", "jpeg"])];
      const allowedFormats = new Set<string>(formatOrder);

      const groups = new Map<string, Candidate[]>();
      for (const entry of archive.index.entries) {
        if (!iconFormats.has(entry.type) || !allowedFormats.has(entry.type)) continue;
        if (includePrefixes.length > 0 &&
            !includePrefixes.some((prefix) => matchesPrefixSegments(entry.normalizedSegments, prefix))) {
          continue;
        }
        if (excludePrefixes.some((prefix) => matchesPrefixSegments(entry.normalizedSegments, prefix))) {
          continue;
        }
        if (includeGlobs.length > 0 &&
            !includeGlobs.some((glob) => matchesGlobSegments(entry.normalizedSegments, glob))) {
          continue;
        }
        if (excludeGlobs.some((glob) => matchesGlobSegments(entry.normalizedSegments, glob))) {
          continue;
        }
        const cand = buildCandidate(entry, formatOrder);
        const list = groups.get(cand.iconKey) ?? [];
        list.push(cand);
        groups.set(cand.iconKey, list);
      }

      if (groups.size === 0) {
        throw new PackDownloadSourceError(
          "SELECTION_EMPTY",
          "No supported icon files matched the selection.",
        );
      }

      const conflicts: string[] = [];
      for (const list of groups.values()) {
        list.sort((left, right) =>
          left.formatRank - right.formatRank ||
          left.variantRank - right.variantRank ||
          (left.entry.path < right.entry.path ? -1 : left.entry.path > right.entry.path ? 1 : 0));
        if (list.length > 1 &&
            list[0]!.formatRank === list[1]!.formatRank &&
            list[0]!.variantRank === list[1]!.variantRank) {
          const tiedRankFormat = list[0]!.formatRank;
          const tiedRankVariant = list[0]!.variantRank;
          for (const item of list) {
            if (item.formatRank === tiedRankFormat && item.variantRank === tiedRankVariant &&
                conflicts.length < 16) {
              conflicts.push(item.entry.path);
            }
          }
          continue;
        }
        selectedCandidates.push(list[0]!);
        omittedVariants += list.length - 1;
      }

      if (conflicts.length) {
        throw new PackDownloadSourceError(
          "SELECTION_AMBIGUOUS",
          "Multiple icon variants tie under the current selection rules.",
          { conflictingPaths: conflicts },
        );
      }
    }

    if (selectedCandidates.length === 0) {
      throw new PackDownloadSourceError(
        "SELECTION_EMPTY",
        "No supported icon files matched the selection.",
      );
    }

    if (context.existingAssetCount + selectedCandidates.length > DOWNLOAD_SOURCE_LIMITS.maxCollectionAssets) {
      throw new PackDownloadSourceError(
        "COLLECTION_LIMIT",
        "Importing these icons would exceed the 32,000-icon collection limit.",
        { limit: DOWNLOAD_SOURCE_LIMITS.maxCollectionAssets },
      );
    }

    const totalExpandedBytes = selectedCandidates.reduce((sum, item) => sum + item.entry.sizeBytes, 0);
    if (context.existingAssetBytes + totalExpandedBytes > DOWNLOAD_SOURCE_LIMITS.maxCollectionBytes) {
      throw new PackDownloadSourceError(
        "COLLECTION_LIMIT",
        "Importing these icons would exceed the 256 MiB collection byte limit.",
        { limitBytes: DOWNLOAD_SOURCE_LIMITS.maxCollectionBytes },
      );
    }

    const usedNames = new Set(context.existingAssetNames);
    const chosen: PlannedImportEntry[] = selectedCandidates.map((cand) => {
      const displayName = linkedFileLabel(cand.entry.stem) || cand.entry.fileName;
      const category = cand.categoryPath.at(-1);
      const name = this.assignUniqueIconName(displayName, category ?? "Icons", usedNames);
      const format = cand.entry.type as Exclude<DownloadSourceFormat, "zip" | "tgz">;
      return {
        entryId: cand.entry.entryId,
        archivePath: cand.entry.path,
        sizeBytes: cand.entry.sizeBytes,
        sha256: null,
        format,
        mime: formatToMime(format),
        name,
        ...(category ? { category } : {}),
        keywords: iconSearchKeywords(displayName, cand.categoryPath),
        sourceName: cand.entry.fileName,
      };
    });

    return { chosen, omittedVariants };
  }

  private assignUniqueIconName(
    displayName: string,
    categoryLabel: string,
    usedNames: Set<string>,
  ): string {
    let name = displayName;
    if (usedNames.has(name.toLowerCase())) {
      const ending = ` (${categoryLabel.slice(0, 56)})`;
      name = `${name.slice(0, 120 - ending.length)}${ending}`;
    }
    const base = name;
    for (let suffix = 2; usedNames.has(name.toLowerCase()); suffix++) {
      const ending = `-${suffix}`;
      name = `${base.slice(0, 120 - ending.length)}${ending}`;
    }
    usedNames.add(name.toLowerCase());
    return name;
  }

  private async persistPlan(
    context: PackDownloadWorkspaceContext,
    state: PackScratchState,
    params: {
      sourceId: string;
      sourceKind: "archive" | "file";
      sourceFile: DownloadedSourceFile;
      archive: OpenedArchiveRecord | null;
      entries: readonly PlannedImportEntry[];
      omittedVariants: number;
    },
  ): Promise<{
    ok: true;
    planId: string;
    selectedCount: number;
    omittedVariants: number;
    categories: Array<{ name: string; count: number }>;
  }> {
    const planId = this.mintId("plan");
    const scratchManifestPath = path.join(state.scratchDir, `${planId}.json`);
    const manifestPayload = Buffer.from(JSON.stringify({
      planId,
      sourceId: params.sourceId,
      sourceSha256: params.sourceFile.sha256,
      entries: params.entries.map((entry) => ({
        entryId: entry.entryId,
        archivePath: entry.archivePath,
        sizeBytes: entry.sizeBytes,
        sha256: entry.sha256,
        name: entry.name,
        category: entry.category ?? null,
      })),
    }), "utf8");
    this.assertScratchBudgetAvailable(state, manifestPayload.byteLength);
    await mkdir(state.scratchDir, { recursive: true, mode: 0o700 });
    await writeFile(scratchManifestPath, manifestPayload, { flag: "wx", mode: 0o600 });
    state.committedScratchBytes += manifestPayload.byteLength;

    const plan: ImportPlanRecord = {
      planId,
      workspaceId: context.workspaceId,
      ownerGeneration: context.ownerGeneration,
      requestId: context.requestId,
      draftRevision: context.draftRevision,
      shareGeneration: params.sourceFile.shareGeneration,
      browserId: params.sourceFile.browserId,
      tabId: params.sourceFile.tabId,
      scopeKey: params.sourceFile.scopeKey,
      pageUrl: params.sourceFile.pageUrl,
      pageOrigin: params.sourceFile.pageOrigin,
      targetOrigin: params.sourceFile.targetOrigin,
      targetUrl: params.sourceFile.targetUrl,
      finalOrigin: params.sourceFile.finalOrigin,
      finalUrl: params.sourceFile.finalUrl,
      sourceId: params.sourceId,
      sourceKind: params.sourceKind,
      sourceFile: params.sourceFile,
      archive: params.archive,
      entries: params.entries,
      scratchManifestPath,
      scratchManifestBytes: manifestPayload.byteLength,
      committed: false,
    };
    state.plans.set(planId, plan);

    const categoryCounts = new Map<string, number>();
    for (const entry of params.entries) {
      const cat = entry.category ?? "Icons";
      categoryCounts.set(cat, (categoryCounts.get(cat) ?? 0) + 1);
    }
    const categories = [...categoryCounts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name))
      .slice(0, DOWNLOAD_SOURCE_LIMITS.maxPlanSummaryCategories);

    return {
      ok: true,
      planId,
      selectedCount: params.entries.length,
      omittedVariants: params.omittedVariants,
      categories,
    };
  }

  private async commitImport(
    window: ReferenceBrowserWindow,
    context: PackDownloadWorkspaceContext,
    state: PackScratchState,
    planId: string,
    signal: AbortSignal,
    toolCallId?: string,
  ): Promise<{
    ok: true;
    addedCount: number;
    inventoryCount: number;
    skippedCount: number;
    skippedIcons: Array<{ name: string; source: string; reason: string }>;
  }> {
    const plan = state.plans.get(planId);
    if (!plan || plan.committed ||
        plan.workspaceId !== context.workspaceId ||
        plan.ownerGeneration !== context.ownerGeneration ||
        plan.requestId !== context.requestId ||
        plan.draftRevision !== context.draftRevision) {
      throw new PackDownloadSourceError("STALE_HANDLE", "The import plan is missing or no longer matches the current draft.");
    }

    this.assertBoundSiteApprovalsCurrent(window, plan);

    if (context.existingAssetCount + plan.entries.length > DOWNLOAD_SOURCE_LIMITS.maxCollectionAssets) {
      throw new PackDownloadSourceError(
        "COLLECTION_LIMIT",
        "Importing these icons would exceed the 32,000-icon collection limit.",
        { limit: DOWNLOAD_SOURCE_LIMITS.maxCollectionAssets },
      );
    }
    const plannedBytes = plan.entries.reduce((sum, entry) => sum + entry.sizeBytes, 0);
    if (context.existingAssetBytes + plannedBytes > DOWNLOAD_SOURCE_LIMITS.maxCollectionBytes) {
      throw new PackDownloadSourceError(
        "COLLECTION_LIMIT",
        "Importing these icons would exceed the 256 MiB collection byte limit.",
        { limitBytes: DOWNLOAD_SOURCE_LIMITS.maxCollectionBytes },
      );
    }

    const topFileBytes = await readFile(plan.sourceFile.scratchFilePath).catch(() => null);
    if (!topFileBytes || sha256Hex(topFileBytes) !== plan.sourceFile.sha256) {
      throw new PackDownloadSourceError("STALE_HANDLE", "The downloaded source file changed before commit.");
    }

    const validatedItems: Array<{
      name: string;
      category?: string;
      keywords?: string[];
      sourceName: string;
      sourceUrl: string;
      selector: string;
      mime: IconMimeType;
      bytes: Uint8Array;
      validatedSvg?: { sha256: string; width: number; height: number };
    }> = [];
    const skippedIcons: Array<{ name: string; source: string; reason: string }> = [];

    const total = plan.entries.length;
    if (plan.sourceKind === "file") {
      const entry = plan.entries[0]!;
      let validatedSvg: { sha256: string; width: number; height: number } | undefined;
      context.onStatusMessage?.(`Checking icon 1 of ${total}.`, "running");
      if (toolCallId) context.onToolProgress?.(toolCallId, 1, total);
      try {
        validatedSvg = this.validateIconBytesOrThrow(
          topFileBytes,
          entry.format,
          entry.mime,
          entry.name,
          undefined,
          plan.sourceFile.sanitizedFinalUrl,
        );
      } catch (error) {
        if (!isUnsafeSvgImportError(error)) throw error;
        skippedIcons.push({
          name: entry.name,
          source: plan.sourceFile.sanitizedFinalUrl,
          reason: error.message,
        });
      }
      if (!skippedIcons.length) {
        validatedItems.push({
          name: entry.name,
          ...(entry.category ? { category: entry.category } : {}),
          keywords: entry.keywords,
          sourceName: entry.sourceName,
          sourceUrl: plan.sourceFile.sanitizedFinalUrl,
          selector: plan.sourceFile.selector,
          mime: entry.mime,
          bytes: new Uint8Array(topFileBytes),
          ...(validatedSvg ? { validatedSvg } : {}),
        });
      }
    } else {
      const archive = plan.archive!;
      const plannedByPath = new Map<string, { planEntry: PlannedImportEntry; index: number }>();
      const targets: IndexedArchiveEntry[] = [];
      for (let i = 0; i < plan.entries.length; i++) {
        const planEntry = plan.entries[i]!;
        const indexed = planEntry.entryId ? archive.index.entriesById.get(planEntry.entryId) : undefined;
        if (!indexed) {
          throw new PackDownloadSourceError("STALE_HANDLE", "A planned archive entry is no longer available.");
        }
        targets.push(indexed);
        plannedByPath.set(indexed.path, { planEntry, index: i });
      }

      const extracted = new Array<(typeof validatedItems)[number] | undefined>(plan.entries.length);
      const skippedEntryIndexes = new Set<number>();
      let checkedCount = 0;
      if (this.options.fileDownloadSandbox?.extractArchiveEntries) {
        if (toolCallId) context.onToolStatus?.(context.requestId, toolCallId, "Extracting icons");
        const output = await this.options.fileDownloadSandbox.extractArchiveEntries({
          sourcePath: plan.sourceFile.scratchFilePath,
          format: plan.sourceFile.format as "zip" | "tgz",
          paths: targets.map((entry) => entry.path),
          signal,
          onExecutionStarted: () => {
            if (toolCallId) {
              context.onToolExecutionContext?.(context.requestId, toolCallId, "sandbox");
            }
          },
        });
        const byPath = new Map(output.map((item) => [item.path, item.bytes]));
        for (const target of targets) {
          const bytes = byPath.get(target.path);
          if (!bytes || bytes.byteLength !== target.sizeBytes) {
            throw new PackDownloadSourceError("ARCHIVE_INVALID", "The sandbox archive output is invalid.");
          }
          const matched = plannedByPath.get(target.path)!;
          try {
            const validatedSvg = this.validateIconBytesOrThrow(
              Buffer.from(bytes),
              matched.planEntry.format,
              matched.planEntry.mime,
              matched.planEntry.name,
              target.path,
              plan.sourceFile.sanitizedFinalUrl,
            );
            extracted[matched.index] = {
              name: matched.planEntry.name,
              ...(matched.planEntry.category ? { category: matched.planEntry.category } : {}),
              keywords: matched.planEntry.keywords,
              sourceName: matched.planEntry.sourceName,
              sourceUrl: plan.sourceFile.sanitizedFinalUrl,
              selector: plan.sourceFile.selector,
              mime: matched.planEntry.mime,
              bytes: new Uint8Array(bytes),
              ...(validatedSvg ? { validatedSvg } : {}),
            };
          } catch (error) {
            if (!isUnsafeSvgImportError(error)) throw error;
            skippedIcons.push({
              name: matched.planEntry.name,
              source: `${plan.sourceFile.sanitizedFinalUrl}#${target.path}`,
              reason: error.message,
            });
            skippedEntryIndexes.add(matched.index);
          }
        }
      } else await readArchiveEntriesBytes(archive.index, targets, {
        signal,
        onEntry: async (target, bytes) => {
          if (signal.aborted) {
            throw new PackDownloadSourceError("CANCELLED", "Icon import stopped.");
          }
          const matched = plannedByPath.get(target.path);
          if (!matched) {
            throw new PackDownloadSourceError("ARCHIVE_INVALID", "Unexpected archive entry streamed.", {
              entryPath: target.path,
            });
          }
          checkedCount++;
          if (checkedCount === 1 || checkedCount % 16 === 0 || checkedCount === total) {
            context.onStatusMessage?.(`Checking icon ${checkedCount} of ${total}.`, "running");
            if (toolCallId) context.onToolProgress?.(toolCallId, checkedCount, total);
          }
          let validatedSvg: { sha256: string; width: number; height: number } | undefined;
          try {
            validatedSvg = this.validateIconBytesOrThrow(
              bytes,
              matched.planEntry.format,
              matched.planEntry.mime,
              matched.planEntry.name,
              target.path,
              plan.sourceFile.sanitizedFinalUrl,
            );
          } catch (error) {
            if (!isUnsafeSvgImportError(error)) throw error;
            skippedIcons.push({
              name: matched.planEntry.name,
              source: `${plan.sourceFile.sanitizedFinalUrl}#${target.path}`,
              reason: error.message,
            });
            skippedEntryIndexes.add(matched.index);
            return;
          }
          extracted[matched.index] = {
            name: matched.planEntry.name,
            ...(matched.planEntry.category ? { category: matched.planEntry.category } : {}),
            keywords: matched.planEntry.keywords,
            sourceName: matched.planEntry.sourceName,
            sourceUrl: plan.sourceFile.sanitizedFinalUrl,
            selector: plan.sourceFile.selector,
            mime: matched.planEntry.mime,
            bytes: new Uint8Array(bytes),
            ...(validatedSvg ? { validatedSvg } : {}),
          };
        },
      });

      for (const [index, item] of extracted.entries()) {
        if (skippedEntryIndexes.has(index)) continue;
        if (!item) {
          throw new PackDownloadSourceError("ARCHIVE_INVALID", "Not all planned icons were extracted from the archive.");
        }
        validatedItems.push(item);
      }
    }

    if (signal.aborted) {
      throw new PackDownloadSourceError("CANCELLED", "Icon import stopped.");
    }
    const latestContext = this.requireActiveContext(window);
    if (latestContext.workspaceId !== context.workspaceId ||
        latestContext.ownerGeneration !== context.ownerGeneration ||
        latestContext.requestId !== context.requestId ||
        latestContext.draftRevision !== plan.draftRevision) {
      throw new PackDownloadSourceError("STALE_HANDLE", "The Pack draft changed before import could commit.");
    }
    this.assertBoundSiteApprovalsCurrent(window, plan);

    const imported = await latestContext.importIcons(
      validatedItems,
      plan.sourceFile.sanitizedPageUrl,
      new URL(plan.sourceFile.sanitizedPageUrl).hostname.replace(/^www\./u, ""),
      signal,
      skippedIcons,
    );
    plan.committed = true;
    latestContext.onStatusMessage?.(
      `Added ${imported.addedCount} ${imported.addedCount === 1 ? "icon" : "icons"}.`,
      "completed",
    );
    return {
      ok: true,
      addedCount: imported.addedCount,
      inventoryCount: imported.inventoryCount,
      skippedCount: skippedIcons.length,
      skippedIcons: skippedIcons.map(({ name, source, reason }) => ({ name, source, reason })),
    };
  }

  private validateIconBytesOrThrow(
    bytes: Buffer,
    format: Exclude<DownloadSourceFormat, "zip" | "tgz">,
    mime: IconMimeType,
    name: string,
    entryPath: string | undefined,
    source: string,
  ): { sha256: string; width: number; height: number } | undefined {
    const details = entryPath ? { entryPath } : undefined;
    if (!bytes.byteLength || bytes.byteLength > DOWNLOAD_SOURCE_LIMITS.maxStandaloneIconBytes) {
      throw new PackDownloadSourceError(
        "ICON_INVALID",
        `The icon "${name}" is empty or exceeds the 32 MiB icon limit.`,
        { ...details, limitBytes: DOWNLOAD_SOURCE_LIMITS.maxStandaloneIconBytes },
      );
    }
    if (!hasValidFormatSignature(bytes, format)) {
      throw new PackDownloadSourceError(
        "ICON_INVALID",
        `The icon "${name}" bytes do not match ${format}.`,
        details,
      );
    }
    if (format === "svg") {
      try {
        safeSvgRenderer(bytes);
        transformSafeSvgIds(bytes, `probe-${sha256Hex(bytes).slice(0, 12)}`);
        const decoded = this.options.decodeImage(new Uint8Array(renderSafeSvg(bytes)));
        if (!decoded || decoded.width < 1 || decoded.height < 1) {
          throw new Error("Could not decode rendered SVG.");
        }
        return { sha256: sha256Hex(bytes), width: decoded.width, height: decoded.height };
      } catch (error) {
        if (error instanceof UnsafeSvgContentError) {
          throw new PackDownloadSourceError(
            "ICON_INVALID",
            `Skipped unsafe SVG "${name}" from "${source}": ${error.message}`,
            { ...details, unsafeSvg: true },
          );
        }
        throw new PackDownloadSourceError(
          "ICON_INVALID",
          `The SVG icon "${name}" from "${source}" failed safety checks: ${
            error instanceof Error ? error.message : "unknown error"
          }.`,
          details,
        );
      }
    }

    try {
      const info = rasterDimensions(bytes);
      if (info.mimeType !== mime) {
        throw new Error(`The raster icon "${name}" does not match ${mime}.`);
      }
      const decoded = this.options.decodeImage(new Uint8Array(bytes));
      if (!decoded || decoded.width < 1 || decoded.height < 1) {
        throw new Error(`The raster icon "${name}" could not be decoded.`);
      }
    } catch (error) {
      throw new PackDownloadSourceError(
        "ICON_INVALID",
        error instanceof Error ? error.message : `The icon "${name}" failed raster checks.`,
        details,
      );
    }
    return undefined;
  }

  toolsForWindow(window: ReferenceBrowserWindow): Tool[] {
    const wrap = (
      name: string,
      description: string,
      properties: Record<string, unknown>,
      required: string[],
      handler: (rawArgs: unknown, toolCallId?: string) => Promise<unknown>,
    ): Tool => ({
      name,
      description,
      parameters: {
        type: "object",
        properties,
        required,
        additionalProperties: false,
      },
      defer: "never",
      skipPermission: true,
      handler: async (rawArgs, invocation) => {
        try {
          const result = await handler(rawArgs, invocation?.toolCallId);
          return JSON.stringify(result);
        } catch (error) {
          return {
            textResultForLlm: JSON.stringify(formatPackDownloadToolError(error, name)),
            resultType: "failure",
          };
        }
      },
    });

    return [
      wrap(
        "pack_fetch_source_file",
        "Download one archive or standalone icon file using the original download link on the approved page on tabId. Do not pass an unlinked redirect destination. Leave requestLinkedSiteApproval unset for a same-site link; the host prompts for an unapproved redirect site before contacting it and resumes this call after the author grants access. On SITE_DENIED, report the denied site and stop instead of retrying. Returns fileId and downloadedFiles handles.",
        {
          tabId: { type: "string", description: "Shared browser tab ID showing the approved page." },
          url: { type: "string", description: "Original HTTP or HTTPS download link URL on that page, not an unlinked redirect destination." },
          format: { type: "string", enum: ["zip", "tgz", "svg", "png", "webp", "jpeg"] },
          requestLinkedSiteApproval: { type: "boolean", description: "Leave unset for a same-site link or redirect. Set true only when the approved page links directly to a separate publishing site." },
        },
        ["tabId", "url", "format"],
        (rawArgs, toolCallId) => this.fetchSourceFile(window, rawArgs, toolCallId),
      ),
      wrap(
        "pack_list_archive_entries",
        "Inspect a downloaded ZIP archive (by fileId) or an embedded ZIP entry (by fileId=parent archiveId and entryId) and return bounded metadata pages plus openArchives handles.",
        {
          fileId: { type: "string", description: "Downloaded ZIP fileId from pack_fetch_source_file, or parent archiveId when opening an embedded ZIP." },
          entryId: { type: "string", description: "Embedded ZIP entryId to open from a parent archiveId." },
          pathPrefix: { type: "string", description: "Optional whole-segment folder prefix filter." },
          cursor: { type: "string", description: "Optional nextCursor from the previous page." },
        },
        ["fileId"],
        (rawArgs, toolCallId) => this.listArchiveEntries(window, rawArgs, toolCallId),
      ),
      wrap(
        "pack_import_source_icons",
        'Plan or commit selected icons from an archiveId or standalone icon fileId. Example plan: {"action":"plan","sourceId":"archive-1","selection":{"includeGlobs":["SVG/**/*.svg"],"excludeGlobs":["**/.DS_Store"],"preferFormats":["svg","png"]}}. Example commit: {"action":"commit","planId":"plan-1"}.',
        {
          action: { type: "string", enum: ["plan", "commit"], description: "Use \"plan\" first to preview counts/categories and get planId, then \"commit\" to import." },
          sourceId: { type: "string", description: "Required for action \"plan\": an archiveId from pack_list_archive_entries or standalone icon fileId." },
          selection: {
            type: "object",
            additionalProperties: false,
            description: "Required for archives (omit for standalone icons). Provide either rule filters (includeGlobs/excludeGlobs/includePrefixes/excludePrefixes/preferFormats/preferVariantFolders) OR exact entries (entryIds or entryPaths).",
            properties: {
              entryIds: {
                type: "array",
                items: { type: "string" },
                description: "Exact mode: up to 256 unique entryId values from pack_list_archive_entries.",
              },
              entryPaths: {
                type: "array",
                items: { type: "string" },
                description: "Exact mode: up to 256 unique archive paths from pack_list_archive_entries (for example \"SVG/compute/vm.svg\").",
              },
              includePrefixes: {
                type: "array",
                items: { type: "string" },
                description: "Rule mode: folder prefixes matching whole path segments (empty means whole archive).",
              },
              excludePrefixes: {
                type: "array",
                items: { type: "string" },
                description: "Rule mode: folder prefixes to exclude (takes precedence over include).",
              },
              includeGlobs: {
                type: "array",
                items: { type: "string" },
                description: "Rule mode: glob patterns matching archive paths, such as \"SVG/**/*.svg\".",
              },
              excludeGlobs: {
                type: "array",
                items: { type: "string" },
                description: "Rule mode: glob patterns to exclude, such as \"**/.DS_Store\" or \"PNG/**\".",
              },
              preferFormats: {
                type: "array",
                items: { type: "string", enum: ["svg", "png", "webp", "jpeg"] },
                description: "Rule mode: preferred formats in priority order, such as [\"svg\", \"png\"].",
              },
              preferVariantFolders: {
                type: "array",
                items: { type: "string" },
                description: "Variant folder names in preference order; omitted from Pack categories.",
              },
            },
          },
          planId: { type: "string", description: "Required for action \"commit\": planId returned by action \"plan\"." },
        },
        ["action"],
        (rawArgs, toolCallId) => this.importSourceIcons(window, rawArgs, toolCallId),
      ),
    ];
  }
}
