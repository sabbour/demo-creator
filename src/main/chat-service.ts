import { createHash, randomUUID } from "node:crypto";
import { validateA2UIBatch } from "./a2ui.js";
import {
  type ChatA2UIActionAuthorization,
  buildStoryDiff,
  type ChatApplyResult,
  type ChatBatchCandidate,
  type ChatBatchRequestPreview,
  type ChatBatchSendResult,
  type ChatCandidate,
  type ChatRequestPreview,
  type ChatReferenceContext,
  type ChatSendResult,
  type ChatUndoResult,
  validateChatBatchPrompt,
  validateChatBatchResult
} from "../shared/chat.js";
import type { DemoProject, Story } from "../shared/model.js";
import type { A2UIChatAction } from "../shared/a2ui.js";
import { generatedChatResponseSchema, validateStory } from "../shared/validation.js";
import {
  chatBatchInstructions,
  chatStoryInstructions,
  CopilotService,
  generatedChatBatchResponseSchema
} from "./copilot.js";
import { ExternalProjectEditError, ProjectStore } from "./project-store.js";

interface PreparedRequest extends ChatRequestPreview {
  sourceStory: Story;
}

interface PreparedBatchRequest extends ChatBatchRequestPreview {
  sourceFilePath: string;
  sourceReviewStates: Array<{ editionId: string; reviewState: "draft" | "reviewed" }>;
  referenceDigests: string[];
}

interface CandidateRecord extends ChatCandidate {
  beforeStory: Story;
  beforeReviewState: "draft" | "reviewed";
  diffDigest: string;
}

interface BatchCandidateTarget {
  editionId: string;
  beforeStory: Story;
  beforeReviewState: "draft" | "reviewed";
}

interface BatchCandidateRecord extends ChatBatchCandidate {
  projectFilePath: string;
  modelId: string;
  referenceIds: string[];
  referenceDigests: string[];
  resultDigest: string;
  diffDigest: string;
  before: BatchCandidateTarget[];
}

interface UndoRecord {
  undoId: string;
  projectId: string;
  editionId: string;
  savedVersion: string;
  beforeStory: Story;
  beforeReviewState: "draft" | "reviewed";
  appliedStory: Story;
}

interface BatchUndoRecord {
  undoId: string;
  projectId: string;
  projectFilePath: string;
  savedVersion: string;
  editions: Array<{
    editionId: string;
    beforeStory: Story;
    beforeReviewState: "draft" | "reviewed";
    appliedStory: Story;
  }>;
}

export class ChatService {
  private prepared: PreparedRequest | undefined;
  private preparedBatch: PreparedBatchRequest | undefined;
  private candidate: CandidateRecord | undefined;
  private batchCandidate: BatchCandidateRecord | undefined;
  private undo: UndoRecord | undefined;
  private batchUndo: BatchUndoRecord | undefined;
  private busy = false;
  private sendPreparing = false;
  private activeRequestId: string | undefined;
  private abandonedRequestId: string | undefined;
  private activeSendGeneration: number | undefined;
  private sendGeneration = 0;

  constructor(
    private readonly projectStore: ProjectStore,
    private readonly copilot: CopilotService
  ) {}

  get isBusy(): boolean {
    return this.busy || this.sendPreparing;
  }

  async prepareRequest(
    message: unknown,
    editionId: unknown,
    modelId: unknown,
    reasoningEffort?: unknown
  ): Promise<ChatRequestPreview> {
    if (this.busy) {
      throw new Error("Wait for the current chat request to finish.");
    }
    if (this.candidate || this.batchCandidate) {
      throw new Error("Discard the current change proposal before starting another request.");
    }
    if (typeof message !== "string" || message.trim().length === 0 || message.length > 12000) {
      throw new Error("Enter a chat message of 1 to 12,000 characters.");
    }
    if (typeof editionId !== "string" || editionId.trim().length === 0) {
      throw new Error("Choose an edition before you prepare a chat request.");
    }
    if (typeof modelId !== "string" || !this.copilot.isModelAvailable(modelId)) {
      throw new Error("Check Copilot and choose an available model before you prepare a chat request.");
    }
    if (reasoningEffort !== undefined &&
        (typeof reasoningEffort !== "string" ||
          !this.copilot.isReasoningEffortAvailable(modelId, reasoningEffort))) {
      throw new Error("Choose a reasoning effort reported for the selected model.");
    }

    const context = this.projectStore.getOpenProjectContext();
    await this.projectStore.assertCurrentVersion(context.version);
    const edition = context.project.editions.find((item) => item.id === editionId);
    if (!edition) {
      throw new Error("The selected edition no longer exists. Reload the project.");
    }
    const sourceStory = validateStory(edition.story);
    const prompt = JSON.stringify({ message, story: sourceStory });
    const contextWindowTokens = this.copilot.getModelChoice(modelId)?.maxContextWindowTokens;
    const prepared: PreparedRequest = {
      requestId: randomUUID(),
      consentId: randomUUID(),
      projectId: context.project.id,
      editionId,
      editionName: edition.name,
      projectVersion: context.version,
      modelId,
      prompt,
      instructions: chatStoryInstructions,
      responseSchema: generatedStorySchemaForPreview(),
      ...(typeof reasoningEffort === "string" ? { reasoningEffort } : {}),
      ...(typeof contextWindowTokens === "number" ? { contextWindowTokens } : {}),
      sourceStory
    };
    this.preparedBatch = undefined;
    this.prepared = prepared;
    return withoutSourceStory(prepared);
  }

