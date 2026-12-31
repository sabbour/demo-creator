import type { CopilotStatus, DesktopApi } from "../shared/ipc.js";
import {
  type PackBriefV1,
  type PackCreationTaskV1,
  type PackWorkspaceBindingV1,
  type PackWorkspaceSnapshotV1,
} from "../shared/pack-creator.js";
import { captureReviewBlocker, componentPackCoverage } from "../shared/pack-component-coverage.js";
import { activeCaptureTuples, captureIdentityGap, captureIdentityReasonMessage, captureIdentityTupleReason,
  packCaptureIdentityMessage } from "../shared/pack-capture-identity.js";
import type { ComponentPackEditorState } from "./component-pack-editor/model.js";
import {
  coverageReadyStatus,
  coverageNextAction,
  renderComponentPackEditor,
} from "./component-pack-editor/editor.js";
import type {
  PackIntakeCreateRequestV1,
  PackIntakeReferenceRequestV1,
  PackIntakeScopeV1,
  PackIntakeScopeUpdateRequestV1,
  PackIntakeStateV1,
} from "../shared/pack-intake.js";
import type { PackChatStateV1, PackChatWorkspaceChangeV1 } from "../shared/pack-chat.js";
import type { PackIconChatChangeV2 } from "../shared/pack-chat.js";
import type { PackIconCollectionAcceptanceProgress } from "../shared/pack-icon-collection-ipc.js";
import type {
  ConversationRecord,
  ConversationTranscript,
} from "../shared/conversation.js";
import {
  packRuntimeProfileV1,
  type PackLibraryRecordV1,
  type PackCandidateOutputV1,
} from "../shared/packs.js";
import {
  type PackIconCollectionBrowserSnapshotV2,
  type PackIconCollectionDraftListItemV2,
  type PackIconCollectionPageV2,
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
import { fluentButton, fluentIcon, fluentStaticIcon } from "./fluent.js";
import { createPackPreviewSettingsControl, renderPackPreview } from "./pack-preview.js";
import { renderPackListPreview } from "./pack-list-preview.js";
import { rendererErrorText as errorText } from "./renderer-error-text.js";
import { summarizePackCaptureGroup } from "./pack-capture-group-summary.js";
import { renderChatMarkdown } from "./chat-markdown.js";

export const PACK_ICON_THUMBNAIL_IN_FLIGHT_LIMIT = 4;

export interface PackCreatorCopilotState extends CopilotStatus {
  selectedModelId: string;
}

export interface PackConversationState {
  packId: string | null;
  records: ConversationRecord[];
  selected: ConversationRecord | null;
  transcript: ConversationTranscript | null;
  loading: boolean;
  error: string;
  replyToTask: boolean;
  conversationRevision: number;
  recipientId: string;
}

export interface PackConversationController {
  readonly state: Readonly<PackConversationState>;
  setPackId(packId: string | null): void;
  refresh(): Promise<void>;
  inspect(record: ConversationRecord): Promise<void>;
  setReplyToTask(reply: boolean): Promise<void>;
  backToPackChat(): Promise<void>;
  send(message: string): Promise<void>;
}

export interface PackConversationControllerOptions {
  api: Pick<
    DesktopApi,
    "listConversationRecords" | "loadConversationTranscript" | "setConversationRoute"
  >;
  onChange(state: Readonly<PackConversationState>): void;
}

export function createPackConversationController(
  options: PackConversationControllerOptions,
): PackConversationController {
  let generation = 0;
  let state: PackConversationState = {
    packId: null,
    records: [],
    selected: null,
    transcript: null,
    loading: false,
    error: "",
    replyToTask: false,
    conversationRevision: 0,
    recipientId: "",
  };
  const publish = (next: Partial<PackConversationState>) => {
    state = { ...state, ...next };
    options.onChange(state);
  };
  const current = (token: number, packId: string) =>
    token === generation && state.packId === packId;
  const parentChatId = (packId = state.packId) =>
    packId ? `pack:${packId}` : "";
  const routeRevision = () =>
    state.conversationRevision || state.transcript?.conversationRevision || 0;
  const assertCurrentPack = (packId: string, record?: ConversationRecord) => {
    if (state.packId !== packId ||
        record && (record.ownerType !== "pack" || record.ownerId !== packId)) {
      throw new Error("The selected task belongs to another Pack.");
    }
  };
  const applyRoute = (
    packId: string,
    route: Awaited<ReturnType<DesktopApi["setConversationRoute"]>>,
  ) => {
    if (!current(generation, packId) ||
        (route.ownerType && route.ownerType !== "pack") ||
        (route.ownerId && route.ownerId !== packId) ||
        route.canvasInstanceId !== packId) {
      throw new Error("The Pack conversation route is no longer current.");
    }
    publish({
      conversationRevision: route.conversationRevision,
      recipientId: route.recipientId,
      replyToTask: Boolean(
        state.selected?.sessionId && route.recipientId === state.selected.sessionId,
      ),
    });
  };

  const controller: PackConversationController = {
    get state() {
      return state;
    },
    setPackId(packId) {
      if (state.packId === packId) return;
      generation += 1;
      state = {
        packId,
        records: [],
        selected: null,
        transcript: null,
        loading: false,
        error: "",
        replyToTask: false,
        conversationRevision: 0,
        recipientId: parentChatId(packId),
      };
      options.onChange(state);
    },
    async refresh() {
      const packId = state.packId;
      if (!packId) return;
      const token = ++generation;
      publish({ loading: true, error: "" });
      try {
        const result = await options.api.listConversationRecords({
          ownerType: "pack",
          ownerId: packId,
        });
        if (!current(token, packId)) return;
        const records = result.records.filter((record) =>
          record.ownerType === "pack" &&
          record.ownerId === packId &&
          record.kind === "agent-task");
        const selected = state.selected
          ? records.find((record) => record.id === state.selected?.id) ?? null
          : null;
        const error = result.errors
          .filter((item) => item.ownerType === "pack" && item.ownerId === packId)
          .map((item) => item.message)
          .join(" ");
        publish({
          records,
          selected,
          transcript: selected ? state.transcript : null,
          recipientId: selected ? state.recipientId : parentChatId(packId),
          replyToTask: Boolean(selected && state.replyToTask),
          error,
          loading: false,
        });
      } catch (error) {
        if (current(token, packId)) publish({ loading: false, error: errorText(error) });
      }
    },
    async inspect(record) {
      const packId = state.packId;
      if (!packId) return;
      assertCurrentPack(packId, record);
      const token = ++generation;
      publish({
        selected: record,
        transcript: null,
        loading: true,
        error: "",
        replyToTask: false,
        conversationRevision: record.conversationRevision ?? 0,
        recipientId: record.parentChatId,
      });
      try {
        const transcript = await options.api.loadConversationTranscript({
          owner: { ownerType: "pack", ownerId: packId },
          conversationId: record.id,
        });
        if (!current(token, packId)) return;
        if (transcript.ownerType !== "pack" || transcript.ownerId !== packId ||
            transcript.conversationId !== record.id ||
            transcript.canvas.instanceId !== packId) {
          throw new Error("The task transcript belongs to another Pack.");
        }
        const route = await options.api.setConversationRoute({
          owner: { ownerType: "pack", ownerId: packId },
          conversationId: record.id,
          recipientId: record.parentChatId,
          canvasInstanceId: packId,
          expectedConversationRevision: transcript.conversationRevision,
        });
        if (!current(token, packId)) return;
        applyRoute(packId, route);
        publish({
          transcript,
          loading: false,
          conversationRevision: route.conversationRevision,
          recipientId: route.recipientId,
          replyToTask: false,
        });
      } catch (error) {
        if (current(token, packId)) publish({ loading: false, error: errorText(error) });
      }
    },
    async setReplyToTask(reply) {
      const packId = state.packId;
      const record = state.selected;
      if (!packId || !record) return;
      assertCurrentPack(packId, record);
      const recipientId = reply ? record.sessionId : record.parentChatId;
      if (!recipientId) throw new Error("The task session is no longer available.");
      const token = generation;
      const route = await options.api.setConversationRoute({
        owner: { ownerType: "pack", ownerId: packId },
        conversationId: record.id,
        recipientId,
        canvasInstanceId: packId,
        expectedConversationRevision: routeRevision(),
      });
      if (!current(token, packId) || state.selected?.id !== record.id) return;
      applyRoute(packId, route);
    },
    async backToPackChat() {
      const packId = state.packId;
      const record = state.selected;
      if (!packId || !record) return;
      assertCurrentPack(packId, record);
      const token = generation;
      const route = await options.api.setConversationRoute({
        owner: { ownerType: "pack", ownerId: packId },
        conversationId: record.parentChatId,
        recipientId: record.parentChatId,
        canvasInstanceId: packId,
        expectedConversationRevision: routeRevision(),
      });
      if (!current(token, packId) || state.selected?.id !== record.id) return;
      applyRoute(packId, route);
      publish({
        selected: null,
        transcript: null,
        error: "",
        replyToTask: false,
        recipientId: route.recipientId,
      });
    },
    async send(message) {
      const packId = state.packId;
      const record = state.selected;
      if (!packId || !record || !state.replyToTask || !record.sessionId) {
        throw new Error("Reply to the selected Pack task before sending.");
      }
      assertCurrentPack(packId, record);
      const text = message.trim();
      if (!text) throw new Error("Enter a message before you send.");
      const token = generation;
      const route = await options.api.setConversationRoute({
        owner: { ownerType: "pack", ownerId: packId },
        conversationId: record.id,
        recipientId: record.sessionId,
        canvasInstanceId: packId,
        expectedConversationRevision: routeRevision(),
        message: text,
      });
      if (!current(token, packId) || state.selected?.id !== record.id) return;
      applyRoute(packId, route);
      if (!route.delivery?.sent) {
        throw new Error(route.delivery?.error || "The task did not receive the message.");
      }
      await controller.inspect(record);
    },
  };
  return controller;
}

export function packTaskStateLabel(record: ConversationRecord): string {
  switch (record.taskState) {
    case "running": return "Running";
    case "completed": return "Completed";
    case "interrupted":
    case "cancelled": return "Interrupted";
    case "failed": return "Failed";
    case "idle": return "Idle";
    default: return record.status;
  }
}

export function renderPackTaskList(
  state: Readonly<PackConversationState>,
  inspect: (record: ConversationRecord) => void,
): HTMLElement | null {
  if (!state.packId || !state.records.length) return null;
  const list = node("section", undefined, "parent-chat-task-list pack-conversation-task-list");
  list.setAttribute("aria-label", "Tasks in this Pack chat");
  list.append(node("h3", "Tasks in this chat"));
  const rows = node("div", undefined, "parent-chat-task-rows");
  for (const record of state.records) {
    const row = fluentButton(record.label, {
      type: "button",
      appearance: "transparent",
      className: "button button-quiet parent-chat-task-link",
      "aria-label": `Open task ${record.label}, ${packTaskStateLabel(record)}`,
    });
    row.classList.toggle("active", state.selected?.id === record.id);
    row.addEventListener("click", () => inspect(record));
    row.append(node("span", packTaskStateLabel(record),
      `conversation-status status-${record.taskState ?? record.status}`));
    rows.append(row);
  }
  list.append(rows);
  return list;
}

export function renderPackTaskTranscript(
  state: Readonly<PackConversationState>,
  openLink: (url: string) => void = () => {},
): HTMLElement | null {
  if (!state.selected) return null;
  const host = node("div", undefined, "pack-task-transcript");
  host.setAttribute("aria-label", `${state.selected.label} transcript`);
  if (state.loading) {
    host.setAttribute("aria-busy", "true");
    host.append(node("p", "Loading task transcript…", "pack-muted"));
    return host;
  }
  if (state.error) {
    const error = node("p", state.error, "pack-notice-error");
    error.setAttribute("role", "alert");
    host.append(error);
    return host;
  }
  const header = node("header", undefined, "project-task-inspection-header");
  const title = node("div", undefined, "project-task-inspection-title");
  title.append(
    node("h3", state.selected.label),
    node("span", packTaskStateLabel(state.selected),
      `conversation-status status-${state.selected.taskState ?? state.selected.status}`),
  );
  header.append(
    title,
    node("p", `Task started by ${state.selected.ownerLabel} chat.`,
      "project-task-inspection-owner"),
  );
  host.append(header);
  const messages = state.transcript?.messages ?? [];
  if (!messages.length) {
    host.append(node("p", "This task has no transcript messages yet.", "pack-muted"));
    return host;
  }
  for (const message of messages) {
    const article = node(
      "article",
      undefined,
      `chat-message chat-message-${message.role}`,
    );
    article.setAttribute("aria-label", message.role === "user" ? "Your message" : "Task message");
    const body = node("div", undefined, "chat-message-body");
    body.append(message.role === "assistant"
      ? renderChatMarkdown(message.text, openLink)
      : node("p", message.text, "chat-message-text"));
    article.append(body);
    host.append(article);
  }
  return host;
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
    | "readPackEvidence"
    | "readPackArtifact"
    | "listPackWorkspaces"
    | "deletePack"
    | "updatePackChatFromCanvas"
    | "openPackIntake"
    | "savePackIntake"
    | "savePackBrief"
    | "savePackCandidate"
    | "listAcceptedPacks"
    | "loadAcceptedPack"
    | "listPackDependencies"
    | "listPackDependents"
    | "selectPackEvidence"
    | "capturePackBrowserEvidence"
    | "discardPackBrowserCapture"
    | "reviewPackBrowserEvidence"
    | "getPackSendDisclosure"
    | "startPackCreationTask"
    | "continuePackCreationTask"
    | "stopPackCreationTask"
    | "getPackLibraryAcceptanceData"
    | "acceptPackLibrary"
    | "setPackStrictVisual"
    | "referenceBrowser"
  > & Partial<Pick<DesktopApi,
    "decidePackAgentEvidence" |
    "loadPackChat" |
    "pagePackIconCollection" |
    "removePackIconAssets" |
    "restorePackIconAssets" |
    "pagePackIconSafety"
  >>;
  packExchange?: DesktopApi["packExchange"];
  getCopilotState(): PackCreatorCopilotState;
  getPackIntakeState?(): PackIntakeStateV1 | null;
  isPackIntakeWorkspaceRolledBack?(workspaceId: string): boolean;
  getPackChatState?(): PackChatStateV1 | null;
  isPackChatActive?(): boolean;
  onPackChatStateChange?(state: PackChatStateV1): void;
  onPackIconAcceptanceProgress?(
    listener: (progress: PackIconCollectionAcceptanceProgress) => void,
  ): () => void;
  onPackLibraryChange?(source: "component" | "icons" | "accepted" | "all"): void;
  onPackDeleted?(): void | Promise<void>;
  onAcceptedPackChange?(record: PackLibraryRecordV1 | null): void;
  onPackDestinationOpening?(): void;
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
  ): Promise<PackWorkspaceSnapshotV1 | PackIconCollectionBrowserSnapshotV2 |
    PackIconCollectionWorkspaceSnapshotV2>;
  refreshCopilot(): Promise<void>;
  getDemoTarget(): PackDemoTarget | null;
  onWorkspaceChange?(
    snapshot: PackWorkspaceSnapshotV1 | PackIconCollectionBrowserSnapshotV2 |
      PackIconCollectionWorkspaceSnapshotV2 | null,
  ): void;
  beforeCloseWorkspace?(appExit?: boolean): Promise<void>;
  registerExitGuard?(guard: ((appExit?: boolean) => Promise<boolean>) | null): void;
  getPackReferences?(): Array<{ referenceId: string; url: string }>;
  getPackBrowserId?(): string | null;
  onOpenPackReferences?(): void;
  setWorkspaceNotice?(content: HTMLElement | null): void;
  openReference?(referenceId: string): Promise<void>;
  onComponentSelectionChange?(componentName: string | null): void;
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
  if (!build || build.status === "not-run") return "Build has not run";
  const status = build.status === "timed-out" ? "timed out" : build.status;
  const count = build.outputs.length;
  if (!count) return `Build ${status}`;
  const bytes = build.outputs.reduce((sum, output) => sum + output.byteCount, 0);
  const size = bytes < 1000
    ? `${bytes} ${bytes === 1 ? "byte" : "bytes"}`
    : `${(bytes / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} KB`;
  return `Build ${status} · ${count} ${count === 1 ? "file" : "files"} · ${size}`;
}

type PackNoticeArea = "workspace" | "acceptance";

const acceptanceCheckTitles = {
  schema: "Pack format",
  build: "Build",
  controls: "Controls",
  evidence: "Evidence",
  fidelity: "Fidelity",
  isolation: "Isolation",
};

