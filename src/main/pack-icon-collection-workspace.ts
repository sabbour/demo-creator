import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import {
  packIconCollectionBriefSchemaV2,
  packIconCollectionBriefUpdateSchemaV2,
  packIconCollectionChangeSchemaV2,
  packIconCollectionBrowserAssetRequestSchemaV2,
  packIconCollectionBrowserInventoryRequestSchemaV2,
  packIconCollectionCreateCandidateSchemaV2,
  packIconCollectionFileSelectionSchemaV2,
  packIconCollectionIntakeSchemaV2,
  packIconCollectionLibraryAcceptanceSchemaV2,
  packIconCollectionSelectionSchemaV2,
  packIconCollectionWorkspaceSnapshotSchemaV2,
  packIconPreviewHandleReadSchemaV2,
  packIconPreviewHandleSchemaV2,
  packIconPreviewRequestSchemaV2,
  packIconCollectionPageRequestSchemaV2,
  packIconCollectionSafetyPageRequestSchemaV2,
  packIconCollectionPageSizeV2,
  normalizePackIconDiscoveredInventoryV2,
  type PackIconCollectionDraftPackageV2,
  type PackIconCollectionWorkspaceSnapshotV2,
  type PackIconPreviewHandleV2,
  type PackIconCollectionBrowserSnapshotV2,
  type PackIconCollectionPageV2,
  type PackIconCollectionSafetyPageV2,
  type PackIconCollectionAcceptedSummaryV2,
} from "../shared/pack-icon-collection.js";
import { packWorkspaceBindingSchemaV1, type PackWorkspaceBindingV1 } from "../shared/pack-creator.js";
import { copilotErrorMessage } from "../shared/copilot-errors.js";
import {
  packAssetFormatCompatibilityV2,
  packIconCollectionValidationChecksV2,
  packIconSourceFileEvidenceReceiptSchemaV2,
  packIconCollectionValidationRecordSchemaV2,
  packIdSchema,
  packLimitsIconCollectionV2,
  packPathSchema,
  packVersionSchema,
  type PackIconSourceFileEvidenceReceiptV2,
  type PackManifestV2IconCollection,
} from "../shared/packs.js";
import type { DirectorPackCreationBindingV1 } from "../shared/pack-intake.js";
import {
  computePackContentHashV2IconCollection,
  computePackIconCollectionValidationBindingV2,
  parsePackManifestYamlForFormat,
  stringifyPackManifestYamlForFormat,
  validatePackManifestV2IconCollection,
} from "../shared/pack-validation.js";
import { isAllowedPublicReferenceUrl } from "../shared/reference-browser.js";
import type { ReferenceBrowserWindow } from "./reference-browser.js";
import type {
  PackBrowserIconAssetRequestV1,
  PackBrowserIconAssetV1,
  PackBrowserIconInventoryAssetV2,
  PackBrowserIconInventoryDiscoveryV2,
  PackBrowserIconInventoryRequestV2,
  PackBrowserIconInventorySummaryV2,
} from "./browser-agent-control.js";
import { PackIconCollectionStore, type PackIconStoredAssetV2 } from "./pack-icon-collection-store.js";
import type { PackLibraryStore } from "./pack-library-store.js";
import type {
  MxcPackBuildWorkerService,
  PackChatToolWorkerStatusListenerV1,
} from "./pack-build-worker.js";
import {
  assertMediaFile,
  renderSafeSvg,
  safeSvgRenderer,
  transformSafeSvgIds,
  UnsafeSvgContentError,
} from "./safe-media.js";
import { rasterDimensions } from "./raster-image.js";

interface OpenIconWorkspace {
  snapshot: PackIconCollectionWorkspaceSnapshotV2;
  assets: PackIconStoredAssetV2[];
  draftPackage: PackIconCollectionDraftPackageV2 | null;
  directorCreation?: DirectorPackCreationBindingV1;
}
interface ActiveIconTask {
  taskId: string;
  controller: AbortController;
  completion: Promise<void>;
  kind?: "build" | "chat-download";
  resolveCompletion?: () => void;
  onToolStatus?: PackChatToolWorkerStatusListenerV1;
  onExecutionStarted?: () => void;
}

function skippedUnsafeSvgReport(
  findings: PackIconCollectionWorkspaceSnapshotV2["findings"],
): unknown[] {
  return findings
    .filter((finding) => finding.message.startsWith("Skipped unsafe SVG "))
    .map((finding) => ({
      result: "skipped",
      reason: finding.message,
    }));
}

interface PreviewHandleEntry {
  workspaceId: string;
  revision: number;
  bytes: Uint8Array;
  mime: PackIconPreviewHandleV2["mime"];
}

export interface PackIconCollectionWorkspaceOptions {
  store: PackIconCollectionStore;
  library: Pick<PackLibraryStore, "acceptIconCollection" | "listRecords" | "loadIconCollection">;
  chooseSourceFiles(window: ReferenceBrowserWindow): Promise<string[]>;
  acquireBrowserAssets?(
    window: ReferenceBrowserWindow,
    requests: PackBrowserIconAssetRequestV1[],
    options?: { signal?: AbortSignal },
  ): Promise<PackBrowserIconAssetV1[]>;
  discoverBrowserInventory?(
    window: ReferenceBrowserWindow,
  ): Promise<PackBrowserIconInventoryDiscoveryV2>;
  acquireBrowserInventory?(
    window: ReferenceBrowserWindow,
    request: PackBrowserIconInventoryRequestV2,
    options?: {
      signal?: AbortSignal;
      onProgress?: (acquired: number, total: number) => void;
    },
  ): Promise<PackBrowserIconInventoryAssetV2[]>;
  decodeImage(bytes: Uint8Array): { width: number; height: number } | null;
  packageBuilder?: Pick<MxcPackBuildWorkerService, "buildIconCollection">;
  onSnapshot(window: ReferenceBrowserWindow, snapshot: PackIconCollectionWorkspaceSnapshotV2): void;
  getDiscoveredInventory?(
    window: ReferenceBrowserWindow,
    inventoryHash?: string,
    packScopeKey?: string,
  ): Promise<PackBrowserIconInventorySummaryV2 | null>;
}

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const maxIconFileBytes = packLimitsIconCollectionV2.fileBytes;
const maxWorkspaceAssetCount = packLimitsIconCollectionV2.assets;

function iconDisplayName(asset: PackIconCollectionWorkspaceSnapshotV2["assets"][number]): string {
  return asset.name
    .replace(/\.[a-z0-9]+$/iu, "")
    .replace(/[-_]+/gu, " ")
    .replace(/([a-z])([A-Z])/gu, "$1 $2")
    .replace(/\s+/gu, " ")
    .trim();
}

function iconCategoryName(asset: PackIconCollectionWorkspaceSnapshotV2["assets"][number]): string {
  const explicit = asset.category?.trim();
  if (explicit) return explicit;
  const raw = asset.stableId || asset.receipt.filePath || asset.name;
  const segments = raw.split(/[\\/]/u).filter(Boolean);
  const file = segments.at(-1)?.replace(/\.[a-z0-9]+$/iu, "") || "";
  const parent = segments.length > 1 ? segments.at(-2) : "";
  const candidate = parent || file.match(/^(.+?)[\s_-]*\d+$/u)?.[1] || file;
  return candidate.replace(/[\s_-]*\d+$/u, "").replace(/[-_]+/gu, " ").trim() || "Other";
}

function iconInventoryHash(snapshot: PackIconCollectionWorkspaceSnapshotV2): string {
  return sha256(new TextEncoder().encode(snapshot.assets.map((asset) =>
    `${asset.assetId}:${asset.selected ? 1 : 0}:${asset.receipt.sha256}`).join("\n")));
}

function derivedId(prefix: string, value: string): string {
  const slug = value.normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^A-Za-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .replace(/^[^A-Za-z]+/u, "") || "item";
  return `${prefix}-${slug.slice(0, 110)}`;
}

export function iconPackIdFromProductName(productName: string): string {
  return derivedId("product", productName);
}

function packageFile(
  pathValue: string,
  role: "icon-original" | "icon-transformed" | "license" | "test-evidence",
  mime: "image/png" | "image/jpeg" | "image/webp" | "image/svg+xml" | "text/plain" | "application/json",
  bytes: Uint8Array,
) {
  return {
    path: packPathSchema.parse(pathValue),
    role,
    mime,
    byteCount: bytes.byteLength,
    sha256: sha256(bytes),
  };
}

function workspaceBinding(snapshot: PackIconCollectionWorkspaceSnapshotV2): PackWorkspaceBindingV1 {
  return {
    workspaceId: snapshot.workspaceId,
    expectedWorkspaceRevision: snapshot.revision,
    requestId: null,
    candidateId: snapshot.candidate?.candidateId ?? null,
    expectedCandidateRevision: snapshot.candidate?.revision ?? null,
    candidateHash: snapshot.candidate?.contentHash ?? null,
    browserEpoch: null,
  };
}

function sameBinding(left: PackWorkspaceBindingV1, right: PackWorkspaceBindingV1): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function sourceLocator(value: string): { kind: "opaque" | "public-url"; value: string } {
  const trimmed = value.trim();
  if (!trimmed) throw new Error("Enter the source name or address for these icons.");
  if (/^https?:/iu.test(trimmed)) {
    if (!isAllowedPublicReferenceUrl(trimmed)) throw new Error("Enter an allowed HTTP or HTTPS source address.");
    return { kind: "public-url", value: new URL(trimmed).href };
  }
  return { kind: "opaque", value: trimmed };
}

function publicUrlKey(value: string): string {
  return new URL(value).href;
}

function evidenceLocator(
  locator: { kind: "opaque" | "public-url"; value: string },
): { kind: "opaque" | "public-url"; value: string } {
  if (locator.kind !== "public-url") return locator;
  const url = new URL(locator.value);
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = "";
  return { kind: "public-url", value: url.href };
}

function extensionMime(filePath: string): "image/png" | "image/jpeg" | "image/webp" | "image/svg+xml" {
  switch (path.extname(filePath).toLowerCase()) {
    case ".png": return "image/png";
    case ".jpg":
    case ".jpeg": return "image/jpeg";
    case ".webp": return "image/webp";
    case ".svg": return "image/svg+xml";
    default: throw new Error("Choose PNG, JPEG, WebP, or SVG icon files.");
  }
}

function taskUpdate(
  snapshot: PackIconCollectionWorkspaceSnapshotV2,
  active: ActiveIconTask,
  patch: {
    status?: "running" | "paused" | "completed" | "stopped" | "failed";
    stage?: "preparing-icons" | "checking-icons" | "review";
    pauseReason?: "candidate-review" | "author-input" | "save" | null;
    message?: string;
    sequence?: number;
  },
): PackIconCollectionWorkspaceSnapshotV2 {
  const task = snapshot.creationTask;
  if (!task || task.taskId !== active.taskId) return snapshot;
  return packIconCollectionWorkspaceSnapshotSchemaV2.parse({
    ...snapshot,
    creationTask: {
      ...task,
      sequence: patch.sequence ?? task.sequence + 1,
      status: patch.status ?? task.status,
      stage: patch.stage ?? task.stage,
      pauseReason: patch.pauseReason === undefined ? task.pauseReason : patch.pauseReason,
      message: patch.message ?? task.message,
      updatedAt: new Date().toISOString(),
    },
  });
}