  async prepareBatchRequest(
    message: unknown,
    editionIds: unknown,
    modelId: unknown,
    expectedProjectVersion: unknown,
    reasoningEffort?: unknown,
    references?: unknown
  ): Promise<ChatBatchRequestPreview> {
    if (this.busy) {
      throw new Error("Wait for the current chat request to finish.");
    }
    if (this.candidate || this.batchCandidate) {
      throw new Error("Discard the current change proposal before starting another request.");
    }
    if (typeof message !== "string" || message.trim().length === 0 || message.length > 12000) {
      throw new Error("Enter a chat message of 1 to 12,000 characters.");
    }
    if (!Array.isArray(editionIds) || editionIds.length < 1 ||
        editionIds.some((id) => typeof id !== "string" || id.trim().length === 0)) {
      throw new Error("Choose at least one edition by stable ID before you prepare a batch request.");
    }
    if (typeof modelId !== "string" || !this.copilot.isModelAvailable(modelId)) {
      throw new Error("Check Copilot and choose an available model before you prepare a chat request.");
    }
    if (typeof expectedProjectVersion !== "string" || !/^[a-f0-9]{64}$/.test(expectedProjectVersion)) {
      throw new Error("Refresh the target disclosure before preparing a batch request.");
    }
    if (reasoningEffort !== undefined &&
        (typeof reasoningEffort !== "string" ||
          !this.copilot.isReasoningEffortAvailable(modelId, reasoningEffort))) {
      throw new Error("Choose a reasoning effort reported for the selected model.");
    }

    const context = this.projectStore.getOpenProjectContext();
    if (context.version !== expectedProjectVersion) {
      throw new Error("The project changed after the target disclosure. Refresh it before sending.");
    }
    await this.projectStore.assertCurrentVersion(expectedProjectVersion);
    const editionsById = new Map(context.project.editions.map((edition) => [edition.id, edition]));
    const targets = (editionIds as string[]).map((editionId) => {
      const edition = editionsById.get(editionId);
      if (!edition) {
        throw new Error(`The target edition "${editionId}" no longer exists. Resolve the target again.`);
      }
      return {
        editionId,
        editionName: edition.name,
        story: validateStory(edition.story)
      };
    });
    const payload = validateChatBatchPrompt({
      message,
      editions: targets.map(({ editionId, story }) => ({ editionId, story })),
      ...(references === undefined ? {} : { references })
    });
    assertReferenceContextAvailable(context.project, payload.references ?? []);

    const contextWindowTokens = this.copilot.getModelChoice(modelId)?.maxContextWindowTokens;
    const prepared: PreparedBatchRequest = {
      requestId: randomUUID(),
      consentId: randomUUID(),
      projectId: context.project.id,
      sourceFilePath: context.filePath,
      projectVersion: context.version,
      modelId,
      message: payload.message,
      editions: targets.map((target) => structuredClone(target)),
      ...(payload.references ? { references: structuredClone(payload.references) } : {}),
      prompt: JSON.stringify(payload),
      instructions: chatBatchInstructions,
      responseSchema: generatedChatBatchResponseSchema.toJSONSchema() as Record<string, unknown>,
      ...(typeof reasoningEffort === "string" ? { reasoningEffort } : {}),
      ...(typeof contextWindowTokens === "number" ? { contextWindowTokens } : {}),
      sourceReviewStates: targets.map(({ editionId }) => ({
        editionId,
        reviewState: editionsById.get(editionId)!.reviewState
      })),
      referenceDigests: (payload.references ?? []).map((reference) => digest(reference))
    };
    this.prepared = undefined;
    this.preparedBatch = prepared;
    return withoutBatchConsent(prepared);
  }

  async sendMessage(
    message: unknown,
    editionId: unknown,
    modelId: unknown,
    reasoningEffort?: unknown
  ): Promise<ChatSendResult> {
    if (this.busy || this.sendPreparing) {
      throw new Error("Wait for the current chat request to finish.");
    }
    if (this.candidate || this.batchCandidate) {
      throw new Error("Discard the current change proposal before starting another request.");
    }
    const generation = ++this.sendGeneration;
    this.activeSendGeneration = generation;
    this.sendPreparing = true;
    try {
      const prepared = await this.prepareRequest(message, editionId, modelId, reasoningEffort);
      if (this.activeSendGeneration !== generation) {
        this.cancelPreparedRequest(prepared.consentId);
        throw new Error("The request was stopped before it was sent.");
      }
      this.sendPreparing = false;
      const candidate = await this.sendPreparedRequest(prepared.consentId);
      const { consentId: _consentId, ...details } = prepared;
      return { candidate, details };
    } finally {
      this.sendPreparing = false;
      if (this.activeSendGeneration === generation) {
        this.activeSendGeneration = undefined;
      }
    }
  }

