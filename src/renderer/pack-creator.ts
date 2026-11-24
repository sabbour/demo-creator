import type { CopilotStatus, DesktopApi } from "../shared/ipc.js";
import {
  type PackBriefV1,
  type PackCreationTaskV1,
  type PackWorkspaceBindingV1,
  type PackWorkspaceSnapshotV1,
} from "../shared/pack-creator.js";
import type {
  PackIntakeCreateRequestV1,
  PackIntakeReferenceRequestV1,
  PackIntakeScopeV1,
  PackIntakeScopeUpdateRequestV1,
  PackIntakeStateV1,
} from "../shared/pack-intake.js";
import type { PackChatStateV1, PackChatWorkspaceChangeV1 } from "../shared/pack-chat.js";
import type { PackIconChatChangeV2 } from "../shared/pack-chat.js";
import {
  packRuntimeProfileV1,
  type PackLibraryRecordV1,
  type PackManifestV2IconCollection,
  type PackCandidateOutputV1,
} from "../shared/packs.js";
import {
  type PackIconCollectionDraftListItemV2,
  type PackIconCollectionWorkspaceSnapshotV2,
} from "../shared/pack-icon-collection.js";
import type { PackComponentRef } from "../shared/model.js";
import type {
  PackEvidenceReviewItemV1,
  AcceptedPackBrowserItemV1,
  PackBrowserCapturePreviewV1,
  PackLibraryAcceptancePreviewV1,
  PackSendDisclosureV1,
  PackWorkspaceListItemV1,
} from "../shared/pack-creator-api.js";
import { fluentButton } from "./fluent.js";
import { createPackPreviewSettingsControl, renderPackPreview } from "./pack-preview.js";

export interface PackCreatorCopilotState extends CopilotStatus {
  selectedModelId: string;
}

export interface PackCreatorOptions {
  api: Pick<
    DesktopApi,
    | "createPackWorkspace"
    | "loadPackIconCollection"
    | "getPackIconCollection"
    | "listPackIconCollectionDrafts"
    | "closePackIconCollection"
    | "addPackIconFiles"
    | "selectPackIconAssets"
    | "reviewPackIconRights"
    | "reviewPackIconRightsGroup"
    | "discoverPackIconBrowserInventory"
    | "startPackIconCreationTask"
    | "stopPackIconCreationTask"
    | "previewPackIcon"
    | "readPackIconPreview"
    | "acceptPackIconCollection"
    | "acceptPackChatChangeSet"
    | "rejectPackChatChangeSet"
    | "loadAcceptedPackIconCollection"
    | "onPackIconCollectionChanged"
    | "loadPackWorkspace"
    | "getPackWorkspace"
    | "sendPackCreatorCommand"
    | "closePackWorkspace"
    | "packWorkspace"
    | "onPackWorkspaceChanged"
    | "getPackPreviewSettings"
    | "setPackPreviewSandbox"
    | "onPackPreviewSettingsChanged"
    | "setPackPreviewLayout"
    | "listPackEvidence"
    | "listPackWorkspaces"
    | "updatePackChatFromCanvas"
    | "openPackIntake"
    | "savePackIntake"
    | "savePackBrief"
    | "savePackCandidate"
    | "listAcceptedPacks"
    | "loadAcceptedPack"
    | "selectPackEvidence"
    | "capturePackBrowserEvidence"
    | "discardPackBrowserCapture"
    | "reviewPackBrowserEvidenceRights"
    | "getPackSendDisclosure"
    | "startPackCreationTask"
    | "continuePackCreationTask"
    | "stopPackCreationTask"
    | "getPackLibraryAcceptanceData"
    | "acceptPackLibrary"
    | "referenceBrowser"
  >;
  getCopilotState(): PackCreatorCopilotState;
  getPackIntakeState?(): PackIntakeStateV1 | null;
  getPackChatState?(): PackChatStateV1 | null;
  onPackChatStateChange?(state: PackChatStateV1): void;
  onBeforeCanvasEdit?(): Promise<void>;
  onFocusPackChat?(context?: string, submit?: boolean): void;
  onStartPackIntake?(kind?: PackIntakeStateV1["kind"]): Promise<PackIntakeStateV1>;
  onOpenPackIntake?(intakeId: string): Promise<PackIntakeStateV1>;
  onSavePackIntake?(intakeId: string): Promise<PackIntakeStateV1>;
  onUpdatePackIntakeScope?(request: PackIntakeScopeUpdateRequestV1): Promise<PackIntakeStateV1>;
  onCancelPackIntake?(intakeId: string): Promise<void>;
  onAddPackIntakeReference?(request: PackIntakeReferenceRequestV1): Promise<PackIntakeStateV1>;
  onCreatePackIntake?(
    request: PackIntakeCreateRequestV1,
  ): Promise<PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2>;
  refreshCopilot(): Promise<void>;
  getDemoTarget(): PackDemoTarget | null;
  onWorkspaceChange?(
    snapshot: PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2 | null,
  ): void;
  beforeCloseWorkspace?(appExit?: boolean): Promise<void>;
  registerExitGuard?(guard: ((appExit?: boolean) => Promise<boolean>) | null): void;
  getPackReferences?(): Array<{ referenceId: string; url: string }>;
  getPackBrowserId?(): string | null;
  openReference?(referenceId: string): Promise<void>;
  addPackToDemo(
    projectId: string,
    editionId: string,
    cueId: string,
    componentRef: PackComponentRef,
    expectedProjectVersion: string,
  ): Promise<void>;
}

export interface PackDemoTarget {
  projectId: string;
  projectName: string;
  projectVersion: string;
  editionId: string;
  editionName: string;
  canSave: boolean;
  blockedReason: string | null;
  cues: Array<{
    id: string;
    label: string;
    componentRef: PackComponentRef | null;
  }>;
}

export interface PackWorkspaceOperation {
  generation: number;
  workspaceId: string | null;
}

export const PACK_ICON_THUMBNAIL_CACHE_LIMIT = 200;

export function setBoundedLruEntry<K, V>(
  cache: Map<K, V>,
  key: K,
  value: V,
  limit: number,
  isPinned: (candidate: K) => boolean,
): void {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > limit) {
    const oldest = [...cache.keys()].find((candidate) => !isPinned(candidate));
    cache.delete(oldest ?? key);
    if (oldest === undefined) break;
  }
}

export function packWorkspaceBinding(snapshot: PackWorkspaceSnapshotV1): PackWorkspaceBindingV1 {
  return {
    workspaceId: snapshot.workspaceId,
    expectedWorkspaceRevision: snapshot.revision,
    requestId: snapshot.request?.requestId ?? null,
    candidateId: snapshot.candidate?.candidateId ?? null,
    expectedCandidateRevision: snapshot.candidate?.revision ?? null,
    candidateHash: snapshot.candidate?.contentHash ?? null,
    browserEpoch: null,
  };
}

export function canReplacePackWorkspaceSnapshot(
  current: PackWorkspaceSnapshotV1 | null,
  incoming: PackWorkspaceSnapshotV1,
): boolean {
  if (!current || current.workspaceId !== incoming.workspaceId) return !current;
  if (incoming.revision > current.revision) return true;
  if (incoming.revision !== current.revision || !incoming.creationTask) return false;
  const active = current.creationTask;
  if (!active) return incoming.creationTask.sequence === 0;
  if (active.taskId === incoming.creationTask.taskId) {
    return incoming.creationTask.sequence > active.sequence;
  }
  return ["completed", "stopped", "failed"].includes(active.status) &&
    incoming.creationTask.sequence === 0;
}

export function isCurrentPackWorkspaceOperation(
  operation: PackWorkspaceOperation,
  generation: number,
  workspaceId: string | null,
): boolean {
  return operation.generation === generation && operation.workspaceId === workspaceId;
}

export function packBuildStatusText(build: PackWorkspaceSnapshotV1["build"]): string {
  if (!build) return "Build has not run.";
  if (build.status === "succeeded") return `Build succeeded with ${build.outputs.length} output files.`;
  return `Build ${build.status}: ${build.reason}`;
}

function node<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
  className = "",
): HTMLElementTagNameMap[K] {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
}

function heading(host: HTMLElement, id: string, text: string): HTMLHeadingElement {
  const result = node("h2", text);
  result.id = id;
  host.append(result);
  return result;
}

function actionButton(
  label: string,
  action: (() => void) | undefined,
  options: {
    disabled?: boolean;
    appearance?: "primary" | "secondary";
    title?: string | undefined;
    focusKey?: string;
    type?: "button" | "submit";
  } = {},
): HTMLButtonElement {
  const button = fluentButton(label, {
    type: options.type ?? "button",
    appearance: options.appearance ?? "secondary",
    disabled: options.disabled ?? !action,
    ...(options.title ? { title: options.title } : {}),
  });
  if (options.focusKey) {
    const control = button.querySelector<HTMLButtonElement>("button");
    if (control) control.dataset.packFocus = options.focusKey;
  }
  if (action) button.addEventListener("click", action);
  return button;
}

function segmentedField(
  labelText: string,
  value: string,
  options: Array<{ value: string; label: string }>,
  onChange: (value: string) => void,
  disabled = false,
): HTMLElement {
  const field = node("div", undefined, "pack-field pack-segmented-field");
  const group = node("div", undefined, "pack-segmented");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", labelText);
  for (const option of options) {
    const control = node("button", option.label);
    control.type = "button";
    control.className = "pack-segment";
    control.disabled = disabled;
    control.setAttribute("aria-pressed", String(option.value === value));
    if (option.value === value) control.classList.add("is-selected");
    control.addEventListener("click", () => onChange(option.value));
    group.append(control);
  }
  field.append(node("span", labelText), group);
  return field;
}

function textField(
  labelText: string,
  value: string,
  options: { multiline?: boolean; rows?: number; disabled?: boolean; maxLength?: number; focusKey?: string } = {},
): { label: HTMLLabelElement; input: HTMLInputElement | HTMLTextAreaElement } {
  const label = node("label", undefined, "pack-field");
  const title = node("span", labelText);
  const input = node(options.multiline ? "textarea" : "input");
  if (!options.multiline) (input as HTMLInputElement).type = "text";
  input.value = value;
  input.disabled = options.disabled ?? false;
  if (options.rows && input instanceof HTMLTextAreaElement) input.rows = options.rows;
  if (options.maxLength !== undefined) input.maxLength = options.maxLength;
  if (options.focusKey) input.dataset.packFocus = options.focusKey;
  label.append(title, input);
  return { label, input };
}

function lines(value: string): string[] {
  return value.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
}

function sameCandidate(
  left: PackWorkspaceSnapshotV1["candidate"],
  right: PackWorkspaceSnapshotV1["candidate"],
): boolean {
  return left?.candidateId === right?.candidateId &&
    left?.revision === right?.revision &&
    left?.contentHash === right?.contentHash;
}

function errorText(error: unknown): string {
  const clean = (message: string) => message.replace(
    /^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i,
    "",
  );
  if (error instanceof Error) return clean(error.message);
  if (error && typeof error === "object" && "message" in error &&
      typeof error.message === "string") return clean(error.message);
  return "The Pack workspace request failed.";
}

function sameBinding(left: PackWorkspaceBindingV1, right: PackWorkspaceBindingV1): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function samePackComponentRef(left: PackComponentRef | null, right: PackComponentRef): boolean {
  return left?.packId === right.packId &&
    left.packVersion === right.packVersion &&
    left.componentId === right.componentId;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
  }
  return btoa(binary);
}

function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("The redacted capture could not be saved."));
        return;
      }
      void blob.arrayBuffer().then((bytes) => resolve(new Uint8Array(bytes)), reject);
    }, "image/png");
  });
}

function validCaptureMask(
  mask: { x: number; y: number; width: number; height: number },
  sourceWidth: number,
  sourceHeight: number,
): boolean {
  return Number.isInteger(mask.x) && Number.isInteger(mask.y) &&
    Number.isInteger(mask.width) && Number.isInteger(mask.height) &&
    mask.x >= 0 && mask.y >= 0 && mask.width >= 4 && mask.height >= 4 &&
    mask.x + mask.width <= sourceWidth && mask.y + mask.height <= sourceHeight;
}

