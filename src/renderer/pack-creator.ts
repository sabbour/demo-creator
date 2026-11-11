import type { CopilotStatus, DesktopApi } from "../shared/ipc.js";
import {
  packBriefSchemaV1,
  type PackBriefV1,
  type PackWorkspaceBindingV1,
  type PackWorkspaceSnapshotV1,
} from "../shared/pack-creator.js";
import {
  packCandidateOutputSchemaV1,
  packRuntimeProfileV1,
  type PackLibraryRecordV1,
  type PackCandidateOutputV1,
} from "../shared/packs.js";
import type { PackComponentRef } from "../shared/model.js";
import type {
  PackEvidenceReviewItemV1,
  AcceptedPackBrowserItemV1,
  PackLibraryAcceptancePreviewV1,
  PackSendDisclosureV1,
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
    | "listAcceptedPacks"
    | "loadAcceptedPack"
    | "selectPackEvidence"
    | "capturePackBrowserEvidence"
    | "reviewPackBrowserEvidenceRights"
    | "getPackSendDisclosure"
    | "getPackLibraryAcceptanceData"
    | "acceptPackLibrary"
    | "referenceBrowser"
  >;
  getCopilotState(): PackCreatorCopilotState;
  refreshCopilot(): Promise<void>;
  getDemoTarget(): PackDemoTarget | null;
  onWorkspaceChange?(snapshot: PackWorkspaceSnapshotV1 | null): void;
  beforeCloseWorkspace?(): Promise<void>;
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

interface CreateBriefFields {
  request: string;
  productId: string;
  productName: string;
  surfaceId: string;
  surfaceDescription: string;
  width: string;
  height: string;
  scale: "100" | "125";
  theme: "light" | "dark";
}

const initialCreateFields: CreateBriefFields = {
  request: "",
  productId: "",
  productName: "",
  surfaceId: "",
  surfaceDescription: "",
  width: "1280",
  height: "800",
  scale: "100",
  theme: "light",
};

const candidateEditorJsonMode = "__candidate-json__";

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
  return !current ||
    (current.workspaceId === incoming.workspaceId && incoming.revision > current.revision);
}

export function isCurrentPackWorkspaceOperation(
  operation: PackWorkspaceOperation,
  generation: number,
  workspaceId: string | null,
): boolean {
  return operation.generation === generation && operation.workspaceId === workspaceId;
}

export function hasUnappliedBriefDraft(draft: string | null, brief: PackBriefV1): boolean {
  return draft !== null && draft !== JSON.stringify(brief, null, 2);
}

export function packBuildStatusText(build: PackWorkspaceSnapshotV1["build"]): string {
  if (!build) return "Build has not run.";
  if (build.status === "succeeded") return `Build succeeded with ${build.outputs.length} output files.`;
  return `Build ${build.status}: ${build.reason}`;
}