  async sendBatchMessage(
    message: unknown,
    editionIds: unknown,
    modelId: unknown,
    expectedProjectVersion: unknown,
    reasoningEffort?: unknown,
    references?: unknown
  ): Promise<ChatBatchSendResult> {
    if (this.busy || this.sendPreparing) {
      throw new Error("Wait for the current chat request to finish.");
    }
    if (this.candidate || this.batchCandidate) {
      throw new Error("Discard the current change proposal before starting another request.");
    }
    const generation = ++this.sendGeneration;
    this.activeSendGeneration = generation;
    this.sendPreparing = true;
    try {
      const prepared = await this.prepareBatchRequest(
        message,
        editionIds,
        modelId,
        expectedProjectVersion,
        reasoningEffort,
        references
      );
      if (this.activeSendGeneration !== generation) {
        this.cancelPreparedBatchRequest(prepared.consentId);
        throw new Error("The request was stopped before it was sent.");
      }
      this.sendPreparing = false;
      const candidate = await this.sendPreparedBatchRequest(prepared.consentId);
      const { consentId: _consentId, ...details } = prepared;
      return { candidate, details };
    } finally {
      this.sendPreparing = false;
      if (this.activeSendGeneration === generation) {
        this.activeSendGeneration = undefined;
      }
    }
  }

  async sendPreparedBatchRequest(consentId: unknown): Promise<ChatBatchCandidate> {
    const request = this.preparedBatch;
    if (this.busy) {
      throw new Error("The chat request is already running.");
    }
    if (!request || consentId !== request.consentId) {
      throw new Error("This send approval is missing or no longer active. Review the request again.");
    }
    this.preparedBatch = undefined;
    this.busy = true;
    this.activeRequestId = request.requestId;
    try {
      const current = this.projectStore.getOpenProjectContext();
      await this.projectStore.assertCurrentVersion(request.projectVersion);
      assertBatchRequestCurrent(request, current, this.copilot.isModelAvailable(request.modelId));

      const generated = await this.copilot.generateChatBatch(
        request.prompt,
        request.modelId,
        request.reasoningEffort
      );
      const result = validateChatBatchResult(
        generated,
        request.editions.map(({ editionId }) => editionId)
      );
      if (this.abandonedRequestId === request.requestId) {
        throw new Error("The request was stopped. Data already sent cannot be recalled.");
      }
      await this.projectStore.assertCurrentVersion(request.projectVersion);
      const after = this.projectStore.getOpenProjectContext();
      assertBatchRequestCurrent(request, after, this.copilot.isModelAvailable(request.modelId));

      const sourceReviews = new Map(request.sourceReviewStates.map((entry) => [
        entry.editionId,
        entry.reviewState
      ]));
      const editions = result.editions.map(({ editionId, story }) => {
        const target = request.editions.find((item) => item.editionId === editionId);
        const source = after.project.editions.find((item) => item.id === editionId);
        if (!target || !source) {
          throw new Error(`The target edition "${editionId}" no longer exists.`);
        }
        return {
          editionId,
          editionName: target.editionName,
          story,
          diff: buildStoryDiff(target.story, story)
        };
      });
      if (!editions.some((edition) => edition.diff.length > 0)) {
        throw new Error("The batch proposal makes no story changes.");
      }
      const before = request.editions.map((target) => {
        const source = after.project.editions.find((item) => item.id === target.editionId);
        if (!source) {
          throw new Error(`The target edition "${target.editionId}" no longer exists.`);
        }
        return {
          editionId: target.editionId,
          beforeStory: structuredClone(target.story),
          beforeReviewState: sourceReviews.get(target.editionId) ?? source.reviewState
        };
      });
      const record: BatchCandidateRecord = {
        candidateId: randomUUID(),
        applyApprovalId: randomUUID(),
        requestId: request.requestId,
        projectId: request.projectId,
        projectVersion: request.projectVersion,
        editions,
        projectFilePath: request.sourceFilePath,
        modelId: request.modelId,
        referenceIds: (request.references ?? []).map(({ referenceId }) => referenceId),
        referenceDigests: [...request.referenceDigests],
        resultDigest: digest(result.editions),
        diffDigest: digest(editions.map(({ editionId, diff }) => ({ editionId, diff }))),
        before
      };
      this.batchCandidate = record;
      return publicBatchCandidate(record);
    } finally {
      if (this.activeRequestId === request.requestId) {
        this.activeRequestId = undefined;
      }
      if (this.abandonedRequestId === request.requestId) {
        this.abandonedRequestId = undefined;
      }
      this.busy = false;
    }
  }