function decodeDisclosureText(contentBase64: string): string {
  const binary = atob(contentBase64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function disclosureEvidenceCanBeReviewed(item: PackSendDisclosureV1["evidence"][number]): boolean {
  if (item.mimeType.startsWith("image/")) return true;
  return item.mimeType.startsWith("text/") || item.mimeType === "application/json";
}

export type PackCreatorDisposer = (() => void) & {
  refresh(): void;
  openIntake(): void;
  openWorkspace(snapshot: PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2): void;
  openIconRightsReview(assetId: string): boolean;
  flushCanvasEdits(): Promise<boolean>;
};

export function mountPackCreator(root: HTMLElement, options: PackCreatorOptions): PackCreatorDisposer {
  type PackChatCanvasChange = PackChatWorkspaceChangeV1 | PackIconChatChangeV2;
  type PackChatCanvasDraft = {
    workspaceId: string;
    key: string;
    change: PackChatCanvasChange;
    baseValues: Map<string, unknown>;
    fields: Set<string>;
    error: string;
  };
  type CandidateCanvasDraft = {
    workspaceId: string;
    candidate: PackCandidateOutputV1;
    baseFiles: Map<string, PackCandidateOutputV1["files"][number] | undefined>;
    files: Set<string>;
    error: string;
  };
  let mounted = true;
  let generation = 0;
  let current: PackWorkspaceSnapshotV1 | null = null;
  let canvasEditBoundary: Promise<void> | null = null;
  let intakeCanvasSaveOperation: Promise<boolean> | null = null;
  let briefCanvasSaveOperation: Promise<boolean> | null = null;
  let candidateCanvasDraft: CandidateCanvasDraft | null = null;
  let candidateCanvasSaveOperation: Promise<boolean> | null = null;
  type IntakeCanvasField = "productName" | "surfaces" | "references" | "version" | "intendedContents";
  type BriefCanvasField = "productName" | "request" | "surfaces";
  let intakeCanvasDraft: {
    intakeId: string;
    baseRevision: number;
    baseScope: PackIntakeScopeV1;
    scope: PackIntakeScopeV1;
    fields: Set<IntakeCanvasField>;
    error: string;
  } | null = null;
  let briefCanvasDraft: {
    workspaceId: string;
    baseRevision: number;
    baseBrief: PackBriefV1;
    brief: PackBriefV1;
    fields: Set<BriefCanvasField>;
    error: string;
  } | null = null;
  let iconSnapshot: PackIconCollectionWorkspaceSnapshotV2 | null = null;
  let iconMode = false;
  let createOpen = false;
  let selectedKind: "components" | "icons" | null = null;
  let iconGeneration = 0;
  let iconContentReviewed = false;
  let iconAllowPackAsset = false;
  let iconSearchQuery = "";
  let iconCategory = "All";
  let iconVisibleLimit = 120;
  let iconInspectedAssetId: string | null = null;
  let iconRightsSheetAssetIds: string[] = [];
  let iconRightsLicenseText = "";
  let iconRightsRestrictions = "";
  let iconRightsAttribution = "";
  let iconPreviewVariant: "original" | "packaged" = "original";
  let pendingPackagedPreview: {
    workspaceId: string;
    packageHash: string;
    assetId: string;
  } | null = null;
  const iconThumbnailUrls = new Map<string, string>();
  const iconThumbnailRequests = new Map<string, Promise<string>>();
  const iconTileNodes = new Map<string, HTMLElement>();
  const iconThumbnailLimit = PACK_ICON_THUMBNAIL_CACHE_LIMIT;
  let iconThumbnailGeneration = 0;
  let iconThumbnailObserver: IntersectionObserver | null = null;
  const iconVisibleThumbnailKeys = new Set<string>();
  const iconThumbnailTargets = new WeakMap<HTMLImageElement, {
    snapshot: PackIconCollectionWorkspaceSnapshotV2;
    asset: PackIconCollectionWorkspaceSnapshotV2["assets"][number];
  }>();
  let iconDrafts: PackIconCollectionDraftListItemV2[] = [];
  let iconDraftsLoading = false;
  let iconDraftsError = "";
  let iconPreview: { assetId: string; variant: "original" | "packaged"; dataUrl: string } | null = null;
  let acceptedIconPackDetails: NonNullable<Awaited<ReturnType<DesktopApi["loadAcceptedPackIconCollection"]>>> | null = null;
  const previewSettingsControl = createPackPreviewSettingsControl(options.api);
  let previewLayoutTarget: HTMLElement | null = null;
  let previewLayoutEnabled = false;
  let previewLayoutPending = false;
  let lastPreviewLayout = "";
  const previewLayoutObserver = typeof ResizeObserver === "function"
    ? new ResizeObserver(updatePackPreviewLayout)
    : undefined;
  window.addEventListener("resize", updatePackPreviewLayout);
  window.addEventListener("scroll", updatePackPreviewLayout, true);
  window.addEventListener("focus", updatePackPreviewLayout);
  document.addEventListener("visibilitychange", updatePackPreviewLayout);
  let savedDrafts: PackWorkspaceListItemV1[] = [];
  let draftsLoading = false;
  let draftsLoaded = false;
  let draftsError = "";
  let evidenceItems: PackEvidenceReviewItemV1[] = [];
  let evidenceLoading = false;
  let capturePreview: PackBrowserCapturePreviewV1 | null = null;
  let captureRedactions: Array<{ x: number; y: number; width: number; height: number }> = [];
  let captureRedactionMode = false;
  let captureContentReviewed = false;
  let captureAllowModelContext = false;
  let sendDisclosure: PackSendDisclosureV1 | null = null;
  let sendApprovalChecked = false;
  let disclosureHasUnsupportedEvidence = false;
  let acceptancePreview: PackLibraryAcceptancePreviewV1 | null = null;
  let stoppingCreationTaskId: string | null = null;
  let acceptedPack: PackLibraryRecordV1 | null = null;
  let acceptedCandidate: NonNullable<PackLibraryAcceptancePreviewV1["candidate"]> | null = null;
  let acceptedPackRecords: PackLibraryRecordV1[] = [];
  let acceptedPackSummaries = new Map<string, { name: string; kind: string }>();
  let acceptedPackDetails: AcceptedPackBrowserItemV1 | null = null;
  let acceptedPackLoadingId: string | null = null;
  let acceptedPackError = "";
  let acceptedLibraryLoading = true;
  let acceptedLibraryGeneration = 0;
  let acceptedLibraryComponentId = "";
  let selectedComponentId = "";
  let selectedProfileId = "";
  let lastSuccessfulPreview: {
    candidateId: string;
    candidateRevision: number;
    candidateHash: string;
    componentName: string;
    profileName: string;
  } | null = null;
  let selectedCueId = "";
  let allowInitialSnapshot = true;
  let busy = "";
  let notice = "";
  let noticeIsError = false;
  let loading = true;
  let candidateSaved: "unknown" | "unsaved" | "saved" = "unknown";
  let closeConfirmation = false;
  let intakeRenameOpen = false;
  let intakeRenameValue = "";
  let exitDecision: Promise<boolean> | null = null;
  let resolveExitDecision: ((allow: boolean) => void) | null = null;
  let selectedModelId = options.getCopilotState().selectedModelId;
  const closedWorkspaceIds = new Set<string>();
  const packChatCanvasDrafts = new Map<string, PackChatCanvasDraft>();
  const packChatCanvasSaves = new Map<string, Promise<boolean>>();

  function operation(): PackWorkspaceOperation {
    return { generation, workspaceId: current?.workspaceId ?? null };
  }

  function beforeCanvasEdit(): Promise<void> {
    if (!canvasEditBoundary) {
      canvasEditBoundary = Promise.resolve(options.onBeforeCanvasEdit?.()).finally(() => {
        canvasEditBoundary = null;
      });
    }
    return canvasEditBoundary;
  }

  function canvasValue(
    label: string,
    value: string,
    focusKey: string,
    multiline: boolean,
    onInput: (value: string) => void,
    onBlur: () => void,
  ): HTMLElement {
    const item = node("div", undefined, "pack-canvas-item");
    item.append(node("span", label, "pack-canvas-label"));
    const editor = node("div", value, "pack-canvas-value");
    editor.setAttribute("role", "textbox");
    editor.setAttribute("aria-label", label);
    editor.setAttribute("aria-multiline", String(multiline));
    editor.setAttribute("contenteditable", busy ? "false" : "plaintext-only");
    editor.dataset.packFocus = focusKey;
    editor.dataset.placeholder = label;
    editor.tabIndex = 0;
    editor.addEventListener("input", () => onInput(editor.innerText));
    editor.addEventListener("blur", () => {
      if (editor.innerText !== value) onBlur();
    });
    item.append(editor);
    return item;
  }

  function ensureCanvasRegion(
    host: HTMLElement,
    id: string,
    tag: keyof HTMLElementTagNameMap,
    className: string,
  ): HTMLElement {
    let region = host.querySelector<HTMLElement>(`#${id}`);
    if (!region) {
      region = node(tag, undefined, className);
      region.id = id;
      region.dataset.canvasKey = id;
      host.append(region);
    }
    return region;
  }

  function setText(element: HTMLElement, value: string): void {
    if (element.textContent !== value) element.textContent = value;
  }

  function normalizedIconReferences(snapshot: PackIconCollectionWorkspaceSnapshotV2): string[] {
    const normalized = new Map<string, string>();
    for (const reference of snapshot.references) {
      try {
        const url = new URL(reference.url);
        url.hash = "";
        const display = url.origin;
        const key = url.origin;
        if (!normalized.has(key)) normalized.set(key, display);
      } catch {
        const value = reference.url.trim();
        const key = value.replace(/\/+$/u, "");
        if (key && !normalized.has(key)) normalized.set(key, value);
      }
    }
    return [...normalized.values()];
  }

  function canonicalReference(value: string): { key: string; label: string } {
    const hostMatch = value.trim().match(/^https?:\/\/([^/?#]+)/iu);
    if (hostMatch?.[1]) {
      const host = hostMatch[1].toLowerCase();
      return { key: `https://${host}`, label: host };
    }
    try {
      const url = new URL(value);
      return { key: url.origin, label: url.host };
    } catch {
      const trimmed = value.trim();
      return { key: trimmed.replace(/\/+$/u, ""), label: trimmed };
    }
  }

  function iconDisplayName(asset: PackIconCollectionWorkspaceSnapshotV2["assets"][number]): string {
    return asset.name
      .replace(/\.[a-z0-9]+$/iu, "")
      .replace(/[-_]+/gu, " ")
      .replace(/([a-z])([A-Z])/gu, "$1 $2")
      .replace(/\s+/gu, " ")
      .trim();
  }

  function iconCategoryName(asset: PackIconCollectionWorkspaceSnapshotV2["assets"][number]): string {
    const explicit = "category" in asset && typeof (asset as { category?: unknown }).category === "string" ? (asset as { category: string }).category.trim() : "";
    if (explicit) return explicit;
    const raw = asset.stableId || asset.receipt.filePath || asset.name;
    const segments = raw.split(/[\\/]/u).filter(Boolean);
    const file = segments.at(-1)?.replace(/\.[a-z0-9]+$/iu, "") || "";
    const parent = segments.length > 1 ? segments.at(-2) : "";
    const candidate = parent || file.match(/^(.+?)[\s_-]*\d+$/u)?.[1] || file;
    return candidate.replace(/[\s_-]*\d+$/u, "").replace(/[-_]+/gu, " ").trim() || "Other";
  }

  function reconcileIconGallery(host: HTMLElement, assets: HTMLElement[]): void {
    const retained = new Set(assets);
    for (const [index, asset] of assets.entries()) {
      if (host.children[index] !== asset) host.insertBefore(asset, host.children[index] ?? null);
    }
    for (const child of Array.from(host.children)) {
      if (!retained.has(child as HTMLElement)) child.remove();
    }
  }

  function filteredIconAssets(snapshot: PackIconCollectionWorkspaceSnapshotV2) {
    const query = iconSearchQuery.trim().toLowerCase();
    return snapshot.assets.filter((asset) =>
      (iconCategory === "All" || iconCategoryName(asset) === iconCategory) &&
      (!query || `${asset.name} ${iconDisplayName(asset)} ${iconCategoryName(asset)}`
        .toLowerCase().includes(query)));
  }

  function openIconRightsReview(assetIds: string[]): void {
    iconRightsSheetAssetIds = [...new Set(assetIds)];
    iconContentReviewed = false;
    iconAllowPackAsset = false;
    if (assetIds.length === 1) {
      const change = latestAcceptedIconChange("review-rights", assetIds[0]);
      if (change?.kind === "review-rights") {
        iconRightsLicenseText = change.licenseText;
        iconRightsRestrictions = change.restrictions.join("\n");
        iconRightsAttribution = change.attribution;
        return;
      }
    }
    iconRightsLicenseText = "";
    iconRightsRestrictions = "";
    iconRightsAttribution = "";
  }

  function resetIconEphemeralState(): void {
    iconSearchQuery = "";
    iconCategory = "All";
    iconVisibleLimit = 120;
    iconInspectedAssetId = null;
    iconRightsSheetAssetIds = [];
    iconRightsLicenseText = "";
    iconRightsRestrictions = "";
    iconRightsAttribution = "";
    iconContentReviewed = false;
    iconAllowPackAsset = false;
    iconPreviewVariant = "original";
    iconPreview = null;
    pendingPackagedPreview = null;
    iconThumbnailGeneration += 1;
    iconPreviewQueue.length = 0;
    iconThumbnailObserver?.disconnect();
    iconThumbnailObserver = null;
    iconVisibleThumbnailKeys.clear();
    for (const url of iconThumbnailUrls.values()) {
      if (url.startsWith("blob:")) URL.revokeObjectURL(url);
    }
    iconThumbnailUrls.clear();
    iconThumbnailRequests.clear();
    iconTileNodes.clear();
  }

  function resetWorkspaceEphemeralState(): void {
    resetIconEphemeralState();
    for (const key of packChatCanvasDrafts.keys()) packChatCanvasDrafts.delete(key);
    packChatCanvasSaves.clear();
    intakeCanvasDraft = null;
    briefCanvasDraft = null;
    candidateCanvasDraft = null;
    capturePreview?.bytes.fill(0);
    capturePreview = null;
    captureRedactions = [];
    captureRedactionMode = false;
    captureContentReviewed = false;
    sendDisclosure = null;
    sendApprovalChecked = false;
    acceptancePreview = null;
    closeConfirmation = false;
  }

  function intakeCanvasConflicts(
    intake: PackIntakeStateV1,
    draft: NonNullable<typeof intakeCanvasDraft>,
  ): IntakeCanvasField[] {
    const conflicts = [...draft.fields].filter((field) =>
      JSON.stringify(intake.scope[field]) !== JSON.stringify(draft.baseScope[field]) &&
      JSON.stringify(intake.scope[field]) !== JSON.stringify(draft.scope[field]));
    if (intake.revision !== draft.baseRevision && conflicts.length === 0) {
      draft.baseRevision = intake.revision;
      draft.baseScope = structuredClone(intake.scope);
      draft.scope = { ...intake.scope, ...Object.fromEntries(
        [...draft.fields].map((field) => [field, draft.scope[field]]),
      ) };
    }
    return conflicts;
  }

  function briefCanvasConflicts(
    snapshot: PackWorkspaceSnapshotV1,
    draft: NonNullable<typeof briefCanvasDraft>,
  ): BriefCanvasField[] {
    const conflicts = [...draft.fields].filter((field) => {
      if (field === "productName") {
        return snapshot.brief.product.name !== draft.baseBrief.product.name &&
          snapshot.brief.product.name !== draft.brief.product.name;
      }
      return JSON.stringify(
        field === "request" ? snapshot.brief.request : snapshot.brief.surfaces,
      ) !== JSON.stringify(
        field === "request" ? draft.baseBrief.request : draft.baseBrief.surfaces,
      ) && JSON.stringify(
        field === "request" ? snapshot.brief.request : snapshot.brief.surfaces,
      ) !== JSON.stringify(
        field === "request" ? draft.brief.request : draft.brief.surfaces,
      );
    });
    if (snapshot.revision !== draft.baseRevision && conflicts.length === 0) {
      const local = draft.brief;
      draft.baseRevision = snapshot.revision;
      draft.baseBrief = structuredClone(snapshot.brief);
      draft.brief = {
        ...snapshot.brief,
        ...(draft.fields.has("productName")
          ? { product: { ...snapshot.brief.product, name: local.product.name } }
          : {}),
        ...(draft.fields.has("request") ? { request: local.request } : {}),
        ...(draft.fields.has("surfaces") ? { surfaces: local.surfaces } : {}),
      };
    }
    return conflicts;
  }

  function updateIntakeCanvasDraft(
    intake: PackIntakeStateV1,
    field: IntakeCanvasField,
    value: string,
  ): void {
    if (!intakeCanvasDraft || intakeCanvasDraft.intakeId !== intake.intakeId) {
      intakeCanvasDraft = {
        intakeId: intake.intakeId,
        baseRevision: intake.revision,
        baseScope: structuredClone(intake.scope),
        scope: structuredClone(intake.scope),
        fields: new Set(),
        error: "",
      };
    }
    const parsed: string | string[] = field === "surfaces" || field === "references"
      ? lines(value)
      : value;
    intakeCanvasDraft.scope = {
      ...intakeCanvasDraft.scope,
      [field]: parsed,
    };
    intakeCanvasDraft.fields.add(field);
    intakeCanvasDraft.error = "";
    void beforeCanvasEdit().catch((error: unknown) => {
      if (intakeCanvasDraft) intakeCanvasDraft.error = errorText(error);
    });
  }

  function saveIntakeCanvasDraft(keepConflicts = false): Promise<boolean> {
    if (intakeCanvasSaveOperation) return intakeCanvasSaveOperation;
    const operation = saveIntakeCanvasDraftCore(keepConflicts);
    let shared: Promise<boolean>;
    shared = operation.finally(() => {
      if (intakeCanvasSaveOperation === shared) intakeCanvasSaveOperation = null;
    });
    intakeCanvasSaveOperation = shared;
    return shared;
  }

  async function saveIntakeCanvasDraftCore(keepConflicts: boolean): Promise<boolean> {
    const draft = intakeCanvasDraft;
    const intake = options.getPackIntakeState?.();
    if (!draft || !intake || draft.intakeId !== intake.intakeId ||
        !draft.fields.size || !options.onUpdatePackIntakeScope) return !draft?.fields.size;
    if (!keepConflicts && intakeCanvasConflicts(intake, draft).length) {
      render();
      return false;
    }
    try {
      await beforeCanvasEdit();
      const latest = options.getPackIntakeState?.();
      if (!latest || latest.intakeId !== draft.intakeId) throw new Error("The Pack intake changed.");
      if (!keepConflicts && intakeCanvasConflicts(latest, draft).length) {
        return false;
      }
      const scope = { ...latest.scope };
      for (const field of draft.fields) {
        Object.assign(scope, { [field]: draft.scope[field] });
      }
      busy = "Saving Pack Canvas edits…";
      draft.error = "";
      render();
      await options.onUpdatePackIntakeScope({
        intakeId: draft.intakeId,
        revision: latest.revision,
        scope,
      });
      if (intakeCanvasDraft === draft) intakeCanvasDraft = null;
      setNotice("Pack task values updated in the Canvas.");
      return true;
    } catch (error) {
      draft.error = errorText(error);
      setNotice(draft.error, true);
      return false;
    } finally {
      busy = "";
      render();
    }
  }

  function updateBriefCanvasDraft(
    snapshot: PackWorkspaceSnapshotV1,
    field: BriefCanvasField,
    value: string,
  ): void {
    if (!briefCanvasDraft || briefCanvasDraft.workspaceId !== snapshot.workspaceId) {
      briefCanvasDraft = {
        workspaceId: snapshot.workspaceId,
        baseRevision: snapshot.revision,
        baseBrief: structuredClone(snapshot.brief),
        brief: structuredClone(snapshot.brief),
        fields: new Set(),
        error: "",
      };
    }
    if (field === "productName") {
      briefCanvasDraft.brief.product = { ...briefCanvasDraft.brief.product, name: value };
    } else if (field === "request") {
      briefCanvasDraft.brief.request = value;
    } else {
      const previous = briefCanvasDraft.brief.surfaces;
      briefCanvasDraft.brief.surfaces = lines(value).map((description, index) => ({
        surfaceId: previous[index]?.surfaceId ?? `surface-${crypto.randomUUID()}`,
        description,
      }));
      const retainedSurfaceIds = new Set(briefCanvasDraft.brief.surfaces.map((surface) => surface.surfaceId));
      briefCanvasDraft.brief.tasks = briefCanvasDraft.brief.tasks.filter((task) =>
        retainedSurfaceIds.has(task.surfaceId));
    }
    briefCanvasDraft.fields.add(field);
    briefCanvasDraft.error = "";
    void beforeCanvasEdit().catch((error: unknown) => {
      if (briefCanvasDraft) briefCanvasDraft.error = errorText(error);
    });
  }

  function saveBriefCanvasDraft(keepConflicts = false): Promise<boolean> {
    if (briefCanvasSaveOperation) return briefCanvasSaveOperation;
    const operation = saveBriefCanvasDraftCore(keepConflicts);
    let shared: Promise<boolean>;
    shared = operation.finally(() => {
      if (briefCanvasSaveOperation === shared) briefCanvasSaveOperation = null;
    });
    briefCanvasSaveOperation = shared;
    return shared;
  }

  async function saveBriefCanvasDraftCore(keepConflicts: boolean): Promise<boolean> {
    let draft = briefCanvasDraft;
    let snapshot = current;
    if (!draft || !snapshot || draft.workspaceId !== snapshot.workspaceId ||
        !draft.fields.size) return !draft?.fields.size;
    try {
      await beforeCanvasEdit();
    } catch (error) {
      const activeDraft = briefCanvasDraft;
      if (activeDraft) activeDraft.error = errorText(error);
      setNotice(errorText(error), true);
      render();
      return false;
    }
    draft = briefCanvasDraft;
    snapshot = current;
    if (!draft || !snapshot || draft.workspaceId !== snapshot.workspaceId ||
        !draft.fields.size) return !draft?.fields.size;
    if (!keepConflicts && briefCanvasConflicts(snapshot, draft).length) {
      render();
      return false;
    }
    const next = structuredClone(snapshot.brief);
    if (draft.fields.has("productName")) {
      next.product = { ...next.product, name: draft.brief.product.name };
    }
    if (draft.fields.has("request")) next.request = draft.brief.request;
    if (draft.fields.has("surfaces")) {
      next.surfaces = structuredClone(draft.brief.surfaces);
      const retainedSurfaceIds = new Set(next.surfaces.map((surface) => surface.surfaceId));
      next.tasks = next.tasks.filter((task) => retainedSurfaceIds.has(task.surfaceId));
    }
    draft.error = "";
    const saved = await saveCanvasBrief(next);
    if (saved && briefCanvasDraft === draft) briefCanvasDraft = null;
    if (!saved) draft.error = notice;
    render();
    return saved;
  }

  async function flushCanvasEdits(): Promise<boolean> {
    if (!await saveIntakeCanvasDraft()) return false;
    if (!await saveBriefCanvasDraft()) return false;
    if (!await saveCandidateCanvasDraft()) return false;
    for (const draft of packChatCanvasDrafts.values()) {
      if (draft.fields.size && !await savePackChatCanvasDraft(draft.key)) return false;
    }
    return true;
  }

  async function saveCanvasBrief(brief: PackBriefV1): Promise<boolean> {
    if (!current || busy) return false;
    let token: PackWorkspaceOperation | null = null;
    try {
      await beforeCanvasEdit();
      if (!current || busy) return false;
      token = operation();
      const binding = packWorkspaceBinding(current);
      busy = "Saving Pack brief edits…";
      setNotice("");
      render();
      const updated = await options.api.sendPackCreatorCommand({
        schemaVersion: 1,
        kind: "update-brief",
        binding,
        brief,
      });
      if (!operationIsCurrent(token)) return false;
      candidateSaved = "unsaved";
      installSnapshot(updated);
      setNotice("Pack brief updated in the Canvas.");
      return true;
    } catch (error) {
      if (!token || operationIsCurrent(token)) setNotice(errorText(error), true);
      return false;
    } finally {
      if (token && operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function saveCanvasCandidate(candidate: PackCandidateOutputV1): Promise<boolean> {
    if (!current?.candidate || busy) return false;
    const token = operation();
    const binding = packWorkspaceBinding(current);
    busy = "Saving candidate edits…";
    setNotice("");
    render();
    try {
      const updated = await options.api.sendPackCreatorCommand({
        schemaVersion: 1,
        kind: "replace-source",
        binding,
        candidate,
      });
      if (!operationIsCurrent(token)) return false;
      candidateSaved = "unsaved";
      installSnapshot(updated);
      setNotice("Candidate updated in the Canvas.");
      return true;
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
      return false;
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  function candidateCanvasConflicts(
    snapshot: PackWorkspaceSnapshotV1,
    draft: CandidateCanvasDraft,
  ): string[] {
    const remoteFiles = snapshot.candidate?.output.files ?? [];
    return [...draft.files].filter((path) => {
      const base = draft.baseFiles.get(path);
      const remote = remoteFiles.find((file) => file.path === path);
      const local = draft.candidate.files.find((file) => file.path === path);
      return JSON.stringify(remote) !== JSON.stringify(base) &&
        JSON.stringify(remote) !== JSON.stringify(local);
    });
  }

  function updateCandidateCanvasDraft(path: string, value: string): void {
    if (!current?.candidate || busy) return;
    if (candidateCanvasDraft?.workspaceId !== current.workspaceId) candidateCanvasDraft = null;
    let draft = candidateCanvasDraft;
    if (!draft) {
      draft = {
        workspaceId: current.workspaceId,
        candidate: structuredClone(current.candidate.output),
        baseFiles: new Map(),
        files: new Set(),
        error: "",
      };
      candidateCanvasDraft = draft;
    }
    const currentFile = current.candidate.output.files.find((file) => file.path === path);
    let draftFile = draft.candidate.files.find((file) => file.path === path);
    if (!currentFile) return;
    if (!draftFile) {
      draftFile = structuredClone(currentFile);
      draft.candidate.files.push(draftFile);
    }
    if (!draft.files.has(path)) draft.baseFiles.set(path, structuredClone(currentFile));
    draftFile.content = value;
    draft.files.add(path);
    draft.error = "";
    void beforeCanvasEdit().catch((error: unknown) => {
      if (candidateCanvasDraft !== draft) return;
      draft!.error = errorText(error);
      render();
    });
  }

  async function saveCandidateCanvasDraftCore(): Promise<boolean> {
    const draft = candidateCanvasDraft;
    if (!draft || !draft.files.size) return true;
    try {
      await beforeCanvasEdit();
    } catch (error) {
      if (candidateCanvasDraft !== draft) return true;
      draft.error = errorText(error);
      render();
      return false;
    }
    if (candidateCanvasDraft !== draft) return true;
    const snapshot = current;
    if (!snapshot?.candidate || snapshot.workspaceId !== draft.workspaceId) {
      draft.error = "The Pack workspace changed. Keep or discard this candidate edit before continuing.";
      render();
      return false;
    }
    if (busy) return false;
    if (candidateCanvasConflicts(snapshot, draft).length) {
      draft.error = "";
      render();
      return false;
    }
    const candidate = structuredClone(snapshot.candidate.output);
    for (const path of draft.files) {
      const local = draft.candidate.files.find((file) => file.path === path);
      if (!local) continue;
      const index = candidate.files.findIndex((file) => file.path === path);
      if (index >= 0) candidate.files[index] = structuredClone(local);
      else candidate.files.push(structuredClone(local));
    }
    const saved = await saveCanvasCandidate(candidate);
    if (saved && candidateCanvasDraft === draft) candidateCanvasDraft = null;
    if (!saved && candidateCanvasDraft === draft) draft.error = notice;
    render();
    return saved;
  }

  function saveCandidateCanvasDraft(): Promise<boolean> {
    if (candidateCanvasSaveOperation) return candidateCanvasSaveOperation;
    let shared: Promise<boolean>;
    shared = saveCandidateCanvasDraftCore().finally(() => {
      if (candidateCanvasSaveOperation === shared) candidateCanvasSaveOperation = null;
    });
    candidateCanvasSaveOperation = shared;
    return shared;
  }

  async function addWorkspaceReference(url: string): Promise<void> {
    if (!current || busy) return;
    await beforeCanvasEdit();
    const token = operation();
    busy = "Adding Pack reference…";
    setNotice("");
    render();
    try {
      const owner = await options.api.packWorkspace.owner();
      await options.api.packWorkspace.addReference(url, owner);
      if (!operationIsCurrent(token)) return;
      const updated = await options.api.getPackWorkspace();
      if (!operationIsCurrent(token)) return;
      if (!updated || updated.workspaceId !== current.workspaceId) {
        throw new Error("The Pack workspace changed before the reference was saved.");
      }
      installSnapshot(updated);
      setNotice("Reference added to the Pack Canvas.");
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  function iconOperation(): PackWorkspaceOperation {
    return { generation: iconGeneration, workspaceId: iconSnapshot?.workspaceId ?? null };
  }

  function latestAcceptedIconChange(
    kind: "update-brief" | "set-source-label" | "review-rights",
    assetId?: string,
  ): PackIconChatChangeV2 | null {
    const state = options.getPackChatState?.();
    if (!state || state.workspaceId !== iconSnapshot?.workspaceId) return null;
    const changes = state.changeSets;
    for (const item of [...changes].reverse()) {
      if (item.status !== "accepted" || !("change" in item)) continue;
      const change = item.change;
      if (change.kind !== kind) continue;
      if (assetId && (!("assetId" in change) || change.assetId !== assetId)) continue;
      return change as PackIconChatChangeV2;
    }
    return null;
  }

  function currentIconBriefChange(): Extract<PackIconChatChangeV2, { kind: "update-brief" }> | null {
    const snapshot = iconSnapshot;
    if (!snapshot) return null;
    const latestUpdate = latestAcceptedIconChange("update-brief");
    const state = options.getPackChatState?.();
    let sourceLabel = snapshot.brief.sourceLabel ??
      (latestUpdate?.kind === "update-brief" ? latestUpdate.sourceLabel : "");
    if (state?.workspaceId === snapshot.workspaceId) {
      const sourceChange = [...state.changeSets].reverse().find((item) =>
        item.status === "accepted" && "change" in item &&
        (item.change.kind === "update-brief" || item.change.kind === "set-source-label"));
      if (sourceChange && "change" in sourceChange &&
          (sourceChange.change.kind === "update-brief" ||
            sourceChange.change.kind === "set-source-label")) {
        sourceLabel = sourceChange.change.sourceLabel;
      }
    }
    const references = [...new Set(snapshot.references.map((reference) => {
      try {
        const url = new URL(reference.url);
        url.pathname = url.pathname.replace(/\/+$/u, "/");
        return url.toString();
      } catch {
        return reference.url;
      }
    }))];
    return {
      kind: "update-brief",
      version: snapshot.brief.version,
      intendedContents: snapshot.brief.intendedContents,
      references,
      sourceLabel,
    };
  }

  function currentIconSourceChange(): Extract<PackIconChatChangeV2, { kind: "set-source-label" }> | null {
    const brief = currentIconBriefChange();
    return brief ? { kind: "set-source-label", sourceLabel: brief.sourceLabel } : null;
  }

  function latestAcceptedCaptureChange(
    kind: "capture-setup" | "capture-rights",
  ): PackChatWorkspaceChangeV1 | null {
    const state = options.getPackChatState?.();
    if (!state || state.workspaceId !== current?.workspaceId) return null;
    const changes = state.changeSets;
    for (const item of [...changes].reverse()) {
      if (item.status === "accepted" && "change" in item && item.change.kind === kind) {
        return item.change;
      }
    }
    return null;
  }

  function packChatCanvasWorkspaceId(key: string): string | null {
    return key.startsWith("icon:") ? iconSnapshot?.workspaceId ?? null : current?.workspaceId ?? null;
  }

  function packChatCanvasDraftKey(key: string): string | null {
    const workspaceId = packChatCanvasWorkspaceId(key);
    return workspaceId ? `${workspaceId}:${key}` : null;
  }

  function latestAcceptedPackChatCanvasChange(key: string): PackChatCanvasChange | null {
    if (key === "icon:brief") return currentIconBriefChange();
    if (key === "icon:source") return latestAcceptedIconChange("set-source-label");
    if (key.startsWith("icon:rights:")) {
      return latestAcceptedIconChange("review-rights", key.slice("icon:rights:".length));
    }
    if (key === "capture:setup") return latestAcceptedCaptureChange("capture-setup");
    if (key === "capture:rights") return latestAcceptedCaptureChange("capture-rights");
    return null;
  }

  function emptyPackChatCanvasChange(key: string): PackChatCanvasChange {
    if (key === "icon:brief") {
      return {
        kind: "update-brief",
        version: "1.0.0",
        intendedContents: "",
        references: [],
        sourceLabel: "",
      };
    }
    if (key === "icon:source") return { kind: "set-source-label", sourceLabel: "" };
    if (key.startsWith("icon:rights:")) {
      return {
        kind: "review-rights",
        assetId: key.slice("icon:rights:".length),
        licenseText: "",
        restrictions: [],
        attribution: "",
      };
    }
    if (key === "capture:setup") {
      return {
        kind: "capture-setup",
        referenceId: "",
        surfaceId: "",
        profileId: "",
        stateDescription: "",
      };
    }
    return { kind: "capture-rights", licenseText: "", restrictions: [], attribution: "" };
  }

  function packChatCanvasFieldValue(change: PackChatCanvasChange, field: string): string {
    const value = (change as unknown as Record<string, unknown>)[field];
    return Array.isArray(value) ? value.join("\n") : typeof value === "string" ? value : "";
  }

  function packChatCanvasRawFieldValue(change: PackChatCanvasChange | null, field: string): unknown {
    return change ? (change as unknown as Record<string, unknown>)[field] : undefined;
  }

  function setPackChatCanvasFieldValue(
    change: PackChatCanvasChange,
    field: string,
    value: string,
  ): PackChatCanvasChange {
    return {
      ...change,
      [field]: field === "restrictions" || field === "references" ? lines(value) : value,
    } as PackChatCanvasChange;
  }

  function getPackChatCanvasDraft(key: string): PackChatCanvasDraft | null {
    const draftKey = packChatCanvasDraftKey(key);
    if (!draftKey) return null;
    return packChatCanvasDrafts.get(draftKey) ?? null;
  }

  function packChatCanvasConflicts(
    draft: PackChatCanvasDraft,
    remote: PackChatCanvasChange | null,
  ): string[] {
    return [...draft.fields].filter((field) => {
      const base = draft.baseValues.get(field);
      const currentValue = packChatCanvasRawFieldValue(remote, field);
      const localValue = packChatCanvasRawFieldValue(draft.change, field);
      return JSON.stringify(currentValue) !== JSON.stringify(base) &&
        JSON.stringify(currentValue) !== JSON.stringify(localValue);
    });
  }

  function updatePackChatCanvasDraft(key: string, field: string, value: string): void {
    const draftKey = packChatCanvasDraftKey(key);
    if (!draftKey || busy) return;
    const remote = latestAcceptedPackChatCanvasChange(key);
    let draft = packChatCanvasDrafts.get(draftKey);
    if (!draft) {
      draft = {
        workspaceId: packChatCanvasWorkspaceId(key)!,
        key,
        change: structuredClone(remote ?? emptyPackChatCanvasChange(key)),
        baseValues: new Map(),
        fields: new Set(),
        error: "",
      };
      packChatCanvasDrafts.set(draftKey, draft);
    }
    if (!draft.fields.has(field)) {
      draft.baseValues.set(field, packChatCanvasRawFieldValue(remote, field));
    }
    draft.change = setPackChatCanvasFieldValue(draft.change, field, value);
    draft.fields.add(field);
    draft.error = "";
    void beforeCanvasEdit().catch((error: unknown) => {
      draft!.error = errorText(error);
      render();
    });
  }

  function packChatCanvasChangeError(key: string, change: PackChatCanvasChange): string {
    const nonEmpty = (value: string) => value.trim().length > 0;
    if (change.kind === "update-brief") {
      if (!/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u.test(change.version)) {
        return "Enter the version as MAJOR.MINOR.PATCH.";
      }
      if (!nonEmpty(change.intendedContents) || change.intendedContents.length > 4096) {
        return "Enter the intended contents.";
      }
      if (change.references.some((reference) => {
        try {
          const url = new URL(reference);
          return url.protocol !== "http:" && url.protocol !== "https:";
        } catch {
          return true;
        }
      })) return "Enter one HTTP or HTTPS reference URL per line.";
      return nonEmpty(change.sourceLabel) && change.sourceLabel.length <= 2048
        ? ""
        : "Enter the icon source.";
    }
    if (change.kind === "set-source-label") {
      return nonEmpty(change.sourceLabel) && change.sourceLabel.length <= 2048
        ? ""
        : "Enter an icon source label before choosing files.";
    }
    if (change.kind === "review-rights" || change.kind === "capture-rights") {
      if (!nonEmpty(change.licenseText) || change.licenseText.length > 1024 * 1024) {
        return "Enter the license terms.";
      }
      if (!change.restrictions.length || change.restrictions.length > 32 ||
          change.restrictions.some((item) => !nonEmpty(item) || item.length > 4096)) {
        return "Enter at least one permitted use or restriction, one item per line.";
      }
      return nonEmpty(change.attribution) && change.attribution.length <= 4096
        ? ""
        : "Enter the attribution.";
    }
    if (change.kind === "capture-setup") {
      const snapshot = current;
      const references = (options.getPackReferences?.() ?? [])
        .filter((item) => snapshot?.brief.sourceIds.includes(item.referenceId));
      if (!snapshot || !references.some((item) => item.referenceId === change.referenceId)) {
        return "Choose a saved reference in the Pack scope.";
      }
      if (!snapshot.brief.surfaces.some((item) => item.surfaceId === change.surfaceId)) {
        return "Choose an intended surface from the Pack brief.";
      }
      if (!snapshot.brief.requestedCompatibility.renderProfiles.some((item) =>
        item.profileId === change.profileId)) {
        return "Choose a render profile from the Pack brief.";
      }
      return nonEmpty(change.stateDescription) && change.stateDescription.length <= 4096
        ? ""
        : "Describe the page state to capture.";
    }
    return `Pack Canvas value ${key} is not valid.`;
  }

  function packChatCanvasSummary(key: string): string {
    if (key === "icon:brief") return "Update the saved icon Pack brief";
    if (key === "icon:source") return "Set the icon source label";
    if (key.startsWith("icon:rights:")) return "Set icon source rights";
    if (key === "capture:setup") return "Set reference capture details";
    return "Set capture rights details";
  }

  async function savePackChatCanvasDraftCore(key: string): Promise<boolean> {
    const draftKey = packChatCanvasDraftKey(key);
    const draft = draftKey ? packChatCanvasDrafts.get(draftKey) : null;
    if (!draft || !draft.fields.size) return true;
    try {
      await beforeCanvasEdit();
    } catch (error) {
      if (packChatCanvasDrafts.get(draftKey!) !== draft) return true;
      draft.error = errorText(error);
      render();
      return false;
    }
    if (packChatCanvasDrafts.get(draftKey!) !== draft) return true;
    if (draft.workspaceId !== packChatCanvasWorkspaceId(key)) {
      draft.error = "The Pack workspace changed. Keep or discard this Canvas edit before continuing.";
      render();
      return false;
    }
    const remote = latestAcceptedPackChatCanvasChange(key);
    const conflicts = packChatCanvasConflicts(draft, remote);
    if (conflicts.length) {
      draft.error = "";
      render();
      return false;
    }
    let change = structuredClone(remote ?? emptyPackChatCanvasChange(key));
    for (const field of draft.fields) {
      change = setPackChatCanvasFieldValue(
        change,
        field,
        packChatCanvasFieldValue(draft.change, field),
      );
    }
    const validationError = packChatCanvasChangeError(key, change);
    if (validationError) {
      draft.error = validationError;
      render();
      return false;
    }
    const icon = key.startsWith("icon:");
    const snapshot = icon ? iconSnapshot : current;
    if (!snapshot || !options.api.updatePackChatFromCanvas) return false;
    const token = icon ? iconOperation() : operation();
    busy = "Saving Pack Canvas values…";
    draft.error = "";
    setNotice("");
    render();
    try {
      const state = await options.api.updatePackChatFromCanvas({
        binding: icon
          ? iconWorkspaceBinding(snapshot as PackIconCollectionWorkspaceSnapshotV2)
          : packWorkspaceBinding(snapshot as PackWorkspaceSnapshotV1),
        summary: packChatCanvasSummary(key),
        change,
      });
      if (!(icon ? iconOperationIsCurrent(token) : operationIsCurrent(token))) return false;
      if (state.workspaceId !== draft.workspaceId) throw new Error("The Pack Chat workspace changed.");
      if (packChatCanvasDrafts.get(draftKey!) === draft) packChatCanvasDrafts.delete(draftKey!);
      options.onPackChatStateChange?.(state);
      setNotice("Pack task values updated in the Canvas.");
      return true;
    } catch (error) {
      draft.error = errorText(error);
      setNotice(draft.error, true);
      return false;
    } finally {
      if (icon ? iconOperationIsCurrent(token) : operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  function savePackChatCanvasDraft(key: string): Promise<boolean> {
    const draftKey = packChatCanvasDraftKey(key);
    if (!draftKey) return Promise.resolve(false);
    const existing = packChatCanvasSaves.get(draftKey);
    if (existing) return existing;
    let shared: Promise<boolean>;
    shared = savePackChatCanvasDraftCore(key).finally(() => {
      if (packChatCanvasSaves.get(draftKey) === shared) packChatCanvasSaves.delete(draftKey);
    });
    packChatCanvasSaves.set(draftKey, shared);
    return shared;
  }

  function appendPackChatCanvasField(
    host: HTMLElement,
    key: string,
    field: string,
    label: string,
    focusKey: string,
    multiline: boolean,
    remote: PackChatCanvasChange | null,
    empty: PackChatCanvasChange,
  ): void {
    const draft = getPackChatCanvasDraft(key);
    const change = remote ?? empty;
    const value = draft?.fields.has(field)
      ? packChatCanvasFieldValue(draft.change, field)
      : packChatCanvasFieldValue(change, field);
    host.append(canvasValue(
      label,
      value,
      focusKey,
      multiline,
      (next) => updatePackChatCanvasDraft(key, field, next),
      () => { void savePackChatCanvasDraft(key); },
    ));
  }

  function appendPackChatCanvasSelect(
    host: HTMLElement,
    key: string,
    field: string,
    label: string,
    focusKey: string,
    value: string,
    choices: Array<{ value: string; label: string }>,
  ): void {
    const item = node("div", undefined, "pack-canvas-item");
    item.append(node("span", label, "pack-canvas-label"));
    const group = node("div", undefined, "pack-segmented");
    group.dataset.packFocus = focusKey;
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", label);
    for (const choice of choices) {
      const button = node("button", choice.label);
      button.type = "button";
      button.className = "pack-segment";
      button.disabled = Boolean(busy);
      button.setAttribute("aria-pressed", String(choice.value === value));
      if (choice.value === value) button.classList.add("is-selected");
      button.addEventListener("click", () => {
        updatePackChatCanvasDraft(key, field, choice.value);
        void savePackChatCanvasDraft(key);
      });
      group.append(button);
    }
    item.append(group);
    host.append(item);
  }

  function appendPackChatCanvasConflicts(host: HTMLElement, key: string): void {
    const draftKey = packChatCanvasDraftKey(key);
    const draft = draftKey ? packChatCanvasDrafts.get(draftKey) : null;
    if (!draft) return;
    const remote = latestAcceptedPackChatCanvasChange(key);
    const conflicts = packChatCanvasConflicts(draft, remote);
    for (const field of conflicts) {
      const label = field === "sourceLabel" ? "Icon source"
        : field === "version" ? "Version"
          : field === "intendedContents" ? "Intended contents"
            : field === "references" ? "Reference URLs"
              : field === "licenseText" ? "License terms"
                : field === "restrictions" ? "Permitted uses and restrictions"
                  : field === "attribution" ? "Attribution"
                    : field === "referenceId" ? "Reference"
                      : field === "surfaceId" ? "Intended surface"
                        : field === "profileId" ? "Render profile"
                          : "Page state";
      const conflict = node("section", undefined, "pack-canvas-conflict");
      conflict.setAttribute("role", "alert");
      conflict.append(
        node("p", `Pack Chat changed ${label.toLowerCase()}.`),
        node("p", `Pack Chat: ${packChatCanvasFieldValue(remote ?? emptyPackChatCanvasChange(key), field)}`),
        node("p", `Canvas: ${packChatCanvasFieldValue(draft.change, field)}`),
        actionButton("Use Pack Chat value", () => {
          draft.fields.delete(field);
          draft.baseValues.delete(field);
          if (!draft.fields.size) packChatCanvasDrafts.delete(draftKey!);
          draft.error = "";
          render();
        }),
        actionButton("Keep Canvas value", () => {
          draft.baseValues.set(field, packChatCanvasRawFieldValue(remote, field));
          draft.error = "";
          void savePackChatCanvasDraft(key);
        }),
      );
      host.append(conflict);
    }
    if (draft.error) host.append(node("p", draft.error, "pack-notice-error"));
  }

  function operationIsCurrent(token: PackWorkspaceOperation): boolean {
    return mounted && isCurrentPackWorkspaceOperation(token, generation, current?.workspaceId ?? null);
  }

  function iconOperationIsCurrent(token: PackWorkspaceOperation): boolean {
    return mounted && isCurrentPackWorkspaceOperation(token, iconGeneration, iconSnapshot?.workspaceId ?? null);
  }

  function iconWorkspaceBinding(snapshot: PackIconCollectionWorkspaceSnapshotV2) {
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

  function installIconSnapshot(snapshot: PackIconCollectionWorkspaceSnapshotV2): void {
    const previousPackageHash = iconSnapshot?.candidate?.packageContentHash ?? null;
    if (iconSnapshot && iconSnapshot.workspaceId !== snapshot.workspaceId) {
      resetIconEphemeralState();
      iconGeneration += 1;
    }
    if (iconSnapshot && snapshot.revision < iconSnapshot.revision) return;
    if (iconSnapshot && (
      snapshot.revision !== iconSnapshot.revision ||
      snapshot.candidate?.contentHash !== iconSnapshot.candidate?.contentHash
    )) iconPreview = null;
    if (iconSnapshot && snapshot.revision === iconSnapshot.revision) {
      const currentTask = iconSnapshot.creationTask;
      const incomingTask = snapshot.creationTask;
      if (currentTask && incomingTask && currentTask.taskId === incomingTask.taskId &&
          incomingTask.sequence <= currentTask.sequence) return;
      if (currentTask && incomingTask && currentTask.taskId !== incomingTask.taskId &&
          !["completed", "stopped", "failed"].includes(currentTask.status) &&
          !(currentTask.status === "paused" && currentTask.pauseReason === "candidate-review")) return;
    }
    iconSnapshot = snapshot;
    createOpen = false;
    selectedKind = null;
    iconMode = true;
    if (!snapshot.assets.some((asset) => asset.assetId === iconPreview?.assetId) ||
        (iconPreview?.variant === "packaged" &&
          snapshot.candidate?.packageContentHash !== previousPackageHash)) {
      iconPreview = null;
    }
    if (iconInspectedAssetId &&
        !snapshot.assets.some((asset) => asset.assetId === iconInspectedAssetId)) {
      iconInspectedAssetId = null;
    }
    options.onWorkspaceChange?.(snapshot);
    const packageContentHash = snapshot.candidate?.packageContentHash ?? null;
    const packagedCandidate = Boolean(packageContentHash) &&
      packageContentHash !== previousPackageHash;
    const inspectedPackagedAsset = snapshot.assets.find((asset) =>
      asset.assetId === iconInspectedAssetId &&
      asset.selected &&
      asset.safety.status === "passing"
    );
    const packagedAsset = packagedCandidate
      ? inspectedPackagedAsset ?? (!iconInspectedAssetId
        ? snapshot.assets.find((asset) => asset.selected && asset.safety.status === "passing")
        : null)
      : null;
    if (packagedAsset) {
      iconInspectedAssetId ??= packagedAsset.assetId;
      iconPreviewVariant = "packaged";
      iconPreview = null;
      pendingPackagedPreview = {
        workspaceId: snapshot.workspaceId,
        packageHash: packageContentHash!,
        assetId: packagedAsset.assetId,
      };
      window.setTimeout(() => {
        if (iconSnapshot?.candidate?.packageContentHash === snapshot.candidate?.packageContentHash &&
            iconInspectedAssetId === packagedAsset.assetId && iconPreviewVariant === "packaged") {
          void previewIcon(packagedAsset.assetId, "packaged");
        }
      }, 0);
    }
  }

  function receiveIconSnapshot(snapshot: PackIconCollectionWorkspaceSnapshotV2): void {
    if (!mounted) return;
    if (iconSnapshot) {
      if (iconSnapshot.workspaceId !== snapshot.workspaceId) return;
    } else if (current || !options.getPackIntakeState?.()) {
      return;
    }
    installIconSnapshot(snapshot);
    render();
  }

  function setNotice(message: string, isError = false): void {
    notice = message;
    noticeIsError = isError;
  }

  function hasUnsavedWorkspaceChanges(): boolean {
    if (intakeCanvasDraft?.fields.size || briefCanvasDraft?.fields.size) return true;
    if (candidateCanvasDraft && candidateCanvasDraft.workspaceId === current?.workspaceId &&
        candidateCanvasDraft.files.size) return true;
    if (hasUnsavedPackChatCanvasDrafts()) return true;
    if (iconSnapshot) return false;
    if (!current) {
      const intake = options.getPackIntakeState?.();
      return Boolean(intake &&
        (intake.draft.trim() || intake.scope.productName || intake.scope.surfaces.length ||
          intake.scope.references.length || intake.scope.version || intake.scope.intendedContents ||
          intake.messages.length));
    }
    return candidateSaved === "unsaved";
  }

  function hasUnsavedPackChatCanvasDrafts(workspaceId = current?.workspaceId ?? iconSnapshot?.workspaceId): boolean {
    return Boolean(workspaceId && [...packChatCanvasDrafts.values()].some((draft) =>
      draft.workspaceId === workspaceId && draft.fields.size > 0));
  }

  function discardPackChatCanvasDrafts(workspaceId: string | null): void {
    if (!workspaceId) return;
    for (const [key, draft] of packChatCanvasDrafts) {
      if (draft.workspaceId !== workspaceId) continue;
      packChatCanvasDrafts.delete(key);
      packChatCanvasSaves.delete(key);
    }
  }

  function finishExitDecision(allow: boolean): void {
    closeConfirmation = false;
    const resolve = resolveExitDecision;
    resolveExitDecision = null;
    exitDecision = null;
    resolve?.(allow);
    render();
  }

  async function saveBeforeExit(): Promise<void> {
    if (busy) return;
    if (!await flushCanvasEdits()) return;
    if (busy) return;
    if (!iconMode) {
      const task = current?.creationTask;
      if (task && (task.status === "running" || task.status === "paused")) {
        await stopCreationTask();
        if (current?.creationTask?.status !== "stopped") return;
      }
    }
    const pendingIntake = options.getPackIntakeState?.();
    if (pendingIntake && (current || iconSnapshot)) {
      await retryPackIntakeMigration();
      if (!options.getPackIntakeState?.()) finishExitDecision(true);
      return;
    }
    const token = operation();
    const tokenGeneration = generation;
    busy = iconMode ? "Saving icon Pack changes…" : "Saving Pack changes…";
    setNotice("");
    render();
    if (iconMode && iconSnapshot) {
      busy = "";
      finishExitDecision(true);
      return;
    }
    try {
      if (!current) {
        const intake = options.getPackIntakeState?.();
        if (!intake || !options.onSavePackIntake) {
          throw new Error("The Pack intake is no longer available.");
        }
        await options.onSavePackIntake(intake.intakeId);
        if (!operationIsCurrent(token)) return;
        await options.onCancelPackIntake?.(intake.intakeId);
        createOpen = false;
        selectedKind = null;
        iconMode = false;
        draftsLoaded = false;
        void refreshDrafts();
        finishExitDecision(true);
        return;
      }
      const saved = current.candidate
        ? await options.api.savePackCandidate(packWorkspaceBinding(current))
        : await options.api.savePackBrief(packWorkspaceBinding(current));
      if (!operationIsCurrent(token)) return;
      if (saved.workspaceId !== current.workspaceId ||
          saved.workspaceRevision !== current.revision ||
          saved.candidateId !== (current.candidate?.candidateId ?? null) ||
          saved.candidateRevision !== (current.candidate?.revision ?? null) ||
          saved.candidateHash !== (current.candidate?.contentHash ?? null)) {
        throw new Error("The saved Pack revision changed. Review it before leaving.");
      }
      candidateSaved = "saved";
      finishExitDecision(true);
    } catch (error) {
      if (mounted && generation === tokenGeneration) setNotice(errorText(error), true);
    } finally {
      if (mounted && generation === tokenGeneration) {
        busy = "";
        render();
      }
    }
  }

  async function requestExitWorkspaceDecision(): Promise<boolean> {
    if (busy) return false;
    if (!current && !iconSnapshot && !hasUnsavedWorkspaceChanges()) return true;
    if (iconMode) {
      const task = iconSnapshot?.creationTask;
      if (task?.status === "running") {
        await stopIconCreationTask();
        if (iconSnapshot?.creationTask?.status !== "stopped") return false;
      }
      if (exitDecision) return exitDecision;
      closeConfirmation = true;
      exitDecision = new Promise((resolve) => { resolveExitDecision = resolve; });
      render();
      return exitDecision;
    }
    if (exitDecision) return exitDecision;
    closeConfirmation = true;
    exitDecision = new Promise((resolve) => { resolveExitDecision = resolve; });
    render();
    return exitDecision;
  }

  async function requestExitWorkspace(appExit = false): Promise<boolean> {
    const allowed = await requestExitWorkspaceDecision();
    if (allowed && appExit) await options.beforeCloseWorkspace?.(true);
    return allowed;
  }

  async function cancelCreate(): Promise<void> {
    if (!createOpen || busy) return;
    if (hasUnsavedWorkspaceChanges()) {
      if (!await requestExitWorkspace()) return;
      if (current) {
        await closeWorkspace(true);
        return;
      }
      if (iconSnapshot) {
        await closeIconWorkspace(true);
        return;
      }
    }
    const intake = options.getPackIntakeState?.();
    if (intake) {
      try {
        await options.onCancelPackIntake?.(intake.intakeId);
      } catch (error) {
        setNotice(errorText(error), true);
        render();
        return;
      }
    }
    createOpen = false;
    selectedKind = null;
    iconMode = false;
    setNotice("");
    render();
  }

  function initializeOperationWorkspace(
    snapshot: PackWorkspaceSnapshotV1,
    persisted: "unknown" | "unsaved" | "saved",
    tokenGeneration: number,
  ): void {
    if (!mounted || generation !== tokenGeneration) return;
    if (current && current.workspaceId !== snapshot.workspaceId) {
      setNotice("A different Pack workspace opened while this request was pending. The current workspace was kept.", true);
      return;
    }

    if (!current || snapshot.revision >= current.revision) installSnapshot(snapshot, persisted);
    createOpen = false;
    selectedKind = null;
    iconMode = false;
    const active = current ?? snapshot;
    candidateSaved = persisted === "saved" &&
      sameCandidate(snapshot.candidate, active.candidate) &&
      JSON.stringify(snapshot.brief) === JSON.stringify(active.brief)
      ? "saved"
      : persisted === "saved" ? "unsaved" : persisted;
    closeConfirmation = false;
    closedWorkspaceIds.delete(active.workspaceId);
    void refreshEvidence();
  }

  function installSnapshot(
    snapshot: PackWorkspaceSnapshotV1,
    persisted: "unknown" | "unsaved" | "saved" = "unknown",
  ): void {
    if (current && snapshot.workspaceId !== current.workspaceId) return;
    if (current && snapshot.revision < current.revision) return;
    if (current && snapshot.revision !== current.revision) {
      capturePreview?.bytes.fill(0);
      capturePreview = null;
      captureContentReviewed = false;
      sendDisclosure = null;
      sendApprovalChecked = false;
      disclosureHasUnsupportedEvidence = false;
      acceptancePreview = null;
    }

    if (!current) {
      candidateSaved = persisted;
    } else {
      if (
        snapshot.candidate?.candidateId !== current.candidate?.candidateId ||
        snapshot.candidate?.revision !== current.candidate?.revision ||
        snapshot.candidate?.contentHash !== current.candidate?.contentHash
      ) {
        candidateSaved = persisted === "saved" ? "saved" : "unsaved";
      }
    }
    const changedWorkspace = !current || current.workspaceId !== snapshot.workspaceId ||
      current.revision !== snapshot.revision;
    current = snapshot;
    if (changedWorkspace) options.onWorkspaceChange?.(snapshot);
    if (!snapshot.candidate?.output.components.some((component) => component.componentId === selectedComponentId)) {
      selectedComponentId = snapshot.candidate?.output.components[0]?.componentId ?? "";
    }
    if (!snapshot.candidate?.output.compatibility.renderProfiles.some((profile) => profile.profileId === selectedProfileId)) {
      selectedProfileId = snapshot.candidate?.output.compatibility.renderProfiles[0]?.profileId ?? "";
    }
    if (snapshot.preview.status === "ready" && snapshot.candidate &&
        snapshot.preview.binding.candidateId === snapshot.candidate.candidateId &&
        snapshot.preview.binding.candidateRevision === snapshot.candidate.revision &&
        snapshot.preview.binding.candidateHash === snapshot.candidate.contentHash) {
      const component = snapshot.candidate.output.components.find((item) => item.componentId === selectedComponentId);
      const profile = snapshot.candidate.output.compatibility.renderProfiles.find((item) => item.profileId === selectedProfileId);
      if (component && profile) {
        lastSuccessfulPreview = {
          candidateId: snapshot.candidate.candidateId,
          candidateRevision: snapshot.candidate.revision,
          candidateHash: snapshot.candidate.contentHash,
          componentName: component.name,
          profileName: `${profile.width} × ${profile.height} · ${profile.theme} · ${profile.uiScale}%`,
        };
      }
    } else if (snapshot.candidate && lastSuccessfulPreview &&
        (lastSuccessfulPreview.candidateId !== snapshot.candidate.candidateId ||
         lastSuccessfulPreview.candidateRevision !== snapshot.candidate.revision ||
         lastSuccessfulPreview.candidateHash !== snapshot.candidate.contentHash)) {
      lastSuccessfulPreview = null;
    }
    if (!options.getDemoTarget()?.cues.some((cue) => cue.id === selectedCueId)) {
      selectedCueId = options.getDemoTarget()?.cues[0]?.id ?? "";
    }
    allowInitialSnapshot = false;
  }

  function receiveSnapshot(snapshot: PackWorkspaceSnapshotV1): void {
    if (!mounted || closedWorkspaceIds.has(snapshot.workspaceId)) return;
    if (!current && !allowInitialSnapshot) return;
    if (!canReplacePackWorkspaceSnapshot(current, snapshot)) return;
    installSnapshot(snapshot);
    render();
  }

  async function refreshEvidence(): Promise<void> {
    if (!current || evidenceLoading) return;
    const token = operation();
    evidenceLoading = true;
    render();
    try {
      const items = await options.api.listPackEvidence();
      if (!operationIsCurrent(token)) return;
      evidenceItems = items;
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (operationIsCurrent(token)) {
        evidenceLoading = false;
        render();
      }
    }
  }

  async function captureReferenceEvidence(): Promise<void> {
    if (!await flushCanvasEdits()) return;
    if (!current || busy) return;
    const browserId = options.getPackBrowserId?.();
    const setupChange = latestAcceptedCaptureChange("capture-setup");
    const setup = setupChange?.kind === "capture-setup" ? setupChange : null;
    const reference = setup?.kind === "capture-setup"
      ? options.getPackReferences?.().find((item) => item.referenceId === setup.referenceId)
      : undefined;
    if (!browserId || setup?.kind !== "capture-setup" || !reference ||
        !current.brief.surfaces.some((surface) => surface.surfaceId === setup.surfaceId) ||
        !current.brief.requestedCompatibility.renderProfiles.some((profile) => profile.profileId === setup.profileId)) {
      setNotice("Set a saved reference, surface, render profile, and page state in the Canvas or Pack Chat.", true);
      render();
      return;
    }
    const token = operation();
    busy = "Capturing the selected reference…";
    setNotice("");
    render();
    try {
      const capture = await options.api.capturePackBrowserEvidence({
        schemaVersion: 1,
        binding: packWorkspaceBinding(current),
        browserId,
        referenceId: setup.referenceId,
        surfaceId: setup.surfaceId,
        profileId: setup.profileId,
        stateDescription: setup.stateDescription,
      });
      if (!operationIsCurrent(token)) {
        capture.bytes.fill(0);
        return;
      }
      capturePreview?.bytes.fill(0);
      capturePreview = capture;
      captureRedactions = [];
      captureRedactionMode = false;
      captureContentReviewed = false;
      setNotice("Review the captured page and confirm that it needs no redaction.");
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function discardBrowserCapture(): Promise<void> {
    if (!current || !capturePreview || busy) return;
    const capture = capturePreview;
    const token = operation();
    capture.bytes.fill(0);
    capturePreview = null;
    captureRedactions = [];
    captureRedactionMode = false;
    captureContentReviewed = false;
    busy = "Discarding capture…";
    setNotice("");
    render();
    try {
      await options.api.discardPackBrowserCapture({
        binding: packWorkspaceBinding(current),
        captureId: capture.captureId,
      });
      if (operationIsCurrent(token)) setNotice("Capture discarded.");
    } catch (error) {
      if (operationIsCurrent(token)) {
        setNotice(`Capture removed from this view, but pending data could not be cleared: ${errorText(error)}`, true);
      }
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function openReferenceForCapture(): Promise<void> {
    if (!await flushCanvasEdits()) return;
    const setupChange = latestAcceptedCaptureChange("capture-setup");
    const setup = setupChange?.kind === "capture-setup" ? setupChange : null;
    if (busy || setup?.kind !== "capture-setup" || !options.openReference) return;
    busy = "Opening the selected reference…";
    setNotice("");
    render();
    try {
      await options.openReference(setup.referenceId);
      setNotice("Reference is open. Capture the page when it is ready.");
    } catch (error) {
      setNotice(errorText(error), true);
    } finally {
      busy = "";
      render();
    }
  }

  async function makeRedactedCapture(): Promise<Uint8Array> {
    if (!capturePreview) throw new Error("The capture is no longer available.");
    if (!captureRedactions.every((mask) =>
      validCaptureMask(mask, capturePreview!.width, capturePreview!.height))) {
      throw new Error("Every redaction must fit within the captured image.");
    }
    const image = new Image();
    image.src = `data:image/png;base64,${bytesToBase64(capturePreview.bytes)}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = capturePreview.width;
    canvas.height = capturePreview.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image redaction is unavailable.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    context.fillStyle = "#000";
    for (const mask of captureRedactions) {
      context.fillRect(mask.x, mask.y, mask.width, mask.height);
    }
    return canvasToPngBytes(canvas);
  }

  async function recordCaptureRights(): Promise<void> {
    if (!await flushCanvasEdits()) return;
    if (!current || !capturePreview || busy) return;
    const rights = latestAcceptedCaptureChange("capture-rights");
    if (rights?.kind !== "capture-rights") {
      setNotice("Enter the capture rights in the Canvas or Pack Chat, then accept the change.", true);
      render();
      return;
    }
    if (!captureContentReviewed) {
      setNotice("Review the capture and confirm that private details are hidden.", true);
      render();
      return;
    }
    const token = operation();
    busy = "Recording reviewed capture rights…";
    setNotice("");
    render();
    let redactedBytes: Uint8Array | undefined;
    try {
      if (captureRedactions.length > 0) redactedBytes = await makeRedactedCapture();
      if (!operationIsCurrent(token)) return;
      const item = await options.api.reviewPackBrowserEvidenceRights({
        schemaVersion: 1,
        binding: packWorkspaceBinding(current),
        captureId: capturePreview.captureId,
        sha256: capturePreview.sha256,
        contentReviewed: true,
        redaction: redactedBytes ? "reviewed" : "not-required",
        ...(redactedBytes ? { redactedBytes } : {}),
        rights: {
          licenseText: rights.licenseText,
          restrictions: rights.restrictions,
          attribution: rights.attribution,
          allowModelContext: captureAllowModelContext,
        },
      });
      if (!operationIsCurrent(token)) return;
      capturePreview.bytes.fill(0);
      capturePreview = null;
      captureRedactions = [];
      captureRedactionMode = false;
      captureContentReviewed = false;
      evidenceItems = await options.api.listPackEvidence();
      if (!operationIsCurrent(token)) return;
      setNotice(`Evidence added for ${item.receipt.locator.kind === "public-url" ? item.receipt.locator.value : "the selected reference"}. Select it below when ready.`);
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      redactedBytes?.fill(0);
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function refreshDrafts(): Promise<void> {
    if (draftsLoading) return;
    const token = operation();
    draftsLoading = true;
    draftsError = "";
    render();
    try {
      const drafts = await options.api.listPackWorkspaces();
      if (!operationIsCurrent(token)) return;
      savedDrafts = drafts;
      draftsLoaded = true;
    } catch (error) {
      if (operationIsCurrent(token)) {
        draftsError = errorText(error);
        draftsLoaded = true;
      }
    } finally {
      if (operationIsCurrent(token)) {
        draftsLoading = false;
        render();
      }
    }
  }

  async function refreshIconDrafts(): Promise<void> {
    if (iconDraftsLoading) return;
    iconDraftsLoading = true;
    iconDraftsError = "";
    render();
    try {
      iconDrafts = await options.api.listPackIconCollectionDrafts();
    } catch (error) {
      iconDraftsError = errorText(error);
    } finally {
      iconDraftsLoading = false;
      render();
    }
  }

  async function loadIconCollection(workspaceId: string): Promise<void> {
    if (current || iconSnapshot || busy) return;
    const token = ++iconGeneration;
    busy = "Opening the saved icon Pack draft…";
    setNotice("");
    render();
    try {
      const snapshot = await options.api.loadPackIconCollection(workspaceId);
      if (!mounted || iconGeneration !== token) return;
      if (!snapshot) throw new Error("This icon Pack draft is no longer available. Refresh the draft list.");
      installIconSnapshot(snapshot);
      setNotice("Icon Pack draft opened.");
    } catch (error) {
      if (mounted && iconGeneration === token) setNotice(errorText(error), true);
    } finally {
      if (mounted && iconGeneration === token) {
        busy = "";
        render();
      }
    }
  }

  async function addIconFiles(): Promise<void> {
    if (!await flushCanvasEdits()) return;
    const sourceChange = currentIconSourceChange();
    if (!iconSnapshot || busy || sourceChange?.kind !== "set-source-label") {
      setNotice("Set the source in the Canvas or Pack Chat and accept the change before choosing files.", true);
      render();
      return;
    }
    const previous = iconSnapshot;
    const token = iconOperation();
    busy = "Checking and saving the selected icon files…";
    setNotice("");
    render();
    try {
      const updated = await options.api.addPackIconFiles({
        binding: iconWorkspaceBinding(iconSnapshot),
        sourceLabel: sourceChange.sourceLabel,
      });
      if (!iconOperationIsCurrent(token)) return;
      if (updated.revision === previous.revision && updated.assets.length === previous.assets.length) {
        setNotice("No files selected. The draft is unchanged.");
        return;
      }
      installIconSnapshot(updated);
      iconPreview = null;
      setNotice("Original icon files saved to this draft.");
      void refreshIconDrafts();
    } catch (error) {
      if (iconOperationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (iconOperationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function selectIconAssets(assetId: string, selected: boolean): Promise<void> {
    if (!iconSnapshot || busy) return;
    const assetIds = new Set(iconSnapshot.assets.filter((asset) => asset.selected).map((asset) => asset.assetId));
    if (selected) assetIds.add(assetId);
    else assetIds.delete(assetId);
    const token = iconOperation();
    busy = "Saving icon selection…";
    setNotice("");
    render();
    try {
      const updated = await options.api.selectPackIconAssets({
        binding: iconWorkspaceBinding(iconSnapshot),
        assetIds: [...assetIds],
      });
      if (!iconOperationIsCurrent(token)) return;
      installIconSnapshot(updated);
      iconPreview = null;
      setNotice("Icon selection saved.");
    } catch (error) {
      if (iconOperationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (iconOperationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function selectIconAssetIds(assetIds: string[], selected: boolean): Promise<void> {
    if (!iconSnapshot || busy) return;
    const token = iconOperation();
    busy = selected ? "Saving icon selection…" : "Clearing icon selection…";
    setNotice("");
    render();
    try {
      const updated = await options.api.selectPackIconAssets({
        binding: iconWorkspaceBinding(iconSnapshot),
        assetIds: selected ? assetIds : [],
      });
      if (!iconOperationIsCurrent(token)) return;
      installIconSnapshot(updated);
      iconPreview = null;
      setNotice(selected ? `Selected ${assetIds.length} icons.` : "Cleared icon selection.");
    } catch (error) {
      if (iconOperationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (iconOperationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function selectAllIconAssets(selected: boolean): Promise<void> {
    if (!iconSnapshot) return;
    await selectIconAssetIds(iconSnapshot.assets.map((asset) => asset.assetId), selected);
  }

  async function reviewIconRights(assetId: string): Promise<void> {
    if (!await flushCanvasEdits()) return;
    if (!iconSnapshot || busy) return;
    const rightsChange = latestAcceptedIconChange("review-rights", assetId);
    if (rightsChange?.kind !== "review-rights") {
      setNotice("Enter the source rights in the Canvas or Pack Chat, then accept the change.", true);
      render();
      return;
    }

    if (!iconContentReviewed || !iconAllowPackAsset) {
      setNotice("Review the source content and confirm Pack use before recording rights.", true);
      render();
      return;
    }
    const token = iconOperation();
    busy = "Saving source rights review…";
    setNotice("");
    render();
    try {
      const updated = await options.api.reviewPackIconRights({
        binding: iconWorkspaceBinding(iconSnapshot),
        assetId,
        contentReviewed: true,
        licenseText: rightsChange.licenseText,
        restrictions: rightsChange.restrictions,
        attribution: rightsChange.attribution,
        allowPackAsset: true,
      });
      if (!iconOperationIsCurrent(token)) return;
      installIconSnapshot(updated);
      iconContentReviewed = false;
      iconAllowPackAsset = false;
      setNotice("Source review and rights saved for this icon.");
    } catch (error) {
      if (iconOperationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (iconOperationIsCurrent(token)) {
        busy = "";
        render();
      }
    }

  }

  async function reviewIconRightsGroup(
    assetIds: string[],
    sourceRights: {
      licenseText: string;
      restrictions: string[];
      attribution: string;
    },
  ): Promise<void> {
    if (!await flushCanvasEdits()) return;
    if (!iconSnapshot || busy || !assetIds.length || !iconContentReviewed || !iconAllowPackAsset) return;
    const selectedSources = new Set(
      iconSnapshot.assets.filter((asset) => assetIds.includes(asset.assetId)).map((asset) => asset.sourceId),
    );
    if (selectedSources.size > 1) {
      setNotice("Review rights for one source at a time.", true);
      render();
      return;
    }
    const token = iconOperation();
    busy = "Saving source rights review…";
    setNotice("");
    render();
    try {
      const values = {
        contentReviewed: true as const,
        licenseText: sourceRights.licenseText,
        restrictions: sourceRights.restrictions,
        attribution: sourceRights.attribution,
        allowPackAsset: true as const,
      };
      const updated = assetIds.length === 1
        ? await options.api.reviewPackIconRights({
          binding: iconWorkspaceBinding(iconSnapshot),
          assetId: assetIds[0]!,
          ...values,
        })
        : await options.api.reviewPackIconRightsGroup({
          binding: iconWorkspaceBinding(iconSnapshot),
          assetIds,
          ...values,
        });
      if (!iconOperationIsCurrent(token)) return;
      installIconSnapshot(updated);
      iconContentReviewed = false;
      iconAllowPackAsset = false;
      iconRightsSheetAssetIds = [];
      setNotice(`Source rights saved for ${assetIds.length} icon${assetIds.length === 1 ? "" : "s"}.`);
    } catch (error) {
      if (iconOperationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (iconOperationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function startIconCreationTask(): Promise<void> {
    if (!iconSnapshot || busy) return;
    const token = iconOperation();
    busy = "Starting icon Pack checks…";
    setNotice("");
    render();
    try {
      const updated = await options.api.startPackIconCreationTask({
        binding: iconWorkspaceBinding(iconSnapshot),
      });
      if (!iconOperationIsCurrent(token)) return;
      installIconSnapshot(updated);
    } catch (error) {
      if (iconOperationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (iconOperationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function stopIconCreationTask(): Promise<void> {
    if (!iconSnapshot?.creationTask) return;
    const task = iconSnapshot.creationTask;
    const token = iconOperation();
    busy = "Stopping icon Pack checks…";
    setNotice("");
    render();
    try {
      const updated = await options.api.stopPackIconCreationTask(
        iconWorkspaceBinding(iconSnapshot),
        task.taskId,
      );
      if (!iconOperationIsCurrent(token)) return;
      installIconSnapshot(updated);
      setNotice("Icon Pack checks stopped. Your saved draft is unchanged.");
    } catch (error) {
      if (iconOperationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (iconOperationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  let iconPreviewQueueActive = 0;
  const iconPreviewQueue: Array<() => Promise<void>> = [];
  function runIconPreviewQueue(): void {
    while (iconPreviewQueueActive < 8 && iconPreviewQueue.length) {
      const task = iconPreviewQueue.shift()!;
      iconPreviewQueueActive++;
      void task().finally(() => {
        iconPreviewQueueActive--;
        runIconPreviewQueue();
      });
    }
  }

  function thumbnailKey(
    snapshot: PackIconCollectionWorkspaceSnapshotV2,
    asset: PackIconCollectionWorkspaceSnapshotV2["assets"][number],
  ): string {
    return `${snapshot.workspaceId}:${asset.assetId}:${asset.receipt.sha256}:${snapshot.candidate?.packageContentHash ?? ""}`;
  }

  function loadIconThumbnail(
    snapshot: PackIconCollectionWorkspaceSnapshotV2,
    asset: PackIconCollectionWorkspaceSnapshotV2["assets"][number],
    image: HTMLImageElement,
  ): void {
    const key = thumbnailKey(snapshot, asset);
    const cached = iconThumbnailUrls.get(key);
    if (cached) {
      iconThumbnailUrls.delete(key);
      iconThumbnailUrls.set(key, cached);
      image.src = cached;
      return;
    }
    const pending = iconThumbnailRequests.get(key);
    if (pending) {
      void pending.then((url) => {
        if (iconTileNodes.get(asset.assetId)?.contains(image)) image.src = url;
      }).catch(() => undefined);
      return;
    }
    if (!asset.selected || asset.safety.status !== "passing") return;
    const generation = iconThumbnailGeneration;
    const request = new Promise<string>((resolve, reject) => {
      iconPreviewQueue.push(async () => {
        try {
          if (!iconSnapshot || iconSnapshot.workspaceId !== snapshot.workspaceId ||
              generation !== iconThumbnailGeneration) {
            throw new Error("The icon Pack workspace changed.");
          }
          const handle = await options.api.previewPackIcon({
            binding: iconWorkspaceBinding(iconSnapshot),
            assetId: asset.assetId,
            variant: "original",
          });
          if (!iconSnapshot || iconSnapshot.workspaceId !== snapshot.workspaceId ||
              generation !== iconThumbnailGeneration) {
            throw new Error("The icon Pack workspace changed.");
          }
          const result = await options.api.readPackIconPreview({
            binding: iconWorkspaceBinding(iconSnapshot),
            handleId: handle.handleId,
          });
          const url = `data:${result.mime};base64,${bytesToBase64(result.bytes)}`;
          if (!iconSnapshot || iconSnapshot.workspaceId !== snapshot.workspaceId ||
              generation !== iconThumbnailGeneration) throw new Error("The icon Pack workspace changed.");
          const evicted = [...iconThumbnailUrls.entries()]
            .find(([candidate]) => !iconVisibleThumbnailKeys.has(candidate))?.[0];
          const revoked = evicted && iconThumbnailUrls.size >= iconThumbnailLimit
            ? iconThumbnailUrls.get(evicted)
            : null;
          setBoundedLruEntry(
            iconThumbnailUrls,
            key,
            url,
            iconThumbnailLimit,
            (candidate) => iconVisibleThumbnailKeys.has(candidate),
          );
          if (evicted && revoked && !iconThumbnailUrls.has(evicted)) {
            if (revoked.startsWith("blob:")) URL.revokeObjectURL(revoked);
          }
          resolve(url);
        } catch (error) {
          reject(error);
        }
      });
      runIconPreviewQueue();
    });
    iconThumbnailRequests.set(key, request);
    void request.then((url) => {
      if (generation === iconThumbnailGeneration &&
          iconTileNodes.get(asset.assetId)?.contains(image)) image.src = url;
      iconThumbnailRequests.delete(key);
    }).catch(() => iconThumbnailRequests.delete(key));
  }

  function requestIconThumbnail(
    snapshot: PackIconCollectionWorkspaceSnapshotV2,
    asset: PackIconCollectionWorkspaceSnapshotV2["assets"][number],
    image: HTMLImageElement,
  ): void {
    const key = thumbnailKey(snapshot, asset);
    image.dataset.thumbnailKey = key;
    iconThumbnailTargets.set(image, { snapshot, asset });
    if (typeof IntersectionObserver !== "function") {
      loadIconThumbnail(snapshot, asset, image);
      return;
    }
    if (!iconThumbnailObserver) {
      iconThumbnailObserver = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const target = entry.target as HTMLImageElement;
          const key = target.dataset.thumbnailKey;
          if (entry.isIntersecting) {
            if (key) iconVisibleThumbnailKeys.add(key);
          } else if (key) {
            iconVisibleThumbnailKeys.delete(key);
            continue;
          }
          if (!entry.isIntersecting) continue;
          const pending = iconThumbnailTargets.get(target);
          if (pending) loadIconThumbnail(pending.snapshot, pending.asset, target);
          iconThumbnailObserver?.unobserve(target);
        }
      }, { rootMargin: "160px" });
    }
    iconThumbnailObserver.observe(image);
  }

  async function previewIcon(assetId: string, variant: "original" | "packaged"): Promise<void> {
    if (!iconSnapshot || busy) return;
    const asset = iconSnapshot.assets.find((item) => item.assetId === assetId);
    if (!asset || !asset.selected || asset.safety.status !== "passing") {
      setNotice("Select a safe icon before opening its preview.", true);
      render();
      return;
    }
    if (variant === "packaged" && !iconSnapshot.candidate?.packageContentHash) {
      setNotice("Build the icon Pack before opening a packaged preview.", true);
      render();
      return;
    }
    const token = iconOperation();
    iconInspectedAssetId = assetId;
    iconPreviewVariant = variant;
    busy = "Preparing the inert icon preview…";
    setNotice("");
    render();
    try {
      const binding = iconWorkspaceBinding(iconSnapshot);
      const handle = await options.api.previewPackIcon({ binding, assetId, variant });
      const result = await options.api.readPackIconPreview({ binding, handleId: handle.handleId });
      if (!iconOperationIsCurrent(token)) return;
      if (iconSnapshot?.workspaceId !== binding.workspaceId ||
          iconInspectedAssetId !== assetId || iconPreviewVariant !== variant) return;
      iconPreview = {
        assetId,
        variant,
        dataUrl: `data:${result.mime};base64,${bytesToBase64(result.bytes)}`,
      };
      setNotice("Safe preview ready.");
      if (pendingPackagedPreview?.assetId === assetId &&
          pendingPackagedPreview.packageHash === iconSnapshot.candidate?.packageContentHash) {
        pendingPackagedPreview = null;
      }
    } catch (error) {
      if (iconOperationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (iconOperationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function acceptIconCollection(): Promise<void> {
    const snapshot = iconSnapshot;
    const candidate = snapshot?.candidate;
    const packageContentHash = candidate?.packageContentHash;
    if (!snapshot || !candidate || candidate.status !== "validated-candidate" ||
        !packageContentHash || busy) return;
    const token = iconOperation();
    busy = "Accepting this exact icon Pack version…";
    setNotice("");
    render();
    try {
      const record = await options.api.acceptPackIconCollection({
        binding: iconWorkspaceBinding(snapshot),
        packageContentHash,
      });
      if (!iconOperationIsCurrent(token)) return;
      if (record.contentHash !== packageContentHash) {
        throw new Error("The accepted icon Pack hash does not match the reviewed version.");
      }
      setNotice("Icon Pack version accepted into the library.");
      void refreshAcceptedLibrary();
    } catch (error) {
      if (iconOperationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (iconOperationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function selectEvidence(evidenceId: string, selected: boolean): Promise<void> {
    if (!current || busy) return;
    const token = operation();
    const evidenceIds = new Set(current.selectedEvidence.map((item) => item.evidenceId));
    if (selected) evidenceIds.add(evidenceId);
    else evidenceIds.delete(evidenceId);
    busy = "Updating Pack evidence selection…";
    sendDisclosure = null;
    sendApprovalChecked = false;
    setNotice("");
    render();
    try {
      const updated = await options.api.selectPackEvidence(packWorkspaceBinding(current), [...evidenceIds]);
      if (!operationIsCurrent(token)) return;
      installSnapshot(updated);
      await refreshEvidence();
      setNotice("Pack evidence selection saved.");
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  function installTask(task: PackCreationTaskV1): void {
    if (!current || task.binding.workspaceId !== current.workspaceId) return;
    receiveSnapshot({ ...current, creationTask: task });
  }

  async function startCreationTask(): Promise<void> {
    if (!current || busy || current.candidate || !selectedModelId) return;
    if (!await flushCanvasEdits() || !current || busy || current.candidate) return;
    const token = operation();
    busy = "Preparing the Pack creation task…";
    sendDisclosure = null;
    sendApprovalChecked = false;
    disclosureHasUnsupportedEvidence = false;
    setNotice("");
    render();
    try {
      const result = await options.api.startPackCreationTask(
        packWorkspaceBinding(current),
        selectedModelId,
      );
      if (!operationIsCurrent(token)) return;
      sendDisclosure = result.disclosure;
      sendApprovalChecked = false;
      disclosureHasUnsupportedEvidence = result.disclosure?.evidence.some((item) => {
        if (!disclosureEvidenceCanBeReviewed(item)) return true;
        if (item.mimeType.startsWith("text/") || item.mimeType === "application/json") {
          try { decodeDisclosureText(item.contentBase64); } catch { return true; }
        }
        return false;
      }) ?? false;
      installTask(result.task);
      setNotice(result.task.message, result.task.status === "failed");
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function continueCreationTask(): Promise<void> {
    if (!current || busy) return;
    const task = current.creationTask;
    if (!task || task.status !== "paused") return;
    const sendReview = task.pauseReason === "send-review";
    if (sendReview && (!sendDisclosure || !sendApprovalChecked ||
        !sendDisclosure.canSend || disclosureHasUnsupportedEvidence ||
        !sameBinding(sendDisclosure.binding, packWorkspaceBinding(current)) ||
        sendDisclosure.modelId !== selectedModelId)) {
      setNotice("Review the current request and evidence before Send.", true);
      render();
      return;
    }
    const token = operation();
    busy = sendReview ? "Sending the reviewed Pack request…" : "Continuing Pack creation…";
    setNotice("");
    render();
    try {
      const result = await options.api.continuePackCreationTask(
        packWorkspaceBinding(current),
        task.taskId,
        sendReview ? sendDisclosure!.approval : null,
        ["evidence", "author-input", "capability"].includes(task.pauseReason ?? "")
          ? selectedModelId || null
          : null,
      );
      if (!operationIsCurrent(token)) return;
      installTask(result.task);
      if (result.disclosure) {
        sendDisclosure = result.disclosure;
        sendApprovalChecked = false;
        disclosureHasUnsupportedEvidence = result.disclosure.evidence.some((item) => {
          if (!disclosureEvidenceCanBeReviewed(item)) return true;
          if (item.mimeType.startsWith("text/") || item.mimeType === "application/json") {
            try { decodeDisclosureText(item.contentBase64); } catch { return true; }
          }
          return false;
        });
      }
      if (sendReview) {
        sendDisclosure = null;
        sendApprovalChecked = false;
      }
      setNotice(result.task.message, result.task.status === "failed");
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function stopCreationTask(): Promise<void> {
    if (!current) return;
    const task = current.creationTask;
    if (!task || !["running", "paused"].includes(task.status) ||
        stoppingCreationTaskId === task.taskId) return;
    stoppingCreationTaskId = task.taskId;
    const token = operation();
    busy = "Stopping Pack creation…";
    setNotice("");
    render();
    try {
      const stopped = await options.api.stopPackCreationTask(packWorkspaceBinding(current), task.taskId);
      if (!operationIsCurrent(token)) return;
      installTask(stopped);
      setNotice(stopped.message);
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (stoppingCreationTaskId === task.taskId) stoppingCreationTaskId = null;
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function reviewLibraryAcceptance(): Promise<void> {
    if (!current?.candidate || busy) return;
    const token = operation();
    busy = "Checking Pack acceptance requirements…";
    acceptancePreview = null;
    setNotice("");
    render();
    try {
      const preview = await options.api.getPackLibraryAcceptanceData(packWorkspaceBinding(current));
      if (!operationIsCurrent(token)) return;
      if (!sameBinding(preview.binding, packWorkspaceBinding(current))) {
        setNotice("The Pack changed while checking acceptance. Refresh and review it again.", true);
        return;
      }
      acceptancePreview = preview;
      if (!preview.canAccept) setNotice(preview.blockers.join(" "), true);
      else setNotice("The exact Pack version is ready for author acceptance.");
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function acceptPack(): Promise<void> {
    if (!current?.candidate || !acceptancePreview?.canAccept ||
        !acceptancePreview.packageContentHash || busy) return;
    const token = operation();
    const expectedBinding = packWorkspaceBinding(current);
    const expectedHash = acceptancePreview.packageContentHash;
    const expectedCandidate = acceptancePreview.candidate;
    const expectedName = current.candidate.output.identity.name;
    busy = "Accepting the exact Pack version…";
    setNotice("");
    render();
    try {
      if (!expectedCandidate ||
          expectedCandidate.candidateId !== current.candidate.candidateId ||
          expectedCandidate.revision !== current.candidate.revision ||
          expectedCandidate.contentHash !== current.candidate.contentHash ||
          !sameBinding(acceptancePreview.binding, expectedBinding)) {
        throw new Error("The Pack changed before acceptance. Review the current candidate again.");
      }
      const record = await options.api.acceptPackLibrary(expectedBinding, expectedHash);
      if (!operationIsCurrent(token)) return;
      if (record.packId !== current.candidate.output.identity.packId ||
          record.version !== current.candidate.output.identity.version ||
          record.contentHash !== expectedHash ||
          record.acceptance.contentHash !== expectedHash) {
        throw new Error("The library returned a different Pack identity or content hash.");
      }
      acceptedPack = record;
      acceptedCandidate = expectedCandidate;
      acceptancePreview = null;
      setNotice(`Accepted ${expectedName}, version ${record.version}.`);
      void refreshAcceptedLibrary();
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function addAcceptedPackToDemo(): Promise<void> {
    if (!current?.candidate || !acceptedPack || busy) return;
    const component = current.candidate.output.components.find((item) => item.componentId === selectedComponentId);
    if (!component) {
      setNotice("Choose a Pack component.", true);
      render();
      return;
    }
    if (!acceptedCandidate ||
        acceptedCandidate.candidateId !== current.candidate.candidateId ||
        acceptedCandidate.revision !== current.candidate.revision ||
        acceptedCandidate.contentHash !== current.candidate.contentHash ||
        acceptedPack.packId !== current.candidate.output.identity.packId ||
        acceptedPack.version !== current.candidate.output.identity.version) {
      setNotice("The accepted Pack does not match the current candidate. Reopen or accept the matching candidate.", true);
      render();
      return;
    }
    await savePackReferenceToDemo({
      packId: acceptedPack.packId,
      packVersion: acceptedPack.version,
      componentId: component.componentId,
    });
  }

  async function savePackReferenceToDemo(componentRef: PackComponentRef): Promise<void> {
    if (busy) return;
    const target = options.getDemoTarget();
    const cue = target?.cues.find((item) => item.id === selectedCueId);
    if (!target || !target.canSave) {
      setNotice(target?.blockedReason ?? "Open a saved Demo and edition before adding a Pack component.", true);
      render();
      return;
    }
    if (!cue) {
      setNotice("Choose a Demo cue.", true);
      render();
      return;
    }
    if (cue.componentRef) {
      setNotice("This cue already has a Pack component. Choose a cue without a Pack component.", true);
      render();
      return;
    }
    const token = operation();
    busy = "Saving the Pack reference to the Demo…";
    setNotice("");
    render();
    try {
      await options.addPackToDemo(
        target.projectId,
        target.editionId,
        cue.id,
        componentRef,
        target.projectVersion,
      );
      if (!operationIsCurrent(token)) return;
      setNotice(`Saved the Pack component to ${target.projectName}.`);
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function refreshAcceptedLibrary(): Promise<void> {
    const token = ++acceptedLibraryGeneration;
    acceptedLibraryLoading = true;
    acceptedPackLoadingId = null;
    acceptedPackError = "";
    render();
    try {
      const records = await options.api.listAcceptedPacks();
      if (!mounted || token !== acceptedLibraryGeneration) return;
      acceptedPackRecords = records;
      if (acceptedPackDetails && !records.some((record) =>
        record.packId === acceptedPackDetails!.record.packId &&
        record.version === acceptedPackDetails!.record.version &&
        record.contentHash === acceptedPackDetails!.record.contentHash)) {
        acceptedPackDetails = null;
      }
      acceptedLibraryLoading = false;
      render();
      const summaries = await Promise.all(records.map(async (record) => {
        const key = `${record.packId}@${record.version}:${record.contentHash}`;
        const cached = acceptedPackSummaries.get(key);
        if (cached) return [key, cached] as const;
        try {
          const pack = await options.api.loadAcceptedPack(record.packId, record.version);
          if (pack && pack.record.packId === record.packId &&
              pack.record.version === record.version &&
              pack.record.contentHash === record.contentHash) {
            return [key, { name: pack.name, kind: "Component Pack" }] as const;
          }
          return [key, { name: "Accepted icon collection", kind: "Icon collection" }] as const;
        } catch {
          return [key, { name: "Accepted Pack", kind: "Pack" }] as const;
        }
      }));
      if (!mounted || token !== acceptedLibraryGeneration) return;
      acceptedPackSummaries = new Map(summaries);
    } catch (error) {
      if (!mounted || token !== acceptedLibraryGeneration) return;
      acceptedPackError = errorText(error);
    } finally {
      if (mounted && token === acceptedLibraryGeneration) {
        acceptedLibraryLoading = false;
        render();
      }
    }
  }

  async function openAcceptedPack(record: PackLibraryRecordV1): Promise<void> {
    const token = ++acceptedLibraryGeneration;
    acceptedPackLoadingId = `${record.packId}@${record.version}`;
    acceptedPackError = "";
    acceptedPackDetails = null;
    acceptedIconPackDetails = null;
    render();
    try {
      let loadedComponent: AcceptedPackBrowserItemV1 | null = null;
      let componentError: unknown = null;
      try {
        loadedComponent = await options.api.loadAcceptedPack(record.packId, record.version);
      } catch (error) {
        componentError = error;
      }
      if (!mounted || token !== acceptedLibraryGeneration) return;
      if (loadedComponent) {
        if (loadedComponent.record.packId !== record.packId ||
            loadedComponent.record.version !== record.version ||
            loadedComponent.record.contentHash !== record.contentHash) {
          throw new Error("The accepted Pack changed while it was being opened. Refresh the library and try again.");
        }
        acceptedPackDetails = loadedComponent;
        acceptedLibraryComponentId = loadedComponent.components[0]?.componentId ?? "";
      } else {
        const iconPack = await options.api.loadAcceptedPackIconCollection(record.packId, record.version);
        if (!mounted || token !== acceptedLibraryGeneration) return;
        if (!iconPack) {
          if (componentError instanceof Error) throw componentError;
          throw new Error(`Accepted Pack version ${record.version} was not found. Refresh the library and try again.`);
        }
        if (iconPack.record.packId !== record.packId ||
            iconPack.record.version !== record.version ||
            iconPack.record.contentHash !== record.contentHash ||
            iconPack.manifest.kind !== "icon-collection") {
          throw new Error("The accepted icon Pack changed while it was being opened. Refresh the library and try again.");
        }
        acceptedIconPackDetails = iconPack;
      }
    } catch (error) {
      if (!mounted || token !== acceptedLibraryGeneration) return;
      acceptedPackError = errorText(error);
    } finally {
      if (mounted && token === acceptedLibraryGeneration) {
        acceptedPackLoadingId = null;
        render();
      }
    }
  }

  async function addReopenedPackToDemo(componentId: string): Promise<void> {
    const pack = acceptedPackDetails;
    if (!pack || busy) return;
    const listed = acceptedPackRecords.find((record) =>
      record.packId === pack.record.packId &&
      record.version === pack.record.version &&
      record.contentHash === pack.record.contentHash);
    if (!listed) {
      setNotice("Refresh the accepted Pack library before using this version.", true);
      render();
      return;
    }
    if (!pack.components.some((component) => component.componentId === componentId)) {
      setNotice("The selected component is not part of this accepted Pack.", true);
      render();
      return;
    }
    await savePackReferenceToDemo({
      packId: pack.record.packId,
      packVersion: pack.record.version,
      componentId,
    });
  }

  function currentDemoReferences(componentRef: PackComponentRef): boolean {
    const target = options.getDemoTarget();
    const cue = target?.cues.find((item) => item.id === selectedCueId);
    return target?.canSave === true &&
      samePackComponentRef(cue?.componentRef ?? null, componentRef);
  }

  async function openComponentPreview(): Promise<void> {
    if (!current?.candidate || !selectedComponentId || !selectedProfileId || busy) return;
    const token = operation();
    const expectedCandidate = current.candidate;
    const componentId = selectedComponentId;
    const profileId = selectedProfileId;
    busy = "Opening the Pack component preview…";
    setNotice("");
    render();
    try {
      if (current.preview.status === "initializing" || current.preview.status === "ready") {
        const closed = await options.api.sendPackCreatorCommand({
          schemaVersion: 1,
          kind: "close-preview",
          binding: packWorkspaceBinding(current),
        });
        if (!operationIsCurrent(token)) return;
        installSnapshot(closed);
        if (!current?.candidate || current.candidate.candidateId !== expectedCandidate.candidateId ||
            current.candidate.revision !== expectedCandidate.revision ||
            current.candidate.contentHash !== expectedCandidate.contentHash ||
            selectedComponentId !== componentId || selectedProfileId !== profileId) {
          setNotice("The selected Pack component or profile changed. Choose it again before preview.");
          return;
        }
      }
      const updated = await options.api.sendPackCreatorCommand({
        schemaVersion: 1,
        kind: "open-preview",
        binding: packWorkspaceBinding(current),
        componentId,
        profileId,
      });
      if (!operationIsCurrent(token)) return;
      installSnapshot(updated);
      const failure = updated.preview.status === "blocked" || updated.preview.status === "failed"
        ? updated.preview.findings.find((finding) => finding.severity === "error")?.message ??
          `Pack component preview ${updated.preview.status}.`
        : null;
      if (failure) setNotice(failure, true);
      else if (acceptedPack && acceptedCandidate &&
          acceptedCandidate.candidateId === current?.candidate?.candidateId &&
          acceptedCandidate.revision === current?.candidate?.revision &&
          acceptedCandidate.contentHash === current?.candidate?.contentHash &&
          acceptedPack.packId === current?.candidate?.output.identity.packId &&
          acceptedPack.version === current?.candidate?.output.identity.version &&
          currentDemoReferences({
            packId: acceptedPack.packId,
            packVersion: acceptedPack.version,
            componentId: selectedComponentId,
          })) {
        setNotice("The saved Demo component is open in the Pack preview. This is not full Demo playback.");
      } else {
        setNotice("The Pack component is open in preview. Save it to a Demo to create a durable reference.");
      }
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function closeComponentPreview(): Promise<void> {
    if (!current || busy) return;
    const token = operation();
    busy = "Closing the Pack component preview…";
    setNotice("");
    render();
    try {
      const updated = await options.api.sendPackCreatorCommand({
        schemaVersion: 1,
        kind: "close-preview",
        binding: packWorkspaceBinding(current),
      });
      if (!operationIsCurrent(token)) return;
      installSnapshot(updated);
      setNotice("Pack component preview closed.");
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  function focusState(): { key: string; start: number | null; end: number | null } | null {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !root.contains(active)) return null;
    const key = active.dataset.packFocus;
    if (!key) return null;
    const canSelect = active instanceof HTMLTextAreaElement ||
      active instanceof HTMLInputElement && ["text", "search", "url", "tel", "password"].includes(active.type);
    return {
      key,
      start: canSelect && (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) ? active.selectionStart : null,
      end: canSelect && (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) ? active.selectionEnd : null,
    };
  }

  function render(): void {
    if (!mounted) return;
    const activeIntake = options.getPackIntakeState?.() ?? null;
    if (activeIntake && !current && !iconSnapshot) {
      selectedKind = activeIntake.kind;
      iconMode = activeIntake.kind === "icons";
    }
    const focus = focusState();
    if (iconSnapshot) {
      renderIconWorkspace(root);
      if (!busy && pendingPackagedPreview) {
        const pending = pendingPackagedPreview;
        if (pending.workspaceId === iconSnapshot.workspaceId &&
            pending.packageHash === iconSnapshot.candidate?.packageContentHash &&
            iconInspectedAssetId === pending.assetId &&
            iconPreviewVariant === "packaged") {
          void previewIcon(pending.assetId, "packaged");
        } else {
          pendingPackagedPreview = null;
        }
      }
      if (focus) {
        const target = Array.from(root.querySelectorAll<HTMLElement>("[data-pack-focus]"))
          .find((element) => element.dataset.packFocus === focus.key);
        if (target && document.activeElement !== target) target.focus();
        if ((target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) &&
            focus.start !== null && focus.end !== null) {
          target.setSelectionRange(focus.start, focus.end);
        }
      }
      return;
    }
    previewLayoutObserver?.disconnect();
    previewLayoutTarget = null;
    previewLayoutEnabled = false;
    updatePackPreviewLayout();
    root.replaceChildren();
    root.className = "pack-creator";

    const pageHeader = node("header", undefined, "pack-creator-header");
    const titleBlock = node("div");
    const title = node(
      "h1",
      current?.brief.product.name ?? (createOpen ? "New Pack" : "Packs"),
    );
    title.tabIndex = -1;
    titleBlock.append(title);
    if (!current && !iconSnapshot) {
      titleBlock.append(node(
        "p",
        createOpen
          ? "Describe the Pack in Chat. Its scope appears here as a live Canvas."
          : "Create reusable product screens, controls, or icon collections for your demos.",
        "pack-intro",
      ));
    }
    pageHeader.append(titleBlock);
    const headerActions = node("div", undefined, "pack-creator-header-actions");
    if (!current && !iconSnapshot && !createOpen) {
      headerActions.append(actionButton("New Pack", () => {
        if (!options.getCopilotState().ready) {
          setNotice("Connect Copilot to continue setup.", true);
          render();
          return;
        }
        createOpen = true;
        selectedKind = "components";
        iconMode = false;
        setNotice("");
        render();
        void options.onStartPackIntake?.("components").then(() => {
          render();
          options.onFocusPackChat?.("Describe the Pack, including a source URL when you have one.");
        }).catch((error: unknown) => {
          setNotice(errorText(error), true);
          render();
        });
      }, {
        appearance: "primary",
        disabled: Boolean(busy),
        focusKey: "new-pack",
      }));
    } else if (createOpen && !current && !iconSnapshot) {
      headerActions.append(actionButton("Cancel", () => { void cancelCreate(); }, {
        disabled: Boolean(busy),
        focusKey: "cancel-create",
      }));
    } else if (current || iconSnapshot) {
      headerActions.append(actionButton("Back to Packs", () => {
        if (iconSnapshot) void closeIconWorkspace();
        else void closeWorkspace();
      }, {
        disabled: Boolean(busy),
        focusKey: "close-workspace",
      }));
    }
    pageHeader.append(headerActions);
    root.append(pageHeader);

    if (busy) {
      const busyStatus = node("p", busy, "pack-notice");
      busyStatus.setAttribute("role", "status");
      busyStatus.setAttribute("aria-live", "polite");
      root.append(busyStatus);
    }
    if (notice) {
      const message = node("p", notice, `pack-notice${noticeIsError ? " pack-notice-error" : ""}`);
      message.setAttribute("role", noticeIsError ? "alert" : "status");
      message.setAttribute("aria-live", noticeIsError ? "assertive" : "polite");
      root.append(message);
      if (noticeIsError && current) {
        root.append(actionButton("Reload workspace state", () => { void refreshCurrent(); }, {
          disabled: Boolean(busy),
          focusKey: "refresh-workspace",
        }));
      }
    }
    if ((current || iconSnapshot) && options.getPackIntakeState?.() && options.onCreatePackIntake) {
      root.append(node("p", "Pack Chat history is not saved.", "pack-notice pack-notice-error"));
      root.append(actionButton("Retry saving Pack Chat", () => {
        void retryPackIntakeMigration();
      }, {
        disabled: Boolean(busy),
        focusKey: "retry-pack-intake-migration",
      }));
    }

    if (loading && !current && !iconSnapshot) {
      const loadingStatus = node("p", "Checking for an open Pack workspace…");
      loadingStatus.setAttribute("role", "status");
      root.append(loadingStatus);
    } else if (current) {
      renderWorkspace(root);
    } else {
      renderStart(root);
    }
    if (!current && !iconSnapshot && createOpen && closeConfirmation) renderCloseConfirmation(root);

    if (focus) {
      const target = Array.from(root.querySelectorAll<HTMLElement>("[data-pack-focus]"))
        .find((element) => element.dataset.packFocus === focus.key);
      if (target) target.focus();
      else root.querySelector<HTMLElement>("h1")?.focus();
      if ((target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) &&
          focus.start !== null && focus.end !== null) {
        target.setSelectionRange(focus.start, focus.end);
      }
    }
  }

  function renderStart(host: HTMLElement): void {
    if (!createOpen) {
      renderAcceptedLibrary(host);
      return;
    }

    const section = node("section", undefined, "pack-create-view pack-scope-canvas");

    const intake = options.getPackIntakeState?.() ?? null;
    if (intake) {
      selectedKind = intake.kind;
      iconMode = intake.kind === "icons";
    } else if (selectedKind === null) {
      selectedKind = "components";
    }
    const copilotReady = options.getCopilotState().ready;
    if (!copilotReady) {
      const connection = node("p", "Connect Copilot to continue setup.", "pack-notice-error");
      connection.setAttribute("role", "alert");
      section.append(connection);
    }
    const scope = intake?.scope ?? {
      productName: "",
      surfaces: [],
      references: [],
      version: "",
      intendedContents: "",
    };
    const draft = intake && intakeCanvasDraft?.intakeId === intake.intakeId
      ? intakeCanvasDraft
      : null;
    const visibleScope = draft ? {
      ...scope,
      ...Object.fromEntries([...draft.fields].map((field) => [field, draft.scope[field]])),
    } as PackIntakeScopeV1 : scope;
    const hasScope = Boolean(visibleScope.productName || visibleScope.surfaces.length ||
      visibleScope.references.length || visibleScope.intendedContents);
    if (!hasScope) {
      const empty = node("section", undefined, "pack-scope-empty");
      empty.append(
        node("h2", "What do you want to build?"),
        node("p", "Choose a starting point. Pack Chat will shape the rest of the scope.", "pack-panel-hint"),
      );
      const prompts = node("div", undefined, "pack-starter-prompts");
      for (const prompt of [
        "Azure icon pack from iconcloud.design",
        "Component pack from a web app URL",
        "Pack from the browser tab I open",
      ]) {
        prompts.append(actionButton(prompt, () => {
          options.onFocusPackChat?.(prompt, true);
        }, { disabled: !copilotReady }));
      }
      empty.append(prompts);
      section.append(empty);
    } else {
      const identity = node("section", undefined, "pack-scope-card pack-scope-identity");
      identity.append(node("span", "Pack", "pack-canvas-label"));
      const title = node("h2", visibleScope.productName || "Untitled Pack");
      identity.append(title);
      const badges = node("div", undefined, "pack-scope-badges");
      if (visibleScope.version) badges.append(node("span", `v${visibleScope.version}`, "pack-status-badge"));
      badges.append(node("span", selectedKind === "icons" ? "Icon Pack" : "Component Pack",
        "pack-status-badge is-positive"));
      identity.append(badges);
      if (intakeRenameOpen) {
        const rename = canvasValue("Pack title", visibleScope.productName, "pack-intake-rename", false,
          (value) => { intakeRenameValue = value; }, () => undefined);
        identity.append(rename, actionButton("Save name", () => {
          if (!intake || !intakeRenameValue.trim() || intakeRenameValue === visibleScope.productName) {
            intakeRenameOpen = false;
            render();
            return;
          }
          updateIntakeCanvasDraft(intake, "productName", intakeRenameValue);
          intakeRenameOpen = false;
          void saveIntakeCanvasDraft();
        }, { appearance: "primary", disabled: Boolean(busy) }));
      } else {
        identity.append(actionButton("Rename", () => {
          intakeRenameValue = visibleScope.productName;
          intakeRenameOpen = true;
          render();
        }, { disabled: Boolean(busy), focusKey: "rename-intake-pack" }));
      }
      section.append(identity);
    }

    const renderChips = (
      titleText: string,
      values: string[],
      field: "surfaces" | "references",
      format = (value: string) => value,
    ) => {
      const card = node("section", undefined, "pack-scope-card");
      card.append(node("h3", titleText));
      const list = node("div", undefined, "pack-scope-chips");
      if (!values.length) list.append(node("span", "Waiting for Pack Chat", "pack-muted"));
      const groups = new Map<string, { label: string; values: string[]; indexes: number[] }>();
      values.forEach((value, index) => {
        const canonical = field === "references"
          ? canonicalReference(value)
          : { key: value, label: format(value) };
        const group = groups.get(canonical.key);
        if (group) {
          group.values.push(value);
          group.indexes.push(index);
        } else {
          groups.set(canonical.key, {
            label: canonical.label,
            values: [value],
            indexes: [index],
          });
        }
      });
      for (const group of groups.values()) {
        const chip = node("span", undefined, "pack-removable-chip");
        const visibleLabel = field === "references" && group.values.length === 1
          ? group.values[0]!
          : group.label;
        const label = node("span", visibleLabel);
        if (field === "references" && group.values.length > 1) {
          label.title = group.values.join("\n");
          label.setAttribute("aria-label",
            `${group.label}, ${group.values.length} source pages`);
        }
        chip.append(label);
        if (field === "references") chip.append(node("span", "Added", "pack-muted"));
        const remove = node("button", "×");
        remove.type = "button";
        remove.setAttribute("aria-label", `Remove ${group.values.join(", ")}`);
        remove.disabled = Boolean(busy) || !intake;
        remove.addEventListener("click", () => {
          if (!intake) return;
          const removed = new Set(group.indexes);
          updateIntakeCanvasDraft(intake, field, values.filter((_, itemIndex) =>
            !removed.has(itemIndex)).join("\n"));
          void saveIntakeCanvasDraft();
        });
        chip.append(remove);
        list.append(chip);
      }
      card.append(list);
      section.append(card);
    };
    if (hasScope) {
      renderChips("Scope / Surfaces", visibleScope.surfaces, "surfaces");
      renderChips("Sources", visibleScope.references, "references", (value) => {
        try { return new URL(value).host; } catch { return value; }
      });
      const ready = selectedKind === "icons"
        ? Boolean(visibleScope.productName.trim() && visibleScope.version?.trim() &&
          visibleScope.intendedContents?.trim())
        : Boolean(visibleScope.productName.trim() && visibleScope.surfaces.length);
      if (ready) {
        section.append(actionButton(
          selectedKind === "icons" ? "Build Icon Pack" : "Build Pack",
          () => { void createWorkspace(); },
          {
            appearance: "primary",
            disabled: Boolean(busy || !copilotReady || !options.onCreatePackIntake),
            focusKey: selectedKind === "icons" ? "build-icon-pack" : "build-pack",
          },
        ));
      }
    }
    if (busy) {
      const progress = node("section", undefined, "pack-scope-progress");
      progress.setAttribute("role", "status");
      progress.append(node("span", busy));
      section.append(progress);
    }
    if (draft?.error) section.append(node("p", draft.error, "pack-notice-error"));
    host.append(section);
  }

  function renderIconWorkspace(host: HTMLElement): void {
    const snapshot = iconSnapshot;
    if (!snapshot) return;
    const selectedSnapshotAssets = snapshot.assets.filter((asset) => asset.selected);
    const rightsReviewed = selectedSnapshotAssets.length > 0 &&
      selectedSnapshotAssets.every((asset) =>
        asset.receipt.review === "reviewed" &&
        asset.receipt.rights.status === "reviewed" &&
        asset.rightsLicenseHash !== null);
    host.className = "pack-creator pack-icon-workbench";

    let workbench = host.querySelector<HTMLElement>("#pack-icon-workbench");
    if (!workbench) {
      host.replaceChildren();
      const pageHeader = node("header", undefined, "pack-creator-header");
      const titleBlock = node("div");
      const title = node("h1", snapshot.brief.product.name);
      title.tabIndex = -1;
      titleBlock.append(title, node("p", "Icon Pack workbench", "pack-intro"));
      pageHeader.append(titleBlock, node("div", undefined, "pack-creator-header-actions"));
      host.append(pageHeader);
      workbench = node("main", undefined, "pack-icon-canvas");
      workbench.id = "pack-icon-workbench";
      host.append(workbench);
    }
    const pageHeader = host.querySelector<HTMLElement>(".pack-creator-header")!;
    const title = pageHeader.querySelector<HTMLElement>("h1");
    if (title) setText(title, snapshot.brief.product.name);
    const headerActions = pageHeader.querySelector<HTMLElement>(".pack-creator-header-actions")!;
    const back = actionButton("Back to Packs", () => { void closeIconWorkspace(); }, {
      disabled: Boolean(busy), focusKey: "close-workspace",
    });
    const existingBack = Array.from(headerActions.querySelectorAll<HTMLElement>("[data-pack-focus]"))
      .find((element) => element.dataset.packFocus === "close-workspace");
    if (existingBack) existingBack.parentElement?.removeChild(existingBack);
    headerActions.append(back);
    const closeHost = host.querySelector<HTMLElement>(".pack-close-confirm");
    if (closeConfirmation) {
      closeHost?.remove();
      renderCloseConfirmation(host);
    } else {
      closeHost?.remove();
    }
    if (options.getPackIntakeState?.() && options.onCreatePackIntake) {
      const existingRetry = workbench.querySelector<HTMLElement>(
        "[data-pack-focus='retry-pack-intake-migration']",
      );
      existingRetry?.parentElement?.remove();
      const retryMigration = node("div", undefined, "pack-icon-migration-retry");
      retryMigration.append(
        node("p", "Pack Chat history is not saved.", "pack-notice pack-notice-error"),
        actionButton("Retry saving Pack Chat", () => { void retryPackIntakeMigration(); }, {
          disabled: Boolean(busy),
          focusKey: "retry-pack-intake-migration",
        }),
      );
      workbench.insertBefore(retryMigration, workbench.querySelector<HTMLElement>("#icon-scope"));
    }

    const message = node("p", notice || busy, `pack-notice${noticeIsError ? " pack-notice-error" : ""}`);
    message.hidden = !notice && !busy;
    message.setAttribute("role", noticeIsError ? "alert" : "status");
    message.setAttribute("aria-live", noticeIsError ? "assertive" : "polite");
    let statusMessage = workbench.querySelector<HTMLElement>("[data-canvas-key='icon-message']");
    if (!statusMessage) {
      statusMessage = message;
      statusMessage.dataset.canvasKey = "icon-message";
      workbench.insertBefore(statusMessage, workbench.children[0] ?? null);
    } else {
      statusMessage.className = message.className;
      statusMessage.hidden = message.hidden;
      setText(statusMessage, message.textContent);
    }

    const scope = ensureCanvasRegion(workbench, "icon-scope", "section", "pack-icon-scope") as HTMLElement;
    const hasScopeDraft = Boolean(packChatCanvasDrafts.get(`${snapshot.workspaceId}:icon:brief`)?.fields.size);
    const rebuildScope = !hasScopeDraft;
    if (rebuildScope) {
    scope.replaceChildren();
    const scopeIdentity = node("div", undefined, "pack-icon-scope-identity");
    heading(scopeIdentity, "pack-icon-scope-title", "Scope");
    scopeIdentity.append(node("p", `${snapshot.brief.product.name} · ${snapshot.brief.version}`, "pack-muted"));
    scope.append(scopeIdentity);
    const scopeFields = node("div", undefined, "pack-icon-scope-fields");
    const briefChange = currentIconBriefChange();
    const emptyBrief = emptyPackChatCanvasChange("icon:brief");
    appendPackChatCanvasField(scopeFields, "icon:brief", "sourceLabel", "Icon source",
      "icon-source-label", false, briefChange, emptyBrief);
    appendPackChatCanvasField(scopeFields, "icon:brief", "version", "Version",
      "icon-brief-version", false, briefChange, emptyBrief);
    appendPackChatCanvasField(scopeFields, "icon:brief", "intendedContents", "Intended contents",
      "icon-brief-intended-contents", true, briefChange, emptyBrief);
    appendPackChatCanvasField(scopeFields, "icon:brief", "references", "Reference URLs",
      "icon-brief-references", true, briefChange, emptyBrief);
    appendPackChatCanvasConflicts(scopeFields, "icon:brief");
    scope.append(scopeFields);
    const badges = node("div", undefined, "pack-icon-badges");
    badges.append(
      node("span", `${snapshot.assets.length.toLocaleString()} icons`, "pack-status-badge"),
      node("span", snapshot.candidate?.packageContentHash ? "Preview ready" : "No preview",
        `pack-status-badge${snapshot.candidate?.packageContentHash ? " is-positive" : ""}`),
      node("span", rightsReviewed ? "Rights reviewed" : "Rights unresolved",
        `pack-status-badge${rightsReviewed ? " is-positive" : ""}`),
    );
    const scopeActions = node("div", undefined, "pack-icon-scope-actions");
    scopeActions.append(
      actionButton("Refresh draft", () => { void refreshIconWorkspace(); }, {
        disabled: Boolean(busy), focusKey: "refresh-icon-workspace",
      }),
      actionButton("Review rights", () => {
        openIconRightsReview(snapshot.assets.filter((asset) => asset.selected)
          .map((asset) => asset.assetId));
        if (!iconRightsSheetAssetIds.length && iconInspectedAssetId) {
          openIconRightsReview([iconInspectedAssetId]);
        }
        renderIconWorkspace(host);
      }, { disabled: !snapshot.assets.length, focusKey: "review-icon-rights" }),
    );
    scope.append(badges, scopeActions);
    const references = node("div", undefined, "pack-reference-chips");
    for (const reference of normalizedIconReferences(snapshot)) {
      references.append(node("span", reference, "pack-reference-chip"));
    }
    scope.append(references);
    }

    if (hasScopeDraft) {
      const scopeFields = scope.querySelector<HTMLElement>(".pack-icon-scope-fields");
      if (scopeFields) {
        const currentDraft = packChatCanvasDrafts.get(
          `${snapshot.workspaceId}:icon:brief`,
        );
        for (const [field, focusKey] of [
          ["sourceLabel", "icon-source-label"],
          ["version", "icon-brief-version"],
          ["intendedContents", "icon-brief-intended-contents"],
          ["references", "icon-brief-references"],
        ] as const) {
          if (currentDraft?.fields.has(field)) continue;
          const editor = Array.from(scopeFields.querySelectorAll<HTMLElement>(
            "[data-pack-focus]",
          )).find((element) => element.dataset.packFocus === focusKey);
          const latest = currentIconBriefChange();
          if (editor && latest) setText(
            editor,
            packChatCanvasFieldValue(latest, field),
          );
        }
        for (const conflict of Array.from(scopeFields.querySelectorAll<HTMLElement>(
          ".pack-canvas-conflict",
        ))) conflict.remove();
        for (const error of Array.from(scopeFields.querySelectorAll<HTMLElement>(
          ".pack-notice-error",
        ))) error.remove();
        appendPackChatCanvasConflicts(scopeFields, "icon:brief");
      }
    }

    const proposed = [...(options.getPackChatState?.()?.changeSets ?? [])].reverse().find((item) =>
      item.status === "proposed" && "change" in item &&
      item.change.kind === "update-brief");
    const previousProposal = scope.querySelector<HTMLElement>(".pack-canvas-change-proposal");
    previousProposal?.remove();
    if (proposed && "change" in proposed && proposed.change.kind === "update-brief") {
      const cardContentHash = proposed.contentHash?.trim() ?? "";
      const hashMatches = cardContentHash === proposed.changeHash;
      const stale = !/^[a-f0-9]{64}$/u.test(cardContentHash) || !hashMatches;
      const proposal = node("section", undefined, "pack-canvas-change-proposal");
      if (stale) proposal.classList.add("pack-canvas-change-proposal-stale");
      proposal.dataset.proposalId = proposed.changeSetId;
      proposal.setAttribute("role", "status");
      proposal.append(node("h3", "Pack Chat proposed a scope change"));
      proposal.append(node("p", proposed.summary));
      if (stale) {
        proposal.append(
          node("p", "This proposal is out of date. Retry it in Pack Chat."),
          actionButton("Retry in Chat", () => {
            options.onFocusPackChat?.("Retry the proposed Pack scope change.", true);
          }),
        );
      } else {
        proposal.append(
          actionButton("Accept change", () => {
            const latest = iconSnapshot;
            if (!latest) return;
            void options.api.acceptPackChatChangeSet({
              binding: iconWorkspaceBinding(latest),
              changeSetId: proposed.changeSetId,
              contentHash: cardContentHash,
            }).then((state) => { options.onPackChatStateChange?.(state); renderIconWorkspace(host); });
          }, { disabled: Boolean(busy) }),
          actionButton("Reject", () => {
            const latest = iconSnapshot;
            if (!latest) return;
            void options.api.rejectPackChatChangeSet({
              binding: iconWorkspaceBinding(latest),
              changeSetId: proposed.changeSetId,
              contentHash: cardContentHash,
            }).then((state) => { options.onPackChatStateChange?.(state); renderIconWorkspace(host); });
          }, { disabled: Boolean(busy) }),
        );
      }
      scope.append(proposal);
    }

    const status = ensureCanvasRegion(workbench, "icon-live-status", "section", "pack-icon-live-status");
    status.replaceChildren();
    const task = snapshot.creationTask;
    if (snapshot.assets.length === 0 || snapshot.intakeProgress || task?.status === "running") {
      status.hidden = false;
      const inventory = snapshot.discoveredInventory;
      const webReference = snapshot.references.find((reference) => /^https?:/u.test(reference.url))?.url;
      const acquisitionChoice = [...(options.getPackChatState?.()?.messages ?? [])].reverse().find((message) =>
        message.choice?.status === "pending")?.choice;
      if (snapshot.intakeProgress) {
        heading(status, "pack-icon-live-title", `Downloading ${snapshot.intakeProgress.acquired.toLocaleString()} of ${snapshot.intakeProgress.total.toLocaleString()} icons`);
        status.append(node("p", `Source: ${snapshot.intakeProgress.sourceLabel}`, "pack-muted"));
        const progress = node("progress");
        progress.max = snapshot.intakeProgress.total;
        progress.value = snapshot.intakeProgress.acquired;
        progress.setAttribute("aria-label", `Downloaded ${snapshot.intakeProgress.acquired} of ${snapshot.intakeProgress.total} icons`);
        status.append(progress);
      } else if (task?.status === "running") {
        heading(status, "pack-icon-live-title", "Building draft preview");
        status.append(node("p", task.message, "pack-muted"));
        const progress = node("progress");
        progress.setAttribute("aria-label", "Building draft preview");
        status.append(progress);
      } else if (inventory || webReference || acquisitionChoice) {
        heading(status, "pack-icon-live-title", "Awaiting download approval");
        status.append(node("p", inventory?.pageUrl ?? webReference ?? currentIconBriefChange()?.sourceLabel ?? "Web source"));
        if (inventory) {
          const count = inventory.totalCount === inventory.uniqueContentCount
            ? `${inventory.totalCount.toLocaleString()} icons found`
            : `${inventory.totalCount.toLocaleString()} icons found · ${inventory.uniqueContentCount.toLocaleString()} unique`;
          status.append(node("p", count, "pack-icon-live-count"));
          if (inventory.partial || inventory.countGap !== null) {
            status.append(node("p", `${inventory.countGap ?? Math.max(0, (inventory.expectedTotal ?? 0) - inventory.totalCount)} missing from the expected ${inventory.expectedTotal ?? inventory.totalCount} icons.`, "pack-notice-warning"));
          }
        }
        status.append(actionButton("Review download in Pack Chat", () => {
          options.onFocusPackChat?.("Review the icon download approval.");
        }, { focusKey: "review-download-chat" }));
      } else {
        heading(status, "pack-icon-live-title", "Add icons from your device");
        status.append(node("p", "Set the icon source, then choose the original files.", "pack-muted"));
      }
      if (task?.status === "running") {
        status.append(actionButton("Stop", () => { void stopIconCreationTask(); }, {
          focusKey: "stop-icon-creation",
        }));
      }
      if (snapshot.assets.length === 0) {
        const local = node("details", undefined, "pack-local-import");
        local.append(node("summary", snapshot.references.length ? "Import local files instead" : "Local files"));
        const source = currentIconSourceChange()?.sourceLabel.trim() ?? "";
        local.append(node("p", source ? `Source: ${source}` : "Set Icon source before choosing files.", "pack-disabled-reason"));
        local.append(actionButton("Choose icon files", () => { void addIconFiles(); }, {
          disabled: Boolean(busy) || !source, focusKey: "choose-icon-files",
        }));
        status.append(local);
      }
      workbench.classList.add("is-empty");
    } else {
      status.hidden = true;
      workbench.className = workbench.className
        .split(/\s+/u).filter((name) => name && name !== "is-empty").join(" ");
    }

    const columns = ensureCanvasRegion(workbench, "icon-columns", "div", "pack-workspace-columns pack-icon-columns");
    columns.hidden = snapshot.assets.length === 0;
    const primary = ensureCanvasRegion(columns, "icon-primary", "div", "pack-primary-column pack-icon-gallery-column");
    const review = ensureCanvasRegion(columns, "icon-review", "aside", "pack-review-column");
    const primaryScrollTop = primary.scrollTop ?? 0;
    const reviewScrollTop = review.scrollTop ?? 0;
    const persistentSearchInput = Array.from(host.querySelectorAll<HTMLElement>("[data-pack-focus]"))
      .find((element) => element.dataset.packFocus === "icon-search") as HTMLInputElement | undefined;
    let gallery = Array.from(primary.children).find((child) =>
      (child as HTMLElement).dataset.canvasKey === "icon-gallery") as HTMLElement | undefined;
    for (const child of Array.from(primary.children)) {
      if (child !== gallery) child.remove();
    }
    review.replaceChildren();
    if (snapshot.assets.length) {
      const selectedAssets = snapshot.assets.filter((asset) => asset.selected);
      const filtered = filteredIconAssets(snapshot);
      const categories = new Map<string, number>();
      for (const asset of snapshot.assets) {
        const category = iconCategoryName(asset);
        categories.set(category, (categories.get(category) ?? 0) + 1);
      }
      if (iconCategory !== "All" && !categories.has(iconCategory)) iconCategory = "All";
      const toolbar = node("section", undefined, "pack-icon-toolbar");
      toolbar.dataset.canvasKey = "icon-toolbar";
      const searchWrap = node("div", undefined, "pack-icon-search");
      let searchInput = persistentSearchInput;
      if (!searchInput) {
        searchInput = document.createElement("input");
        searchInput.type = "search";
        searchInput.placeholder = "Filter icons by name";
        searchInput.setAttribute("aria-label", "Filter icons by name");
        searchInput.dataset.packFocus = "icon-search";
        searchInput.addEventListener("input", () => {
          const start = searchInput?.selectionStart ?? null;
          const end = searchInput?.selectionEnd ?? null;
          iconSearchQuery = searchInput!.value;
          iconVisibleLimit = 120;
          renderIconWorkspace(host);
          searchInput?.focus();
          if (start !== null && end !== null) searchInput?.setSelectionRange(start, end);
        });
      }
      searchInput.value = iconSearchQuery;
      searchWrap.append(searchInput);
      if (iconSearchQuery) {
        const clear = actionButton("Clear filter", () => {
          iconSearchQuery = "";
          renderIconWorkspace(host);
          searchInput?.focus();
        }, { focusKey: "clear-icon-search" });
        searchWrap.append(clear);
      }
      toolbar.append(searchWrap, node("span", `Showing ${Math.min(iconVisibleLimit, filtered.length).toLocaleString()} of ${filtered.length.toLocaleString()} icons`, "pack-panel-hint"));
      const selectionButton = actionButton(
        iconSearchQuery || iconCategory !== "All"
          ? `Select ${filtered.length.toLocaleString()} matching`
          : `Select all ${snapshot.assets.length.toLocaleString()}`,
        () => {
          const next = new Set(selectedAssets.map((asset) => asset.assetId));
          for (const asset of filtered) next.add(asset.assetId);
          void selectIconAssetIds([...next], true);
        },
        { disabled: Boolean(busy) || filtered.length === 0 },
      );
      toolbar.append(selectionButton);
      if (selectedAssets.length) toolbar.append(actionButton("Clear selection", () => {
        void selectAllIconAssets(false);
      }, { disabled: Boolean(busy) }));
      toolbar.append(actionButton(
        snapshot.candidate ? "Rebuild draft preview" : "Build draft preview",
        () => { void startIconCreationTask(); },
        { appearance: "primary", disabled: Boolean(busy) || task?.status === "running" || !selectedAssets.length },
      ));
      if (gallery) primary.insertBefore(toolbar, gallery);
      else primary.append(toolbar);

      const chips = node("div", undefined, "pack-icon-category-chips");
      const categoriesWithCounts = [["All", snapshot.assets.length], ...[...categories].sort()] as Array<[string, number]>;
      for (const [category, count] of categoriesWithCounts) {
        const chip = actionButton(`${category} ${count.toLocaleString()}`, () => {
          iconCategory = category;
          iconVisibleLimit = 120;
          renderIconWorkspace(host);
        });
        chip.className = `${chip.className} pack-category-chip${iconCategory === category ? " is-active" : ""}`;
        chip.setAttribute("aria-pressed", String(iconCategory === category));
        chips.append(chip);
      }
      if (gallery) primary.insertBefore(chips, gallery);
      else primary.append(chips);

      if (!gallery) {
        gallery = node("div", undefined, "pack-icon-grid");
        gallery.dataset.canvasKey = "icon-gallery";
      }
      const reconciledTiles: HTMLElement[] = [];
      for (const asset of filtered.slice(0, iconVisibleLimit)) {
        let tile = iconTileNodes.get(asset.assetId);
        if (!tile) {
          tile = node("article", undefined, "pack-icon-tile");
          tile.dataset.iconId = asset.assetId;
          const inspect = node("button", undefined, "pack-icon-inspect-button");
          inspect.type = "button";
          inspect.dataset.packFocus = `icon-inspect:${asset.assetId}`;
          const preview = node("span", undefined, "pack-icon-tile-preview");
          const image = node("img");
          image.alt = "";
          image.loading = "lazy";
          preview.append(image);
          inspect.append(preview, node("span", undefined, "pack-icon-tile-name"));
          const checkbox = node("input");
          checkbox.type = "checkbox";
          checkbox.dataset.packFocus = `icon-select:${asset.assetId}`;
          tile.append(inspect, checkbox);
          inspect.addEventListener("click", () => {
            const assetId = tile!.dataset.iconId!;
            const variant = iconSnapshot?.candidate?.packageContentHash
              ? "packaged"
              : "original";
            iconInspectedAssetId = assetId;
            iconPreviewVariant = variant;
            void previewIcon(assetId, variant);
            renderIconWorkspace(host);
          });
          checkbox.addEventListener("change", () => {
            void selectIconAssets(asset.assetId, checkbox.checked);
          });
          iconTileNodes.set(asset.assetId, tile);
        }
        tile.className = `pack-icon-tile${asset.selected ? " is-selected" : ""}${iconInspectedAssetId === asset.assetId ? " is-inspected" : ""}`;
        const inspect = tile.querySelector<HTMLButtonElement>("button")!;
        inspect.dataset.packFocus = `icon-inspect:${asset.assetId}`;
        inspect.setAttribute("aria-label", `Inspect ${iconDisplayName(asset)}`);
        const image = tile.querySelector<HTMLImageElement>("img")!;
        tile.dataset.thumbnailKey = thumbnailKey(snapshot, asset);
        if (!image.src && asset.selected && asset.safety.status === "passing") {
          requestIconThumbnail(snapshot, asset, image);
        }
        setText(tile.querySelector<HTMLElement>(".pack-icon-tile-name")!, iconDisplayName(asset));
        const checkbox = tile.querySelector<HTMLInputElement>("input")!;
        checkbox.dataset.packFocus = `icon-select:${asset.assetId}`;
        checkbox.checked = asset.selected;
        checkbox.disabled = Boolean(busy);
        checkbox.setAttribute("aria-label", `Select ${iconDisplayName(asset)}`);
        reconciledTiles.push(tile);
      }
      reconcileIconGallery(gallery, reconciledTiles);
      if (gallery.parentElement !== primary) primary.append(gallery);
      if (filtered.length > iconVisibleLimit) {
        primary.append(actionButton(`Show ${Math.min(120, filtered.length - iconVisibleLimit)} more`, () => {
          iconVisibleLimit += 120;
          renderIconWorkspace(host);
        }, { focusKey: "show-more-icons" }));
      }

      if (iconInspectedAssetId) {
        const asset = snapshot.assets.find((item) => item.assetId === iconInspectedAssetId);
        if (asset) renderIconInspector(review, snapshot, asset, host);
      }
      if (iconRightsSheetAssetIds.length) renderIconRightsSheet(review, snapshot, host);
      review.hidden = !iconInspectedAssetId && !iconRightsSheetAssetIds.length;
      if (!review.hidden) review.className = "pack-review-column is-open";
      else review.className = "pack-review-column is-collapsed";

      if (task?.status === "running" || task) {
        const taskStatus = node("section", undefined, "pack-icon-task-status");
        taskStatus.append(node("p", task.message, "pack-muted"));
        if (task.status === "running") {
          taskStatus.append(actionButton("Stop", () => { void stopIconCreationTask(); }, {
            focusKey: "stop-icon-creation-gallery",
          }));
        }
        primary.prepend(taskStatus);
      }
      if (snapshot.candidate) {
        const acceptance = node("section", undefined, "pack-icon-acceptance");
        const selectedReviewed = selectedAssets.length > 0 && selectedAssets.every((asset) =>
          asset.receipt.review === "reviewed" && asset.receipt.rights.status === "reviewed" &&
          asset.rightsLicenseHash !== null);
        const checksPassed = snapshot.candidate.status === "validated-candidate" &&
          snapshot.candidate.validation.every((check) => check.status === "passing") &&
          snapshot.candidate.packageContentHash !== null;
        acceptance.append(actionButton("Accept to library", () => { void acceptIconCollection(); }, {
          appearance: "primary",
          disabled: Boolean(busy) || !checksPassed || !selectedReviewed,
          focusKey: "accept-icon-collection",
        }));
        acceptance.append(node("p", checksPassed && selectedReviewed
          ? "This exact version is ready for the library."
          : !checksPassed
            ? "Build a draft preview and resolve each failed check."
            : "Complete rights review for the selected icons.", "pack-disabled-reason"));
        primary.append(acceptance);
      }
        primary.scrollTop = primaryScrollTop;
        review.scrollTop = reviewScrollTop;
    }
  }

  function renderIconInspector(
    host: HTMLElement,
    snapshot: PackIconCollectionWorkspaceSnapshotV2,
    asset: PackIconCollectionWorkspaceSnapshotV2["assets"][number],
    workspaceHost: HTMLElement,
  ): void {
    const inspector = node("section", undefined, "pack-icon-inspector");
    const header = node("div", undefined, "pack-icon-inspector-header");
    header.append(node("h2", "Inspector"));
    header.append(actionButton("Close inspector", () => {
      iconInspectedAssetId = null;
      renderIconWorkspace(workspaceHost);
    }, { focusKey: "close-icon-inspector" }));
    inspector.append(header, node("h3", iconDisplayName(asset)));
    if (asset.selected && asset.safety.status === "passing") {
      const variants = node("div", undefined, "pack-icon-variant-toggle");
      variants.append(actionButton("Original", () => {
        iconPreviewVariant = "original";
        void previewIcon(asset.assetId, "original");
      }, { disabled: iconPreviewVariant === "original" }));
      if (snapshot.candidate?.packageContentHash) variants.append(actionButton("Packaged", () => {
        iconPreviewVariant = "packaged";
        void previewIcon(asset.assetId, "packaged");
      }, { disabled: iconPreviewVariant === "packaged" }));
      inspector.append(variants);
    }
    const previews = node("div", undefined, "pack-icon-cue-previews");
    for (const size of [16, 24, 32]) {
      const preview = node("div", undefined, "pack-icon-cue-preview");
      const image = node("img");
      image.alt = "";
      image.width = size;
      image.height = size;
      if (iconPreview?.assetId === asset.assetId && iconPreview.variant === iconPreviewVariant) {
        image.src = iconPreview.dataUrl;
      } else if (iconPreviewVariant === "original" &&
          asset.selected && asset.safety.status === "passing") {
        requestIconThumbnail(snapshot, asset, image);
      }
      preview.append(node("span", `${size}px`), image);
      previews.append(preview);
    }
    inspector.append(previews);
    const source = snapshot.sources.find((item) => item.sourceId === asset.sourceId);
    const meta = node("dl", undefined, "pack-icon-metadata");
    for (const [label, value] of [
      ["Category", iconCategoryName(asset)],
      ["Source", source?.name ?? asset.sourceId],
      ["Format", asset.mime.replace("image/", "").toUpperCase()],
      ["Safe preview", asset.safety.status === "passing" ? "Available" : "Blocked"],
    ]) {
      meta.append(node("dt", label), node("dd", value));
    }
    inspector.append(meta);
    const details = node("details", undefined, "pack-icon-details");
    details.append(node("summary", "File details"));
    details.append(node("p", `Stable ID: ${asset.stableId ?? asset.assetId}`));
    details.append(node("p", `SHA-256: ${asset.receipt.sha256}`));
    details.append(node("p", `Size: ${asset.receipt.byteCount.toLocaleString()} bytes`));
    inspector.append(details);
    inspector.append(actionButton("Review rights", () => {
      openIconRightsReview([asset.assetId]);
      renderIconWorkspace(workspaceHost);
    }, { focusKey: `review-rights-${asset.assetId}` }));
    host.append(inspector);
  }

  function renderIconRightsSheet(
    host: HTMLElement,
    snapshot: PackIconCollectionWorkspaceSnapshotV2,
    workspaceHost: HTMLElement,
  ): void {
    const assetIds = iconRightsSheetAssetIds.filter((assetId) =>
      snapshot.assets.some((asset) => asset.assetId === assetId));
    const sheet = node("section", undefined, "pack-icon-rights-sheet");
    const header = node("div", undefined, "pack-icon-inspector-header");
    header.append(node("h2", "Rights review"));
    header.append(actionButton("Close rights review", () => {
      iconRightsSheetAssetIds = [];
      renderIconWorkspace(workspaceHost);
    }, { focusKey: "close-rights-review" }));
    const coveredAssets = snapshot.assets.filter((asset) => assetIds.includes(asset.assetId));
    const sources = new Map(coveredAssets.map((asset) => [
      asset.sourceId,
      snapshot.sources.find((source) => source.sourceId === asset.sourceId),
    ]));
    const proposalGroups = new Map<string, {
      sourceId: string;
      assetIds: string[];
      rights: Extract<PackIconChatChangeV2, { kind: "review-rights" }> | null;
    }>();
    for (const asset of coveredAssets) {
      const accepted = latestAcceptedIconChange("review-rights", asset.assetId);
      const rights = accepted?.kind === "review-rights" ? accepted : null;
      const key = JSON.stringify([
        asset.sourceId,
        rights?.licenseText ?? "",
        rights?.restrictions ?? [],
        rights?.attribution ?? "",
      ]);
      const group = proposalGroups.get(key);
      if (group) group.assetIds.push(asset.assetId);
      else proposalGroups.set(key, { sourceId: asset.sourceId, assetIds: [asset.assetId], rights });
    }
    sheet.append(header, node("p", `${assetIds.length} selected icon${assetIds.length === 1 ? "" : "s"}.`));
    const coverage = node("section", undefined, "pack-icon-rights-coverage");
    coverage.append(node("h3", "Covered icons"));
    const names = node("ul");
    for (const asset of coveredAssets.slice(0, 20)) names.append(node("li", iconDisplayName(asset)));
    coverage.append(names);
    if (coveredAssets.length > 20) {
      const remaining = node("details");
      remaining.append(node(
        "summary",
        `Show remaining ${coveredAssets.length - 20} icons`,
      ));
      const remainingNames = node("ul");
      for (const asset of coveredAssets.slice(20)) {
        remainingNames.append(node("li", iconDisplayName(asset)));
      }
      remaining.append(remainingNames);
      coverage.append(remaining);
    }
    coverage.append(node("h3", sources.size === 1 ? "Source" : "Sources"));
    if (sources.size > 1) {
      coverage.append(node("p", "Each source has a separate rights card below.", "pack-panel-hint"));
    }
    sheet.append(coverage);
    for (const proposal of proposalGroups.values()) {
      const { sourceId, rights } = proposal;
      const source = sources.get(sourceId);
      const card = node("section", undefined, "pack-source-rights-card");
      card.dataset.assetIds = JSON.stringify(proposal.assetIds);
      card.append(
        node("h3", source?.name ?? sourceId),
        node("p", source?.locator.value ?? "Locator unavailable", "pack-panel-hint"),
        node("p", rights?.kind === "review-rights"
          ? `License: ${rights.licenseText}`
          : "Ask in Chat for this source's rights."),
      );
      if (rights?.kind === "review-rights") {
        card.append(node(
          "p",
          `Use: ${rights.restrictions.join("; ")}. Attribution: ${rights.attribution}.`,
          "pack-panel-hint",
        ));
      }
      const actions = node("div", undefined, "pack-inline-actions");
      actions.append(actionButton(
        rights?.kind === "review-rights" ? "Confirm source rights" : "Ask in Chat",
        () => {
        if (rights?.kind !== "review-rights") {
          options.onFocusPackChat?.(
            `Inspect and record the license, permitted uses, restrictions, and attribution for ${source?.name ?? sourceId}.`,
            true,
          );
          return;
        }
        iconContentReviewed = true;
        iconAllowPackAsset = true;
        void reviewIconRightsGroup(
          proposal.assetIds,
          {
            licenseText: rights.licenseText,
            restrictions: rights.restrictions,
            attribution: rights.attribution,
          },
        );
      }, { appearance: "primary", disabled: Boolean(busy) }));
      actions.append(actionButton("Update in Chat", () => {
        options.onFocusPackChat?.(
          `Inspect and update source rights for ${source?.name ?? sourceId}. Include the license, permitted uses, restrictions, and attribution.`,
          true,
        );
      }, { disabled: Boolean(busy) }));
      card.append(actions);
      sheet.append(card);
    }
    host.append(sheet);
  }  function updatePackPreviewLayout(): void {
    if (previewLayoutPending) return;
    previewLayoutPending = true;
    const report = () => {
      previewLayoutPending = false;
      if (!mounted) return;
      const rect = previewLayoutTarget?.getBoundingClientRect();
      const bounds = {
        x: Math.max(-32768, Math.min(32768, Math.round(rect?.left ?? 0))),
        y: Math.max(-32768, Math.min(32768, Math.round(rect?.top ?? 0))),
        width: Math.max(0, Math.min(32768, Math.round(rect?.width ?? 0))),
        height: Math.max(0, Math.min(32768, Math.round(rect?.height ?? 0))),
      };
      const visible = Boolean(
        previewLayoutEnabled &&
        rect &&
        document.visibilityState === "visible" &&
        rect.width > 0 &&
        rect.height > 0 &&
        rect.right > 0 &&
        rect.bottom > 0 &&
        rect.left < window.innerWidth &&
        rect.top < window.innerHeight,
      );
      const layout = { schemaVersion: 1 as const, visible, bounds };
      const encoded = JSON.stringify(layout);
      if (encoded === lastPreviewLayout) return;
      lastPreviewLayout = encoded;
      void options.api.setPackPreviewLayout(layout).catch(() => undefined);
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(report);
    else report();
  }

  function renderWorkspace(host: HTMLElement): void {
    if (!current) return;
    const snapshot = current;
    const toolbar = node("section", undefined, "pack-workspace-toolbar");
    const identity = node("div");
    identity.append(node(
      "p",
      !snapshot.candidate
        ? candidateSaved === "saved" ? "Brief saved." : "Brief not saved."
        : candidateSaved === "saved"
          ? "Candidate draft saved."
          : candidateSaved === "unsaved"
            ? "Candidate changes are not saved."
            : "Save status is unknown. Save the candidate draft before closing to keep it.",
      "pack-muted",
    ));
    toolbar.append(identity);
    const toolbarActions = node("div", undefined, "pack-actions");
    toolbarActions.append(actionButton("Refresh", () => { void refreshCurrent(); }, {
      disabled: Boolean(busy),
      focusKey: "refresh-workspace",
    }));
    toolbar.append(toolbarActions);
    host.append(toolbar);

    if (closeConfirmation) renderCloseConfirmation(host);

    const columns = node("div", undefined, "pack-workspace-columns");
    const primary = node("div", undefined, "pack-primary-column");
    const review = node("aside", undefined, "pack-review-column");
    const preview = renderPackPreview(snapshot, previewSettingsControl.host, {
      componentId: selectedComponentId,
      profileId: selectedProfileId,
      busy: Boolean(busy),
      lastSuccessful: lastSuccessfulPreview &&
        lastSuccessfulPreview.candidateId === snapshot.candidate?.candidateId &&
        lastSuccessfulPreview.candidateRevision === snapshot.candidate?.revision &&
        lastSuccessfulPreview.candidateHash === snapshot.candidate?.contentHash
        ? {
          componentName: lastSuccessfulPreview.componentName,
          profileName: lastSuccessfulPreview.profileName,
        }
        : null,
      onComponentChange: (componentId) => { selectedComponentId = componentId; render(); },
      onProfileChange: (profileId) => { selectedProfileId = profileId; render(); },
      onOpen: () => { void openComponentPreview(); },
    });
    if (snapshot.preview.status === "initializing" || snapshot.preview.status === "ready") {
      preview.append(actionButton("Close preview", () => { void closeComponentPreview(); }, {
        disabled: Boolean(busy),
        focusKey: "close-pack-preview",
      }));
    }
    primary.append(preview);
    renderCandidate(primary, snapshot);
    renderBriefEditor(primary, snapshot);
    renderCreationTask(review, snapshot);
    renderCopilotAndSend(review, snapshot);
    renderEvidence(review, snapshot);
    renderActivity(review, snapshot);
    renderFindings(review, snapshot);
    renderPackActions(review, snapshot);
    renderDemoIntegration(review, snapshot);
    columns.append(primary, review);
    host.append(columns);
    previewLayoutTarget = preview.querySelector<HTMLElement>(".pack-preview-viewport");
    previewLayoutEnabled = snapshot.preview.status === "initializing" || snapshot.preview.status === "ready";
    if (previewLayoutTarget) previewLayoutObserver?.observe(previewLayoutTarget);
    updatePackPreviewLayout();
  }

  function renderCloseConfirmation(host: HTMLElement): void {
    const dialog = node("section", undefined, "pack-close-confirm");
    dialog.setAttribute("aria-labelledby", "pack-close-confirm-title");
    dialog.setAttribute("role", "group");
    if (iconMode) {
      const hasPendingCanvasEdits = Boolean(
        iconSnapshot && hasUnsavedPackChatCanvasDrafts(iconSnapshot.workspaceId),
      );
      heading(dialog, "pack-close-confirm-title", iconSnapshot
        ? "Leave icon Pack draft?"
        : "Leave icon Pack setup?");
      dialog.append(node(
        "p",
        iconSnapshot
          ? hasPendingCanvasEdits
            ? "This icon Pack draft is saved. Save keeps the Pack Chat Canvas edits. Discard removes those edits."
            : "This icon Pack draft is saved. Leaving keeps the saved draft."
          : hasUnsavedWorkspaceChanges()
            ? "Save creates a named icon Pack draft. Discard clears this setup."
            : "No icon Pack draft has been created.",
      ));
      const actions = node("div", undefined, "pack-actions");
      actions.append(actionButton("Stay", () => finishExitDecision(false), { focusKey: "cancel-close" }));
      if (!iconSnapshot) {
        actions.append(actionButton("Discard setup", () => {
          iconMode = false;
          finishExitDecision(true);
        }, { disabled: Boolean(busy), focusKey: "discard-close" }));
      } else if (hasPendingCanvasEdits) {
        actions.append(actionButton("Discard changes", () => { void discardBeforeExit(); }, {
          disabled: Boolean(busy),
          focusKey: "discard-close",
        }));
      }
      actions.append(actionButton(
        iconSnapshot
          ? hasPendingCanvasEdits ? "Save changes and leave" : "Leave saved draft"
          : createOpen ? "Save draft and return" : "Save draft and leave",
        () => { void saveBeforeExit(); },
        { appearance: "primary", disabled: Boolean(busy), focusKey: "save-and-leave" },
      ));
      dialog.append(actions);
      host.append(dialog);
      return;
    }
    heading(dialog, "pack-close-confirm-title", "Save changes before leaving?");
    dialog.append(node(
      "p",
      hasUnsavedWorkspaceChanges()
        ? current
          ? "Save keeps this revision. Discard keeps the last saved revision. Stay returns to the workspace."
          : "Save stores this Pack draft. Discard removes the unsaved draft. Stay returns to setup."
        : current
          ? "This revision is saved. Choose Save, Discard, or Stay."
          : "No Pack draft has been created. Choose Save, Discard, or Stay.",
    ));
    const actions = node("div", undefined, "pack-actions");
    actions.append(actionButton("Stay", () => finishExitDecision(false), { focusKey: "cancel-close" }));
    actions.append(actionButton("Discard changes", () => { void discardBeforeExit(); }, {
      disabled: Boolean(busy),
      focusKey: "discard-close",
    }));
    actions.append(actionButton(
      current ? "Save and leave" : createOpen ? "Save and return" : "Save draft and leave",
      () => { void saveBeforeExit(); },
      {
        appearance: "primary",
        disabled: Boolean(busy),
        focusKey: "save-and-leave",
      },
    ));
    dialog.append(actions);
    host.append(dialog);
  }

  async function discardBeforeExit(): Promise<void> {
    if (busy) return;
    const task = current?.creationTask;
    if (task && (task.status === "running" || task.status === "paused")) {
      await stopCreationTask();
      if (current?.creationTask?.status !== "stopped") return;
    }
    const workspaceId = current?.workspaceId ?? iconSnapshot?.workspaceId ?? null;
    discardPackChatCanvasDrafts(workspaceId);
    if (candidateCanvasDraft?.workspaceId === workspaceId) candidateCanvasDraft = null;
    finishExitDecision(true);
  }

  function renderBriefEditor(host: HTMLElement, snapshot: PackWorkspaceSnapshotV1): void {
    const section = node("section", undefined, "pack-panel");
    section.setAttribute("aria-labelledby", "pack-brief-title");
    heading(section, "pack-brief-title", "Pack task Canvas");
    const draft = briefCanvasDraft?.workspaceId === snapshot.workspaceId ? briefCanvasDraft : null;
    const conflicts = draft ? briefCanvasConflicts(snapshot, draft) : [];
    const brief = snapshot.brief;
    const canvas = node("section", undefined, "pack-brief-cards");
    canvas.setAttribute("aria-label", "Pack task values");
    const identity = node("section", undefined, "pack-scope-card pack-scope-identity");
    identity.append(node("h3", brief.product.name), node("p", brief.request, "pack-panel-hint"));
    const surfaces = node("div", undefined, "pack-scope-chips");
    for (const surface of brief.surfaces) {
      const chip = node("span", undefined, "pack-removable-chip");
      chip.append(node("span", surface.description));
      const remove = node("button", "×");
      remove.type = "button";
      remove.setAttribute("aria-label", `Remove ${surface.description}`);
      remove.disabled = Boolean(busy);
      remove.addEventListener("click", () => {
        updateBriefCanvasDraft(snapshot, "surfaces", brief.surfaces
          .filter((item) => item.surfaceId !== surface.surfaceId)
          .map((item) => item.description).join("\n"));
        void saveBriefCanvasDraft();
      });
      chip.append(remove);
      surfaces.append(chip);
    }
    identity.append(surfaces);
    identity.append(actionButton("Refine in Chat", () => {
      options.onFocusPackChat?.("Refine this Pack brief, including its product name, request, and surfaces.", true);
    }, { disabled: Boolean(busy) || !options.onFocusPackChat }));
    canvas.append(identity);
    section.append(canvas);

    const referenceSection = node("section", undefined, "pack-canvas-references");
    referenceSection.append(node("h3", "References"));
    const references = (options.getPackReferences?.() ?? [])
      .filter((item) => snapshot.brief.sourceIds.includes(item.referenceId));
    const referenceList = node("ul", undefined, "pack-reference-list");
    for (const reference of references) {
      const item = node("li", undefined, "pack-reference-item");
      const chip = node("span", undefined, "pack-removable-chip");
      chip.append(node("span", reference.url));
      const remove = node("button", "×");
      remove.type = "button";
      remove.setAttribute("aria-label", `Remove ${reference.url}`);
      remove.addEventListener("click", () => {
        void (async () => {
          if (!await saveBriefCanvasDraft()) return;
          const currentBrief = current?.brief;
          if (!currentBrief) return;
          await saveCanvasBrief({
            ...currentBrief,
            sourceIds: currentBrief.sourceIds.filter((referenceId) => referenceId !== reference.referenceId),
          });
        })();
      });
      remove.disabled = Boolean(busy);
      chip.append(remove);
      item.append(chip);
      referenceList.append(item);
    }
    if (references.length) referenceSection.append(referenceList);
    else referenceSection.append(node("p", "No references are in the Pack scope."));
    referenceSection.append(actionButton("Add a reference in Pack Chat", () => {
      void (async () => {
        if (!await saveBriefCanvasDraft()) return;
        options.onFocusPackChat?.("Add a reference URL to this Pack.", true);
      })();
    }, { disabled: Boolean(busy) }));
    section.append(referenceSection);
    if (conflicts.length) {
      const conflict = node("section", undefined, "pack-canvas-conflict");
      conflict.setAttribute("role", "alert");
      conflict.append(node("h3", "Pack Chat changed values that you edited in the Canvas."));
      for (const field of conflicts) {
        const label = field === "productName" ? "Product name"
          : field === "request" ? "Creation request" : "Intended surfaces";
        const remote = field === "productName" ? snapshot.brief.product.name
          : field === "request" ? snapshot.brief.request
            : snapshot.brief.surfaces.map((surface) => surface.description).join("\n");
        const local = field === "productName" ? draft?.brief.product.name
          : field === "request" ? draft?.brief.request
            : draft?.brief.surfaces.map((surface) => surface.description).join("\n");
        conflict.append(
          node("h4", label),
          node("p", `Pack Chat: ${remote || "Not set"}`),
          node("p", `Canvas edit: ${local || "Not set"}`),
        );
      }
      conflict.append(
        actionButton("Use Pack Chat values", () => {
          briefCanvasDraft = null;
          setNotice("");
          render();
        }, { disabled: Boolean(busy) }),
        actionButton("Keep Canvas edits", () => { void saveBriefCanvasDraft(true); }, {
          disabled: Boolean(busy),
        }),
      );
      section.append(conflict);
    } else if (draft?.error) {
      section.append(
        node("p", draft.error, "pack-notice-error"),
        actionButton("Retry Canvas save", () => { void saveBriefCanvasDraft(); }, {
          disabled: Boolean(busy),
        }),
      );
    }
    host.append(section);
  }

  function renderCandidate(host: HTMLElement, snapshot: PackWorkspaceSnapshotV1): void {
    const inspect = node("details", undefined, "pack-inspect");
    inspect.append(node("summary", "Inspect source and structure"));
    const section = node("section", undefined, "pack-panel pack-candidate-editor");
    section.setAttribute("aria-labelledby", "pack-candidate-title");
    heading(section, "pack-candidate-title", "Candidate source and structure");
    if (!snapshot.candidate) {
      section.append(node("p", "No Pack candidate is available in this workspace."));
    } else {
      const candidate = snapshot.candidate;
      const draft = candidateCanvasDraft?.workspaceId === snapshot.workspaceId
        ? candidateCanvasDraft
        : null;
      section.append(
        node("p", `${candidate.output.identity.name} · v${candidate.output.identity.version}`,
          "pack-candidate-summary"),
        node("p", `${candidate.output.components.length} components · ${candidate.output.files.length} source files`,
          "pack-panel-hint"),
        actionButton("Refine candidate in Pack Chat", () =>
          options.onFocusPackChat?.("Describe the candidate change you want. Keep product identity and compatibility unchanged."),
        { disabled: Boolean(busy) || !options.onFocusPackChat }),
        node("p", "Describe candidate changes in Pack Chat or edit source files in this Canvas.",
          "pack-panel-hint"),
      );
      const components = node("ul", undefined, "pack-candidate-components");
      for (const component of candidate.output.components) {
        components.append(node("li", `${component.name} · ${component.sourceEntry}`));
      }
      section.append(components);
      const localFiles = new Set(draft?.files ?? []);
      candidate.output.files.forEach((file, index) => {
        const local = localFiles.has(file.path)
          ? draft?.candidate.files.find((item) => item.path === file.path)
          : null;
        section.append(canvasValue(
          `${file.role}: ${file.path}`,
          local?.content ?? file.content,
          `pack-candidate-file-${index}`,
          true,
          (value) => updateCandidateCanvasDraft(file.path, value),
          () => { void saveCandidateCanvasDraft(); },
        ));
        localFiles.delete(file.path);
      });
      for (const path of localFiles) {
        const local = draft?.candidate.files.find((file) => file.path === path);
        if (!local) continue;
        section.append(canvasValue(
          `${local.role}: ${local.path} (removed remotely)`,
          local.content,
          `pack-candidate-file-local-${local.path}`,
          true,
          (value) => updateCandidateCanvasDraft(local.path, value),
          () => { void saveCandidateCanvasDraft(); },
        ));
      }
      if (draft) {
        for (const path of candidateCanvasConflicts(snapshot, draft)) {
          const remote = candidate.output.files.find((file) => file.path === path);
          const local = draft.candidate.files.find((file) => file.path === path);
          const conflict = node("section", undefined, "pack-canvas-conflict");
          conflict.setAttribute("role", "alert");
          conflict.append(
            node("p", `Pack Chat changed ${path}.`),
            node("pre", remote?.content ?? "File removed from the candidate."),
            node("p", "Canvas edit"),
            node("pre", local?.content ?? ""),
            actionButton("Use Pack Chat value", () => {
              draft.files.delete(path);
              draft.baseFiles.delete(path);
              if (!draft.files.size) candidateCanvasDraft = null;
              draft.error = "";
              render();
            }, { disabled: Boolean(busy) }),
            actionButton("Keep Canvas value", () => {
              draft.baseFiles.set(path, remote ? structuredClone(remote) : undefined);
              draft.error = "";
              void saveCandidateCanvasDraft();
            }, { disabled: Boolean(busy) }),
          );
          section.append(conflict);
        }
        if (draft.error) section.append(node("p", draft.error, "pack-notice-error"));
      }
    }
    inspect.append(section);
    host.append(inspect);
  }

  function renderCreationTask(host: HTMLElement, snapshot: PackWorkspaceSnapshotV1): void {
    const section = node("section", undefined, "pack-panel pack-creation-task");
    section.setAttribute("aria-labelledby", "pack-creation-task-title");
    heading(section, "pack-creation-task-title", "Pack creation task");
    const task = snapshot.creationTask;
    if (!task) {
      section.append(node(
        "p",
        "One task saves the brief, prepares a Send review, creates the candidate, then saves, builds, and previews it.",
        "pack-panel-hint",
      ));
      section.append(actionButton("Start Pack creation", () => { void startCreationTask(); }, {
        appearance: "primary",
        disabled: Boolean(busy) || Boolean(snapshot.candidate) || !selectedModelId,
        title: !selectedModelId ? "Select an available model first." : undefined,
        focusKey: "start-creation-task",
      }));
      host.append(section);
      return;
    }

    const stageNames: Record<PackCreationTaskV1["stage"], string> = {
      "saving-brief": "Saving the brief",
      "preparing-send": "Preparing the Send review",
      "send-review": "Send review",
      generating: "Creating the candidate",
      "candidate-review": "Candidate review",
      "saving-candidate": "Saving the candidate",
      building: "Building the candidate",
      previewing: "Opening the preview",
      "preparing-icons": "Preparing icon assets",
      "checking-icons": "Checking icon assets",
      review: "Review",
    };
    section.append(node("p", `${stageNames[task.stage]} · ${task.status}`, "pack-model-state"));
    section.append(node("p", task.message, "pack-panel-hint"));

    if (task.status === "running" || task.status === "paused") {
      section.append(actionButton("Stop task", () => { void stopCreationTask(); }, {
        disabled: stoppingCreationTaskId === task.taskId,
        focusKey: "stop-creation-task",
      }));
    }
    if (task.status === "paused" && task.pauseReason !== "send-review") {
      const label = task.pauseReason === "candidate-review"
        ? "Continue to save, build, and preview"
        : task.pauseReason === "preview-review"
          ? "Retry preview"
          : "Check Send requirements again";
      section.append(actionButton(label, () => { void continueCreationTask(); }, {
        appearance: "primary",
        disabled: Boolean(busy),
        focusKey: "continue-creation-task",
      }));
    }
    if (task.status === "completed" && snapshot.preview.status === "ready") {
      section.append(node("p", "Preview is ready for review.", "pack-panel-hint"));
    }
    if (task.status === "failed" && !snapshot.candidate) {
      section.append(actionButton("Start a new task", () => { void startCreationTask(); }, {
        appearance: "primary",
        disabled: Boolean(busy) || !selectedModelId,
        focusKey: "restart-creation-task",
      }));
    }
    host.append(section);
  }

  function renderCopilotAndSend(host: HTMLElement, snapshot: PackWorkspaceSnapshotV1): void {
    const copilot = options.getCopilotState();
    const section = node("section", undefined, "pack-panel");
    section.setAttribute("aria-labelledby", "pack-send-title");
    heading(section, "pack-send-title", "Copilot and Send review");
    section.append(node("p", copilot.message, "pack-model-state"));
    const identity = copilot.account
      ? [copilot.account.login, copilot.account.host].filter(Boolean).join(" · ")
      : "Account identity is not reported.";
    section.append(node("p", `Account: ${identity}`, "pack-model-state"));

    const modelOptions = copilot.models.map((model) => ({ value: model.id, label: `${model.name} (${model.vendorGroup})` }));
    if (!modelOptions.some((model) => model.value === selectedModelId)) {
      selectedModelId = modelOptions.some((model) => model.value === copilot.selectedModelId)
        ? copilot.selectedModelId
        : "";
    }
    const row = node("div", undefined, "pack-model-row");
    row.append(node("span",
      selectedModelId
        ? `Model: ${modelOptions.find((item) => item.value === selectedModelId)?.label ?? selectedModelId}`
        : "Choose a model in the Chat composer.",
      "pack-model-state"));
    row.append(actionButton("Check account and models", () => { void refreshCopilot(); }, {
      disabled: Boolean(busy),
      focusKey: "check-models",
    }));
    section.append(row);

    const review = node("div", undefined, "pack-send-disclosure");
    review.append(node("h3", "What would be sent"));
    review.append(node("p", `Current brief: ${snapshot.brief.request}`, "pack-panel-hint"));
    if (sendDisclosure) {
      const currentBinding = packWorkspaceBinding(snapshot);
      const disclosureCurrent = sameBinding(sendDisclosure.binding, currentBinding) &&
        sendDisclosure.modelId === selectedModelId;
      const status = node(
        "p",
        sendDisclosure.canSend
          ? "Review the exact request, instructions, schema, and selected evidence before Send."
          : "This request cannot be sent. Resolve the blockers below.",
        sendDisclosure.canSend ? "pack-panel-hint" : "pack-notice-warning",
      );
      review.append(status);
      if (!disclosureCurrent) {
        review.append(node("p", "This review is stale. Prepare a new review before Send.", "pack-notice-warning"));
      }
      if (sendDisclosure.blockers.length) {
        const blockers = node("ul", undefined, "pack-finding-list");
        for (const blocker of sendDisclosure.blockers) blockers.append(node("li", blocker));
        review.append(blockers);
      }
      const requestDetails = node("details");
      requestDetails.append(node("summary", "Fixed instructions"));
      requestDetails.append(node("pre", sendDisclosure.instructions, "pack-disclosure-content"));
      review.append(requestDetails);
      const promptDetails = node("details");
      promptDetails.append(node("summary", "Exact prompt"));
      promptDetails.append(node("pre", sendDisclosure.prompt || "No prompt is available.", "pack-disclosure-content"));
      review.append(promptDetails);
      const schemaDetails = node("details");
      schemaDetails.append(node("summary", "Response schema"));
      schemaDetails.append(node(
        "pre",
        JSON.stringify(sendDisclosure.responseSchema, null, 2),
        "pack-disclosure-content",
      ));
      review.append(schemaDetails);

      const evidence = node("section", undefined, "pack-send-evidence");
      evidence.append(node("h4", `Selected evidence (${sendDisclosure.evidence.length})`));
      for (const [index, item] of sendDisclosure.evidence.entries()) {
        const details = node("details");
        details.append(node("summary", `Item ${index + 1} · ${item.representation} · ${item.byteCount} bytes`));
        details.append(node(
          "p",
          `${item.mimeType} · ${item.sentAs}` +
            (item.attachmentName ? ` · ${item.attachmentName}` : ""),
          "pack-evidence-meta",
        ));
        details.append(node(
          "p",
          `Evidence basis: ${item.suitability.establishes.join("; ") || "Not reported."}`,
          "pack-evidence-meta",
        ));
        if (item.suitability.limitations.length) {
          details.append(node(
            "p",
            `Limitations: ${item.suitability.limitations.join("; ")}`,
            "pack-evidence-meta",
          ));
        }
        if (item.blockers.length) {
          details.append(node("p", item.blockers.join(" "), "pack-notice-warning"));
        }
        if (!disclosureEvidenceCanBeReviewed(item)) {
          details.append(node(
            "p",
            "This file type has no safe preview here. Send stays disabled.",
            "pack-notice-warning",
          ));
        } else if (item.mimeType.startsWith("image/")) {
          const image = node("img", undefined, "pack-evidence-preview");
          image.alt = "Selected evidence preview";
          image.src = `data:${item.mimeType};base64,${item.contentBase64}`;
          details.append(image);
        } else {
          try {
            details.append(node("pre", decodeDisclosureText(item.contentBase64), "pack-disclosure-content"));
          } catch {
            details.append(node("p", "This text is not valid UTF-8. Send stays disabled.", "pack-notice-warning"));
          }
        }
        evidence.append(details);
      }
      review.append(evidence);

      const waitingForSendReview = snapshot.creationTask?.status === "paused" &&
        snapshot.creationTask.pauseReason === "send-review";
      if (waitingForSendReview) review.append(actionButton("Approve and send", () => {
        sendApprovalChecked = true;
        void continueCreationTask();
      }, {
        appearance: "primary",
        disabled: Boolean(busy) || !sendDisclosure.canSend ||
          !disclosureCurrent || disclosureHasUnsupportedEvidence,
        title: !sendDisclosure.canSend
          ? "Resolve the request blockers first."
          : disclosureHasUnsupportedEvidence
            ? "Review every selected evidence item before Send."
            : undefined,
        focusKey: "approve-send",
      }));
    }
    section.append(review);
    host.append(section);
  }

  function renderEvidence(host: HTMLElement, snapshot: PackWorkspaceSnapshotV1): void {
    const section = node("section", undefined, "pack-panel");
    section.setAttribute("aria-labelledby", "pack-evidence-title");
    const heading = node("div", undefined, "pack-evidence-heading");
    const evidenceTitle = node("h2", "Selected evidence");
    evidenceTitle.id = "pack-evidence-title";
    heading.append(evidenceTitle);
    heading.append(node("span", String(snapshot.selectedEvidence.length), "pack-muted"));
    section.append(heading);
    section.append(actionButton(evidenceLoading ? "Refreshing evidence…" : "Refresh evidence", () => {
      void refreshEvidence();
    }, { disabled: evidenceLoading || Boolean(busy), focusKey: "refresh-evidence" }));
    const references = (options.getPackReferences?.() ?? [])
      .filter((item) => snapshot.brief.sourceIds.includes(item.referenceId));
    const capture = node("section", undefined, "pack-capture-review");
    capture.append(node("h3", "Capture a saved reference"));
    const setupChange = latestAcceptedCaptureChange("capture-setup");
    const setup = setupChange?.kind === "capture-setup" ? setupChange : null;
    const setupKey = "capture:setup";
    const emptySetup = emptyPackChatCanvasChange(setupKey);
    const setupDraft = getPackChatCanvasDraft(setupKey);
    const setupValue = (field: string) => setupDraft?.fields.has(field)
      ? packChatCanvasFieldValue(setupDraft.change, field)
      : packChatCanvasFieldValue(setup ?? emptySetup, field);
    const referenceId = setupValue("referenceId");
    const surfaceId = setupValue("surfaceId");
    const profileId = setupValue("profileId");
    const setupCanvas = node("section", undefined, "pack-bound-canvas");
    setupCanvas.setAttribute("aria-label", "Reference capture task values");
    appendPackChatCanvasSelect(setupCanvas, setupKey, "referenceId", "Reference",
      "capture-reference-value", referenceId, references.map((item) => ({
        value: item.referenceId, label: item.url,
      })));
    appendPackChatCanvasSelect(setupCanvas, setupKey, "surfaceId", "Intended surface",
      "capture-surface-value", surfaceId, snapshot.brief.surfaces.map((item) => ({
        value: item.surfaceId, label: item.description,
      })));
    appendPackChatCanvasSelect(setupCanvas, setupKey, "profileId", "Render profile",
      "capture-profile-value", profileId, snapshot.brief.requestedCompatibility.renderProfiles.map((item) => ({
        value: item.profileId,
        label: `${item.width} × ${item.height} · ${item.theme} · ${item.uiScale}%`,
      })));
    appendPackChatCanvasField(setupCanvas, setupKey, "stateDescription", "Page state",
      "capture-page-state", true, setup, emptySetup);
    appendPackChatCanvasConflicts(setupCanvas, setupKey);
    capture.append(setupCanvas);
    const setupIsCurrent = setup?.kind === "capture-setup" &&
      references.some((item) => item.referenceId === setup.referenceId) &&
      snapshot.brief.surfaces.some((item) => item.surfaceId === setup.surfaceId) &&
      snapshot.brief.requestedCompatibility.renderProfiles.some((item) => item.profileId === setup.profileId);
    if (setupIsCurrent && setup?.kind === "capture-setup") {
      const reference = references.find((item) => item.referenceId === setup.referenceId)!;
      const surface = snapshot.brief.surfaces.find((item) => item.surfaceId === setup.surfaceId)!;
      const profile = snapshot.brief.requestedCompatibility.renderProfiles.find((item) =>
        item.profileId === setup.profileId)!;
      capture.append(
        node("p", `Reference: ${reference.url}`, "pack-panel-hint"),
        node("p", `Surface: ${surface.description}`, "pack-panel-hint"),
        node("p", `Profile: ${profile.width} × ${profile.height} · ${profile.theme} · ${profile.uiScale}%`,
          "pack-panel-hint"),
        node("p", `Page state: ${setup.stateDescription}`, "pack-panel-hint"),
      );
      if (!capturePreview) {
        if (options.getPackBrowserId?.()) {
          capture.append(actionButton("Capture page", () => { void captureReferenceEvidence(); }, {
            disabled: Boolean(busy),
            appearance: "primary",
            focusKey: "capture-reference",
          }));
        } else {
          capture.append(actionButton("Open selected reference", () => { void openReferenceForCapture(); }, {
            disabled: Boolean(busy) || !options.openReference,
            focusKey: "open-reference-for-capture",
          }));
        }
      }
    } else {
      capture.append(node(
        "p",
        references.length
          ? "Set the saved reference, surface, render profile, and page state in the Canvas or Pack Chat."
          : "Add a reference in Pack Chat before setting up a capture.",
        "pack-panel-hint",
      ));
      capture.append(actionButton("Set up capture in Pack Chat", () =>
        options.onFocusPackChat?.(references.length
          ? "Choose the saved reference, intended surface, render profile, and page state for capture."
          : "Add a reference in Pack Chat, then choose the intended surface, render profile, and page state for capture."),
      { disabled: Boolean(busy) || !options.onFocusPackChat }));
    }
    const captureRights = latestAcceptedCaptureChange("capture-rights");
    const rightsKey = "capture:rights";
    const emptyRights = emptyPackChatCanvasChange(rightsKey);
    const rightsCanvas = node("section", undefined, "pack-bound-canvas");
    rightsCanvas.setAttribute("aria-label", "Capture rights task values");
    appendPackChatCanvasField(rightsCanvas, rightsKey, "licenseText", "Capture license terms",
      "capture-rights-license", true, captureRights, emptyRights);
    appendPackChatCanvasField(rightsCanvas, rightsKey, "restrictions", "Capture permitted uses and restrictions",
      "capture-rights-restrictions", true, captureRights, emptyRights);
    appendPackChatCanvasField(rightsCanvas, rightsKey, "attribution", "Capture attribution",
      "capture-rights-attribution", true, captureRights, emptyRights);
    appendPackChatCanvasConflicts(rightsCanvas, rightsKey);
    capture.append(rightsCanvas);
    if (captureRights?.kind === "capture-rights") {
      capture.append(
        node("p", `License: ${captureRights.licenseText}`, "pack-panel-hint"),
        node("p", `Permitted uses and restrictions: ${captureRights.restrictions.join("; ")}`, "pack-panel-hint"),
        node("p", `Attribution: ${captureRights.attribution}`, "pack-panel-hint"),
      );
    } else {
      capture.append(
        node("p", "Describe the capture rights before acceptance.", "pack-panel-hint"),
        actionButton("Describe capture rights in Pack Chat", () =>
          options.onFocusPackChat?.("Describe the license, permitted uses, restrictions, and attribution for this capture."),
        { disabled: Boolean(busy) || !options.onFocusPackChat }),
      );
    }
      if (capturePreview) {
        const captureFrame = node("div", undefined,
          `pack-capture-frame${captureRedactionMode ? " is-redacting" : ""}`);
        captureFrame.tabIndex = 0;
        captureFrame.dataset.packFocus = "capture-frame";
        captureFrame.setAttribute("role", "group");
        captureFrame.setAttribute("aria-label", "Captured image redaction canvas");
        captureFrame.setAttribute("aria-keyshortcuts", "ArrowUp ArrowDown ArrowLeft ArrowRight Enter Space Escape");
        const image = node("img", undefined, "pack-evidence-preview");
        image.alt = "Captured reference page. Black areas are removed when saved.";
        image.src = `data:image/png;base64,${bytesToBase64(capturePreview.bytes)}`;
        captureFrame.append(image);
        const maskStyle = (mask: { x: number; y: number; width: number; height: number }) =>
          `left:${mask.x / capturePreview!.width * 100}%;top:${mask.y / capturePreview!.height * 100}%;` +
          `width:${mask.width / capturePreview!.width * 100}%;height:${mask.height / capturePreview!.height * 100}%;`;
        for (const mask of captureRedactions) {
          const overlay = node("span", undefined, "pack-redaction-mask");
          overlay.setAttribute("style", maskStyle(mask));
          overlay.setAttribute("aria-label", "Redacted area");
          captureFrame.append(overlay);
        }
        let dragStart: { x: number; y: number } | null = null;
        let dragOverlay: HTMLSpanElement | null = null;
        let keyboardPoint = { x: 0, y: 0 };
        let keyboardStart: { x: number; y: number } | null = null;
        const redactionStatus = node(
          "p",
          "Drag a private area or focus the image. Use arrow keys to move 4 pixels and Shift+arrow to move 10 pixels. Press Enter to set each corner; Escape cancels.",
          "pack-evidence-meta",
        );
        redactionStatus.setAttribute("role", "status");
        redactionStatus.setAttribute("aria-live", "polite");
        const pointerPoint = (event: PointerEvent) => {
          const bounds = captureFrame.getBoundingClientRect();
          return {
            x: Math.max(0, Math.min(capturePreview!.width, Math.round(
              bounds.width > 0 ? (event.clientX - bounds.left) * capturePreview!.width / bounds.width : 0,
            ))),
            y: Math.max(0, Math.min(capturePreview!.height, Math.round(
              bounds.height > 0 ? (event.clientY - bounds.top) * capturePreview!.height / bounds.height : 0,
            ))),
          };
        };
        const updateDragOverlay = (point: { x: number; y: number }) => {
          if (!dragStart || !dragOverlay) return;
          dragOverlay.setAttribute("style", maskStyle({
            x: Math.min(dragStart.x, point.x),
            y: Math.min(dragStart.y, point.y),
            width: Math.abs(point.x - dragStart.x),
            height: Math.abs(point.y - dragStart.y),
          }));
        };
        captureFrame.addEventListener("pointerdown", (event) => {
          if (!captureRedactionMode) return;
          const pointer = event as PointerEvent;
          dragStart = pointerPoint(pointer);
          dragOverlay = node("span", undefined, "pack-redaction-mask pack-redaction-draft");
          captureFrame.append(dragOverlay);
          updateDragOverlay(dragStart);
          pointer.preventDefault();
        });
        captureFrame.addEventListener("pointermove", (event) => {
          if (dragStart) updateDragOverlay(pointerPoint(event as PointerEvent));
        });
        captureFrame.addEventListener("pointerup", (event) => {
          if (!dragStart) return;
          const end = pointerPoint(event as PointerEvent);
          const mask = {
            x: Math.min(dragStart.x, end.x),
            y: Math.min(dragStart.y, end.y),
            width: Math.abs(end.x - dragStart.x),
            height: Math.abs(end.y - dragStart.y),
          };
          dragStart = null;
          dragOverlay?.remove();
          dragOverlay = null;
          if (!validCaptureMask(mask, capturePreview!.width, capturePreview!.height)) return;
          captureRedactions.push(mask);
          captureContentReviewed = false;
          render();
        });
        captureFrame.addEventListener("keydown", (event) => {
          if (!captureRedactionMode) return;
          if (event.key === "Escape") {
            keyboardStart = null;
            redactionStatus.textContent = "Redaction drawing canceled.";
            event.preventDefault();
            return;
          }
          const delta = event.shiftKey ? 10 : 4;
          const nextPoint = { ...keyboardPoint };
          if (event.key === "ArrowLeft") nextPoint.x -= delta;
          else if (event.key === "ArrowRight") nextPoint.x += delta;
          else if (event.key === "ArrowUp") nextPoint.y -= delta;
          else if (event.key === "ArrowDown") nextPoint.y += delta;
          else if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            if (!keyboardStart) {
              keyboardStart = keyboardPoint;
              redactionStatus.textContent =
                `First corner set at ${keyboardPoint.x}, ${keyboardPoint.y}. Move the cursor and press Enter to finish.`;
              return;
            }
            const mask = {
              x: Math.min(keyboardStart.x, keyboardPoint.x),
              y: Math.min(keyboardStart.y, keyboardPoint.y),
              width: Math.abs(keyboardPoint.x - keyboardStart.x),
              height: Math.abs(keyboardPoint.y - keyboardStart.y),
            };
            keyboardStart = null;
            if (!validCaptureMask(mask, capturePreview!.width, capturePreview!.height)) {
              redactionStatus.textContent = "Set corners at least 4 pixels apart and inside the image.";
              return;
            }
            captureRedactions.push(mask);
            captureContentReviewed = false;
            render();
            return;
          } else return;
          event.preventDefault();
          keyboardPoint = {
            x: Math.max(0, Math.min(capturePreview!.width, nextPoint.x)),
            y: Math.max(0, Math.min(capturePreview!.height, nextPoint.y)),
          };
          redactionStatus.textContent = keyboardStart
            ? `Second corner: ${keyboardPoint.x}, ${keyboardPoint.y}. Press Enter to finish.`
            : `First corner cursor: ${keyboardPoint.x}, ${keyboardPoint.y}. Press Enter to set it.`;
        });
        capture.append(captureFrame);
        const redactionControls = node("div", undefined, "pack-redaction-controls");
        redactionControls.append(node("h4", "Private areas in source pixels"));
        const masksValid = () => captureRedactions.every((mask) =>
          validCaptureMask(mask, capturePreview!.width, capturePreview!.height));
        const invalidateContentReview = (message: string) => {
          captureContentReviewed = false;
          redactionStatus.textContent = message;
        };
        captureRedactions.forEach((mask, index) => {
          const item = node("div", undefined, "pack-redaction-fields");
          item.append(
            node("span", `Private area ${index + 1}: ${mask.width} × ${mask.height} pixels.`),
            actionButton(`Remove private area ${index + 1}`, () => {
              captureRedactions.splice(index, 1);
              invalidateContentReview("Private area removed. Review the capture again before saving.");
              render();
            }, { disabled: Boolean(busy), focusKey: `remove-capture-redaction-${index}` }),
          );
          redactionControls.append(item);
        });
        redactionControls.append(redactionStatus);
        if (captureRedactions.length > 0) {
          redactionControls.append(actionButton("Clear redactions", () => {
            captureRedactions = [];
            invalidateContentReview("All private areas were removed. Review the capture again before saving.");
            render();
          }, { disabled: Boolean(busy), focusKey: "clear-capture-redactions" }));
        }
        capture.append(redactionControls);
        capture.append(actionButton(
          captureRedactionMode ? "Finish marking areas" : "Mark private areas",
          () => {
            captureRedactionMode = !captureRedactionMode;
            invalidateContentReview("Redaction mode changed. Review the capture again before saving.");
            render();
          },
          { disabled: Boolean(busy), focusKey: "toggle-capture-redaction" },
        ));
        if (captureRedactionMode) {
          capture.append(node("p", "Drag across each private area. Black areas are removed from the saved evidence.", "pack-panel-hint"));
        }
        capture.append(node(
          "p",
          `Captured ${new Date(capturePreview.capturedAt).toLocaleString()} · ${capturePreview.width} × ${capturePreview.height}. The capture is bound to the selected reference, surface, profile, and page state.`,
          "pack-evidence-meta",
        ));
        capture.append(node(
          "p",
          "Review the full capture. Mark each private area before you save the evidence.",
          "pack-notice-warning",
        ));
        const reviewActions = node("div", undefined, "pack-inline-actions");
        const contentAction = actionButton(
          captureContentReviewed ? "Capture review complete" : "Confirm capture review",
          () => {
            captureContentReviewed = true;
            render();
          },
          { disabled: Boolean(busy) || captureContentReviewed },
        );
        contentAction.setAttribute("aria-pressed", String(captureContentReviewed));
        reviewActions.append(contentAction);
        const modelAction = actionButton(
          captureAllowModelContext ? "Model use allowed" : "Allow reviewed model use",
          () => {
            captureAllowModelContext = !captureAllowModelContext;
            render();
          },
          { disabled: Boolean(busy) },
        );
        modelAction.setAttribute("aria-pressed", String(captureAllowModelContext));
        reviewActions.append(modelAction);
        capture.append(reviewActions);
        capture.append(actionButton("Confirm and add evidence", () => { void recordCaptureRights(); }, {
          appearance: "primary",
          disabled: Boolean(busy) || !captureContentReviewed || !masksValid() ||
            captureRights?.kind !== "capture-rights",
          focusKey: "record-capture-rights",
        }));
        capture.append(actionButton("Discard capture", () => { void discardBrowserCapture(); }, {
          disabled: Boolean(busy),
          focusKey: "discard-capture",
        }));
      }
    section.append(capture);
    if (evidenceItems.length === 0) {
      section.append(node("p", references.length > 0
        ? "No evidence is saved. Capture a reference page to add evidence."
        : "No evidence is saved. Add and save a reference before capture.", "pack-panel-hint"));
    } else {
      const list = node("ul", undefined, "pack-evidence-list");
      for (const evidenceItem of evidenceItems) {
        const receipt = evidenceItem.receipt;
        const item = node("li", undefined, "pack-evidence-item");
        const choice = actionButton(
          evidenceItem.selected ? `Selected: ${receipt.representation}` : `Use ${receipt.representation}`,
          () => { void selectEvidence(receipt.evidenceId, !evidenceItem.selected); },
          { disabled: Boolean(busy) },
        );
        choice.setAttribute("aria-pressed", String(evidenceItem.selected));
        item.append(choice);
        item.append(node(
          "p",
          evidenceItem.modelEligible
            ? "Available for reviewed model use."
            : "Local review only; this evidence cannot be sent to Copilot.",
          "pack-evidence-meta",
        ));
        const facts = [
          `Bytes: ${receipt.byteCount}`,
          `Review: ${receipt.review}`,
          `Rights: ${receipt.rights.status}`,
          ...(receipt.locator.kind === "public-url" ? [`Reference: ${receipt.locator.value}`] : []),
        ];
        for (const fact of facts) item.append(node("p", fact, "pack-evidence-meta"));
        for (const blocker of evidenceItem.blockers) item.append(node("p", blocker, "pack-notice-warning"));
        list.append(item);
      }
      section.append(list);
    }
    host.append(section);
  }

  function renderActivity(host: HTMLElement, snapshot: PackWorkspaceSnapshotV1): void {
    const section = node("section", undefined, "pack-panel");
    section.setAttribute("aria-labelledby", "pack-activity-title");
    heading(section, "pack-activity-title", "Plan and activity");
    if (snapshot.request) {
      section.append(node(
        "p",
        `Pack request ${snapshot.request.status}`,
      ));
    } else {
      section.append(node("p", "No Pack request is active."));
    }
    if (snapshot.plan) {
      const steps = node("ol", undefined, "pack-plan-list");
      for (const step of snapshot.plan.steps) {
        steps.append(node("li", `${step.description} · ${step.status}`));
      }
      section.append(steps);
    } else {
      section.append(node("p", "The workspace has not reported a plan."));
    }
    if (snapshot.progress.length) {
      const activity = node("ol", undefined, "pack-activity-list");
      for (const item of snapshot.progress) {
        activity.append(node("li", `${item.status}: ${item.message}`));
      }
      section.append(activity);
    }
    host.append(section);
  }

  function renderFindings(host: HTMLElement, snapshot: PackWorkspaceSnapshotV1): void {
    const section = node("section", undefined, "pack-panel");
    section.setAttribute("aria-labelledby", "pack-findings-title");
    heading(section, "pack-findings-title", "Findings");
    if (!snapshot.findings.length) {
      section.append(node("p", "The workspace has not reported findings."));
    } else {
      const list = node("ul", undefined, "pack-finding-list");
      for (const finding of snapshot.findings) {
        const item = node("li", `${finding.severity}: ${finding.message}`);
        item.dataset.severity = finding.severity;
        list.append(item);
      }
      section.append(list);
    }
    host.append(section);
  }

  function renderPackActions(host: HTMLElement, snapshot: PackWorkspaceSnapshotV1): void {
    const section = node("section", undefined, "pack-panel");
    section.setAttribute("aria-labelledby", "pack-actions-title");
    heading(section, "pack-actions-title", "Pack acceptance");
    if (snapshot.build) {
      section.append(node("p", packBuildStatusText(snapshot.build), "pack-build-status"));
      if (snapshot.build.status === "succeeded") {
        const outputs = node("ul", undefined, "pack-finding-list");
        for (const output of snapshot.build.outputs) {
          outputs.append(node("li", `${output.path} (${output.byteCount} bytes)`));
        }
        section.append(outputs);
      }
      if (snapshot.build.diagnostics.length > 0) {
        const diagnostics = node("ul", undefined, "pack-finding-list");
        for (const diagnostic of snapshot.build.diagnostics) {
          const line = diagnostic.line === null
            ? ""
            : `:${diagnostic.line}${diagnostic.column === null ? "" : `:${diagnostic.column}`}`;
          const location = diagnostic.path ? ` (${diagnostic.path}${line})` : "";
          const item = node("li", `${diagnostic.severity}: ${diagnostic.message}${location}`);
          item.dataset.severity = diagnostic.severity;
          diagnostics.append(item);
        }
        section.append(diagnostics);
      }
    }

    const acceptance = node("div", undefined, "pack-disabled-action");
    acceptance.append(actionButton("Review Pack acceptance", () => { void reviewLibraryAcceptance(); }, {
      disabled: Boolean(busy) || !snapshot.candidate,
      focusKey: "review-pack-acceptance",
    }));
    if (acceptancePreview) {
      if (acceptancePreview.canAccept && acceptancePreview.packageContentHash) {
        acceptance.append(node(
          "p",
          `Ready to accept version ${snapshot.candidate?.output.identity.version}.`,
          "pack-panel-hint",
        ));
        acceptance.append(actionButton("Accept this exact Pack version", () => { void acceptPack(); }, {
          disabled: Boolean(busy) || !sameBinding(acceptancePreview.binding, packWorkspaceBinding(snapshot)),
          appearance: "primary",
          focusKey: "accept-pack",
        }));
      } else {
        acceptance.append(node("p", "Pack acceptance is blocked.", "pack-notice-warning"));
        const blockers = node("ul", undefined, "pack-finding-list");
        for (const blocker of acceptancePreview.blockers) blockers.append(node("li", blocker));
        acceptance.append(blockers);
      }
    }
    if (acceptedPack) {
      acceptance.append(node(
        "p",
        `Accepted version ${acceptedPack.version}.`,
        "pack-panel-hint",
      ));
    }
    section.append(acceptance);
    host.append(section);
  }

  function renderDemoIntegration(host: HTMLElement, snapshot: PackWorkspaceSnapshotV1): void {
    const section = node("section", undefined, "pack-panel");
    section.setAttribute("aria-labelledby", "pack-demo-title");
    heading(section, "pack-demo-title", "Add an accepted Pack to a Demo cue");
    if (!acceptedPack) {
      section.append(node("p", "Review and accept a Pack version before you add it to a Demo cue.", "pack-panel-hint"));
    } else {
      section.append(node(
        "p",
        `Accepted version ${acceptedPack.version}.`,
        "pack-candidate-summary",
      ));
    }

    const target = options.getDemoTarget();
    if (!target) {
      section.append(node("p", "Open a saved Demo and edition to add a Pack component.", "pack-panel-hint"));
      host.append(section);
      return;
    }

    section.append(node("p", `${target.projectName} · ${target.editionName || "No edition selected"}`, "pack-panel-hint"));
    if (!target.canSave && target.blockedReason) {
      section.append(node("p", target.blockedReason, "pack-notice-warning"));
    }
    if (!target.editionId) {
      host.append(section);
      return;
    }
    if (target.cues.length === 0) {
      section.append(node("p", "This edition has no cues. Add a cue in the Demo editor first.", "pack-panel-hint"));
      host.append(section);
      return;
    }

    const cueOptions = target.cues.map((cue) => ({
      value: cue.id,
      label: cue.label,
    }));
    if (!target.cues.some((cue) => cue.id === selectedCueId)) selectedCueId = target.cues[0]!.id;
    section.append(segmentedField(
      "Demo cue",
      selectedCueId,
      cueOptions,
      (value) => { selectedCueId = value; render(); },
      Boolean(busy),
    ));

    const cue = target.cues.find((item) => item.id === selectedCueId);
    const component = snapshot.candidate?.output.components.find((item) => item.componentId === selectedComponentId);
    const candidateRef = acceptedPack && component ? {
      packId: acceptedPack.packId,
      packVersion: acceptedPack.version,
      componentId: component.componentId,
    } : null;
    const candidate = snapshot.candidate;
    const acceptedCandidateMatches = Boolean(acceptedPack && acceptedCandidate && candidate &&
      acceptedCandidate.candidateId === candidate.candidateId &&
      acceptedCandidate.revision === candidate.revision &&
      acceptedCandidate.contentHash === candidate.contentHash &&
      candidate.output.identity.packId === acceptedPack.packId &&
      candidate.output.identity.version === acceptedPack.version);
    const cueAlreadyMatches = candidateRef !== null &&
      samePackComponentRef(cue?.componentRef ?? null, candidateRef);
    const cueHasOtherPack = Boolean(cue?.componentRef && !cueAlreadyMatches);

    if (cue?.componentRef) {
      section.append(node(
        "p",
        cueAlreadyMatches
          ? "This saved cue already references the selected Pack component."
          : "This cue already has a Pack component. Choose a cue without a Pack component.",
        "pack-panel-hint",
      ));
    }
    if (!acceptedCandidateMatches && acceptedPack) {
      section.append(node("p", "The accepted Pack does not match the current candidate. Reopen or accept the matching candidate.", "pack-notice-warning"));
    }
    section.append(actionButton(
      cueAlreadyMatches ? "Pack reference already saved" : "Save Pack reference to cue",
      () => { void addAcceptedPackToDemo(); },
      {
        disabled: Boolean(busy) || !acceptedPack || !component || !target.canSave ||
          !candidateRef || !acceptedCandidateMatches || !cue || cueAlreadyMatches || cueHasOtherPack,
        appearance: "primary",
        focusKey: "save-pack-reference-to-demo",
      },
    ));
    section.append(node(
      "p",
      "This adds the accepted Pack version and component to the selected cue. Pack preview does not play the full saved Demo.",
      "pack-panel-hint",
    ));
    if (acceptedCandidateMatches && cueAlreadyMatches) {
      section.append(actionButton("Open component preview", () => { void openComponentPreview(); }, {
        disabled: Boolean(busy) || !selectedComponentId || !selectedProfileId ||
          snapshot.build?.status !== "succeeded",
        focusKey: "open-saved-pack-preview",
      }));
    }
    host.append(section);
  }

  function renderAcceptedLibrary(host: HTMLElement): void {
    const section = node("section", undefined, "pack-library-overview");
    section.setAttribute("aria-label", "Pack library");
    const loading = draftsLoading || iconDraftsLoading || acceptedLibraryLoading;
    const hasItems = savedDrafts.length > 0 || iconDrafts.length > 0 || acceptedPackRecords.length > 0;
    const hasErrors = Boolean(draftsError || iconDraftsError || acceptedPackError);
    if (loading && !hasItems) {
      const status = node("p", "Loading Packs…", "pack-panel-hint");
      status.setAttribute("role", "status");
      section.append(status);
    }

    if (draftsError) {
      const error = node("p", draftsError, "pack-notice-error");
      error.setAttribute("role", "alert");
      section.append(error, actionButton("Try again", () => { void refreshDrafts(); }, {
        disabled: draftsLoading || Boolean(busy),
        focusKey: "retry-drafts",
      }));
    }
    if (iconDraftsError) {
      const error = node("p", iconDraftsError, "pack-notice-error");
      error.setAttribute("role", "alert");
      section.append(error, actionButton("Try again", () => { void refreshIconDrafts(); }, {
        disabled: iconDraftsLoading || Boolean(busy),
        focusKey: "retry-icon-drafts",
      }));
    }
    if (acceptedPackError) {
      const error = node("p", acceptedPackError, "pack-notice-error");
      error.setAttribute("role", "alert");
      section.append(error, actionButton("Try again", () => { void refreshAcceptedLibrary(); }, {
        disabled: acceptedLibraryLoading || acceptedPackLoadingId !== null,
        focusKey: "retry-accepted-packs",
      }));
    }

    if (!loading && !hasItems && !hasErrors) {
      const empty = node("div", undefined, "pack-library-empty");
      empty.append(node(
        "p",
        "A Pack keeps reusable product screens, controls, or icons together. Create one, review it, and save it for your demos.",
      ));
      section.append(empty);
    } else if (hasItems) {
      const list = node("ul", undefined, "pack-library-list");
      for (const draft of savedDrafts) {
        const row = node("li", undefined, "pack-library-item");
        const details = node("div", undefined, "pack-library-item-details");
        if (draft.kind === "draft") {
          details.append(node("strong", draft.candidate?.name ?? draft.name));
          details.append(node("span", "Component Pack", "pack-library-kind"));
          details.append(node(
            "span",
            draft.candidate ? "Candidate saved" : "Draft saved",
            "pack-library-status",
          ));
          row.append(details, actionButton("Open draft", () => { void loadWorkspace(draft.workspaceId); }, {
            disabled: Boolean(busy) || Boolean(current) || Boolean(iconSnapshot),
            focusKey: `open-draft-${draft.workspaceId}`,
          }));
        } else if (draft.kind === "intake") {
          details.append(node("strong", draft.name));
          details.append(node("span", draft.intakeKind === "icons" ? "Icon collection setup" : "Pack setup", "pack-library-kind"));
          details.append(node("span", "Setup saved", "pack-library-status"));
          row.append(details, actionButton("Open setup", () => { void openPackIntake(draft.intakeId); }, {
            disabled: Boolean(busy) || Boolean(current) || Boolean(iconSnapshot),
            focusKey: `open-pack-intake-${draft.intakeId}`,
          }));
        } else {
          details.append(node("strong", draft.name || "Unreadable Pack draft"));
          details.append(node("span", "Component Pack", "pack-library-kind"));
          details.append(node("span", "Needs attention", "pack-library-status"));
          row.append(details, node("p", draft.diagnostic, "pack-notice-warning"));
        }
        list.append(row);
      }
      for (const draft of iconDrafts) {
        const row = node("li", undefined, "pack-library-item");
        const details = node("div", undefined, "pack-library-item-details");
        details.append(node("strong", draft.name || "Unreadable icon collection"));
        details.append(node("span", "Icon collection", "pack-library-kind"));
        if (draft.status === "invalid") {
          details.append(node("span", "Needs attention", "pack-library-status"));
          row.append(details, node(
            "p",
            draft.diagnostic ?? "This draft cannot be opened.",
            "pack-notice-warning",
          ));
        } else {
          details.append(node(
            "span",
            draft.candidateName ? "Candidate saved" : "Draft saved",
            "pack-library-status",
          ));
          row.append(details, actionButton("Open draft", () => { void loadIconCollection(draft.workspaceId); }, {
            disabled: Boolean(busy) || Boolean(current) || Boolean(iconSnapshot),
            focusKey: `open-icon-draft-${draft.workspaceId}`,
          }));
        }
        list.append(row);
      }
      for (const record of acceptedPackRecords) {
        const row = node("li", undefined, "pack-library-item");
        const details = node("div", undefined, "pack-library-item-details");
        const summary = acceptedPackSummaries.get(
          `${record.packId}@${record.version}:${record.contentHash}`,
        );
        details.append(node("strong", summary?.name ?? "Accepted Pack"));
        details.append(node("span", summary?.kind ?? "Pack", "pack-library-kind"));
        details.append(node(
          "span",
          `Accepted · version ${record.version} · ${new Date(record.acceptance.acceptedAt).toLocaleDateString()}`,
          "pack-library-status",
        ));
        row.append(details, actionButton(
          acceptedPackLoadingId === `${record.packId}@${record.version}` ? "Opening…" : "Open accepted Pack",
          () => { void openAcceptedPack(record); },
          {
            disabled: acceptedLibraryLoading || acceptedPackLoadingId !== null || Boolean(busy),
            focusKey: `open-library-pack-${record.packId}-${record.version}`,
          },
        ));
        list.append(row);
      }
      section.append(list);
    }

    const pack = acceptedPackDetails;
    const iconPack = acceptedIconPackDetails;
    if (pack) {
      section.append(node("h3", `${pack.name} · Version ${pack.record.version}`));
      section.append(node(
        "p",
        pack.product.name,
        "pack-panel-hint",
      ));
      const target = options.getDemoTarget();
      if (!target || target.cues.length === 0) {
        section.append(node("p", "Open a saved Demo with at least one cue to add a component.", "pack-panel-hint"));
      } else {
        if (!target.cues.some((cue) => cue.id === selectedCueId)) selectedCueId = target.cues[0]!.id;
        section.append(segmentedField(
          "Demo cue",
          selectedCueId,
          target.cues.map((cue) => ({ value: cue.id, label: cue.label })),
          (value) => { selectedCueId = value; render(); },
          Boolean(busy),
        ));
        if (!target.canSave && target.blockedReason) {
          section.append(node("p", target.blockedReason, "pack-notice-warning"));
        }
      }
      const cue = target?.cues.find((item) => item.id === selectedCueId);
      const components = node("ul", undefined, "pack-library-components");
      for (const component of pack.components) {
        const row = node("li", undefined, "pack-library-component");
        row.append(node("span", component.name));
        const ref = {
          packId: pack.record.packId,
          packVersion: pack.record.version,
          componentId: component.componentId,
        };
        const alreadySaved = samePackComponentRef(cue?.componentRef ?? null, ref);
        row.append(actionButton(
          alreadySaved ? "Already in this cue" : "Add to selected Demo cue",
          () => { void addReopenedPackToDemo(component.componentId); },
          {
            disabled: Boolean(busy) || !target?.canSave || !cue || Boolean(cue.componentRef),
            focusKey: `add-library-pack-${component.componentId}`,
          },
        ));
        components.append(row);
      }
      section.append(components);
    }
    if (iconPack) {
      const manifest: PackManifestV2IconCollection = iconPack.manifest;
      section.append(node("h3", `${manifest.identity.name} · version ${manifest.identity.version}`));
      section.append(node(
        "p",
        `${manifest.identity.product.name} · ${manifest.assets.length} icons`,
        "pack-panel-hint",
      ));
      section.append(node(
        "p",
        "This icon collection is saved as a reusable Pack resource. It has no components to add to a Demo cue.",
        "pack-panel-hint",
      ));
      const checks = node("ul", undefined, "pack-icon-checks");
      for (const check of manifest.validation) {
        checks.append(node("li", `${check.check}: ${check.status}`));
      }
      section.append(checks);
    }
    host.append(section);
  }

  async function createWorkspace(): Promise<void> {
    if (current || iconSnapshot || busy || !options.onCreatePackIntake) {
      setNotice("The Pack intake is no longer available.", true);
      render();
      return;
    }
    if (!await flushCanvasEdits()) return;
    const intake = options.getPackIntakeState?.();
    if (!intake) {
      setNotice("The Pack intake is no longer available.", true);
      render();
      return;
    }
    if (intake.kind === "components" &&
        (!intake.scope.productName.trim() || !intake.scope.surfaces.length)) {
      setNotice("Confirm a product name and at least one intended surface in the Canvas or Pack Chat before creating the Pack.", true);
      render();
      return;
    }
    if (intake.kind === "icons" &&
        (!intake.scope.productName.trim() || !intake.scope.version?.trim() ||
          !intake.scope.intendedContents?.trim())) {
      setNotice("Confirm the collection name, version, and intended contents in the Canvas or Pack Chat before creating it.", true);
      render();
      return;
    }
    const tokenGeneration = ++generation;
    busy = intake.kind === "icons" ? "Creating the icon collection…" : "Creating the Pack workspace…";
    setNotice("");
    render();
    try {
      const created = await options.onCreatePackIntake({
        intakeId: intake.intakeId,
        revision: intake.revision,
      });
      if (created.schemaVersion === 2) {
        installIconSnapshot(created);
        void refreshIconDrafts();
      } else {
        initializeOperationWorkspace(created, "saved", tokenGeneration);
        draftsLoaded = false;
        void refreshDrafts();
      }
      busy = "";
      render();
      if (current && selectedModelId) await startCreationTask();
    } catch (error) {
      if (mounted && generation === tokenGeneration) setNotice(errorText(error), true);
    } finally {
      if (mounted && generation === tokenGeneration) {
        busy = "";
        render();
        if (!current) void refreshDrafts();
      }
    }
  }

  async function retryPackIntakeMigration(): Promise<void> {
    const intake = options.getPackIntakeState?.();
    if ((!current && !iconSnapshot) || !intake || !options.onCreatePackIntake || busy) return;
    const token = operation();
    const tokenGeneration = generation;
    busy = "Saving Pack Chat history…";
    setNotice("");
    render();
    try {
      const snapshot = await options.onCreatePackIntake({
        intakeId: intake.intakeId,
        revision: intake.revision,
      });
      if (!operationIsCurrent(token)) return;
      if (current && snapshot.schemaVersion === 1 && snapshot.workspaceId === current.workspaceId) {
        installSnapshot(snapshot, "saved");
      } else if (iconSnapshot && snapshot.schemaVersion === 2 && snapshot.workspaceId === iconSnapshot.workspaceId) {
        installIconSnapshot(snapshot);
      } else {
        return;
      }
      setNotice("Pack Chat history saved.");
    } catch (error) {
      if (mounted && generation === tokenGeneration) setNotice(errorText(error), true);
    } finally {
      if (mounted && generation === tokenGeneration) {
        busy = "";
        render();
      }
    }
  }

  async function openPackIntake(intakeId: string): Promise<void> {
    if (current || iconSnapshot || busy || !options.onOpenPackIntake) return;
    const tokenGeneration = ++generation;
    busy = "Opening the saved Pack setup…";
    setNotice("");
    render();
    try {
      const state = await options.onOpenPackIntake(intakeId);
      if (!mounted || generation !== tokenGeneration) return;
      selectedKind = state.kind;
      iconMode = state.kind === "icons";
      createOpen = true;
    } catch (error) {
      if (mounted && generation === tokenGeneration) setNotice(errorText(error), true);
    } finally {
      if (mounted && generation === tokenGeneration) {
        busy = "";
        render();
      }
    }
  }

  async function loadWorkspace(workspaceId: string): Promise<void> {
    if (current || busy) return;
    const tokenGeneration = ++generation;
    busy = "Opening the saved Pack workspace…";
    setNotice("");
    render();
    try {
      const loaded = await options.api.loadPackWorkspace(workspaceId);
      if (!mounted || generation !== tokenGeneration) return;
      if (!loaded) {
        setNotice("This draft is no longer available. Refresh the draft list.", true);
        return;
      }

      initializeOperationWorkspace(loaded, loaded.candidate ? "saved" : "unknown", tokenGeneration);
    } catch (error) {
      if (mounted && generation === tokenGeneration) setNotice(errorText(error), true);
    } finally {
      if (mounted && generation === tokenGeneration) {
        busy = "";
        render();
      }
    }
  }

  async function refreshCurrent(): Promise<void> {
    if (!current || busy) return;
    const token = operation();
    busy = "Refreshing workspace state…";
    setNotice("");
    render();
    try {
      const latest = await options.api.getPackWorkspace();
      if (!operationIsCurrent(token)) return;
      if (!latest || latest.workspaceId !== token.workspaceId) {
        setNotice("This Pack workspace is no longer open. Your local edits are preserved.", true);
        return;
      }
      if (canReplacePackWorkspaceSnapshot(current, latest)) installSnapshot(latest);
      setNotice("Workspace state refreshed.");
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function refreshIconWorkspace(): Promise<void> {
    if (!iconSnapshot || busy) return;
    const token = iconOperation();
    busy = "Refreshing icon Pack state…";
    setNotice("");
    render();
    try {
      const latest = await options.api.getPackIconCollection();
      if (!iconOperationIsCurrent(token)) return;
      if (!latest || latest.workspaceId !== token.workspaceId) {
        setNotice("This icon Pack draft is no longer open. The saved draft remains in the list.", true);
        return;
      }
      installIconSnapshot(latest);
      setNotice("Icon Pack state refreshed.");
    } catch (error) {
      if (iconOperationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (iconOperationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function closeIconWorkspace(skipExitDecision = false): Promise<void> {
    if (!iconSnapshot || busy) return;
    if (!skipExitDecision && !await requestExitWorkspace()) return;
    const snapshot = iconSnapshot;
    const token = ++iconGeneration;
    busy = "Closing the saved icon Pack workspace…";
    setNotice("");
    render();
    try {
      await options.beforeCloseWorkspace?.();
      await options.api.closePackIconCollection(iconWorkspaceBinding(snapshot));
      if (!mounted || iconGeneration !== token || iconSnapshot?.workspaceId !== snapshot.workspaceId) return;
      iconSnapshot = null;
      resetWorkspaceEphemeralState();
      options.onWorkspaceChange?.(null);
      iconPreview = null;
      iconMode = false;
      createOpen = false;
      selectedKind = null;
      iconContentReviewed = false;
      iconAllowPackAsset = false;
      closeConfirmation = false;
      setNotice("Saved icon Pack draft closed.");
      void refreshIconDrafts();
    } catch (error) {
      if (mounted && iconGeneration === token) setNotice(errorText(error), true);
    } finally {
      if (mounted && iconGeneration === token) {
        busy = "";
        render();
        if (!iconSnapshot) {
          void refreshDrafts();
          void refreshIconDrafts();
          void refreshAcceptedLibrary();
        }
      }
    }
  }

  async function closeWorkspace(skipExitDecision = false): Promise<void> {
    if (!current || busy) return;
    if (!skipExitDecision && !await requestExitWorkspace()) return;
    const workspaceId = current.workspaceId;
    const revision = current.revision;
    const tokenGeneration = ++generation;
    busy = "Closing the Pack workspace…";
    setNotice("");
    render();
    try {
      await options.beforeCloseWorkspace?.();
      const owner = await options.api.packWorkspace.owner();
      if (!mounted || generation !== tokenGeneration || current?.workspaceId !== workspaceId ||
          current.revision !== revision || owner.workspaceId !== workspaceId || owner.revision !== revision) {
        throw new Error("The Pack workspace owner changed.");
      }
      if (!await options.api.closePackWorkspace(owner)) {
        throw new Error("The Pack workspace owner changed.");
      }
      if (!mounted || generation !== tokenGeneration || current?.workspaceId !== workspaceId) return;
      closedWorkspaceIds.add(workspaceId);
      current = null;
      resetWorkspaceEphemeralState();
      createOpen = false;
      selectedKind = null;
      iconMode = false;
      options.onWorkspaceChange?.(null);
      allowInitialSnapshot = false;
      candidateSaved = "unknown";
      acceptancePreview = null;
      acceptedPack = null;
      acceptedCandidate = null;
      evidenceItems = [];
      sendDisclosure = null;
      sendApprovalChecked = false;
      disclosureHasUnsupportedEvidence = false;
      closeConfirmation = false;
      setNotice("Pack workspace closed.");
    } catch (error) {
      if (mounted && generation === tokenGeneration) setNotice(errorText(error), true);
    } finally {
      if (mounted && generation === tokenGeneration) {
        busy = "";
        render();
        if (!current) {
          void refreshDrafts();
          void refreshIconDrafts();
          void refreshAcceptedLibrary();
        }
      }
    }
  }

  async function refreshCopilot(): Promise<void> {
    if (busy) return;
    const token = operation();
    busy = "Checking account and model availability…";
    setNotice("");
    render();
    try {
      await options.refreshCopilot();
      if (!operationIsCurrent(token)) return;
      const state = options.getCopilotState();
      if (!state.models.some((model) => model.id === selectedModelId)) {
        selectedModelId = state.selectedModelId;
      }
      setNotice(state.message, !state.ready);
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  const unsubscribe = options.api.onPackWorkspaceChanged(receiveSnapshot);
  const unsubscribeIcon = options.api.onPackIconCollectionChanged(receiveIconSnapshot);
  options.registerExitGuard?.(requestExitWorkspace);
  void refreshDrafts();
  void refreshIconDrafts();
  void refreshAcceptedLibrary();
  void options.api.getPackIconCollection().then((snapshot) => {
    if (!mounted) return;
    loading = false;
    if (snapshot && !iconSnapshot && !current) {
      installIconSnapshot(snapshot);
    } else if (snapshot && current) {
      setNotice("A component Pack and an icon Pack are both open. Close one workspace before continuing.", true);
    }
    render();
  }).catch((error: unknown) => {
    if (!mounted) return;
    loading = false;
    setNotice(errorText(error), true);
    render();
  });
  void options.api.getPackWorkspace().then((snapshot) => {
    if (!mounted) return;
    loading = false;
    if (snapshot && iconSnapshot) {
      setNotice("A component Pack and an icon Pack are both open. Close one workspace before continuing.", true);
    } else if (snapshot && !current && allowInitialSnapshot && !closedWorkspaceIds.has(snapshot.workspaceId)) {
      installSnapshot(snapshot, "unknown");
      void refreshEvidence();
    } else if (snapshot && current && snapshot.workspaceId === current.workspaceId &&
      canReplacePackWorkspaceSnapshot(current, snapshot)) {
      installSnapshot(snapshot);
    }
    render();
  }).catch((error: unknown) => {
    if (!mounted) return;
    loading = false;
    setNotice(errorText(error), true);
    render();
  });

  render();
  const dispose = () => {
    mounted = false;
    for (const url of iconThumbnailUrls.values()) {
      if (url.startsWith("blob:")) URL.revokeObjectURL(url);
    }
    iconThumbnailUrls.clear();
    iconThumbnailRequests.clear();
    iconTileNodes.clear();
    generation += 1;
    iconGeneration += 1;
    options.registerExitGuard?.(null);
    resolveExitDecision?.(false);
    resolveExitDecision = null;
    exitDecision = null;
    unsubscribe();
    unsubscribeIcon();
    previewSettingsControl.dispose();
    previewLayoutObserver?.disconnect();
    previewLayoutTarget = null;
    previewLayoutEnabled = false;
    window.removeEventListener("resize", updatePackPreviewLayout);
    window.removeEventListener("scroll", updatePackPreviewLayout, true);
    window.removeEventListener("focus", updatePackPreviewLayout);
    document.removeEventListener("visibilitychange", updatePackPreviewLayout);
    void options.api.setPackPreviewLayout({
      schemaVersion: 1,
      visible: false,
      bounds: { x: 0, y: 0, width: 0, height: 0 },
    }).catch(() => undefined);
  };
  dispose.refresh = render;
  dispose.openIntake = () => {
    const intake = options.getPackIntakeState?.() ?? null;
    if (current || iconSnapshot || !intake) return;
    createOpen = true;
    selectedKind = intake.kind;
    iconMode = intake.kind === "icons";
    render();
  };
  dispose.openWorkspace = (snapshot: PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2) => {
    generation += 1;
    iconGeneration += 1;
    if (
      (current && current.workspaceId !== snapshot.workspaceId) ||
      (iconSnapshot && iconSnapshot.workspaceId !== snapshot.workspaceId)
    ) resetWorkspaceEphemeralState();
    if (snapshot.schemaVersion === 2) {
      if (current) current = null;
      if (iconSnapshot !== snapshot) installIconSnapshot(snapshot);
    } else {
      if (iconSnapshot) iconSnapshot = null;
      if (current !== snapshot) initializeOperationWorkspace(snapshot, "saved", generation);
    }
    busy = "";
    createOpen = false;
    selectedKind = null;
    closeConfirmation = false;
    render();
  };
  dispose.openIconRightsReview = (assetId: string) => {
    if (!iconSnapshot?.assets.some((asset) => asset.assetId === assetId)) return false;
    openIconRightsReview([assetId]);
    render();
    window.setTimeout(() => {
      Array.from(root.querySelectorAll<HTMLElement>("[data-pack-focus]"))
        .find((element) => element.dataset.packFocus === "rights-license-terms")
        ?.focus({ preventScroll: false });
    }, 0);
    return true;
  };
  dispose.flushCanvasEdits = flushCanvasEdits;
  return dispose;
}
