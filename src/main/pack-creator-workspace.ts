import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  packBriefSchemaV1,
  packCreationTaskSchemaV1,
  packWorkspaceIntakeSchemaV1,
  packSendReviewSchemaV1,
  type PackSendReviewV1,
  type PackCreationTaskV1,
  type PackSaveAcknowledgementV1,
  packWorkspaceBindingSchemaV1,
  type PackWorkspaceIntakeV1,
  type PackCreatorCommandV1,
  type PackWorkspaceBindingV1,
  type PackWorkspaceSnapshotV1,
} from "../shared/pack-creator.js";
import {
  packChatChangeSetRequestSchemaV1,
  packChatCanvasEditRequestSchemaV1,
  packChatPrepareRequestSchemaV1,
  packChatResponseSchemaV1,
  packIconChatChangeSchemaV2,
  packIconChatResponseSchemaV2,
  packChatReviewSchemaV1,
  packChatSendRequestSchemaV1,
  packChatStateSchemaV1,
  packChatStopRequestSchemaV1,
  packChatWorkspaceChangeSchemaV1,
  createPackChatState,
  samePackChatBinding,
  type PackChatChangeSetV1,
  type PackIconChatChangeSetV2,
  type PackChatReviewV1,
  type PackChatStateV1,
  type PackChatMessageV1,
  type PackChatWorkspaceChangeV1,
  type PackChatWorkspaceChangeSetV1,
} from "../shared/pack-chat.js";
import {
  packEvidenceReceiptSchemaV1,
  packIdSchema,
  packCandidateOutputJsonSchemaV1,
  packRuntimeProfileV1,
  type PackLibraryRecordV1,
} from "../shared/packs.js";
import {
  packBrowserCapturePreviewSchemaV1,
  packBrowserCaptureRequestSchemaV1,
  packBrowserCaptureDiscardSchemaV1,
  packBrowserEvidenceRightsReviewSchemaV1,
  acceptedPackBrowserItemSchemaV1,
  packSendDisclosureSchemaV1,
  packCreationTaskStartResultSchemaV1,
  packEvidenceSelectionSchemaV1,
  type PackEvidenceDisclosureV1,
  type PackEvidenceReviewItemV1,
  type PackCreationTaskStartResultV1,
  type PackLibraryAcceptancePreviewV1,
  type PackBrowserCapturePreviewV1,
  type AcceptedPackBrowserItemV1,
  type PackSendDisclosureV1,
  type PackWorkspaceListItemV1,
} from "../shared/pack-creator-api.js";
import {
  isAllowedPublicReferenceUrl,
  type ReferenceBrowserCapture,
} from "../shared/reference-browser.js";
import { packPreviewStateSchemaV1 } from "../shared/pack-runtime.js";
import {
  validatePackCreatorCommand,
  validatePackCandidateOutput,
  validatePackWorkspaceSnapshot,
  computePackCandidateHash,
  type PackCandidateSelectionV1,
  type PackSha256V1,
} from "../shared/pack-validation.js";
import {
  packCreatorInstructions,
  packIntakeInstructions,
} from "../shared/pack-creator-prompt.js";
import {
  packBriefHash,
  preparePackCreatorModelContext,
  readSelectedPackEvidence,
  type PreparedPackEvidenceV1,
} from "./pack-creator-tools.js";
import {
  PackCreatorService,
  type PackCreatorModel,
  type PackAcceptanceCheckRunnersV1,
} from "./pack-creator-service.js";
import { PackCreatorEvidenceStore } from "./pack-creator-evidence.js";
import {
  PackCreatorBrowserOwnerRegistry,
  type PackBrowserOwnerBinding,
} from "./pack-creator-owner.js";
import type { PackBuildService } from "./pack-build-service.js";
import type { PackLibraryStore } from "./pack-library-store.js";
import type { PackDraftPackageV1, PackStore } from "./pack-store.js";
import type { ReferenceBrowserWindow } from "./reference-browser.js";
import type { PackPreviewHost } from "./pack-preview-host.js";
import type { PackPreviewBindingV1, PackPreviewEventV1 } from "../shared/pack-runtime.js";
import type { PackWorkspaceOwner } from "../shared/pack-workspace-ipc.js";
import type {
  PackIconCollectionWorkspaceSnapshotV2,
} from "../shared/pack-icon-collection.js";
import { packIconCollectionIntakeSchemaV2 } from "../shared/pack-icon-collection.js";
import type { PackIconCollectionWorkspaceService } from "./pack-icon-collection-workspace.js";
import {
  createPackIntakeState,
  isPackIntakeAnswerComponent,
  packIntakeAnswerRequestSchemaV1,
  packIntakeCreateRequestSchemaV1,
  packIntakePrepareRequestSchemaV1,
  packIntakeReferenceRequestSchemaV1,
  packIntakeScopeSchemaV1,
  packIntakeScopeUpdateRequestSchemaV1,
  packIntakeResponseSchemaV1,
  packIntakeReviewSchemaV1,
  packIntakeSendRequestSchemaV1,
  packIntakeStateSchemaV1,
  packIntakeStopRequestSchemaV1,
  type PackIntakeReviewV1,
  type PackIntakeStateV1,
} from "../shared/pack-intake.js";
import { validateA2UIBatch } from "./a2ui.js";

interface OpenPackWorkspace {
  service: PackCreatorService;
  evidenceStore: PackCreatorEvidenceStore;
  unsubscribe: () => void;
  owner: PackBrowserOwnerBinding | undefined;
  bindingOwner: boolean;
}

type PackChatWorkspace =
  | { kind: "component"; workspace: OpenPackWorkspace }
  | { kind: "icons"; service: PackIconCollectionWorkspaceService };

interface ActivePackCreationTask {
  taskId: string;
  workspace: OpenPackWorkspace;
  modelId: string;
  controller: AbortController;
  completion: Promise<void> | null;
  stopOperation: Promise<PackCreationTaskV1> | null;
}

interface PendingPackChatReview {
  workspace: PackChatWorkspace;
  review: PackChatReviewV1;
  stateRevision: number;
  attachments: import("../shared/resources.js").ResourceBlob[];
  evidence: Map<string, PreparedPackEvidenceV1>;
}

interface ActivePackChatRequest extends PendingPackChatReview {
  controller: AbortController;
  completion: Promise<PackChatStateV1> | null;
}

interface PendingPackIntakeReview {
  review: PackIntakeReviewV1;
}

interface ActivePackIntakeRequest extends PendingPackIntakeReview {
  controller: AbortController;
  completion: Promise<PackIntakeStateV1> | null;
  stateRevision: number;
}

interface PendingPackIntakeWorkspace {
  intakeId: string;
  revision: number;
  workspaceKind: "components" | "icons";
  snapshot: PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2;
  messages: PackChatStateV1["messages"];
  draft: string;
}

const sha256: PackSha256V1 = (bytes) =>
  createHash("sha256").update(bytes).digest("hex");
const maxPendingBrowserCaptureBytes = 32 * 1024 * 1024;
const pngSignature = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);