  cancelPreparedBatchRequest(consentId: unknown): void {
    if (this.preparedBatch?.consentId === consentId) {
      this.preparedBatch = undefined;
    }
  }

  async sendPreparedRequest(consentId: unknown): Promise<ChatCandidate> {
    const request = this.prepared;
    if (this.busy) {
      throw new Error("The chat request is already running.");
    }
    if (!request || consentId !== request.consentId) {
      throw new Error("This send approval is missing or no longer active. Review the request again.");
    }
    this.prepared = undefined;
    this.busy = true;
    this.activeRequestId = request.requestId;
    try {
      const current = this.projectStore.getOpenProjectContext();
      await this.projectStore.assertCurrentVersion(request.projectVersion);
      if (
        current.project.id !== request.projectId ||
        current.version !== request.projectVersion ||
        !this.copilot.isModelAvailable(request.modelId)
      ) {
        throw new Error("The project, edition, model, or saved version changed. Review the request again.");
      }
      const edition = current.project.editions.find((item) => item.id === request.editionId);
      if (!edition || JSON.stringify(edition.story) !== JSON.stringify(request.sourceStory)) {
        throw new Error("The selected story changed. Prepare a new request and review its consent preview.");
      }

      const generated = await this.copilot.generateChat(
        request.prompt,
        request.modelId,
        request.reasoningEffort
      );
      const story = validateStory(generated.story);
      let a2uiUnavailable = false;
      let a2uiSurface: ChatCandidate["a2uiSurface"];
      try {
        const result = validateA2UIBatch(
          generated.a2uiMessages,
          request.requestId,
          request.projectVersion
        );
        a2uiSurface = result.surface;
      } catch {
        a2uiUnavailable = true;
      }
      if (this.abandonedRequestId === request.requestId) {
        throw new Error("The request was stopped. Data already sent cannot be recalled.");
      }
      await this.projectStore.assertCurrentVersion(request.projectVersion);
      const after = this.projectStore.getOpenProjectContext();
      if (
        after.project.id !== request.projectId ||
        after.version !== request.projectVersion
      ) {
        throw new Error("The project changed while the proposal was being generated. Reload and prepare a new request.");
      }
      const afterEdition = after.project.editions.find((item) => item.id === request.editionId);
      if (!afterEdition || JSON.stringify(afterEdition.story) !== JSON.stringify(request.sourceStory)) {
        throw new Error("The selected story changed while the proposal was being generated.");
      }

      const diff = buildStoryDiff(request.sourceStory, story);
      const candidateId = randomUUID();
      const applyApprovalId = randomUUID();
      const record: CandidateRecord = {
        candidateId,
        applyApprovalId,
        requestId: request.requestId,
        projectId: request.projectId,
        editionId: request.editionId,
        projectVersion: request.projectVersion,
        story,
        diff,
        ...(a2uiSurface ? { a2uiSurface } : {}),
        ...(a2uiUnavailable ? { a2uiUnavailable: true } : {}),
        beforeStory: structuredClone(request.sourceStory),
        beforeReviewState: afterEdition.reviewState,
        diffDigest: digest(diff)
      };
      this.candidate = record;
      return publicCandidate(record);
    } finally {
      if (this.activeRequestId === request.requestId) {
        this.activeRequestId = undefined;
      }
      if (this.abandonedRequestId === request.requestId) {
        this.abandonedRequestId = undefined;
      }
      this.busy = false;
    }
  }

  async cancelCurrentRequest(): Promise<void> {
    if (this.activeSendGeneration !== undefined) {
      this.activeSendGeneration = undefined;
      this.sendGeneration += 1;
    }
    if (!this.activeRequestId) {
      return;
    }
    this.abandonedRequestId = this.activeRequestId;
    await this.copilot.abortCurrentRequest();
  }

  async refreshCandidate(candidateId: unknown): Promise<ChatCandidate> {
    if (this.busy) {
      throw new Error("Wait for the current chat request or save to finish.");
    }
    const candidate = this.requireCandidate(candidateId);
    const current = this.projectStore.getOpenProjectContext();
    await this.projectStore.assertCurrentVersion(current.version);
    if (current.project.id !== candidate.projectId || current.version !== candidate.projectVersion) {
      this.candidate = undefined;
      throw new Error("This proposal is stale. Reload the project and prepare a new consented request.");
    }
    const edition = current.project.editions.find((item) => item.id === candidate.editionId);
    if (!edition || JSON.stringify(edition.story) !== JSON.stringify(candidate.beforeStory)) {
      this.candidate = undefined;
      throw new Error("The selected story changed. Prepare a new consented request.");
    }
    const diff = buildStoryDiff(candidate.beforeStory, candidate.story);
    if (digest(diff) !== candidate.diffDigest) {
      this.candidate = undefined;
      throw new Error("The displayed change proposal is invalid. Prepare a new consented request.");
    }
    candidate.applyApprovalId = randomUUID();
    return publicCandidate(candidate);
  }