function skippedUnsafeSvgFinding(
  name: string,
  source: string,
  error: UnsafeSvgContentError,
  id?: string,
): PackIconCollectionWorkspaceSnapshotV2["findings"][number] {
  const identity = id ? `${name} (${id})` : name;
  return {
    assetId: null,
    severity: "warning",
    message: `Skipped unsafe SVG "${identity}" from "${source}": ${error.message}`,
  };
}

function mergeIconFindings(
  previous: PackIconCollectionWorkspaceSnapshotV2["findings"],
  additions: PackIconCollectionWorkspaceSnapshotV2["findings"],
): PackIconCollectionWorkspaceSnapshotV2["findings"] {
  const skipped = previous.filter(
    (finding) => finding.message.startsWith("Skipped unsafe SVG "),
  );
  const unique = new Map(
    [...skipped, ...additions].map((finding) => [
      `${finding.assetId ?? ""}\0${finding.severity}\0${finding.message}`,
      finding,
    ]),
  );
  return [...unique.values()].slice(-packLimitsIconCollectionV2.diagnostics);
}

export function buildPackIconCollectionDraftPackage(
  snapshot: PackIconCollectionWorkspaceSnapshotV2,
  storedAssets: readonly PackIconStoredAssetV2[],
): PackIconCollectionDraftPackageV2 {
  const selected = snapshot.assets.filter((asset) => asset.selected);
  if (!selected.length) throw new Error("Select at least one original icon before creating the Pack.");
  const storedById = new Map(storedAssets.map((asset) => [asset.assetId, asset]));
  const included: PackIconCollectionWorkspaceSnapshotV2["assets"] = [];
  const files: PackIconCollectionDraftPackageV2["files"] = [];
  const receipts: PackIconSourceFileEvidenceReceiptV2[] = [];
  const assets: PackManifestV2IconCollection["assets"] = [];
  const safetyEvidence: unknown[] = skippedUnsafeSvgReport(snapshot.findings);
  const identityEvidence: unknown[] = [];

  for (const asset of selected) {
    const stored = storedById.get(asset.assetId);
    if (!stored || stored.original.byteLength !== asset.receipt.byteCount ||
        sha256(stored.original) !== asset.receipt.sha256 || asset.safety.status !== "passing") {
      throw new Error(`The original icon "${asset.name}" failed its source or safety check.`);
    }
    let packagedBytes = stored.original;
    let packagedPath = asset.receipt.filePath;
    let packagedRole: "icon-original" | "icon-transformed" = "icon-original";
    if (asset.mime === "image/svg+xml") {
      try {
        safeSvgRenderer(Buffer.from(stored.original));
        packagedBytes = new Uint8Array(transformSafeSvgIds(
          Buffer.from(stored.original),
          iconIdPrefix(asset.assetId),
        ));
      } catch (error) {
        if (!(error instanceof UnsafeSvgContentError)) throw error;
        const source = asset.sourceUrl ?? asset.receipt.locator.value;
        safetyEvidence.push({
          asset: asset.assetId,
          name: asset.name,
          source,
          mime: asset.mime,
          result: "skipped",
          reason: `Skipped unsafe SVG "${asset.name}" (${asset.assetId}) from "${source}": ${error.message}`,
        });
        continue;
      }
      packagedPath = `icons/transformed/${asset.assetId}.svg`;
      packagedRole = "icon-transformed";
    }
    included.push(asset);
    files.push({
      path: asset.receipt.filePath,
      bytes: new Uint8Array(stored.original),
    });
    const originalFile = packageFile(asset.receipt.filePath, "icon-original", asset.mime, stored.original);
    const packagedFile = packagedPath === asset.receipt.filePath
      ? originalFile
      : packageFile(packagedPath, packagedRole, "image/svg+xml", packagedBytes);
    if (packagedPath !== asset.receipt.filePath) files.push({ path: packagedPath, bytes: packagedBytes });
    receipts.push({
      ...asset.receipt,
      locator: evidenceLocator(asset.receipt.locator),
    });
    assets.push({
      assetId: asset.assetId,
      filePath: packagedPath,
      evidenceId: asset.receipt.evidenceId,
      name: asset.name,
      ...(asset.category ? { category: asset.category } : {}),
      ...(asset.keywords ? { keywords: asset.keywords } : {}),
      ...(asset.sourceName ? { sourceName: asset.sourceName } : {}),
      ...(asset.sourceUrl !== undefined ? { sourceUrl: asset.sourceUrl } : {}),
    });
    safetyEvidence.push({
      asset: asset.assetId,
      sourceHash: asset.receipt.sha256,
      mime: asset.mime,
      result: "passing",
    });
    identityEvidence.push({
      asset: asset.assetId,
      originalHash: originalFile.sha256,
      packagedHash: packagedFile.sha256,
      transform: asset.mime === "image/svg+xml" ? iconIdPrefix(asset.assetId) : "byte-identical",
      result: "passing",
    });

  }

  if (!included.length) {
    const skipped = safetyEvidence.map((entry) => {
      const value = entry as { name?: string; source?: string; reason?: string };
      return value.name && value.source
        ? `"${value.name}" from "${value.source}"`
        : value.reason;
    }).filter(Boolean);
    throw new Error(`No safe original icon remains. Skipped unsafe SVG ${skipped.join(", ")}.`);
  }
  const safetyBytes = new TextEncoder().encode(JSON.stringify(safetyEvidence));
  const identityBytes = new TextEncoder().encode(JSON.stringify(identityEvidence));
  files.push({ path: "checks/asset-safety.json", bytes: safetyBytes });
  files.push({ path: "checks/icon-identity.json", bytes: identityBytes });
  const fileMetadata: PackManifestV2IconCollection["files"] = [];
  const transformedFileByPath = new Map<string, Uint8Array>();
  const assetByOriginalPath = new Map(included.map((entry) => [entry.receipt.filePath, entry]));
  for (const file of files) {
    const asset = assetByOriginalPath.get(file.path);
    if (asset) {
      fileMetadata.push(packageFile(file.path, "icon-original", asset.mime, file.bytes));
    } else if (file.path === "checks/asset-safety.json" || file.path === "checks/icon-identity.json") {
      fileMetadata.push(packageFile(file.path, "test-evidence", "application/json", file.bytes));
    } else {
      transformedFileByPath.set(file.path, file.bytes);
      fileMetadata.push(packageFile(file.path, "icon-transformed", "image/svg+xml", file.bytes));
    }
  }
  for (const asset of included) {
    if (asset.mime === "image/svg+xml" && !transformedFileByPath.has(`icons/transformed/${asset.assetId}.svg`)) {
      throw new Error(`The transformed SVG for "${asset.name}" is missing.`);
    }
  }

  const validationInput = computePackIconCollectionValidationBindingV2({
    schemaVersion: 2,
    kind: "icon-collection",
    identity: {
      packId: snapshot.brief.product.productId,
      version: snapshot.brief.version,
      name: snapshot.brief.product.name,
      product: snapshot.brief.product,
    },
    assetFormatCompatibility: packAssetFormatCompatibilityV2,
    transformVersion: "1.0.0",
    assetVerifierCompatibility: "1.0.0",
    components: [],
    files: fileMetadata,
    references: receipts,
    assets,
    validation: [],
    status: "draft",
    blockedReasons: ["Validation is being prepared."],
  }, sha256);
  const assetSafetyPassed = included.every((asset) => asset.safety.status === "passing");
  const sourceEvidencePassed = receipts.every((receipt) =>
    receipt.provenance.sourceRevisionHash === receipt.sha256 &&
    sha256(storedById.get(receipt.assetId)?.original ?? new Uint8Array()) === receipt.sha256);
  const identityPassed = included.every((asset) => {
    const stored = storedById.get(asset.assetId);
    if (!stored) return false;
    if (asset.mime !== "image/svg+xml") return true;
    return transformedFileByPath.has(`icons/transformed/${asset.assetId}.svg`);
  });
  const statuses = new Map<string, { passed: boolean; reason: string; evidencePaths: string[] }>([
    ["schema", { passed: true, reason: "", evidencePaths: [] }],
    ["asset-safety", {
      passed: assetSafetyPassed,
      reason: "One or more selected icons did not pass safety checks.",
      evidencePaths: ["checks/asset-safety.json"],
    }],
    ["source-evidence", {
      passed: sourceEvidencePassed,
      reason: "Review every selected source file before acceptance.",
      evidencePaths: receipts.map((receipt) => receipt.filePath),
    }],
    ["icon-identity", {
      passed: identityPassed,
      reason: "A packaged icon does not match the required deterministic transform.",
      evidencePaths: ["checks/icon-identity.json"],
    }],
  ]);
  const validation = packIconCollectionValidationChecksV2.map((check) => {
    const result = statuses.get(check)!;
    return packIconCollectionValidationRecordSchemaV2.parse({
      validationId: `validation-${check}-${randomUUID()}`,
      check,
      testId: `icon-${check}`,
      testVersion: "1.0.0",
      status: result.passed ? "passing" : "blocked",
      input: validationInput,
      evidencePaths: result.evidencePaths,
      reason: result.passed ? null : result.reason,
      decisionRecordId: null,
    });
  });
  const blockedReasons = validation.filter((record) => record.status !== "passing")
    .map((record) => `${record.check}: ${record.reason}`);
  const manifest: PackManifestV2IconCollection = validatePackManifestV2IconCollection({
    schemaVersion: 2,
    kind: "icon-collection",
    identity: {
      packId: snapshot.brief.product.productId,
      version: snapshot.brief.version,
      name: snapshot.brief.product.name,
      product: snapshot.brief.product,
    },
    assetFormatCompatibility: packAssetFormatCompatibilityV2,
    transformVersion: "1.0.0",
    assetVerifierCompatibility: "1.0.0",
    components: [],
    files: fileMetadata,
    references: receipts,
    assets,
    validation,
    ...(blockedReasons.length
      ? { status: "draft" as const, blockedReasons }
      : { status: "validated-candidate" as const, blockedReasons: [] }),
  }, sha256);
  const manifestYaml = stringifyPackManifestYamlForFormat(manifest, sha256);
  return {
    manifest,
    manifestYaml,
    files: files.map((file) => ({ path: file.path, bytes: new Uint8Array(file.bytes) })),
  };
}


export class PackIconCollectionWorkspaceService {
  private readonly open = new WeakMap<ReferenceBrowserWindow, OpenIconWorkspace>();
  private readonly byId = new Map<string, { window: ReferenceBrowserWindow; workspace: OpenIconWorkspace }>();
  private readonly tasks = new WeakMap<ReferenceBrowserWindow, ActiveIconTask>();
  private readonly previewHandles = new WeakMap<ReferenceBrowserWindow, Map<string, PreviewHandleEntry>>();

  constructor(private readonly options: PackIconCollectionWorkspaceOptions) {}