export function packIconWorkspaceStatus(
  snapshot: PackIconCollectionBrowserSnapshotV2 | PackIconCollectionWorkspaceSnapshotV2,
  accepted: boolean,
  failedChatMessage: boolean,
  activeChat = false,
): "Accepted" | "Failed" | "Ready" | "Building" | "Working" | "Paused" | "Stopped" | "Not started" {
  if (accepted) return "Accepted";
  if (activeChat && snapshot.creationTask?.status !== "running") return "Working";
  if (snapshot.creationTask?.status === "running") return "Building";
  if (snapshot.candidate?.status === "validated-candidate" &&
      snapshot.candidate.packageContentHash) return "Ready";
  if (snapshot.creationTask?.status === "failed" || failedChatMessage) return "Failed";
  if ("assetCount" in snapshot ? snapshot.assetCount > 0 : snapshot.assets.length > 0) return "Ready";
  if (snapshot.creationTask?.status === "paused") return "Paused";
  if (snapshot.creationTask?.status === "stopped") return "Stopped";
  return "Not started";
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
    appearance?: "primary" | "secondary" | "subtle";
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
  startNew(kind?: PackIntakeStateV1["kind"]): Promise<boolean>;
  openIntake(): void;
  restoreIntake(workspaceId: string): void;
  openList(): Promise<boolean>;
  openAccepted(record: PackLibraryRecordV1 & {
    name?: string;
    kind?: "components" | "icons";
  }): Promise<boolean>;
  activeAcceptedPack(): PackLibraryRecordV1 | null;
  requestDelete(id: string, name: string, usedByProjectCount?: number): void;
  requestDeleteCurrent(): void;
  openWorkspace(snapshot: PackWorkspaceSnapshotV1 |
    PackIconCollectionBrowserSnapshotV2 | PackIconCollectionWorkspaceSnapshotV2): void;
  flushCanvasEdits(): Promise<boolean>;
  openOverview(focusCaptureReview?: boolean): void;
  showNotice(message: string, isError?: boolean): void;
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
  let iconSnapshot: PackIconCollectionBrowserSnapshotV2 | null = null;
  let iconMode = false;
  let createOpen = false;
  let selectedKind: "components" | "icons" | null = null;
  let iconGeneration = 0;
  let iconSearchQuery = "";
  let iconCategory = "All";
  const iconMarkedAssetIds = new Set<string>();
  let iconRemovedTrayExpanded = false;
  let iconPageNumber = 1;
  let iconPage: PackIconCollectionPageV2 | null = null;
  let iconPageLoading = false;
  let iconPageError = "";
  const iconPageGenerations = { active: 0, removed: 0, safety: 0 };
  let iconRemovedPageNumber = 1;
  let iconRemovedPage: PackIconCollectionPageV2 | null = null;
  let iconRemovedLoading = false;
  let iconSafetyExpanded = false;
  let iconSafetyPageNumber = 1;
  let iconSafetyPage: PackIconCollectionPageV2 | null = null;
  let iconInspectedAssetId: string | null = null;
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
  const iconMountedThumbnailKeys = new Set<string>();
  const iconThumbnailObserverTargets = new WeakMap<HTMLElement, string>();
  let iconThumbnailObserver: IntersectionObserver | null = null;
  let iconDrafts: PackIconCollectionDraftListItemV2[] = [];
  let iconDraftsLoading = false;
  let iconDraftsError = "";
  let iconPreview: { assetId: string; variant: "original" | "packaged"; dataUrl: string } | null = null;
  let acceptedIconPackDetails: NonNullable<Awaited<ReturnType<DesktopApi["loadAcceptedPackIconCollection"]>>> | null = null;
  let acceptedIconSafetyPage: Awaited<ReturnType<DesktopApi["pagePackIconSafety"]>> | null = null;
  let acceptedIconSafetyPageNumber = 1;
  let exchangeProgress: import("../shared/pack-exchange.js").PackExchangeProgressEvent | null = null;
  let exchangeOperationId: string | null = null;
  let exchangeBusy = false;
  let exchangeNotice = "";
  let exchangeError = false;
  let exchangeApproval:
    | { kind: "publish"; plan: import("../shared/pack-exchange.js").PackExchangeGitHubPublishPlan }
    | { kind: "import"; plan: import("../shared/pack-exchange.js").PackExchangeGitHubImportPlan }
    | null = null;
  const packExchange = options.packExchange;
  const exchangeProgressUnsubscribe = packExchange?.onProgress((event) => {
    exchangeProgress = event;
    exchangeOperationId = event.operationId;
    render();
  }) ?? (() => {});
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
  const rerenderVirtualIcons = (event: Event) => {
    const target = event.target;
    if (iconMode && target instanceof Element && target.classList.contains("pack-creator-host")) {
      const host = target.firstElementChild as HTMLElement | null;
      if (host) requestAnimationFrame(() => renderIconWorkspace(host));
    }
  };
  window.addEventListener("scroll", rerenderVirtualIcons, true);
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
  let captureGroupTextReviewed = false;
  let captureAllowModelContext = false;
  let sendDisclosure: PackSendDisclosureV1 | null = null;
  let sendApprovalChecked = false;
  let disclosureHasUnsupportedEvidence = false;
  let acceptancePreview: PackLibraryAcceptancePreviewV1 | null = null;
  let stoppingCreationTaskId: string | null = null;
  let acceptedPack: PackLibraryRecordV1 | null = null;
  let acceptedCandidate: NonNullable<PackLibraryAcceptancePreviewV1["candidate"]> | null = null;
  let acceptedPackRecords: Array<PackLibraryRecordV1 & {
    usedByProjectCount?: number;
    name?: string;
    kind?: "components" | "icons";
    previewIcons?: import("../shared/pack-icon-collection.js").PackIconListPreviewV1[];
  }> = [];
  let deletingPackId: {
    id: string;
    name: string;
    usedByProjectCount: number;
    scope: "item" | "saved-versions";
  } | null = null;
  let deletingPackInProgress = false;
  let acceptedPackSummaries = new Map<string, { name: string; kind: string }>();
  let acceptedPackDetails: AcceptedPackBrowserItemV1 | null = null;
  let acceptedPackLoadingId: string | null = null;
  let acceptedPackPendingRecord: (PackLibraryRecordV1 & {
    name?: string;
    kind?: "components" | "icons";
  }) | null = null;
  let acceptedPackError = "";
  let acceptedLibraryLoading = true;
  let acceptedLibraryGeneration = 0;
  let acceptedPackOpenGeneration = 0;
  let acceptedLibraryComponentId = "";
  let selectedComponentId = "";
  let selectedProfileId = "";
  let iconAcceptance: {
    token: PackWorkspaceOperation;
    workspaceId: string;
    packageContentHash: string;
  } | null = null;
  let lastSuccessfulPreview: {
    candidateId: string;
    candidateRevision: number;
    candidateHash: string;
    componentName: string;
    profileName: string;
  } | null = null;
  let selectedCueId = "";
  let componentEditorState: ComponentPackEditorState | undefined;
  let allowInitialSnapshot = true;
  let busy = "";
  let acceptanceBusy = "";
  let notice = "";
  let noticeIsError = false;
  let noticeArea: PackNoticeArea = "workspace";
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

  function normalizedIconReferences(snapshot: PackIconCollectionBrowserSnapshotV2): string[] {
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

  function iconDisplayName(asset: PackIconCollectionWorkspaceSnapshotV2["assets"][number] |
    PackIconCollectionPageV2["rows"][number]): string {
    return asset.name
      .replace(/\.[a-z0-9]+$/iu, "")
      .replace(/[-_]+/gu, " ")
      .replace(/([a-z])([A-Z])/gu, "$1 $2")
      .replace(/\s+/gu, " ")
      .trim();
  }

  function iconCategoryName(asset: PackIconCollectionWorkspaceSnapshotV2["assets"][number] |
    PackIconCollectionPageV2["rows"][number]): string {
    if ("displayName" in asset) return asset.category;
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

  function resetIconEphemeralState(): void {
    iconSearchQuery = "";
    iconCategory = "All";
    iconMarkedAssetIds.clear();
    iconRemovedTrayExpanded = false;
    iconPageNumber = 1;
    iconPage = null;
    iconPageLoading = false;
    iconPageError = "";
    iconRemovedPageNumber = 1;
    iconRemovedPage = null;
    iconRemovedLoading = false;
    iconSafetyExpanded = false;
    iconSafetyPageNumber = 1;
    iconSafetyPage = null;
    iconThumbnailGeneration += 1;
    iconInspectedAssetId = null;
    iconPreviewVariant = "original";
    iconPreview = null;
    pendingPackagedPreview = null;
    iconThumbnailGeneration += 1;
    iconPageGenerations.active++;
    iconPageGenerations.removed++;
    iconPageGenerations.safety++;
    iconThumbnailObserver?.disconnect();
    iconThumbnailObserver = null;
    iconPreviewQueue.length = 0;
    iconPreviewVisible.clear();
    iconMountedThumbnailKeys.clear();
    for (const url of iconThumbnailUrls.values()) {
      if (url.startsWith("blob:")) URL.revokeObjectURL(url);
    }
    iconThumbnailUrls.clear();
    iconThumbnailRequests.clear();
    iconTileNodes.clear();
  }

  function resetWorkspaceEphemeralState(): void {
    clearPendingExitDecision();
    resetIconEphemeralState();
    for (const key of packChatCanvasDrafts.keys()) packChatCanvasDrafts.delete(key);
    packChatCanvasSaves.clear();
    intakeCanvasDraft = null;
    briefCanvasDraft = null;
    candidateCanvasDraft = null;
    componentEditorState = undefined;
    capturePreview?.bytes.fill(0);
    capturePreview = null;
    captureRedactions = [];
    captureRedactionMode = false;
    captureContentReviewed = false;
    captureGroupTextReviewed = false;
    sendDisclosure = null;
    sendApprovalChecked = false;
    acceptancePreview = null;
    acceptanceBusy = "";
    if (noticeArea === "acceptance") setNotice("");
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
        confirmedFields: [...draft.fields],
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
    kind: "update-brief" | "set-source-label",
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
    kind: "capture-setup",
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
    if (key === "capture:setup") return latestAcceptedCaptureChange("capture-setup");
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
    return {
      kind: "capture-setup",
      referenceId: "",
      surfaceId: "",
      profileId: "",
      stateDescription: "",
    };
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
    if (key === "capture:setup") return "Set reference capture details";
    return "Update Pack scope";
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
          ? iconWorkspaceBinding(snapshot as PackIconCollectionBrowserSnapshotV2)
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

  function iconWorkspaceBinding(snapshot: PackIconCollectionBrowserSnapshotV2) {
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

  function installIconSnapshot(
    snapshotValue: PackIconCollectionBrowserSnapshotV2 | PackIconCollectionWorkspaceSnapshotV2,
  ): void {
    if (options.isPackIntakeWorkspaceRolledBack?.(snapshotValue.workspaceId)) return;
    const inventoryChanged = !iconSnapshot ||
      !("inventoryHash" in snapshotValue) ||
      snapshotValue.inventoryHash !== iconSnapshot.inventoryHash;
    const snapshot: PackIconCollectionBrowserSnapshotV2 = "assetCount" in snapshotValue
      ? snapshotValue
      : {
        ...snapshotValue,
        assets: [],
        findings: [],
        assetCount: snapshotValue.assets.length,
        activeAssetCount: snapshotValue.assets.filter((asset) => asset.selected).length,
        removedAssetCount: snapshotValue.assets.filter((asset) => !asset.selected).length,
        skippedAssetCount: snapshotValue.findings.filter((finding) =>
          finding.message.startsWith("Skipped unsafe SVG ")).length,
        lastRemovedAssetId: [...snapshotValue.assets].reverse().find((asset) => !asset.selected)?.assetId ?? null,
        inventoryHash: "",
      };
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
    if (iconPage && !iconPage.rows.some((asset) => asset.assetId === iconPreview?.assetId) ||
        (iconPreview?.variant === "packaged" &&
          snapshot.candidate?.packageContentHash !== previousPackageHash)) {
      iconPreview = null;
    }
    if (iconInspectedAssetId && iconPage &&
        !iconPage.rows.some((asset) => asset.assetId === iconInspectedAssetId)) {
      iconInspectedAssetId = null;
    }
    options.onWorkspaceChange?.(snapshot);
    const packageContentHash = snapshot.candidate?.packageContentHash ?? null;
    const packagedCandidate = Boolean(packageContentHash) &&
      packageContentHash !== previousPackageHash;
    const inspectedPackagedAsset = iconPage?.rows.find((asset) =>
      asset.assetId === iconInspectedAssetId &&
      asset.selected
    );
    const packagedAsset = packagedCandidate
      ? inspectedPackagedAsset ?? (!iconInspectedAssetId
        ? iconPage?.rows.find((asset) => asset.selected)
        : null)
        ?? (!iconInspectedAssetId && snapshot.candidate?.output.selectedAssetIds.length
          ? { assetId: snapshot.candidate.output.selectedAssetIds[0]! } as PackIconCollectionPageV2["rows"][number]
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
    iconPageNumber = Math.min(iconPageNumber, iconPage?.pageCount ?? iconPageNumber);
    if (inventoryChanged) {
      iconPage = null;
      void loadIconPages("active");
      if (snapshot.removedAssetCount > 0) {
        iconRemovedPage = null;
        void loadIconPages("removed");
      }
    }
    if (iconSafetyExpanded) void loadIconPages("safety");
  }

  function receiveIconSnapshot(snapshot: PackIconCollectionBrowserSnapshotV2): void {
    if (!mounted || options.isPackIntakeWorkspaceRolledBack?.(snapshot.workspaceId)) return;
    if (iconSnapshot) {
      if (iconSnapshot.workspaceId !== snapshot.workspaceId) return;
    } else if (current || !options.getPackIntakeState?.()) {
      return;
    }
    installIconSnapshot(snapshot);
    render();
  }

  function setNotice(message: string, isError = false, area: PackNoticeArea = "workspace"): void {
    notice = errorText(message, "");
    noticeIsError = isError;
    noticeArea = area;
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

  function clearPendingExitDecision(): void {
    closeConfirmation = false;
    const resolve = resolveExitDecision;
    resolveExitDecision = null;
    exitDecision = null;
    resolve?.(false);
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
        options.onPackLibraryChange?.("component");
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
      options.onPackLibraryChange?.("component");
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

  async function requestExitWorkspaceDecision(appExit = false): Promise<boolean> {
    if (busy) return false;
    if (!current && !iconSnapshot && !hasUnsavedWorkspaceChanges()) return true;
    if (iconMode) {
      const task = iconSnapshot?.creationTask;
      if (task?.status === "running") {
        await stopIconCreationTask();
        if (iconSnapshot?.creationTask?.status !== "stopped") return false;
      }
      if (iconSnapshot && !hasUnsavedPackChatCanvasDrafts(iconSnapshot.workspaceId)) return true;
      if (exitDecision) return exitDecision;
      closeConfirmation = true;
      exitDecision = new Promise((resolve) => { resolveExitDecision = resolve; });
      render();
      return exitDecision;
    }
    if (exitDecision) return exitDecision;
    const taskActive = current?.creationTask?.status === "running" ||
      current?.creationTask?.status === "paused";
    if (current && candidateSaved === "saved" && !taskActive &&
        !hasUnsavedWorkspaceChanges() &&
        !hasUnsavedPackChatCanvasDrafts(current.workspaceId)) {
      return true;
    }
    closeConfirmation = true;
    exitDecision = new Promise((resolve) => { resolveExitDecision = resolve; });
    render();
    return exitDecision;
  }

  async function requestExitWorkspace(appExit = false): Promise<boolean> {
    const allowed = await requestExitWorkspaceDecision(appExit);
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
    clearPendingExitDecision();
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
      captureGroupTextReviewed = false;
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

  function receiveSnapshot(snapshot: PackWorkspaceSnapshotV1, persisted?: boolean): void {
    if (!mounted || iconSnapshot || closedWorkspaceIds.has(snapshot.workspaceId)) return;
    if (persisted && current?.workspaceId === snapshot.workspaceId &&
        current.revision === snapshot.revision) {
      // A save writes the current revision without changing it.
      if (candidateSaved !== "saved") {
        candidateSaved = "saved";
        render();
      }
      return;
    }
    if (!canReplacePackWorkspaceSnapshot(current, snapshot)) return;
    installSnapshot(snapshot);
    if (persisted !== undefined && current?.revision === snapshot.revision) {
      candidateSaved = persisted ? "saved" : "unsaved";
    }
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
      captureGroupTextReviewed = false;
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
    captureGroupTextReviewed = false;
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

  function openReferenceFromPack(referenceId: string): void {
    options.openReference?.(referenceId).catch((error: unknown) => {
      setNotice(errorText(error), true);
      render();
    });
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

  async function recordCaptureEvidence(): Promise<void> {
    if (!await flushCanvasEdits()) return;
    if (!current || !capturePreview || busy) return;
    if (!captureContentReviewed) {
      setNotice("Review the capture and confirm that private details are hidden.", true);
      render();
      return;
    }
    if ((capturePreview.domPreview !== undefined ||
         capturePreview.stylesPreview !== undefined) &&
        !captureGroupTextReviewed) {
      setNotice("The captured page text cannot be shown. Capture the page again.", true);
      render();
      return;
    }
    const token = operation();
    busy = "Saving reviewed capture…";
    setNotice("");
    render();
    let redactedBytes: Uint8Array | undefined;
    try {
      if (captureRedactions.length > 0) redactedBytes = await makeRedactedCapture();
      if (!operationIsCurrent(token)) return;
      const item = await options.api.reviewPackBrowserEvidence({
        schemaVersion: 1,
        binding: packWorkspaceBinding(current),
        captureId: capturePreview.captureId,
        sha256: capturePreview.sha256,
        contentReviewed: true,
        redaction: redactedBytes ? "reviewed" : "not-required",
        ...(redactedBytes ? { redactedBytes } : {}),
        allowModelContext: captureAllowModelContext,
        ...(captureGroupTextReviewed
          ? { groupTextReviewed: true }
          : {}),
      });
      if (!operationIsCurrent(token)) return;
      capturePreview.bytes.fill(0);
      capturePreview = null;
      captureRedactions = [];
      captureRedactionMode = false;
      captureContentReviewed = false;
      captureGroupTextReviewed = false;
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
    options.onPackDestinationOpening?.();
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
      if (updated.revision === previous.revision &&
          ("assetCount" in updated ? updated.assetCount : updated.assets.length) === previous.assetCount) {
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
    const assetIds = new Set(iconPage?.validMarkedAssetIds ?? []);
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
    await selectIconAssetIds(iconPage?.rows.map((asset) => asset.assetId) ?? [], selected);
  }

  async function updateIconInclusion(assetIds: string[], message: string): Promise<void> {
    if (!iconSnapshot || busy) return;
    const token = iconOperation();
    busy = "Updating the Pack…";
    setNotice("");
    render();
    try {
      const updated = await options.api.selectPackIconAssets({
        binding: iconWorkspaceBinding(iconSnapshot),
        assetIds: [...new Set(assetIds)],
      });
      if (!iconOperationIsCurrent(token)) return;
      installIconSnapshot(updated);
      setNotice(message);
    } catch (error) {
      if (iconOperationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (iconOperationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function removeIconAssets(assetIds: string[]): Promise<void> {
    if (!iconSnapshot || !assetIds.length) return;
    if (!options.api.removePackIconAssets) return;
    const removed = new Set(assetIds);
    const snapshot = iconSnapshot;
    for (const assetId of removed) iconMarkedAssetIds.delete(assetId);
    const token = iconOperation();
    busy = "Updating the Pack…";
    render();
    try {
      const updated = await options.api.removePackIconAssets({
        binding: iconWorkspaceBinding(snapshot),
        assetIds: [...removed],
      });
      if (!iconOperationIsCurrent(token)) return;
      installIconSnapshot(updated);
      setNotice(`${removed.size} icon${removed.size === 1 ? "" : "s"} moved to Removed.`);
      await loadIconPages("active");
    } catch (error) {
      if (iconOperationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (iconOperationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  async function restoreIconAssets(assetIds: string[]): Promise<void> {
    if (!iconSnapshot || !assetIds.length) return;
    if (!options.api.restorePackIconAssets) return;
    const snapshot = iconSnapshot;
    const token = iconOperation();
    busy = "Updating the Pack…";
    render();
    try {
      const updated = await options.api.restorePackIconAssets({
        binding: iconWorkspaceBinding(snapshot),
        assetIds,
      });
      if (!iconOperationIsCurrent(token)) return;
      installIconSnapshot(updated);
      setNotice(`${assetIds.length} icon${assetIds.length === 1 ? "" : "s"} restored.`);
      await loadIconPages(iconRemovedTrayExpanded ? "removed" : "active");
    } catch (error) {
      if (iconOperationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (iconOperationIsCurrent(token)) {
        busy = "";
        render();
      }
    }
  }

  function toggleMarkedIcon(assetId: string): void {
    if (iconMarkedAssetIds.has(assetId)) iconMarkedAssetIds.delete(assetId);
    else iconMarkedAssetIds.add(assetId);
    const tile = iconTileNodes.get(assetId);
    if (tile) {
      const classes = tile.className.split(/\s+/u).filter((name) => name && name !== "is-marked");
      if (iconMarkedAssetIds.has(assetId)) classes.push("is-marked");
      tile.className = classes.join(" ");
      tile.setAttribute("aria-checked", String(iconMarkedAssetIds.has(assetId)));
    }
    render();
  }

  function moveIconTileFocus(
    current: PackIconCollectionPageV2["rows"][number],
    key: string,
    assets: PackIconCollectionPageV2["rows"],
    host: HTMLElement,
    columns: number,
  ): void {
    if (!assets.length) return;
    const index = assets.findIndex((asset) => asset.assetId === current.assetId);
    const offset = key === "Home" ? -assets.length
      : key === "End" ? assets.length
      : key === "ArrowLeft" ? -1
      : key === "ArrowRight" ? 1
      : key === "ArrowUp" ? -columns
      : columns;
    const target = assets[Math.max(0, Math.min(assets.length - 1, index + offset))];
    if (!target) return;
    Array.from(host.querySelectorAll<HTMLElement>("[data-pack-focus]"))
      .find((element) => element.dataset.packFocus === `icon-tile:${target.assetId}`)
      ?.focus();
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
      installIconSnapshot(updated as PackIconCollectionBrowserSnapshotV2);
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
  const iconPreviewQueue: Array<{
    key: string;
    run: () => Promise<void>;
    cancel: () => void;
  }> = [];
  const iconPreviewVisible = new Set<string>();
  function runIconPreviewQueue(): void {
    while (iconPreviewQueueActive < PACK_ICON_THUMBNAIL_IN_FLIGHT_LIMIT && iconPreviewQueue.length) {
      const task = iconPreviewQueue.shift()!;
      if (!iconPreviewVisible.has(task.key)) continue;
      iconPreviewQueueActive++;
      void task.run().finally(() => {
        iconPreviewQueueActive--;
        runIconPreviewQueue();
      });
    }
  }

  function thumbnailKey(
    snapshot: PackIconCollectionBrowserSnapshotV2,
    asset: PackIconCollectionPageV2["rows"][number],
  ): string {
    return `${snapshot.workspaceId}:${asset.assetId}:${asset.imageHash}:${snapshot.candidate?.packageContentHash ?? ""}`;
  }

  function loadIconThumbnail(
    snapshot: PackIconCollectionBrowserSnapshotV2,
    asset: PackIconCollectionPageV2["rows"][number],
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
      }).catch(() => {
        if (iconTileNodes.get(asset.assetId)?.contains(image)) showIconThumbnailFallback(image);
      });
      return;
    }
    if (!asset.selected) return;
    const generation = iconThumbnailGeneration;
    const revision = snapshot.revision;
    const request = new Promise<string>((resolve, reject) => {
      iconPreviewQueue.push({ key, cancel: () => reject(new Error("The icon tile left view.")), run: async () => {
        try {
          if (!iconSnapshot || iconSnapshot.workspaceId !== snapshot.workspaceId ||
              iconSnapshot.revision !== revision ||
              generation !== iconThumbnailGeneration) {
            throw new Error("The icon Pack workspace changed.");
          }
          const handle = await options.api.previewPackIcon({
            binding: iconWorkspaceBinding(iconSnapshot),
            assetId: asset.assetId,
            variant: "original",
            displaySize: 56,
            pixelRatio: 2,
          });
          if (!iconSnapshot || iconSnapshot.workspaceId !== snapshot.workspaceId ||
              iconSnapshot.revision !== revision ||
              generation !== iconThumbnailGeneration) {
            throw new Error("The icon Pack workspace changed.");
          }
          const result = await options.api.readPackIconPreview({
            binding: iconWorkspaceBinding(iconSnapshot),
            handleId: handle.handleId,
          });
          const url = `data:${result.mime};base64,${bytesToBase64(result.bytes)}`;
          if (!iconSnapshot || iconSnapshot.workspaceId !== snapshot.workspaceId ||
              iconSnapshot.revision !== revision ||
              generation !== iconThumbnailGeneration) throw new Error("The icon Pack workspace changed.");
          const evicted = [...iconThumbnailUrls.entries()]
            .find(([candidate]) => !iconMountedThumbnailKeys.has(candidate))?.[0];
          const revoked = evicted && iconThumbnailUrls.size >= iconThumbnailLimit
            ? iconThumbnailUrls.get(evicted)
            : null;
          setBoundedLruEntry(
            iconThumbnailUrls,
            key,
            url,
            iconThumbnailLimit,
            (candidate) => iconMountedThumbnailKeys.has(candidate),
          );
          if (evicted && revoked && !iconThumbnailUrls.has(evicted)) {
            if (revoked.startsWith("blob:")) URL.revokeObjectURL(revoked);
          }
          resolve(url);
        } catch (error) {
          reject(error);
        }
      }});
      runIconPreviewQueue();
    });
    iconThumbnailRequests.set(key, request);
    void request.then((url) => {
      if (generation === iconThumbnailGeneration &&
          iconTileNodes.get(asset.assetId)?.contains(image)) image.src = url;
      iconThumbnailRequests.delete(key);
    }).catch(() => {
      if (generation === iconThumbnailGeneration &&
          iconTileNodes.get(asset.assetId)?.contains(image)) {
        showIconThumbnailFallback(image);
      }
      iconThumbnailRequests.delete(key);
    });
  }

  function showIconThumbnailFallback(image: HTMLImageElement): void {
    image.hidden = true;
    const fallback = image.parentElement?.querySelector<HTMLElement>(".pack-icon-thumbnail-fallback");
    if (fallback) fallback.hidden = false;
  }

  function hostScrollContainer(element: HTMLElement): Element | null {
    if (typeof element.closest === "function") {
      return element.closest<HTMLElement>(".pack-creator-host") ?? null;
    }
    let parent = element.parentElement;
    while (parent) {
      if (parent.classList.contains("pack-creator-host")) return parent;
      parent = parent.parentElement;
    }
    return null;
  }

  function rowsHeight(count: number, columns: number, rowHeight: number): number {
    return Math.ceil(count / columns) * rowHeight;
  }

  async function loadIconPages(list: "active" | "removed" | "safety"): Promise<void> {
    const snapshot = iconSnapshot;
    if (!snapshot || !options.api.pagePackIconCollection) return;
    const token = ++iconPageGenerations[list];
    const page = list === "removed"
      ? iconRemovedPageNumber
      : list === "safety"
        ? iconSafetyPageNumber
        : iconPageNumber;
    if (list === "active") iconPageLoading = true;
    if (list === "removed") iconRemovedLoading = true;
    iconPageError = "";
    render();
    try {
      const result = await options.api.pagePackIconCollection({
        binding: iconWorkspaceBinding(snapshot),
        list,
        page,
        query: iconSearchQuery,
        category: iconCategory === "All" ? "All categories" : iconCategory,
        markedAssetIds: [...iconMarkedAssetIds],
      });
      if (token !== iconPageGenerations[list] || !iconSnapshot ||
          iconSnapshot.workspaceId !== snapshot.workspaceId ||
          iconSnapshot.revision !== snapshot.revision) return;
      for (const marked of [...iconMarkedAssetIds]) {
        if (!result.validMarkedAssetIds.includes(marked)) iconMarkedAssetIds.delete(marked);
      }
      if (list === "active") {
        iconPage = result;
        iconPageNumber = result.page;
      } else if (list === "removed") {
        iconRemovedPage = result;
        iconRemovedPageNumber = result.page;
      } else {
        iconSafetyPage = result;
        iconSafetyPageNumber = result.page;
      }
    } catch (error) {
      if (token !== iconPageGenerations[list]) return;
      iconPageError = errorText(error);
    } finally {
      if (token === iconPageGenerations[list]) {
        if (list === "active") iconPageLoading = false;
        if (list === "removed") iconRemovedLoading = false;
        render();
      }
    }
  }

  function requestIconThumbnailForElement(
    snapshot: PackIconCollectionBrowserSnapshotV2,
    asset: PackIconCollectionPageV2["rows"][number],
    host: HTMLElement,
  ): void {
    const image = node("img");
    image.alt = "";
    image.hidden = true;
    host.append(image);
    const key = thumbnailKey(snapshot, asset);
    const cached = iconThumbnailUrls.get(key);
    if (cached) {
      image.src = cached;
      image.hidden = false;
      return;
    }
    const render = iconThumbnailRequests.get(key) ?? new Promise<string>((resolve, reject) => {
      iconPreviewQueue.push({ key, cancel: () => reject(new Error("The icon tile left view.")), run: async () => {
        try {
          const handle = await options.api.previewPackIcon({
            binding: iconWorkspaceBinding(iconSnapshot!),
            assetId: asset.assetId,
            variant: "original",
            displaySize: 20,
            pixelRatio: 2,
          });
          const result = await options.api.readPackIconPreview({
            binding: iconWorkspaceBinding(iconSnapshot!),
            handleId: handle.handleId,
          });
          const url = `data:${result.mime};base64,${bytesToBase64(result.bytes)}`;
          iconThumbnailUrls.set(key, url);
          resolve(url);
        } catch (error) {
          reject(error);
        }
      }});
      runIconPreviewQueue();
    });
    void render.then((url) => {
      image.src = url;
      image.hidden = false;
    }).catch(() => {
      host.append(fluentStaticIcon("image-off", "pack-sheet-glyph"));
    });
  }

  function requestIconThumbnail(
    snapshot: PackIconCollectionBrowserSnapshotV2,
    asset: PackIconCollectionPageV2["rows"][number],
    image: HTMLImageElement,
  ): void {
    const key = thumbnailKey(snapshot, asset);
    iconMountedThumbnailKeys.add(key);
    if (typeof IntersectionObserver !== "function") iconPreviewVisible.add(key);
    iconThumbnailObserverTargets.set(image, key);
    if (typeof IntersectionObserver !== "function") {
      loadIconThumbnail(snapshot, asset, image);
      return;
    }
    if (!iconThumbnailObserver) {
      iconThumbnailObserver = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const target = entry.target as HTMLImageElement;
          const targetKey = iconThumbnailObserverTargets.get(target);
          if (!targetKey) continue;
          if (entry.isIntersecting) {
            iconPreviewVisible.add(targetKey);
            const assetKey = target.dataset.assetId;
            const row = iconPage?.rows.find((item) => item.assetId === assetKey) ??
              iconRemovedPage?.rows.find((item) => item.assetId === assetKey);
            if (row && iconSnapshot) loadIconThumbnail(iconSnapshot, row, target);
          } else {
            iconPreviewVisible.delete(targetKey);
            for (let index = iconPreviewQueue.length - 1; index >= 0; index--) {
              if (iconPreviewQueue[index]?.key === targetKey) {
                const [removed] = iconPreviewQueue.splice(index, 1);
                removed?.cancel();
              }
            }
          }
        }
      }, { root: hostScrollContainer(image) });
    }
    image.dataset.assetId = asset.assetId;
    iconThumbnailObserver.observe(image);
  }

  async function previewIcon(assetId: string, variant: "original" | "packaged"): Promise<void> {
    if (!iconSnapshot || busy) return;
    const asset = iconPage?.rows.find((item) => item.assetId === assetId);
    if ((!asset || !asset.selected) &&
        !(variant === "packaged" && iconSnapshot.candidate?.output.selectedAssetIds.includes(assetId))) {
      if (pendingPackagedPreview?.assetId === assetId) pendingPackagedPreview = null;
      setNotice("Select a safe icon before opening its preview.", true);
      render();
      return;
    }
    if (variant === "packaged" && !iconSnapshot.candidate?.packageContentHash) {
      if (pendingPackagedPreview?.assetId === assetId) pendingPackagedPreview = null;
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
      const handle = await options.api.previewPackIcon({
        binding,
        assetId,
        variant,
        displaySize: 56,
        pixelRatio: window.devicePixelRatio || 1,
      });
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
      if (iconOperationIsCurrent(token)) {
        setNotice(errorText(error), true);
        // render() retries a pending packaged preview; a failed attempt must not loop.
        if (pendingPackagedPreview?.assetId === assetId) pendingPackagedPreview = null;
      }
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
    iconAcceptance = {
      token,
      workspaceId: snapshot.workspaceId,
      packageContentHash,
    };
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
      acceptedPackRecords = [
        ...acceptedPackRecords.filter((accepted) =>
          accepted.packId !== record.packId ||
          accepted.version !== record.version ||
          accepted.contentHash !== record.contentHash),
        { ...record, kind: "icons" },
      ];
      setNotice("Icon Pack version accepted into the library.");
      if (options.onPackLibraryChange) options.onPackLibraryChange("accepted");
      else void refreshAcceptedLibrary().catch(() => undefined);
    } catch (error) {
      if (iconOperationIsCurrent(token)) setNotice(errorText(error), true);
    } finally {
      if (iconAcceptance?.token === token) iconAcceptance = null;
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

  async function decideAgentEvidence(
    evidenceId: string,
    decision: "accept" | "reject",
    groupTextReviewed?: boolean,
  ): Promise<void> {
    const decide = options.api.decidePackAgentEvidence;
    if (!current || busy || !decide) return;
    const receipt = current.selectedEvidence.find((item) => item.evidenceId === evidenceId);
    if (!receipt) return;
    const token = operation();
    busy = decision === "accept" ? "Accepting the capture…" : "Rejecting the capture…";
    setNotice("");
    render();
    try {
      const updated = await decide({
        schemaVersion: 1,
        binding: packWorkspaceBinding(current),
        evidenceId,
        sha256: receipt.sha256,
        decision,
        ...(groupTextReviewed !== undefined ? { groupTextReviewed } : {}),
      });
      if (!operationIsCurrent(token)) return;
      installSnapshot(updated);
      await refreshEvidence();
      if (decision === "reject" && options.api.loadPackChat) {
        const chat = await options.api.loadPackChat(packWorkspaceBinding(updated));
        if (operationIsCurrent(token)) options.onPackChatStateChange?.(chat);
      }
      setNotice(decision === "accept"
        ? "Capture accepted."
        : "Capture rejected. It no longer counts for coverage or fidelity.");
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
    busy = acceptanceBusy = "Checking Pack acceptance requirements…";
    acceptancePreview = null;
    setNotice("");
    render();
    try {
      const preview = await options.api.getPackLibraryAcceptanceData(packWorkspaceBinding(current));
      if (!operationIsCurrent(token)) return;
      if (!sameBinding(preview.binding, packWorkspaceBinding(current))) {
        setNotice("The Pack changed during the review. Reload the workspace state and review acceptance again.", true, "acceptance");
        return;
      }
      acceptancePreview = preview;
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true, "acceptance");
    } finally {
      if (operationIsCurrent(token)) {
        busy = acceptanceBusy = "";
        render();
      }
    }
  }

  async function validateCandidate(): Promise<void> {
    if (!current?.candidate || busy || !selectedModelId) return;
    const token = operation();
    const binding = packWorkspaceBinding(current);
    busy = acceptanceBusy = "Validating the Pack candidate…";
    acceptancePreview = null;
    setNotice("");
    render();
    try {
      const updated = await options.api.sendPackCreatorCommand({
        schemaVersion: 1,
        kind: "validate-candidate",
        binding,
        modelId: selectedModelId,
      });
      if (!operationIsCurrent(token)) return;
      installSnapshot(updated);
      busy = acceptanceBusy = "Checking Pack acceptance requirements…";
      render();
      const preview = await options.api.getPackLibraryAcceptanceData(packWorkspaceBinding(updated));
      if (!operationIsCurrent(token)) return;
      if (!sameBinding(preview.binding, packWorkspaceBinding(current))) {
        setNotice("The Pack changed during validation. Validate the candidate again.", true, "acceptance");
        return;
      }
      acceptancePreview = preview;
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true, "acceptance");
    } finally {
      if (operationIsCurrent(token)) {
        busy = acceptanceBusy = "";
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
    busy = acceptanceBusy = "Accepting the exact Pack version…";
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
      void refreshAcceptedLibrary();
      options.onPackLibraryChange?.("accepted");
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true, "acceptance");
    } finally {
      if (operationIsCurrent(token)) {
        busy = acceptanceBusy = "";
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

  function deletePackControl(
    id: string,
    name: string,
    usedByProjectCount = 0,
    scope: "item" | "saved-versions" = "item",
  ): HTMLElement {
    const control = node("button", undefined, "pack-library-delete");
    control.type = "button";
    control.disabled = deletingPackInProgress;
    control.dataset.packFocus = `delete-pack-${id}`;
    const label = scope === "saved-versions" ? `Delete saved versions of ${name}` : `Delete ${name}`;
    control.setAttribute("aria-label", label);
    control.title = label;
    control.append(fluentIcon("delete", "pack-sheet-glyph"));
    control.addEventListener("click", () => {
      deletingPackId = { id, name, usedByProjectCount, scope };
      render();
    });
    return control;
  }

  function appendPackDeleteConfirmation(row: HTMLElement, id: string): void {
    if (deletingPackId?.id !== id) return;
    const confirmation = node("div", undefined, "pack-library-delete-confirmation");
    confirmation.setAttribute("role", "group");
    const copy = node("span", deletingPackId.scope === "saved-versions"
      ? `Delete all saved versions of ${deletingPackId.name}? The draft is kept.`
      : `Delete ${deletingPackId.name}? This removes its downloaded files.`);
    if (deletingPackId.usedByProjectCount > 0) {
      copy.append(node(
        "span",
        ` Used by ${deletingPackId.usedByProjectCount} project${deletingPackId.usedByProjectCount === 1 ? "" : "s"}.`,
      ));
    }
    const actions = node("div", undefined, "pack-library-delete-actions");
    const remove = actionButton("Delete", () => { void deletePack(deletingPackId!); }, {
      disabled: deletingPackInProgress,
      focusKey: `confirm-delete-pack-${id}`,
    });
    remove.className = "pack-library-delete-danger";
    actions.append(remove, actionButton("Cancel", () => {
      deletingPackId = null;
      render();
    }, { disabled: deletingPackInProgress, focusKey: `cancel-delete-pack-${id}` }));
    confirmation.append(copy, actions);
    row.append(confirmation);
  }

  async function deletePack(target: { id: string; name: string; usedByProjectCount: number }): Promise<void> {
    if (deletingPackInProgress) return;
    deletingPackInProgress = true;
    setNotice("");
    render();
    try {
      await options.api.deletePack(target.id);
      deletingPackId = null;
      const deletedActivePack = current?.workspaceId === target.id || iconSnapshot?.workspaceId === target.id ||
          acceptedPackDetails?.record.packId === target.id ||
          acceptedIconPackDetails?.record.packId === target.id;
      if (deletedActivePack) {
        current = null;
        iconSnapshot = null;
        acceptedPackDetails = null;
        acceptedIconPackDetails = null;
        acceptedIconSafetyPage = null;
        acceptedIconSafetyPageNumber = 1;
        resetWorkspaceEphemeralState();
        options.onWorkspaceChange?.(null);
      }
      await Promise.all([refreshDrafts(), refreshIconDrafts(), refreshAcceptedLibrary()]);
      options.onPackLibraryChange?.("all");
      setNotice(`${target.name} was deleted.`);
      if (deletedActivePack) {
        busy = "";
        await options.onPackDeleted?.();
      }
    } catch (error) {
      setNotice(errorText(error), true);
    } finally {
      deletingPackInProgress = false;
      render();
    }
  }

  async function refreshAcceptedLibrary(): Promise<void> {
    const token = ++acceptedLibraryGeneration;
    acceptedLibraryLoading = true;
    if (!acceptedPackPendingRecord) acceptedPackLoadingId = null;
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
      acceptedPackSummaries = new Map(records.flatMap((record) => {
        if (!record.name || !record.kind) return [];
        return [[
          `${record.packId}@${record.version}:${record.contentHash}`,
          {
            name: record.name,
            kind: record.kind === "icons" ? "Icon collection" : "Component Pack",
          },
        ] as const];
      }));
      acceptedLibraryLoading = false;
      render();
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

  async function selectGitHubAccount(): Promise<
      import("../shared/pack-exchange.js").PackExchangeGitHubAccount | null
    > {
      if (!packExchange) {
        setExchangeNotice("Pack Exchange is unavailable.", true);
        return null;
      }
      const result = await packExchange.listGitHubAccounts();
      if (!result.tools.ready) {
        setExchangeNotice(result.tools.guidance ?? "GitHub tools are not ready.", true);
        return null;
      }
      if (!result.accounts.length) {
        setExchangeNotice("Sign in to GitHub before using Pack Exchange.", true);
        return null;
      }
      const choices = result.accounts.map((item) =>
        `${item.account} at ${item.host}`).join("\n");
      const selected = window.prompt(
        `Choose a GitHub account:\n${choices}`,
        result.accounts.find((item) => item.active)?.account ?? result.accounts[0]!.account,
      )?.trim();
      const account = result.accounts.find((item) =>
        item.account.toLocaleLowerCase() === selected?.toLocaleLowerCase());
      if (!account) setExchangeNotice("Choose a listed GitHub account.", true);
      return account ?? null;
    }

    function setExchangeNotice(message: string, error = false): void {
      exchangeNotice = message;
      exchangeError = error;
      render();
    }

    async function exportAcceptedPack(record: PackLibraryRecordV1): Promise<void> {
      if (!packExchange) {
        setExchangeNotice("Pack Exchange is unavailable.", true);
        return;
      }
      if (exchangeBusy) return;
      const operationId = crypto.randomUUID();
      exchangeBusy = true;
      exchangeOperationId = operationId;
      exchangeNotice = "";
      render();
      try {
        const result = await packExchange.exportZip({
          packId: record.packId,
          version: record.version,
          operationId,
        });
        setExchangeNotice(result.kind === "exported"
          ? `Exported Pack ZIP to ${result.filePath}.`
          : result.kind === "cancelled"
            ? "ZIP export stopped."
            : result.reason,
        result.kind === "failed");
      } catch (error) {
        setExchangeNotice(errorText(error), true);
      } finally {
        exchangeBusy = false;
        exchangeProgress = null;
        render();
      }
    }

    async function importPackExchangeZip(): Promise<void> {
      if (!packExchange) {
        setExchangeNotice("Pack Exchange is unavailable.", true);
        return;
      }
      if (exchangeBusy) return;
      const operationId = crypto.randomUUID();
      exchangeBusy = true;
      exchangeOperationId = operationId;
      exchangeNotice = "";
      render();
      try {
        const result = await packExchange.importZip({ operationId });
        if (result.kind === "imported" || result.kind === "already-installed") {
          await refreshAcceptedLibrary();
          options.onPackLibraryChange?.("accepted");
          setExchangeNotice(`Pack ${result.record.packId} version ${result.record.version} is in the library.`);
        } else if (result.kind === "cancelled") {
          setExchangeNotice("ZIP import stopped.");
        } else {
          setExchangeNotice(result.reason, true);
        }
      } catch (error) {
        setExchangeNotice(errorText(error), true);
      } finally {
        exchangeBusy = false;
        exchangeProgress = null;
        render();
      }
    }

    async function preparePackGitHubPublish(record: PackLibraryRecordV1): Promise<void> {
      if (!packExchange) {
        setExchangeNotice("Pack Exchange is unavailable.", true);
        return;
      }
      const account = await selectGitHubAccount();
      if (!account || exchangeBusy) return;
      const destination = window.prompt(
        "GitHub destination (owner/repository@branch)",
      )?.trim();
      const match = /^([^/]+)\/([^@]+)@(.+)$/u.exec(destination ?? "");
      if (!match) {
        setExchangeNotice("Enter owner/repository@branch.", true);
        return;
      }
      exchangeBusy = true;
      const operationId = crypto.randomUUID();
      exchangeOperationId = operationId;
      render();
      try {
        const result = await packExchange.prepareGitHubPublish({
          packId: record.packId,
          version: record.version,
          host: account.host,
          account: account.account,
          owner: match[1]!,
          repository: match[2]!,
          branch: match[3]!,
          createRepository: false,
          visibility: "private",
          createBranch: false,
          operationId,
        });
        if (result.kind === "ready-for-approval") {
          exchangeApproval = { kind: "publish", plan: result.plan };
          exchangeNotice = "";
        } else if (result.kind === "already-published") {
          setExchangeNotice(`Already published at ${result.folderPath}, commit ${result.commitId}.`);
        } else if (result.kind === "conflict") {
          setExchangeNotice(result.reason, true);
        } else if (result.kind === "blocked") {
          setExchangeNotice(result.guidance ?? result.reason, true);
        } else {
          setExchangeNotice("GitHub preparation stopped.");
        }
      } catch (error) {
        setExchangeNotice(errorText(error), true);
      } finally {
        exchangeBusy = false;
        exchangeProgress = null;
        render();
      }
    }

    async function preparePackGitHubImport(): Promise<void> {
      if (!packExchange) {
        setExchangeNotice("Pack Exchange is unavailable.", true);
        return;
      }
      const account = await selectGitHubAccount();
      if (!account || exchangeBusy) return;
      const source = window.prompt(
        "GitHub source (owner/repository@commit:packId/version)",
      )?.trim();
      const match = /^([^/]+)\/([^@]+)@([^:]+):(.+)\/([^/]+)$/u.exec(source ?? "");
      if (!match) {
        setExchangeNotice("Enter owner/repository@commit:packId/version.", true);
        return;
      }
      exchangeBusy = true;
      exchangeOperationId = null;
      render();
      try {
        const result = await packExchange.prepareGitHubImport({
          host: account.host,
          account: account.account,
          owner: match[1]!,
          repository: match[2]!,
          commitId: match[3]!,
          packId: match[4]!,
          version: match[5]!,
        });
        if (result.kind === "ready-for-approval") {
          exchangeApproval = { kind: "import", plan: result.plan };
          exchangeNotice = "";
        } else {
          setExchangeNotice(result.guidance ?? result.reason, true);
        }
      } catch (error) {
        setExchangeNotice(errorText(error), true);
      } finally {
        exchangeBusy = false;
        exchangeProgress = null;
        render();
      }
    }

    async function approvePackExchange(): Promise<void> {
      if (!packExchange) {
        setExchangeNotice("Pack Exchange is unavailable.", true);
        return;
      }
      if (!exchangeApproval || exchangeBusy) return;
      const approval = exchangeApproval;
      let publicConfirmed = false;
      if (approval.kind === "publish" && approval.plan.requiresPublicConfirmation) {
        publicConfirmed = window.confirm(
          "This action creates or updates a public GitHub repository. Publish this Pack?",
        );
        if (!publicConfirmed) return;
      }
      const operationId = crypto.randomUUID();
      exchangeBusy = true;
      exchangeOperationId = operationId;
      render();
      try {
        if (approval.kind === "publish") {
          const result = await packExchange.executeGitHubPublish({
            planId: approval.plan.planId,
            approved: true,
            ...(approval.plan.requiresPublicConfirmation ? { publicConfirmed } : {}),
            operationId,
          });
          setExchangeNotice(result.kind === "published"
            ? `Published to ${approval.plan.owner}/${approval.plan.repository} at commit ${result.commitId}.`
            : result.kind === "cancelled"
              ? "GitHub publish stopped."
              : "reason" in result ? result.reason : "GitHub publish did not complete.",
          result.kind !== "published" && result.kind !== "cancelled");
        } else {
          const result = await packExchange.executeGitHubImport({
            planId: approval.plan.planId,
            approved: true,
            operationId,
          });
          if (result.kind === "imported" || result.kind === "already-installed") {
            await refreshAcceptedLibrary();
            options.onPackLibraryChange?.("accepted");
            setExchangeNotice(`Imported ${result.record.packId} version ${result.record.version}.`);
          } else {
            setExchangeNotice(result.kind === "cancelled"
              ? "GitHub import stopped."
              : result.reason,
            result.kind !== "cancelled");
          }
        }
        exchangeApproval = null;
      } catch (error) {
        setExchangeNotice(errorText(error), true);
      } finally {
        exchangeBusy = false;
        exchangeProgress = null;
        render();
      }
    }

  async function openAcceptedPack(
    record: PackLibraryRecordV1 & { name?: string; kind?: "components" | "icons" },
  ): Promise<boolean> {
    options.onPackDestinationOpening?.();
    const token = ++acceptedPackOpenGeneration;
    acceptedPackLoadingId = `${record.packId}@${record.version}`;
    acceptedPackPendingRecord = record;
    acceptedPackError = "";
    acceptedPackDetails = null;
    acceptedIconPackDetails = null;
    options.onAcceptedPackChange?.(record);
    render();
    try {
      let loadedComponent: AcceptedPackBrowserItemV1 | null = null;
      const key = `${record.packId}@${record.version}:${record.contentHash}`;
      const kind = record.kind === "icons"
        ? "Icon collection"
        : acceptedPackSummaries.get(key)?.kind;
      let loadedIcon:
        NonNullable<Awaited<ReturnType<DesktopApi["loadAcceptedPackIconCollection"]>>> | null = null;
      if (kind === "Icon collection") {
        loadedIcon = await options.api.loadAcceptedPackIconCollection(
          record.packId, record.version);
        if (!loadedIcon) {
          throw new Error(
            `Accepted icon Pack version ${record.version} was not found. Refresh the library and try again.`,
          );
        }
      }
      if (!mounted || token !== acceptedPackOpenGeneration) return false;
      if (loadedIcon) {
        if (loadedIcon.record.packId !== record.packId ||
            loadedIcon.record.version !== record.version ||
            loadedIcon.record.contentHash !== record.contentHash ||
            loadedIcon.manifest.kind !== "icon-collection") {
          throw new Error("The accepted icon Pack changed while it was being opened. Refresh the library and try again.");
        }
        acceptedIconPackDetails = loadedIcon;
        acceptedPackPendingRecord = null;
        options.onAcceptedPackChange?.(loadedIcon.record);
        return true;
      }
      loadedComponent = await options.api.loadAcceptedPack(record.packId, record.version);
      if (!mounted || token !== acceptedPackOpenGeneration) return false;
      if (loadedComponent) {
        if (loadedComponent.record.packId !== record.packId ||
            loadedComponent.record.version !== record.version ||
            loadedComponent.record.contentHash !== record.contentHash) {
          throw new Error("The accepted Pack changed while it was being opened. Refresh the library and try again.");
        }
        acceptedPackDetails = loadedComponent;
        acceptedPackPendingRecord = null;
        options.onAcceptedPackChange?.(loadedComponent.record);
        acceptedLibraryComponentId = loadedComponent.components[0]?.componentId ?? "";
      }
      if (!loadedComponent) {
        throw new Error(`Accepted Pack version ${record.version} was not found. Refresh the library and try again.`);
      }
      return true;
    } catch (error) {
      if (!mounted || token !== acceptedPackOpenGeneration) return false;
      acceptedPackError = errorText(error);
      acceptedPackPendingRecord = null;
      options.onAcceptedPackChange?.(null);
      return false;
    } finally {
      if (mounted && token === acceptedPackOpenGeneration) {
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

  async function openComponentEditorPreview(
    componentId: string,
    profileId: string,
    stateId: string,
  ): Promise<void> {
    if (!current?.candidate || busy) return;
    const token = operation();
    busy = "Opening the Pack component preview…";
    setNotice("");
    renderSharedWorkspaceNotice();
    try {
      if (current.preview.status === "initializing" || current.preview.status === "ready") {
        const closed = await options.api.sendPackCreatorCommand({
          schemaVersion: 1,
          kind: "close-preview",
          binding: packWorkspaceBinding(current),
        });
        if (!operationIsCurrent(token)) return;
        installSnapshot(closed);
      }
      const updated = await options.api.sendPackCreatorCommand({
        schemaVersion: 1,
        kind: "open-preview",
        binding: packWorkspaceBinding(current!),
        componentId,
        profileId,
        stateId,
      });
      if (!operationIsCurrent(token)) return;
      installSnapshot(updated);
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
    const key = active.dataset.packFocus ?? active.dataset.componentPackFocus;
    if (!key) return null;
    const canSelect = active instanceof HTMLTextAreaElement ||
      active instanceof HTMLInputElement && ["text", "search", "url", "tel", "password"].includes(active.type);
    return {
      key,
      start: canSelect && (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) ? active.selectionStart : null,
      end: canSelect && (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) ? active.selectionEnd : null,
    };
  }

  function appendWorkspaceNotices(host: HTMLElement, area: PackNoticeArea): void {
    if (busy && area === (busy === acceptanceBusy ? "acceptance" : "workspace")) {
      const busyStatus = node("p", busy, "pack-notice");
      busyStatus.setAttribute("role", "status");
      busyStatus.setAttribute("aria-live", "polite");
      host.append(busyStatus);
    }
    if (notice && noticeArea === area) {
      const message = node("p", notice, `pack-notice${noticeIsError ? " pack-notice-error" : ""}`);
      message.setAttribute("role", noticeIsError ? "alert" : "status");
      message.setAttribute("aria-live", noticeIsError ? "assertive" : "polite");
      host.append(message);
      if (noticeIsError && current) {
        host.append(actionButton("Reload workspace state", () => { void refreshCurrent(area); }, {
          disabled: Boolean(busy),
          focusKey: "refresh-workspace",
        }));
      }
    }
  }

  function renderSharedWorkspaceNotice(): HTMLElement | null {
    const host = node("div", undefined, "pack-workspace-notice-content");
    appendWorkspaceNotices(host, "workspace");
    if ((current || iconSnapshot) && options.getPackIntakeState?.() && options.onCreatePackIntake) {
      host.append(node("p", "Pack Chat history is not saved.", "pack-notice pack-notice-error"));
      host.append(actionButton("Retry saving Pack Chat", () => {
        void retryPackIntakeMigration();
      }, {
        disabled: Boolean(busy),
        focusKey: "retry-pack-intake-migration",
      }));
    }
    if (closeConfirmation) renderCloseConfirmation(host);
    const content = host.children.length ? host : null;
    options.setWorkspaceNotice?.(content);
    return content;
  }

  function render(): void {
    if (!mounted) return;
    const sharedNotice = renderSharedWorkspaceNotice();
    const activeIntake = options.getPackIntakeState?.() ?? null;
    if (activeIntake && !current && !iconSnapshot) {
      selectedKind = activeIntake.kind;
      iconMode = activeIntake.kind === "icons";
    }
    const focus = focusState();
    if (iconSnapshot) {
      renderIconWorkspace(root);
      if (sharedNotice && !options.setWorkspaceNotice) {
        root.insertBefore(sharedNotice, root.firstChild);
      }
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
        const target = Array.from(root.querySelectorAll<HTMLElement>("[data-pack-focus], [data-component-pack-focus]"))
          .find((element) => (element.dataset.packFocus ?? element.dataset.componentPackFocus) === focus.key);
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
    root.replaceChildren();
    root.className = "pack-creator";

    const pageHeader = node("header", undefined, "pack-creator-header");
    const titleBlock = node("div");
    const title = node(
      "h1",
      acceptedPackDetails?.name ??
        acceptedIconPackDetails?.manifest.identity.name ??
        acceptedPackPendingRecord?.name ??
        (acceptedPackPendingRecord
          ? acceptedPackSummaries.get(
              `${acceptedPackPendingRecord.packId}@${acceptedPackPendingRecord.version}:${acceptedPackPendingRecord.contentHash}`,
            )?.name ?? acceptedPackPendingRecord.packId
          : current?.brief.product.name ?? (createOpen ? "New Pack" : "Packs")),
    );
    title.tabIndex = -1;
    titleBlock.append(title);
    if (!current && !iconSnapshot &&
        !acceptedPackDetails && !acceptedIconPackDetails && !acceptedPackPendingRecord) {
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
    if (current) {
      headerActions.append(deletePackControl(current.workspaceId, current.brief.product.name));
    } else if (acceptedPackDetails) {
      headerActions.append(deletePackControl(
        acceptedPackDetails.record.packId,
        acceptedPackDetails.name,
        acceptedPackRecords.find((record) =>
          record.packId === acceptedPackDetails?.record.packId &&
          record.version === acceptedPackDetails?.record.version)?.usedByProjectCount ?? 0,
        "saved-versions",
      ));
    } else if (acceptedIconPackDetails) {
      headerActions.append(deletePackControl(
        acceptedIconPackDetails.record.packId,
        acceptedIconPackDetails.manifest.identity.name,
        acceptedPackRecords.find((record) =>
          record.packId === acceptedIconPackDetails?.record.packId &&
          record.version === acceptedIconPackDetails?.record.version)?.usedByProjectCount ?? 0,
        "saved-versions",
      ));
    }
    const activeAccepted = Boolean(acceptedPackDetails || acceptedIconPackDetails ||
      acceptedPackPendingRecord);
    if (activeAccepted && !current && !iconSnapshot && !createOpen) {
      headerActions.append(actionButton("Back to Packs", () => {
        void dispose.openList();
      }, {
        disabled: Boolean(busy),
        focusKey: "back-to-packs",
      }));
    } else if (!current && !iconSnapshot && !createOpen) {
      headerActions.append(
        actionButton("Import ZIP", () => { void importPackExchangeZip(); }, {
          disabled: exchangeBusy || Boolean(busy),
          focusKey: "import-pack-zip",
        }),
        actionButton("Import from GitHub", () => { void preparePackGitHubImport(); }, {
          disabled: exchangeBusy || Boolean(busy),
          focusKey: "import-pack-github",
        }),
      );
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
          options.onFocusPackChat?.();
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
    }
    pageHeader.append(headerActions);
    if (deletingPackId &&
        deletingPackId.id !== current?.workspaceId &&
        deletingPackId.id !== acceptedPackDetails?.record.packId &&
        deletingPackId.id !== acceptedIconPackDetails?.record.packId) {
      appendPackDeleteConfirmation(pageHeader, deletingPackId.id);
    }
    if (current) appendPackDeleteConfirmation(pageHeader, current.workspaceId);
    if (acceptedPackDetails) appendPackDeleteConfirmation(pageHeader, acceptedPackDetails.record.packId);
    if (acceptedIconPackDetails) appendPackDeleteConfirmation(pageHeader, acceptedIconPackDetails.record.packId);
    root.append(pageHeader);
    if (sharedNotice && !options.setWorkspaceNotice) root.append(sharedNotice);

    if (loading && !current && !iconSnapshot) {
      const loadingStatus = node("p", "Checking for an open Pack workspace…");
      loadingStatus.setAttribute("role", "status");
      root.append(loadingStatus);
    } else if (current) {
      renderWorkspace(root);
    } else {
      renderStart(root);
    }
    updatePackPreviewLayout();
    if (focus) {
      const target = Array.from(root.querySelectorAll<HTMLElement>("[data-pack-focus], [data-component-pack-focus]"))
        .find((element) => (element.dataset.packFocus ?? element.dataset.componentPackFocus) === focus.key);
      if (target) target.focus();
      else if (focus.key.startsWith("capture-")) {
        const next = root.querySelector<HTMLElement>("[data-component-pack-focus^='capture-accept-']:not(:disabled)") ??
          root.querySelector<HTMLElement>("[data-component-pack-focus^='capture-reject-']") ??
          root.querySelector<HTMLElement>("[data-component-pack-focus='capture-next']");
        next?.focus();
      }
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
    const intakeStarted = Boolean(intake?.messages.some((message) => message.role === "user"));
    const hasScope = Boolean(visibleScope.productName || visibleScope.surfaces.length ||
      visibleScope.references.length || visibleScope.intendedContents || intakeStarted);
    if (!hasScope) {
      const empty = node("section", undefined, "pack-scope-empty");
      empty.append(
        node("h2", "What do you want to build?"),
        node("p", "Describe your Pack in Chat, or choose a starting point.", "pack-panel-hint"),
      );
      const prompts = node("div", undefined, "pack-starter-prompts");
      for (const [label, prompt] of [
        ["Icon Pack from a website", "Create an icon Pack from "],
        ["Component Pack from a web app", "Create a component Pack from "],
        ["Pack from the browser tab I open", "Create a Pack from the browser tab I open"],
      ] as const) {
        const start = actionButton(label, () => {
          if (label === "Icon Pack from a website") {
            void options.onStartPackIntake?.("icons").then(() => {
              options.onFocusPackChat?.(prompt, false);
            }).catch((error: unknown) => {
              setNotice(errorText(error), true);
              render();
            });
          } else {
            options.onFocusPackChat?.(prompt, false);
          }
        }, { disabled: !copilotReady, appearance: label === "Icon Pack from a website" ? "primary" : "secondary" });
        prompts.append(start);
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
        const remove = node("button");
        remove.type = "button";
        remove.setAttribute("aria-label", `Remove ${group.values.join(", ")}`);
        remove.append(fluentIcon("dismiss", "pack-sheet-glyph"));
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
      if (!ready) {
        const missing = selectedKind === "icons"
          ? [
              !visibleScope.productName.trim() ? "a Pack name" : "",
              !visibleScope.version?.trim() ? "a version" : "",
              !visibleScope.intendedContents?.trim() ? "the intended contents" : "",
            ].filter(Boolean)
          : [
              !visibleScope.productName.trim() ? "a product name" : "",
              !visibleScope.surfaces.length ? "at least one surface" : "",
            ].filter(Boolean);
        const next = node("p", `Next: describe ${missing.join(", ")} in Pack Chat.`, "pack-scope-next");
        next.setAttribute("role", "status");
        section.append(next);
      }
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
    if (!iconSnapshot) return;
    // The rebuild empties the host first. Keep its height until the new content is in place;
    // otherwise a layout read during the rebuild clamps the Pack scroll position back to the top.
    const lockedHeight = host.offsetHeight;
    if (lockedHeight > 0) host.style.minHeight = `${lockedHeight}px`;
    const active = document.activeElement as HTMLElement | null;
    const focusKey = active && active !== host && host.contains(active)
      ? active.dataset?.packFocus ?? "icon-canvas"
      : null;
    try {
      renderIconWorkspaceContent(host);
    } finally {
      if (lockedHeight > 0) host.style.minHeight = "";
    }
    // Keep keyboard scrolling (PageDown, arrows) working when the virtual window replaces the focused tile.
    if (focusKey && !host.contains(document.activeElement)) {
      const matching = Array.from(host.querySelectorAll<HTMLElement>("[data-pack-focus]"))
        .find((element) => element.dataset.packFocus === focusKey);
      const next = matching && !("disabled" in matching && matching.disabled)
        ? matching
        : undefined;
      const fallback =
        host.querySelector<HTMLElement>("[data-pack-focus='icon-results-heading']") ??
        host.querySelector<HTMLElement>(".pack-contact-sheet-canvas");
      (next ?? fallback)?.focus({ preventScroll: true });
    }
  }

  function renderIconWorkspaceContent(host: HTMLElement): void {
    const snapshot = iconSnapshot;
    if (!snapshot) return;
    host.className = "pack-creator pack-contact-sheet";
    host.replaceChildren();
    if (!iconPage && !iconPageLoading && !iconPageError) {
      void loadIconPages("active");
    }
    iconThumbnailObserver?.disconnect();
    iconThumbnailObserver = null;
    iconPreviewVisible.clear();
    iconMountedThumbnailKeys.clear();
    const directionContract = document.createComment?.(
      "THESIS: The Pack is a contact sheet checked at a glance; it refuses the form-and-panel workbench. " +
      "OWN-WORLD: Fluent 2 light tokens, neutral grounds, hairline strokes, brand blue #0f6cbd only for selection, focus, and the primary action, with Segoe UI Variable. " +
      "STORY: The author sees every downloaded icon in its source groups, removes the wrong ones, and undoes mistakes. " +
      "FIRST VIEWPORT: Slim Pack header, filter, sticky category headings, and a full-width auto-fill icon grid. " +
      "FORM: Category contact sheet with a floating selection bar and Removed tray; seed: c924563e (surface roll, mode operate, assigned index 4; this concept-seed version prints 8-hex keys and has no --check-seed).",
    );
    if (directionContract) host.append(directionContract);

    const activeCount = snapshot.activeAssetCount;
    const removedCount = snapshot.removedAssetCount;
    const page = iconPage;
    const removedPage = iconRemovedPage;
    const header = node("header", undefined, "pack-sheet-header");
    const identity = node("div", undefined, "pack-sheet-identity");
    identity.append(node("h1", snapshot.brief.product.name));
    const sourceSiteValue = normalizedIconReferences(snapshot)[0] ?? "Local source";
    let sourceSite = sourceSiteValue;
    try {
      sourceSite = new URL(sourceSiteValue).hostname;
    } catch {
      sourceSite = sourceSiteValue;
    }
    identity.append(node("p", `${snapshot.brief.version} · ${sourceSite} · ${activeCount.toLocaleString()} icons`, "pack-muted"));
    const chatMessages = options.getPackChatState?.()?.messages ?? [];
    const failedChatMessage = [...chatMessages]
      .reverse()
      .find((message) => message.role === "assistant" && message.status === "failed");
    const activeChat = options.isPackChatActive?.() ?? false;
    const acceptedCandidate = snapshot.candidate
      ? acceptedPackRecords.find((record) =>
        record.packId === snapshot.candidate!.output.identity.packId &&
        record.version === snapshot.candidate!.output.identity.version &&
        record.contentHash === snapshot.candidate!.packageContentHash)
      : null;
    const state = packIconWorkspaceStatus(
      snapshot,
      Boolean(acceptedCandidate),
      Boolean(failedChatMessage),
      activeChat,
    );
    const status = node(
      "span",
      state,
      `pack-sheet-status is-${state.toLowerCase()}`,
    );
    status.setAttribute("role", "status");
    const actions = node("div", undefined, "pack-sheet-header-actions");
    actions.append(status);
    actions.append(deletePackControl(snapshot.workspaceId, snapshot.brief.product.name));
    if (acceptedCandidate) {
      const accepted = node(
        "span",
        `Accepted version ${acceptedCandidate.version}`,
        "pack-sheet-status is-accepted",
      );
      accepted.setAttribute("role", "status");
      actions.append(accepted);
    } else if (snapshot.candidate?.status === "validated-candidate" &&
        snapshot.candidate.packageContentHash) {
      actions.append(actionButton("Accept Pack", () => {
        void acceptIconCollection();
      }, {
        disabled: Boolean(busy),
        appearance: "primary",
        focusKey: "accept-icon-pack",
      }));
    }
    const reference = snapshot.references.find((item) => /^https?:/u.test(item.url));
    if (reference && options.openReference) {
      const sourceLink = actionButton("Open source site", () => {
        openReferenceFromPack(reference.referenceId);
      }, { focusKey: "open-pack-source" });
      sourceLink.className = `${sourceLink.className} pack-sheet-source-link`.trim();
      const sourceLinkButton = sourceLink.querySelector<HTMLButtonElement>("button");
      if (sourceLinkButton) {
        sourceLinkButton.style.border = "0";
        sourceLinkButton.style.background = "transparent";
        sourceLinkButton.style.color = "var(--colorBrandForeground1)";
        sourceLinkButton.style.padding = "0";
        sourceLinkButton.style.minWidth = "0";
        sourceLinkButton.style.textDecoration = "none";
      }
      actions.append(sourceLink);
    }
    header.append(identity, actions);
    appendPackDeleteConfirmation(header, snapshot.workspaceId);
    host.append(header);

    const stateMessage = state === "Building"
      ? snapshot.creationTask?.message ?? ""
      : notice;
    if ((state === "Building" && stateMessage) || (notice && noticeIsError)) {
      const message = node("p", stateMessage, `pack-sheet-message${state === "Failed" || noticeIsError ? " is-error" : ""}`);
      message.setAttribute("role", state === "Failed" || noticeIsError ? "alert" : "status");
      host.append(message);
    }
    if (snapshot.skippedAssetCount) {
      const skippedSection = node("section", undefined, "pack-sheet-skipped-icons");
      skippedSection.setAttribute("aria-label", "Skipped unsafe SVG icons");
      skippedSection.append(node("h2", `Skipped icons (${snapshot.skippedAssetCount})`));
      const toggle = actionButton(      iconSafetyExpanded ? "Hide details" : "Show details", () => {
        iconSafetyExpanded = !iconSafetyExpanded;
        if (iconSafetyExpanded) void loadIconPages("safety");
        else renderIconWorkspace(host);
      }, { focusKey: "toggle-icon-safety" });
      skippedSection.append(toggle);
      if (iconSafetyExpanded) {
        const list = node("ul");
        for (const finding of iconSafetyPage?.safetyRows ?? []) list.append(node("li", finding.reason));
        skippedSection.append(list);
        const pager = node("nav", undefined, "pack-icon-pager");
        pager.setAttribute("aria-label", "Skipped icon detail pages");
        const previousSafety = node("button", "Previous");
        previousSafety.type = "button";
        previousSafety.disabled = !iconSafetyPage || iconSafetyPage.page <= 1;
        previousSafety.addEventListener("click", () => {
          iconSafetyPageNumber = Math.max(1, (iconSafetyPage?.page ?? 1) - 1);
          void loadIconPages("safety");
        });
        const nextSafety = node("button", "Next");
        nextSafety.type = "button";
        nextSafety.disabled = !iconSafetyPage || iconSafetyPage.page >= iconSafetyPage.pageCount;
        nextSafety.addEventListener("click", () => {
          iconSafetyPageNumber = (iconSafetyPage?.page ?? 1) + 1;
          void loadIconPages("safety");
        });
        pager.append(previousSafety, node(
          "span",
          iconSafetyPage
            ? `${iconSafetyPage.pageStart}–${iconSafetyPage.pageEnd} of ${iconSafetyPage.total} skipped icons`
            : "Loading details…",
        ), nextSafety);
        skippedSection.append(pager);
      }
      host.append(skippedSection);
    }
    if (state !== "Ready" && activeCount === 0) return;

    const filterBar = node("div", undefined, "pack-sheet-filter-bar");
    const filter = document.createElement("input");
    filter.type = "search";
    filter.placeholder = "Filter icons";
    filter.setAttribute("aria-label", "Filter icons");
    filter.value = iconSearchQuery;
    filter.dataset.packFocus = "icon-search";
    filter.addEventListener("input", () => {
      const start = filter.selectionStart;
      iconSearchQuery = filter.value;
      iconPageNumber = 1;
      iconPage = null;
      void loadIconPages("active");
      const next = host.querySelector<HTMLInputElement>("[data-pack-focus='icon-search']");
      next?.focus();
      if (start !== null) next?.setSelectionRange(start, start);
    });
    const categorySelect = document.createElement("select");
    categorySelect.setAttribute("aria-label", "Icon category");
    for (const category of ["All categories", ...(page?.categories.map((item) => item.name) ?? [])]) {
      const option = document.createElement("option");
      option.value = category;
      option.textContent = category === "All categories"
        ? category
        : `${category} (${page?.categories.find((item) => item.name === category)?.count ?? 0})`;
      categorySelect.append(option);
    }
    categorySelect.value = iconCategory === "All" ? "All categories" : iconCategory;
    categorySelect.addEventListener("change", () => {
      iconCategory = categorySelect.value === "All categories" ? "All" : categorySelect.value;
      iconPageNumber = 1;
      iconPage = null;
      void loadIconPages("active");
    });
    filterBar.append(filter, categorySelect);
    host.append(filterBar);

    const categories = new Map<string, NonNullable<typeof page>["rows"]>();
    for (const asset of page?.rows ?? []) {
      const category = iconCategoryName(asset);
      const list = categories.get(category) ?? [];
      list.push(asset);
      categories.set(category, list);
    }
    const allVisibleAssets = page?.rows ?? [];
    const sortedCategories = [...categories].sort(([, left], [, right]) => {
      const leftLast = Math.max(...left.map((asset) =>
        allVisibleAssets.findIndex((item) => item.assetId === asset.assetId)));
      const rightLast = Math.max(...right.map((asset) =>
        allVisibleAssets.findIndex((item) => item.assetId === asset.assetId)));
      return leftLast - rightLast;
    });
    const canvas = node("main", undefined, "pack-contact-sheet-canvas");
    const virtualStyles = node("style");
    const virtualRules: string[] = [];
    canvas.tabIndex = -1;
    canvas.dataset.packFocus = "icon-canvas";
    canvas.setAttribute("aria-label", `${snapshot.brief.product.name} icons`);
    const scrollHost = host.parentElement?.classList.contains("pack-creator-host")
      ? host.parentElement
      : host;
    const availableWidth = Math.max(112, (host.clientWidth || scrollHost.clientWidth || 1052) - 48);
    const columns = Math.max(1, Math.floor((availableWidth + 8) / 120));
    const rowHeight = 120;
    const viewportHeight = scrollHost.clientHeight || 720;
    const scrollTop = scrollHost.scrollTop;
    const canvasTop = Number.isFinite(canvas.offsetTop) ? canvas.offsetTop : 0;
    const viewportStart = Math.max(0, scrollTop - canvasTop);
    const atEnd = scrollTop > 0 &&
      scrollTop + scrollHost.clientHeight >= scrollHost.scrollHeight - 2;
    const viewportEnd = atEnd || allVisibleAssets.length <= 64
      ? Math.max(viewportStart + viewportHeight, rowsHeight(allVisibleAssets.length, columns, rowHeight))
      : viewportStart + viewportHeight;
    if (atEnd) {
      // Re-rendering at the bottom uses the final page window.
      iconPageNumber = Math.max(1, iconPage?.pageCount ?? 1);
    }
    const headingHeight = 48;
    const sectionGap = 12;
    iconMountedThumbnailKeys.clear();
    let categoryTop = 0;
    let priorEnd = 0;
    for (const [category, assets] of sortedCategories) {
      const rows = Math.ceil(assets.length / columns);
      const gridHeight = rows * rowHeight + 24;
      const categoryEnd = categoryTop + headingHeight + gridHeight;
      for (let index = 0; index < assets.length; index++) {
      }
      if (categoryEnd >= viewportStart && categoryTop <= viewportEnd) {
        if (categoryTop > priorEnd) {
          const spacer = node("div", undefined, "pack-virtual-spacer");
          const className = `pack-virtual-gap-${virtualRules.length}`;
          virtualRules.push(`.${className}{height:${categoryTop - priorEnd}px}`);
          spacer.classList.add(className);
          canvas.append(spacer);
        }
        const section = node("section", undefined, "pack-icon-section");
          const heading = node("h2", undefined, "pack-icon-category-heading");
          const categoryButton = node("button", category, "pack-icon-category-button");
          categoryButton.type = "button";
          categoryButton.addEventListener("click", () => {
            iconCategory = category;
            iconPageNumber = 1;
            void loadIconPages("active");
          });
          heading.append(categoryButton, node(
            "span",
            String(page?.categories.find((item) => item.name === category)?.count ?? assets.length),
            "pack-icon-category-count",
          ));
        heading.id = `pack-category-${category.replace(/[^a-z0-9]+/giu, "-").toLowerCase()}`;
        section.setAttribute("aria-labelledby", heading.id);
        const grid = node("div", undefined, "pack-contact-sheet-grid is-virtualized");
        grid.setAttribute("role", "grid");
        grid.setAttribute("aria-rowcount", String(rows));
        grid.setAttribute("aria-colcount", String(columns));
        const relativeStart = Math.max(0, viewportStart - (categoryTop + headingHeight));
        const relativeEnd = Math.max(0, viewportEnd - (categoryTop + headingHeight));
        const firstRow = assets.length <= 64
          ? 0
          : Math.max(0, Math.floor(relativeStart / rowHeight) - 1);
        const lastRow = assets.length <= 64 || atEnd
          ? rows
          : Math.min(rows, Math.ceil(relativeEnd / rowHeight) + 1);
        const firstIndex = firstRow * columns;
        const lastIndex = Math.min(assets.length, lastRow * columns);
        const className = `pack-virtual-grid-${virtualRules.length}`;
        virtualRules.push(`.${className}{height:${gridHeight}px;padding-top:${firstRow * rowHeight + 12}px}`);
        grid.classList.add(className);
        for (let index = firstIndex; index < lastIndex; index++) {
          const asset = assets[index]!;
          const tile = node("div", undefined, `pack-icon-tile${iconMarkedAssetIds.has(asset.assetId) ? " is-marked" : ""}`);
          tile.tabIndex = 0;
          tile.dataset.assetId = asset.assetId;
          tile.setAttribute("role", "checkbox");
          tile.setAttribute("aria-checked", String(iconMarkedAssetIds.has(asset.assetId)));
          tile.setAttribute("aria-label", iconDisplayName(asset));
          tile.setAttribute("aria-setsize", String(allVisibleAssets.length));
          tile.setAttribute("aria-posinset", String(allVisibleAssets.findIndex((item) => item.assetId === asset.assetId) + 1));
          tile.dataset.packFocus = `icon-tile:${asset.assetId}`;
          const art = node("span", undefined, "pack-icon-art-frame");
          const image = node("img", undefined, "pack-icon-art");
          image.alt = "";
          image.draggable = false;
          const fallback = node("span", undefined, "pack-icon-thumbnail-fallback");
          fallback.hidden = true;
          fallback.append(fluentStaticIcon("image-off", "pack-sheet-glyph"));
          image.addEventListener("error", () => showIconThumbnailFallback(image));
          requestIconThumbnail(snapshot, asset, image);
          const label = node("span", iconDisplayName(asset), "pack-icon-name");
          label.title = asset.name;
          const remove = node("button", undefined, "pack-icon-remove");
          remove.type = "button";
          remove.disabled = Boolean(busy);
          remove.dataset.packFocus = `remove-icon:${asset.assetId}`;
          remove.setAttribute("aria-label", `Remove ${iconDisplayName(asset)}`);
          remove.title = `Remove ${iconDisplayName(asset)}`;
          remove.append(fluentStaticIcon("dismiss", "pack-sheet-glyph"));
          remove.addEventListener("click", () => { void removeIconAssets([asset.assetId]); });
          if (iconMarkedAssetIds.has(asset.assetId)) {
            const check = node("span", undefined, "pack-icon-selection-check");
            check.append(fluentStaticIcon("check", "pack-sheet-glyph"));
            tile.append(check);
          }
          art.append(image, fallback);
          tile.append(art, label, remove);
          tile.addEventListener("click", (event) => {
            if ((event.target as HTMLElement).closest("button")) return;
            toggleMarkedIcon(asset.assetId);
          });
          tile.addEventListener("keydown", (event) => {
            if (event.key === " " || event.key === "Enter") {
              event.preventDefault?.();
              toggleMarkedIcon(asset.assetId);
            } else if (event.key === "Delete" || event.key === "Backspace") {
              event.preventDefault?.();
              const ids = iconMarkedAssetIds.size ? [...iconMarkedAssetIds] : [asset.assetId];
              void removeIconAssets(ids);
            } else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
              moveIconTileFocus(asset, event.key, allVisibleAssets, host, columns);
              event.preventDefault?.();
            }
          });
          iconTileNodes.set(asset.assetId, tile);
          grid.append(tile);
        }
        section.append(heading, grid);
        canvas.append(section);
        priorEnd = categoryEnd;
      }
      categoryTop = categoryEnd + sectionGap;
    }
    const totalHeight = categoryTop;
    if (totalHeight > priorEnd) {
      const spacer = node("div", undefined, "pack-virtual-spacer");
      const className = `pack-virtual-gap-${virtualRules.length}`;
      virtualRules.push(`.${className}{height:${totalHeight - priorEnd}px}`);
      spacer.classList.add(className);
      canvas.append(spacer);
    }
    if (categories.size === 0) {
      canvas.append(node("p", iconSearchQuery ? "No icons match this filter." : "No icons are in this Pack.", "pack-sheet-empty"));
    }
    virtualStyles.textContent = virtualRules.join("");
    canvas.prepend(virtualStyles);
    host.append(canvas);
    const activePager = node("nav", undefined, "pack-icon-pager");
    activePager.setAttribute("aria-label", "Icon pages");
    const resultHeading = node("h2", page
      ? page.total
        ? `${page.pageStart}–${page.pageEnd} of ${page.total.toLocaleString()} icons`
        : iconSearchQuery || iconCategory !== "All"
          ? "No matching icons."
          : "No icons are in this Pack."
      : "Loading icons…", "pack-icon-results-heading");
    resultHeading.tabIndex = -1;
    resultHeading.dataset.packFocus = "icon-results-heading";
    resultHeading.setAttribute("role", "status");
    resultHeading.setAttribute("aria-live", "polite");
    activePager.append(resultHeading);
    const previous = node("button", "Previous");
    previous.type = "button";
    previous.disabled = !page || page.page <= 1;
    previous.dataset.packFocus = "icon-page-previous";
    previous.addEventListener("click", () => {
      if (iconPageLoading) return;
      iconPageNumber = Math.max(1, (page?.page ?? 1) - 1);
      void loadIconPages("active");
    });
    const next = node("button", "Next");
    next.type = "button";
    next.disabled = !page || page.page >= page.pageCount;
    next.dataset.packFocus = "icon-page-next";
    next.addEventListener("click", () => {
      if (iconPageLoading) return;
      iconPageNumber = (page?.page ?? 1) + 1;
      void loadIconPages("active");
    });
    activePager.append(previous, next);
    if (iconPageError) {
      const error = node("p", iconPageError, "pack-notice-error");
      error.setAttribute("role", "alert");
      activePager.append(error, actionButton("Retry", () => { void loadIconPages("active"); }, {
        focusKey: "retry-icon-page",
      }));
    }
    host.append(activePager);

    if (iconMarkedAssetIds.size) {
      const selection = node("div", undefined, "pack-icon-selection-bar");
      selection.setAttribute("role", "region");
      selection.setAttribute("aria-label", "Icon selection actions");
      selection.append(node("span", `${iconMarkedAssetIds.size} selected`));
      selection.append(actionButton("Remove", () => { void removeIconAssets([...iconMarkedAssetIds]); }, {
        disabled: Boolean(busy), appearance: "primary", focusKey: "remove-selected-icons",
      }));
      selection.append(actionButton("Clear", () => {
        iconMarkedAssetIds.clear();
        renderIconWorkspace(host);
      }, { disabled: Boolean(busy), focusKey: "clear-icon-selection" }));
      host.append(selection);
    }

    if (removedCount === 0) return;
    const removed = node("section", undefined,
      `pack-removed-tray${iconRemovedTrayExpanded ? " is-expanded" : ""}`);
    const pill = node("div", undefined, "pack-removed-pill");
    const toggle = node(
      "button",
      iconRemovedTrayExpanded ? "Removed" : `Removed (${removedCount})`,
      "pack-removed-toggle",
    );
    toggle.type = "button";
    toggle.dataset.packFocus = "toggle-removed-icons";
    toggle.setAttribute("aria-expanded", String(iconRemovedTrayExpanded));
    toggle.addEventListener("click", () => {
      iconRemovedTrayExpanded = !iconRemovedTrayExpanded;
      if (iconRemovedTrayExpanded) void loadIconPages("removed");
      renderIconWorkspace(host);
    });
    const undo = node("button", "Undo", "pack-removed-undo");
    undo.type = "button";
    undo.disabled = Boolean(busy);
    undo.dataset.packFocus = "undo-last-icon";
    undo.addEventListener("click", () => {
      if (snapshot.lastRemovedAssetId) void restoreIconAssets([snapshot.lastRemovedAssetId]);
    });
    pill.append(toggle, node("span", "·"), undo);
    removed.append(pill);
    if (iconRemovedTrayExpanded) {
      const heading = node("h2", `Removed (${removedCount})`, "pack-removed-heading");
      const collapse = node("button", undefined, "pack-removed-collapse");
      collapse.type = "button";
      collapse.setAttribute("aria-label", "Collapse Removed");
      collapse.append(fluentIcon("chevron-up", "pack-sheet-glyph"));
      collapse.addEventListener("click", () => {
        iconRemovedTrayExpanded = false;
        renderIconWorkspace(host);
      });
      removed.append(heading, collapse);
      const list = node("div", undefined, "pack-removed-list");
      for (const asset of removedPage?.rows ?? []) {
        const chip = node("span", undefined, "pack-removed-chip");
        const thumbnail = node("span", undefined, "pack-removed-thumbnail");
        const cached = iconThumbnailUrls.get(thumbnailKey(snapshot, asset));
        if (cached) {
          const image = node("img");
          image.alt = "";
          image.src = cached;
          thumbnail.append(image);
        } else {
        requestIconThumbnailForElement(snapshot, asset, thumbnail);
        }
        chip.append(thumbnail, node("span", iconDisplayName(asset)));
        chip.append(actionButton("Undo", () => { void restoreIconAssets([asset.assetId]); }, {
          disabled: Boolean(busy), focusKey: `undo-icon:${asset.assetId}`,
        }));
        list.append(chip);
      }
      removed.append(list);
      const removedPager = node("nav", undefined, "pack-icon-pager");
      removedPager.setAttribute("aria-label", "Removed icon pages");
      const previousRemoved = node("button", "Previous");
      previousRemoved.type = "button";
      previousRemoved.disabled = iconRemovedLoading || !removedPage || removedPage.page <= 1;
      previousRemoved.dataset.packFocus = "removed-page-previous";
      previousRemoved.addEventListener("click", () => {
        iconRemovedPageNumber = Math.max(1, (removedPage?.page ?? 1) - 1);
        void loadIconPages("removed");
      });
      const nextRemoved = node("button", "Next");
      nextRemoved.type = "button";
      nextRemoved.disabled = iconRemovedLoading || !removedPage ||
        removedPage.page >= removedPage.pageCount;
      nextRemoved.dataset.packFocus = "removed-page-next";
      nextRemoved.addEventListener("click", () => {
        iconRemovedPageNumber = (removedPage?.page ?? 1) + 1;
        void loadIconPages("removed");
      });
      removedPager.append(
        previousRemoved,
        node("span", removedPage
          ? removedPage.total
            ? `${removedPage.pageStart}–${removedPage.pageEnd} of ${removedPage.total} removed icons`
            : "No removed icons"
          : "Loading removed icons…"),
        nextRemoved,
      );
      removed.append(removedPager);
    }
    host.append(removed);
  }

  function updatePackPreviewLayout(): void {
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
    const componentEditorHost = node("div", undefined, "component-pack-editor-host");
    host.append(componentEditorHost);
    const editor = renderComponentPackEditor(componentEditorHost, snapshot, {
      ...(componentEditorState ? { state: componentEditorState } : {}),
      onDraftChat: (text) => options.onFocusPackChat?.(text, false),
      listDependencies: (query) => options.api.listPackDependencies(query),
      getReferences: () => options.getPackReferences?.() ?? [],
      onOpenReference: openReferenceFromPack,
      onSetDependencies: async (dependencies) => {
        const active = current;
        if (!active?.candidate) return;
        busy = "Saving Pack dependencies…";
        render();
        try {
          const updated = await options.api.sendPackCreatorCommand({
            schemaVersion: 1,
            kind: "replace-source",
            binding: packWorkspaceBinding(active),
            candidate: {
              ...active.candidate.output,
              dependencies,
            },
          });
          installSnapshot(updated);
          await options.api.savePackCandidate(packWorkspaceBinding(updated));
          installSnapshot(updated);
          options.onPackLibraryChange?.("component");
          setNotice("Pack dependencies saved.");
        } catch (error) {
          setNotice(errorText(error), true);
        } finally {
          busy = "";
          render();
        }
      },
      onSetStrictVisual: async (strictVisual) => {
        const active = current;
        if (!active) return;
        busy = "Saving visual check setting…";
        render();
        try {
          const updated = await options.api.setPackStrictVisual(
            packWorkspaceBinding(active),
            strictVisual,
          );
          installSnapshot(updated);
          if (updated.candidate) await options.api.savePackCandidate(packWorkspaceBinding(updated));
          else await options.api.savePackBrief(packWorkspaceBinding(updated));
          installSnapshot(updated);
          setNotice(strictVisual
            ? "Strict visual checks are on."
            : "Strict visual checks are off. Over-limit visual differences are warnings.");
        } catch (error) {
          setNotice(errorText(error), true);
        } finally {
          busy = "";
          render();
        }
      },
      onOpenBrowser: () => {
        const reference = options.getPackReferences?.()[0];
        if (reference) openReferenceFromPack(reference.referenceId);
      },
      onComponentSelectionChange: (componentName) =>
        options.onComponentSelectionChange?.(componentName),
      onPreview: openComponentEditorPreview,
      onRetryPreview: async () => {
        if (componentEditorState) {
          await openComponentEditorPreview(
            componentEditorState.componentId,
            componentEditorState.profileId,
            componentEditorState.stateId,
          );
        }
      },
      onClosePreview: closeComponentPreview,
      loadEvidence: options.api.readPackEvidence,
      ...(options.api.decidePackAgentEvidence ? { onReviewEvidence: decideAgentEvidence } : {}),
      onReviewAcceptance: () => { void reviewLibraryAcceptance(); },
      onAcceptPack: () => { void acceptPack(); },
      loadArtifact: options.api.readPackArtifact,
      acceptanceReady: Boolean(acceptancePreview?.canAccept && acceptancePreview.packageContentHash &&
        sameBinding(acceptancePreview.binding, packWorkspaceBinding(snapshot))),
      acceptanceBlocked: Boolean(acceptancePreview?.blockers.length),
      acceptanceComplete: Boolean(acceptedPack && acceptedCandidate?.contentHash === snapshot.candidate?.contentHash),
    });
    componentEditorState = editor.state;
    previewLayoutTarget = editor.previewTarget;
    previewLayoutEnabled = snapshot.preview.status === "initializing" || snapshot.preview.status === "ready";
    if (previewLayoutTarget) previewLayoutObserver?.observe(previewLayoutTarget);
    const acceptance = node("div", undefined, "component-pack-acceptance");
    renderPackActions(acceptance, snapshot);
    host.append(acceptance);
    renderCaptureIdentityReasons(host, snapshot);
    const details = node("details", undefined, "pack-workspace-tools");
    details.append(node("summary", "Workspace tools"));
    const toolbar = node("div", undefined, "pack-workspace-toolbar");
    toolbar.append(node("p", !snapshot.candidate
      ? candidateSaved === "saved" ? "Brief saved." : "Brief not saved."
      : candidateSaved === "saved" ? "Candidate draft saved."
        : candidateSaved === "unsaved" ? "Candidate changes are not saved."
          : "Save status is unknown. Save the candidate draft before closing to keep it.", "pack-muted"));
    toolbar.append(actionButton("Refresh", () => { void refreshCurrent(); }, {
      disabled: Boolean(busy), focusKey: "refresh-workspace",
    }));
    details.append(toolbar);
    host.append(details);
    if (editor.legacyAuthoringDetails) {
      const legacy = node("div", undefined, "component-pack-authoring-details");
      legacy.hidden = true;
      host.append(legacy);
      const columns = node("div", undefined, "pack-workspace-columns");
      const primary = node("div", undefined, "pack-primary-column");
      const review = node("aside", undefined, "pack-review-column");
      renderCandidate(primary, snapshot);
      renderBriefEditor(primary, snapshot);
      renderCreationTask(review, snapshot);
      renderCopilotAndSend(review, snapshot);
      renderEvidence(review, snapshot);
      renderActivity(review, snapshot);
      renderFindings(review, snapshot);
      renderComponentCoverage(review, snapshot);
      renderFidelityResults(review, snapshot);
      renderPatternFidelityResults(review, snapshot);
      renderDemoIntegration(review, snapshot);
      columns.append(primary, review);
      legacy.append(columns);
    }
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
        actions.append(actionButton("Discard changes and leave", () => { void discardBeforeExit(); }, {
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
    const taskActive = current?.creationTask?.status === "running" ||
      current?.creationTask?.status === "paused";
    if (taskActive && !hasUnsavedWorkspaceChanges() &&
        candidateSaved === "saved") {
      heading(dialog, "pack-close-confirm-title", "Leave while this Pack task is active?");
      dialog.append(node("p", "Leaving stops the active Pack task. Your saved revision stays in the Pack list."));
      const actions = node("div", undefined, "pack-actions");
      actions.append(actionButton("Stay", () => finishExitDecision(false), {
        focusKey: "cancel-close",
      }));
      actions.append(actionButton("Stop task and leave", () => { void saveBeforeExit(); }, {
        appearance: "primary",
        disabled: Boolean(busy),
        focusKey: "save-and-leave",
      }));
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
    actions.append(actionButton("Discard changes and leave", () => { void discardBeforeExit(); }, {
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
      const remove = node("button");
      remove.type = "button";
      remove.setAttribute("aria-label", `Remove ${surface.description}`);
      remove.append(fluentIcon("dismiss", "pack-sheet-glyph"));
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
      const remove = node("button");
      remove.type = "button";
      remove.setAttribute("aria-label", `Remove ${reference.url}`);
      remove.append(fluentIcon("dismiss", "pack-sheet-glyph"));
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
        "Review the request before sending it. Then review the saved draft before the final build and preview.",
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
    const blocker = task.pauseReason === "candidate-review" ? captureReviewBlocker(snapshot) : null;
    section.append(node("p", blocker ?? task.message, "pack-panel-hint"));

    if (task.status === "running" || task.status === "paused") {
      section.append(actionButton("Stop task", () => { void stopCreationTask(); }, {
        disabled: stoppingCreationTaskId === task.taskId,
        focusKey: "stop-creation-task",
      }));
    }
    if (task.status === "paused" && task.pauseReason !== "send-review") {
      const label = task.pauseReason === "candidate-review"
        ? "Save edits and build preview"
        : task.pauseReason === "preview-review"
          ? "Retry preview"
          : "Check Send requirements again";
      section.append(actionButton(label, () => { void continueCreationTask(); }, {
        appearance: "primary",
        disabled: Boolean(busy) || Boolean(blocker),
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

  function productCaptures(snapshot: PackWorkspaceSnapshotV1) {
    const selected = snapshot.candidate?.output.selectedEvidenceIds;
    return snapshot.selectedEvidence.filter((receipt) =>
      (!selected || selected.includes(receipt.evidenceId)) && receipt.review !== "rejected" &&
      ["screenshot", "dom", "styles"].includes(receipt.representation) && receipt.provenance?.kind === "public-web");
  }

  function captureIdentityReasons(snapshot: PackWorkspaceSnapshotV1): Set<string> {
    const identity = snapshot.captureSession;
    if (!identity) return new Set();
    const receipts = productCaptures(snapshot).filter((receipt) => receipt.productBuild === "Product build not recorded.");
    const groups = new Set(receipts.map((receipt) => receipt.groupId ?? receipt.evidenceId));
    return new Set(activeCaptureTuples(identity)
      .filter((tuple) => groups.has(tuple.groupId) && tuple.reason)
      .map(captureIdentityTupleReason).filter((value) => value !== null).map(captureIdentityReasonMessage));
  }

  function renderCaptureIdentityReasons(host: HTMLElement, snapshot: PackWorkspaceSnapshotV1): void {
    for (const reason of captureIdentityReasons(snapshot)) {
      host.append(node("p", reason, "pack-notice-warning"));
    }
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
    const identity = snapshot.captureSession;
    const productReceipts = productCaptures(snapshot);
    const groups = [...new Set(productReceipts.map((receipt) => receipt.groupId ?? receipt.evidenceId))];
    const siteBuilds = [...new Set(productReceipts.map((receipt) => receipt.productBuild))];
    const sameSite = siteBuilds.length === 1 && siteBuilds[0] !== "Product build not recorded." &&
      productReceipts.every((receipt) => !receipt.captureIdentity);
    const sameFingerprint = identity?.frozen && identity.digest &&
      productReceipts.length > 0 && productReceipts.every((receipt) =>
        receipt.captureIdentity?.sessionId === identity.sessionId && receipt.captureIdentity.digest === identity.digest &&
        receipt.productBuild === "Product build not recorded.");
    if (sameSite) {
      section.append(node("p", `Build ID: ${siteBuilds[0]}`, "pack-evidence-meta"));
    } else if (sameFingerprint) {
      section.append(node("p", `Fingerprint: ${identity.digest}`, "pack-evidence-meta"));
    } else {
      section.append(node("p", "Build not recorded", "pack-evidence-meta"));
      if (groups.length && (identity?.frozen || siteBuilds.some((build) => build !== "Product build not recorded."))) {
        section.append(node("p", `Capture evidence gap: ${groups.join(", ")}. Recapture these groups under one identity.`,
          "pack-notice-warning"));
      }
    }
    if (identity?.changed) section.append(node("p", packCaptureIdentityMessage, "pack-notice-warning"));
    if (identity && !identity.digest && !sameSite && groups.length) {
      const gap = captureIdentityGap({ ...identity, tuples: identity.tuples.filter((tuple) => groups.includes(tuple.groupId)) });
      if (gap && !captureIdentityReasons(snapshot).has(gap)) {
        section.append(node("p", gap, "pack-notice-warning"));
      }
    }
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
        const updateMaskStyle = (
          overlay: HTMLElement,
          mask: { x: number; y: number; width: number; height: number },
        ) => {
          overlay.style.left = `${mask.x / capturePreview!.width * 100}%`;
          overlay.style.top = `${mask.y / capturePreview!.height * 100}%`;
          overlay.style.width = `${mask.width / capturePreview!.width * 100}%`;
          overlay.style.height = `${mask.height / capturePreview!.height * 100}%`;
        };
        for (const mask of captureRedactions) {
          const overlay = node("span", undefined, "pack-redaction-mask");
          updateMaskStyle(overlay, mask);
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
          updateMaskStyle(dragOverlay, {
            x: Math.min(dragStart.x, point.x),
            y: Math.min(dragStart.y, point.y),
            width: Math.abs(point.x - dragStart.x),
            height: Math.abs(point.y - dragStart.y),
          });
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
        if (capturePreview.productBuild) {
          capture.append(node("p", `Build ID: ${capturePreview.productBuild}`, "pack-evidence-meta"));
        }
        if (capturePreview.captureGroupGap) {
          capture.append(node("p", capturePreview.captureGroupGap, "pack-notice-warning"));
        }
        captureGroupTextReviewed = false;
        if (capturePreview.domPreview !== undefined && capturePreview.stylesPreview !== undefined) {
          const summary = summarizePackCaptureGroup(
            capturePreview.domPreview,
            capturePreview.stylesPreview,
          );
          const regions = summary.ok ? summary.summary.viewportRegions : undefined;
          capture.append(node("h4", !summary.ok ? "Capture details"
            : regions ? "Captured page layout and styles" : "Captured page text and styles"));
          if (summary.ok) {
            const list = node("ul");
            for (const text of regions ?? summary.summary.texts) list.append(node("li", text));
            if (summary.summary.additionalTextCount > 0) {
              list.append(node(
                "li",
                `and ${summary.summary.additionalTextCount} more`,
              ));
            }
            capture.append(list);
            const counts = [
              `${summary.summary.elementCount} ${regions ? "layout boxes" : "elements"}`,
              `${summary.summary.styleSetCount} style sets`,
            ];
            if (summary.summary.replacedValueCount > 0) {
              counts.push(
                `${summary.summary.replacedValueCount} values replaced with placeholders`,
              );
            }
            capture.append(node("p", counts.join(" · ")));
            captureGroupTextReviewed = true;
          } else {
            capture.append(node("p", "Demo Creator could not read the capture details."));
          }
        }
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
        capture.append(actionButton("Confirm and add evidence", () => { void recordCaptureEvidence(); }, {
          appearance: "primary",
          disabled: Boolean(busy) || !captureContentReviewed || !masksValid() ||
            (capturePreview.domPreview !== undefined &&
              capturePreview.stylesPreview !== undefined &&
              !captureGroupTextReviewed),
          focusKey: "record-capture-evidence",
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

  function renderComponentCoverage(host: HTMLElement, snapshot: PackWorkspaceSnapshotV1): void {
    const section = node("section", undefined, "pack-panel");
    section.setAttribute("aria-labelledby", "pack-component-coverage-title");
    heading(section, "pack-component-coverage-title", "Component Pack coverage");
    host.append(section);
    if (!snapshot.coveragePlan) {
      section.append(node("p", "The agent has not saved a coverage plan.", "pack-panel-hint"));
      return;
    }
    const coverage = componentPackCoverage(snapshot);
    const completedChecks = coverage.buildingBlocks.filter((block) => !block.gap).length
      + coverage.pages.filter((page) => page.count >= page.target).length
      + coverage.design.filter((value) => value.count > 0).length
      + coverage.componentStates.filter((component) => component.count >= component.total).length
      + coverage.components.count
      + coverage.patterns.count;
    const totalChecks = coverage.buildingBlocks.length
      + coverage.pages.length
      + coverage.design.length
      + coverage.componentStates.length
      + coverage.components.total
      + coverage.patterns.total;
    section.append(node(
      "p",
      `${completedChecks} of ${totalChecks} required checks are covered. ${
        coverageNextAction(coverage, snapshot.build?.status === "succeeded")}`,
      "pack-panel-hint",
    ));
    const gaps = [...coverage.blockers, ...coverage.fidelityMissing];
    const detail = (title: string, rows: string[]) => {
      const list = node("ul");
      for (const row of rows) list.append(node("li", row));
      const group = node("details");
      group.append(node("summary", title), list);
      section.append(group);
    };
    const completePages = coverage.pages.filter((page) => page.count >= page.target).length;
    const measured = coverage.design.filter((value) => value.count > 0).length;
    const buildingBlockStatus = (status: "supported" | "absent" | "blocked" | "missing") =>
      status === "supported" ? "Supported"
        : status === "absent" ? "Not present"
          : status === "blocked" ? "Blocked"
            : "Needs a decision";
    detail(
      `Building blocks: ${coverage.buildingBlocks.filter((block) => !block.gap).length} of ${coverage.buildingBlocks.length} resolved`,
      coverage.buildingBlocks.map((block) =>
        `${block.label}: ${block.note ?? buildingBlockStatus(block.status)}`),
    );
    detail(`Page types: ${completePages} of ${coverage.pages.length} covered or not present`, coverage.pages.map(
      (page) => `${page.label}: ${page.note ?? `${page.count} of ${page.target} reviewed examples`}`,
    ));
    detail(`Design values: ${measured} of ${coverage.design.length} categories measured`, coverage.design.map(
      (value) => `${value.label}: ${value.count} measured`,
    ));
    section.append(
      node("p", `Component state matrix: ${coverage.states.count} of ${coverage.states.total} entries resolved.`),
      node("p", `Component fidelity: ${coverage.components.count} of ${coverage.components.total} cases checked.`),
      node("p", `Pattern fidelity: ${coverage.patterns.count} of ${coverage.patterns.total} cases checked.`),
    );
    if (gaps.length) detail(`Gaps that block completion: ${gaps.length}`, gaps);
    else {
      const readyStatus = coverageReadyStatus(
        coverage,
        snapshot.build?.status === "succeeded",
      );
      if (readyStatus) section.append(node("p", readyStatus));
    }
    if (coverage.residualGaps.length) {
      detail(`Remaining differences or evidence gaps: ${coverage.residualGaps.length}`, coverage.residualGaps);
    }
  }

  function renderFidelityResults(
    host: HTMLElement,
    snapshot: PackWorkspaceSnapshotV1,
  ): void {
    if (!snapshot.fidelity?.length) return;
    const section = node("section", undefined, "pack-panel");
    section.setAttribute("aria-labelledby", "pack-fidelity-title");
    heading(section, "pack-fidelity-title", "Component fidelity");
    const list = node("ul", undefined, "pack-finding-list");
    for (const result of snapshot.fidelity) {
      const label = result.status === "matched"
        ? "Matched"
        : result.status === "warning"
          ? "Warning"
          : result.status === "differences-found"
          ? "Differences found"
          : "Evidence missing";
      const ratio = result.differingPixelRatio === null
        ? ""
        : ` · ${(result.differingPixelRatio * 100).toFixed(2)}% pixels differ`;
      const item = node(
        "li",
        `${label} · ${result.componentId} · ${result.stateId} · ${result.profileId}${ratio}`,
      );
      item.dataset.severity = result.status === "matched"
        ? "info"
        : result.status === "differences-found" ? "error" : "warning";
      if (result.reason) item.append(node("span", ` ${result.reason}`));
      list.append(item);
    }
    section.append(list);
    host.append(section);
  }

  function renderPatternFidelityResults(
    host: HTMLElement,
    snapshot: PackWorkspaceSnapshotV1,
  ): void {
    if (!snapshot.patternFidelity?.length) return;
    const section = node("section", undefined, "pack-panel");
    section.setAttribute("aria-labelledby", "pack-pattern-fidelity-title");
    heading(section, "pack-pattern-fidelity-title", "Page and form patterns");
    const list = node("ul", undefined, "pack-finding-list");
    for (const result of snapshot.patternFidelity) {
      const label = result.status === "matched"
        ? "Matched"
        : result.status === "warning"
          ? "Warning"
          : result.status === "differences-found" ? "Differences found" : "Evidence missing";
      const ratio = result.differingPixelRatio === null
        ? "" : ` · ${(result.differingPixelRatio * 100).toFixed(2)}% pixels differ`;
      const structure = result.structureDifferences.length
        ? ` · ${result.structureDifferences.length} structural differences`
        : " · structure matched";
      const item = node(
        "li",
        `${label} · ${result.patternId} · ${result.stateId} · ${result.profileId}${ratio}${structure}`,
      );
      item.dataset.severity = result.status === "matched"
        ? "info" : result.status === "differences-found" ? "error" : "warning";
      if (result.reason) item.append(node("span", ` ${result.reason}`));
      list.append(item);
    }
    section.append(list);
    host.append(section);
  }

  function renderAcceptanceBuild(section: HTMLElement, build: PackWorkspaceSnapshotV1["build"]): void {
    let text = packBuildStatusText(build);
    const errors = build?.diagnostics.filter((item) => item.severity === "error").length ?? 0;
    const warnings = build?.diagnostics.filter((item) => item.severity === "warning").length ?? 0;
    if (errors) text += ` · ${errors} ${errors === 1 ? "error" : "errors"}`;
    if (warnings) text += ` · ${warnings} ${warnings === 1 ? "warning" : "warnings"}`;

    if (build && (build.outputs.length || build.diagnostics.length)) {
      const details = node("details", undefined, "pack-acceptance-build");
      const summary = node("summary", undefined, "pack-acceptance-build-summary");
      summary.dataset.packFocus = "pack-build-details";
      const disclosure = node("span", undefined, "pack-acceptance-disclosure");
      const subject = build.outputs.length ? "files" : "diagnostics";
      disclosure.append(node("span", `Show ${subject}`), node("span", `Hide ${subject}`));
      summary.append(node("span", text), disclosure);
      details.append(summary);
      if (build.outputs.length) {
        const files = node("ul", undefined, "pack-acceptance-files");
        for (const output of build.outputs) {
          const item = node("li");
          item.append(node("span", output.path), node("span", `${output.byteCount} B`));
          files.append(item);
        }
        details.append(files);
      }
      if (build.diagnostics.length) {
        const diagnostics = node("ul", undefined, "pack-acceptance-diagnostics");
        for (const item of build.diagnostics) {
          const line = item.line === null ? "" : `:${item.line}${item.column === null ? "" : `:${item.column}`}`;
          const location = item.path ? ` (${item.path}${line})` : "";
          const severity = item.severity === "error" ? "Error" : item.severity === "warning" ? "Warning" : "Info";
          diagnostics.append(node("li", `${severity}: ${item.message}${location}`));
        }
        details.append(diagnostics);
      }
      section.append(details);
    } else {
      section.append(node("p", text, "pack-acceptance-build-summary"));
    }

    const reason = build && build.status !== "succeeded" ? build.reason : "";
    const tone = errors || build?.status === "failed" || build?.status === "timed-out" ? "error"
      : warnings || build?.status === "blocked" ? "warning" : "neutral";
    if (reason || errors || warnings) {
      const message = reason || (errors ? "Review the build errors." : "Review the build warnings.");
      section.append(node("p", message, `pack-notice pack-notice-${tone}`));
    }
  }

  function renderPackActions(host: HTMLElement, snapshot: PackWorkspaceSnapshotV1): void {
    const section = node("section", undefined, "pack-panel pack-acceptance-panel");
    section.setAttribute("aria-labelledby", "pack-actions-title");
    heading(section, "pack-actions-title", "Pack acceptance");
    renderAcceptanceBuild(section, snapshot.build);

    const preview = acceptancePreview;
    const canAccept = preview?.canAccept && Boolean(preview.packageContentHash);
    const ready = canAccept && sameBinding(preview.binding, packWorkspaceBinding(snapshot));
    const coverage = componentPackCoverage(snapshot);
    const overviewHasAction = componentEditorState?.view === "overview" &&
      (Boolean(captureReviewBlocker(snapshot)) || coverage.blockers.length > 0 ||
        coverage.residualGaps.length > 0 || coverage.fidelityMissing.length > 0 || !snapshot.candidate);
    const checksHeading = node("header", undefined, "pack-acceptance-checks-heading");
    checksHeading.append(node("h3", "Acceptance checks"));
    checksHeading.append(actionButton("Review Pack acceptance", () => { void reviewLibraryAcceptance(); }, {
      appearance: "subtle",
      disabled: Boolean(busy) || !snapshot.candidate,
      focusKey: "review-pack-acceptance",
    }));
    section.append(checksHeading);

    const checks = node("ul", undefined, "pack-acceptance-checks");
    const addCheck = (status: string, tone: "neutral" | "positive" | "warning", title: string, reason: string): void => {
      const row = node("li", undefined, "pack-acceptance-check");
      const copy = node("div", undefined, "component-pack-queue-copy");
      copy.append(node("strong", title), node("span", reason, "pack-acceptance-detail"));
      row.append(node("span", status, `component-pack-badge ${tone}`), copy);
      checks.append(row);
    };
    if (ready) {
      addCheck("Passing", "positive", "Acceptance requirements",
        `Ready to accept version ${snapshot.candidate?.output.identity.version}.`);
    } else if (canAccept) {
      addCheck("Not run", "neutral", "Acceptance review", "The Pack changed. Review the current version.");
    } else if (preview) {
      for (const blocker of preview.blockers) {
        const check = Object.entries(acceptanceCheckTitles).find(([key]) => blocker.startsWith(`${key}: `));
        addCheck("Blocked", "warning", check?.[1] ?? "Requirement", check ? blocker.slice(check[0].length + 2) : blocker);
      }
      if (!preview.blockers.length) {
        addCheck("Blocked", "warning", "Acceptance requirements", "The current version is not ready to accept.");
      }
    } else if (!acceptedPack || acceptedCandidate?.contentHash !== snapshot.candidate?.contentHash) {
      addCheck("Not run", "neutral", "Acceptance review", "Validate the candidate or review the requirements.");
    }
    if (acceptedPack) {
      addCheck("Accepted", "positive", "Library version", `Accepted version ${acceptedPack.version}.`);
    }
    checks.setAttribute("role", "list");
    checks.setAttribute("aria-live", "polite");
    section.append(checks);

    const feedback = node("div", undefined, "pack-acceptance-feedback");
    appendWorkspaceNotices(feedback, "acceptance");
    if (feedback.children.length) section.append(feedback);

    const actions = node("div", undefined, "pack-actions");
    if (canAccept) {
      actions.append(actionButton("Accept this exact Pack version", () => { void acceptPack(); }, {
        disabled: Boolean(busy) || !ready,
        appearance: ready ? "primary" : "secondary",
        focusKey: "accept-pack",
      }));
    }
    actions.append(actionButton("Validate candidate", () => { void validateCandidate(); }, {
      disabled: Boolean(busy) || !snapshot.candidate || !selectedModelId,
      appearance: ready || overviewHasAction ? "secondary" : "primary",
      focusKey: "validate-pack-candidate",
      title: !selectedModelId ? "Select an available model before validation." : undefined,
    }));
    section.append(actions);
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
    const activeAcceptedRecord = acceptedIconPackDetails?.record ??
      acceptedPackDetails?.record ?? acceptedPackPendingRecord;
    const loading = draftsLoading || iconDraftsLoading || acceptedLibraryLoading;
    const hasItems = savedDrafts.length > 0 || iconDrafts.length > 0 || acceptedPackRecords.length > 0;
    const hasErrors = Boolean(draftsError || iconDraftsError || acceptedPackError);
    if (exchangeProgress) {
      const progress = node("div", undefined, "pack-library-exchange-progress");
      const status = node(
        "p",
        `${exchangeProgress.label} (${exchangeProgress.filesCompleted}/${exchangeProgress.filesTotal ?? "?"} files)`,
        "pack-panel-hint",
      );
      status.setAttribute("role", "status");
      progress.append(status);
      if (exchangeOperationId && exchangeBusy) {
        progress.append(actionButton("Stop", () => {
          if (exchangeOperationId) void packExchange?.cancel(exchangeOperationId);
        }, { focusKey: "stop-pack-exchange" }));
      }
      section.append(progress);
    }
    if (exchangeNotice) {
      const notice = node("p", exchangeNotice, exchangeError ? "pack-notice-error" : "pack-panel-hint");
      notice.setAttribute("role", exchangeError ? "alert" : "status");
      section.append(notice);
    }
    if (exchangeApproval) {
      const approval = node("section", undefined, "pack-library-exchange-approval");
      approval.setAttribute("aria-label", "Review Pack Exchange action");
      const plan = exchangeApproval.plan;
      approval.append(
        node("h3", exchangeApproval.kind === "publish"
          ? "Review GitHub publish"
          : "Review GitHub import"),
        node("p", `${plan.owner}/${plan.repository} · ${plan.folderPath}`, "pack-panel-hint"),
      );
      if (exchangeApproval.kind === "import") {
        approval.append(node(
          "p",
          `Exact commit: ${exchangeApproval.plan.commitId}`,
          "pack-panel-hint",
        ));
      }
      const actions = node("div", undefined, "pack-library-exchange-actions");
      actions.append(
        actionButton("Approve", () => { void approvePackExchange(); }, {
          appearance: "primary",
          disabled: exchangeBusy,
          focusKey: "approve-pack-exchange",
        }),
        actionButton("Cancel", () => {
          exchangeApproval = null;
          render();
        }, { disabled: exchangeBusy, focusKey: "cancel-pack-exchange" }),
      );
      approval.append(actions);
      section.append(approval);
    }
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
    if (activeAcceptedRecord && acceptedPackLoadingId &&
        !acceptedPackDetails && !acceptedIconPackDetails) {
      const status = node(
        "p",
        `Loading ${
          acceptedPackSummaries.get(
            `${activeAcceptedRecord.packId}@${activeAcceptedRecord.version}:${activeAcceptedRecord.contentHash}`,
          )?.name ??
          ("name" in activeAcceptedRecord && typeof activeAcceptedRecord.name === "string"
            ? activeAcceptedRecord.name
            : null) ??
          activeAcceptedRecord.packId
        }…`,
        "pack-panel-hint",
      );
      status.setAttribute("role", "status");
      section.append(status);
    }

    if (!loading && !hasItems && !hasErrors) {
      const empty = node("div", undefined, "pack-library-empty");
      empty.append(node(
        "p",
        "A Pack keeps reusable product screens, controls, or icons together. Create one, review it, and save it for your demos.",
      ));
      section.append(empty);
    } else if (hasItems && !activeAcceptedRecord) {
      const list = node("ul", undefined, "pack-library-list");
      const acceptedByPackId = new Map<string, Array<typeof acceptedPackRecords[number]>>();
      for (const record of acceptedPackRecords) {
        const versions = acceptedByPackId.get(record.packId) ?? [];
        versions.push(record);
        acceptedByPackId.set(record.packId, versions);
      }
      const groupedAcceptedPackIds = new Set<string>();
      const appendSavedVersions = (
        row: HTMLElement,
        packId: string | null,
        fallbackName: string,
      ): boolean => {
        if (!packId || groupedAcceptedPackIds.has(packId)) return false;
        const versions = acceptedByPackId.get(packId);
        if (!versions?.length) return false;
        groupedAcceptedPackIds.add(packId);
        const versionsList = node("ul", undefined, "pack-library-versions");
        for (const record of versions) {
          const version = node("li", undefined, "pack-library-version");
          const key = `${record.packId}@${record.version}:${record.contentHash}`;
          const summary = acceptedPackSummaries.get(key);
          const versionActions = node("div", undefined, "pack-library-row-actions");
          version.append(
            node("span", `${summary?.name ?? fallbackName} · Version ${record.version}`,
              "pack-library-version-name"));
          versionActions.append(
            actionButton(
              acceptedPackLoadingId === `${record.packId}@${record.version}` ? "Opening…" : "Open",
              () => { void openAcceptedPack(record); },
              {
                disabled: acceptedPackLoadingId !== null || Boolean(busy),
                focusKey: `open-library-pack-${record.packId}-${record.version}`,
              },
            ),
            actionButton("Export ZIP", () => { void exportAcceptedPack(record); }, {
              disabled: exchangeBusy || Boolean(busy),
              focusKey: `export-pack-zip-${record.packId}-${record.version}`,
            }),
            actionButton("Publish to GitHub", () => { void preparePackGitHubPublish(record); }, {
              disabled: exchangeBusy || Boolean(busy),
              focusKey: `publish-pack-github-${record.packId}-${record.version}`,
            }),
          );
          if (record === versions[versions.length - 1]) {
            versionActions.append(deletePackControl(packId, fallbackName,
              versions.reduce((count, item) =>
                Math.max(count, item.usedByProjectCount ?? 0), 0),
              "saved-versions"));
          }
          version.append(versionActions);
          versionsList.append(version);
        }
        row.append(versionsList);
        appendPackDeleteConfirmation(row, packId);
        return true;
      };
      for (const draft of savedDrafts) {
        const row = node("li", undefined, "pack-library-item");
        const details = node("div", undefined, "pack-library-item-details");
        if (draft.kind === "draft") {
          details.append(node("strong", draft.candidate?.name ?? draft.name));
          details.append(node("span", "Component Pack", "pack-library-kind"));
          const actions = node("div", undefined, "pack-library-row-actions");
          actions.append(actionButton("Open", () => { void loadWorkspace(draft.workspaceId); }, {
            disabled: Boolean(busy) || Boolean(current) || Boolean(iconSnapshot),
            focusKey: `open-draft-${draft.workspaceId}`,
          }), deletePackControl(draft.workspaceId, draft.candidate?.name ?? draft.name));
          row.append(details, actions);
          appendPackDeleteConfirmation(row, draft.workspaceId);
          appendSavedVersions(row, draft.packId ?? null, draft.candidate?.name ?? draft.name);
        } else if (draft.kind === "intake") {
          details.append(node("strong", draft.name));
          details.append(node("span", draft.intakeKind === "icons" ? "Icon collection setup" : "Pack setup", "pack-library-kind"));
          const actions = node("div", undefined, "pack-library-row-actions");
          actions.append(actionButton("Open", () => { void openPackIntake(draft.intakeId); }, {
            disabled: Boolean(busy) || Boolean(current) || Boolean(iconSnapshot),
            focusKey: `open-pack-intake-${draft.intakeId}`,
          }), deletePackControl(draft.intakeId, draft.name));
          row.append(details, actions);
          appendPackDeleteConfirmation(row, draft.intakeId);
        } else {
          details.append(node("strong", draft.name || "Unreadable Pack draft"));
          details.append(node("span", "Component Pack", "pack-library-kind"));
          details.append(node("span", "Needs attention", "pack-library-status"));
          const actions = node("div", undefined, "pack-library-row-actions");
          actions.append(deletePackControl(draft.workspaceId, draft.name || "Unreadable Pack draft"));
          row.append(details, node("p", draft.diagnostic, "pack-notice-warning"), actions);
          appendPackDeleteConfirmation(row, draft.workspaceId);
        }
        list.append(row);
      }
      for (const draft of iconDrafts) {
        const row = node("li", undefined, "pack-library-item");
        const preview = renderPackListPreview(draft.previewIcons);
        if (preview) row.classList.add("pack-library-item-has-preview");
        const details = node("div", undefined, "pack-library-item-details");
        details.append(node("strong", draft.name || "Unreadable icon collection"));
        details.append(node("span", "Icon collection", "pack-library-kind"));
        if (draft.status === "invalid") {
          details.append(node("span", "Needs attention", "pack-library-status"));
          const actions = node("div", undefined, "pack-library-row-actions");
          actions.append(deletePackControl(
            draft.workspaceId,
            draft.name || "Unreadable icon collection",
          ));
          row.append(preview ?? details, ...(preview ? [details] : []), node(
            "p",
            draft.diagnostic ?? "This draft cannot be opened.",
            "pack-notice-warning",
          ), actions);
          appendPackDeleteConfirmation(row, draft.workspaceId);
        } else {
          const actions = node("div", undefined, "pack-library-row-actions");
          actions.append(actionButton("Open", () => { void loadIconCollection(draft.workspaceId); }, {
            disabled: Boolean(busy) || Boolean(current) || Boolean(iconSnapshot),
            focusKey: `open-icon-draft-${draft.workspaceId}`,
          }), deletePackControl(draft.workspaceId, draft.name));
          row.append(preview ?? details, ...(preview ? [details] : []), actions);
          appendPackDeleteConfirmation(row, draft.workspaceId);
          appendSavedVersions(row, draft.packId ?? null, draft.candidateName ?? draft.name);
        }
        list.append(row);
      }
      for (const record of acceptedPackRecords) {
        if (groupedAcceptedPackIds.has(record.packId)) continue;
        const row = node("li", undefined, "pack-library-item");
        const details = node("div", undefined, "pack-library-item-details");
        const summary = acceptedPackSummaries.get(
          `${record.packId}@${record.version}:${record.contentHash}`,
        );
        details.append(node("strong", summary?.name ?? `Pack version ${record.version}`));
        details.append(node("span", summary?.kind ?? "Pack", "pack-library-kind"));
        details.append(node(
          "span",
          `Accepted · version ${record.version} · ${new Date(record.acceptance.acceptedAt).toLocaleDateString()}`,
          "pack-library-status",
        ));
        const preview = renderPackListPreview(record.previewIcons);
        if (preview) row.classList.add("pack-library-item-has-preview");
        const rowActions = node("div", undefined, "pack-library-row-actions");
        rowActions.append(actionButton(
          acceptedPackLoadingId === `${record.packId}@${record.version}` ? "Opening…" : "Open",
          () => { void openAcceptedPack(record); },
          {
            disabled: acceptedPackLoadingId !== null || Boolean(busy) ||
              !acceptedPackSummaries.has(`${record.packId}@${record.version}:${record.contentHash}`),
            focusKey: `open-library-pack-${record.packId}-${record.version}`,
          },
        ), actionButton("Export ZIP", () => { void exportAcceptedPack(record); }, {
          disabled: exchangeBusy || Boolean(busy),
          focusKey: `export-pack-zip-${record.packId}-${record.version}`,
        }), actionButton("Publish to GitHub", () => { void preparePackGitHubPublish(record); }, {
          disabled: exchangeBusy || Boolean(busy),
          focusKey: `publish-pack-github-${record.packId}-${record.version}`,
        }), deletePackControl(record.packId, summary?.name ?? `Pack version ${record.version}`,
          record.usedByProjectCount ?? 0, "saved-versions"));
        row.append(preview ?? details, ...(preview ? [details] : []), rowActions);
        appendPackDeleteConfirmation(row, record.packId);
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
      const manifest = iconPack.manifest;
      section.append(node("h3", `${manifest.identity.name} · version ${manifest.identity.version}`));
      section.append(node(
        "p",
        `${manifest.identity.product.name} · ${(manifest.assetCount ?? 0).toLocaleString()} icons`,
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
      if (iconPack.skippedAssetCount) {
        checks.append(node("li", `Skipped unsafe SVG icons: ${iconPack.skippedAssetCount}`));
        const details = actionButton("Show safety details", async () => {
          if (!options.api.pagePackIconSafety) return;
          const page = await options.api.pagePackIconSafety({
            packId: iconPack.record.packId,
            version: iconPack.record.version,
            contentHash: iconPack.contentHash,
                page: acceptedIconSafetyPageNumber,
          });
              acceptedIconSafetyPage = page;
              for (const row of page.rows) checks.append(node("li", row.reason));
              if (page.pageCount > 1) {
                const pager = node("nav", undefined, "pack-icon-pager");
                pager.setAttribute("aria-label", "Accepted icon safety detail pages");
                const previous = node("button", "Previous");
                previous.type = "button";
                previous.disabled = page.page <= 1;
                previous.addEventListener("click", () => {
                  acceptedIconSafetyPageNumber = page.page - 1;
                  checks.replaceChildren();
                  details.click();
                });
                const next = node("button", "Next");
                next.type = "button";
                next.disabled = page.page >= page.pageCount;
                next.addEventListener("click", () => {
                  acceptedIconSafetyPageNumber = page.page + 1;
                  checks.replaceChildren();
                  details.click();
                });
                pager.append(previous, node("span", `${page.pageStart}–${page.pageEnd} of ${page.total}`), next);
                checks.append(pager);
              }
        }, { focusKey: "accepted-icon-safety-details" });
        checks.append(details);
      }
      section.append(checks);
      const dependentList = node("ul", undefined, "pack-icon-checks");
      void options.api.listPackDependents(iconPack.record.packId).then((dependents) => {
        dependentList.replaceChildren();
        if (!dependents.length) {
          dependentList.append(node("li", "No accepted Component Packs depend on this icon Pack."));
          return;
        }
        for (const dependent of dependents) {
          dependentList.append(node(
            "li",
            `${dependent.kind === "draft" ? "Draft: " : ""}${dependent.packId} @ ${dependent.version} ` +
              `uses ${iconPack.record.packId} @ ${dependent.dependencyVersion}`,
          ));
        }
      }).catch(() => {
        dependentList.replaceChildren(node("li", "Dependents could not be loaded."));
      });
      section.append(node("h4", "Used by Component Packs"), dependentList);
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
      options.onPackLibraryChange?.(
        snapshot.schemaVersion === 2 ? "icons" : "component",
      );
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
    options.onPackDestinationOpening?.();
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
    options.onPackDestinationOpening?.();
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

  async function refreshCurrent(area: PackNoticeArea = "workspace"): Promise<void> {
    if (!current || busy) return;
    const token = operation();
    busy = "Refreshing workspace state…";
    if (area === "acceptance") acceptanceBusy = busy;
    setNotice("");
    render();
    try {
      const latest = await options.api.getPackWorkspace();
      if (!operationIsCurrent(token)) return;
      if (!latest || latest.workspaceId !== token.workspaceId) {
        setNotice("This Pack workspace is no longer open. Your local edits are preserved.", true, area);
        return;
      }
      if (canReplacePackWorkspaceSnapshot(current, latest)) installSnapshot(latest);
      setNotice("Workspace state refreshed.", false, area);
    } catch (error) {
      if (operationIsCurrent(token)) setNotice(errorText(error), true, area);
    } finally {
      if (operationIsCurrent(token)) {
        busy = acceptanceBusy = "";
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
      clearPendingExitDecision();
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
      clearPendingExitDecision();
      setNotice("");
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
  const unsubscribeIcon = options.api.onPackIconCollectionChanged((snapshot) =>
    receiveIconSnapshot(snapshot as PackIconCollectionBrowserSnapshotV2));
  const unsubscribeIconAcceptance = options.onPackIconAcceptanceProgress?.((progress) => {
    const acceptance = iconAcceptance;
    if (!acceptance ||
        acceptance.workspaceId !== progress.workspaceId ||
        acceptance.packageContentHash !== progress.packageContentHash ||
        !iconOperationIsCurrent(acceptance.token)) return;
    busy = progress.message;
    render();
  }) ?? (() => {});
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
    unsubscribeIconAcceptance();
    exchangeProgressUnsubscribe();
    previewSettingsControl.dispose();
    previewLayoutObserver?.disconnect();
    previewLayoutTarget = null;
    previewLayoutEnabled = false;
    window.removeEventListener("resize", updatePackPreviewLayout);
    window.removeEventListener("scroll", updatePackPreviewLayout, true);
    window.removeEventListener("scroll", rerenderVirtualIcons, true);
    window.removeEventListener("focus", updatePackPreviewLayout);
    document.removeEventListener("visibilitychange", updatePackPreviewLayout);
    void options.api.setPackPreviewLayout({
      schemaVersion: 1,
      visible: false,
      bounds: { x: 0, y: 0, width: 0, height: 0 },
    }).catch(() => undefined);
  };
  dispose.refresh = render;
  dispose.requestDelete = (id: string, name: string, usedByProjectCount = 0) => {
    deletingPackId = { id, name, usedByProjectCount, scope: "item" };
    render();
  };
  dispose.requestDeleteCurrent = () => {
    if (current) {
      dispose.requestDelete(current.workspaceId, current.brief.product.name);
    } else if (iconSnapshot) {
      dispose.requestDelete(iconSnapshot.workspaceId, iconSnapshot.brief.product.name);
    }
  };
  dispose.openList = async () => {
    if (busy) return false;
    if (current) {
      await closeWorkspace();
      return current === null;
    }
    if (iconSnapshot) {
      await closeIconWorkspace();
      return iconSnapshot === null;
    }
    if (createOpen) {
      await cancelCreate();
      return !createOpen;
    }
    acceptedPackOpenGeneration += 1;
    acceptedPackLoadingId = null;
    acceptedPackPendingRecord = null;
    acceptedPackDetails = null;
    acceptedIconPackDetails = null;
    render();
    options.onAcceptedPackChange?.(null);
    return true;
  };
  dispose.openAccepted = async (
    record: PackLibraryRecordV1 & { name?: string; kind?: "components" | "icons" },
  ) => {
    if (busy) return false;
    if (current || iconSnapshot || createOpen) {
      current = null;
      iconSnapshot = null;
      createOpen = false;
      resetWorkspaceEphemeralState();
      options.onWorkspaceChange?.(null);
    }
    return openAcceptedPack(record);
  };
  dispose.startNew = async (kind: PackIntakeStateV1["kind"] = "components") => {
    if (busy || current || iconSnapshot || createOpen) return false;
    acceptedPackOpenGeneration += 1;
    acceptedPackLoadingId = null;
    acceptedPackPendingRecord = null;
    acceptedPackDetails = null;
    acceptedIconPackDetails = null;
    options.onAcceptedPackChange?.(null);
    if (!options.getCopilotState().ready) {
      setNotice("Connect Copilot to continue setup.", true);
      render();
      return false;
    }
    createOpen = true;
    selectedKind = kind;
    iconMode = kind === "icons";
    setNotice("");
    render();
    try {
      await options.onStartPackIntake?.(kind);
      if (mounted) {
        render();
        options.onFocusPackChat?.();
      }
      return true;
    } catch (error) {
      createOpen = false;
      if (mounted) {
        setNotice(errorText(error), true);
        render();
      }
      return false;
    }
  };
  dispose.activeAcceptedPack = () =>
    acceptedIconPackDetails?.record ?? acceptedPackDetails?.record ??
      acceptedPackPendingRecord;
  dispose.openIntake = () => {
    const intake = options.getPackIntakeState?.() ?? null;
    if (!intake) return;
    if (current || iconSnapshot) {
      current = null;
      iconSnapshot = null;
      resetWorkspaceEphemeralState();
      options.onWorkspaceChange?.(null);
    }
    acceptedPackOpenGeneration += 1;
    acceptedPackLoadingId = null;
    acceptedPackPendingRecord = null;
    acceptedPackDetails = null;
    acceptedIconPackDetails = null;
    options.onAcceptedPackChange?.(null);
    createOpen = true;
    selectedKind = intake.kind;
    iconMode = intake.kind === "icons";
    render();
  };
  dispose.restoreIntake = (workspaceId: string) => {
    if (iconSnapshot?.workspaceId !== workspaceId) return;
    iconSnapshot = null;
    resetWorkspaceEphemeralState();
    createOpen = true;
    selectedKind = options.getPackIntakeState?.()?.kind ?? "icons";
    iconMode = selectedKind === "icons";
    render();
  };
  dispose.openWorkspace = (snapshot: PackWorkspaceSnapshotV1 |
    PackIconCollectionBrowserSnapshotV2 | PackIconCollectionWorkspaceSnapshotV2) => {
    if (snapshot.schemaVersion === 2 && options.isPackIntakeWorkspaceRolledBack?.(snapshot.workspaceId)) return;
    acceptedPackOpenGeneration += 1;
    acceptedPackLoadingId = null;
    acceptedPackPendingRecord = null;
    acceptedPackDetails = null;
    acceptedIconPackDetails = null;
    options.onAcceptedPackChange?.(null);
    generation += 1;
    iconGeneration += 1;
    if (
      (current && current.workspaceId !== snapshot.workspaceId) ||
      (iconSnapshot && iconSnapshot.workspaceId !== snapshot.workspaceId)
    ) {
      current = null;
      iconSnapshot = null;
      resetWorkspaceEphemeralState();
      options.onWorkspaceChange?.(null);
    }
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
    clearPendingExitDecision();
    render();
  };
  dispose.flushCanvasEdits = flushCanvasEdits;
  dispose.openOverview = (focusCaptureReview = false) => {
    if (!componentEditorState) return;
    componentEditorState.view = "overview";
    options.onComponentSelectionChange?.(null);
    render();
    if (focusCaptureReview) {
      const queue = root.querySelector<HTMLElement>("[data-component-pack-focus='capture-pending']");
      queue?.focus();
    }
  };
  dispose.showNotice = (message: string, isError = false) => {
    setNotice(message, isError);
    render();
  };
  return dispose;
}
