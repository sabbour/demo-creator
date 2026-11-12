import { createHash, randomUUID } from "node:crypto";
import {
  packBriefSchemaV1,
  packWorkspaceBindingSchemaV1,
  type PackCreatorCommandV1,
  type PackWorkspaceBindingV1,
  type PackWorkspaceSnapshotV1,
} from "../shared/pack-creator.js";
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
  packBrowserEvidenceRightsReviewSchemaV1,
  acceptedPackBrowserItemSchemaV1,
  packSendDisclosureSchemaV1,
  packEvidenceSelectionSchemaV1,
  type PackEvidenceDisclosureV1,
  type PackEvidenceReviewItemV1,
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
  validatePackWorkspaceSnapshot,
  type PackCandidateSelectionV1,
  type PackSha256V1,
} from "../shared/pack-validation.js";
import {
  packCreatorInstructions,
} from "../shared/pack-creator-prompt.js";
import {
  packBriefHash,
  preparePackCreatorModelContext,
  type PreparedPackEvidenceV1,
} from "./pack-creator-tools.js";
import {
  PackCreatorService,
  type PackCreatorModel,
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

interface OpenPackWorkspace {
  service: PackCreatorService;
  evidenceStore: PackCreatorEvidenceStore;
  unsubscribe: () => void;
  owner: PackBrowserOwnerBinding | undefined;
  bindingOwner: boolean;
}

const sha256: PackSha256V1 = (bytes) =>
  createHash("sha256").update(bytes).digest("hex");
const maxPendingBrowserCaptureBytes = 32 * 1024 * 1024;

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

export interface PackCreatorWorkspaceOptions {
  store: PackStore;
  model: PackCreatorModel;
  createEvidenceStore(window: ReferenceBrowserWindow): PackCreatorEvidenceStore;
  browserOwners: PackCreatorBrowserOwnerRegistry;
  workspaceOwnerDirectory: string | ((workspaceId: string) => string);
  captureBrowser?(window: ReferenceBrowserWindow, browserId: string): Promise<ReferenceBrowserCapture>;
  builder?: Pick<PackBuildService, "build">;
  library?: Pick<PackLibraryStore, "accept" | "listRecords" | "load">;
  previewHost?: Pick<PackPreviewHost, "open" | "closeBinding">;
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

  constructor(private readonly options: PackCreatorWorkspaceOptions) {}

  create(window: ReferenceBrowserWindow, briefValue: unknown): PackWorkspaceSnapshotV1 {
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
    }, sha256);
    const evidenceStore = this.options.createEvidenceStore(window);
    try {
      return this.attach(window, snapshot, null, evidenceStore);
    } catch (error) {
      evidenceStore.clear();
      throw error;
    }
  }

  async createSaved(window: ReferenceBrowserWindow, briefValue: unknown): Promise<PackWorkspaceSnapshotV1> {
    const snapshot = this.create(window, briefValue);
    const workspace = this.openWorkspaces.get(window);
    if (!workspace) throw new Error("The Pack workspace owner changed.");
    const binding = workspaceBinding(snapshot);
    try {
      await workspace.service.saveBrief(binding, () =>
        this.assertSaveOwnerCurrent(window, workspace, binding));
      this.publish(window, snapshot, workspace.service);
      return snapshot;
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
        return this.attach(window, loaded.snapshot, loaded.draftPackage, evidenceStore);
      } catch (error) {
        evidenceStore.clear();
        throw error;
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
    await this.options.store.saveReference(owner.workspaceId, referenceId, address);
    if (this.requireWorkspace(window) !== workspace) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.options.browserOwners.assertCurrent(owner);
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
    if (this.requireWorkspace(window) !== workspace) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.options.browserOwners.assertCurrent(owner);
    return references;
  }

  handlePreviewLease(
    binding: PackPreviewBindingV1,
    mode: "sandboxed" | "non-sandboxed",
    preferenceRevision: number,
  ): void {
    const workspace = this.workspacesById.get(binding.workspaceId)?.workspace;
    workspace?.service.handlePreviewLease(binding, mode, preferenceRevision);
  }

  listWorkspaces(): Promise<PackWorkspaceListItemV1[]> {
    return this.options.store.listWorkspaces();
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

  async saveBrief(window: ReferenceBrowserWindow, bindingValue: unknown): Promise<void> {
    const workspace = this.requireWorkspace(window);
    const binding = packWorkspaceBindingSchemaV1.parse(bindingValue);
    const assertOwnerCurrent = () => this.assertSaveOwnerCurrent(window, workspace, binding);
    await workspace.service.saveBrief(binding, assertOwnerCurrent);
    assertOwnerCurrent();
    if (this.requireWorkspace(window) !== workspace) {
      throw new Error("The Pack workspace owner changed.");
    }
    this.publish(window, workspace.service.currentSnapshot(), workspace.service);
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
      const validOrigin = captured.origin.kind === "synthetic-fixture"
        ? captured.origin.fixtureId === "synthetic-reference"
        : captured.origin.kind === "public-web" && isAllowedPublicReferenceUrl(captured.origin.url);
      if (current !== workspace || !sameBinding(request.binding, workspaceBinding(currentSnapshot)) ||
          currentOwner.ownerGeneration !== owner.ownerGeneration ||
          captured.ownerGeneration !== owner.ownerGeneration ||
          captured.browserId !== request.browserId ||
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
        ...(captured.origin.kind === "synthetic-fixture"
          ? { fixtureId: captured.origin.fixtureId }
          : { url: captured.origin.url }),
      };
      const capture = packBrowserCapturePreviewSchemaV1.parse({
        schemaVersion: 1,
        binding: request.binding,
        captureId: `capture-${randomUUID()}`,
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
    const receipt = packEvidenceReceiptSchemaV1.parse({
      schemaVersion: 1,
      evidenceId,
      sourceId: provenance.kind === "public-web" ? "public-web" : provenance.fixtureId,
      assetId: null,
      representation: "screenshot",
      filePath: `references/${evidenceId}.png`,
      byteCount: pending.capture.bytes.byteLength,
      sha256: pending.capture.sha256,
      sourceRevision: 0,
      captureRevision: pending.capture.provenance.navigationGeneration,
      locator: provenance.kind === "public-web"
        ? { kind: "public-url", value: provenance.url }
        : { kind: "opaque", value: `synthetic-fixture:${provenance.fixtureId}` },
      capturedAt: pending.capture.capturedAt,
      productBuild: provenance.kind === "public-web"
        ? "Web reference capture"
        : "Synthetic fixture; not a product build.",
      renderProfile: null,
      redaction: "not-required",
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
    try {
      workspace.evidenceStore.register(receipt, {
        bytes: new Uint8Array(pending.capture.bytes),
        mimeType: "image/png",
        licenseBytes,
      });
    } finally {
      licenseBytes.fill(0);
    }
    pending.capture.bytes.fill(0);
    this.pendingBrowserCaptures.get(window)?.delete(review.captureId);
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
    void workspace.service.closePreviewForWorkspace();
    workspace.evidenceStore.clear();
    return true;
  }

  private attach(
    window: ReferenceBrowserWindow,
    snapshot: PackWorkspaceSnapshotV1,
    draftPackage: PackDraftPackageV1 | null,
    evidenceStore: PackCreatorEvidenceStore,
  ): PackWorkspaceSnapshotV1 {
    if (this.workspacesById.has(snapshot.workspaceId)) {
      throw new Error("The Pack workspace is already open.");
    }
    const service = new PackCreatorService(snapshot, {
      model: this.options.model,
      evidenceReader: evidenceStore,
      store: this.options.store,
      ...(this.options.builder ? { builder: this.options.builder } : {}),
      ...(this.options.library ? { library: this.options.library } : {}),
      ...(this.options.previewHost ? { previewHost: this.options.previewHost } : {}),
    }, draftPackage);
    const unsubscribeSnapshot = service.onSnapshot((next) => this.publish(window, next, service));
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
    try {
      this.publish(window, current, service);
    } catch (error) {
      if (this.openWorkspaces.get(window) === workspace) this.close(window);
      throw error;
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