  async create(
    window: ReferenceBrowserWindow,
    intakeValue: unknown,
    directorCreation?: DirectorPackCreationBindingV1,
    isDirectorCurrent?: () => boolean,
  ): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    this.assertNoOpenWorkspace(window);
    const intake = packIconCollectionIntakeSchemaV2.parse(intakeValue);
    const productId = derivedId("product", intake.productName);
    const normalizedReferences = [...new Set(intake.references.map((address) => {
      if (!isAllowedPublicReferenceUrl(address)) throw new Error("References must use allowed HTTP or HTTPS addresses.");
      return publicUrlKey(address);
    }))];
    const sources = normalizedReferences.map((address) => {
      const url = address;
      return { sourceId: `source-${randomUUID()}`, name: new URL(url).hostname, locator: { kind: "public-url" as const, value: url } };
    });
    const snapshot = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
      schemaVersion: 2,
      kind: "icon-collection",
      workspaceId: directorCreation?.workspaceId ?? `icon-workspace-${randomUUID()}`,
      revision: 0,
      brief: packIconCollectionBriefSchemaV2.parse({
        schemaVersion: 2,
        contentType: "icon-collection",
        product: { productId, name: intake.productName.trim() },
        version: packVersionSchema.parse(intake.version ?? "1.0.0"),
        intendedContents: intake.intendedContents.trim(),
        sourceIds: sources.map((source) => source.sourceId),
      }),
      sources,
      references: sources.filter((source) => source.locator.kind === "public-url")
        .map((source) => ({ referenceId: source.sourceId, url: source.locator.value })),
      assets: [],
      candidate: null,
      creationTask: null,
      findings: [],
    });
    const workspace: OpenIconWorkspace = {
      snapshot,
      assets: [],
      draftPackage: null,
      ...(directorCreation ? { directorCreation } : {}),
    };
    if (isDirectorCurrent && !isDirectorCurrent()) {
      throw new Error("The Director Pack creation stopped before the owner write.");
    }
    await this.options.store.save(workspace);
    this.attach(window, workspace);
    return snapshot;
  }

  async load(window: ReferenceBrowserWindow, workspaceIdValue: unknown): Promise<PackIconCollectionWorkspaceSnapshotV2 | null> {
    const workspaceId = packIdSchema.parse(workspaceIdValue);
    const alreadyOpen = this.open.get(window);
    if (alreadyOpen && !window.isDestroyed() && alreadyOpen.snapshot.workspaceId === workspaceId) {
      this.options.onSnapshot(window, alreadyOpen.snapshot);
      return alreadyOpen.snapshot;
    }
    if (alreadyOpen && !window.isDestroyed()) {
      if (!await this.close(window)) throw new Error("The current Pack workspace could not be closed.");
    }
    const loaded = await this.options.store.load(workspaceId);
    if (!loaded) return null;
    if (loaded.snapshot.creationTask?.status === "running") {
      loaded.snapshot = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
        ...loaded.snapshot,
        creationTask: {
          ...loaded.snapshot.creationTask,
          sequence: loaded.snapshot.creationTask.sequence + 1,
          status: "stopped",
          stage: "review",
          pauseReason: null,
          message: "The icon Pack task stopped when Demo Creator closed.",
          updatedAt: new Date().toISOString(),
        },
      });
      await this.options.store.save(loaded);
    }
    const workspace: OpenIconWorkspace = loaded;
    this.validateWorkspace(workspace);
    const inventory = workspace.snapshot.discoveredInventory ??
      await this.options.getDiscoveredInventory?.(
        window, undefined, `pack:${workspace.snapshot.workspaceId}`);
    if (inventory && !workspace.snapshot.discoveredInventory) {
      workspace.snapshot = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
        ...workspace.snapshot,
        discoveredInventory: normalizePackIconDiscoveredInventoryV2(inventory),
      });
      await this.options.store.save(workspace);
    }
    this.attach(window, workspace);
    return workspace.snapshot;
  }

  list(): Promise<Awaited<ReturnType<PackIconCollectionStore["list"]>>> {
    return this.options.store.list();
  }

  listSummaries(): Promise<Awaited<ReturnType<PackIconCollectionStore["listSummaries"]>>> {
    return this.options.store.listSummaries();
  }

  async delete(window: ReferenceBrowserWindow, workspaceIdValue: unknown): Promise<boolean> {
    const workspaceId = packIdSchema.parse(workspaceIdValue);
    const open = this.byId.get(workspaceId);
    if (open) await this.close(open.window);
    return this.options.store.delete(workspaceId);
  }

  async rollbackCreated(
    window: ReferenceBrowserWindow,
    workspaceIdValue: unknown,
    ownerIsCurrent: () => boolean,
    beforeDelete?: () => void,
  ): Promise<void> {
    const workspaceId = packIdSchema.parse(workspaceIdValue);
    const open = this.open.get(window);
    if (!open || open.snapshot.workspaceId !== workspaceId || !ownerIsCurrent()) {
      throw new Error("The Pack workspace owner changed during cleanup.");
    }
    const closed = await this.close(window, workspaceBinding(open.snapshot));
    if (!closed) throw new Error("The incomplete icon Pack workspace could not be closed.");
    beforeDelete?.();
    const deleted = await this.options.store.delete(workspaceId);
    if (!deleted) throw new Error("The incomplete icon Pack workspace could not be removed.");
  }

  currentSnapshot(window: ReferenceBrowserWindow): PackIconCollectionWorkspaceSnapshotV2 | null {
    return this.open.get(window)?.snapshot ?? null;
  }

  browserSnapshot(
    window: ReferenceBrowserWindow,
  ): PackIconCollectionBrowserSnapshotV2 | null {
    const snapshot = this.open.get(window)?.snapshot;
    return snapshot ? this.toBrowserSnapshot(snapshot) : null;
  }

  toBrowserSnapshot(
    snapshot: PackIconCollectionWorkspaceSnapshotV2,
  ): PackIconCollectionBrowserSnapshotV2 {
    const activeAssetCount = snapshot.assets.filter((asset) => asset.selected).length;
    return {
      ...snapshot,
      assets: [],
      findings: [],
      assetCount: snapshot.assets.length,
      activeAssetCount,
      removedAssetCount: snapshot.assets.length - activeAssetCount,
      skippedAssetCount: snapshot.findings.filter((finding) =>
        finding.message.startsWith("Skipped unsafe SVG ")).length,
      lastRemovedAssetId: [...snapshot.assets].reverse().find((asset) => !asset.selected)?.assetId ?? null,
      inventoryHash: iconInventoryHash(snapshot),
    };
  }

  releaseWindow(window: ReferenceBrowserWindow): void {
    const task = this.tasks.get(window);
    task?.controller.abort();
    this.tasks.delete(window);
    const workspace = this.open.get(window);
    if (workspace) this.byId.delete(workspace.snapshot.workspaceId);
    this.open.delete(window);
    this.invalidatePreviewHandles(window);
  }

  currentDirectorCreationBinding(
    window: ReferenceBrowserWindow,
  ): DirectorPackCreationBindingV1 | undefined {
    return this.open.get(window)?.directorCreation;
  }

  async updateBrief(
    window: ReferenceBrowserWindow,
    requestValue: unknown,
  ): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    const request = packIconCollectionBriefUpdateSchemaV2.parse(requestValue);
    const workspace = this.requireWorkspace(window, request.binding);
    const desiredReferences = [...new Set(request.references.map((address) => publicUrlKey(address)))];
    for (const address of desiredReferences) {
      if (!isAllowedPublicReferenceUrl(address)) {
        throw new Error("References must use allowed HTTP or HTTPS addresses.");
      }
    }

    const protectedSourceIds = new Set(workspace.snapshot.assets.map((asset) => asset.sourceId));
    for (const source of workspace.snapshot.sources) {
      if (protectedSourceIds.has(source.sourceId) &&
          source.locator.kind === "public-url" &&
          !desiredReferences.includes(publicUrlKey(source.locator.value))) {
        throw new Error(`Keep the reference for ${source.name} while the Pack uses its icon files.`);
      }

    }

    const retainedSources: PackIconCollectionWorkspaceSnapshotV2["sources"] = [];
    const retainedReferenceUrls = new Set<string>();
    for (const source of workspace.snapshot.sources) {
      if (protectedSourceIds.has(source.sourceId)) {
        retainedSources.push(source);
        if (source.locator.kind === "public-url") {
          retainedReferenceUrls.add(publicUrlKey(source.locator.value));
        }
        continue;
      }
      if (source.locator.kind === "public-url" &&
          desiredReferences.includes(publicUrlKey(source.locator.value)) &&
          !retainedReferenceUrls.has(publicUrlKey(source.locator.value))) {
        retainedSources.push(source);
        retainedReferenceUrls.add(publicUrlKey(source.locator.value));
      }
    }
    const nextSources = [...retainedSources];
    for (const address of desiredReferences) {
      if (nextSources.some((source) =>
        source.locator.kind === "public-url" &&
        publicUrlKey(source.locator.value) === publicUrlKey(address))) continue;
      nextSources.push({
        sourceId: `source-${randomUUID()}`,
        name: new URL(address).hostname,
        locator: { kind: "public-url", value: address },
      });
    }
    const sourceIds = nextSources.map((source) => source.sourceId);
    const references = nextSources
      .filter((source) => source.locator.kind === "public-url")
      .map((source) => ({
        referenceId: source.sourceId,
        url: source.locator.value,
      }));
    const referenceScopeChanged =
      JSON.stringify(sourceIds) !== JSON.stringify(workspace.snapshot.brief.sourceIds);
    const briefContentChanged =
      request.version !== workspace.snapshot.brief.version ||
      request.intendedContents.trim() !== workspace.snapshot.brief.intendedContents ||
      referenceScopeChanged;
    const nextSourceLabel = request.sourceLabel.trim();
    const noOp =
      request.version === workspace.snapshot.brief.version &&
      request.intendedContents.trim() === workspace.snapshot.brief.intendedContents &&
      JSON.stringify(desiredReferences) === JSON.stringify(
        workspace.snapshot.references.map((reference) => publicUrlKey(reference.url)),
      ) &&
      (nextSourceLabel === (workspace.snapshot.brief.sourceLabel ?? "") ||
        (!workspace.snapshot.brief.sourceLabel &&
          nextSourceLabel === workspace.snapshot.brief.product.name));
    if (noOp) return workspace.snapshot;
    const task = this.tasks.get(window);
    if (task) throw new Error("Wait for the current icon Pack task before editing the brief.");
    const next = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
      ...workspace.snapshot,
      revision: workspace.snapshot.revision + 1,
      brief: {
        ...workspace.snapshot.brief,
        version: request.version,
        intendedContents: request.intendedContents.trim(),
        sourceLabel: nextSourceLabel,
        sourceIds,
      },
      sources: nextSources,
      references,
      candidate: briefContentChanged ? null : workspace.snapshot.candidate,
      creationTask: briefContentChanged ? null : workspace.snapshot.creationTask,
      findings: briefContentChanged ? [] : workspace.snapshot.findings,
    });
    await this.saveAndPublish(window, {
      snapshot: next,
      assets: workspace.assets,
      draftPackage: briefContentChanged ? null : workspace.draftPackage,
    });
    return next;
  }

  async setDiscoveredInventory(
    window: ReferenceBrowserWindow,
    summary: PackBrowserIconInventorySummaryV2,
  ): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    const workspace = this.open.get(window);
    if (!workspace) throw new Error("Open an icon Pack workspace before recording inventory.");
    const next = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
      ...workspace.snapshot,
      revision: workspace.snapshot.revision + 1,
      discoveredInventory: normalizePackIconDiscoveredInventoryV2(summary),
    });
    await this.saveAndPublish(window, { ...workspace, snapshot: next });
    return next;
  }

  async close(window: ReferenceBrowserWindow, bindingValue?: unknown): Promise<boolean> {
    const workspace = this.open.get(window);
    if (!workspace) return true;
    if (bindingValue !== undefined && bindingValue !== null) {
      const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
      if (!sameBinding(binding, workspaceBinding(workspace.snapshot))) throw new Error("The icon Pack changed before it could close.");
    }
    const task = this.tasks.get(window);
    if (task) {
      task.controller.abort();
      await task.completion;
    }
    if (this.open.get(window) !== workspace ||
        this.byId.get(workspace.snapshot.workspaceId)?.workspace !== workspace) {
      return false;
    }
    this.invalidatePreviewHandles(window);
    this.open.delete(window);
    this.byId.delete(workspace.snapshot.workspaceId);
    return true;
  }

  async addFiles(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    const request = packIconCollectionFileSelectionSchemaV2.parse(requestValue);
    const workspace = this.requireWorkspace(window, request.binding);
    const locator = sourceLocator(request.sourceLabel);
    const selectedPaths = await this.options.chooseSourceFiles(window);
    this.assertCurrent(window, workspace, request.binding);
    if (selectedPaths.length === 0) return workspace.snapshot;
    if (workspace.snapshot.assets.length + selectedPaths.length > maxWorkspaceAssetCount) {
      throw new Error("The icon Pack has reached its asset limit.");
    }

    const sourceId = `source-${randomUUID()}`;
    const source = { sourceId, name: request.sourceLabel.trim(), locator };
    const newAssets: Array<{ metadata: PackIconCollectionWorkspaceSnapshotV2["assets"][number]; stored: PackIconStoredAssetV2 }> = [];
    const skipped: PackIconCollectionWorkspaceSnapshotV2["findings"] = [];
    for (const filePath of selectedPaths) {
      if (workspace.snapshot.assets.length + newAssets.length >= maxWorkspaceAssetCount) {
        throw new Error("The icon Pack has reached its asset limit.");
      }
      const fileInfo = await lstat(filePath);
      if (!fileInfo.isFile() || fileInfo.isSymbolicLink() || fileInfo.size < 1 || fileInfo.size > maxIconFileBytes) {
        throw new Error("Each icon source must be a regular file no larger than 32 MiB.");
      }
      await assertMediaFile(filePath, "screenshot");
      const original = await readFile(filePath);
      const mime = extensionMime(filePath);
      if (mime === "image/svg+xml") {
        try {
          this.assertSafeIcon(
            new Uint8Array(original),
            mime,
            path.basename(filePath),
            filePath,
          );
        } catch (error) {
          if (!(error instanceof UnsafeSvgContentError)) throw error;
          skipped.push(skippedUnsafeSvgFinding(path.basename(filePath), filePath, error));
          continue;
        }
      }
      if (mime !== "image/svg+xml") {
        const raster = rasterDimensions(original);
        if (raster.mimeType !== mime) throw new Error(`The icon file contents do not match ${mime}.`);
      }
      const decoded = this.options.decodeImage(new Uint8Array(mime === "image/svg+xml"
        ? renderSafeSvg(Buffer.from(original))
        : original));
      if (!decoded || decoded.width < 1 || decoded.height < 1) {
        throw new Error(`The icon "${path.basename(filePath)}" could not be decoded.`);
      }
      const assetId = `icon-${derivedId("asset", path.parse(filePath).name).slice(6, 70)}-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
      const fileName = `${assetId}${path.extname(filePath).toLowerCase()}`;
      const digest = sha256(original);
      const receipt: PackIconSourceFileEvidenceReceiptV2 = packIconSourceFileEvidenceReceiptSchemaV2.parse({
        schemaVersion: 2,
        evidenceId: `evidence-${randomUUID()}`,
        sourceId,
        assetId,
        representation: "icon",
        filePath: `icons/original/${fileName}`,
        byteCount: original.byteLength,
        sha256: digest,
        locator,
        recordedAt: new Date().toISOString(),
        redaction: "not-required",
        review: "reviewed",
        supplyPurposes: ["local-review", "pack-asset"],
        provenance: { kind: "source-file", sourceRevisionHash: digest },
      });
      newAssets.push({
        metadata: {
          assetId,
          name: path.parse(filePath).name,
          sourceId,
          mime,
          selected: true,
          safety: { status: "passing", reason: null },
          receipt,
        },
        stored: { assetId, original: new Uint8Array(original), license: null },
      });
    }
    const sources = [...workspace.snapshot.sources, source];
    const brief = { ...workspace.snapshot.brief, sourceIds: [...workspace.snapshot.brief.sourceIds, sourceId] };
    const next = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
      ...workspace.snapshot,
      revision: workspace.snapshot.revision + 1,
      brief,
      sources,
      assets: [...workspace.snapshot.assets, ...newAssets.map((item) => item.metadata)],
      candidate: null,
      creationTask: null,
      findings: mergeIconFindings(workspace.snapshot.findings, skipped),
    });
    const nextWorkspace: OpenIconWorkspace = {
      ...workspace,
      snapshot: next,
      assets: [...workspace.assets, ...newAssets.map((item) => item.stored)],
      draftPackage: null,
    };
    await this.saveAndPublish(window, nextWorkspace);
    return next;
  }

  async discoverBrowserInventory(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
  ): Promise<PackBrowserIconInventoryDiscoveryV2> {
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    const workspace = this.requireWorkspace(window, binding);
    if (!this.options.discoverBrowserInventory) {
      throw new Error("Shared-browser inventory discovery is unavailable.");
    }
    const inventory = await this.options.discoverBrowserInventory(window);
    this.assertCurrent(window, workspace, binding);
    const next = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
      ...workspace.snapshot,
      revision: workspace.snapshot.revision + 1,
      discoveredInventory: normalizePackIconDiscoveredInventoryV2({
        ...inventory,
        discoveredAt: new Date().toISOString(),
      }),
    });
    await this.saveAndPublish(window, { ...workspace, snapshot: next });
    return inventory;
  }

  async addBrowserAssets(
    window: ReferenceBrowserWindow,
    requestValue: unknown,
    options?: { signal?: AbortSignal },
  ): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    const request = packIconCollectionBrowserAssetRequestSchemaV2.parse(requestValue);
    const workspace = this.requireWorkspace(window, request.binding);
    if (!this.options.acquireBrowserAssets) {
      throw new Error("Approved shared-browser asset acquisition is unavailable.");
    }
    const acquired = await this.options.acquireBrowserAssets(window, request.assets, {
      ...(options?.signal ? { signal: options.signal } : {}),
    });
    this.assertCurrent(window, workspace, request.binding);
    if (!acquired.length) throw new Error("The approved page selection did not provide icon files.");
    if (acquired.length !== request.assets.length ||
        workspace.snapshot.assets.length + acquired.length > maxWorkspaceAssetCount) {
      throw new Error("The approved page icon selection changed or exceeds the asset limit.");
    }
    const sourceId = `source-${randomUUID()}`;
    const source = {
      sourceId,
      name: request.sourceLabel.trim(),
      locator: { kind: "public-url" as const, value: acquired[0]!.pageUrl },
    };
    const additions: Array<{
      metadata: PackIconCollectionWorkspaceSnapshotV2["assets"][number];
      stored: PackIconStoredAssetV2;
    }> = [];
    const skipped: PackIconCollectionWorkspaceSnapshotV2["findings"] = [];
    for (const [index, item] of acquired.entries()) {
      const approved = request.assets[index]!;
      if (item.name !== approved.name || item.selector !== approved.selector) {
        throw new Error("The approved page icon selection changed.");
      }
      const original = new Uint8Array(item.bytes);
      try {
        this.assertSafeIcon(original, item.mime, approved.name, item.sourceUrl ?? item.pageUrl);
      } catch (error) {
        if (!(error instanceof UnsafeSvgContentError)) throw error;
        skipped.push(skippedUnsafeSvgFinding(approved.name, item.sourceUrl ?? item.pageUrl, error));
        continue;
      }
      const decoded = this.options.decodeImage(new Uint8Array(item.mime === "image/svg+xml"
        ? renderSafeSvg(Buffer.from(original))
        : original));
      if (!decoded || decoded.width < 1 || decoded.height < 1) {
        throw new Error(`The icon "${approved.name}" could not be decoded.`);
      }
      const assetId = `icon-${derivedId("asset", approved.name).slice(6, 70)}-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
      const extension = item.mime === "image/svg+xml" ? "svg"
        : item.mime === "image/png" ? "png"
        : item.mime === "image/webp" ? "webp" : "jpg";
      const digest = sha256(original);
      const receipt = packIconSourceFileEvidenceReceiptSchemaV2.parse({
        schemaVersion: 2,
        evidenceId: `evidence-${randomUUID()}`,
        sourceId,
        assetId,
        representation: "icon",
        filePath: `icons/original/${assetId}.${extension}`,
        byteCount: original.byteLength,
        sha256: digest,
        locator: evidenceLocator(source.locator),
        recordedAt: new Date().toISOString(),
        redaction: "not-required",
        review: "reviewed",
        supplyPurposes: ["local-review", "pack-asset"],
        provenance: {
          kind: "shared-browser",
          pageUrl: item.pageUrl,
          sourceUrl: item.sourceUrl,
          selector: item.selector,
          sourceRevisionHash: digest,
        },
      });
      additions.push({
        metadata: {
          assetId,
          name: approved.name,
          sourceId,
          category: item.categoryPath?.at(-1) ||
            (new URL(item.pageUrl).pathname.split("/").filter(Boolean).at(-1) || "Icons")
              .replace(/[-_]+/gu, " ")
              .replace(/\b\w/gu, (value) => value.toUpperCase()),
          keywords: item.keywords ??
            [...new Set(approved.name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])],
          sourceName: item.sourceName ?? approved.name,
          sourceUrl: item.sourceUrl,
          mime: item.mime,
          selected: true,
          safety: { status: "passing", reason: null },
          receipt,
        },
        stored: { assetId, original, license: null },
      });
    }
    const next = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
      ...workspace.snapshot,
      revision: workspace.snapshot.revision + 1,
      brief: {
        ...workspace.snapshot.brief,
        sourceIds: [...workspace.snapshot.brief.sourceIds, sourceId],
      },
      sources: [...workspace.snapshot.sources, source],
      references: [...workspace.snapshot.references, {
        referenceId: sourceId,
        url: source.locator.value,
      }],
      assets: [...workspace.snapshot.assets, ...additions.map((item) => item.metadata)],
      candidate: null,
      creationTask: null,
      findings: mergeIconFindings(workspace.snapshot.findings, skipped),
    });
    await this.saveAndPublish(window, {
      snapshot: next,
      assets: [...workspace.assets, ...additions.map((item) => item.stored)],
      draftPackage: null,
    });
    return next;
  }

  async addBrowserInventory(
    window: ReferenceBrowserWindow,
    requestValue: unknown,
    options?: { signal?: AbortSignal },
  ): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    const request = packIconCollectionBrowserInventoryRequestSchemaV2.parse(requestValue);
    const workspace = this.requireWorkspace(window, request.binding);
    if (!this.options.acquireBrowserInventory) {
      throw new Error("Approved shared-browser full-library acquisition is unavailable.");
    }
    if (request.items && request.items.length !== request.expectedCount) {
      throw new Error("The approved icon count does not match the inventory.");
    }
    if (workspace.snapshot.assets.length + request.expectedCount > maxWorkspaceAssetCount) {
      throw new Error(`Adding ${request.expectedCount} icons exceeds the ${maxWorkspaceAssetCount}-icon collection limit.`);
    }
    const existingStableIds = new Set(
      workspace.snapshot.assets.map((asset) => asset.stableId).filter((id): id is string => Boolean(id)),
    );
    if (request.items) {
      for (const item of request.items) {
        if (existingStableIds.has(item.stableId)) {
          throw new Error(`Icon "${item.name}" (${item.stableId}) is already in this Pack.`);
        }
      }
    }

    let publishedProgress = false;
    let acquired: PackBrowserIconInventoryAssetV2[];
    try {
      acquired = await this.options.acquireBrowserInventory(window, {
        pageUrl: request.pageUrl,
        inventoryHash: request.inventoryHash,
        expectedCount: request.expectedCount,
        ...(request.items ? { items: request.items } : {}),
      }, {
        ...(options?.signal ? { signal: options.signal } : {}),
        onProgress: (acquiredCount, totalCount) => {
          if (this.open.get(window)?.snapshot.workspaceId === workspace.snapshot.workspaceId) {
            publishedProgress = true;
            this.options.onSnapshot(window, {
              ...workspace.snapshot,
              intakeProgress: {
                acquired: acquiredCount,
                total: totalCount,
                sourceLabel: request.sourceLabel.trim(),
              },
            });
          }
        },
      });
    } catch (error) {
      this.clearPublishedIntakeProgress(window, workspace, publishedProgress);
      throw error;
    }
    try {
      this.assertCurrent(window, workspace, request.binding);
      if (acquired.length !== request.expectedCount) {
        throw new Error("The shared page did not return every approved icon.");
      }

      const existingBytes = workspace.assets.reduce(
        (sum, item) => sum + item.original.byteLength + (item.license?.byteLength ?? 0),
        0,
      );
      let incomingBytes = 0;
      const sourceId = `source-${randomUUID()}`;
      const source = {
        sourceId,
        name: request.sourceLabel.trim(),
        locator: { kind: "public-url" as const, value: request.pageUrl },
      };
      const additions: Array<{
        metadata: PackIconCollectionWorkspaceSnapshotV2["assets"][number];
        stored: PackIconStoredAssetV2;
      }> = [];
      const skipped: PackIconCollectionWorkspaceSnapshotV2["findings"] = [];
      const seenStableIds = new Set<string>();
      const recordedAt = new Date().toISOString();

      for (let index = 0; index < acquired.length; index++) {
        if (options?.signal?.aborted) throw new Error("Icon acquisition was cancelled.");
        const item = acquired[index]!;
        const approved = request.items?.[index];
        if ((approved && (item.stableId !== approved.stableId || item.name !== approved.name ||
            item.selector !== approved.selector || item.pageUrl !== approved.pageUrl)) ||
            existingStableIds.has(item.stableId) ||
            seenStableIds.has(item.stableId)) {
          throw new Error("The acquired icon identity no longer matches the approved inventory.");
        }
        seenStableIds.add(item.stableId);
        const original = new Uint8Array(item.bytes);
        try {
          this.assertSafeIcon(original, item.mime, item.name, item.sourceUrl ?? item.pageUrl, item.stableId);
        } catch (error) {
          if (!(error instanceof UnsafeSvgContentError)) throw error;
          skipped.push(skippedUnsafeSvgFinding(
            item.name,
            item.sourceUrl ?? item.pageUrl,
            error,
            item.stableId,
          ));
          continue;
        }
        incomingBytes += original.byteLength;
        if (existingBytes + incomingBytes > packLimitsIconCollectionV2.aggregateBytes) {
          throw new Error("The acquired icons exceed the collection byte limit.");
        }
        const decoded = this.options.decodeImage(new Uint8Array(item.mime === "image/svg+xml"
          ? renderSafeSvg(Buffer.from(original))
          : original));
        if (!decoded || decoded.width < 1 || decoded.height < 1) {
          throw new Error(`The icon "${item.name}" could not be decoded.`);
        }
        const assetId = `icon-${derivedId("asset", item.name).slice(6, 56)}-${sha256(new TextEncoder().encode(item.stableId)).slice(0, 12)}`;
        const extension = item.mime === "image/svg+xml" ? "svg"
          : item.mime === "image/png" ? "png"
          : item.mime === "image/webp" ? "webp" : "jpg";
        const digest = sha256(original);
        const receipt = packIconSourceFileEvidenceReceiptSchemaV2.parse({
          schemaVersion: 2,
          evidenceId: `evidence-${randomUUID()}`,
          sourceId,
          assetId,
          representation: "icon",
          filePath: `icons/original/${assetId}.${extension}`,
          byteCount: original.byteLength,
          sha256: digest,
          locator: evidenceLocator(source.locator),
          recordedAt,
          redaction: "not-required",
          review: "reviewed",
          supplyPurposes: ["local-review", "pack-asset"],
          provenance: {
            kind: "shared-browser",
            pageUrl: item.pageUrl,
            sourceUrl: item.sourceUrl,
            selector: item.selector,
            sourceRevisionHash: digest,
          },
        });
        additions.push({
          metadata: {
            assetId,
            name: item.name,
            sourceId,
            stableId: item.stableId,
            ...(item.categoryPath?.at(-1)?.trim()
              ? { category: item.categoryPath.at(-1)!.trim() }
              : {}),
            keywords: item.keywords ?? [],
            sourceName: item.sourceName ?? item.name,
            sourceUrl: item.sourceUrl,
            mime: item.mime,
            selected: true,
            safety: { status: "passing", reason: null },
            receipt,
          },
          stored: { assetId, original, license: null },
        });
      }
      const next = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
        ...workspace.snapshot,
        revision: workspace.snapshot.revision + 1,
        brief: {
          ...workspace.snapshot.brief,
          sourceIds: [...workspace.snapshot.brief.sourceIds, sourceId],
        },
        sources: [...workspace.snapshot.sources, source],
        references: [...workspace.snapshot.references, {
          referenceId: sourceId,
          url: source.locator.value,
        }],
        assets: [...workspace.snapshot.assets, ...additions.map((item) => item.metadata)],
        candidate: null,
        creationTask: workspace.snapshot.creationTask,
        intakeProgress: null,
        findings: mergeIconFindings(workspace.snapshot.findings, skipped),
      });
      await this.saveAndPublish(window, {
        snapshot: next,
        assets: [...workspace.assets, ...additions.map((item) => item.stored)],
        draftPackage: null,
      });
      return next;
    } catch (error) {
      this.clearPublishedIntakeProgress(window, workspace, publishedProgress);
      throw error;
    }
  }

  private clearPublishedIntakeProgress(
    window: ReferenceBrowserWindow,
    workspace: OpenIconWorkspace,
    published: boolean,
  ): void {
    if (!published) return;
    const current = this.open.get(window);
    if (current?.snapshot.workspaceId === workspace.snapshot.workspaceId &&
        !window.isDestroyed()) {
      this.options.onSnapshot(window, { ...current.snapshot, intakeProgress: null });
    }
  }

  publishDownloadStatus(
    window: ReferenceBrowserWindow,
    message: string,
  ): void {
    const current = this.open.get(window);
    if (!current || window.isDestroyed()) return;
    const previous = current.snapshot.creationTask;
    const nextTask = {
      schemaVersion: 1 as const,
      taskId: previous?.status === "running" ? previous.taskId : `task-${randomUUID()}`,
      sequence: previous ? previous.sequence + 1 : 0,
      binding: workspaceBinding(current.snapshot),
      status: "running" as const,
      stage: "preparing-icons" as const,
      pauseReason: null,
      message,
      updatedAt: new Date().toISOString(),
      lastSaved: previous?.lastSaved ?? null,
    };
    const nextSnapshot = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
      ...current.snapshot,
      creationTask: nextTask,
    });
    current.snapshot = nextSnapshot;
    this.options.onSnapshot(window, nextSnapshot);
  }

  async pauseForAuthorInput(
    window: ReferenceBrowserWindow,
    message: string,
  ): Promise<void> {
    const current = this.open.get(window);
    if (!current || window.isDestroyed()) return;
    const previous = current.snapshot.creationTask;
    const nextTask = {
      schemaVersion: 1 as const,
      taskId: previous?.taskId ?? `task-${randomUUID()}`,
      sequence: previous ? previous.sequence + 1 : 0,
      binding: workspaceBinding(current.snapshot),
      status: "paused" as const,
      stage: previous?.stage ?? ("preparing-icons" as const),
      pauseReason: "author-input" as const,
      message,
      updatedAt: new Date().toISOString(),
      lastSaved: previous?.lastSaved ?? null,
    };
    const nextSnapshot = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
      ...current.snapshot,
      creationTask: nextTask,
    });
    current.snapshot = nextSnapshot;
    await this.options.store.save(current).catch(() => undefined);
    this.options.onSnapshot(window, nextSnapshot);
  }

  async addDownloadedAssets(
    window: ReferenceBrowserWindow,
    request: {
      binding: PackWorkspaceBindingV1;
      sourceLabel: string;
      pageUrl: string;
      items: ReadonlyArray<{
        name: string;
        category?: string;
        keywords?: string[];
        sourceName: string;
        sourceUrl: string;
        selector: string;
        mime: PackBrowserIconAssetV1["mime"];
        bytes: Uint8Array;
        validatedSvg?: { sha256: string; width: number; height: number };
      }>;
      skipped?: ReadonlyArray<{ name: string; source: string; reason: string }>;
    },
    signal?: AbortSignal,
  ): Promise<{ snapshot: PackIconCollectionWorkspaceSnapshotV2; addedCount: number }> {
    const workspace = this.requireWorkspace(window, request.binding);
    if (!request.items.length) {
      if (!request.skipped?.length) {
        return { snapshot: workspace.snapshot, addedCount: 0 };
      }
      const next = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
        ...workspace.snapshot,
        revision: workspace.snapshot.revision + 1,
        findings: mergeIconFindings(
          workspace.snapshot.findings,
          request.skipped.map((item) => ({
            assetId: null,
            severity: "warning" as const,
            message: `Skipped unsafe SVG "${item.name}" from "${item.source}": ${item.reason}`,
          })),
        ),
      });
      await this.saveAndPublish(window, { ...workspace, snapshot: next });
      return { snapshot: next, addedCount: 0 };
    }
    if (workspace.snapshot.assets.length + request.items.length > maxWorkspaceAssetCount) {
      throw new Error(`Adding ${request.items.length} icons exceeds the ${maxWorkspaceAssetCount}-icon collection limit.`);
    }
    const existingBytes = workspace.assets.reduce(
      (sum, item) => sum + item.original.byteLength + (item.license?.byteLength ?? 0),
      0,
    );
    let incomingBytes = 0;
    const sourceId = `source-${randomUUID()}`;
    const source = {
      sourceId,
      name: request.sourceLabel.trim(),
      locator: { kind: "public-url" as const, value: request.pageUrl },
    };
    const recordedAt = new Date().toISOString();
    const additions: Array<{
      metadata: PackIconCollectionWorkspaceSnapshotV2["assets"][number];
      stored: PackIconStoredAssetV2;
    }> = [];
    const skipped: PackIconCollectionWorkspaceSnapshotV2["findings"] = [];

    for (const item of request.items) {
      if (signal?.aborted) throw new Error("Icon import was stopped.");
      const original = new Uint8Array(item.bytes);
      const digest = sha256(original);
      const validatedSvg = item.mime === "image/svg+xml" && item.validatedSvg?.sha256 === digest
        ? item.validatedSvg
        : undefined;
      if (!validatedSvg) {
        try {
          this.assertSafeIcon(original, item.mime, item.name, item.sourceUrl ?? request.pageUrl);
        } catch (error) {
          if (!(error instanceof UnsafeSvgContentError)) throw error;
          skipped.push(skippedUnsafeSvgFinding(item.name, item.sourceUrl ?? request.pageUrl, error));
          continue;
        }
      }
      incomingBytes += original.byteLength;
      if (existingBytes + incomingBytes > packLimitsIconCollectionV2.aggregateBytes) {
        throw new Error("The selected icons exceed the 256 MiB collection byte limit.");
      }
      const decoded = validatedSvg ?? this.options.decodeImage(new Uint8Array(
        item.mime === "image/svg+xml" ? renderSafeSvg(Buffer.from(original)) : original,
      ));
      if (!decoded || decoded.width < 1 || decoded.height < 1) {
        throw new Error(`The icon "${item.name}" could not be decoded.`);
      }
      const assetId = `icon-${derivedId("asset", item.name).slice(6, 70)}-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
      const extension = item.mime === "image/svg+xml" ? "svg"
        : item.mime === "image/png" ? "png"
        : item.mime === "image/webp" ? "webp" : "jpg";
      const receipt = packIconSourceFileEvidenceReceiptSchemaV2.parse({
        schemaVersion: 2,
        evidenceId: `evidence-${randomUUID()}`,
        sourceId,
        assetId,
        representation: "icon",
        filePath: `icons/original/${assetId}.${extension}`,
        byteCount: original.byteLength,
        sha256: digest,
        locator: evidenceLocator(source.locator),
        recordedAt,
        redaction: "not-required",
        review: "reviewed",
        supplyPurposes: ["local-review", "pack-asset"],
        provenance: {
          kind: "shared-browser",
          pageUrl: request.pageUrl,
          sourceUrl: item.sourceUrl,
          selector: item.selector,
          sourceRevisionHash: digest,
        },
      });
      additions.push({
        metadata: {
          assetId,
          name: item.name,
          sourceId,
          ...(item.category ? { category: item.category } : {}),
          keywords: item.keywords ?? [],
          sourceName: item.sourceName,
          sourceUrl: item.sourceUrl,
          mime: item.mime,
          selected: true,
          safety: { status: "passing", reason: null },
          receipt,
        },
        stored: { assetId, original, license: null },
      });
    }
    this.assertCurrent(window, workspace, request.binding);
    const hasReference = workspace.snapshot.references.some(
      (reference) => reference.url === source.locator.value,
    );
    const next = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
      ...workspace.snapshot,
      revision: workspace.snapshot.revision + 1,
      brief: {
        ...workspace.snapshot.brief,
        sourceIds: [...workspace.snapshot.brief.sourceIds, sourceId],
      },
      sources: [...workspace.snapshot.sources, source],
      references: hasReference
        ? workspace.snapshot.references
        : [...workspace.snapshot.references, {
            referenceId: sourceId,
            url: source.locator.value,
          }],
      assets: [...workspace.snapshot.assets, ...additions.map((item) => item.metadata)],
      candidate: null,
      creationTask: workspace.snapshot.creationTask,
      intakeProgress: null,
      findings: mergeIconFindings(
        workspace.snapshot.findings,
        [
          ...skipped,
          ...(request.skipped ?? []).map((item) => ({
            assetId: null,
            severity: "warning" as const,
            message: `Skipped unsafe SVG "${item.name}" from "${item.source}": ${item.reason}`,
          })),
        ],
      ),
    });
    await this.saveAndPublish(window, {
      snapshot: next,
      assets: [...workspace.assets, ...additions.map((item) => item.stored)],
      draftPackage: null,
    });
    return { snapshot: next, addedCount: additions.length };
  }

  private assertSafeIcon(
    original: Uint8Array,
    mime: PackBrowserIconAssetV1["mime"],
    name: string,
    source = "unknown source",
    id?: string,
  ): void {
    if (!original.byteLength || original.byteLength > maxIconFileBytes) {
      throw new Error(`The icon "${name}" is larger than 32 MiB or empty.`);
    }
    if (mime === "image/svg+xml") {
      try {
        safeSvgRenderer(Buffer.from(original));
        transformSafeSvgIds(Buffer.from(original), iconIdPrefix(`probe-${name}`));
      } catch (error) {
        if (!(error instanceof UnsafeSvgContentError)) throw error;
        const identity = id ? `${name} (${id})` : name;
        throw new UnsafeSvgContentError(
          `The icon "${identity}" from "${source}" has active or external SVG content and cannot be imported safely: ${error.message}`,
        );
      }
      return;
    }
    const raster = rasterDimensions(Buffer.from(original));
    if (raster.mimeType !== mime) {
      throw new Error(`The icon "${name}" bytes do not match ${mime}.`);
    }
  }

  async selectAssets(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    const request = packIconCollectionSelectionSchemaV2.parse(requestValue);
    const workspace = this.requireWorkspace(window, request.binding);
    const selected = new Set(request.assetIds);
    const available = new Set(workspace.snapshot.assets.map((asset) => asset.assetId));
    if (request.assetIds.some((assetId) => !available.has(assetId))) throw new Error("Choose icons from this Pack.");
    const next = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
      ...workspace.snapshot,
      revision: workspace.snapshot.revision + 1,
      assets: workspace.snapshot.assets.map((asset) => ({ ...asset, selected: selected.has(asset.assetId) })),
      candidate: null,
      creationTask: null,
      findings: [],
    });
    await this.saveAndPublish(window, { ...workspace, snapshot: next, draftPackage: null });
    return next;
  }

  async removeAssets(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    const request = packIconCollectionChangeSchemaV2.parse(requestValue);
    const workspace = this.requireWorkspace(window, request.binding);
    const removed = new Set(request.assetIds);
    for (const assetId of removed) {
      const asset = workspace.snapshot.assets.find((item) => item.assetId === assetId);
      if (!asset || !asset.selected) throw new Error("The selected icon inventory changed. Refresh it and try again.");
    }
    return this.selectAssets(window, {
      binding: request.binding,
      assetIds: workspace.snapshot.assets
        .filter((asset) => asset.selected && !removed.has(asset.assetId))
        .map((asset) => asset.assetId),
    });
  }

  async restoreAssets(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    const request = packIconCollectionChangeSchemaV2.parse(requestValue);
    const workspace = this.requireWorkspace(window, request.binding);
    const restored = new Set(request.assetIds);
    for (const assetId of restored) {
      const asset = workspace.snapshot.assets.find((item) => item.assetId === assetId);
      if (!asset || asset.selected) throw new Error("The removed icon inventory changed. Refresh it and try again.");
    }
    return this.selectAssets(window, {
      binding: request.binding,
      assetIds: [
        ...workspace.snapshot.assets.filter((asset) => asset.selected).map((asset) => asset.assetId),
        ...restored,
      ],
    });
  }

  page(
    window: ReferenceBrowserWindow,
    requestValue: unknown,
  ): PackIconCollectionPageV2 {
    const request = packIconCollectionPageRequestSchemaV2.parse(requestValue);
    const workspace = this.requireWorkspace(window, request.binding);
    const query = (request.query ?? "").trim().toLocaleLowerCase();
    const selected = request.list !== "removed";
    const source = request.list === "safety"
      ? []
      : workspace.snapshot.assets.filter((asset) => asset.selected === selected);
    const safety = workspace.snapshot.findings
      .filter((finding) => finding.message.startsWith("Skipped unsafe SVG "))
      .map((finding, index) => ({
        id: finding.assetId ?? `safety-${index}`,
        name: finding.message.match(/Skipped unsafe SVG "([^"]+)"/u)?.[1] ?? "Skipped icon",
        reason: finding.message,
      }));
    const categories = new Map<string, number>();
    const filtered = source.filter((asset) => {
      const category = iconCategoryName(asset);
      const matchesQuery = !query ||
        [asset.sourceName, asset.name, iconDisplayName(asset), category]
          .some((value) => value?.toLocaleLowerCase().includes(query));
      const matchesCategory = !request.category ||
        request.category === "All categories" ||
        category === request.category;
      return matchesQuery && matchesCategory;
    }).sort((left, right) =>
      iconCategoryName(left).localeCompare(iconCategoryName(right)) ||
      iconDisplayName(left).localeCompare(iconDisplayName(right)) ||
      left.assetId.localeCompare(right.assetId));
    for (const asset of source) {
      const category = iconCategoryName(asset);
      const matchesQuery = !query ||
        [asset.sourceName, asset.name, iconDisplayName(asset), category]
          .some((value) => value?.toLocaleLowerCase().includes(query));
      if (matchesQuery) categories.set(category, (categories.get(category) ?? 0) + 1);
    }
    const total = request.list === "safety" ? safety.length : filtered.length;
    const pageCount = Math.max(1, Math.ceil(total / packIconCollectionPageSizeV2));
    const page = Math.min(request.page, pageCount);
    const offset = (page - 1) * packIconCollectionPageSizeV2;
    const rows = request.list === "safety"
      ? []
      : filtered.slice(offset, offset + packIconCollectionPageSizeV2).map((asset) => ({
        assetId: asset.assetId,
        name: asset.name,
        displayName: iconDisplayName(asset),
        category: iconCategoryName(asset),
        imageHash: asset.receipt.sha256,
        mime: asset.mime,
        selected: asset.selected,
      }));
    return {
      workspaceId: workspace.snapshot.workspaceId,
      revision: workspace.snapshot.revision,
      list: request.list,
      page,
      pageCount,
      total,
      pageStart: total ? offset + 1 : 0,
      pageEnd: request.list === "safety"
        ? Math.min(total, offset + packIconCollectionPageSizeV2)
        : Math.min(total, offset + rows.length),
      rows,
      safetyRows: request.list === "safety"
        ? safety.slice(offset, offset + packIconCollectionPageSizeV2)
        : [],
      categories: [...categories].map(([name, count]) => ({ name, count }))
        .sort((left, right) => left.name.localeCompare(right.name)),
      validMarkedAssetIds: (request.markedAssetIds ?? []).filter((assetId) =>
        workspace.snapshot.assets.some((asset) => asset.assetId === assetId && asset.selected)),
    };
  }

  async startCreationTask(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    const request = packIconCollectionCreateCandidateSchemaV2.parse(requestValue);
    const workspace = this.requireWorkspace(window, request.binding);
    const previousTask = workspace.snapshot.creationTask;
    const previousActive = this.tasks.get(window);
    if (previousTask?.status === "running" &&
        previousActive?.taskId === previousTask.taskId &&
        previousActive.kind === "build") {
      throw new Error("Stop the current icon Pack task before starting another.");
    }
    if (previousActive?.kind === "chat-download") {
      previousActive.resolveCompletion?.();
      this.tasks.delete(window);
    }
    if (!workspace.snapshot.assets.some((asset) => asset.selected)) {
      throw new Error("Select at least one original icon before creating the Pack.");
    }
    const taskId = previousTask?.status === "running" && !this.tasks.get(window)
      ? previousTask.taskId
      : `task-${randomUUID()}`;
    const controller = new AbortController();
    const active: ActiveIconTask = {
      taskId,
      controller,
      completion: Promise.resolve(),
      kind: "build",
    };
    const snapshot = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
      ...workspace.snapshot,
      creationTask: {
        schemaVersion: 1,
        taskId,
        sequence: previousTask?.taskId === taskId ? previousTask.sequence + 1 : 0,
        binding: request.binding,
        status: "running",
        stage: "preparing-icons",
        pauseReason: null,
        message: "Preparing selected original icon files.",
        updatedAt: new Date().toISOString(),
        lastSaved: null,
      },
    });
    const running: OpenIconWorkspace = { ...workspace, snapshot };
    this.tasks.set(window, active);
    try {
      await this.saveAndPublish(window, running);
    } catch (error) {
      if (this.tasks.get(window) === active) this.tasks.delete(window);
      throw error;
    }
    active.completion = this.runCreationTask(window, active, running);
    return snapshot;
  }

  async buildForAgent(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
    signal?: AbortSignal,
    onToolStatus?: PackChatToolWorkerStatusListenerV1,
    onExecutionStarted?: () => void,
  ): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    this.requireWorkspace(window, binding);
    const snapshot = await this.startCreationTask(window, { binding });
    const active = this.tasks.get(window);
    if (!active || snapshot.creationTask?.taskId !== active.taskId) {
      throw new Error("The icon Pack task changed before it could build.");
    }
    if (onToolStatus) active.onToolStatus = onToolStatus;
    if (onExecutionStarted) active.onExecutionStarted = onExecutionStarted;
    const cancel = () => active.controller.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) active.controller.abort();
    try {
      await active.completion;
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
    const current = this.open.get(window)?.snapshot;
    if (!current || current.workspaceId !== snapshot.workspaceId ||
        current.creationTask?.taskId !== snapshot.creationTask!.taskId ||
        current.creationTask.status !== "paused" ||
        current.creationTask.pauseReason !== "candidate-review" ||
        !current.candidate) {
      throw new Error("The icon Pack build did not produce a candidate.");
    }
    return current;
  }

  async startPackChatDownloadTask(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
    message: string,
    controller = new AbortController(),
  ): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    const workspace = this.requireWorkspace(window, bindingValue);
    if (this.tasks.has(window)) {
      throw new Error("Wait for the current icon Pack task to finish.");
    }
    let resolveCompletion!: () => void;
    const completion = new Promise<void>((resolve) => { resolveCompletion = resolve; });
    const active: ActiveIconTask = {
      taskId: `task-${randomUUID()}`,
      controller,
      completion,
      kind: "chat-download",
      resolveCompletion: () => {
        resolveCompletion();
      },
    };
    const previous = workspace.snapshot.creationTask;
    const taskId = previous?.status === "running"
      ? previous.taskId
      : active.taskId;
    active.taskId = taskId;
    const next = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
      ...workspace.snapshot,
      creationTask: {
        schemaVersion: 1,
        taskId,
        sequence: previous?.taskId === taskId ? previous.sequence + 1 : 0,
        binding: workspaceBinding(workspace.snapshot),
        status: "running",
        stage: "preparing-icons",
        pauseReason: null,
        message,
        updatedAt: new Date().toISOString(),
        lastSaved: null,
      },
    });
    this.tasks.set(window, active);
    try {
      await this.saveAndPublish(window, { ...workspace, snapshot: next });
    } catch (error) {
      if (this.tasks.get(window) === active) this.tasks.delete(window);
      active.resolveCompletion?.();
      throw error;
    }
    return next;
  }

  async settlePackChatDownloadTask(
    window: ReferenceBrowserWindow,
    message: string,
    status: "failed" | "stopped",
  ): Promise<PackIconCollectionWorkspaceSnapshotV2 | null> {
    const workspace = this.open.get(window);
    if (!workspace || window.isDestroyed()) return null;
    const previous = workspace.snapshot.creationTask;
    const next = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
      ...workspace.snapshot,
      creationTask: {
        schemaVersion: 1,
        taskId: previous?.taskId ?? `task-${randomUUID()}`,
        sequence: previous ? previous.sequence + 1 : 0,
        binding: workspaceBinding(workspace.snapshot),
        status,
        stage: "review",
        pauseReason: null,
        message,
        updatedAt: new Date().toISOString(),
        lastSaved: previous?.lastSaved ?? null,
      },
    });
    await this.saveAndPublish(window, { ...workspace, snapshot: next });
    const active = this.tasks.get(window);
    if (active?.kind === "chat-download" && next.creationTask &&
        active.taskId === next.creationTask.taskId) {
    }
    return next;
  }

  finishPackChatDownloadTask(window: ReferenceBrowserWindow): void {
    const active = this.tasks.get(window);
    if (active?.kind !== "chat-download") return;
    this.tasks.delete(window);
    active.resolveCompletion?.();
  }

  async stopCreationTask(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
    taskIdValue: unknown,
  ): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    const taskId = packIdSchema.parse(taskIdValue);
    const workspace = this.requireWorkspace(window, bindingValue);
    const active = this.tasks.get(window);
    if (!workspace.snapshot.creationTask ||
        workspace.snapshot.creationTask.taskId !== taskId) {
      throw new Error("The icon Pack task changed before it could stop.");
    }
    if (!active || active.taskId !== taskId) {
      const stopped = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
        ...workspace.snapshot,
        creationTask: {
          ...workspace.snapshot.creationTask,
          sequence: workspace.snapshot.creationTask.sequence + 1,
          status: "stopped",
          stage: "review",
          pauseReason: null,
          message: "The icon Pack task stopped.",
          updatedAt: new Date().toISOString(),
        },
      });
      await this.saveAndPublish(window, { ...workspace, snapshot: stopped });
      return stopped;
    }
    active.controller.abort();
    if (active.kind === "chat-download") active.resolveCompletion?.();
    await active.completion;
    if (this.tasks.get(window) === active) {
      this.tasks.delete(window);
    }
    if (active.kind === "chat-download") {
      const stopped = await this.settlePackChatDownloadTask(
        window,
        "The icon Pack task stopped.",
        "stopped",
      );
      if (stopped) return stopped;
    }
    return this.open.get(window)?.snapshot ?? workspace.snapshot;
  }

  async preview(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackIconPreviewHandleV2> {
    const request = packIconPreviewRequestSchemaV2.parse(requestValue);
    const workspace = this.requireWorkspace(window, request.binding);
    const asset = workspace.snapshot.assets.find((entry) => entry.assetId === request.assetId);
    const stored = workspace.assets.find((entry) => entry.assetId === request.assetId);
    if (!asset || !stored || !asset.selected || asset.safety.status !== "passing") {
      throw new Error("Select a safe icon before opening its preview.");
    }
    let bytes = stored.original;
    let mime: PackIconPreviewHandleV2["mime"] = asset.mime;
    const packagedPath = workspace.draftPackage?.manifest.assets
      .find((entry) => entry.assetId === asset.assetId)?.filePath;
    if (request.variant === "packaged") {
      if (!workspace.draftPackage || !packagedPath) {
        throw new Error("Build the icon collection before opening its packaged preview.");
      }
      const packaged = workspace.draftPackage!.files.find((file) => file.path === packagedPath);
      if (!packaged) throw new Error("The packaged icon is missing.");
      bytes = packaged.bytes;
    } else if (asset.mime === "image/svg+xml") {
      bytes = new Uint8Array(transformSafeSvgIds(Buffer.from(stored.original), iconIdPrefix(asset.assetId)));
    }
    if (asset.mime === "image/svg+xml") {
      bytes = new Uint8Array(renderSafeSvg(
        Buffer.from(bytes),
        request.displaySize,
        request.pixelRatio,
      ));
      mime = "image/png";
    }
    if (bytes.byteLength > maxIconFileBytes) throw new Error("The icon preview exceeds its size limit.");
    const handleId = randomUUID();
    let handles = this.previewHandles.get(window);
    if (!handles) {
      handles = new Map();
      this.previewHandles.set(window, handles);
    }
    if (handles.size >= 32) this.invalidatePreviewHandles(window);
    this.previewHandles.get(window)!.set(handleId, {
      workspaceId: workspace.snapshot.workspaceId,
      revision: workspace.snapshot.revision,
      bytes: new Uint8Array(bytes),
      mime,
    });
    return packIconPreviewHandleSchemaV2.parse({ handleId, mime, byteCount: bytes.byteLength });
  }

  readPreview(window: ReferenceBrowserWindow, requestValue: unknown): { mime: string; bytes: Uint8Array } {
    const request = packIconPreviewHandleReadSchemaV2.extend({
      binding: packWorkspaceBindingSchemaV1,
    }).parse(requestValue);
    const workspace = this.requireWorkspace(window, request.binding);
    const handle = this.previewHandles.get(window)?.get(request.handleId);
    if (!handle || handle.workspaceId !== workspace.snapshot.workspaceId ||
        handle.revision !== workspace.snapshot.revision) {
      throw new Error("The icon preview has expired. Open it again.");
    }
    const result = { mime: handle.mime, bytes: new Uint8Array(handle.bytes) };
    this.previewHandles.get(window)!.delete(request.handleId);
    handle.bytes.fill(0);
    return result;
  }

  async acceptLibrary(
    window: ReferenceBrowserWindow,
    requestValue: unknown,
    onProgress?: (progress: import("../shared/pack-icon-collection-ipc.js").PackIconCollectionAcceptanceProgress) => void,
  ) {
    const request = packIconCollectionLibraryAcceptanceSchemaV2.parse(requestValue);
    const workspace = this.requireWorkspace(window, request.binding);
    const candidate = workspace.snapshot.candidate;
    if (!candidate || candidate.status !== "validated-candidate" ||
        candidate.packageContentHash !== request.packageContentHash ||
        !workspace.draftPackage || !this.options.library) {
      throw new Error("Review all current icon checks before accepting this Pack version.");
    }
    const record = await this.options.library.acceptIconCollection(
      workspace.draftPackage,
      request.packageContentHash,
      "local-author",
      new Date().toISOString(),
      undefined,
      (progress) => onProgress?.({
        ...progress,
        workspaceId: workspace.snapshot.workspaceId,
        packageContentHash: request.packageContentHash,
      }),
    );
    this.assertCurrent(window, workspace, request.binding);
    const task = workspace.snapshot.creationTask;
    if (task && (
      task.status === "paused" && task.pauseReason === "candidate-review" ||
      task.status === "failed"
    )) {
      const snapshot = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
        ...workspace.snapshot,
        revision: workspace.snapshot.revision + 1,
        creationTask: {
          ...task,
          sequence: task.sequence + 1,
          status: "completed",
          stage: "review",
          pauseReason: null,
          message: `Accepted icon Pack version ${record.version}.`,
          updatedAt: new Date().toISOString(),
        },
      });
      await this.saveAndPublish(window, { ...workspace, snapshot });
    }
    return record;
  }

  async listAcceptedPacks() {
    return this.options.library.listRecords();
  }

  async loadAcceptedPack(packIdValue: unknown, versionValue: unknown) {
    const packId = packIdSchema.parse(packIdValue);
    const version = packVersionSchema.parse(versionValue);
    return this.options.library.loadIconCollection(packId, version);
  }

  async loadAcceptedSummary(packIdValue: unknown, versionValue: unknown): Promise<PackIconCollectionAcceptedSummaryV2 | null> {
    const packId = packIdSchema.parse(packIdValue);
    const version = packVersionSchema.parse(versionValue);
    const loaded = await this.options.library.loadIconCollection(packId, version);
    if (!loaded) return null;
    const safety = loaded.files.find((file) => file.path === "checks/asset-safety.json");
    let skippedAssetCount = 0;
    if (safety) {
      try {
        const entries = JSON.parse(new TextDecoder().decode(safety.bytes)) as Array<{ result?: string }>;
        skippedAssetCount = entries.filter((entry) => entry.result === "skipped").length;
      } catch {
        throw new Error("The accepted icon Pack safety evidence is invalid.");
      }
    }
    const { assets, files: _files, ...manifest } = loaded.manifest;
    return {
      record: loaded.record,
      manifest: { ...manifest, assetCount: assets.length },
      contentHash: loaded.record.contentHash,
      skippedAssetCount,
    };
  }

  async safetyPage(requestValue: unknown): Promise<PackIconCollectionSafetyPageV2> {
    const request = packIconCollectionSafetyPageRequestSchemaV2.parse(requestValue);
    const loaded = await this.options.library.loadIconCollection(request.packId, request.version);
    if (!loaded || loaded.record.contentHash !== request.contentHash) {
      throw new Error("The accepted icon Pack changed. Open it again.");
    }
    const safety = loaded.files.find((file) => file.path === "checks/asset-safety.json");
    if (!safety) throw new Error("The accepted icon Pack safety details are unavailable.");
    const entries = JSON.parse(new TextDecoder().decode(safety.bytes)) as Array<{
      asset?: string;
      name?: string;
      reason?: string;
      result?: string;
    }>;
    const rows = entries.filter((entry) => entry.result === "skipped" && entry.reason)
      .map((entry, index) => ({
        id: entry.asset ?? `safety-${index}`,
        name: entry.name ?? "Skipped icon",
        reason: entry.reason!,
      }));
    const pageCount = Math.max(1, Math.ceil(rows.length / packIconCollectionPageSizeV2));
    const page = Math.min(request.page, pageCount);
    const offset = (page - 1) * packIconCollectionPageSizeV2;
    return {
      packId: request.packId,
      version: request.version,
      contentHash: request.contentHash,
      page,
      pageCount,
      total: rows.length,
      pageStart: rows.length ? offset + 1 : 0,
      pageEnd: Math.min(rows.length, offset + packIconCollectionPageSizeV2),
      rows: rows.slice(offset, offset + packIconCollectionPageSizeV2),
    };
  }

  private async runCreationTask(
    window: ReferenceBrowserWindow,
    active: ActiveIconTask,
    running: OpenIconWorkspace,
  ): Promise<void> {
    const workspace = running;
    try {
      const selectedAssets = workspace.snapshot.assets.filter((asset) => asset.selected);
      for (let index = 0; index < selectedAssets.length; index++) {
        if (active.controller.signal.aborted) throw new Error("Icon Pack creation stopped.");
        if (index === 0 || (index + 1) % 32 === 0 || index + 1 === selectedAssets.length) {
          await new Promise<void>((resolve) => setImmediate(resolve));
          if (!this.isCurrentTask(window, active, workspace)) throw new Error("The icon Pack owner changed.");
          const progress = taskUpdate(workspace.snapshot, active, {
            stage: "preparing-icons",
            message: `Checking original icon ${index + 1} of ${selectedAssets.length}.`,
          });
          workspace.snapshot = progress;
          this.options.onSnapshot(window, progress);
        }
      }
      workspace.snapshot = taskUpdate(workspace.snapshot, active, {
        stage: "checking-icons",
        message: "Building the icon package and checking its current evidence.",
      });
      this.options.onSnapshot(window, workspace.snapshot);
      await new Promise<void>((resolve) => setImmediate(resolve));
      if (active.controller.signal.aborted) throw new Error("Icon Pack creation stopped.");
      const draftPackage = this.options.packageBuilder
        ? await this.options.packageBuilder.buildIconCollection(
            workspace.snapshot,
            workspace.assets,
            active.controller.signal,
            active.onToolStatus,
            active.onExecutionStarted,
          )
        : buildPackIconCollectionDraftPackage(workspace.snapshot, workspace.assets);
      const manifest = validatePackManifestV2IconCollection(draftPackage.manifest, sha256);
      const packageContentHash = computePackContentHashV2IconCollection(
        new TextEncoder().encode(draftPackage.manifestYaml),
        manifest.files,
        sha256,
      );
      const output = {
        schemaVersion: 2 as const,
        kind: "icon-collection" as const,
        identity: manifest.identity,
        components: [] as never[],
        files: [] as never[],
        selectedEvidenceIds: manifest.references.map((receipt) => receipt.evidenceId),
        selectedAssetIds: manifest.assets.map((asset) => asset.assetId),
      };
      const contentHash = sha256(new TextEncoder().encode(JSON.stringify(output)));
      const allPassing = manifest.validation.every((record) => record.status === "passing");
      const next = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
        ...workspace.snapshot,
        revision: workspace.snapshot.revision + 1,
        candidate: {
          candidateId: `candidate-${randomUUID()}`,
          revision: (workspace.snapshot.candidate?.revision ?? 0) + 1,
          contentHash,
          packageContentHash,
          status: allPassing ? "validated-candidate" : "draft",
          output,
          validation: manifest.validation,
        },
        creationTask: taskUpdate(workspace.snapshot, active, {
          status: "paused",
          stage: "review",
          pauseReason: "candidate-review",
          message: allPassing
            ? "Review the icon names and passing checks before library acceptance."
            : "Resolve the failed icon checks, then build the draft preview again.",
        }).creationTask,
        findings: mergeIconFindings(workspace.snapshot.findings, manifest.blockedReasons.map((message) => ({
          assetId: null,
          severity: "error" as const,
          message,
        }))),
      });
      const nextWorkspace: OpenIconWorkspace = {
        ...workspace,
        snapshot: next,
        assets: workspace.assets,
        draftPackage,
      };
      await this.options.store.save(nextWorkspace);
      if (!this.isCurrentTask(window, active, workspace)) return;
      this.open.set(window, nextWorkspace);
      this.byId.set(next.workspaceId, { window, workspace: nextWorkspace });
      this.options.onSnapshot(window, next);
    } catch (error) {
      const current = this.open.get(window);
      if (current && current.snapshot.creationTask?.taskId === active.taskId) {
        const stopped = active.controller.signal.aborted;
        const next = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
          ...current.snapshot,
          creationTask: taskUpdate(current.snapshot, active, {
            status: stopped ? "stopped" : "failed",
            stage: "review",
            pauseReason: stopped ? null : "author-input",
            message: copilotErrorMessage(error),
          }).creationTask,
        });
        current.snapshot = next;
        await this.options.store.save(current).catch(() => undefined);
        this.options.onSnapshot(window, next);
      }
    } finally {
      if (this.tasks.get(window) === active) this.tasks.delete(window);
    }
  }


  private validateWorkspace(workspace: OpenIconWorkspace): void {
    const snapshot = packIconCollectionWorkspaceSnapshotSchemaV2.parse(workspace.snapshot);
    if (workspace.assets.length !== snapshot.assets.length) throw new Error("The icon source inventory is incomplete.");
    const sources = new Set(snapshot.sources.map((source) => source.sourceId));
    if (sources.size !== snapshot.sources.length ||
        snapshot.brief.sourceIds.some((sourceId) => !sources.has(sourceId))) {
      throw new Error("The icon Pack source list changed.");
    }
    for (const asset of snapshot.assets) {
      const source = sources.has(asset.sourceId);
      const stored = workspace.assets.find((item) => item.assetId === asset.assetId);
      if (!source || asset.receipt.sourceId !== asset.sourceId ||
          asset.receipt.assetId !== asset.assetId || !stored ||
          stored.original.byteLength !== asset.receipt.byteCount ||
          sha256(stored.original) !== asset.receipt.sha256) {
        throw new Error("An icon asset is not bound to its source bytes.");
      }
    }
    if (workspace.draftPackage && snapshot.candidate) {
      const parsed = parsePackManifestYamlForFormat(workspace.draftPackage.manifestYaml, sha256);
      if (parsed.schemaVersion !== 2 || parsed.kind !== "icon-collection") {
        throw new Error("The saved icon Pack candidate has an unsupported format.");
      }
      const manifest = validatePackManifestV2IconCollection(parsed, sha256);
      const savedFiles = new Map<string, Uint8Array>();
      for (const file of workspace.draftPackage.files) {
        const filePath = packPathSchema.parse(file.path);
        if (savedFiles.has(filePath)) throw new Error("The saved icon Pack contains a duplicate file.");
        savedFiles.set(filePath, file.bytes);
      }
      if (savedFiles.size !== manifest.files.length) {
        throw new Error("The saved icon Pack file inventory is incomplete.");
      }
      for (const metadata of manifest.files) {
        const bytes = savedFiles.get(metadata.path);
        if (!bytes || bytes.byteLength !== metadata.byteCount || sha256(bytes) !== metadata.sha256) {
          throw new Error(`The saved icon Pack file "${metadata.path}" changed.`);
        }
      }
      const hash = computePackContentHashV2IconCollection(
        new TextEncoder().encode(workspace.draftPackage.manifestYaml),
        manifest.files,
        sha256,
      );
      if (hash !== snapshot.candidate.packageContentHash) {
        throw new Error("The saved icon Pack candidate hash changed.");
      }
    }
  }

  private requireWorkspace(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
  ): OpenIconWorkspace {
    const workspace = this.open.get(window);
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    if (!workspace || window.isDestroyed() ||
        !sameBinding(binding, workspaceBinding(workspace.snapshot)) ||
        this.byId.get(workspace.snapshot.workspaceId)?.window !== window) {
      throw new Error("The icon Pack workspace changed. Reload it before continuing.");
    }
    return workspace;
  }

  private assertCurrent(
    window: ReferenceBrowserWindow,
    workspace: OpenIconWorkspace,
    binding: PackWorkspaceBindingV1,
  ): void {
    if (window.isDestroyed() || this.open.get(window) !== workspace ||
        !sameBinding(binding, workspaceBinding(workspace.snapshot))) {
      throw new Error("The icon Pack workspace changed during this operation.");
    }
  }

  private isCurrentTask(
    window: ReferenceBrowserWindow,
    active: ActiveIconTask,
    workspace: OpenIconWorkspace,
  ): boolean {
    return !window.isDestroyed() && this.tasks.get(window) === active &&
      this.open.get(window) === workspace && !active.controller.signal.aborted;
  }

  private async saveAndPublish(window: ReferenceBrowserWindow, workspace: OpenIconWorkspace): Promise<void> {
    this.validateWorkspace(workspace);
    const owner = this.byId.get(workspace.snapshot.workspaceId);
    if (owner && owner.window !== window && !owner.window.isDestroyed()) {
      throw new Error("This icon Pack is open in another window.");
    }
    await this.options.store.save(workspace);
    if (window.isDestroyed() || this.open.get(window)?.snapshot.workspaceId !== workspace.snapshot.workspaceId) {
      throw new Error("The icon Pack workspace owner changed.");
    }
    this.open.set(window, workspace);
    this.byId.set(workspace.snapshot.workspaceId, { window, workspace });
    this.invalidatePreviewHandles(window);
    this.options.onSnapshot(window, workspace.snapshot);
  }

  private attach(window: ReferenceBrowserWindow, workspace: OpenIconWorkspace): void {
    const owner = this.byId.get(workspace.snapshot.workspaceId);
    if (owner && owner.window !== window && !owner.window.isDestroyed()) {
      throw new Error("This icon Pack is open in another window.");
    }
    this.open.set(window, workspace);
    this.byId.set(workspace.snapshot.workspaceId, { window, workspace });
    this.options.onSnapshot(window, workspace.snapshot);
  }

  private assertNoOpenWorkspace(window: ReferenceBrowserWindow): void {
    const current = this.open.get(window);
    if (current && !window.isDestroyed()) throw new Error("Close the current Pack workspace first.");
  }

  private invalidatePreviewHandles(window: ReferenceBrowserWindow): void {
    for (const entry of this.previewHandles.get(window)?.values() ?? []) entry.bytes.fill(0);
    this.previewHandles.get(window)?.clear();
  }
}

function iconIdPrefix(assetId: string): string {
  return `icon-${sha256(new TextEncoder().encode(assetId)).slice(0, 16)}`;
}