  async refreshBatchCandidate(candidateId: unknown): Promise<ChatBatchCandidate> {
    if (this.busy) {
      throw new Error("Wait for the current chat request or save to finish.");
    }
    const candidate = this.requireBatchCandidate(candidateId);
    const current = this.projectStore.getOpenProjectContext();
    try {
      await this.projectStore.assertCurrentVersion(candidate.projectVersion);
    } catch (error) {
      this.batchCandidate = undefined;
      throw error;
    }
    if (
      current.filePath !== candidate.projectFilePath ||
      current.project.id !== candidate.projectId ||
      current.version !== candidate.projectVersion
    ) {
      this.batchCandidate = undefined;
      throw new Error("This batch proposal is stale. Reload the project and prepare a new request.");
    }
    const currentEditions = new Map(current.project.editions.map((edition) => [edition.id, edition]));
    for (const target of candidate.before) {
      const edition = currentEditions.get(target.editionId);
      if (
        !edition ||
        JSON.stringify(edition.story) !== JSON.stringify(target.beforeStory) ||
        edition.reviewState !== target.beforeReviewState
      ) {
        this.batchCandidate = undefined;
        throw new Error("A target edition changed. Prepare a new batch request.");
      }
    }
    const diffs = candidate.editions.map(({ editionId, diff }) => ({ editionId, diff }));
    const result = candidate.editions.map(({ editionId, story }) => ({ editionId, story }));
    if (
      digest(diffs) !== candidate.diffDigest ||
      digest(result) !== candidate.resultDigest ||
      candidate.editions.length !== candidate.before.length ||
      candidate.editions.some((edition, index) =>
        edition.editionId !== candidate.before[index]?.editionId ||
        digest(buildStoryDiff(candidate.before[index]!.beforeStory, edition.story)) !== digest(edition.diff)
      )
    ) {
      this.batchCandidate = undefined;
      throw new Error("The displayed batch proposal is invalid. Prepare a new consented request.");
    }
    candidate.applyApprovalId = randomUUID();
    return publicBatchCandidate(candidate);
  }

  async authorizeA2UIAction(
    requestId: unknown,
    projectVersion: unknown,
    action: unknown
  ): Promise<ChatA2UIActionAuthorization> {
    const candidate = this.candidate;
    if (
      this.busy ||
      !candidate?.a2uiSurface ||
      requestId !== candidate.requestId ||
      projectVersion !== candidate.projectVersion ||
      (action !== "reviewStory" && action !== "openCurrentEditor")
    ) {
      throw new Error("This interactive action is no longer available.");
    }

    const buttonExists = candidate.a2uiSurface.components.some((component) => {
      if (component.component !== "Button" || component.action.functionCall["@call"] !== action) {
        return false;
      }
      const label = candidate.a2uiSurface?.components.find((item) =>
        item.id === component.child && item.component === "Text"
      );
      return label?.component === "Text" &&
        label.text === (action === "reviewStory" ? "Review in editor" : "Open edition editor");
    });
    if (!buttonExists) {
      throw new Error("This interactive action is not part of the current proposal.");
    }

    const context = this.projectStore.getOpenProjectContext();
    try {
      await this.projectStore.assertCurrentVersion(candidate.projectVersion);
    } catch {
      this.candidate = undefined;
      throw new Error("The project changed. Prepare a new proposal before using this action.");
    }
    const edition = context.project.editions.find((item) => item.id === candidate.editionId);
    if (
      context.project.id !== candidate.projectId ||
      context.version !== candidate.projectVersion ||
      !edition ||
      JSON.stringify(edition.story) !== JSON.stringify(candidate.beforeStory)
    ) {
      this.candidate = undefined;
      throw new Error("The project changed. Prepare a new proposal before using this action.");
    }
    return {
      action: action as A2UIChatAction,
      projectId: candidate.projectId,
      editionId: candidate.editionId
    };
  }

  discardCandidate(candidateId: unknown): void {
    if (this.busy) {
      throw new Error("Wait for the current chat request or save to finish.");
    }
    this.requireCandidate(candidateId);
    this.candidate = undefined;
  }

  discardBatchCandidate(candidateId: unknown): void {
    if (this.busy) {
      throw new Error("Wait for the current chat request or save to finish.");
    }
    this.requireBatchCandidate(candidateId);
    this.batchCandidate = undefined;
  }

  cancelPreparedRequest(consentId: unknown): void {
    if (this.prepared?.consentId === consentId) {
      this.prepared = undefined;
    }
  }

