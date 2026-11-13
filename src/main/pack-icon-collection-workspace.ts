import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import {
  packIconCollectionBriefSchemaV2,
  packIconCollectionCreateCandidateSchemaV2,
  packIconCollectionFileSelectionSchemaV2,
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
import { PackIconCollectionStore, type PackIconStoredAssetV2 } from "./pack-icon-collection-store.js";
import type { PackLibraryStore } from "./pack-library-store.js";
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
  decodeImage(bytes: Uint8Array): { width: number; height: number } | null;
  onSnapshot(window: ReferenceBrowserWindow, snapshot: PackIconCollectionWorkspaceSnapshotV2): void;
}

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const maxIconFileBytes = 32 * 1024 * 1024;
const maxWorkspaceAssetCount = 128;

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
    const sources = intake.references.map((address) => {
      if (!isAllowedPublicReferenceUrl(address)) throw new Error("References must use allowed HTTP or HTTPS addresses.");
      const url = new URL(address).href;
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
    this.attach(window, workspace);
    return workspace.snapshot;
  }

  list(): Promise<Awaited<ReturnType<PackIconCollectionStore["list"]>>> {
    return this.options.store.list();
  }

  currentSnapshot(window: ReferenceBrowserWindow): PackIconCollectionWorkspaceSnapshotV2 | null {
    return this.open.get(window)?.snapshot ?? null;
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
        ? renderSafeSvg(original)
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
    assets[index] = { ...asset, receipt, rightsLicenseHash: sha256(license) };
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
    if (request.variant === "packaged" && packagedPath) {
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
        await new Promise<void>((resolve) => setImmediate(resolve));
        if (!this.isCurrentTask(window, active, workspace)) throw new Error("The icon Pack owner changed.");
        const progress = taskUpdate(workspace.snapshot, active, {
          stage: "preparing-icons",
          message: `Checking original icon ${index + 1} of ${selectedAssets.length}.`,
        });
        workspace.snapshot = progress;
        this.options.onSnapshot(window, progress);
      }
      workspace.snapshot = taskUpdate(workspace.snapshot, active, {
        stage: "checking-icons",
        message: "Building the icon package and checking its current evidence.",
      });
      this.options.onSnapshot(window, workspace.snapshot);
      await new Promise<void>((resolve) => setImmediate(resolve));
      if (active.controller.signal.aborted) throw new Error("Icon Pack creation stopped.");
      const draftPackage = this.buildDraftPackage(workspace.snapshot, workspace.assets);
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

  private buildDraftPackage(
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
    const restrictions = new Set<string>();
    const attributions = new Set<string>();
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
        files.push({ path: licensePath, bytes: new Uint8Array(stored.license) });
        asset.receipt.rights.restrictions.forEach((value) => restrictions.add(value));
        attributions.add(asset.receipt.rights.attribution);
      } else {
        allRightsReviewed = false;
      }
    }

    const safetyBytes = new TextEncoder().encode(JSON.stringify(safetyEvidence));
    const identityBytes = new TextEncoder().encode(JSON.stringify(identityEvidence));
    files.push({ path: "checks/asset-safety.json", bytes: safetyBytes });
    files.push({ path: "checks/icon-identity.json", bytes: identityBytes });
    const packLicenseBytes = new TextEncoder().encode(
      selected.map((asset) => {
        const stored = storedById.get(asset.assetId);
        return [
          asset.name,
          asset.receipt.rights.status === "reviewed"
            ? new TextDecoder("utf-8", { fatal: true }).decode(stored?.license ?? new Uint8Array())
            : "Rights review required.",
        ].join("\n");
      }).join("\n\n"),
    );
    if (allRightsReviewed) files.push({ path: "licenses/pack.txt", bytes: packLicenseBytes });

    const fileMetadata = files.map((file) => {
      const asset = selected.find((entry) => entry.receipt.filePath === file.path);
      const licenseAsset = selected.find((entry) =>
        entry.receipt.rights.status === "reviewed" && entry.receipt.rights.licensePath === file.path);
      if (asset) return packageFile(file.path, "icon-original", asset.mime, file.bytes);
      if (licenseAsset || file.path === "licenses/pack.txt") return packageFile(file.path, "license", "text/plain", file.bytes);
      return packageFile(
        file.path,
        file.path === "checks/asset-safety.json" || file.path === "checks/icon-identity.json" ? "test-evidence" : "icon-transformed",
        file.path.endsWith(".json") ? "application/json" : "image/svg+xml",
        file.bytes,
      );
    });
    for (const asset of selected) {
      if (asset.mime === "image/svg+xml") {
        const transformed = files.find((file) => file.path === `icons/transformed/${asset.assetId}.svg`);
        if (!transformed) throw new Error(`The transformed SVG for "${asset.name}" is missing.`);
        fileMetadata[fileMetadata.findIndex((file) => file.path === transformed.path)] =
          packageFile(transformed.path, "icon-transformed", "image/svg+xml", transformed.bytes);
      }
    }

    const rights = allRightsReviewed
      ? {
          status: "reviewed" as const,
          licensePath: "licenses/pack.txt",
          restrictions: [...restrictions].length ? [...restrictions] : ["Use is limited to the reviewed Pack purpose."],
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
    const selectedRightPaths = receipts.flatMap((receipt) =>
      receipt.rights.status === "reviewed" ? [receipt.rights.licensePath] : []);
    const assetSafetyPassed = selected.every((asset) => asset.safety.status === "passing");
    const sourceEvidencePassed = receipts.every((receipt) =>
      receipt.review === "reviewed" &&
      receipt.provenance.sourceRevisionHash === receipt.sha256 &&
      sha256(storedById.get(receipt.assetId)?.original ?? new Uint8Array()) === receipt.sha256);
    const rightsPassed = allRightsReviewed && selectedRightPaths.length === selected.length &&
      selectedRightPaths.every((licensePath) => files.some((file) => file.path === licensePath)) &&
      files.some((file) => file.path === "licenses/pack.txt");
    const identityPassed = selected.every((asset) => {
      const stored = storedById.get(asset.assetId);
      if (!stored) return false;
      if (asset.mime !== "image/svg+xml") return true;
      const transformed = files.find((file) => file.path === `icons/transformed/${asset.assetId}.svg`);
      return transformed !== undefined && Buffer.from(transformed.bytes).equals(transformSafeSvgIds(
        Buffer.from(stored.original),
        iconIdPrefix(asset.assetId),
      ));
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
