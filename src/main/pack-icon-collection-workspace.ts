import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import {
  packIconCollectionBriefSchemaV2,
  packIconCollectionBriefUpdateSchemaV2,
  packIconCollectionBrowserAssetRequestSchemaV2,
  packIconCollectionBrowserInventoryRequestSchemaV2,
  packIconCollectionCreateCandidateSchemaV2,
  packIconCollectionFileSelectionSchemaV2,
  packIconCollectionGroupRightsReviewSchemaV2,
  packIconCollectionIntakeSchemaV2,
  packIconCollectionLibraryAcceptanceSchemaV2,
  packIconCollectionRightsReviewSchemaV2,
  packIconCollectionSelectionSchemaV2,
  packIconCollectionWorkspaceSnapshotSchemaV2,
  packIconPreviewHandleReadSchemaV2,
  packIconPreviewHandleSchemaV2,
  packIconPreviewRequestSchemaV2,
  type PackIconCollectionDraftPackageV2,
  type PackIconCollectionWorkspaceSnapshotV2,
  type PackIconPreviewHandleV2,
} from "../shared/pack-icon-collection.js";
import { packWorkspaceBindingSchemaV1, type PackWorkspaceBindingV1 } from "../shared/pack-creator.js";
import {
  packAssetFormatCompatibilityV2,
  packIconCollectionValidationChecksV2,
  packIconSourceFileEvidenceReceiptSchemaV2,
  packIconCollectionValidationRecordSchemaV2,
  packIdSchema,
  packLimitsIconCollectionV2,
  packLimitsV1,
  packPathSchema,
  packVersionSchema,
  type PackIconSourceFileEvidenceReceiptV2,
  type PackManifestV2IconCollection,
} from "../shared/packs.js";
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
import { assertMediaFile, renderSafeSvg, safeSvgRenderer, transformSafeSvgIds } from "./safe-media.js";
import { rasterDimensions } from "./raster-image.js";

interface OpenIconWorkspace {
  snapshot: PackIconCollectionWorkspaceSnapshotV2;
  assets: PackIconStoredAssetV2[];
  draftPackage: PackIconCollectionDraftPackageV2 | null;
}
interface ActiveIconTask {
  taskId: string;
  controller: AbortController;
  completion: Promise<void>;
  onToolStatus?: PackChatToolWorkerStatusListenerV1;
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

function derivedId(prefix: string, value: string): string {
  const slug = value.normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^A-Za-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .replace(/^[^A-Za-z]+/u, "") || "item";
  return `${prefix}-${slug.slice(0, 110)}`;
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
    },
  });
}