  async applyCandidate(candidateId: unknown, approvalId: unknown): Promise<ChatApplyResult> {
    if (this.busy) {
      throw new Error("Wait for the current save to finish.");
    }
    const candidate = this.requireCandidate(candidateId);
    if (!approvalId || approvalId !== candidate.applyApprovalId) {
      throw new Error("This apply approval is missing or no longer active. Review the change proposal again.");
    }
    candidate.applyApprovalId = "";
    this.busy = true;
    try {
      const context = this.projectStore.getOpenProjectContext();
      await this.projectStore.assertCurrentVersion(candidate.projectVersion);
      if (context.project.id !== candidate.projectId || context.version !== candidate.projectVersion) {
        throw new Error("The change proposal is stale. Reload the project and review a fresh comparison.");
      }
      const edition = context.project.editions.find((item) => item.id === candidate.editionId);
      const diff = buildStoryDiff(candidate.beforeStory, candidate.story);
      if (
        !edition ||
        JSON.stringify(edition.story) !== JSON.stringify(candidate.beforeStory) ||
        digest(diff) !== candidate.diffDigest ||
        JSON.stringify(candidate.story) !== JSON.stringify(validateStory(candidate.story))
      ) {
        this.candidate = undefined;
        throw new Error("The change proposal is stale or invalid. Prepare a new consented request.");
      }
      if (diff.length === 0) {
        this.candidate = undefined;
        throw new Error("The proposal makes no story changes.");
      }

      const next = structuredClone(context.project);
      const nextEdition = next.editions.find((item) => item.id === candidate.editionId);
      if (!nextEdition) {
        throw new Error("The selected edition no longer exists.");
      }
      nextEdition.story = validateStory(candidate.story);
      nextEdition.reviewState = "draft";
      const result = await this.projectStore.save(next, candidate.projectVersion);
      this.candidate = undefined;
      this.batchUndo = undefined;
      this.undo = {
        undoId: randomUUID(),
        projectId: candidate.projectId,
        editionId: candidate.editionId,
        savedVersion: result.version,
        beforeStory: structuredClone(candidate.beforeStory),
        beforeReviewState: candidate.beforeReviewState,
        appliedStory: structuredClone(candidate.story)
      };
      return {
        snapshot: { project: next, version: result.version },
        warnings: result.warnings,
        undoId: this.undo.undoId
      };
    } catch (error) {
      if (this.candidate === candidate && !candidate.applyApprovalId) {
        candidate.applyApprovalId = randomUUID();
      }
      throw error;
    } finally {
      this.busy = false;
    }
  }

  async applyBatchCandidate(candidateId: unknown, approvalId: unknown): Promise<ChatApplyResult> {
    if (this.busy) {
      throw new Error("Wait for the current save to finish.");
    }
    const candidate = this.requireBatchCandidate(candidateId);
    if (!approvalId || approvalId !== candidate.applyApprovalId) {
      throw new Error("This apply approval is missing or no longer active. Review the change proposal again.");
    }
    candidate.applyApprovalId = "";
    this.busy = true;
    try {
      const context = this.projectStore.getOpenProjectContext();
      await this.projectStore.assertCurrentVersion(candidate.projectVersion);
      if (
        context.filePath !== candidate.projectFilePath ||
        context.project.id !== candidate.projectId ||
        context.version !== candidate.projectVersion
      ) {
        this.batchCandidate = undefined;
        throw new Error("The batch proposal is stale. Reload the project and review a fresh comparison.");
      }

      const currentEditions = new Map(context.project.editions.map((edition) => [edition.id, edition]));
      const candidateResult = candidate.editions.map(({ editionId, story }) => ({
        editionId,
        story: validateStory(story)
      }));
      const candidateDiffs = candidate.editions.map(({ editionId, diff }) => ({ editionId, diff }));
      if (
        candidate.editions.length !== candidate.before.length ||
        digest(candidateResult) !== candidate.resultDigest ||
        digest(candidateDiffs) !== candidate.diffDigest ||
        candidate.editions.some((edition, index) => {
          const before = candidate.before[index];
          const current = currentEditions.get(edition.editionId);
          return !before ||
            edition.editionId !== before.editionId ||
            !current ||
            JSON.stringify(current.story) !== JSON.stringify(before.beforeStory) ||
            current.reviewState !== before.beforeReviewState ||
            JSON.stringify(buildStoryDiff(before.beforeStory, edition.story)) !== JSON.stringify(edition.diff);
        })
      ) {
        this.batchCandidate = undefined;
        throw new Error("The batch proposal is stale or invalid. Prepare a new consented request.");
      }
      if (!candidate.editions.some((edition) => edition.diff.length > 0)) {
        this.batchCandidate = undefined;
        throw new Error("The batch proposal makes no story changes.");
      }

      const next = structuredClone(context.project);
      for (const edition of candidate.editions) {
        const target = next.editions.find((item) => item.id === edition.editionId);
        if (!target) {
          this.batchCandidate = undefined;
          throw new Error(`The target edition "${edition.editionId}" no longer exists.`);
        }
        target.story = validateStory(edition.story);
        target.reviewState = "draft";
      }
      const result = await this.projectStore.save(next, candidate.projectVersion);
      this.batchCandidate = undefined;
      this.undo = undefined;
      this.batchUndo = {
        undoId: randomUUID(),
        projectId: candidate.projectId,
        projectFilePath: candidate.projectFilePath,
        savedVersion: result.version,
        editions: candidate.before.map((before, index) => ({
          editionId: before.editionId,
          beforeStory: structuredClone(before.beforeStory),
          beforeReviewState: before.beforeReviewState,
          appliedStory: structuredClone(candidate.editions[index]!.story)
        }))
      };
      return {
        snapshot: { project: next, version: result.version },
        warnings: result.warnings,
        undoId: this.batchUndo.undoId
      };
    } catch (error) {
      if (error instanceof ExternalProjectEditError) {
        this.batchCandidate = undefined;
      } else if (this.batchCandidate === candidate && !candidate.applyApprovalId) {
        candidate.applyApprovalId = randomUUID();
      }
      throw error;
    } finally {
      this.busy = false;
    }
  }