export function setGeneratedSourceText(
  editor: Pick<HTMLTextAreaElement, "value">,
  source: string,
): void {
  editor.value = source;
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

function field(
  labelText: string,
  value: string,
  options: {
    name: string;
    multiline?: boolean;
    required?: boolean;
    disabled?: boolean;
    readOnly?: boolean;
    type?: string;
    min?: string;
    max?: string;
    placeholder?: string;
    onInput(value: string): void;
  },
): HTMLLabelElement {
  const label = node("label", undefined, "pack-field");
  label.dataset.packField = options.name;
  const title = node("span", labelText);
  const control = options.multiline ? node("textarea") : node("input");
  control.id = `pack-${options.name}`;
  control.dataset.packFocus = options.name;
  if (control instanceof HTMLInputElement && options.type) control.type = options.type;
  if (control instanceof HTMLInputElement && options.min) control.min = options.min;
  if (control instanceof HTMLInputElement && options.max) control.max = options.max;
  if (options.placeholder) control.placeholder = options.placeholder;
  control.required = options.required ?? false;
  control.disabled = options.disabled ?? false;
  control.readOnly = options.readOnly ?? false;
  if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) {
    control.value = value;
    control.addEventListener("input", () => options.onInput(control.value));
  }
  label.append(title, control);
  return label;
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

function createBrief(fields: CreateBriefFields): PackBriefV1 {
  return packBriefSchemaV1.parse({
    schemaVersion: 1,
    request: fields.request.trim(),
    product: { productId: fields.productId.trim(), name: fields.productName.trim() },
    surfaces: [{
      surfaceId: fields.surfaceId.trim(),
      description: fields.surfaceDescription.trim(),
    }],
    tasks: [],
    sourceIds: [],
    requestedCompatibility: {
      runtime: packRuntimeProfileV1,
      renderProfiles: [{
        profileId: "desktop",
        width: Number(fields.width),
        height: Number(fields.height),
        dpr: 1,
        uiScale: fields.scale === "100" ? 100 : 125,
        theme: fields.theme,
      }],
    },
  });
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

export function mountPackCreator(root: HTMLElement, options: PackCreatorOptions): () => void {
  let mounted = true;
  let generation = 0;
  let current: PackWorkspaceSnapshotV1 | null = null;
  const previewSettingsControl = createPackPreviewSettingsControl(options.api);
  let evidenceItems: PackEvidenceReviewItemV1[] = [];
  let evidenceLoading = false;
  let sendDisclosure: PackSendDisclosureV1 | null = null;
  let sendApprovalChecked = false;
  let disclosureHasUnsupportedEvidence = false;
  let acceptancePreview: PackLibraryAcceptancePreviewV1 | null = null;
  let acceptedPack: PackLibraryRecordV1 | null = null;
  let acceptedCandidate: NonNullable<PackLibraryAcceptancePreviewV1["candidate"]> | null = null;
  let acceptedPackRecords: PackLibraryRecordV1[] = [];
  let acceptedPackDetails: AcceptedPackBrowserItemV1 | null = null;
  let acceptedPackLoadingId: string | null = null;
  let acceptedPackError = "";
  let acceptedLibraryLoading = true;
  let acceptedLibraryGeneration = 0;
  let acceptedLibraryComponentId = "";
  let selectedComponentId = "";
  let selectedProfileId = "";
  let selectedCueId = "";
  let allowInitialSnapshot = true;
  let busy = "";
  let notice = "";
  let noticeIsError = false;
  let loading = true;
  let createFields = { ...initialCreateFields };
  let workspaceIdDraft = "";
  let briefDraft: string | null = null;
  let briefBase = "";
  let briefIsStale = false;
  let candidateDraft: {
    mode: string;
    value: string;
    candidateId: string;
    candidateRevision: number;
    candidateHash: string;
  } | null = null;
  let candidateDraftIsStale = false;
  let candidateSaved: "unknown" | "unsaved" | "saved" = "unknown";
  let editorMode = candidateEditorJsonMode;
  let closeConfirmation = false;
  let selectedModelId = options.getCopilotState().selectedModelId;
  const closedWorkspaceIds = new Set<string>();

  function operation(): PackWorkspaceOperation {
    return { generation, workspaceId: current?.workspaceId ?? null };
  }

  function operationIsCurrent(token: PackWorkspaceOperation): boolean {
    return mounted && isCurrentPackWorkspaceOperation(token, generation, current?.workspaceId ?? null);
  }

  function setNotice(message: string, isError = false): void {
    notice = message;
    noticeIsError = isError;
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
    const active = current ?? snapshot;
    briefDraft = JSON.stringify(active.brief, null, 2);
    briefBase = JSON.stringify(active.brief);
    briefIsStale = false;
    candidateDraft = null;
    candidateDraftIsStale = false;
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
      sendDisclosure = null;
      sendApprovalChecked = false;
      disclosureHasUnsupportedEvidence = false;
      acceptancePreview = null;
    }

    if (!current) {
      briefBase = JSON.stringify(snapshot.brief);
      candidateSaved = persisted;
    } else {
      if (briefDraft !== null && JSON.stringify(snapshot.brief) !== briefBase) briefIsStale = true;
      const incomingCandidate = snapshot.candidate;
      if (candidateDraft && (
        !incomingCandidate ||
        incomingCandidate.candidateId !== candidateDraft.candidateId ||
        incomingCandidate.revision !== candidateDraft.candidateRevision ||
        incomingCandidate.contentHash !== candidateDraft.candidateHash
      )) {
        candidateDraftIsStale = true;
      }
      if (
        snapshot.candidate?.candidateId !== current.candidate?.candidateId ||
        snapshot.candidate?.revision !== current.candidate?.revision ||
        snapshot.candidate?.contentHash !== current.candidate?.contentHash
      ) {
        if (!candidateDraft) candidateSaved = persisted === "saved" ? "saved" : "unsaved";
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

  async function reviewSend(): Promise<void> {
    if (!current || !selectedModelId || busy) return;
    const token = operation();
    busy = "Preparing the exact Pack request for review…";
    sendDisclosure = null;
    sendApprovalChecked = false;
    disclosureHasUnsupportedEvidence = false;
    setNotice("");
    render();
    try {
      const disclosure = await options.api.getPackSendDisclosure(selectedModelId);
      if (!operationIsCurrent(token)) return;
      if (!sameBinding(disclosure.binding, packWorkspaceBinding(current)) ||
          disclosure.modelId !== selectedModelId) {
        setNotice("The Pack request changed while preparing the review. Refresh and review it again.", true);
        return;
      }
      sendDisclosure = disclosure;
      disclosureHasUnsupportedEvidence = disclosure.evidence.some((item) => {
        if (!disclosureEvidenceCanBeReviewed(item)) return true;
        if (item.mimeType.startsWith("text/") || item.mimeType === "application/json") {
          try {
            decodeDisclosureText(item.contentBase64);
          } catch {
            return true;
          }
        }
        return false;
      });
      if (!disclosure.canSend) setNotice(disclosure.blockers.join(" "), true);
      else if (disclosureHasUnsupportedEvidence) {
        setNotice("At least one selected item has no safe preview here. Send stays disabled.", true);
      } else setNotice("Review the exact request and evidence below before you send it.");
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function sendReviewedRequest(): Promise<void> {
    if (!current || !sendDisclosure || !sendApprovalChecked || busy) return;
    const disclosure = sendDisclosure;
    if (!disclosure.canSend || disclosureHasUnsupportedEvidence ||
        !sameBinding(disclosure.binding, packWorkspaceBinding(current)) ||
        disclosure.modelId !== selectedModelId ||
        JSON.stringify(disclosure.selectedEvidenceIds) !==
          JSON.stringify(current.selectedEvidence.map((item) => item.evidenceId))) {
      setNotice("The reviewed request is stale or blocked. Prepare a new review before Send.", true);
      sendDisclosure = null;
      sendApprovalChecked = false;
      render();
      return;
    }
    const token = operation();
    busy = "Sending the reviewed Pack request…";
    setNotice("");
    render();
    try {
      const updated = await options.api.sendPackCreatorCommand({
        schemaVersion: 1,
        kind: "review-send",
        binding: disclosure.approval.binding,
        review: disclosure.approval,
      });
      if (!operationIsCurrent(token)) return;
      installSnapshot(updated);
      setNotice("The reviewed Pack request was sent.");
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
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
      setNotice(`Accepted ${record.packId} v${record.version}. The accepted content hash is ${record.contentHash}.`);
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
      setNotice(`This cue already references ${cue.componentRef.packId}@${cue.componentRef.packVersion}/${cue.componentRef.componentId}. Choose a cue without a Pack reference.`, true);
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
      setNotice(`Saved ${componentRef.packId}@${componentRef.packVersion}/${componentRef.componentId} to ${target.projectName}.`);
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
    render();
    try {
      const loaded = await options.api.loadAcceptedPack(record.packId, record.version);
      if (!mounted || token !== acceptedLibraryGeneration) return;
      if (!loaded) throw new Error(`Accepted Pack ${record.packId}@${record.version} was not found. Refresh the library and try again.`);
      if (loaded.record.packId !== record.packId ||
          loaded.record.version !== record.version ||
          loaded.record.contentHash !== record.contentHash) {
        throw new Error("The accepted Pack changed while it was being opened. Refresh the library and try again.");
      }
      acceptedPackDetails = loaded;
      acceptedLibraryComponentId = loaded.components[0]?.componentId ?? "";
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
    busy = "Opening the Pack component preview…";
    setNotice("");
    render();
    try {
      const updated = await options.api.sendPackCreatorCommand({
        schemaVersion: 1,
        kind: "open-preview",
        binding: packWorkspaceBinding(current),
        componentId: selectedComponentId,
        profileId: selectedProfileId,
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
    const title = node("h1", "Pack Creator");
    title.tabIndex = -1;
    titleBlock.append(title);
    titleBlock.append(node("p", "Create and review a reusable Pack in a workspace that is separate from any demo project.", "pack-intro"));
    pageHeader.append(titleBlock);
    if (current) {
      pageHeader.append(actionButton("Close workspace", () => { closeConfirmation = true; setNotice(""); render(); }, {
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

    if (loading && !current) {
      const loadingStatus = node("p", "Checking for an open Pack workspace…");
      loadingStatus.setAttribute("role", "status");
      root.append(loadingStatus);
    } else if (current) {
      renderWorkspace(root);
    } else {
      renderStart(root);
    }
    renderAcceptedLibrary(root);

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
    const section = node("section", undefined, "pack-panel pack-workspace-start");
    section.setAttribute("aria-labelledby", "pack-start-title");
    heading(section, "pack-start-title", "Create or open a Pack workspace");
    section.append(node(
      "p",
      "Describe the product and surfaces you want to author. Azure portal is the first author-run target, not a fixed template.",
      "pack-intro",
    ));

    const form = node("form");
    form.noValidate = true;
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (form.reportValidity()) void createWorkspace();
    });
    const grid = node("div", undefined, "pack-field-grid");
    grid.append(field("Product ID", createFields.productId, {
      name: "create-product-id",
      required: true,
      disabled: Boolean(busy),
      placeholder: "Example: azure-portal",
      onInput: (value) => { createFields.productId = value; },
    }));
    grid.append(field("Product name", createFields.productName, {
      name: "create-product-name",
      required: true,
      disabled: Boolean(busy),
      placeholder: "Example: Azure portal",
      onInput: (value) => { createFields.productName = value; },
    }));
    grid.append(field("Creation request", createFields.request, {
      name: "create-request",
      multiline: true,
      required: true,
      disabled: Boolean(busy),
      placeholder: "Describe the surface, states, and reusable controls you need.",
      onInput: (value) => { createFields.request = value; },
    }));
    grid.lastElementChild?.classList.add("pack-field-wide");
    grid.append(field("Surface ID", createFields.surfaceId, {
      name: "create-surface-id",
      required: true,
      disabled: Boolean(busy),
      placeholder: "Example: overview",
      onInput: (value) => { createFields.surfaceId = value; },
    }));
    grid.append(field("Surface description", createFields.surfaceDescription, {
      name: "create-surface-description",
      required: true,
      disabled: Boolean(busy),
      placeholder: "Describe this surface and its purpose.",
      onInput: (value) => { createFields.surfaceDescription = value; },
    }));
    grid.lastElementChild?.classList.add("pack-field-wide");
    grid.append(field("Render width", createFields.width, {
      name: "create-width",
      type: "number",
      min: "320",
      max: "7680",
      required: true,
      disabled: Boolean(busy),
      onInput: (value) => { createFields.width = value; },
    }));
    grid.append(field("Render height", createFields.height, {
      name: "create-height",
      type: "number",
      min: "200",
      max: "4320",
      required: true,
      disabled: Boolean(busy),
      onInput: (value) => { createFields.height = value; },
    }));
    grid.append(selectField("UI scale", createFields.scale, [
      { value: "100", label: "100%" },
      { value: "125", label: "125%" },
    ], (value) => { createFields.scale = value === "125" ? "125" : "100"; }, Boolean(busy)));
    grid.append(selectField("Theme", createFields.theme, [
      { value: "light", label: "Light" },
      { value: "dark", label: "Dark" },
    ], (value) => { createFields.theme = value === "dark" ? "dark" : "light"; }, Boolean(busy)));
    form.append(grid);
    const createActions = node("div", undefined, "pack-actions");
    const create = actionButton("Create workspace", undefined, {
      appearance: "primary",
      disabled: Boolean(busy),
      focusKey: "create-workspace",
      type: "submit",
    });
    createActions.append(create);
    form.append(createActions);
    section.append(form);

    const openForm = node("form");
    openForm.noValidate = true;
    openForm.className = "pack-open-form";
    openForm.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!workspaceIdDraft.trim()) {
        setNotice("Enter the workspace ID to open a saved Pack workspace.", true);
        render();
        return;
      }
      void loadWorkspace(workspaceIdDraft.trim());
    });
    openForm.append(field("Workspace ID", workspaceIdDraft, {
      name: "workspace-id",
      required: true,
      disabled: Boolean(busy),
      onInput: (value) => { workspaceIdDraft = value; },
    }));
    const openActions = node("div", undefined, "pack-actions");
    openActions.append(actionButton("Open workspace by ID", undefined, {
      disabled: Boolean(busy),
      focusKey: "open-workspace",
      type: "submit",
    }));
    openForm.append(openActions);
    section.append(node("h3", "Open a saved workspace"));
    section.append(openForm);
    section.append(node(
      "p",
      "The current API does not list saved workspaces. Use a workspace ID from a saved Pack record.",
      "pack-panel-hint",
    ));
    host.append(section);
  }

  function renderWorkspace(host: HTMLElement): void {
    if (!current) return;
    const snapshot = current;
    const toolbar = node("section", undefined, "pack-workspace-toolbar");
    const identity = node("div");
    identity.append(node("p", `Workspace ${snapshot.workspaceId}`, "pack-workspace-id"));
    identity.append(node("p", `Revision ${snapshot.revision}`, "pack-muted"));
    identity.append(node(
      "p",
      !snapshot.candidate
        ? "This brief is not saved. The current API cannot save a brief-only workspace."
        : candidateDraft
          ? "Candidate edits are not applied. Apply them before you save the candidate."
          : candidateSaved === "saved"
            ? "Candidate draft saved."
            : candidateSaved === "unsaved"
              ? "Candidate changes are not saved."
              : "The save status is not confirmed. Save the candidate draft before you close.",
      "pack-muted",
    ));
    toolbar.append(identity);
    const toolbarActions = node("div", undefined, "pack-actions");
    toolbarActions.append(actionButton("Refresh", () => { void refreshCurrent(); }, {
      disabled: Boolean(busy),
      focusKey: "refresh-workspace",
    }));
    toolbarActions.append(actionButton("Save candidate draft", () => { void saveDraft(); }, {
      disabled: Boolean(busy) || !snapshot.candidate || candidateSaved === "saved" ||
        Boolean(candidateDraft) || hasUnappliedBriefDraft(briefDraft, snapshot.brief),
      title: !snapshot.candidate
        ? "A brief-only workspace cannot be saved by the current API."
        : "Save the current candidate before closing the workspace.",
      focusKey: "save-draft",
    }));
    toolbar.append(toolbarActions);
    host.append(toolbar);

    if (closeConfirmation) renderCloseConfirmation(host);

    const columns = node("div", undefined, "pack-workspace-columns");
    const primary = node("div", undefined, "pack-primary-column");
    const review = node("aside", undefined, "pack-review-column");
    renderBriefEditor(primary, snapshot);
    renderCandidate(primary, snapshot);
    renderCopilotAndSend(review, snapshot);
    renderEvidence(review, snapshot);
    renderActivity(review, snapshot);
    renderFindings(review, snapshot);
    review.append(renderPackPreview(snapshot, previewSettingsControl.host));
    renderPackActions(review, snapshot);
    renderDemoIntegration(review, snapshot);
    columns.append(primary, review);
    host.append(columns);
  }

  function renderCloseConfirmation(host: HTMLElement): void {
    if (!current) return;
    const dialog = node("section", undefined, "pack-close-confirm");
    dialog.setAttribute("aria-labelledby", "pack-close-confirm-title");
    dialog.setAttribute("role", "group");
    heading(dialog, "pack-close-confirm-title", "Close this workspace?");
    const hasUnappliedDraft = Boolean(candidateDraft || hasUnappliedBriefDraft(briefDraft, current.brief));
    let impact: string;
    if (hasUnappliedDraft) {
      impact = "Your editor changes are not applied. Closing will discard those local edits.";
    } else if (!current.candidate) {
      impact = "This workspace has no candidate. The current API cannot save a brief-only workspace.";
    } else if (candidateSaved !== "saved") {
      impact = "The candidate is not confirmed as saved. Save it before closing if you need to keep it.";
    } else {
      impact = "The saved candidate will remain available by its workspace ID.";
    }
    dialog.append(node("p", impact));
    if (current.request?.status === "generating" || current.request?.status === "planning") {
      dialog.append(node("p", "Closing also stops the active Pack request."));
    }
    const actions = node("div", undefined, "pack-actions");
    actions.append(actionButton("Keep workspace open", () => {
      closeConfirmation = false;
      render();
    }, { focusKey: "cancel-close" }));
    actions.append(actionButton("Close without saving", () => { void closeWorkspace(); }, {
      appearance: "primary",
      disabled: Boolean(busy),
      focusKey: "confirm-close",
    }));
    dialog.append(actions);
    host.append(dialog);
  }

  function renderBriefEditor(host: HTMLElement, snapshot: PackWorkspaceSnapshotV1): void {
    const section = node("section", undefined, "pack-panel");
    section.setAttribute("aria-labelledby", "pack-brief-title");
    heading(section, "pack-brief-title", "Product and surface brief");
    const currentBriefText = JSON.stringify(snapshot.brief, null, 2);
    if (briefDraft === null) briefDraft = currentBriefText;
    const editor = node("textarea", undefined, "pack-editor");
    editor.id = "pack-brief-editor";
    editor.dataset.packFocus = "brief-editor";
    editor.setAttribute("aria-label", "Editable Pack brief JSON");
    editor.disabled = Boolean(snapshot.candidate) || Boolean(busy);
    editor.value = briefDraft;
    editor.addEventListener("input", () => {
      briefDraft = editor.value;
      setNotice("");
      briefIsStale = JSON.stringify(snapshot.brief) !== briefBase;
      const applyButton = section.querySelector<HTMLButtonElement>("#pack-brief-apply");
      if (applyButton) applyButton.disabled = Boolean(snapshot.candidate) || Boolean(busy) || briefDraft === currentBriefText || briefIsStale;
    });
    section.append(editor);
    section.append(node(
      "p",
      "Edit the complete schema-checked brief. Applying it changes the open workspace; the API cannot save a brief until a candidate exists.",
      "pack-panel-hint",
    ));
    const actions = node("div", undefined, "pack-actions");
    actions.append(actionButton("Apply brief", () => { void applyBrief(editor.value); }, {
      appearance: "primary",
      disabled: Boolean(snapshot.candidate) || Boolean(busy) || briefDraft === currentBriefText || briefIsStale,
      focusKey: "apply-brief",
    }));
    const applyButton = actions.lastElementChild;
    if (applyButton) applyButton.id = "pack-brief-apply";
    if (briefDraft !== currentBriefText) {
      actions.append(actionButton("Discard brief edits", () => {
        briefDraft = currentBriefText;
        briefBase = JSON.stringify(snapshot.brief);
        briefIsStale = false;
        setNotice("");
        render();
      }, { disabled: Boolean(busy), focusKey: "discard-brief" }));
    }
    if (briefIsStale) {
      section.append(node("p", "The saved brief changed while you were editing. Your text is preserved; reload it before applying.", "pack-notice-warning"));
    }
    section.append(actions);
    host.append(section);
  }

  function renderCandidate(host: HTMLElement, snapshot: PackWorkspaceSnapshotV1): void {
    const section = node("section", undefined, "pack-panel pack-candidate-editor");
    section.setAttribute("aria-labelledby", "pack-candidate-title");
    heading(section, "pack-candidate-title", "Candidate source and structure");
    if (!snapshot.candidate) {
      section.append(node("p", "No Pack candidate is available in this workspace."));
      host.append(section);
      return;
    }

    const candidate = snapshot.candidate;
    section.append(node(
      "p",
      `${candidate.output.identity.name} · ${candidate.output.identity.packId} · v${candidate.output.identity.version} · candidate revision ${candidate.revision}`,
      "pack-candidate-summary",
    ));
    section.append(node("p", `Content hash: ${candidate.contentHash}`, "pack-candidate-summary"));

    const editorModes = [
      { value: candidateEditorJsonMode, label: "Complete candidate JSON" },
      ...candidate.output.files.map((file) => ({ value: file.path, label: `${file.role}: ${file.path}` })),
    ];
    if (!editorModes.some((item) => item.value === editorMode)) {
      editorMode = editorModes[0]!.value;
    }
    const editorRow = node("div", undefined, "pack-editor-toolbar");
    const modeLabel = node("label", undefined, "pack-field");
    modeLabel.append(node("span", "Edit file or structure"));
    const modeSelect = node("select");
    modeSelect.dataset.packFocus = "candidate-editor-mode";
    for (const option of editorModes) {
      const entry = node("option", option.label);
      entry.value = option.value;
      entry.selected = option.value === editorMode;
      modeSelect.append(entry);
    }
    modeSelect.addEventListener("change", () => {
      if (candidateDraft) {
        modeSelect.value = editorMode;
        setNotice("Apply or discard the current candidate edit before changing editors.", true);
        render();
        return;
      }
      editorMode = modeSelect.value;
      render();
    });
    modeLabel.append(modeSelect);
    editorRow.append(modeLabel);
    section.append(editorRow);

    const initialEditorText = editorMode === candidateEditorJsonMode
      ? JSON.stringify(candidate.output, null, 2)
      : candidate.output.files.find((file) => file.path === editorMode)?.content ?? "";
    const text = candidateDraft?.mode === editorMode ? candidateDraft.value : initialEditorText;
    const editor = node("textarea", undefined, `pack-editor${editorMode === candidateEditorJsonMode ? "" : " pack-editor-source"}`);
    editor.dataset.packFocus = "candidate-editor";
    editor.setAttribute("aria-label", editorMode === candidateEditorJsonMode ? "Editable candidate JSON" : `Editable Pack file ${editorMode}`);
    setGeneratedSourceText(editor, text);
    editor.disabled = Boolean(busy);
    editor.addEventListener("input", () => {
      candidateDraft = {
        mode: editorMode,
        value: editor.value,
        candidateId: candidate.candidateId,
        candidateRevision: candidate.revision,
        candidateHash: candidate.contentHash,
      };
      setNotice("");
      const apply = section.querySelector<HTMLButtonElement>("#pack-candidate-apply");
      if (apply) apply.disabled = Boolean(busy) || candidateDraftIsStale;
      const status = section.querySelector<HTMLElement>(".pack-editor-status");
      if (status) status.textContent = "Candidate edits are not applied.";
    });
    section.append(editor);

    const status = node(
      "p",
      candidateDraft ? candidateDraftIsStale
        ? "The candidate changed while you were editing. Your text is preserved; reload before applying."
        : "Candidate edits are not applied."
        : "Generated source appears here as editable text. This editor does not run it.",
      `pack-editor-status${candidateDraftIsStale ? " pack-notice-warning" : ""}`,
    );
    section.append(status);
    const actions = node("div", undefined, "pack-actions");
    const apply = actionButton("Apply candidate edits", () => { void applyCandidate(); }, {
      appearance: "primary",
      disabled: Boolean(busy) || !candidateDraft || candidateDraftIsStale,
      focusKey: "apply-candidate",
    });
    apply.id = "pack-candidate-apply";
    actions.append(apply);
    if (candidateDraft) {
      actions.append(actionButton("Discard candidate edits", () => {
        candidateDraft = null;
        candidateDraftIsStale = false;
        setNotice("");
        render();
      }, { disabled: Boolean(busy), focusKey: "discard-candidate" }));
    }
    if (candidateDraftIsStale) {
      actions.append(actionButton("Reload candidate source", () => {
        candidateDraft = null;
        candidateDraftIsStale = false;
        setNotice("Candidate source reloaded. Your local edit was discarded.");
        render();
      }, { disabled: Boolean(busy), focusKey: "reload-candidate" }));
    }
    section.append(actions);
    host.append(section);
  }

  function renderCopilotAndSend(host: HTMLElement, snapshot: PackWorkspaceSnapshotV1): void {
    const copilot = options.getCopilotState();
    const section = node("section", undefined, "pack-panel");
    section.setAttribute("aria-labelledby", "pack-send-title");
    heading(section, "pack-send-title", "Model and Send review");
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
    review.append(actionButton("Prepare exact Send review", () => { void reviewSend(); }, {
      disabled: Boolean(busy) || !selectedModelId,
      title: !selectedModelId ? "Select a model first." : undefined,
      focusKey: "review-pack-send",
    }));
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
      for (const item of sendDisclosure.evidence) {
        const details = node("details");
        details.append(node("summary", `${item.evidenceId} · ${item.representation} · ${item.byteCount} bytes`));
        details.append(node(
          "p",
          `SHA-256: ${item.sha256} · ${item.mimeType} · ${item.sentAs}` +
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
          image.alt = `Exact selected evidence ${item.evidenceId}`;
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
      review.append(actionButton("Send reviewed request", () => { void sendReviewedRequest(); }, {
        disabled: Boolean(busy) || !sendDisclosure.canSend || !sendApprovalChecked ||
          !disclosureCurrent || disclosureHasUnsupportedEvidence,
        title: !sendDisclosure.canSend
          ? "Resolve the request blockers first."
          : disclosureHasUnsupportedEvidence
            ? "Review every selected evidence item before Send."
            : undefined,
        focusKey: "send-pack",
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
    if (evidenceItems.length === 0) {
      section.append(node("p", "No Pack evidence is available. Browser capture is not available yet.", "pack-panel-hint"));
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
        label.append(checkbox, node("span", `${receipt.evidenceId} · ${receipt.representation}`));
        item.append(label);
        item.append(node(
          "p",
          evidenceItem.modelEligible
            ? "Available for reviewed model use."
            : "Local review only; this evidence cannot be sent to Copilot.",
          "pack-evidence-meta",
        ));
        const facts = [
          `Source: ${receipt.sourceId}`,
          `Receipt path: ${receipt.filePath}`,
          `Bytes: ${receipt.byteCount}`,
          `SHA-256: ${receipt.sha256}`,
          `Review: ${receipt.review}`,
          `Rights: ${receipt.rights.status}`,
          `Allowed purposes: ${receipt.supplyPurposes.join(", ")}`,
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
        `Request ${snapshot.request.requestId} · ${snapshot.request.status} · model ${snapshot.request.modelId}`,
      ));
      if (snapshot.request.status === "generating" || snapshot.request.status === "planning") {
        section.append(actionButton("Cancel request", () => { void cancelRequest(); }, {
          disabled: Boolean(busy),
          focusKey: "cancel-request",
        }));
      }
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
    heading(section, "pack-actions-title", "Build, preview, and library");
    const buildRow = node("div", undefined, "pack-disabled-action");
    buildRow.append(actionButton("Build candidate", () => { void buildCandidate(); }, {
      disabled: Boolean(busy) || !snapshot.candidate || Boolean(candidateDraft),
      focusKey: "build-candidate",
    }));
    buildRow.append(node(
      "p",
      !snapshot.candidate
        ? "A candidate is required before you can build."
        : candidateDraft
          ? "Apply or discard your candidate edits before you build."
          : "Build the current candidate. This does not open or run its component.",
      "pack-disabled-reason",
    ));
    if (snapshot.build) {
      buildRow.append(node("p", packBuildStatusText(snapshot.build), "pack-build-status"));
      if (snapshot.build.status === "succeeded") {
        const outputs = node("ul", undefined, "pack-finding-list");
        for (const output of snapshot.build.outputs) {
          outputs.append(node("li", `${output.path} (${output.byteCount} bytes)`));
        }
        buildRow.append(outputs);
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
        buildRow.append(diagnostics);
      }
    }
    section.append(buildRow);

    const componentOptions = snapshot.candidate?.output.components.map((component) => ({
      value: component.componentId,
      label: `${component.name} (${component.componentId})`,
    })) ?? [];
    const profileOptions = snapshot.candidate?.output.compatibility.renderProfiles.map((profile) => ({
      value: profile.profileId,
      label: `${profile.profileId} · ${profile.width}×${profile.height} · ${profile.uiScale}% · ${profile.theme}`,
    })) ?? [];
    const previewRow = node("div", undefined, "pack-disabled-action");
    previewRow.append(selectField(
      "Component",
      selectedComponentId,
      [{ value: "", label: "Select a component" }, ...componentOptions],
      (value) => { selectedComponentId = value; render(); },
      Boolean(busy) || componentOptions.length === 0,
    ));
    previewRow.append(selectField(
      "Render profile",
      selectedProfileId,
      [{ value: "", label: "Select a profile" }, ...profileOptions],
      (value) => { selectedProfileId = value; render(); },
      Boolean(busy) || profileOptions.length === 0,
    ));
    const previewActive = snapshot.preview.status === "initializing" || snapshot.preview.status === "ready";
    previewRow.append(actionButton("Open component preview", () => { void openComponentPreview(); }, {
      disabled: Boolean(busy) || !snapshot.candidate || candidateDraft !== null ||
        snapshot.build?.status !== "succeeded" || !selectedComponentId || !selectedProfileId || previewActive,
      title: snapshot.build?.status !== "succeeded"
        ? "Build the current candidate before preview."
        : previewActive
          ? "Close the current preview before opening another."
          : undefined,
      focusKey: "open-pack-preview",
    }));
    if (previewActive) {
      previewRow.append(actionButton("Close component preview", () => { void closeComponentPreview(); }, {
        disabled: Boolean(busy),
        focusKey: "close-pack-preview",
      }));
    }
    previewRow.append(node(
      "p",
      "Preview runs the current built component in the selected helper process. It does not run the full saved Demo.",
      "pack-disabled-reason",
    ));
    section.append(previewRow);

    const acceptance = node("div", undefined, "pack-disabled-action");
    acceptance.append(actionButton("Review Pack acceptance", () => { void reviewLibraryAcceptance(); }, {
      disabled: Boolean(busy) || !snapshot.candidate || candidateDraft !== null,
      focusKey: "review-pack-acceptance",
    }));
    if (acceptancePreview) {
      if (acceptancePreview.canAccept && acceptancePreview.packageContentHash) {
        acceptance.append(node(
          "p",
          `Ready to accept ${snapshot.candidate?.output.identity.packId}@${snapshot.candidate?.output.identity.version}. Package SHA-256: ${acceptancePreview.packageContentHash}`,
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
        `Accepted Pack: ${acceptedPack.packId}@${acceptedPack.version} · SHA-256 ${acceptedPack.contentHash}`,
        "pack-panel-hint",
      ));
    }
    section.append(acceptance);
    host.append(section);
  }

  async function buildCandidate(): Promise<void> {
    if (!current?.candidate || busy) return;
    const token = operation();
    busy = "Building Pack candidate…";
    setNotice("");
    render();
    try {
      const built = await options.api.sendPackCreatorCommand({
        schemaVersion: 1,
        kind: "build",
        binding: packWorkspaceBinding(current),
      });
      if (!operationIsCurrent(token)) return;
      if (current && current.revision > built.revision && !sameCandidate(current.candidate, built.candidate)) {
        setNotice("The candidate changed while the build was running. The current candidate was not marked as built.", true);
        return;
      }
      installSnapshot(built);
      if (built.build?.status === "succeeded") {
        setNotice("Pack build succeeded. Review the build result below.");
      } else if (built.build) {
        setNotice(`Pack build ${built.build.status}: ${built.build.reason}`, true);
      } else {
        setNotice("The build finished without a result.", true);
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

  function renderDemoIntegration(host: HTMLElement, snapshot: PackWorkspaceSnapshotV1): void {
    const section = node("section", undefined, "pack-panel");
    section.setAttribute("aria-labelledby", "pack-demo-title");
    heading(section, "pack-demo-title", "Add an accepted Pack to a Demo cue");
    if (!acceptedPack) {
      section.append(node("p", "Review and accept a Pack version before you add it to a Demo cue.", "pack-panel-hint"));
    } else {
      section.append(node(
        "p",
        `Accepted Pack: ${acceptedPack.packId}@${acceptedPack.version} · SHA-256 ${acceptedPack.contentHash}`,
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
      label: cue.componentRef
        ? `${cue.label} · ${cue.componentRef.packId}@${cue.componentRef.packVersion}/${cue.componentRef.componentId}`
        : cue.label,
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
          : `This cue already references ${cue.componentRef.packId}@${cue.componentRef.packVersion}/${cue.componentRef.componentId}. Choose a cue without a Pack reference.`,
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
      "This saves the exact accepted Pack ID, version, and component ID on the selected cue. Pack component preview does not run full Demo playback.",
      "pack-panel-hint",
    ));
    host.append(section);
  }

  function renderAcceptedLibrary(host: HTMLElement): void {
    const section = node("section", undefined, "pack-panel pack-library-browser");
    section.setAttribute("aria-labelledby", "pack-library-title");
    const header = node("div", undefined, "pack-evidence-heading");
    const title = node("h2", "Accepted Packs");
    title.id = "pack-library-title";
    header.append(title);
    header.append(actionButton(acceptedLibraryLoading ? "Refreshing…" : "Refresh", () => {
      void refreshAcceptedLibrary();
    }, {
      disabled: acceptedLibraryLoading || acceptedPackLoadingId !== null,
      focusKey: "refresh-accepted-packs",
    }));
    section.append(header);
    section.append(node(
      "p",
      "Open a saved Pack version to add one of its components to a Demo cue.",
      "pack-panel-hint",
    ));
    if (acceptedLibraryLoading) {
      const status = node("p", "Loading accepted Packs…");
      status.setAttribute("role", "status");
      section.append(status);
    }
    if (acceptedPackError) {
      const error = node("p", acceptedPackError, "pack-notice-error");
      error.setAttribute("role", "alert");
      section.append(error);
    }
    if (!acceptedLibraryLoading && acceptedPackRecords.length === 0) {
      section.append(node("p", "No Packs have been accepted in this library."));
    } else if (acceptedPackRecords.length > 0) {
      const list = node("ul", undefined, "pack-library-list");
      for (const record of acceptedPackRecords) {
        const row = node("li", undefined, "pack-library-item");
        const id = `${record.packId}@${record.version}`;
        row.append(node("span", `${id} · accepted ${record.acceptance.acceptedAt}`));
        row.append(actionButton(
          acceptedPackLoadingId === id ? "Opening…" : "Open accepted Pack",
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
    if (pack) {
      section.append(node("h3", `${pack.name} · ${pack.record.packId}@${pack.record.version}`));
      section.append(node(
        "p",
        `${pack.product.name} · SHA-256 ${pack.record.contentHash}`,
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
          target.cues.map((cue) => ({
            value: cue.id,
            label: cue.componentRef
              ? `${cue.label} · ${cue.componentRef.packId}@${cue.componentRef.packVersion}/${cue.componentRef.componentId}`
              : cue.label,
          })),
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
        row.append(node("span", `${component.name} (${component.componentId})`));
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
    host.append(section);
  }

  async function createWorkspace(): Promise<void> {
    if (current || busy) return;
    let brief: PackBriefV1;
    try {
      brief = createBrief(createFields);
    } catch (error) {
      setNotice(errorText(error), true);
      render();
      return;
    }
    const tokenGeneration = ++generation;
    busy = "Creating the Pack workspace…";
    setNotice("");
    render();
    try {
      const created = await options.api.createPackWorkspace(brief);
      initializeOperationWorkspace(created, "unsaved", tokenGeneration);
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
        setNotice(`No saved Pack workspace was found for ID "${workspaceId}".`, true);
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

  async function applyBrief(value: string): Promise<void> {
    if (!current || current.candidate || busy || briefIsStale) return;
    const token = operation();
    let brief: PackBriefV1;
    try {
      brief = packBriefSchemaV1.parse(JSON.parse(value));
    } catch (error) {
      setNotice(errorText(error), true);
      render();
      return;
    }
    busy = "Applying the Pack brief…";
    setNotice("");
    render();
    try {
      const updated = await options.api.sendPackCreatorCommand({
        schemaVersion: 1,
        kind: "update-brief",
        binding: packWorkspaceBinding(current),
        brief,
      });
      if (!operationIsCurrent(token)) return;
      if (
        current &&
        current.revision > updated.revision &&
        JSON.stringify(current.brief) !== JSON.stringify(updated.brief)
      ) {
        briefIsStale = true;
        setNotice("The workspace changed while the brief was being applied. Your brief text is preserved.", true);
        return;
      }
      installSnapshot(updated);
      briefDraft = JSON.stringify(updated.brief, null, 2);
      briefBase = JSON.stringify(updated.brief);
      briefIsStale = false;
      candidateSaved = "unsaved";
      setNotice("Brief applied to the open workspace. It is not saved until a candidate is saved.");
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function applyCandidate(): Promise<void> {
    if (!current?.candidate || !candidateDraft || busy || candidateDraftIsStale) return;
    const token = operation();
    const baseCandidate = current.candidate;
    if (
      candidateDraft.candidateId !== baseCandidate.candidateId ||
      candidateDraft.candidateRevision !== baseCandidate.revision ||
      candidateDraft.candidateHash !== baseCandidate.contentHash
    ) {
      candidateDraftIsStale = true;
      setNotice("The candidate changed while you were editing. Your text is preserved.", true);
      render();
      return;
    }

    let candidate: PackCandidateOutputV1;
    try {
      if (candidateDraft.mode === candidateEditorJsonMode) {
        candidate = packCandidateOutputSchemaV1.parse(JSON.parse(candidateDraft.value));
      } else {
        candidate = structuredClone(baseCandidate.output);
        const file = candidate.files.find((item) => item.path === candidateDraft!.mode);
        if (!file) throw new Error("The selected candidate file is no longer available.");
        file.content = candidateDraft.value;
        candidate = packCandidateOutputSchemaV1.parse(candidate);
      }
    } catch (error) {
      setNotice(errorText(error), true);
      render();
      return;
    }

    busy = "Applying candidate edits…";
    setNotice("");
    render();
    try {
      const updated = await options.api.sendPackCreatorCommand({
        schemaVersion: 1,
        kind: "replace-source",
        binding: packWorkspaceBinding(current),
        candidate,
      });
      if (!operationIsCurrent(token)) return;
      if (current && current.revision > updated.revision && !sameCandidate(current.candidate, updated.candidate)) {
        candidateDraftIsStale = true;
        setNotice("The workspace changed while the candidate was being applied. Your candidate text is preserved.", true);
        return;
      }
      installSnapshot(updated);
      candidateDraft = null;
      candidateDraftIsStale = false;
      candidateSaved = "unsaved";
      setNotice("Candidate edits applied. Save the new candidate revision to keep it.");
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function saveDraft(): Promise<void> {
    if (!current?.candidate || busy || candidateDraft || hasUnappliedBriefDraft(briefDraft, current.brief)) return;
    const token = operation();
    const saveRevision = current.revision;
    const saveCandidate = current.candidate;
    busy = "Saving Pack candidate draft…";
    setNotice("");
    render();
    try {
      const saved = await options.api.sendPackCreatorCommand({
        schemaVersion: 1,
        kind: "save-draft",
        binding: packWorkspaceBinding(current),
      });
      if (!operationIsCurrent(token)) return;
      if (
        current.revision !== saveRevision ||
        !sameCandidate(current.candidate, saveCandidate) ||
        !sameCandidate(saved.candidate, saveCandidate)
      ) {
        setNotice("The workspace changed while saving. The current candidate is not marked as saved.");
        return;
      }
      if (canReplacePackWorkspaceSnapshot(current, saved)) installSnapshot(saved);
      candidateSaved = "saved";
      setNotice("Pack candidate draft saved.");
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function cancelRequest(): Promise<void> {
    if (
      !current?.request ||
      (current.request.status !== "generating" && current.request.status !== "planning") ||
      busy
    ) return;
    const token = operation();
    busy = "Stopping the Pack request…";
    setNotice("");
    render();
    try {
      const updated = await options.api.sendPackCreatorCommand({
        schemaVersion: 1,
        kind: "cancel",
        binding: packWorkspaceBinding(current),
      });
      if (!operationIsCurrent(token)) return;
      installSnapshot(updated);
      setNotice("Pack request cancelled.");
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (operationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function closeWorkspace(): Promise<void> {
    if (!current || busy) return;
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
      options.onWorkspaceChange?.(null);
      allowInitialSnapshot = false;
      allowInitialSnapshot = false;
      briefDraft = null;
      briefBase = "";
      briefIsStale = false;
      candidateDraft = null;
      candidateDraftIsStale = false;
      candidateSaved = "unknown";
      acceptancePreview = null;
      acceptedPack = null;
      acceptedCandidate = null;
      evidenceItems = [];
      evidenceLoading = false;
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
  void refreshAcceptedLibrary();
  void options.api.getPackWorkspace().then((snapshot) => {
    if (!mounted) return;
    loading = false;
    if (snapshot && !current && allowInitialSnapshot && !closedWorkspaceIds.has(snapshot.workspaceId)) {
      briefDraft = JSON.stringify(snapshot.brief, null, 2);
      briefBase = JSON.stringify(snapshot.brief);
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
  return () => {
    mounted = false;
    generation += 1;
    unsubscribe();
    previewSettingsControl.dispose();
  };
}