export function buildPackIconCollectionDraftPackage(
  snapshot: PackIconCollectionWorkspaceSnapshotV2,
  storedAssets: readonly PackIconStoredAssetV2[],
): PackIconCollectionDraftPackageV2 {
  const selected = snapshot.assets.filter((asset) => asset.selected);
  if (!selected.length) throw new Error("Select at least one original icon before creating the Pack.");
  const storedById = new Map(storedAssets.map((asset) => [asset.assetId, asset]));
  const files: PackIconCollectionDraftPackageV2["files"] = [];
  const receipts: PackIconSourceFileEvidenceReceiptV2[] = [];
  const assets: PackManifestV2IconCollection["assets"] = [];
  const safetyEvidence: unknown[] = [];
  const identityEvidence: unknown[] = [];
  const commonRestrictions: Set<string>[] = [];
  const attributions = new Set<string>();
  const emittedLicenses = new Map<string, Uint8Array>();
  const licenseMembers = new Map<string, string[]>();
  let allRightsReviewed = true;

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
      packagedBytes = new Uint8Array(transformSafeSvgIds(
        Buffer.from(stored.original),
        iconIdPrefix(asset.assetId),
      ));
      packagedPath = `icons/transformed/${asset.assetId}.svg`;
      packagedRole = "icon-transformed";
    }
    files.push({
      path: asset.receipt.filePath,
      bytes: new Uint8Array(stored.original),
    });
    const originalFile = packageFile(asset.receipt.filePath, "icon-original", asset.mime, stored.original);
    const packagedFile = packagedPath === asset.receipt.filePath
      ? originalFile
      : packageFile(packagedPath, packagedRole, "image/svg+xml", packagedBytes);
    if (packagedPath !== asset.receipt.filePath) files.push({ path: packagedPath, bytes: packagedBytes });
    receipts.push(asset.receipt);
    assets.push({ assetId: asset.assetId, filePath: packagedPath, evidenceId: asset.receipt.evidenceId });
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

    if (asset.receipt.rights.status === "reviewed" && stored.license &&
        sha256(stored.license) === asset.rightsLicenseHash) {
      const licensePath = asset.receipt.rights.licensePath;
      const existingLicense = emittedLicenses.get(licensePath);
      if (!existingLicense) {
        emittedLicenses.set(licensePath, new Uint8Array(stored.license));
        files.push({ path: licensePath, bytes: new Uint8Array(stored.license) });
      } else if (!Buffer.from(existingLicense).equals(Buffer.from(stored.license))) {
        throw new Error(`Shared license file "${licensePath}" has conflicting terms.`);
      }
      const members = licenseMembers.get(licensePath) ?? [];
      members.push(asset.name);
      licenseMembers.set(licensePath, members);
      commonRestrictions.push(new Set(asset.receipt.rights.restrictions));
      attributions.add(asset.receipt.rights.attribution);
    } else {
      allRightsReviewed = false;
    }
  }

  const safetyBytes = new TextEncoder().encode(JSON.stringify(safetyEvidence));
  const identityBytes = new TextEncoder().encode(JSON.stringify(identityEvidence));
  files.push({ path: "checks/asset-safety.json", bytes: safetyBytes });
  files.push({ path: "checks/icon-identity.json", bytes: identityBytes });
  const packLicenseText = allRightsReviewed
    ? [...emittedLicenses.entries()].map(([licensePath, licenseBytes]) => {
        const members = licenseMembers.get(licensePath) ?? [];
        const summary = members.length <= 10
          ? members.join(", ")
          : `${members.slice(0, 10).join(", ")} (+${members.length - 10} more; ${members.length} total)`;
        return [
          `License: ${licensePath} (${members.length} icon(s): ${summary})`,
          new TextDecoder("utf-8", { fatal: true }).decode(licenseBytes),
        ].join("\n");
      }).join("\n\n")
    : "Rights review required.";
  const packLicenseBytes = new TextEncoder().encode(packLicenseText);
  if (allRightsReviewed) files.push({ path: "licenses/pack.txt", bytes: packLicenseBytes });

  const fileMetadata: PackManifestV2IconCollection["files"] = [];
  const transformedFileByPath = new Map<string, Uint8Array>();
  const assetByOriginalPath = new Map(selected.map((entry) => [entry.receipt.filePath, entry]));
  const licensePathSet = new Set(emittedLicenses.keys());
  for (const file of files) {
    const asset = assetByOriginalPath.get(file.path);
    if (asset) {
      fileMetadata.push(packageFile(file.path, "icon-original", asset.mime, file.bytes));
    } else if (licensePathSet.has(file.path) || file.path === "licenses/pack.txt") {
      fileMetadata.push(packageFile(file.path, "license", "text/plain", file.bytes));
    } else if (file.path === "checks/asset-safety.json" || file.path === "checks/icon-identity.json") {
      fileMetadata.push(packageFile(file.path, "test-evidence", "application/json", file.bytes));
    } else {
      transformedFileByPath.set(file.path, file.bytes);
      fileMetadata.push(packageFile(file.path, "icon-transformed", "image/svg+xml", file.bytes));
    }
  }
  for (const asset of selected) {
    if (asset.mime === "image/svg+xml" && !transformedFileByPath.has(`icons/transformed/${asset.assetId}.svg`)) {
      throw new Error(`The transformed SVG for "${asset.name}" is missing.`);
    }
  }

  const intersectedRestrictions = commonRestrictions.length
    ? [...commonRestrictions[0]!].filter((item) => commonRestrictions.every((set) => set.has(item)))
    : [];
  const rights = allRightsReviewed
    ? {
        status: "reviewed" as const,
        licensePath: "licenses/pack.txt",
        restrictions: intersectedRestrictions.length
          ? intersectedRestrictions
          : ["Use is limited to each included icon's reviewed terms."],
        attribution: [...attributions].join("; "),
        sourceRevisionHash: null,
      }
    : { status: "unresolved" as const, reason: "Review rights for each selected icon before acceptance." };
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
    rights,
    validation: [],
    status: "draft",
    blockedReasons: ["Validation is being prepared."],
  }, sha256);
  const selectedRightPaths = [...new Set(receipts.flatMap((receipt) =>
    receipt.rights.status === "reviewed" ? [receipt.rights.licensePath] : []))];
  const filePathSet = new Set(files.map((file) => file.path));
  const assetSafetyPassed = selected.every((asset) => asset.safety.status === "passing");
  const sourceEvidencePassed = receipts.every((receipt) =>
    receipt.review === "reviewed" &&
    receipt.provenance.sourceRevisionHash === receipt.sha256 &&
    sha256(storedById.get(receipt.assetId)?.original ?? new Uint8Array()) === receipt.sha256);
  const rightsPassed = allRightsReviewed &&
    receipts.every((receipt) => receipt.rights.status === "reviewed") &&
    selectedRightPaths.every((licensePath) => filePathSet.has(licensePath)) &&
    filePathSet.has("licenses/pack.txt");
  const identityPassed = selected.every((asset) => {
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
    ["rights", {
      passed: rightsPassed,
      reason: "Review source rights and license terms for every selected icon.",
      evidencePaths: [...selectedRightPaths, ...(allRightsReviewed ? ["licenses/pack.txt"] : [])],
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
    rights,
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

  async create(window: ReferenceBrowserWindow, intakeValue: unknown): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    this.assertNoOpenWorkspace(window);
    const intake = packIconCollectionIntakeSchemaV2.parse(intakeValue);
    const productId = derivedId("product", intake.productName);
    const normalizedReferences = [...new Set(intake.references.map((address) => {
      if (!isAllowedPublicReferenceUrl(address)) throw new Error("References must use allowed HTTP or HTTPS addresses.");
      return new URL(address).href;
    }))];
    const sources = normalizedReferences.map((address) => {
      const url = address;
      return { sourceId: `source-${randomUUID()}`, name: new URL(url).hostname, locator: { kind: "public-url" as const, value: url } };
    });
    const snapshot = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
      schemaVersion: 2,
      kind: "icon-collection",
      workspaceId: `icon-workspace-${randomUUID()}`,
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
    const workspace: OpenIconWorkspace = { snapshot, assets: [], draftPackage: null };
    await this.options.store.save(workspace);
    this.attach(window, workspace);
    return snapshot;
  }

  async load(window: ReferenceBrowserWindow, workspaceIdValue: unknown): Promise<PackIconCollectionWorkspaceSnapshotV2 | null> {
    this.assertNoOpenWorkspace(window);
    const workspaceId = packIdSchema.parse(workspaceIdValue);
    const loaded = await this.options.store.load(workspaceId);
    if (!loaded) return null;
    const workspace: OpenIconWorkspace = loaded;
    this.validateWorkspace(workspace);
    const inventory = workspace.snapshot.discoveredInventory ??
      await this.options.getDiscoveredInventory?.(
        window, undefined, `pack:${workspace.snapshot.workspaceId}`);
    if (inventory && !workspace.snapshot.discoveredInventory) {
      workspace.snapshot = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
        ...workspace.snapshot,
        discoveredInventory: inventory,
      });
      await this.options.store.save(workspace);
    }
    this.attach(window, workspace);
    return workspace.snapshot;
  }

  list(): Promise<Awaited<ReturnType<PackIconCollectionStore["list"]>>> {
    return this.options.store.list();
  }

  currentSnapshot(window: ReferenceBrowserWindow): PackIconCollectionWorkspaceSnapshotV2 | null {
    return this.open.get(window)?.snapshot ?? null;
  }

  async updateBrief(
    window: ReferenceBrowserWindow,
    requestValue: unknown,
  ): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    const request = packIconCollectionBriefUpdateSchemaV2.parse(requestValue);
    const workspace = this.requireWorkspace(window, request.binding);
    const desiredReferences = request.references.map((address) => new URL(address).href);
    for (const address of desiredReferences) {
      if (!isAllowedPublicReferenceUrl(address)) {
        throw new Error("References must use allowed HTTP or HTTPS addresses.");
      }
    }

    const protectedSourceIds = new Set(workspace.snapshot.assets.map((asset) => asset.sourceId));
    for (const source of workspace.snapshot.sources) {
      if (protectedSourceIds.has(source.sourceId) &&
          source.locator.kind === "public-url" &&
          !desiredReferences.includes(source.locator.value)) {
        throw new Error(`Keep the reference for ${source.name} while the Pack uses its icon files.`);
      }

    }

    const retainedSources: PackIconCollectionWorkspaceSnapshotV2["sources"] = [];
    const retainedReferenceUrls = new Set<string>();
    for (const source of workspace.snapshot.sources) {
      if (protectedSourceIds.has(source.sourceId)) {
        retainedSources.push(source);
        if (source.locator.kind === "public-url") retainedReferenceUrls.add(source.locator.value);
        continue;
      }
      if (source.locator.kind === "public-url" &&
          desiredReferences.includes(source.locator.value) &&
          !retainedReferenceUrls.has(source.locator.value)) {
        retainedSources.push(source);
        retainedReferenceUrls.add(source.locator.value);
      }
    }
    const nextSources = [...retainedSources];
    for (const address of desiredReferences) {
      if (nextSources.some((source) =>
        source.locator.kind === "public-url" && source.locator.value === address)) continue;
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
        workspace.snapshot.references.map((reference) => reference.url),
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
      discoveredInventory: structuredClone(summary),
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
        safeSvgRenderer(original);
        transformSafeSvgIds(original, iconIdPrefix(`probe-${path.basename(filePath)}`));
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
        review: "pending",
        rights: { status: "unresolved", reason: "Review the source terms before Pack acceptance." },
        supplyPurposes: ["local-review"],
        provenance: { kind: "source-file", sourceRevisionHash: digest },
      });
      newAssets.push({
        metadata: {
          assetId,
          name: path.parse(filePath).name,
          sourceId,
          mime,
          selected: true,
          rightsLicenseHash: null,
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
      findings: [],
    });
    const nextWorkspace: OpenIconWorkspace = {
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
      discoveredInventory: {
        pageUrl: inventory.pageUrl,
        inventoryHash: inventory.inventoryHash,
        totalCount: inventory.totalCount,
        uniqueContentCount: inventory.uniqueContentCount,
        expectedTotal: inventory.expectedTotal,
        countGap: inventory.countGap,
        partial: inventory.partial,
        unresolvedTargets: inventory.unresolvedTargets,
        discoveredAt: new Date().toISOString(),
      },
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
    for (const [index, item] of acquired.entries()) {
      const approved = request.assets[index]!;
      if (item.name !== approved.name || item.selector !== approved.selector) {
        throw new Error("The approved page icon selection changed.");
      }
      const original = new Uint8Array(item.bytes);
      this.assertSafeIcon(original, item.mime, approved.name);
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
        locator: source.locator,
        recordedAt: new Date().toISOString(),
        redaction: "not-required",
        review: "pending",
        rights: { status: "unresolved", reason: "Review the shared page source terms before Pack acceptance." },
        supplyPurposes: ["local-review"],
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
          mime: item.mime,
          selected: true,
          rightsLicenseHash: null,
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
      findings: [],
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
        incomingBytes += original.byteLength;
        if (existingBytes + incomingBytes > packLimitsIconCollectionV2.aggregateBytes) {
          throw new Error("The acquired icons exceed the collection byte limit.");
        }
        this.assertSafeIcon(original, item.mime, item.name);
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
          locator: source.locator,
          recordedAt,
          redaction: "not-required",
          review: "pending",
          rights: { status: "unresolved", reason: "Review the shared page source terms before Pack acceptance." },
          supplyPurposes: ["local-review"],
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
            mime: item.mime,
            selected: true,
            rightsLicenseHash: null,
            rightsGroupHash: null,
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
        intakeProgress: null,
        findings: [],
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

  private assertSafeIcon(
    original: Uint8Array,
    mime: PackBrowserIconAssetV1["mime"],
    name: string,
  ): void {
    if (!original.byteLength || original.byteLength > maxIconFileBytes) {
      throw new Error(`The icon "${name}" is larger than 32 MiB or empty.`);
    }
    if (mime === "image/svg+xml") {
      safeSvgRenderer(Buffer.from(original));
      transformSafeSvgIds(Buffer.from(original), iconIdPrefix(`probe-${name}`));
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

  async reviewRights(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    const request = packIconCollectionRightsReviewSchemaV2.parse(requestValue);
    const workspace = this.requireWorkspace(window, request.binding);
    const index = workspace.snapshot.assets.findIndex((asset) => asset.assetId === request.assetId);
    if (index < 0) throw new Error("This icon is not in the current Pack.");
    const asset = workspace.snapshot.assets[index]!;
    const license = new TextEncoder().encode(request.licenseText.trim());
    if (license.byteLength > packLimitsV1.textBytes) throw new Error("The license text exceeds its size limit.");
    const receipt = packIconSourceFileEvidenceReceiptSchemaV2.parse({
      ...asset.receipt,
      review: "reviewed",
      rights: {
        status: "reviewed",
        licensePath: `licenses/${asset.assetId}.txt`,
        restrictions: request.restrictions,
        attribution: request.attribution.trim(),
        sourceRevisionHash: asset.receipt.provenance.sourceRevisionHash,
      },
      supplyPurposes: ["local-review", "pack-asset"],
    });
    const assets = [...workspace.snapshot.assets];
    assets[index] = { ...asset, receipt, rightsLicenseHash: sha256(license), rightsGroupHash: null };
    const storedAssets = workspace.assets.map((item) => item.assetId === request.assetId
      ? { ...item, license: new Uint8Array(license) }
      : item);
    const next = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
      ...workspace.snapshot,
      revision: workspace.snapshot.revision + 1,
      assets,
      candidate: null,
      creationTask: null,
      findings: [],
    });
    await this.saveAndPublish(window, { snapshot: next, assets: storedAssets, draftPackage: null });
    license.fill(0);
    return next;
  }

  async reviewRightsGroup(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    const request = packIconCollectionGroupRightsReviewSchemaV2.parse(requestValue);
    const workspace = this.requireWorkspace(window, request.binding);
    const assetMap = new Map(workspace.snapshot.assets.map((asset) => [asset.assetId, asset]));
    const license = new TextEncoder().encode(request.licenseText.trim());
    if (license.byteLength > packLimitsV1.textBytes) throw new Error("The license text exceeds its size limit.");
    const licenseHash = sha256(license);

    for (const assetId of request.assetIds) {
      const asset = assetMap.get(assetId);
      if (!asset || !asset.selected) {
        throw new Error("Select every icon in the group before recording group rights.");
      }
    }

    const sortedGroup = request.assetIds
      .map((assetId) => {
        const asset = assetMap.get(assetId)!;
        return [assetId, asset.receipt.sha256];
      })
      .sort((left, right) => left[0]!.localeCompare(right[0]!));
    const groupHash = sha256(new TextEncoder().encode(JSON.stringify({
      members: sortedGroup,
      licenseHash,
      restrictions: request.restrictions,
      attribution: request.attribution.trim(),
    })));
    const sharedLicensePath = `licenses/group-${groupHash.slice(0, 16)}.txt`;
    const targetIds = new Set(request.assetIds);

    const assets = workspace.snapshot.assets.map((asset) => {
      if (!targetIds.has(asset.assetId)) return asset;
      const receipt = packIconSourceFileEvidenceReceiptSchemaV2.parse({
        ...asset.receipt,
        review: "reviewed",
        rights: {
          status: "reviewed",
          licensePath: sharedLicensePath,
          restrictions: request.restrictions,
          attribution: request.attribution.trim(),
          sourceRevisionHash: asset.receipt.provenance.sourceRevisionHash,
        },
        supplyPurposes: ["local-review", "pack-asset"],
      });
      return {
        ...asset,
        receipt,
        rightsLicenseHash: licenseHash,
        rightsGroupHash: groupHash,
      };
    });
    const storedAssets = workspace.assets.map((item) => targetIds.has(item.assetId)
      ? { ...item, license: new Uint8Array(license) }
      : item);
    const next = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
      ...workspace.snapshot,
      revision: workspace.snapshot.revision + 1,
      assets,
      candidate: null,
      creationTask: null,
      findings: [],
    });
    await this.saveAndPublish(window, { snapshot: next, assets: storedAssets, draftPackage: null });
    license.fill(0);
    return next;
  }

  async startCreationTask(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    const request = packIconCollectionCreateCandidateSchemaV2.parse(requestValue);
    const workspace = this.requireWorkspace(window, request.binding);
    const previousTask = workspace.snapshot.creationTask;
    if (previousTask?.status === "running" && this.tasks.get(window)?.taskId === previousTask.taskId) {
      throw new Error("Stop the current icon Pack task before starting another.");
    }
    if (!workspace.snapshot.assets.some((asset) => asset.selected)) {
      throw new Error("Select at least one original icon before creating the Pack.");
    }
    const taskId = `task-${randomUUID()}`;
    const controller = new AbortController();
    const active: ActiveIconTask = { taskId, controller, completion: Promise.resolve() };
    const snapshot = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
      ...workspace.snapshot,
      creationTask: {
        schemaVersion: 1,
        taskId,
        sequence: 0,
        binding: request.binding,
        status: "running",
        stage: "preparing-icons",
        pauseReason: null,
        message: "Preparing selected original icon files.",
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
  ): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    this.requireWorkspace(window, binding);
    const snapshot = await this.startCreationTask(window, { binding });
    const active = this.tasks.get(window);
    if (!active || snapshot.creationTask?.taskId !== active.taskId) {
      throw new Error("The icon Pack task changed before it could build.");
    }
    if (onToolStatus) active.onToolStatus = onToolStatus;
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

  async stopCreationTask(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
    taskIdValue: unknown,
  ): Promise<PackIconCollectionWorkspaceSnapshotV2> {
    const taskId = packIdSchema.parse(taskIdValue);
    const workspace = this.requireWorkspace(window, bindingValue);
    const active = this.tasks.get(window);
    if (!active || active.taskId !== taskId || !workspace.snapshot.creationTask ||
        workspace.snapshot.creationTask.taskId !== taskId) {
      throw new Error("The icon Pack task changed before it could stop.");
    }
    active.controller.abort();
    await active.completion;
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
      bytes = new Uint8Array(renderSafeSvg(Buffer.from(bytes)));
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
    return { mime: handle.mime, bytes: new Uint8Array(handle.bytes) };
  }

  async acceptLibrary(window: ReferenceBrowserWindow, requestValue: unknown) {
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
    );
    this.assertCurrent(window, workspace, request.binding);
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
            : "Review the listed icon findings, resolve them, then create the Pack again.",
        }).creationTask,
        findings: manifest.blockedReasons.map((message) => ({
          assetId: null,
          severity: "error" as const,
          message,
        })),
      });
      const nextWorkspace: OpenIconWorkspace = { snapshot: next, assets: workspace.assets, draftPackage };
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
            message: error instanceof Error ? error.message : "Icon Pack creation failed.",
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
      if (asset.receipt.rights.status === "reviewed" &&
          (!stored.license || sha256(stored.license) !== asset.rightsLicenseHash)) {
        throw new Error("An icon license does not match its reviewed rights.");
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