  async undoChange(undoId: unknown): Promise<ChatUndoResult> {
    if (this.busy) {
      throw new Error("Wait for the current save to finish.");
    }
    const undo = this.undo;
    if (!undo || undoId !== undo.undoId) {
      throw new Error("Undo is no longer available because the saved project changed.");
    }
    this.busy = true;
    try {
      const context = this.projectStore.getOpenProjectContext();
      await this.projectStore.assertCurrentVersion(undo.savedVersion);
      if (context.project.id !== undo.projectId || context.version !== undo.savedVersion) {
        this.undo = undefined;
        throw new Error("Undo is no longer available because the saved project changed.");
      }
      const edition = context.project.editions.find((item) => item.id === undo.editionId);
      if (!edition || JSON.stringify(edition.story) !== JSON.stringify(undo.appliedStory)) {
        this.undo = undefined;
        throw new Error("Undo is no longer available because the selected story changed.");
      }
      const next = structuredClone(context.project);
      const nextEdition = next.editions.find((item) => item.id === undo.editionId);
      if (!nextEdition) {
        this.undo = undefined;
        throw new Error("Undo is no longer available because the selected edition was removed.");
      }
      nextEdition.story = validateStory(undo.beforeStory);
      nextEdition.reviewState = undo.beforeReviewState;
      const result = await this.projectStore.save(next, undo.savedVersion);
      this.undo = undefined;
      return { snapshot: { project: next, version: result.version }, warnings: result.warnings };
    } catch (error) {
      if (error instanceof ExternalProjectEditError) {
        this.undo = undefined;
        throw new Error("Undo is no longer available because the saved project changed.");
      }
      throw error;
    } finally {
      this.busy = false;
    }
  }

  async undoBatchChange(undoId: unknown): Promise<ChatUndoResult> {
    if (this.busy) {
      throw new Error("Wait for the current save to finish.");
    }
    const undo = this.batchUndo;
    if (!undo || undoId !== undo.undoId) {
      throw new Error("Batch Undo is no longer available because the saved project changed.");
    }
    this.busy = true;
    try {
      const context = this.projectStore.getOpenProjectContext();
      await this.projectStore.assertCurrentVersion(undo.savedVersion);
      if (
        context.filePath !== undo.projectFilePath ||
        context.project.id !== undo.projectId ||
        context.version !== undo.savedVersion
      ) {
        this.batchUndo = undefined;
        throw new Error("Batch Undo is no longer available because the saved project changed.");
      }
      const currentEditions = new Map(context.project.editions.map((edition) => [edition.id, edition]));
      for (const before of undo.editions) {
        const edition = currentEditions.get(before.editionId);
        if (
          !edition ||
          edition.reviewState !== "draft" ||
          JSON.stringify(edition.story) !== JSON.stringify(before.appliedStory)
        ) {
          this.batchUndo = undefined;
          throw new Error("Batch Undo is no longer available because a target edition changed.");
        }
      }
      const next = structuredClone(context.project);
      for (const before of undo.editions) {
        const edition = next.editions.find((item) => item.id === before.editionId);
        if (!edition) {
          this.batchUndo = undefined;
          throw new Error("Batch Undo is no longer available because a target edition was removed.");
        }
        edition.story = validateStory(before.beforeStory);
        edition.reviewState = before.beforeReviewState;
      }
      const result = await this.projectStore.save(next, undo.savedVersion);
      this.batchUndo = undefined;
      return { snapshot: { project: next, version: result.version }, warnings: result.warnings };
    } catch (error) {
      if (error instanceof ExternalProjectEditError) {
        this.batchUndo = undefined;
        throw new Error("Batch Undo is no longer available because the saved project changed.");
      }
      throw error;
    } finally {
      this.busy = false;
    }
  }

  invalidateForProjectWrite(): void {
    if (this.busy) {
      throw new Error("Wait for the current chat or save operation to finish.");
    }
    this.prepared = undefined;
    this.preparedBatch = undefined;
    this.candidate = undefined;
    this.batchCandidate = undefined;
    this.undo = undefined;
    this.batchUndo = undefined;
  }

  clearTransient(): void {
    this.prepared = undefined;
    this.preparedBatch = undefined;
    this.candidate = undefined;
    this.batchCandidate = undefined;
    this.undo = undefined;
    this.batchUndo = undefined;
  }