function assertCapturePng(
  bytes: Uint8Array,
  width: number,
  height: number,
  decodeImage?: (bytes: Uint8Array) => { width: number; height: number } | null,
): void {
  if (bytes.byteLength < 24 || !pngSignature.every((value, index) => bytes[index] === value)) {
    throw new Error("The redacted capture is not a PNG image.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(16, false) !== width || view.getUint32(20, false) !== height) {
    throw new Error("The redacted capture dimensions changed.");
  }
  const decoded = decodeImage?.(bytes);
  if (decodeImage && (!decoded || decoded.width !== width || decoded.height !== height)) {
    throw new Error("The redacted capture could not be decoded at its reviewed dimensions.");
  }
}

function workspaceBinding(snapshot: PackWorkspaceSnapshotV1): PackWorkspaceBindingV1 {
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

function iconWorkspaceBinding(snapshot: PackIconCollectionWorkspaceSnapshotV2): PackWorkspaceBindingV1 {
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

function packChatBinding(
  snapshot: PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2,
): PackWorkspaceBindingV1 {
  return "kind" in snapshot ? iconWorkspaceBinding(snapshot) : workspaceBinding(snapshot);
}

function packChatChangeHash(change: unknown): string {
  return sha256(new TextEncoder().encode(JSON.stringify(change)));
}

function candidateSelection(snapshot: PackWorkspaceSnapshotV1): PackCandidateSelectionV1 {
  return {
    evidenceIds: snapshot.selectedEvidence.map((receipt) => receipt.evidenceId),
    assetIds: snapshot.selectedEvidence
      .filter((receipt) => receipt.assetId !== null && receipt.supplyPurposes.includes("pack-asset"))
      .map((receipt) => receipt.assetId!),
  };
}

function sameBinding(left: PackWorkspaceBindingV1, right: PackWorkspaceBindingV1): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function derivedId(prefix: string, value: string, suffix = ""): string {
  const slug = value.normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "") || "item";
  const tail = suffix ? `-${suffix}` : "";
  return `${prefix}-${slug.slice(0, 128 - prefix.length - tail.length - 1)}${tail}`;
}

function briefFromIntake(value: unknown): {
  brief: PackWorkspaceSnapshotV1["brief"];
  references: Array<{ referenceId: string; url: string }>;
} {
  const intake = packWorkspaceIntakeSchemaV1.parse(value);
  for (const [index, address] of intake.references.entries()) {
    if (!isAllowedPublicReferenceUrl(address)) {
      throw new Error(`Reference ${index + 1} must be a public HTTPS URL.`);
    }
  }
  const product = {
    productId: derivedId("product", intake.productName),
    name: intake.productName.trim(),
  };
  const surfaceCounts = new Map<string, number>();
  const surfaces = intake.surfaces.map((description) => {
    const slug = description.normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, "-")
      .replace(/^-+|-+$/gu, "") || "item";
    const count = (surfaceCounts.get(slug) ?? 0) + 1;
    surfaceCounts.set(slug, count);
    return { surfaceId: derivedId("surface", description, count > 1 ? String(count) : ""), description: description.trim() };
  });
  const references = intake.references.map((url) => ({
    referenceId: `source-${randomUUID()}`,
    url,
  }));
  const request = intake.advanced?.request?.trim() || [
    `Create a reusable Pack for ${product.name}.`,
    `Intended surfaces: ${surfaces.map((surface) => surface.description).join("; ")}.`,
  ].join("\n");
  return {
    brief: packBriefSchemaV1.parse({
      schemaVersion: 1,
      request,
      product,
      surfaces,
      tasks: [],
      sourceIds: references.map((reference) => reference.referenceId),
      requestedCompatibility: {
        runtime: packRuntimeProfileV1,
        renderProfiles: [100, 125].map((uiScale) => ({
          profileId: `desktop-${uiScale}`,
          width: intake.advanced?.width ?? 1280,
          height: intake.advanced?.height ?? 800,
          dpr: 1,
          uiScale,
          theme: intake.advanced?.theme ?? "light",
        })),
      },
    }),
    references,
  };
}

export interface PackCreatorWorkspaceOptions {
  store: PackStore;
  model: PackCreatorModel;
  isCopilotReady(): boolean;
  createEvidenceStore(window: ReferenceBrowserWindow): PackCreatorEvidenceStore;
  browserOwners: PackCreatorBrowserOwnerRegistry;
  workspaceOwnerDirectory: string | ((workspaceId: string) => string);
  iconWorkspaceOwnerDirectory?: string | ((workspaceId: string) => string);
  captureBrowser?(window: ReferenceBrowserWindow, browserId: string): Promise<ReferenceBrowserCapture>;
  decodeImage?(bytes: Uint8Array): { width: number; height: number } | null;
  builder?: Pick<PackBuildService, "build">;
  acceptanceChecks?: Partial<PackAcceptanceCheckRunnersV1>;
  library?: Pick<PackLibraryStore, "accept" | "listRecords" | "load">;
  previewHost?: Pick<PackPreviewHost, "open" | "closeBinding">;
  getIconCollections?(): PackIconCollectionWorkspaceService | null;
  onSnapshot(window: ReferenceBrowserWindow, snapshot: PackWorkspaceSnapshotV1): void;
}

export class PackCreatorWorkspaceService {
  private readonly openWorkspaces = new WeakMap<ReferenceBrowserWindow, OpenPackWorkspace>();
  private readonly workspacesById = new Map<string, {
    window: ReferenceBrowserWindow;
    workspace: OpenPackWorkspace;
  }>();
  private readonly pendingOpens = new WeakMap<ReferenceBrowserWindow, { unsubscribe(): void }>();
  private readonly pendingBrowserCaptures = new WeakMap<ReferenceBrowserWindow, Map<string, {
    binding: PackWorkspaceBindingV1;
    capture: PackBrowserCapturePreviewV1;
  }>>();
  private readonly creationTasks = new WeakMap<ReferenceBrowserWindow, ActivePackCreationTask>();
  private readonly pendingPackChatReviews = new WeakMap<ReferenceBrowserWindow, PendingPackChatReview>();
  private readonly activePackChatRequests = new WeakMap<ReferenceBrowserWindow, ActivePackChatRequest>();
  private readonly packChatMutations = new WeakMap<ReferenceBrowserWindow, Promise<void>>();
  private readonly packIntakes = new WeakMap<ReferenceBrowserWindow, PackIntakeStateV1>();
  private readonly pendingPackIntakeReviews = new WeakMap<ReferenceBrowserWindow, PendingPackIntakeReview>();
  private readonly activePackIntakeRequests = new WeakMap<ReferenceBrowserWindow, ActivePackIntakeRequest>();
  private readonly pendingPackIntakeWorkspaces = new WeakMap<ReferenceBrowserWindow, PendingPackIntakeWorkspace>();
  private readonly creatingPackIntakes = new WeakSet<ReferenceBrowserWindow>();
  private readonly persistedPackIntakeRevisions = new WeakMap<ReferenceBrowserWindow, number>();

  constructor(private readonly options: PackCreatorWorkspaceOptions) {}

  startPackIntake(
    window: ReferenceBrowserWindow,
    intakeIdValue: unknown,
    kind: PackIntakeStateV1["kind"] = "components",
  ): PackIntakeStateV1 {
    const intakeId = packIdSchema.parse(intakeIdValue);
    if (!this.options.isCopilotReady()) throw new Error("Connect Copilot to continue setup.");
    if (window.isDestroyed() || this.openWorkspaces.has(window) ||
        this.activePackIntakeRequests.has(window) || this.creatingPackIntakes.has(window) ||
        this.pendingPackIntakeWorkspaces.has(window)) {
      throw new Error("Close the current Pack workspace before starting a new Pack.");
    }
    this.clearPackIntake(window);
    const state = createPackIntakeState(intakeId, kind);
    this.packIntakes.set(window, state);
    return structuredClone(state);
  }

  async openPackIntake(window: ReferenceBrowserWindow, intakeIdValue: unknown): Promise<PackIntakeStateV1> {
    const intakeId = packIdSchema.parse(intakeIdValue);
    if (window.isDestroyed() || this.openWorkspaces.has(window) ||
        this.activePackIntakeRequests.has(window) || this.creatingPackIntakes.has(window) ||
        this.pendingPackIntakeWorkspaces.has(window)) {
      throw new Error("Close the current Pack workspace before opening a Pack intake.");
    }
    const state = await this.options.store.loadPackIntake(intakeId);
    if (!state) throw new Error("The saved Pack intake is no longer available.");
    this.packIntakes.set(window, state);
    this.persistedPackIntakeRevisions.set(window, state.revision);
    return structuredClone(state);
  }

  async savePackIntake(window: ReferenceBrowserWindow, intakeIdValue: unknown): Promise<PackIntakeStateV1> {
    const intakeId = packIdSchema.parse(intakeIdValue);
    this.assertPackIntakeEditable(window);
    const state = this.requirePackIntake(window, intakeId);
    const saved = await this.options.store.savePackIntake(
      state,
      this.persistedPackIntakeRevisions.get(window) ?? null,
    );
    this.persistedPackIntakeRevisions.set(window, saved.revision);
    return structuredClone(saved);
  }

  currentPackIntake(window: ReferenceBrowserWindow): PackIntakeStateV1 | null {
    const state = this.packIntakes.get(window);
    return state ? structuredClone(state) : null;
  }

  async updatePackIntakeScope(
    window: ReferenceBrowserWindow,
    requestValue: unknown,
  ): Promise<PackIntakeStateV1> {
    const request = packIntakeScopeUpdateRequestSchemaV1.parse(requestValue);
    this.assertPackIntakeEditable(window);
    let state = this.requirePackIntake(window, request.intakeId);
    if (state.revision !== request.revision) throw new Error("The Pack intake changed. Review it again before editing.");
    const active = this.activePackIntakeRequests.get(window);
    if (active) {
      active.controller.abort();
      if (active.completion) await active.completion;
      state = this.requirePackIntake(window, request.intakeId);
      if (state.revision !== request.revision + 1) {
        throw new Error("The Pack intake changed while the current request stopped. Review it again before editing.");
      }
    }
    const scope = packIntakeScopeSchemaV1.parse(request.scope);
    const references = scope.references.map((reference) => {
      if (!isAllowedPublicReferenceUrl(reference)) throw new Error("Enter an HTTP or HTTPS reference URL.");
      return new URL(reference).toString();
    });
    const updated = packIntakeStateSchemaV1.parse({
      ...state,
      revision: state.revision + 1,
      scope: { ...scope, references: [...new Set(references)].slice(-64) },
    });
    this.packIntakes.set(window, updated);
    this.pendingPackIntakeReviews.delete(window);
    return structuredClone(updated);
  }

  savePackIntakeDraft(
    window: ReferenceBrowserWindow,
    intakeIdValue: unknown,
    draftValue: unknown,
  ): PackIntakeStateV1 {
    const intakeId = packIdSchema.parse(intakeIdValue);
    const draft = z.string().max(16_384).parse(draftValue);
    this.assertPackIntakeEditable(window);
    const state = this.requirePackIntake(window, intakeId);
    if (draft === state.draft) return structuredClone(state);
    this.activePackIntakeRequests.get(window)?.controller.abort();
    const updated = packIntakeStateSchemaV1.parse({
      ...state,
      revision: state.revision + 1,
      draft,
    });
    this.packIntakes.set(window, updated);
    this.pendingPackIntakeReviews.delete(window);
    return structuredClone(updated);
  }

  async preparePackIntake(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackIntakeReviewV1> {
    const request = packIntakePrepareRequestSchemaV1.parse(requestValue);
    this.assertPackIntakeEditable(window);
    const state = this.requirePackIntake(window, request.intakeId);
    if (request.revision !== state.revision) throw new Error("The Pack intake changed. Review it again before sending.");
    if (!this.options.isCopilotReady()) throw new Error("Connect Copilot to continue setup.");
    if (!this.options.model.isModelAvailable(request.modelId) || !this.options.model.generatePackIntakeResponse) {
      throw new Error("Select a current available model before sending Pack Chat.");
    }
    const updated = packIntakeStateSchemaV1.parse({
      ...state,
      revision: state.revision + (state.draft === request.message ? 0 : 1),
      draft: request.message,
    });
    this.packIntakes.set(window, updated);
    const contextSummary = (state.kind === "icons"
      ? [
          `Collection: ${state.scope.productName || "not confirmed"}`,
          `Version: ${state.scope.version || "not confirmed"}`,
          `Intended contents: ${state.scope.intendedContents || "not confirmed"}`,
          `Reference URLs: ${state.scope.references.length}`,
        ]
      : [
          `Product: ${state.scope.productName || "not confirmed"}`,
          `Intended surfaces: ${state.scope.surfaces.length ? state.scope.surfaces.join("; ") : "not confirmed"}`,
          `Reference URLs: ${state.scope.references.length}`,
        ]).join("\n");
    const prompt = JSON.stringify({
      kind: state.kind,
      conversation: state.messages.filter((message) => message.status === "complete").slice(-40)
        .map(({ role, text }) => ({ role, text })),
      currentScope: state.scope,
      message: request.message,
    });
    const review = packIntakeReviewSchemaV1.parse({
      schemaVersion: 1,
      reviewId: `request-${randomUUID()}`,
      intakeId: state.intakeId,
      revision: updated.revision,
      message: request.message,
      modelId: request.modelId,
      contextSummary,
      prompt,
    });
    this.pendingPackIntakeReviews.set(window, { review });
    return review;
  }

  async sendPackIntake(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackIntakeStateV1> {
    const request = packIntakeSendRequestSchemaV1.parse(requestValue);
    this.assertPackIntakeEditable(window);
    const pending = this.pendingPackIntakeReviews.get(window);
    const state = this.requirePackIntake(window, request.intakeId);
    if (!pending || pending.review.reviewId !== request.reviewId ||
        pending.review.revision !== state.revision || state.draft !== pending.review.message) {
      throw new Error("Review the current Pack Chat message before sending.");
    }
    if (this.activePackIntakeRequests.has(window)) throw new Error("A Pack Chat request is already running.");
    const active: ActivePackIntakeRequest = {
      ...pending,
      controller: new AbortController(),
      completion: null,
      stateRevision: state.revision + 1,
    };
    this.pendingPackIntakeReviews.delete(window);
    this.activePackIntakeRequests.set(window, active);
    const userMessage = {
      messageId: `message-${randomUUID()}`,
      requestId: pending.review.reviewId,
      role: "user" as const,
      text: pending.review.message,
      status: "sending" as const,
      createdAt: new Date().toISOString(),
    };
    const sending = packIntakeStateSchemaV1.parse({
      ...state,
      revision: state.revision + 1,
      messages: [...state.messages, userMessage].slice(-200),
    });
    this.packIntakes.set(window, sending);
    active.stateRevision = sending.revision;
    active.completion = this.runPackIntakeRequest(window, active, userMessage.messageId);
    return active.completion;
  }

  async stopPackIntake(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackIntakeStateV1> {
    const request = packIntakeStopRequestSchemaV1.parse(requestValue);
    const active = this.activePackIntakeRequests.get(window);
    if (!active || active.review.intakeId !== request.intakeId ||
        active.review.reviewId !== request.requestId) {
      throw new Error("The Pack Chat request changed before it could stop.");
    }
    active.controller.abort();
    return active.completion ? active.completion : this.requirePackIntake(window, request.intakeId);
  }

  answerPackIntakeQuestion(window: ReferenceBrowserWindow, requestValue: unknown): PackIntakeStateV1 {
    const request = packIntakeAnswerRequestSchemaV1.parse(requestValue);
    this.assertPackIntakeEditable(window);
    if (!this.options.isCopilotReady()) throw new Error("Connect Copilot to continue setup.");
    const state = this.requirePackIntake(window, request.intakeId);
    if (state.revision !== request.revision || this.activePackIntakeRequests.has(window)) {
      throw new Error("This Pack Chat question is no longer current.");
    }
    const message = state.messages.find((item) =>
      item.requestId === request.requestId && item.a2uiSurface?.surfaceId === request.surfaceId);
    if (!message?.a2uiSurface || message.a2uiSurface.intakeRevision !== state.revision) {
      throw new Error("This Pack Chat question is no longer current.");
    }
    const components = new Map(message.a2uiSurface.components.map((component) => [component.id, component]));
    const button = components.get(request.buttonId);
    if (!button || !isPackIntakeAnswerComponent(button)) throw new Error("This Pack Chat answer is unavailable.");
    const label = components.get(button.child);
    if (!label || label.component !== "Text") throw new Error("This Pack Chat answer is unavailable.");
    const updated = packIntakeStateSchemaV1.parse({
      ...state,
      revision: state.revision + 1,
      draft: label.text,
    });
    this.packIntakes.set(window, updated);
    return structuredClone(updated);
  }

  addPackIntakeReference(window: ReferenceBrowserWindow, requestValue: unknown): PackIntakeStateV1 {
    const request = packIntakeReferenceRequestSchemaV1.parse(requestValue);
    this.assertPackIntakeEditable(window);
    if (!this.options.isCopilotReady()) throw new Error("Connect Copilot to continue setup.");
    const state = this.requirePackIntake(window, request.intakeId);
    if (!isAllowedPublicReferenceUrl(request.url)) throw new Error("Enter an HTTP or HTTPS reference URL.");
    const url = new URL(request.url).toString();
    if (state.scope.references.includes(url)) return structuredClone(state);
    const updated = packIntakeStateSchemaV1.parse({
      ...state,
      revision: state.revision + 1,
      scope: { ...state.scope, references: [...state.scope.references, url].slice(-64) },
    });
    this.packIntakes.set(window, updated);
    this.pendingPackIntakeReviews.delete(window);
    return structuredClone(updated);
  }

  async cancelPackIntake(window: ReferenceBrowserWindow, intakeIdValue: unknown): Promise<void> {
    const intakeId = packIdSchema.parse(intakeIdValue);
    this.assertPackIntakeEditable(window);
    const state = this.packIntakes.get(window);
    if (!state || state.intakeId !== intakeId) return;
    const active = this.activePackIntakeRequests.get(window);
    if (active) {
      active.controller.abort();
      if (active.completion) await active.completion;
    }
    this.clearPackIntake(window);
  }

  async listPackIntakes(): Promise<PackWorkspaceListItemV1[]> {
    return (await this.options.store.listPackIntakes()).map((state) => ({
      kind: "intake",
      workspaceId: state.intakeId,
      intakeId: state.intakeId,
      revision: state.revision,
      intakeKind: state.kind,
      name: state.scope.productName.trim() || (state.kind === "icons" ? "Icon collection setup" : "Pack setup"),
    }));
  }

  private requirePackIntake(window: ReferenceBrowserWindow, intakeId: string): PackIntakeStateV1 {
    const state = this.packIntakes.get(window);
    if (window.isDestroyed() || !state || state.intakeId !== intakeId) {
      throw new Error("The Pack intake changed.");
    }
    return state;
  }

  private assertPackIntakeEditable(window: ReferenceBrowserWindow): void {
    if (this.creatingPackIntakes.has(window) || this.pendingPackIntakeWorkspaces.has(window)) {
      throw new Error("Pack Chat history is being saved. Retry the save before editing the intake.");
    }
  }

  private async runPackIntakeRequest(
    window: ReferenceBrowserWindow,
    active: ActivePackIntakeRequest,
    messageId: string,
  ): Promise<PackIntakeStateV1> {
    const review = active.review;
    try {
      if (!this.options.isCopilotReady()) throw new Error("Connect Copilot to continue setup.");
      if (!this.options.model.generatePackIntakeResponse ||
          !this.options.model.isModelAvailable(review.modelId)) {
        throw new Error("Select a current available model before sending Pack Chat.");
      }
      const raw = await this.options.model.generatePackIntakeResponse(
        review.prompt,
        review.modelId,
        active.controller.signal,
      );
      if (active.controller.signal.aborted) throw new Error("Pack Chat request stopped.");
      const response = packIntakeResponseSchemaV1.parse(raw);
      let a2uiSurface: PackIntakeStateV1["messages"][number]["a2uiSurface"];
      let a2uiUnavailable = false;
      if (response.a2uiMessages.length) {
        try {
          const batch = response.a2uiMessages.map((message) => JSON.parse(message) as unknown);
          const validated = validateA2UIBatch(batch, review.reviewId, String(review.revision));
          if (validated.surface) {
            a2uiSurface = {
              requestId: review.reviewId,
              intakeId: review.intakeId,
              intakeRevision: review.revision,
              sequence: validated.surface.sequence,
              surfaceId: validated.surface.surfaceId,
              root: "root",
              components: validated.surface.components,
            };
          }
        } catch {
          a2uiUnavailable = true;
        }
      }
      const current = this.requirePackIntake(window, review.intakeId);
      if (current.revision !== active.stateRevision ||
          !current.messages.some((message) => message.messageId === messageId && message.status === "sending")) {
        throw new Error("The Pack intake changed before the response arrived.");
      }
      const explicitReferences = this.extractPackIntakeReferences(review.message);
      const references = Array.from(new Set([...current.scope.references, ...explicitReferences])).slice(-64);
      const productName = response.scope.productName ?? current.scope.productName;
      const surfaces = response.scope.surfaces ?? current.scope.surfaces;
      const version = response.scope.version ?? current.scope.version ?? "";
      const intendedContents = response.scope.intendedContents ?? current.scope.intendedContents ?? "";
      if (a2uiSurface) {
        a2uiSurface.intakeRevision = current.revision + 1;
      }
      const assistantMessage: PackIntakeStateV1["messages"][number] = {
        messageId: `message-${randomUUID()}`,
        requestId: review.reviewId,
        role: "assistant",
        text: response.message,
        status: "complete",
        createdAt: new Date().toISOString(),
        ...(a2uiSurface ? { a2uiSurface } : {}),
        ...(a2uiUnavailable ? { a2uiUnavailable: true } : {}),
      };
      const updated = packIntakeStateSchemaV1.parse({
        ...current,
        revision: current.revision + 1,
        draft: "",
        scope: { productName, surfaces, references, version, intendedContents },
        messages: [
          ...current.messages.map((message) => message.messageId === messageId
            ? { ...message, status: "complete" as const }
            : message),
          assistantMessage,
        ].slice(-200),
      });
      this.packIntakes.set(window, updated);
      return structuredClone(updated);
    } catch (error) {
      const current = this.packIntakes.get(window);
      if (!current || current.intakeId !== review.intakeId) {
        throw error;
      }
      const stopped = active.controller.signal.aborted;
      const message = stopped ? "Pack Chat request stopped."
        : error instanceof Error ? error.message : "Pack Chat request failed.";
      const updated = packIntakeStateSchemaV1.parse({
        ...current,
        revision: current.revision + 1,
        draft: current.revision === active.stateRevision ? review.message : current.draft,
        messages: [
          ...current.messages.map((entry) => entry.messageId === messageId
            ? { ...entry, status: stopped ? "stopped" as const : "failed" as const }
            : entry),
          {
            messageId: `message-${randomUUID()}`,
            requestId: review.reviewId,
            role: "assistant",
            text: message,
            status: stopped ? "stopped" : "failed",
            createdAt: new Date().toISOString(),
          },
        ].slice(-200),
      });
      this.packIntakes.set(window, updated);
      return structuredClone(updated);
    } finally {
      if (this.activePackIntakeRequests.get(window) === active) this.activePackIntakeRequests.delete(window);
    }
  }

  private extractPackIntakeReferences(text: string): string[] {
    return Array.from(text.matchAll(/https?:\/\/[^\s<>"']+/giu), ([match]) => {
      const candidate = match.replace(/[),.;\]}]+$/u, "");
      if (!isAllowedPublicReferenceUrl(candidate)) return "";
      try { return new URL(candidate).toString(); }
      catch { return ""; }
    }).filter(Boolean);
  }

  private clearPackIntake(window: ReferenceBrowserWindow): void {
    const active = this.activePackIntakeRequests.get(window);
    if (active) active.controller.abort();
    this.pendingPackIntakeReviews.delete(window);
    this.packIntakes.delete(window);
    this.persistedPackIntakeRevisions.delete(window);
  }

  create(window: ReferenceBrowserWindow, briefValue: unknown): PackWorkspaceSnapshotV1 {
    return this.createWorkspace(window, briefValue, true);
  }

  private createWorkspace(
    window: ReferenceBrowserWindow,
    briefValue: unknown,
    publishInitial: boolean,
  ): PackWorkspaceSnapshotV1 {
    this.assertNoOpenWorkspace(window);
    const brief = packBriefSchemaV1.parse(briefValue);
    const snapshot = validatePackWorkspaceSnapshot({
      schemaVersion: 1,
      workspaceId: `workspace-${randomUUID()}`,
      revision: 0,
      request: null,
      brief,
      selectedEvidence: [],
      plan: null,
      progress: [],
      candidate: null,
      runtime: packRuntimeProfileV1,
      build: null,
      preview: packPreviewStateSchemaV1.parse({ schemaVersion: 1, status: "not-run" }),
      findings: [],
      browser: null,
      creationTask: null,
    }, sha256);
    const evidenceStore = this.options.createEvidenceStore(window);
    try {
      return this.attach(window, snapshot, null, evidenceStore, publishInitial);
    } catch (error) {
      evidenceStore.clear();
      throw error;
    }
  }

  async createPackWorkspaceFromIntake(
    window: ReferenceBrowserWindow,
    requestValue: unknown,
  ): Promise<PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2> {
    const request = packIntakeCreateRequestSchemaV1.parse(requestValue);
    const state = this.requirePackIntake(window, request.intakeId);
    const pending = this.pendingPackIntakeWorkspaces.get(window);
    if (pending) {
      if (pending.intakeId !== request.intakeId || pending.revision !== request.revision ||
          state.revision !== request.revision) {
        throw new Error("The Pack scope changed. Review it again before creating the Pack.");
      }
      return this.finishPackIntakeWorkspaceMigration(window, pending);
    }
    if (!this.options.isCopilotReady()) throw new Error("Connect Copilot to continue setup.");
    if (state.revision !== request.revision || this.activePackIntakeRequests.has(window) ||
        this.pendingPackIntakeReviews.has(window) || this.openWorkspaces.has(window) ||
        this.creatingPackIntakes.has(window) || this.pendingPackIntakeWorkspaces.has(window)) {
      throw new Error("The Pack scope changed. Review it again before creating the Pack.");
    }
    this.creatingPackIntakes.add(window);
    let workspaceKind: "components" | "icons";
    let snapshot: PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2;
    try {
      if (state.kind === "icons") {
        const iconCollections = this.options.getIconCollections?.();
        if (!iconCollections) throw new Error("The icon Pack workspace is unavailable.");
        const version = state.scope.version?.trim();
        if (!state.scope.productName.trim() || !version || !state.scope.intendedContents?.trim()) {
          throw new Error("Confirm the collection name, version, and intended contents in Pack Chat before creating it.");
        }
        snapshot = await iconCollections.create(window, packIconCollectionIntakeSchemaV2.parse({
          schemaVersion: 2,
          productName: state.scope.productName.trim(),
          version,
          intendedContents: state.scope.intendedContents.trim(),
          references: state.scope.references,
        }));
        workspaceKind = "icons";
      } else {
        if (!state.scope.productName.trim() || !state.scope.surfaces.length) {
          throw new Error("Confirm a product name and at least one intended surface in Pack Chat before creating the Pack.");
        }
        const intake = packWorkspaceIntakeSchemaV1.parse({
          schemaVersion: 1,
          productName: state.scope.productName,
          surfaces: state.scope.surfaces,
          references: state.scope.references,
        });
        snapshot = await this.createSaved(window, intake);
        workspaceKind = "components";
      }
    } catch (error) {
      this.creatingPackIntakes.delete(window);
      throw error;
    }
    const messages = state.messages
      .filter((message) => message.status !== "sending")
      .map(({ messageId, requestId, role, text, status, createdAt }) => ({
        messageId,
        requestId,
        role,
        text,
        status,
        createdAt,
      }));
    const migration: PendingPackIntakeWorkspace = {
      intakeId: request.intakeId,
      revision: request.revision,
      workspaceKind,
      snapshot,
      messages,
      draft: state.draft,
    };
    this.creatingPackIntakes.delete(window);
    this.pendingPackIntakeWorkspaces.set(window, migration);
    return this.finishPackIntakeWorkspaceMigration(window, migration);
  }

  private async finishPackIntakeWorkspaceMigration(
    window: ReferenceBrowserWindow,
    pending: PendingPackIntakeWorkspace,
  ): Promise<PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2> {
    const currentChat = await this.options.store.loadChat(pending.snapshot.workspaceId, pending.workspaceKind);
    const existingIds = new Set(currentChat.messages.map((message) => message.messageId));
    const additions = pending.messages.filter((message) => !existingIds.has(message.messageId));
    if (additions.length || currentChat.draft !== pending.draft) {
      await this.options.store.saveChat({
        ...currentChat,
        revision: currentChat.revision + 1,
        messages: [...currentChat.messages, ...additions].slice(-200),
        draft: pending.draft,
      }, currentChat.revision, pending.workspaceKind);
    }
    if (this.pendingPackIntakeWorkspaces.get(window) !== pending ||
        this.requirePackIntake(window, pending.intakeId).revision !== pending.revision) {
      throw new Error("The Pack intake changed before Chat history was saved.");
    }
    const persistedRevision = this.persistedPackIntakeRevisions.get(window);
    if (persistedRevision !== undefined) {
      await this.options.store.deletePackIntake(pending.intakeId, persistedRevision);
    }
    this.pendingPackIntakeWorkspaces.delete(window);
    this.clearPackIntake(window);
    return pending.snapshot;
  }

  async createSaved(window: ReferenceBrowserWindow, intakeValue: unknown): Promise<PackWorkspaceSnapshotV1> {
    const intake = briefFromIntake(intakeValue);
    const snapshot = this.createWorkspace(window, intake.brief, false);
    const workspace = this.openWorkspaces.get(window);
    if (!workspace) throw new Error("The Pack workspace owner changed.");
    const binding = workspaceBinding(snapshot);
    const assertWorkspaceCurrent = () => {
      if (window.isDestroyed() || this.openWorkspaces.get(window) !== workspace) {
        throw new Error("The Pack workspace owner changed.");
      }
    };
    try {
      for (const reference of intake.references) {
        assertWorkspaceCurrent();
        await this.options.store.saveReference(snapshot.workspaceId, reference.referenceId, reference.url);
      }
      await workspace.service.saveBrief(binding, assertWorkspaceCurrent);
      assertWorkspaceCurrent();
      const saved = workspace.service.currentSnapshot();
      this.publish(window, saved, workspace.service);
      return saved;
    } catch (error) {
      if (this.openWorkspaces.get(window) === workspace) this.close(window);
      throw error;
    }
  }

  async load(window: ReferenceBrowserWindow, workspaceId: string): Promise<PackWorkspaceSnapshotV1 | null> {
    const operation = this.reserveOpen(window);
    try {
      const loaded = await this.options.store.loadWorkspace(workspaceId);
      this.assertCurrentOpen(window, operation);
      if (!loaded) return null;
      const evidenceStore = this.options.createEvidenceStore(window);
      try {
        if (loaded.draftPackage) evidenceStore.restoreDraft(loaded.draftPackage);
        else evidenceStore.restoreEvidence(loaded.evidence ?? []);
        return this.attach(window, loaded.snapshot, loaded.draftPackage, evidenceStore);
      } catch (error) {
        evidenceStore.clear();
        throw error;
      } finally {
        for (const item of loaded.evidence ?? []) {
          item.bytes.fill(0);
          item.licenseBytes?.fill(0);
        }
      }
    } finally {
      if (this.pendingOpens.get(window) === operation) this.pendingOpens.delete(window);
      operation.unsubscribe();
    }
  }

  currentSnapshot(window: ReferenceBrowserWindow): PackWorkspaceSnapshotV1 | null {
    const workspace = this.openWorkspaces.get(window);
    return workspace ? workspace.service.currentSnapshot() : null;
  }

  async saveReference(window: ReferenceBrowserWindow, address: string, expected: PackWorkspaceOwner): Promise<string> {
    const workspace = this.requireWorkspace(window);
    const owner = this.options.browserOwners.getBinding(window);
    if (!owner || owner.workspaceId !== workspace.service.currentSnapshot().workspaceId ||
        owner.workspaceId !== expected.workspaceId || owner.revision !== expected.revision ||
        owner.ownerGeneration !== expected.ownerGeneration) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.options.browserOwners.assertCurrent(owner);
    const referenceId = `reference-${randomUUID()}`;
    await workspace.service.saveReference(
      referenceId,
      address,
      workspaceBinding(workspace.service.currentSnapshot()),
      () => {
        if (this.requireWorkspace(window) !== workspace) throw new Error("The Pack workspace owner changed.");
        this.options.browserOwners.assertCurrent(owner);
      },
    );
    return referenceId;
  }

  async resolveReference(binding: PackBrowserOwnerBinding, referenceId: string): Promise<string> {
    const workspace = this.requireWorkspace(binding.window);
    const snapshot = workspace.service.currentSnapshot();
    if (snapshot.workspaceId !== binding.workspaceId || snapshot.revision !== binding.revision) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.options.browserOwners.assertCurrent(binding);
    const address = await this.options.store.resolveReference(binding.workspaceId, referenceId);
    if (this.requireWorkspace(binding.window) !== workspace) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.options.browserOwners.assertCurrent(binding);
    if (!address) throw new Error("The Pack reference was not found.");
    return address;
  }

  async listReferences(window: ReferenceBrowserWindow, expected: PackWorkspaceOwner): Promise<Array<{ referenceId: string; url: string }>> {
    const workspace = this.requireWorkspace(window);
    const owner = this.options.browserOwners.getBinding(window);
    if (!owner || owner.workspaceId !== workspace.service.currentSnapshot().workspaceId ||
        owner.workspaceId !== expected.workspaceId || owner.revision !== expected.revision ||
        owner.ownerGeneration !== expected.ownerGeneration) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.options.browserOwners.assertCurrent(owner);
    const references = await this.options.store.listReferences(owner.workspaceId);
    const sourceIds = new Set(workspace.service.currentSnapshot().brief.sourceIds);
    if (this.requireWorkspace(window) !== workspace) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.options.browserOwners.assertCurrent(owner);
    return references.filter((reference) => sourceIds.has(reference.referenceId));
  }

  handlePreviewLease(
    binding: PackPreviewBindingV1,
    mode: "sandboxed" | "split-sandboxed" | "non-sandboxed",
    preferenceRevision: number,
  ): void {
    const workspace = this.workspacesById.get(binding.workspaceId)?.workspace;
    workspace?.service.handlePreviewLease(binding, mode, preferenceRevision);
  }

  async listWorkspaces(): Promise<PackWorkspaceListItemV1[]> {
    const [workspaces, intakes] = await Promise.all([
      this.options.store.listWorkspaces(),
      this.listPackIntakes(),
    ]);
    return [...workspaces, ...intakes];
  }

  listAcceptedPacks(): Promise<PackLibraryRecordV1[]> {
    if (!this.options.library) throw new Error("The accepted Pack library is unavailable.");
    return this.options.library.listRecords();
  }

  async loadAcceptedPack(packId: string, version: string): Promise<AcceptedPackBrowserItemV1 | null> {
    if (!this.options.library) throw new Error("The accepted Pack library is unavailable.");
    const pack = await this.options.library.load(packId, version);
    if (!pack) return null;
    return acceptedPackBrowserItemSchemaV1.parse({
      record: pack.record,
      name: pack.manifest.identity.name,
      product: pack.manifest.identity.product,
      components: pack.manifest.components.map(({ componentId, name }) => ({ componentId, name })),
    });
  }

  async saveBrief(window: ReferenceBrowserWindow, bindingValue: unknown): Promise<PackSaveAcknowledgementV1> {
    const workspace = this.requireWorkspace(window);
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    const assertOwnerCurrent = () => this.assertSaveOwnerCurrent(window, workspace, binding);
    const acknowledgement = await workspace.service.saveBrief(binding, assertOwnerCurrent);
    assertOwnerCurrent();
    if (this.requireWorkspace(window) !== workspace) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.publish(window, workspace.service.currentSnapshot(), workspace.service);
    return acknowledgement;
  }

  async saveCandidate(window: ReferenceBrowserWindow, bindingValue: unknown): Promise<PackSaveAcknowledgementV1> {
    const workspace = this.requireWorkspace(window);
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    const assertOwnerCurrent = () => this.assertSaveOwnerCurrent(window, workspace, binding);
    const acknowledgement = await workspace.service.saveDraft(binding, assertOwnerCurrent);
    assertOwnerCurrent();
    if (this.requireWorkspace(window) !== workspace) {
      throw new Error("The Pack workspace owner changed.");
    }
    return acknowledgement;
  }

  async startCreationTask(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
    modelIdValue: unknown,
  ): Promise<PackCreationTaskStartResultV1> {
    const workspace = this.requireWorkspace(window);
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    const modelId = packIdSchema.parse(modelIdValue);
    if (!sameBinding(binding, workspaceBinding(workspace.service.currentSnapshot()))) {
      throw new Error("The Pack workspace changed before the creation task started.");
    }
    const previous = workspace.service.currentSnapshot().creationTask;
    if (previous?.status === "running" || previous?.status === "paused") {
      throw new Error("Stop the current Pack task before starting another.");
    }
    if (workspace.service.currentSnapshot().candidate) {
      throw new Error("A Pack candidate already exists in this workspace.");
    }
    const active: ActivePackCreationTask = {
      taskId: `task-${randomUUID()}`,
      workspace,
      modelId,
      controller: new AbortController(),
      completion: null,
      stopOperation: null,
    };
    this.creationTasks.set(window, active);
    this.updateCreationTask(window, active, {
      status: "running",
      stage: "saving-brief",
      pauseReason: null,
      message: "Saving the Pack brief.",
      lastSaved: null,
    });
    let disclosure: PackSendDisclosureV1 | null = null;
    active.completion = this.prepareCreationTask(window, active, binding, modelId, true)
      .then((result) => { disclosure = result; });
    await active.completion;
    const task = workspace.service.currentSnapshot().creationTask;
    if (!task || task.taskId !== active.taskId) throw new Error("The Pack creation task changed.");
    return packCreationTaskStartResultSchemaV1.parse({ task, disclosure });
  }

  async continueCreationTask(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
    taskIdValue: unknown,
    reviewValue: unknown,
    modelIdValue: unknown,
  ): Promise<PackCreationTaskStartResultV1> {
    const workspace = this.requireWorkspace(window);
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    const taskId = packIdSchema.parse(taskIdValue);
    const snapshot = workspace.service.currentSnapshot();
    const task = snapshot.creationTask;
    const active = this.creationTasks.get(window);
    if (!sameBinding(binding, workspaceBinding(snapshot)) || !task || task.taskId !== taskId ||
        task.status !== "paused" || !active || active.taskId !== taskId || active.workspace !== workspace) {
      throw new Error("The Pack task changed before it could continue.");
    }
    if (task.pauseReason === "send-review") {
      const review = packSendReviewSchemaV1.parse(reviewValue);
      if (!sameBinding(review.binding, binding)) {
        throw new Error("The reviewed Pack request is stale.");
      }
      this.updateCreationTask(window, active, {
        status: "running",
        stage: "generating",
        pauseReason: null,
        message: "Sending the reviewed Pack request.",
      });
      try {
        const requestId = workspace.service.start({ binding, review });
        active.completion = this.runCreationTaskAfterSend(window, active, requestId);
      } catch (error) {
        this.failCreationTask(window, active, error);
        throw error;
      }
    } else if (task.pauseReason === "candidate-review") {
      if (reviewValue !== null) throw new Error("A Send review is not expected at this stage.");
      this.updateCreationTask(window, active, {
        status: "running",
        stage: "saving-candidate",
        pauseReason: null,
        message: "Saving the reviewed Pack candidate.",
      });
      active.completion = this.runCreationTaskAfterReview(window, active, binding);
    } else if (task.pauseReason === "preview-review") {
      if (reviewValue !== null) throw new Error("A Send review is not expected at this stage.");
      this.updateCreationTask(window, active, {
        status: "running",
        stage: "previewing",
        pauseReason: null,
        message: "Retrying the component preview.",
      });
      active.completion = this.runCreationTaskPreview(window, active);
    } else {
      if (reviewValue !== null) throw new Error("A Send review is not expected at this stage.");
      active.modelId = packIdSchema.parse(modelIdValue);
      this.updateCreationTask(window, active, {
        status: "running",
        stage: "preparing-send",
        pauseReason: null,
        message: "Preparing the current Send review.",
      });
      let disclosure: PackSendDisclosureV1 | null = null;
      active.completion = this.prepareCreationTask(window, active, binding, active.modelId, false)
        .then((result) => { disclosure = result; });
      await active.completion;
      const currentTask = workspace.service.currentSnapshot().creationTask;
      if (!currentTask || currentTask.taskId !== active.taskId) {
        throw new Error("The Pack creation task changed.");
      }
      return packCreationTaskStartResultSchemaV1.parse({ task: currentTask, disclosure });
    }
    const updatedTask = workspace.service.currentSnapshot().creationTask;
    if (!updatedTask || updatedTask.taskId !== active.taskId) throw new Error("The Pack creation task changed.");
    return packCreationTaskStartResultSchemaV1.parse({ task: updatedTask, disclosure: null });
  }

  async stopCreationTask(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
    taskIdValue: unknown,
  ): Promise<PackCreationTaskV1> {
    const workspace = this.requireWorkspace(window);
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    const taskId = packIdSchema.parse(taskIdValue);
    const snapshot = workspace.service.currentSnapshot();
    const task = snapshot.creationTask;
    const active = this.creationTasks.get(window);
    if (!sameBinding(binding, workspaceBinding(snapshot)) || !task || task.taskId !== taskId ||
        !active || active.taskId !== taskId || active.workspace !== workspace) {
      throw new Error("The Pack task changed before it could stop.");
    }
    if (active.stopOperation) return active.stopOperation;
    if (task.status === "completed" || task.status === "stopped" || task.status === "failed") return task;
    const stopOperation = (async () => {
      active.controller.abort();
      const requestId = workspace.service.currentSnapshot().request?.requestId;
      if (requestId) workspace.service.cancel(requestId);
      workspace.service.cancelBuild();
      try {
        await active.completion;
      } finally {
        await workspace.service.closePreviewForWorkspace();
      }
      if (this.openWorkspaces.get(window) !== workspace) {
        throw new Error("The Pack workspace owner changed.");
      }
      return this.updateCreationTask(window, active, {
        status: "stopped",
        stage: "review",
        pauseReason: null,
        message: "Pack creation stopped. The saved brief and any saved candidate remain available.",
      });
    })();
    active.stopOperation = stopOperation;
    try {
      return await stopOperation;
    } finally {
      if (active.stopOperation === stopOperation) active.stopOperation = null;
    }
  }

  private async prepareCreationTask(
    window: ReferenceBrowserWindow,
    active: ActivePackCreationTask,
    binding: PackWorkspaceBindingV1,
    modelId: string,
    saveBrief: boolean,
  ): Promise<PackSendDisclosureV1 | null> {
    const workspace = active.workspace;
    try {
      let acknowledgement: PackSaveAcknowledgementV1 | undefined;
      if (saveBrief) {
        acknowledgement = await workspace.service.saveBrief(binding, () =>
          this.assertSaveOwnerCurrent(window, workspace, binding));
        if (!this.isCurrentCreationTask(window, active) || active.controller.signal.aborted) return null;
        this.updateCreationTask(window, active, {
          status: "running",
          stage: "preparing-send",
          pauseReason: null,
          message: "Preparing the current Send review.",
          lastSaved: acknowledgement,
        });
      }
      const disclosure = await this.getSendDisclosure(window, modelId);
      if (!this.isCurrentCreationTask(window, active) || active.controller.signal.aborted) return null;
      const current = workspace.service.currentSnapshot();
      const pauseReason = disclosure.canSend
        ? "send-review"
        : current.selectedEvidence.length === 0
          ? "evidence"
          : disclosure.blockers.some((item) => item.includes("available model"))
            ? "author-input"
            : "capability";
      this.updateCreationTask(window, active, {
        status: "paused",
        stage: "send-review",
        pauseReason,
        message: disclosure.canSend
          ? "Review the exact request and evidence before Send."
          : disclosure.blockers.join(" "),
      });
      return disclosure;
    } catch (error) {
      if (this.isCurrentCreationTask(window, active) && !active.controller.signal.aborted) {
        this.failCreationTask(window, active, error);
      }
      return null;
    }
  }

  private async runCreationTaskAfterSend(
    window: ReferenceBrowserWindow,
    active: ActivePackCreationTask,
    requestId: string,
  ): Promise<void> {
    try {
      const snapshot = await active.workspace.service.waitForRequest(requestId);
      if (!this.isCurrentCreationTask(window, active) || active.controller.signal.aborted) return;
      if (snapshot.request?.status !== "completed" || !snapshot.candidate) {
        const detail = snapshot.progress.at(-1)?.message ??
          snapshot.findings.at(-1)?.message ??
          "The Pack candidate was not created.";
        this.updateCreationTask(window, active, {
          status: "failed",
          stage: "review",
          pauseReason: null,
          message: detail,
        });
        return;
      }
      this.updateCreationTask(window, active, {
        status: "running",
        stage: "saving-candidate",
        pauseReason: null,
        message: "Saving the generated Pack candidate.",
      });
      await this.runCreationTaskAfterReview(
        window,
        active,
        workspaceBinding(active.workspace.service.currentSnapshot()),
      );
    } catch (error) {
      if (this.isCurrentCreationTask(window, active) && !active.controller.signal.aborted) {
        this.failCreationTask(window, active, error);
      }
    }
  }

  private async runCreationTaskAfterReview(
    window: ReferenceBrowserWindow,
    active: ActivePackCreationTask,
    binding: PackWorkspaceBindingV1,
  ): Promise<void> {
    const workspace = active.workspace;
    try {
      const acknowledgement = await workspace.service.saveDraft(binding, () =>
        this.assertSaveOwnerCurrent(window, workspace, binding));
      if (!this.isCurrentCreationTask(window, active) || active.controller.signal.aborted) return;
      this.updateCreationTask(window, active, {
        status: "running",
        stage: "building",
        pauseReason: null,
        message: "Building the reviewed Pack candidate.",
        lastSaved: acknowledgement,
      });
      const buildBinding = workspaceBinding(workspace.service.currentSnapshot());
      const built = await workspace.service.build(buildBinding);
      if (!this.isCurrentCreationTask(window, active) || active.controller.signal.aborted) return;
      if (built.build?.status !== "succeeded") {
        this.updateCreationTask(window, active, {
          status: "failed",
          stage: "review",
          pauseReason: null,
          message: built.build?.reason ?? "The Pack build did not return a result.",
        });
        return;
      }
      this.updateCreationTask(window, active, {
        status: "running",
        stage: "previewing",
        pauseReason: null,
        message: "Opening the first component preview.",
      });
      await this.runCreationTaskPreview(window, active);
    } catch (error) {
      if (this.isCurrentCreationTask(window, active) && !active.controller.signal.aborted) {
        this.failCreationTask(window, active, error);
      }
    }
  }

  private async runCreationTaskPreview(
    window: ReferenceBrowserWindow,
    active: ActivePackCreationTask,
  ): Promise<void> {
    const snapshot = active.workspace.service.currentSnapshot();
    const component = snapshot.candidate?.output.components[0];
    const profile = snapshot.candidate?.output.compatibility.renderProfiles[0];
    if (!component || !profile) {
      this.updateCreationTask(window, active, {
        status: "failed",
        stage: "review",
        pauseReason: null,
        message: "The built Pack has no component and render profile to preview.",
      });
      return;
    }
    const preview = await active.workspace.service.requestPreview(
      workspaceBinding(snapshot),
      component.componentId,
      profile.profileId,
    );
    if (!this.isCurrentCreationTask(window, active) || active.controller.signal.aborted) return;
    this.updatePreviewTask(window, active, preview);
  }

  private updatePreviewTask(
    window: ReferenceBrowserWindow,
    active: ActivePackCreationTask,
    snapshot: PackWorkspaceSnapshotV1,
  ): void {
    const task = active.workspace.service.currentSnapshot().creationTask;
    if (task?.taskId !== active.taskId || task.status !== "running" || task.stage !== "previewing") return;
    const status = snapshot.preview.status;
    if (status === "ready") {
      this.updateCreationTask(window, active, {
        status: "completed",
        stage: "review",
        pauseReason: null,
        message: "The preview is ready. Review the Pack before you accept it.",
      });
    } else if (status === "blocked" || status === "failed" || status === "closed") {
      this.updateCreationTask(window, active, {
        status: "paused",
        stage: "review",
        pauseReason: "preview-review",
        message: snapshot.preview.findings.at(-1)?.message ?? `Preview ${status}.`,
      });
    }
  }

  private failCreationTask(
    window: ReferenceBrowserWindow,
    active: ActivePackCreationTask,
    error: unknown,
  ): void {
    this.updateCreationTask(window, active, {
      status: "failed",
      stage: "review",
      pauseReason: null,
      message: error instanceof Error ? error.message : "Pack creation failed.",
    });
  }

  private updateCreationTask(
    window: ReferenceBrowserWindow,
    active: ActivePackCreationTask,
    update: Pick<PackCreationTaskV1, "status" | "stage" | "pauseReason" | "message"> &
      { lastSaved?: PackSaveAcknowledgementV1 | null },
  ): PackCreationTaskV1 {
    if (!this.isCurrentCreationTask(window, active)) throw new Error("The Pack task changed.");
    const snapshot = active.workspace.service.currentSnapshot();
    const previous = snapshot.creationTask;
    return active.workspace.service.updateCreationTask({
      schemaVersion: 1,
      taskId: active.taskId,
      sequence: previous?.taskId === active.taskId ? previous.sequence + 1 : 0,
      binding: workspaceBinding(snapshot),
      status: update.status,
      stage: update.stage,
      pauseReason: update.pauseReason,
      message: update.message,
      lastSaved: update.lastSaved ?? previous?.lastSaved ?? null,
    }).creationTask!;
  }

  private isCurrentCreationTask(
    window: ReferenceBrowserWindow,
    active: ActivePackCreationTask,
  ): boolean {
    return !window.isDestroyed() &&
      this.openWorkspaces.get(window) === active.workspace &&
      this.creationTasks.get(window) === active;
  }

  async loadPackChat(window: ReferenceBrowserWindow, bindingValue: unknown): Promise<PackChatStateV1> {
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    const workspace = this.requirePackChatWorkspace(window, binding);
    const state = await this.options.store.loadChat(binding.workspaceId, this.packChatKind(workspace));
    this.assertPackChatWorkspaceCurrent(window, workspace, binding);
    const activeRequestId = this.activePackChatRequests.get(window)?.review.reviewId;
    const interrupted = state.messages.some((message) =>
      message.status === "sending" && message.requestId !== activeRequestId);
    const stale = state.changeSets.some((changeSet) =>
      changeSet.status === "proposed" && !samePackChatBinding(changeSet.binding, binding));
    if (interrupted || stale) {
      return this.mutatePackChat(window, binding.workspaceId, (current) => ({
        ...current,
        draft: current.messages.find((message) =>
          message.status === "sending" && message.requestId !== activeRequestId && message.role === "user")?.text
          ?? current.draft,
        messages: [
          ...current.messages.map((message) =>
            message.status === "sending" && message.requestId !== activeRequestId
              ? { ...message, status: "failed" as const }
              : message),
          ...current.messages.filter((message) =>
            message.status === "sending" && message.requestId !== activeRequestId)
            .map((message) => ({
              messageId: `message-${randomUUID()}`,
              requestId: message.requestId,
              role: "assistant" as const,
              text: "The previous Pack Chat request did not finish. Its draft is still available.",
              status: "failed" as const,
              createdAt: new Date().toISOString(),
            })),
        ].slice(-200),
        changeSets: current.changeSets.map((changeSet) =>
          changeSet.status === "proposed" && !samePackChatBinding(changeSet.binding, binding)
            ? { ...changeSet, status: "stale" }
            : changeSet),
      }));
    }
    return state;
  }

  async savePackChatDraft(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
    draftValue: unknown,
  ): Promise<PackChatStateV1> {
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    const workspace = this.requirePackChatWorkspace(window, binding);
    this.assertPackChatMigrationComplete(window, binding.workspaceId);
    const draft = z.string().max(16_384).parse(draftValue);
    const state = await this.mutatePackChat(window, binding.workspaceId, (current) => ({
      ...current,
      draft,
    }));
    this.assertPackChatWorkspaceCurrent(window, workspace, binding);
    return state;
  }

  async updatePackChatFromCanvas(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackChatStateV1> {
    const request = packChatCanvasEditRequestSchemaV1.parse(requestValue);
    let workspace = this.requirePackChatWorkspace(window, request.binding);
    this.assertPackChatMigrationComplete(window, request.binding.workspaceId);
    const active = this.activePackChatRequests.get(window);
    if (active) {
      active.controller.abort();
      if (active.completion) await active.completion;
      workspace = this.requirePackChatWorkspace(window, request.binding);
    }
    this.clearPendingPackChatReview(window);

    const changeSetId = `change-${randomUUID()}`;
    const requestId = `canvas-${randomUUID()}`;
    const changeSet = workspace.kind === "icons"
      ? {
          changeSetId,
          requestId,
          binding: request.binding,
          summary: request.summary,
          change: packIconChatChangeSchemaV2.parse(request.change),
          changeHash: packChatChangeHash(request.change),
          status: "proposed" as const,
        }
      : {
          changeSetId,
          requestId,
          binding: request.binding,
          summary: request.summary,
          change: packChatWorkspaceChangeSchemaV1.parse(request.change),
          changeHash: packChatChangeHash(request.change),
          status: "proposed" as const,
        };
    await this.mutatePackChat(window, request.binding.workspaceId, (current) => ({
      ...current,
      changeSets: [
        ...current.changeSets.map((item) => item.status === "proposed" ? { ...item, status: "stale" as const } : item),
        changeSet,
      ].slice(-50),
    }));
    return this.acceptPackChatChangeSet(window, {
      binding: request.binding,
      changeSetId,
    });
  }

  async preparePackChat(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackChatReviewV1> {
    const request = packChatPrepareRequestSchemaV1.parse(requestValue);
    const workspace = this.requirePackChatWorkspace(window, request.binding);
    this.assertPackChatMigrationComplete(window, request.binding.workspaceId);
    if (!this.options.isCopilotReady()) throw new Error("Connect Copilot to continue setup.");
    const generateResponse = workspace.kind === "icons"
      ? this.options.model.generateIconPackChatResponse
      : this.options.model.generatePackChatResponse;
    if (!this.options.model.isModelAvailable(request.modelId) || !generateResponse) {
      throw new Error("Select a current available model before sending Pack Chat.");
    }
    await this.mutatePackChat(window, request.binding.workspaceId, (current) => ({
      ...current,
      draft: request.message,
    }));
    const state = await this.options.store.loadChat(
      request.binding.workspaceId,
      this.packChatKind(workspace),
    );
    let contextSummary: string;
    let prompt: string;
    let attachments: import("../shared/resources.js").ResourceBlob[] = [];
    let evidence = new Map<string, PreparedPackEvidenceV1>();
    let reviewEvidence: PackChatReviewV1["evidence"] = [];
    if (workspace.kind === "icons") {
      const snapshot = this.requireIconPackChatSnapshot(window, workspace, request.binding);
      const sourceIds = new Set(snapshot.brief.sourceIds);
      const acceptedChanges = state.changeSets.filter(
        (item): item is PackIconChatChangeSetV2 => item.status === "accepted" && "change" in item,
      );
      const latestSourceLabel = [...acceptedChanges].reverse()
        .find((item) => item.change.kind === "set-source-label");
      const latestRights = snapshot.assets.filter((asset) => asset.selected).flatMap((asset) => {
        const change = [...acceptedChanges].reverse().find((item) =>
          item.change.kind === "review-rights" && item.change.assetId === asset.assetId);
        return change ? [change] : [];
      });
      contextSummary = [
        "icon collection brief",
        `${snapshot.assets.filter((asset) => asset.selected).length} selected icon details`,
        ...(snapshot.candidate ? ["current package candidate"] : []),
        "no original icon bytes",
      ].join(", ");
      prompt = JSON.stringify({
        brief: snapshot.brief,
        selectedIcons: snapshot.assets.filter((asset) => asset.selected).map((asset) => ({
          assetId: asset.assetId,
          name: asset.name,
          mime: asset.mime,
          safety: asset.safety.status,
        })),
        sources: snapshot.sources.filter((source) => sourceIds.has(source.sourceId)),
        references: snapshot.references.filter((reference) => sourceIds.has(reference.referenceId)),
        candidate: snapshot.candidate?.output ?? null,
        canvasChanges: [latestSourceLabel, ...latestRights].filter(
          (item): item is PackIconChatChangeSetV2 => item !== undefined,
        ).map(({ summary, change }) => ({ summary, change })),
        history: state.messages.filter((message) => message.status === "complete").slice(-40)
          .map(({ role, text }) => ({ role, text })),
        message: request.message,
      });
    } else {
      const snapshot = workspace.workspace.service.currentSnapshot();
      const allowedEvidence = snapshot.selectedEvidence.filter((receipt) =>
        receipt.review === "reviewed" &&
        receipt.rights.status === "reviewed" &&
        receipt.supplyPurposes.includes("model-context") &&
        receipt.provenance?.kind !== "synthetic-browser-fixture");
      const sendReview: PackSendReviewV1 = {
        schemaVersion: 1,
        binding: request.binding,
        briefHash: packBriefHash(snapshot.brief),
        evidence: allowedEvidence.map((receipt) => ({
          evidenceId: receipt.evidenceId,
          sha256: receipt.sha256,
          purpose: "model-context",
        })),
        modelId: request.modelId,
      };
      const context = await readSelectedPackEvidence(
        sendReview,
        request.binding,
        snapshot.selectedEvidence,
        workspace.workspace.evidenceStore,
      );
      const hasCandidate = Boolean(snapshot.candidate);
      const savedReferences = await this.options.store.listReferences(snapshot.workspaceId);
      const selectedReferences = savedReferences.filter((reference) =>
        snapshot.brief.sourceIds.includes(reference.referenceId));
      const acceptedChanges = state.changeSets.filter(
        (item): item is PackChatWorkspaceChangeSetV1 => item.status === "accepted" && "change" in item,
      );
      const currentCanvasChanges = (["capture-setup", "capture-rights"] as const).flatMap((kind) => {
        const change = [...acceptedChanges].reverse().find((item) => item.change.kind === kind);
        return change ? [{ summary: change.summary, change: change.change }] : [];
      });
      contextSummary = [
        "Pack brief",
        ...(hasCandidate ? ["current candidate"] : []),
        ...(context.selected.length ? [`${context.selected.length} selected evidence ${context.selected.length === 1 ? "item" : "items"}`] : []),
      ].join(", ");
      prompt = JSON.stringify({
        brief: snapshot.brief,
        references: selectedReferences,
        candidate: snapshot.candidate?.output ?? null,
        canvasChanges: currentCanvasChanges,
        history: state.messages.filter((message) => message.status === "complete").slice(-40)
          .map(({ role, text }) => ({ role, text })),
        selectedEvidence: context.textEvidence,
        imageEvidenceIds: context.selected.filter((receipt) =>
          receipt.representation === "screenshot" || receipt.representation === "icon")
          .map((receipt) => receipt.evidenceId),
        message: request.message,
      });
      attachments = context.attachments;
      evidence = context.evidence;
      reviewEvidence = context.selected.map((receipt) => ({
        evidenceId: receipt.evidenceId,
        sha256: receipt.sha256,
      }));
    }
    const review = packChatReviewSchemaV1.parse({
      schemaVersion: 1,
      reviewId: `request-${randomUUID()}`,
      binding: request.binding,
      message: request.message,
      modelId: request.modelId,
      contextSummary,
      evidence: reviewEvidence,
      prompt,
    });
    this.assertPackChatWorkspaceCurrent(window, workspace, request.binding);
    this.clearPendingPackChatReview(window);
    this.pendingPackChatReviews.set(window, {
      workspace,
      review,
      stateRevision: state.revision,
      attachments,
      evidence,
    });
    return review;
  }

  async sendPackChat(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackChatStateV1> {
    const request = packChatSendRequestSchemaV1.parse(requestValue);
    const workspace = this.requirePackChatWorkspace(window, request.binding);
    this.assertPackChatMigrationComplete(window, request.binding.workspaceId);
    const pending = this.pendingPackChatReviews.get(window);
    if (!pending || !this.samePackChatWorkspace(pending.workspace, workspace) ||
        pending.review.reviewId !== request.reviewId ||
        !samePackChatBinding(pending.review.binding, request.binding)) {
      throw new Error("Review the current Pack Chat message before sending.");
    }
    if (this.activePackChatRequests.has(window)) throw new Error("A Pack Chat request is already running.");
    const saved = await this.options.store.loadChat(
      request.binding.workspaceId,
      this.packChatKind(workspace),
    );
    if (saved.revision !== pending.stateRevision || saved.draft !== pending.review.message) {
      throw new Error("The Pack Chat task changed. Review it again before sending.");
    }
    const active: ActivePackChatRequest = {
      ...pending,
      controller: new AbortController(),
      completion: null,
    };
    this.pendingPackChatReviews.delete(window);
    this.activePackChatRequests.set(window, active);
    try {
      await this.mutatePackChat(window, request.binding.workspaceId, (current) => ({
        ...current,
        messages: [...current.messages, {
          messageId: `message-${randomUUID()}`,
          requestId: pending.review.reviewId,
          role: "user" as const,
          text: pending.review.message,
          status: "sending" as const,
          createdAt: new Date().toISOString(),
        }].slice(-200),
      }));
    } catch (error) {
      this.activePackChatRequests.delete(window);
      this.clearPreparedPackChat(active);
      throw error;
    }
    active.completion = this.runPackChatRequest(window, active);
    return active.completion;
  }

  async stopPackChat(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackChatStateV1> {
    const request = packChatStopRequestSchemaV1.parse(requestValue);
    const active = this.activePackChatRequests.get(window);
    if (!active || active.review.reviewId !== request.requestId ||
        !samePackChatBinding(active.review.binding, request.binding)) {
      throw new Error("The Pack Chat request changed before it could stop.");
    }
    active.controller.abort();
    if (active.completion) await active.completion;
    return this.options.store.loadChat(
      request.binding.workspaceId,
      this.packChatKind(active.workspace),
    );
  }

  async cancelIconPackChatForClose(window: ReferenceBrowserWindow, bindingValue: unknown): Promise<void> {
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    const iconWorkspace = this.options.getIconCollections?.();
    const snapshot = iconWorkspace?.currentSnapshot(window);
    if (!snapshot || !samePackChatBinding(binding, iconWorkspaceBinding(snapshot))) return;
    const pending = this.pendingPackChatReviews.get(window);
    if (pending && samePackChatBinding(pending.review.binding, binding)) {
      this.clearPendingPackChatReview(window);
    }
    const active = this.activePackChatRequests.get(window);
    if (!active || !samePackChatBinding(active.review.binding, binding)) return;
    active.controller.abort();
    if (active.completion) await active.completion;
  }

  async acceptPackChatChangeSet(
    window: ReferenceBrowserWindow,
    requestValue: unknown,
  ): Promise<PackChatStateV1> {
    const request = packChatChangeSetRequestSchemaV1.parse(requestValue);
    const workspace = this.requirePackChatWorkspace(window, request.binding);
    this.assertPackChatMigrationComplete(window, request.binding.workspaceId);
    const state = await this.options.store.loadChat(
      request.binding.workspaceId,
      this.packChatKind(workspace),
    );
    const changeSet = state.changeSets.find((item) => item.changeSetId === request.changeSetId);
    if (!changeSet || changeSet.status !== "proposed") throw new Error("The Pack change set is no longer available.");
    const stale = !samePackChatBinding(changeSet.binding, request.binding) ||
      ("brief" in changeSet && changeSet.briefHash !== packBriefHash(changeSet.brief)) ||
      ("change" in changeSet && changeSet.changeHash !== packChatChangeHash(changeSet.change));
    if (stale) {
      return this.mutatePackChat(window, request.binding.workspaceId, (current) => ({
        ...current,
        changeSets: current.changeSets.map((item) =>
          item.changeSetId === changeSet.changeSetId ? { ...item, status: "stale" } : item),
      }));
    }
    if (workspace.kind === "icons") {
      if (!("change" in changeSet)) throw new Error("The icon Pack response is invalid.");
      const snapshot = this.requireIconPackChatSnapshot(window, workspace, request.binding);
      if (changeSet.change.kind === "select-icons") {
        const available = new Set(snapshot.assets.map((asset) => asset.assetId));
        if (changeSet.change.assetIds.some((assetId) => !available.has(assetId))) {
          throw new Error("The icon selection proposal refers to an asset outside this collection.");
        }
        await workspace.service.selectAssets(window, {
          binding: request.binding,
          assetIds: changeSet.change.assetIds,
        });
      } else if (changeSet.change.kind === "replace-source") {
        const change = changeSet.change;
        const target = snapshot.assets.find((asset) => asset.assetId === change.assetId);
        if (!target?.selected) throw new Error("Select the source icon before replacing it.");
        const previousAssets = new Set(snapshot.assets.map((asset) => asset.assetId));
        const withOriginals = await workspace.service.addFiles(window, {
          binding: request.binding,
          sourceLabel: change.sourceLabel,
        });
        const replacementIds = withOriginals.assets
          .filter((asset) => !previousAssets.has(asset.assetId))
          .map((asset) => asset.assetId);
        if (!replacementIds.length) return state;
        const assetIds = withOriginals.assets
          .filter((asset) => asset.selected && asset.assetId !== target.assetId)
          .map((asset) => asset.assetId);
        await workspace.service.selectAssets(window, {
          binding: iconWorkspaceBinding(withOriginals),
          assetIds,
        });
      } else if (changeSet.change.kind === "review-rights") {
        const change = changeSet.change;
        if (!snapshot.assets.some((asset) => asset.assetId === change.assetId && asset.selected)) {
          throw new Error("Select the source icon before accepting its rights details.");
        }
      }
      this.assertIconPackChatOwnerCurrent(window, workspace, request.binding.workspaceId);
    } else if ("brief" in changeSet) {
      const snapshot = workspace.workspace.service.currentSnapshot();
      if (JSON.stringify(changeSet.brief.sourceIds) !== JSON.stringify(snapshot.brief.sourceIds)) {
        throw new Error("Use Pack Chat to add or remove a reference.");
      }
      workspace.workspace.service.updateBrief(changeSet.brief, request.binding);
      if (window.isDestroyed() || this.openWorkspaces.get(window) !== workspace.workspace) {
        throw new Error("The Pack workspace owner changed.");
      }
    } else if ("change" in changeSet) {
      if (changeSet.change.kind === "add-reference") {
        const owner = this.options.browserOwners.getBinding(window);
        if (!owner || owner.workspaceId !== request.binding.workspaceId ||
            owner.revision !== request.binding.expectedWorkspaceRevision) {
          throw new Error("The Pack workspace owner changed.");
        }
        await this.saveReference(window, changeSet.change.url, owner);
      } else if (changeSet.change.kind === "remove-reference") {
        const referenceId = changeSet.change.referenceId;
        const snapshot = workspace.workspace.service.currentSnapshot();
        if (!snapshot.brief.sourceIds.includes(referenceId)) {
          throw new Error("The Pack reference is no longer in scope.");
        }
        workspace.workspace.service.updateBrief({
          ...snapshot.brief,
          sourceIds: snapshot.brief.sourceIds.filter((id) => id !== referenceId),
        }, request.binding);
        const updated = workspace.workspace.service.currentSnapshot();
        await workspace.workspace.service.saveBrief(
          workspaceBinding(updated),
          () => {
            if (window.isDestroyed() || this.openWorkspaces.get(window) !== workspace.workspace) {
              throw new Error("The Pack workspace owner changed.");
            }
          },
        );
      } else if (changeSet.change.kind === "capture-setup") {
        const change = changeSet.change;
        const snapshot = workspace.workspace.service.currentSnapshot();
        const references = await this.options.store.listReferences(snapshot.workspaceId);
        if (!snapshot.brief.sourceIds.includes(change.referenceId) ||
            !references.some((reference) => reference.referenceId === change.referenceId)) {
          throw new Error("The capture setup reference is outside the current Pack brief.");
        }
        if (!snapshot.brief.surfaces.some((surface) => surface.surfaceId === change.surfaceId)) {
          throw new Error("The capture setup surface is outside the current Pack brief.");
        }
        if (!snapshot.brief.requestedCompatibility.renderProfiles.some(
          (profile) => profile.profileId === change.profileId,
        )) {
          throw new Error("The capture setup profile is outside the current Pack compatibility.");
        }
        this.assertPackChatWorkspaceCurrent(window, workspace, request.binding);
      }
    } else {
      if (!("candidate" in changeSet) ||
          changeSet.candidateHash !== computePackCandidateHash(changeSet.candidate, sha256)) {
        return this.mutatePackChat(window, request.binding.workspaceId, (current) => ({
          ...current,
          changeSets: current.changeSets.map((item) =>
            item.changeSetId === changeSet.changeSetId ? { ...item, status: "stale" } : item),
        }));
      }
      const snapshot = workspace.workspace.service.currentSnapshot();
      const candidate = validatePackCandidateOutput(changeSet.candidate, candidateSelection(snapshot));
      if (JSON.stringify(candidate.identity.product) !== JSON.stringify(snapshot.brief.product) ||
          JSON.stringify(candidate.compatibility) !== JSON.stringify(snapshot.brief.requestedCompatibility)) {
        throw new Error("The Pack change set does not match the current product brief.");
      }
      workspace.workspace.service.replaceCandidate(candidate, request.binding);
      if (window.isDestroyed() || this.openWorkspaces.get(window) !== workspace.workspace) {
        throw new Error("The Pack workspace owner changed.");
      }
    }
    return this.mutatePackChat(window, request.binding.workspaceId, (current) => ({
      ...current,
      changeSets: current.changeSets.map((item) =>
        item.changeSetId === changeSet.changeSetId ? { ...item, status: "accepted" } : item),
    }));
  }

  async rejectPackChatChangeSet(
    window: ReferenceBrowserWindow,
    requestValue: unknown,
  ): Promise<PackChatStateV1> {
    const request = packChatChangeSetRequestSchemaV1.parse(requestValue);
    const workspace = this.requirePackChatWorkspace(window, request.binding);
    this.assertPackChatMigrationComplete(window, request.binding.workspaceId);
    const state = await this.options.store.loadChat(
      request.binding.workspaceId,
      this.packChatKind(workspace),
    );
    if (!state.changeSets.some((item) => item.changeSetId === request.changeSetId)) {
      throw new Error("The Pack change set is no longer available.");
    }
    return this.mutatePackChat(window, request.binding.workspaceId, (current) => ({
      ...current,
      changeSets: current.changeSets.map((item) =>
        item.changeSetId === request.changeSetId && item.status === "proposed"
          ? { ...item, status: "rejected" }
          : item),
    }));
  }

  private async runPackChatRequest(
    window: ReferenceBrowserWindow,
    active: ActivePackChatRequest,
  ): Promise<PackChatStateV1> {
    const { workspace, review } = active;
    try {
      this.assertPackChatWorkspaceCurrent(window, workspace, review.binding);
      const model = workspace.kind === "icons"
        ? this.options.model.generateIconPackChatResponse
        : this.options.model.generatePackChatResponse;
      if (!model || !this.options.model.isModelAvailable(review.modelId)) {
        throw new Error("The selected Copilot model is no longer available.");
      }

      const raw = workspace.kind === "icons"
        ? await this.options.model.generateIconPackChatResponse!(
          review.prompt,
          review.modelId,
          active.controller.signal,
        )
        : await this.options.model.generatePackChatResponse!(
          review.prompt,
          review.modelId,
          active.attachments,
          active.controller.signal,
        );
      if (active.controller.signal.aborted) throw new Error("Pack Chat request stopped.");
      this.assertPackChatWorkspaceCurrent(window, workspace, review.binding);
      let changeSet: PackChatStateV1["changeSets"][number] | null = null;
      let responseMessage: string;
      let a2uiSurface: PackChatMessageV1["a2uiSurface"];
      let a2uiUnavailable = false;
      if (workspace.kind === "icons") {
        const response = packIconChatResponseSchemaV2.parse(raw);
        responseMessage = response.message;
        const snapshot = this.requireIconPackChatSnapshot(window, workspace, review.binding);
        if (response.changeSet) {
          const change = response.changeSet.change;
          if (change.kind === "select-icons") {
            const available = new Set(snapshot.assets.map((asset) => asset.assetId));
            if (change.assetIds.some((assetId) => !available.has(assetId))) {
              throw new Error("The icon selection proposal refers to an asset outside this collection.");
            }
          } else if (change.kind === "replace-source" && !snapshot.assets.some((asset) =>
            asset.assetId === change.assetId && asset.selected)) {
            throw new Error("The source replacement proposal refers to an unselected icon.");
          } else if (change.kind === "review-rights" && !snapshot.assets.some((asset) =>
            asset.assetId === change.assetId && asset.selected)) {
            throw new Error("The rights proposal refers to an unselected icon.");
          }
          changeSet = {
            changeSetId: `change-${randomUUID()}`,
            requestId: review.reviewId,
            binding: review.binding,
            summary: response.changeSet.summary,
            change,
            changeHash: packChatChangeHash(change),
            status: "proposed",
          };
        }
        ({ surface: a2uiSurface, unavailable: a2uiUnavailable } =
          this.packChatA2UISurface(response.a2uiMessages, review));
      } else {
        const response = packChatResponseSchemaV1.parse(raw);
        responseMessage = response.message;
        const explicitReferences = this.extractPackIntakeReferences(review.message);
        if (explicitReferences.length) {
          const url = explicitReferences[0]!;
          const current = workspace.workspace.service.currentSnapshot();
          const existing = (await this.options.store.listReferences(current.workspaceId))
            .find((reference) => current.brief.sourceIds.includes(reference.referenceId) && reference.url === url);
          if (!existing) {
            const change: PackChatWorkspaceChangeV1 = { kind: "add-reference", url };
            const parsed = packChatWorkspaceChangeSchemaV1.parse(change);
            changeSet = {
              changeSetId: `change-${randomUUID()}`,
              requestId: review.reviewId,
              binding: review.binding,
              summary: "Add this reference to the Pack scope.",
              change: parsed,
              changeHash: packChatChangeHash(parsed),
              status: "proposed",
            };
          } else {
            responseMessage = "This URL is already a Pack reference.";
          }
        } else if (response.changeSet) {
          const snapshot = workspace.workspace.service.currentSnapshot();
          if ("candidate" in response.changeSet) {
            const candidate = validatePackCandidateOutput(response.changeSet.candidate, candidateSelection(snapshot));
            if (JSON.stringify(candidate.identity.product) !== JSON.stringify(snapshot.brief.product) ||
                JSON.stringify(candidate.compatibility) !== JSON.stringify(snapshot.brief.requestedCompatibility)) {
              throw new Error("The Pack response does not match the current product brief.");
            }
            changeSet = {
              changeSetId: `change-${randomUUID()}`,
              requestId: review.reviewId,
              binding: review.binding,
              summary: response.changeSet.summary,
              candidate,
              candidateHash: computePackCandidateHash(candidate, sha256),
              status: "proposed",
            };
          } else if ("brief" in response.changeSet) {
            const brief = packBriefSchemaV1.parse(response.changeSet.brief);
            changeSet = {
              changeSetId: `change-${randomUUID()}`,
              requestId: review.reviewId,
              binding: review.binding,
              summary: response.changeSet.summary,
              brief,
              briefHash: packBriefHash(brief),
              status: "proposed",
            };
          } else if ("change" in response.changeSet) {
            const change = packChatWorkspaceChangeSchemaV1.parse(response.changeSet.change);
            if (change.kind === "add-reference") {
              throw new Error("Pack Chat captures reference URLs from your exact message.");
            }
            if (change.kind === "remove-reference" &&
                !snapshot.brief.sourceIds.includes(change.referenceId)) {
              throw new Error("The Pack response refers to a reference outside the current scope.");
            }
            changeSet = {
              changeSetId: `change-${randomUUID()}`,
              requestId: review.reviewId,
              binding: review.binding,
              summary: response.changeSet.summary,
              change,
              changeHash: packChatChangeHash(change),
              status: "proposed",
            };
          }
        }
        ({ surface: a2uiSurface, unavailable: a2uiUnavailable } =
          this.packChatA2UISurface(response.a2uiMessages, review));
      }
      const committed = await this.mutatePackChat(window, review.binding.workspaceId, (state) => {
        this.assertPackChatWorkspaceCurrent(window, workspace, review.binding);
        return {
          ...state,
          draft: "",
          messages: [
            ...state.messages.map((message) => message.requestId === review.reviewId
              ? { ...message, status: "complete" as const }
              : message),
            {
              messageId: `message-${randomUUID()}`,
              requestId: review.reviewId,
              role: "assistant" as const,
              text: responseMessage,
              status: "complete" as const,
              createdAt: new Date().toISOString(),
              ...(a2uiSurface ? { a2uiSurface } : {}),
              ...(a2uiUnavailable ? { a2uiUnavailable: true } : {}),
            },
          ].slice(-200),
          changeSets: changeSet
            ? [...state.changeSets, changeSet].slice(-50)
            : state.changeSets,
        };
      });
      return committed;
    } catch (error) {
      const stopped = active.controller.signal.aborted;
      const message = stopped ? "Pack Chat request stopped."
        : error instanceof Error ? error.message : "Pack Chat request failed.";
      return this.mutatePackChat(window, review.binding.workspaceId, (state) => ({
        ...state,
        draft: review.message,
        messages: [
          ...state.messages.map((entry) => entry.requestId === review.reviewId && entry.role === "user"
            ? { ...entry, status: stopped ? "stopped" as const : "failed" as const }
            : entry),
          {
            messageId: `message-${randomUUID()}`,
            requestId: review.reviewId,
            role: "assistant" as const,
            text: message,
            status: stopped ? "stopped" as const : "failed" as const,
            createdAt: new Date().toISOString(),
          },
        ].slice(-200),
      }));
    } finally {
      if (this.activePackChatRequests.get(window) === active) this.activePackChatRequests.delete(window);
      this.clearPreparedPackChat(active);
    }
  }

  private packChatA2UISurface(
    messages: string[] | undefined,
    review: PackChatReviewV1,
  ): { surface?: PackChatMessageV1["a2uiSurface"]; unavailable: boolean } {
    if (!messages?.length) return { unavailable: false };
    try {
      const batch = messages.map((message) => JSON.parse(message) as unknown);
      const validated = validateA2UIBatch(
        batch,
        review.reviewId,
        String(review.binding.expectedWorkspaceRevision),
      );
      if (!validated.surface) return { unavailable: false };
      return {
        surface: {
          requestId: review.reviewId,
          binding: review.binding,
          sequence: validated.surface.sequence,
          surfaceId: validated.surface.surfaceId,
          root: "root",
          components: validated.surface.components,
        },
        unavailable: false,
      };
    } catch {
      return { unavailable: true };
    }
  }

  private requirePackChatWorkspace(
    window: ReferenceBrowserWindow,
    binding: PackWorkspaceBindingV1,
  ): PackChatWorkspace {
    const iconService = this.options.getIconCollections?.() ?? null;
    const iconSnapshot = iconService?.currentSnapshot(window);
    if (iconSnapshot && iconService) {
      if (iconSnapshot.workspaceId !== binding.workspaceId ||
          !sameBinding(binding, iconWorkspaceBinding(iconSnapshot))) {
        throw new Error("The Pack Chat request is stale.");
      }
      return { kind: "icons", service: iconService };
    }
    const workspace = this.requireWorkspace(window);
    if (!sameBinding(binding, workspaceBinding(workspace.service.currentSnapshot()))) {
      throw new Error("The Pack Chat request is stale.");
    }
    return { kind: "component", workspace };
  }

  private assertPackChatMigrationComplete(
    window: ReferenceBrowserWindow,
    workspaceId: string,
  ): void {
    const pending = this.pendingPackIntakeWorkspaces.get(window);
    if (pending?.snapshot.workspaceId === workspaceId) {
      throw new Error("Pack Chat is locked until intake history is saved.");
    }
  }

  private packChatKind(workspace: PackChatWorkspace): "components" | "icons" {
    return workspace.kind === "icons" ? "icons" : "components";
  }

  private packChatKindForWindow(
    window: ReferenceBrowserWindow,
    workspaceId: string,
  ): "components" | "icons" {
    return this.options.getIconCollections?.()?.currentSnapshot(window)?.workspaceId === workspaceId
      ? "icons"
      : "components";
  }

  private assertPackChatWorkspaceCurrent(
    window: ReferenceBrowserWindow,
    workspace: PackChatWorkspace,
    binding: PackWorkspaceBindingV1,
  ): void {
    if (window.isDestroyed()) throw new Error("The Pack Chat request is stale.");
    const current = this.requirePackChatWorkspace(window, binding);
    if (current.kind !== workspace.kind ||
        (current.kind === "component" && workspace.kind === "component" &&
          current.workspace !== workspace.workspace) ||
        (current.kind === "icons" && workspace.kind === "icons" &&
          current.service !== workspace.service)) {
      throw new Error("The Pack Chat request is stale.");
    }
  }

  private samePackChatWorkspace(left: PackChatWorkspace, right: PackChatWorkspace): boolean {
    return left.kind === right.kind &&
      (left.kind === "component" && right.kind === "component"
        ? left.workspace === right.workspace
        : left.kind === "icons" && right.kind === "icons" && left.service === right.service);
  }

  private requireIconPackChatSnapshot(
    window: ReferenceBrowserWindow,
    workspace: Extract<PackChatWorkspace, { kind: "icons" }>,
    binding: PackWorkspaceBindingV1,
  ): PackIconCollectionWorkspaceSnapshotV2 {
    this.assertPackChatWorkspaceCurrent(window, workspace, binding);
    const snapshot = workspace.service.currentSnapshot(window);
    if (!snapshot) throw new Error("The icon Pack workspace changed.");
    return snapshot;
  }

  private assertIconPackChatOwnerCurrent(
    window: ReferenceBrowserWindow,
    workspace: Extract<PackChatWorkspace, { kind: "icons" }>,
    workspaceId: string,
  ): void {
    if (window.isDestroyed() || this.options.getIconCollections?.() !== workspace.service ||
        workspace.service.currentSnapshot(window)?.workspaceId !== workspaceId) {
      throw new Error("The icon Pack workspace owner changed.");
    }
  }

  private async mutatePackChat(
    window: ReferenceBrowserWindow,
    workspaceId: string,
    update: (state: PackChatStateV1) => PackChatStateV1,
  ): Promise<PackChatStateV1> {
    const previous = this.packChatMutations.get(window) ?? Promise.resolve();
    let result: PackChatStateV1 | undefined;
    const operation = previous.then(async () => {
      const kind = this.packChatKindForWindow(window, workspaceId);
      const state = await this.options.store.loadChat(workspaceId, kind);
      const updated = packChatStateSchemaV1.parse(update(structuredClone(state)));
      result = await this.options.store.saveChat({
        ...updated,
        revision: state.revision + 1,
      }, state.revision, kind);
    });
    this.packChatMutations.set(window, operation.then(() => undefined, () => undefined));
    await operation;
    if (!result) throw new Error("Pack Chat could not be saved.");
    return result;
  }

  private clearPendingPackChatReview(window: ReferenceBrowserWindow): void {
    const pending = this.pendingPackChatReviews.get(window);
    if (pending) this.clearPreparedPackChat(pending);
    this.pendingPackChatReviews.delete(window);
  }

  private clearPreparedPackChat(pending: PendingPackChatReview): void {
    for (const item of pending.evidence.values()) {
      item.bytes.fill(0);
      item.licenseBytes?.fill(0);
    }
    pending.attachments.splice(0);
  }

  listEvidence(window: ReferenceBrowserWindow): PackEvidenceReviewItemV1[] {
    const workspace = this.requireWorkspace(window);
    const snapshot = workspace.service.currentSnapshot();
    return workspace.evidenceStore.reviewItems(snapshot.selectedEvidence.map((receipt) => receipt.evidenceId));
  }

  selectEvidence(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
    evidenceIdsValue: unknown,
  ): PackWorkspaceSnapshotV1 {
    const workspace = this.requireWorkspace(window);
    const selection = packEvidenceSelectionSchemaV1.parse({ binding: bindingValue, evidenceIds: evidenceIdsValue });
    const available = new Map(workspace.evidenceStore.reviewItems()
      .map((item) => [item.receipt.evidenceId, item.receipt]));
    const receipts = selection.evidenceIds.map((id) => {
      const receipt = available.get(id);
      if (!receipt) throw new Error("A selected Pack evidence receipt is not available.");
      return receipt;
    });
    return workspace.service.selectEvidence(receipts, selection.binding);
  }

  async captureBrowserEvidence(window: ReferenceBrowserWindow, requestValue: unknown): Promise<PackBrowserCapturePreviewV1> {
    const request = packBrowserCaptureRequestSchemaV1.parse(requestValue);
    const workspace = this.requireWorkspace(window);
    const snapshot = workspace.service.currentSnapshot();
    if (!sameBinding(request.binding, workspaceBinding(snapshot))) {
      throw new Error("The Pack workspace changed before browser capture.");
    }
    if (!snapshot.brief.sourceIds.includes(request.referenceId) ||
        !snapshot.brief.surfaces.some((surface) => surface.surfaceId === request.surfaceId)) {
      throw new Error("Choose a saved reference and intended surface before capture.");
    }
    const renderProfile = snapshot.brief.requestedCompatibility.renderProfiles
      .find((profile) => profile.profileId === request.profileId);
    if (!renderProfile) throw new Error("Choose a declared render profile before capture.");
    const owner = this.requireBrowserOwner(window, snapshot.workspaceId, snapshot.revision);
    if (!this.options.captureBrowser) {
      throw new Error("The Pack browser capture source is unavailable.");
    }

    const captured = await this.options.captureBrowser(window, request.browserId);
    try {
      if (!captured.origin) throw new Error("The Pack browser capture has no source.");
      const current = this.requireWorkspace(window);
      const currentSnapshot = current.service.currentSnapshot();
      const currentOwner = this.requireBrowserOwner(window, currentSnapshot.workspaceId, currentSnapshot.revision);
      const savedReferenceUrl = await this.options.store.resolveReference(snapshot.workspaceId, request.referenceId);
      const validOrigin = captured.origin.kind === "synthetic-fixture"
        ? captured.origin.fixtureId === "synthetic-reference"
        : captured.origin.kind === "public-web" && isAllowedPublicReferenceUrl(captured.origin.url);
      if (current !== workspace || !sameBinding(request.binding, workspaceBinding(currentSnapshot)) ||
          currentOwner.ownerGeneration !== owner.ownerGeneration ||
          captured.ownerGeneration !== owner.ownerGeneration ||
          captured.browserId !== request.browserId ||
          !savedReferenceUrl ||
          (captured.origin.kind === "public-web" &&
            new URL(captured.origin.url).href !== new URL(savedReferenceUrl).href) ||
          !validOrigin ||
          !Number.isSafeInteger(captured.pixelWidth) || !Number.isSafeInteger(captured.pixelHeight) ||
          !(captured.png instanceof Uint8Array) || captured.png.byteLength === 0 ||
          captured.png.byteLength > 8 * 1024 * 1024 || sha256(captured.png) !== captured.sha256) {
        throw new Error("The Pack browser capture changed or is not from an allowed source.");
      }
      const provenance = {
        kind: captured.origin.kind === "synthetic-fixture"
          ? "synthetic-browser-fixture"
          : "public-web",
        workspaceId: snapshot.workspaceId,
        workspaceRevision: snapshot.revision,
        workspaceGeneration: owner.ownerGeneration,
        browserId: captured.browserId,
        browserOwnerGeneration: captured.ownerGeneration,
        navigationGeneration: captured.navigationGeneration,
        captureContext: {
          referenceId: request.referenceId,
          surfaceId: request.surfaceId,
          profileId: request.profileId,
          stateDescription: request.stateDescription,
        },
        ...(captured.origin.kind === "synthetic-fixture"
          ? { fixtureId: captured.origin.fixtureId }
          : { url: captured.origin.url }),
      };
      const capture = packBrowserCapturePreviewSchemaV1.parse({
        schemaVersion: 1,
        binding: request.binding,
        captureId: `capture-${randomUUID()}`,
        referenceId: request.referenceId,
        surfaceId: request.surfaceId,
        profileId: request.profileId,
        stateDescription: request.stateDescription,
        sha256: captured.sha256,
        capturedAt: captured.capturedAt,
        width: captured.pixelWidth,
        height: captured.pixelHeight,
        provenance,
        bytes: new Uint8Array(captured.png),
      });
      let pending = this.pendingBrowserCaptures.get(window);
      if (!pending) {
        pending = new Map();
        this.pendingBrowserCaptures.set(window, pending);
      }
      const pendingBytes = [...pending.values()]
        .reduce((total, entry) => total + entry.capture.bytes.byteLength, 0);
      if (pending.size >= 128 || pendingBytes + capture.bytes.byteLength > maxPendingBrowserCaptureBytes) {
        capture.bytes.fill(0);
        throw new Error("The Pack workspace has too much unreviewed browser capture data.");
      }
      pending.set(capture.captureId, { binding: request.binding, capture });
      return { ...capture, bytes: new Uint8Array(capture.bytes) };
    } finally {
      captured.png.fill(0);
    }
  }

  discardBrowserCapture(window: ReferenceBrowserWindow, requestValue: unknown): boolean {
    const request = packBrowserCaptureDiscardSchemaV1.parse(requestValue);
    const workspace = this.requireWorkspace(window);
    const snapshot = workspace.service.currentSnapshot();
    if (!sameBinding(request.binding, workspaceBinding(snapshot))) {
      throw new Error("The Pack workspace changed before capture discard.");
    }
    const owner = this.requireBrowserOwner(window, snapshot.workspaceId, snapshot.revision);
    const pending = this.pendingBrowserCaptures.get(window);
    const entry = pending?.get(request.captureId);
    if (!entry) return false;
    if (!sameBinding(entry.binding, request.binding) ||
        entry.capture.provenance.workspaceGeneration !== owner.ownerGeneration) {
      throw new Error("The browser capture changed before it was discarded.");
    }
    entry.capture.bytes.fill(0);
    pending!.delete(request.captureId);
    if (pending!.size === 0) this.pendingBrowserCaptures.delete(window);
    return true;
  }

  reviewBrowserEvidenceRights(window: ReferenceBrowserWindow, reviewValue: unknown): PackEvidenceReviewItemV1 {
    const review = packBrowserEvidenceRightsReviewSchemaV1.parse(reviewValue);
    const workspace = this.requireWorkspace(window);
    const snapshot = workspace.service.currentSnapshot();
    if (!sameBinding(review.binding, workspaceBinding(snapshot))) {
      throw new Error("The Pack workspace changed before rights review.");
    }
    const owner = this.requireBrowserOwner(window, snapshot.workspaceId, snapshot.revision);
    const pending = this.pendingBrowserCaptures.get(window)?.get(review.captureId);
    if (!pending || !sameBinding(pending.binding, review.binding) ||
        pending.capture.sha256 !== review.sha256 ||
        pending.capture.provenance.workspaceGeneration !== owner.ownerGeneration) {
      throw new Error("The browser capture changed before its rights review.");
    }

    const evidenceId = `evidence-${randomUUID()}`;
    const provenance = pending.capture.provenance;
    const evidenceBytes = review.redactedBytes ?? pending.capture.bytes;
    if (review.redaction === "reviewed") {
      assertCapturePng(
        evidenceBytes,
        pending.capture.width,
        pending.capture.height,
        this.options.decodeImage,
      );
    }
    const receipt = packEvidenceReceiptSchemaV1.parse({
      schemaVersion: 1,
      evidenceId,
      sourceId: pending.capture.referenceId,
      assetId: null,
      representation: "screenshot",
      filePath: `references/${evidenceId}.png`,
      byteCount: evidenceBytes.byteLength,
      sha256: sha256(evidenceBytes),
      sourceRevision: 0,
      captureRevision: pending.capture.provenance.navigationGeneration,
      locator: provenance.kind === "public-web"
        ? { kind: "public-url", value: provenance.url }
        : { kind: "opaque", value: `synthetic-fixture:${provenance.fixtureId}` },
      capturedAt: pending.capture.capturedAt,
      productBuild: "Product build not recorded.",
      renderProfile: workspace.service.currentSnapshot().brief.requestedCompatibility.renderProfiles
        .find((profile) => profile.profileId === pending.capture.profileId) ?? null,
      redaction: review.redaction,
      review: "reviewed",
      rights: {
        status: "reviewed",
        licensePath: `licenses/${evidenceId}.txt`,
        restrictions: review.rights.restrictions,
        attribution: review.rights.attribution,
        sourceRevisionHash: null,
      },
      supplyPurposes: provenance.kind === "public-web" && review.rights.allowModelContext
        ? ["local-review", "model-context"]
        : ["local-review"],
      provenance: pending.capture.provenance,
    });
    const licenseBytes = new TextEncoder().encode(review.rights.licenseText);
    let registered = false;
    try {
      workspace.evidenceStore.register(receipt, {
        bytes: new Uint8Array(evidenceBytes),
        mimeType: "image/png",
        licenseBytes,
      });
      registered = true;
    } finally {
      licenseBytes.fill(0);
      review.redactedBytes?.fill(0);
    }
    if (registered) {
      pending.capture.bytes.fill(0);
      this.pendingBrowserCaptures.get(window)?.delete(review.captureId);
    }
    return workspace.evidenceStore.reviewItems(snapshot.selectedEvidence.map((item) => item.evidenceId))
      .find((item) => item.receipt.evidenceId === evidenceId)!;
  }

  async getSendDisclosure(
    window: ReferenceBrowserWindow,
    modelId: string,
  ): Promise<PackSendDisclosureV1> {
    modelId = packIdSchema.parse(modelId);
    const workspace = this.requireWorkspace(window);
    const snapshot = workspace.service.currentSnapshot();
    const binding = workspaceBinding(snapshot);
    const briefHash = packBriefHash(snapshot.brief);
    const receipts = snapshot.selectedEvidence;
    const review = {
      schemaVersion: 1 as const,
      binding,
      briefHash,
      evidence: receipts.map((receipt) => ({
        evidenceId: receipt.evidenceId,
        sha256: receipt.sha256,
        purpose: "model-context" as const,
      })),
      modelId,
    };
    const evidenceReview = workspace.evidenceStore.reviewItems(receipts.map((receipt) => receipt.evidenceId));
    const blockers = evidenceReview.flatMap((item) =>
      item.selected ? item.blockers.map((message) => `${item.receipt.evidenceId}: ${message}`) : []);
    if (receipts.length === 0) blockers.push("Select at least one reviewed reference before Send.");
    if (!this.options.model.isModelAvailable(modelId)) blockers.push("Select a current available model before Send.");

    let prompt = "";
    let prepared = new Map<string, PreparedPackEvidenceV1>();
    if (blockers.length === 0) {
      try {
        const context = await preparePackCreatorModelContext(
          snapshot.brief,
          review,
          binding,
          receipts,
          workspace.evidenceStore,
        );
        prompt = context.prompt;
        prepared = context.evidence;
      } catch {
        blockers.push("The selected reference bytes changed or are no longer available.");
      }
    }
    this.assertDisclosureCurrent(window, workspace, binding);

    const evidence: PackEvidenceDisclosureV1[] = [];
    for (const receipt of receipts) {
      let preparedEvidence = prepared.get(receipt.evidenceId);
      if (!preparedEvidence) {
        try {
          const content = await workspace.evidenceStore.read(receipt);
          preparedEvidence = { receipt, ...content };
        } catch {
          blockers.push(`${receipt.evidenceId}: The reference bytes are not available for review.`);
          continue;
        }
      }
      this.assertDisclosureCurrent(window, workspace, binding);
      const reviewItem = evidenceReview.find((item) => item.receipt.evidenceId === receipt.evidenceId);
      evidence.push({
        evidenceId: receipt.evidenceId,
        representation: receipt.representation,
        includedForSend: false,
        sentAs: "not-sent",
        attachmentName: null,
        modelEligible: reviewItem?.modelEligible ?? false,
        blockers: reviewItem?.blockers ?? ["The reference is not available for review."],
        mimeType: preparedEvidence.mimeType,
        byteCount: preparedEvidence.bytes.byteLength,
        sha256: receipt.sha256,
        contentBase64: Buffer.from(preparedEvidence.bytes).toString("base64"),
        suitability: reviewItem?.suitability ?? { establishes: [], limitations: [] },
      });
    }
    this.assertDisclosureCurrent(window, workspace, binding);
    const canSend = blockers.length === 0 && prompt.length > 0;
    for (const item of evidence) {
      item.includedForSend = canSend;
      if (!canSend) continue;
      if (item.representation === "screenshot" || item.representation === "icon") {
        item.sentAs = "attachment";
        item.attachmentName = `evidence-${item.evidenceId}`;
      } else {
        item.sentAs = "user-message";
      }
    }
    const disclosure = packSendDisclosureSchemaV1.parse({
      schemaVersion: 1,
      binding,
      briefHash,
      modelId,
      selectedEvidenceIds: receipts.map((receipt) => receipt.evidenceId),
      instructions: packCreatorInstructions,
      responseSchema: packCandidateOutputJsonSchemaV1,
      prompt,
      evidence,
      approval: review,
      canSend,
      blockers,
    });
    return disclosure;
  }

  getLibraryAcceptanceData(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
  ): PackLibraryAcceptancePreviewV1 {
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    return this.requireWorkspace(window).service.libraryAcceptanceData(binding);
  }

  async acceptLibrary(
    window: ReferenceBrowserWindow,
    bindingValue: unknown,
    packageContentHash: string,
  ) {
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    return this.requireWorkspace(window).service.acceptLibrary(binding, packageContentHash);
  }

  cancelBuild(window: ReferenceBrowserWindow, bindingValue: unknown): void {
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    this.requireWorkspace(window).service.cancelBuildForBinding(binding);
  }

  async command(window: ReferenceBrowserWindow, commandValue: unknown): Promise<PackWorkspaceSnapshotV1> {
    const workspace = this.requireWorkspace(window);
    const snapshot = workspace.service.currentSnapshot();
    const command = validatePackCreatorCommand(
      commandValue,
      workspaceBinding(snapshot),
      candidateSelection(snapshot),
    ) as PackCreatorCommandV1;
    let result: PackWorkspaceSnapshotV1;
    switch (command.kind) {
      case "update-brief":
        result = workspace.service.updateBrief(command.brief, command.binding);
        break;
      case "replace-source":
        result = workspace.service.replaceCandidate(command.candidate, command.binding);
        break;
      case "review-send":
        workspace.service.start({ binding: command.binding, review: command.review });
        result = workspace.service.currentSnapshot();
        break;
      case "review-pack-rights":
        result = workspace.service.reviewPackRights(command.review, command.binding);
        break;
      case "validate-candidate":
        result = await workspace.service.validateCandidate(command.binding);
        break;
      case "cancel":
        if (!command.binding.requestId || !workspace.service.cancel(command.binding.requestId)) {
          throw new Error("The Pack request changed before cancellation.");
        }
        result = workspace.service.currentSnapshot();
        break;
      case "save-draft":
        await workspace.service.saveDraft(command.binding, () =>
          this.assertSaveOwnerCurrent(window, workspace, command.binding));
        result = workspace.service.currentSnapshot();
        break;
      case "build":
        result = await workspace.service.build(command.binding);
        break;
      case "open-preview":
        result = await workspace.service.requestPreview(command.binding, command.componentId, command.profileId);
        break;
      case "close-preview":
        result = await workspace.service.closePreview(command.binding);
        break;
      case "accept-library":
        await workspace.service.acceptLibrary(command.binding, command.packageContentHash);
        result = workspace.service.currentSnapshot();
        break;
      default:
        throw new Error("This Pack creator command is not supported.");
    }
    if (this.openWorkspaces.get(window) !== workspace) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.requireWorkspace(window);
    return result;
  }

  isPreviewCurrent(binding: PackPreviewBindingV1): boolean {
    const owner = this.workspacesById.get(binding.workspaceId);
    return !!owner && !owner.window.isDestroyed() &&
      owner.workspace.service.isCurrentPreviewBinding(binding);
  }

  handlePreviewEvent(event: PackPreviewEventV1): void {
    const owner = this.workspacesById.get(event.binding.workspaceId);
    if (!owner || owner.window.isDestroyed()) return;
    owner.workspace.service.handlePreviewEvent(event);
  }

  handleIconCollectionSnapshot(
    window: ReferenceBrowserWindow,
    snapshot: PackIconCollectionWorkspaceSnapshotV2,
  ): void {
    const directory = this.options.iconWorkspaceOwnerDirectory;
    if (directory !== undefined) {
      this.options.browserOwners.bind(
        window,
        snapshot.workspaceId,
        snapshot.revision,
        typeof directory === "function" ? directory(snapshot.workspaceId) : directory,
      );
    }
    const active = this.activePackChatRequests.get(window);
    if (active?.workspace.kind === "icons" &&
        active.review.binding.workspaceId === snapshot.workspaceId &&
        active.review.binding.expectedWorkspaceRevision !== snapshot.revision) {
      active.controller.abort();
    }
  }

  releaseIconCollectionOwner(window: ReferenceBrowserWindow, bindingValue: unknown): void {
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    const owner = this.options.browserOwners.getBinding(window);
    if (owner?.workspaceId === binding.workspaceId &&
        owner.revision === binding.expectedWorkspaceRevision) {
      this.options.browserOwners.clear(window);
    }
  }

  handlePreviewClosed(
    binding: PackPreviewBindingV1,
    reason: "stale" | "timeout" | "crash" | "policy" | "closed",
  ): void {
    const owner = this.workspacesById.get(binding.workspaceId);
    if (!owner || owner.window.isDestroyed()) return;
    owner.workspace.service.handlePreviewClosed(binding, reason);
  }

  close(window: ReferenceBrowserWindow, expectedOwner?: PackWorkspaceOwner | null): boolean {
    const owner = this.options.browserOwners.getBinding(window);
    if (expectedOwner === null && (owner || this.openWorkspaces.has(window))) return false;
    if (expectedOwner && (!owner ||
        owner.workspaceId !== expectedOwner.workspaceId ||
        owner.revision !== expectedOwner.revision ||
        owner.ownerGeneration !== expectedOwner.ownerGeneration)) return false;
    const workspace = this.openWorkspaces.get(window);
    if (expectedOwner && owner !== workspace?.owner) return false;
    this.activePackChatRequests.get(window)?.controller.abort();
    this.clearPendingPackChatReview(window);
    this.pendingOpens.get(window)?.unsubscribe();
    this.pendingOpens.delete(window);
    this.clearPendingBrowserCaptures(window);
    if (!workspace) {
      if (!expectedOwner) this.options.browserOwners.clear(window);
      return !expectedOwner;
    }
    workspace.unsubscribe();
    this.openWorkspaces.delete(window);
    this.workspacesById.delete(workspace.service.currentSnapshot().workspaceId);
    this.options.browserOwners.clear(window);
    const request = workspace.service.currentSnapshot().request;
    if (request?.status === "generating") workspace.service.cancel(request.requestId);
    workspace.service.cancelBuild();
    workspace.service.cancelLibraryAcceptance();
    void workspace.service.closePreviewForWorkspace().catch(() => {
      console.error("Pack preview cleanup could not be confirmed.");
    });
    workspace.evidenceStore.clear();
    return true;
  }

  private attach(
    window: ReferenceBrowserWindow,
    snapshot: PackWorkspaceSnapshotV1,
    draftPackage: PackDraftPackageV1 | null,
    evidenceStore: PackCreatorEvidenceStore,
    publishInitial = true,
  ): PackWorkspaceSnapshotV1 {
    if (this.workspacesById.has(snapshot.workspaceId)) {
      throw new Error("The Pack workspace is already open.");
    }
    const service = new PackCreatorService(snapshot, {
      model: this.options.model,
      evidenceReader: evidenceStore,
      store: this.options.store,
      ...(this.options.builder ? { builder: this.options.builder } : {}),
      ...(this.options.acceptanceChecks ? { acceptanceChecks: this.options.acceptanceChecks } : {}),
      ...(this.options.library ? { library: this.options.library } : {}),
      ...(this.options.previewHost ? { previewHost: this.options.previewHost } : {}),
    }, draftPackage);
    const unsubscribeSnapshot = service.onSnapshot((next) => {
      const activeChat = this.activePackChatRequests.get(window);
      if (activeChat?.workspace.kind === "component" &&
          activeChat.workspace.workspace.service === service &&
          activeChat.review.binding.expectedWorkspaceRevision !== next.revision) {
        activeChat.controller.abort();
      }
      const active = this.creationTasks.get(window);
      if (active && active.workspace.service === service &&
          next.creationTask?.taskId === active.taskId && next.creationTask.status === "running" &&
          next.creationTask.stage === "previewing" &&
          ["ready", "blocked", "failed", "closed"].includes(next.preview.status)) {
        this.updatePreviewTask(window, active, next);
      }
      this.publish(window, next, service);
    });
    const close = () => this.close(window);
    const navigation = (_event: Electron.Event, _url: string, inPlace: boolean, mainFrame: boolean) => {
      if (mainFrame && !inPlace) close();
    };
    const contents = window.webContents;
    const unsubscribeOwner = this.options.browserOwners.onChanged((changedWindow) => {
      const workspace = this.openWorkspaces.get(window);
      if (changedWindow !== window || !workspace || workspace.service !== service) return;
      const owner = this.options.browserOwners.getBinding(window);
      const current = service.currentSnapshot();
      if (!owner || owner.workspaceId !== current.workspaceId || owner.revision !== current.revision ||
          (!workspace.bindingOwner && owner !== workspace.owner)) {
        this.close(window);
      }
    });
    window.once("closed", close);
    contents.on("destroyed", close);
    contents.on("render-process-gone", close);
    contents.on("did-start-navigation", navigation);
    const unsubscribe = () => {
      unsubscribeSnapshot();
      unsubscribeOwner();
      window.removeListener("closed", close);
      contents.removeListener("destroyed", close);
      contents.removeListener("render-process-gone", close);
      contents.removeListener("did-start-navigation", navigation);
    };
    const workspace: OpenPackWorkspace = {
      service, evidenceStore, unsubscribe, owner: undefined, bindingOwner: false,
    };
    this.openWorkspaces.set(window, workspace);
    this.workspacesById.set(snapshot.workspaceId, { window, workspace });
    const current = service.currentSnapshot();
    if (publishInitial) {
      try {
        this.publish(window, current, service);
      } catch (error) {
        if (this.openWorkspaces.get(window) === workspace) this.close(window);
        throw error;
      }
    }
    return current;
  }

  private requireWorkspace(window: ReferenceBrowserWindow): OpenPackWorkspace {
    if (window.isDestroyed()) throw new Error("A destroyed window cannot use a Pack workspace.");
    const workspace = this.openWorkspaces.get(window);
    if (!workspace) throw new Error("Open a Pack workspace before using this operation.");
    const owner = this.options.browserOwners.getBinding(window);
    const snapshot = workspace.service.currentSnapshot();
    if (!owner || owner !== workspace.owner ||
        owner.workspaceId !== snapshot.workspaceId || owner.revision !== snapshot.revision) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.options.browserOwners.assertCurrent(owner);
    return workspace;
  }

  private assertSaveOwnerCurrent(
    window: ReferenceBrowserWindow,
    workspace: OpenPackWorkspace,
    binding: PackWorkspaceBindingV1,
  ): void {
    const owner = this.options.browserOwners.getBinding(window);
    if (this.openWorkspaces.get(window) !== workspace || !owner || owner !== workspace.owner ||
        owner.workspaceId !== binding.workspaceId ||
        owner.revision !== binding.expectedWorkspaceRevision) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.options.browserOwners.assertCurrent(owner);
  }

  private assertDisclosureCurrent(
    window: ReferenceBrowserWindow,
    workspace: OpenPackWorkspace,
    binding: PackWorkspaceBindingV1,
  ): void {
    const current = this.requireWorkspace(window);
    if (current !== workspace || !sameBinding(workspaceBinding(current.service.currentSnapshot()), binding)) {
      throw new Error("The Pack workspace changed before Send review completed.");
    }
  }

  private publish(
    window: ReferenceBrowserWindow,
    snapshot: PackWorkspaceSnapshotV1,
    service: PackCreatorService,
  ): void {
    if (window.isDestroyed()) return;
    const workspace = this.openWorkspaces.get(window);
    if (!workspace || workspace.service !== service) throw new Error("The Pack workspace owner changed.");
    const assertPublicationCurrent = () => {
      const current = service.currentSnapshot();
      if (this.openWorkspaces.get(window) !== workspace ||
          current.workspaceId !== snapshot.workspaceId || current.revision !== snapshot.revision) {
        throw new Error("The Pack workspace owner changed.");
      }
    };
    assertPublicationCurrent();
    const pending = this.pendingBrowserCaptures.get(window);
    if (pending) {
      for (const [captureId, entry] of pending) {
        if (entry.binding.workspaceId !== snapshot.workspaceId ||
            entry.binding.expectedWorkspaceRevision !== snapshot.revision) {
          entry.capture.bytes.fill(0);
          pending.delete(captureId);
        }
      }
      if (pending.size === 0) this.pendingBrowserCaptures.delete(window);
    }
    const previous = this.options.browserOwners.getBinding(window);
    assertPublicationCurrent();
    if (workspace.owner && previous !== workspace.owner) throw new Error("The Pack workspace owner changed.");
    if (previous) this.options.browserOwners.assertCurrent(previous);
    const directory = typeof this.options.workspaceOwnerDirectory === "function"
      ? this.options.workspaceOwnerDirectory(snapshot.workspaceId)
      : this.options.workspaceOwnerDirectory;
    assertPublicationCurrent();
    workspace.bindingOwner = true;
    try {
      const owner = this.options.browserOwners.bind(window, snapshot.workspaceId, snapshot.revision, directory);
      assertPublicationCurrent();
      const boundOwner = this.options.browserOwners.getBinding(window);
      assertPublicationCurrent();
      if (boundOwner !== owner) {
        if (this.openWorkspaces.get(window) === workspace) this.close(window);
        throw new Error("The Pack workspace owner changed.");
      }
      workspace.owner = owner;
    } finally {
      workspace.bindingOwner = false;
    }
    this.options.onSnapshot(window, snapshot);
    assertPublicationCurrent();
  }

  private requireBrowserOwner(
    window: ReferenceBrowserWindow,
    workspaceId: string,
    revision: number,
  ): Extract<ReturnType<PackCreatorBrowserOwnerRegistry["getBinding"]>, { kind: "pack-workspace" }> {
    const owner = this.options.browserOwners.getBinding(window);
    if (!owner || owner.kind !== "pack-workspace" ||
        owner.workspaceId !== workspaceId || owner.revision !== revision) {
      throw new Error("The Pack browser is not owned by the current workspace revision.");
    }
    return owner;
  }

  private clearPendingBrowserCaptures(window: ReferenceBrowserWindow): void {
    const pending = this.pendingBrowserCaptures.get(window);
    if (!pending) return;
    for (const entry of pending.values()) entry.capture.bytes.fill(0);
    this.pendingBrowserCaptures.delete(window);
  }

  private assertNoOpenWorkspace(window: ReferenceBrowserWindow): void {
    if (window.isDestroyed()) throw new Error("A destroyed window cannot open a Pack workspace.");
    if (this.openWorkspaces.has(window)) {
      throw new Error("Close the current Pack workspace before opening another.");
    }
    if (this.pendingOpens.has(window)) {
      throw new Error("Wait for the current Pack workspace load to finish.");
    }
  }

  private reserveOpen(window: ReferenceBrowserWindow): { unsubscribe(): void } {
    this.assertNoOpenWorkspace(window);
    const close = () => this.close(window);
    const navigation = (_event: Electron.Event, _url: string, inPlace: boolean, mainFrame: boolean) => {
      if (mainFrame && !inPlace) close();
    };
    const contents = window.webContents;
    window.once("closed", close);
    contents.on("destroyed", close);
    contents.on("render-process-gone", close);
    contents.on("did-start-navigation", navigation);
    const operation = {
      unsubscribe: () => {
        window.removeListener("closed", close);
        contents.removeListener("destroyed", close);
        contents.removeListener("render-process-gone", close);
        contents.removeListener("did-start-navigation", navigation);
      }
    };
    this.pendingOpens.set(window, operation);
    return operation;
  }

  private assertCurrentOpen(window: ReferenceBrowserWindow, operation: object): void {
    if (window.isDestroyed()) throw new Error("A destroyed window cannot open a Pack workspace.");
    if (this.pendingOpens.get(window) !== operation) {
      throw new Error("The Pack workspace load was cancelled.");
    }
  }
}
