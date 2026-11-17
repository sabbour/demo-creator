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
    | "startPackIconCreationTask"
    | "stopPackIconCreationTask"
    | "previewPackIcon"
    | "readPackIconPreview"
    | "acceptPackIconCollection"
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
  onFocusPackChat?(context?: string): void;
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
  beforeCloseWorkspace?(): Promise<void>;
  registerExitGuard?(guard: (() => Promise<boolean>) | null): void;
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

function selectField(
  labelText: string,
  value: string,
  options: Array<{ value: string; label: string }>,
  onChange: (value: string) => void,
  disabled = false,
): HTMLLabelElement {
  const label = node("label", undefined, "pack-field");
  const title = node("span", labelText);
  const select = node("select");
  select.dataset.packFocus = labelText.toLowerCase().replaceAll(" ", "-");
  select.disabled = disabled;
  for (const option of options) {
    const entry = node("option", option.label);
    entry.value = option.value;
    entry.selected = option.value === value;
    select.append(entry);
  }
  select.addEventListener("change", () => onChange(select.value));
  label.append(title, select);
  return label;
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
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error &&
      typeof error.message === "string") return error.message;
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

export type PackCreatorDisposer = (() => void) & { refresh(): void };

export function mountPackCreator(root: HTMLElement, options: PackCreatorOptions): PackCreatorDisposer {
  let mounted = true;
  let generation = 0;
  let current: PackWorkspaceSnapshotV1 | null = null;
  let canvasEditBoundary: Promise<void> | null = null;
  let iconSnapshot: PackIconCollectionWorkspaceSnapshotV2 | null = null;
  let iconMode = false;
  let createOpen = false;
  let selectedKind: "components" | "icons" | null = null;
  let iconGeneration = 0;
  let iconContentReviewed = false;
  let iconAllowPackAsset = false;
  let iconDrafts: PackIconCollectionDraftListItemV2[] = [];
  let iconDraftsLoading = false;
  let iconDraftsError = "";
  let iconPreview: { assetId: string; dataUrl: string } | null = null;
  let acceptedIconPackDetails: NonNullable<Awaited<ReturnType<DesktopApi["loadAcceptedPackIconCollection"]>>> | null = null;
  const previewSettingsControl = createPackPreviewSettingsControl(options.api);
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
  let exitDecision: Promise<boolean> | null = null;
  let resolveExitDecision: ((allow: boolean) => void) | null = null;
  let selectedModelId = options.getCopilotState().selectedModelId;
  const closedWorkspaceIds = new Set<string>();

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

  async function applyCanvasChatChange(
    change: PackChatWorkspaceChangeV1 | PackIconChatChangeV2,
    summary: string,
  ): Promise<void> {
    const snapshot = current ?? iconSnapshot;
    if (!snapshot || busy) return;
    busy = "Updating Pack task values…";
    setNotice("");
    render();
    try {
      await beforeCanvasEdit();
      const state = await options.api.updatePackChatFromCanvas({
        binding: current ? packWorkspaceBinding(current) : iconWorkspaceBinding(iconSnapshot!),
        summary,
        change,
      });
      options.onPackChatStateChange?.(state);
      setNotice("Pack task values updated in the Canvas.");
    } catch (error) {
      setNotice(errorText(error), true);
    } finally {
      busy = "";
      render();
    }
  }

  async function saveCanvasBrief(brief: PackBriefV1): Promise<void> {
    if (!current || busy) return;
    await beforeCanvasEdit();
    const token = operation();
    const binding = packWorkspaceBinding(current);
    busy = "Saving Pack brief edits…";
    setNotice("");
    render();
    try {
      const updated = await options.api.sendPackCreatorCommand({
        schemaVersion: 1,
        kind: "update-brief",
        binding,
        brief,
      });
      if (!operationIsCurrent(token)) return;
      candidateSaved = "unsaved";
      installSnapshot(updated);
      setNotice("Pack brief updated in the Canvas.");
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function saveCanvasCandidate(candidate: PackCandidateOutputV1): Promise<void> {
    if (!current?.candidate || busy) return;
    await beforeCanvasEdit();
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
      if (!operationIsCurrent(token)) return;
      candidateSaved = "unsaved";
      installSnapshot(updated);
      setNotice("Candidate updated in the Canvas.");
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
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
    kind: "set-source-label" | "review-rights",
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
    if (iconSnapshot && iconSnapshot.workspaceId !== snapshot.workspaceId) return;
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
    if (!snapshot.assets.some((asset) => asset.assetId === iconPreview?.assetId)) iconPreview = null;
    options.onWorkspaceChange?.(snapshot);
  }

  function receiveIconSnapshot(snapshot: PackIconCollectionWorkspaceSnapshotV2): void {
    if (!mounted || iconSnapshot?.workspaceId !== snapshot.workspaceId) return;
    installIconSnapshot(snapshot);
    render();
  }

  function setNotice(message: string, isError = false): void {
    notice = message;
    noticeIsError = isError;
  }

  function hasUnsavedWorkspaceChanges(): boolean {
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

  async function requestExitWorkspace(): Promise<boolean> {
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
    const sourceChange = latestAcceptedIconChange("set-source-label");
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

  async function reviewIconRights(assetId: string): Promise<void> {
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
    if (!iconSnapshot?.creationTask || busy) return;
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

  async function previewIcon(assetId: string, variant: "original" | "packaged"): Promise<void> {
    if (!iconSnapshot || busy) return;
    const token = iconOperation();
    busy = "Preparing the inert icon preview…";
    setNotice("");
    render();
    try {
      const binding = iconWorkspaceBinding(iconSnapshot);
      const handle = await options.api.previewPackIcon({ binding, assetId, variant });
      const result = await options.api.readPackIconPreview({ binding, handleId: handle.handleId });
      if (!iconOperationIsCurrent(token)) return;
      iconPreview = {
        assetId,
        dataUrl: `data:${result.mime};base64,${bytesToBase64(result.bytes)}`,
      };
      setNotice("Inert preview ready.");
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
    if (!snapshot || !candidate || !packageContentHash || busy) return;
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
    const focus = focusState();
    root.replaceChildren();
    root.className = "pack-creator";

    const pageHeader = node("header", undefined, "pack-creator-header");
    const titleBlock = node("div");
    const title = node(
      "h1",
      current?.brief.product.name ?? iconSnapshot?.brief.product.name ?? (createOpen ? "New Pack" : "Packs"),
    );
    title.tabIndex = -1;
    titleBlock.append(title);
    if (!current && !iconSnapshot) {
      titleBlock.append(node(
        "p",
        createOpen
          ? selectedKind === "icons"
            ? "Review the icon collection details before saving a draft."
            : "Describe the Pack in Chat, then confirm its scope in the Canvas."
          : "Create reusable product screens, controls, or icon collections for your demos.",
        "pack-intro",
      ));
    }
    pageHeader.append(titleBlock);
    if (!current && !iconSnapshot && !createOpen) {
      pageHeader.append(actionButton("New Pack", () => {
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
        void options.onStartPackIntake?.("components").then(() => render()).catch((error: unknown) => {
          setNotice(errorText(error), true);
          render();
        });
      }, {
        appearance: "primary",
        disabled: Boolean(busy),
        focusKey: "new-pack",
      }));
      pageHeader.append(actionButton("New icon collection", () => {
        if (!options.getCopilotState().ready) {
          setNotice("Connect Copilot to continue setup.", true);
          render();
          return;
        }
        createOpen = true;
        selectedKind = "icons";
        iconMode = true;
        setNotice("");
        render();
        void options.onStartPackIntake?.("icons").then(() => render()).catch((error: unknown) => {
          setNotice(errorText(error), true);
          render();
        });
      }, {
        disabled: Boolean(busy),
        focusKey: "new-icon-collection",
      }));
    } else if (createOpen && !current && !iconSnapshot) {
      pageHeader.append(actionButton("Cancel", () => { void cancelCreate(); }, {
        disabled: Boolean(busy),
        focusKey: "cancel-create",
      }));
    } else if (current || iconSnapshot) {
      pageHeader.append(actionButton("Back to Packs", () => {
        if (iconSnapshot) void closeIconWorkspace();
        else void closeWorkspace();
      }, {
        disabled: Boolean(busy),
        focusKey: "close-workspace",
      }));
    }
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
    } else if (iconSnapshot) {
      renderIconWorkspace(root);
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

    const section = node("section", undefined, "pack-create-view pack-panel");

    if (selectedKind === null) {
      selectedKind = "components";
    }
    const intake = options.getPackIntakeState?.() ?? null;
    const copilotReady = options.getCopilotState().ready;
    if (!copilotReady) {
      const connection = node("p", "Connect Copilot to continue setup.", "pack-notice-error");
      connection.setAttribute("role", "alert");
      section.append(connection);
    }
    section.append(node("h2", selectedKind === "icons" ? "Icon collection scope" : "Pack scope"));
    section.append(node(
      "p",
      selectedKind === "icons"
        ? "Describe the collection in Pack Chat. Review its confirmed scope here before creating the icon Pack."
        : "Describe the Pack in Chat. Review its confirmed scope here before creating the Pack.",
      "pack-field-help",
    ));
    const scope = node("section", undefined, "pack-intake-scope");
    const product = textField("Product", intake?.scope.productName ?? "", {
      disabled: Boolean(busy),
      maxLength: 120,
      focusKey: "pack-intake-product-name",
    });
    product.input.id = "pack-create-product-name";
    scope.append(product.label);
    let surfaceField: HTMLTextAreaElement | null = null;
    let versionField: HTMLInputElement | null = null;
    let contentsField: HTMLTextAreaElement | null = null;
    if (selectedKind === "icons") {
      const version = textField("Version", intake?.scope.version ?? "", {
        disabled: Boolean(busy),
        maxLength: 128,
        focusKey: "pack-intake-version",
      });
      const contents = textField("Intended contents", intake?.scope.intendedContents ?? "", {
        multiline: true,
        rows: 3,
        disabled: Boolean(busy),
        maxLength: 4096,
        focusKey: "pack-intake-contents",
      });
      versionField = version.input as HTMLInputElement;
      contentsField = contents.input as HTMLTextAreaElement;
      version.input.id = "pack-create-version";
      contents.input.id = "pack-create-intended-contents";
      scope.append(version.label, contents.label);
    } else {
      const surfaces = textField("Intended surfaces", intake?.scope.surfaces.join("\n") ?? "", {
        multiline: true,
        rows: 4,
        disabled: Boolean(busy),
        maxLength: 64 * 2048,
        focusKey: "pack-intake-surfaces",
      });
      surfaceField = surfaces.input as HTMLTextAreaElement;
      surfaces.input.id = "pack-create-surfaces";
      scope.append(surfaces.label);
    }
    const references = textField("Reference URLs", intake?.scope.references.join("\n") ?? "", {
      multiline: true,
      rows: 3,
      disabled: Boolean(busy),
      maxLength: 64 * 2048,
      focusKey: "pack-intake-references",
    });
    references.input.id = "pack-create-references";
    scope.append(references.label);
    section.append(scope);
    section.append(node("p", "Pack Chat and these Canvas values share the current scope.", "pack-field-help"));
    section.append(actionButton("Apply scope edits", () => {
      if (!intake || !options.onUpdatePackIntakeScope || busy) return;
      const updatedScope: PackIntakeScopeV1 = {
        ...intake.scope,
        productName: product.input.value,
        references: lines(references.input.value),
        ...(selectedKind === "icons"
          ? {
              version: versionField?.value ?? "",
              intendedContents: contentsField?.value ?? "",
            }
          : {
              surfaces: lines(surfaceField?.value ?? ""),
            }),
      };
      void (async () => {
        busy = "Updating Pack scope…";
        setNotice("");
        render();
        try {
          await options.onUpdatePackIntakeScope!({
            intakeId: intake.intakeId,
            revision: intake.revision,
            scope: updatedScope,
          });
          setNotice("Pack scope updated.");
        } catch (error) {
          setNotice(errorText(error), true);
        } finally {
          busy = "";
          render();
        }
      })();
    }, { disabled: Boolean(busy) || !intake || !options.onUpdatePackIntakeScope }));
    const createActions = node("div", undefined, "pack-actions");
    const canCreate = selectedKind === "icons"
      ? Boolean(intake?.scope.productName.trim() && intake.scope.version?.trim() &&
        intake.scope.intendedContents?.trim())
      : Boolean(intake?.scope.productName.trim() && intake.scope.surfaces.length);
    createActions.append(actionButton(
      selectedKind === "icons" ? "Create icon collection" : "Create Pack",
      () => { void createWorkspace(); },
      {
      appearance: "primary",
      disabled: Boolean(busy || !copilotReady || !canCreate || !options.onCreatePackIntake),
      focusKey: selectedKind === "icons" ? "create-icon-collection" : "create-pack",
    }));
    section.append(createActions);
    host.append(section);
  }

  function renderIconWorkspace(host: HTMLElement): void {
    if (!iconSnapshot) return;
    const snapshot = iconSnapshot;
    const toolbar = node("section", undefined, "pack-workspace-toolbar");
    const identity = node("div");
    identity.append(node("p", `${snapshot.brief.version} · icon collection`, "pack-muted"));
    toolbar.append(identity);
    toolbar.append(actionButton("Refresh icon draft", () => { void refreshIconWorkspace(); }, {
      disabled: Boolean(busy),
      focusKey: "refresh-icon-workspace",
    }));
    host.append(toolbar);

    if (closeConfirmation) renderCloseConfirmation(host);

    const columns = node("div", undefined, "pack-workspace-columns");
    const primary = node("div", undefined, "pack-primary-column");
    const review = node("aside", undefined, "pack-review-column");

    const sourcePanel = node("section", undefined, "pack-panel");
    heading(sourcePanel, "pack-icon-sources-title", "Original icon files");
    sourcePanel.append(node(
      "p",
      "Choose source files from your device. The app keeps the original bytes and checks each file before it enters the Pack.",
      "pack-panel-hint",
    ));
    const sourceChange = latestAcceptedIconChange("set-source-label");
    const sourceField = textField("Icon source", sourceChange?.kind === "set-source-label"
      ? sourceChange.sourceLabel
      : "", { maxLength: 2048, disabled: Boolean(busy), focusKey: "icon-source-label" });
    const saveSource = actionButton("Apply source", () => {
      void applyCanvasChatChange(
        { kind: "set-source-label", sourceLabel: sourceField.input.value.trim() },
        "Set the icon source label",
      );
    }, { disabled: Boolean(busy) || !sourceField.input.value.trim() });
    sourceField.input.addEventListener("input", () => {
      saveSource.disabled = Boolean(busy) || !sourceField.input.value.trim();
    });
    sourcePanel.append(sourceField.label, saveSource);
    sourcePanel.append(node("p",
      sourceChange?.kind === "set-source-label"
        ? `Source: ${sourceChange.sourceLabel}`
        : "Set the icon source in the Canvas or Pack Chat before choosing files.",
      "pack-panel-hint",
    ));
    sourcePanel.append(actionButton("Choose icon files", () => { void addIconFiles(); }, {
      disabled: Boolean(busy) || sourceChange?.kind !== "set-source-label",
      focusKey: "choose-icon-files",
    }));
    if (!snapshot.assets.length) {
      sourcePanel.append(node("p", "No icon files have been added.", "pack-panel-hint"));
    } else {
      const list = node("ul", undefined, "pack-icon-asset-list");
      for (const asset of snapshot.assets) {
        const row = node("li", undefined, "pack-icon-asset");
        const label = node("label", undefined, "pack-icon-asset-select");
        const checkbox = node("input");
        checkbox.type = "checkbox";
        checkbox.checked = asset.selected;
        checkbox.disabled = Boolean(busy);
        checkbox.setAttribute("aria-label", `Include ${asset.name}`);
        checkbox.addEventListener("change", () => {
          void selectIconAssets(asset.assetId, checkbox.checked);
        });
        label.append(checkbox, node("strong", asset.name));
        row.append(label);
        row.append(node(
          "p",
          `${asset.mime} · ${asset.receipt.byteCount.toLocaleString()} bytes · safety ${asset.safety.status}`,
          "pack-panel-hint",
        ));
        row.append(node(
          "p",
          asset.receipt.review === "reviewed"
            ? "Source content and rights reviewed."
            : "Source content and rights need review.",
          "pack-panel-hint",
        ));
        const actions = node("div", undefined, "pack-inline-actions");
        actions.append(actionButton("Preview original", () => {
          void previewIcon(asset.assetId, "original");
        }, { disabled: Boolean(busy) || asset.safety.status !== "passing" }));
        if (snapshot.candidate) {
          actions.append(actionButton("Preview packaged icon", () => {
            void previewIcon(asset.assetId, "packaged");
          }, { disabled: Boolean(busy) || !asset.selected }));
        }
        row.append(actions);
        list.append(row);
      }
      sourcePanel.append(list);
    }

    if (iconPreview) {
      const asset = snapshot.assets.find((entry) => entry.assetId === iconPreview!.assetId);
      if (asset) {
        const preview = node("figure", undefined, "pack-icon-preview");
        const image = node("img");
        image.src = iconPreview.dataUrl;
        image.alt = `Inert preview of ${asset.name}`;
        image.loading = "lazy";
        preview.append(image, node("figcaption", `${asset.name} · inert preview`));
        sourcePanel.append(preview);
      }
    }
    primary.append(sourcePanel);

    const selectedAssets = snapshot.assets.filter((asset) => asset.selected);
    const rightsComplete = selectedAssets.length > 0 &&
      selectedAssets.every((asset) => asset.receipt.review === "reviewed" &&
        asset.receipt.rights.status === "reviewed" && asset.rightsLicenseHash !== null);
    if (selectedAssets.length) {
      const rightsPanel = node("section", undefined, "pack-panel");
      heading(rightsPanel, "pack-icon-rights-title", "Review source rights");
      rightsPanel.append(node(
        "p",
        "Review the source content and license terms for each selected icon. Record the permitted use and attribution.",
        "pack-panel-hint",
      ));
      const rightsReviewButtons: Array<{
        button: HTMLButtonElement;
        assetId: string;
        reason: HTMLElement;
      }> = [];
      const rightsReason = (assetId: string) => {
        if (busy) return `Wait for the current action: ${busy}`;
        if (latestAcceptedIconChange("review-rights", assetId)?.kind !== "review-rights") {
          return "Enter these rights in the Canvas or Pack Chat and accept the change.";
        }
        if (!iconContentReviewed) return "Review the source content and confirm Pack use.";
        if (!iconAllowPackAsset) return "Confirm that you can include this icon in the Pack.";
        return "";
      };
      const updateRightsReviewButtons = () => {
        for (const item of rightsReviewButtons) {
          const reason = rightsReason(item.assetId);
          item.button.disabled = Boolean(reason);
          item.reason.textContent = reason;
          item.reason.hidden = !reason;
        }
      };
      const contentReviewed = node("label", undefined, "pack-check-field");
      const contentCheckbox = node("input");
      contentCheckbox.type = "checkbox";
      contentCheckbox.checked = iconContentReviewed;
      contentCheckbox.disabled = Boolean(busy);
      contentCheckbox.addEventListener("change", () => {
        iconContentReviewed = contentCheckbox.checked;
        updateRightsReviewButtons();
      });
      contentReviewed.append(contentCheckbox, node("span", "I reviewed the source content and terms."));
      rightsPanel.append(contentReviewed);
      const allowPackAsset = node("label", undefined, "pack-check-field");
      const allowCheckbox = node("input");
      allowCheckbox.type = "checkbox";
      allowCheckbox.checked = iconAllowPackAsset;
      allowCheckbox.disabled = Boolean(busy);
      allowCheckbox.addEventListener("change", () => {
        iconAllowPackAsset = allowCheckbox.checked;
        updateRightsReviewButtons();
      });
      allowPackAsset.append(allowCheckbox, node("span", "I can include this icon in the Pack."));
      rightsPanel.append(allowPackAsset);
      for (const asset of selectedAssets) {
        const change = latestAcceptedIconChange("review-rights", asset.assetId);
        rightsPanel.append(node("h3", asset.name));
        const license = textField("License terms", change?.kind === "review-rights" ? change.licenseText : "", {
          multiline: true, rows: 3, maxLength: 1024 * 1024, disabled: Boolean(busy),
          focusKey: `icon-rights-license-${asset.assetId}`,
        });
        const restrictions = textField(
          "Permitted uses and restrictions",
          change?.kind === "review-rights" ? change.restrictions.join("\n") : "",
          { multiline: true, rows: 3, maxLength: 32 * 2048, disabled: Boolean(busy),
            focusKey: `icon-rights-restrictions-${asset.assetId}` },
        );
        const attribution = textField("Attribution", change?.kind === "review-rights" ? change.attribution : "", {
          multiline: true, rows: 2, maxLength: 2048, disabled: Boolean(busy),
          focusKey: `icon-rights-attribution-${asset.assetId}`,
        });
        const applyRights = actionButton("Apply rights details", () => {
          void applyCanvasChatChange({
            kind: "review-rights",
            assetId: asset.assetId,
            licenseText: license.input.value.trim(),
            restrictions: lines(restrictions.input.value),
            attribution: attribution.input.value.trim(),
          }, `Set source rights for ${asset.name}`);
        }, {
          disabled: Boolean(busy) || !license.input.value.trim() || !lines(restrictions.input.value).length,
        });
        const updateRightsButton = () => {
          applyRights.disabled = Boolean(busy) || !license.input.value.trim() ||
            !lines(restrictions.input.value).length;
        };
        for (const field of [license.input, restrictions.input, attribution.input]) {
          field.addEventListener("input", updateRightsButton);
        }
        rightsPanel.append(license.label, restrictions.label, attribution.label, applyRights);
        const reviewButton = actionButton(
          `Record review for ${asset.name}`,
          () => { void reviewIconRights(asset.assetId); },
          {
            disabled: Boolean(rightsReason(asset.assetId)),
            focusKey: `review-icon-rights-${asset.assetId}`,
          },
        );
        const reason = node("p", rightsReason(asset.assetId), "pack-disabled-reason");
        reason.hidden = !reason.textContent;
        rightsReviewButtons.push({ button: reviewButton, assetId: asset.assetId, reason });
        rightsPanel.append(reviewButton, reason);
      }
      primary.append(rightsPanel);
    }

    const task = snapshot.creationTask;
    const taskPanel = node("section", undefined, "pack-panel");
    heading(taskPanel, "pack-icon-task-title", "Create and check the Pack");
    if (task) {
      taskPanel.append(node(
        "p",
        task.message,
        "pack-panel-hint",
      ));
      taskPanel.append(node("p", `Task status: ${task.status}`, "pack-muted"));
      if (task.status === "running") {
        taskPanel.append(actionButton("Stop checks", () => { void stopIconCreationTask(); }, {
          disabled: Boolean(busy),
          focusKey: "stop-icon-checks",
        }));
      }
    } else {
      taskPanel.append(node(
        "p",
        "The task checks original files, applies the SVG identity transform, and records the validation results.",
        "pack-panel-hint",
      ));
    }
    taskPanel.append(actionButton(
      snapshot.candidate ? "Refresh icon Pack checks" : "Create icon Pack",
      () => { void startIconCreationTask(); },
      {
        appearance: "primary",
        disabled: Boolean(busy) || !selectedAssets.length || !rightsComplete || task?.status === "running",
        focusKey: "start-icon-creation",
      },
    ));
    if (!selectedAssets.length || !rightsComplete || task?.status === "running" || busy) {
      taskPanel.append(node(
        "p",
        busy ? `Wait for the current action: ${busy}.`
          : task?.status === "running" ? "Wait for the current checks to finish."
          : !selectedAssets.length ? "Select at least one original icon before creating the Pack."
          : "Record source rights for every selected icon before creating the Pack.",
        "pack-disabled-reason",
      ));
    }
    if (snapshot.candidate) {
      taskPanel.append(node(
        "p",
        `Candidate: ${snapshot.candidate.output.identity.name} · ${snapshot.candidate.output.identity.version}`,
        "pack-panel-hint",
      ));
      const checks = node("ul", undefined, "pack-icon-checks");
      for (const check of snapshot.candidate.validation) {
        const item = node("li", undefined, `pack-icon-check pack-icon-check-${check.status}`);
        item.append(node("strong", `${check.check}: ${check.status}`));
        if (check.reason) item.append(node("p", check.reason));
        if (check.evidencePaths.length) {
          item.append(node("p", `Evidence files: ${check.evidencePaths.length}`, "pack-panel-hint"));
        }
        checks.append(item);
      }
      taskPanel.append(checks);
      if (snapshot.findings.length) {
        const findings = node("ul", undefined, "pack-findings");
        for (const finding of snapshot.findings) findings.append(node("li", finding.message));
        taskPanel.append(findings);
      }
      const passed = snapshot.candidate.status === "validated-candidate" &&
        snapshot.candidate.validation.every((check) => check.status === "passing") &&
        snapshot.candidate.packageContentHash !== null;
      taskPanel.append(actionButton("Accept this exact version into the Pack library", () => {
        void acceptIconCollection();
      }, {
        appearance: "primary",
        disabled: Boolean(busy) || !passed,
        focusKey: "accept-icon-collection",
      }));
      if (busy) {
        taskPanel.append(node("p", `Wait for the current action: ${busy}.`, "pack-disabled-reason"));
      } else if (!passed) {
        taskPanel.append(node(
          "p",
          snapshot.candidate.validation.some((check) => check.status !== "passing")
            ? "Resolve each blocked check, then create the Pack again."
            : "Create the Pack again to produce a validated package.",
          "pack-disabled-reason",
        ));
      } else {
        taskPanel.append(node(
          "p",
          `Accept package ${snapshot.candidate.packageContentHash} into the Pack library.`,
          "pack-panel-hint",
        ));
      }
    }
    primary.append(taskPanel);

    const checksPassed = Boolean(snapshot.candidate &&
      snapshot.candidate.status === "validated-candidate" &&
      snapshot.candidate.validation.every((check) => check.status === "passing") &&
      snapshot.candidate.packageContentHash !== null);
    const guidance = node("section", undefined, "pack-panel pack-icon-guidance");
    heading(guidance, "pack-icon-guidance-title", "Next step");
    if (!snapshot.assets.length) {
      guidance.append(node("p", "Stage 1 of 4 · Add original icon files.", "pack-panel-hint"));
      guidance.append(node("p", "Enter a source name or address, then choose the original files.", "pack-panel-hint"));
    } else if (!selectedAssets.length) {
      guidance.append(node("p", "Stage 2 of 4 · Select icons and review their source rights.", "pack-panel-hint"));
      guidance.append(node("p", "Enter the icon's source rights in the Canvas or Pack Chat, then accept the change.",
        "pack-panel-hint"));
    } else if (!rightsComplete) {
      guidance.append(node("p", "Stage 2 of 4 · Review the selected icons and record their rights.", "pack-panel-hint"));
      guidance.append(node("p", "Complete the source terms, permitted uses, attribution, and confirmations.", "pack-panel-hint"));
    } else if (!checksPassed) {
      guidance.append(node("p", "Stage 3 of 4 · Create the package and run its checks.", "pack-panel-hint"));
      guidance.append(node("p", task?.status === "running"
        ? "Wait for the current checks to finish."
        : "Create the icon Pack to package the reviewed original files.", "pack-panel-hint"));
    } else {
      guidance.append(node("p", "Stage 4 of 4 · Accept the exact saved library version.", "pack-panel-hint"));
      guidance.append(node("p", `Package hash: ${snapshot.candidate!.packageContentHash}`, "pack-panel-hint"));
    }
    if (busy) guidance.append(node("p", `Current action: ${busy}`, "pack-disabled-reason"));
    if (!task) {
      guidance.append(node("p", "Each file, selection, and rights review saves to this draft.", "pack-panel-hint"));
    }
    review.append(guidance);
    columns.append(primary, review);
    host.append(columns);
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
  }

  function renderCloseConfirmation(host: HTMLElement): void {
    const dialog = node("section", undefined, "pack-close-confirm");
    dialog.setAttribute("aria-labelledby", "pack-close-confirm-title");
    dialog.setAttribute("role", "group");
    if (iconMode) {
      heading(dialog, "pack-close-confirm-title", "Leave icon Pack setup?");
      dialog.append(node(
        "p",
        iconSnapshot
          ? "This icon Pack draft is saved. Leaving keeps the saved draft."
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
      }
      actions.append(actionButton(
        iconSnapshot ? "Leave saved draft" : createOpen ? "Save draft and return" : "Save draft and leave",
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
    finishExitDecision(true);
  }

  function renderBriefEditor(host: HTMLElement, snapshot: PackWorkspaceSnapshotV1): void {
    const section = node("section", undefined, "pack-panel");
    section.setAttribute("aria-labelledby", "pack-brief-title");
    heading(section, "pack-brief-title", "Product and surface brief");
    const brief = snapshot.brief;
    const product = textField("Product name", brief.product.name, {
      maxLength: 120,
      disabled: Boolean(busy),
      focusKey: "pack-brief-product",
    });
    const request = textField("Creation request", brief.request, {
      multiline: true,
      rows: 4,
      maxLength: 8192,
      disabled: Boolean(busy),
      focusKey: "pack-brief-request",
    });
    const surfaces = textField("Intended surfaces", brief.surfaces.map((surface) => surface.description).join("\n"), {
      multiline: true,
      rows: 5,
      maxLength: 64 * 2048,
      disabled: Boolean(busy),
      focusKey: "pack-brief-surfaces",
    });
    section.append(product.label, request.label, surfaces.label, actionButton("Apply brief edits", () => {
      if (busy) return;
      const descriptions = lines(surfaces.input.value);
      const nextSurfaces = descriptions.map((description, index) => ({
        surfaceId: brief.surfaces[index]?.surfaceId ?? `surface-${crypto.randomUUID()}`,
        description,
      }));
      const retainedSurfaceIds = new Set(nextSurfaces.map((surface) => surface.surfaceId));
      void saveCanvasBrief({
        ...brief,
        product: { ...brief.product, name: product.input.value },
        request: request.input.value,
        surfaces: nextSurfaces,
        tasks: brief.tasks.filter((task) => retainedSurfaceIds.has(task.surfaceId)),
      });
    }, { disabled: Boolean(busy) }));
    section.append(node(
      "p",
      "Edit these Pack task values in the Canvas. Pack Chat uses the saved values on the next Send.",
      "pack-panel-hint",
    ));

    const referenceInput = textField("Reference URL", "", {
      maxLength: 2048,
      disabled: Boolean(busy),
      focusKey: "pack-reference-url",
    });
    const references = (options.getPackReferences?.() ?? [])
      .filter((item) => brief.sourceIds.includes(item.referenceId));
    const referenceList = node("ul", undefined, "pack-reference-list");
    for (const reference of references) {
      const item = node("li", undefined, "pack-reference-item");
      item.append(node("span", reference.url));
      item.append(actionButton("Remove reference from scope", () => {
        void saveCanvasBrief({
          ...brief,
          sourceIds: brief.sourceIds.filter((referenceId) => referenceId !== reference.referenceId),
        });
      }, { disabled: Boolean(busy) }));
      referenceList.append(item);
    }
    if (references.length) section.append(referenceList);
    const addReferenceButton = actionButton("Add reference", () => {
      void addWorkspaceReference(referenceInput.input.value.trim());
    }, { disabled: Boolean(busy) || !referenceInput.input.value.trim() });
    referenceInput.input.addEventListener("input", () => {
      addReferenceButton.disabled = Boolean(busy) || !referenceInput.input.value.trim();
    });
    section.append(referenceInput.label, addReferenceButton);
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
      const candidateEditor = textField(
        "Candidate source (JSON)",
        JSON.stringify(candidate.output, null, 2),
        { multiline: true, rows: 12, maxLength: 8 * 1024 * 1024, disabled: Boolean(busy), focusKey: "pack-candidate-json" },
      );
      section.append(
        node("p", `${candidate.output.identity.name} · v${candidate.output.identity.version}`,
          "pack-candidate-summary"),
        node("p", `${candidate.output.components.length} components · ${candidate.output.files.length} source files`,
          "pack-panel-hint"),
        candidateEditor.label,
        actionButton("Apply candidate edits", () => {
          if (busy) return;
          try {
            void saveCanvasCandidate(JSON.parse(candidateEditor.input.value) as PackCandidateOutputV1);
          } catch (error) {
            setNotice(errorText(error), true);
            render();
          }
        }, { disabled: Boolean(busy), focusKey: "apply-candidate-edits" }),
        node("p", "The Canvas validates candidate edits against the current brief before it saves them.",
          "pack-panel-hint"),
      );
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
    row.append(selectField("Selected model", selectedModelId, [
      { value: "", label: copilot.ready ? "Select a model" : "Check model availability" },
      ...modelOptions,
    ], (value) => { selectedModelId = value; }, !copilot.ready || Boolean(busy)));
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

      const approvalLabel = node("label", undefined, "pack-send-approval");
      const approval = node("input");
      approval.type = "checkbox";
      approval.checked = sendApprovalChecked;
      approval.disabled = Boolean(busy) || !sendDisclosure.canSend || !disclosureCurrent ||
        disclosureHasUnsupportedEvidence;
      approval.addEventListener("change", () => {
        sendApprovalChecked = approval.checked;
        render();
      });
      approvalLabel.append(approval, node(
        "span",
        "I reviewed the exact prompt, instructions, response schema, and all selected evidence.",
      ));
      review.append(approvalLabel);
      const waitingForSendReview = snapshot.creationTask?.status === "paused" &&
        snapshot.creationTask.pauseReason === "send-review";
      if (waitingForSendReview) review.append(actionButton("Approve and send", () => {
        void continueCreationTask();
      }, {
        appearance: "primary",
        disabled: Boolean(busy) || !sendDisclosure.canSend || !sendApprovalChecked ||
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
    let referenceId = references.some((item) => item.referenceId === setup?.referenceId)
      ? setup!.referenceId : references[0]?.referenceId ?? "";
    let surfaceId = snapshot.brief.surfaces.some((item) => item.surfaceId === setup?.surfaceId)
      ? setup!.surfaceId : snapshot.brief.surfaces[0]?.surfaceId ?? "";
    let profileId = snapshot.brief.requestedCompatibility.renderProfiles.some((item) =>
      item.profileId === setup?.profileId)
      ? setup!.profileId : snapshot.brief.requestedCompatibility.renderProfiles[0]?.profileId ?? "";
    const stateDescription = textField("Page state", setup?.stateDescription ?? "", {
      multiline: true, rows: 3, maxLength: 2048, disabled: Boolean(busy), focusKey: "capture-page-state",
    });
    const applyCaptureDetails = actionButton("Apply capture details", () => {
      void applyCanvasChatChange({
        kind: "capture-setup",
        referenceId,
        surfaceId,
        profileId,
        stateDescription: stateDescription.input.value.trim(),
      }, "Set reference capture details");
    }, { disabled: Boolean(busy) || !referenceId || !surfaceId || !profileId ||
      !stateDescription.input.value.trim(), focusKey: "apply-capture-details" });
    stateDescription.input.addEventListener("input", () => {
      applyCaptureDetails.disabled = Boolean(busy) || !referenceId || !surfaceId || !profileId ||
        !stateDescription.input.value.trim();
    });
    capture.append(
      selectField("Reference", referenceId, references.map((item) => ({
        value: item.referenceId, label: item.url,
      })), (value) => { referenceId = value; }, Boolean(busy) || !references.length),
      selectField("Intended surface", surfaceId, snapshot.brief.surfaces.map((item) => ({
        value: item.surfaceId, label: item.description,
      })), (value) => { surfaceId = value; }, Boolean(busy) || !snapshot.brief.surfaces.length),
      selectField("Render profile", profileId, snapshot.brief.requestedCompatibility.renderProfiles.map((item) => ({
        value: item.profileId,
        label: `${item.width} × ${item.height} · ${item.theme} · ${item.uiScale}%`,
      })), (value) => { profileId = value; },
      Boolean(busy) || !snapshot.brief.requestedCompatibility.renderProfiles.length),
      stateDescription.label,
      applyCaptureDetails,
    );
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
    const captureLicense = textField("Capture license terms", captureRights?.kind === "capture-rights"
      ? captureRights.licenseText : "", {
      multiline: true, rows: 3, maxLength: 1024 * 1024, disabled: Boolean(busy),
      focusKey: "capture-rights-license",
    });
    const captureRestrictions = textField("Capture permitted uses and restrictions",
      captureRights?.kind === "capture-rights" ? captureRights.restrictions.join("\n") : "", {
        multiline: true, rows: 3, maxLength: 32 * 2048, disabled: Boolean(busy),
        focusKey: "capture-rights-restrictions",
      });
    const captureAttribution = textField("Capture attribution", captureRights?.kind === "capture-rights"
      ? captureRights.attribution : "", {
      multiline: true, rows: 2, maxLength: 2048, disabled: Boolean(busy),
      focusKey: "capture-rights-attribution",
    });
    const applyCaptureRights = actionButton("Apply capture rights", () => {
      void applyCanvasChatChange({
        kind: "capture-rights",
        licenseText: captureLicense.input.value.trim(),
        restrictions: lines(captureRestrictions.input.value),
        attribution: captureAttribution.input.value.trim(),
      }, "Set capture rights details");
    }, {
      disabled: Boolean(busy) || !captureLicense.input.value.trim() ||
        !lines(captureRestrictions.input.value).length,
      focusKey: "apply-capture-rights",
    });
    const updateCaptureRightsButton = () => {
      applyCaptureRights.disabled = Boolean(busy) || !captureLicense.input.value.trim() ||
        !lines(captureRestrictions.input.value).length;
    };
    for (const field of [captureLicense.input, captureRestrictions.input, captureAttribution.input]) {
      field.addEventListener("input", updateCaptureRightsButton);
    }
    capture.append(captureLicense.label, captureRestrictions.label, captureAttribution.label, applyCaptureRights);
    if (captureRights?.kind === "capture-rights") {
      capture.append(
        node("p", `License: ${captureRights.licenseText}`, "pack-panel-hint"),
        node("p", `Permitted uses and restrictions: ${captureRights.restrictions.join("; ")}`, "pack-panel-hint"),
        node("p", `Attribution: ${captureRights.attribution}`, "pack-panel-hint"),
      );
    } else {
      capture.append(
        node("p", "Capture rights are not confirmed.", "pack-panel-hint"),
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
        let contentCheck: HTMLInputElement | null = null;
        const masksValid = () => captureRedactions.every((mask) =>
          validCaptureMask(mask, capturePreview!.width, capturePreview!.height));
        const invalidateContentReview = (message: string) => {
          captureContentReviewed = false;
          if (contentCheck) contentCheck.checked = false;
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
        const contentReview = node("label", undefined, "pack-send-approval");
        contentCheck = node("input");
        contentCheck.type = "checkbox";
        contentCheck.checked = captureContentReviewed;
        contentCheck.disabled = Boolean(busy);
        contentCheck.addEventListener("change", () => {
          captureContentReviewed = contentCheck.checked;
          render();
        });
        contentReview.append(contentCheck, node("span", captureRedactions.length > 0
          ? "I reviewed the redacted capture and confirm private details are hidden."
          : "I reviewed the capture and confirm that it needs no redaction."));
        capture.append(contentReview);
        const modelUse = node("label", undefined, "pack-send-approval");
        const modelCheck = node("input");
        modelCheck.type = "checkbox";
        modelCheck.checked = captureAllowModelContext;
        modelCheck.disabled = Boolean(busy);
        modelCheck.addEventListener("change", () => { captureAllowModelContext = modelCheck.checked; });
        modelUse.append(modelCheck, node("span", "Allow this evidence in a reviewed Copilot request"));
        capture.append(modelUse);
        capture.append(actionButton("Record rights and add evidence", () => { void recordCaptureRights(); }, {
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
        const label = node("label", undefined, "pack-evidence-choice");
        const checkbox = node("input");
        checkbox.type = "checkbox";
        checkbox.checked = evidenceItem.selected;
        checkbox.disabled = Boolean(busy);
        checkbox.addEventListener("change", () => {
          void selectEvidence(receipt.evidenceId, checkbox.checked);
        });
        label.append(checkbox, node("span", receipt.representation));
        item.append(label);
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
    section.append(selectField(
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
        section.append(selectField(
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
    const intake = options.getPackIntakeState?.();
    if (current || iconSnapshot || busy || !intake || !options.onCreatePackIntake) {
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
    generation += 1;
    iconGeneration += 1;
    options.registerExitGuard?.(null);
    resolveExitDecision?.(false);
    resolveExitDecision = null;
    exitDecision = null;
    unsubscribe();
    unsubscribeIcon();
    previewSettingsControl.dispose();
  };
  dispose.refresh = render;
  return dispose;
}