  private requireCandidate(candidateId: unknown): CandidateRecord {
    const candidate = this.candidate;
    if (!candidate || candidate.candidateId !== candidateId) {
      throw new Error("This change proposal is no longer active.");
    }
    return candidate;
  }

  private requireBatchCandidate(candidateId: unknown): BatchCandidateRecord {
    const candidate = this.batchCandidate;
    if (!candidate || candidate.candidateId !== candidateId) {
      throw new Error("This batch change proposal is no longer active.");
    }
    return candidate;
  }
}

function withoutSourceStory(request: PreparedRequest): ChatRequestPreview {
  const { sourceStory: _sourceStory, ...preview } = request;
  return preview;
}

function withoutBatchConsent(request: PreparedBatchRequest): ChatBatchRequestPreview {
  const {
    sourceFilePath: _sourceFilePath,
    sourceReviewStates: _sourceReviewStates,
    referenceDigests: _referenceDigests,
    ...preview
  } = request;
  return structuredClone(preview);
}

function publicCandidate(candidate: CandidateRecord): ChatCandidate {
  return {
    candidateId: candidate.candidateId,
    applyApprovalId: candidate.applyApprovalId,
    requestId: candidate.requestId,
    projectId: candidate.projectId,
    editionId: candidate.editionId,
    projectVersion: candidate.projectVersion,
    story: structuredClone(candidate.story),
    diff: structuredClone(candidate.diff),
    ...(candidate.a2uiSurface ? { a2uiSurface: structuredClone(candidate.a2uiSurface) } : {}),
    ...(candidate.a2uiUnavailable ? { a2uiUnavailable: true } : {})
  };
}

function publicBatchCandidate(candidate: BatchCandidateRecord): ChatBatchCandidate {
  return {
    candidateId: candidate.candidateId,
    applyApprovalId: candidate.applyApprovalId,
    requestId: candidate.requestId,
    projectId: candidate.projectId,
    projectVersion: candidate.projectVersion,
    editions: structuredClone(candidate.editions)
  };
}

function assertBatchRequestCurrent(
  request: PreparedBatchRequest,
  context: ReturnType<ProjectStore["getOpenProjectContext"]>,
  modelAvailable: boolean
): void {
  if (
    context.filePath !== request.sourceFilePath ||
    context.project.id !== request.projectId ||
    context.version !== request.projectVersion ||
    !modelAvailable
  ) {
    throw new Error("The project, target editions, model, or saved version changed. Review the request again.");
  }
  if (
    request.editions.length < 1 ||
    (request.editions.length === 1 && !request.references?.length) ||
    request.sourceReviewStates.length !== request.editions.length
  ) {
    throw new Error("The prepared batch request is invalid. Review the target editions again.");
  }
  const editions = new Map(context.project.editions.map((edition) => [edition.id, edition]));
  for (const [index, target] of request.editions.entries()) {
    const saved = editions.get(target.editionId);
    const sourceReview = request.sourceReviewStates[index];
    if (
      !saved ||
      saved.name !== target.editionName ||
      JSON.stringify(saved.story) !== JSON.stringify(target.story) ||
      sourceReview?.editionId !== target.editionId ||
      saved.reviewState !== sourceReview.reviewState
    ) {
      throw new Error(`The target edition "${target.editionId}" changed. Review the request again.`);
    }
  }
  assertReferenceContextAvailable(context.project, request.references ?? []);
  const payload = {
    message: request.message,
    editions: request.editions.map(({ editionId, story }) => ({ editionId, story })),
    ...(request.references ? { references: request.references } : {})
  };
  const referenceDigests = (request.references ?? []).map((reference) => digest(reference));
  if (
    request.prompt !== JSON.stringify(payload) ||
    JSON.stringify(referenceDigests) !== JSON.stringify(request.referenceDigests)
  ) {
    throw new Error("The prepared batch request changed. Review and prepare it again.");
  }
}

function assertReferenceContextAvailable(project: DemoProject, references: ChatReferenceContext[]): void {
  const savedReferences = new Map(project.references.map((reference) => [reference.id, reference]));
  for (const reference of references) {
    const saved = savedReferences.get(reference.referenceId);
    if (!saved) {
      throw new Error(`The selected reference "${reference.referenceId}" no longer exists.`);
    }
    if (reference.representation.type === "attachment") {
      throw new Error("Attachment References need a verified SDK byte-attachment route before they can be sent.");
    }
    if (reference.representation.type === "url") {
      if (
        (saved.kind !== "webPage" && saved.kind !== "figma") ||
        saved.uri !== reference.representation.url
      ) {
        throw new Error("A URL Reference must use the exact saved HTTP or HTTPS URL.");
      }
    } else if (saved.notes !== reference.representation.content) {
      throw new Error("Text Reference context must match the saved Reference notes.");
    }
  }
}

function generatedStorySchemaForPreview(): Record<string, unknown> {
  return generatedChatResponseSchema.toJSONSchema() as Record<string, unknown>;
}

function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
