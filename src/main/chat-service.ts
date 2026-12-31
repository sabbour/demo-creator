import { createHash, randomUUID } from "node:crypto";
import type { Tool } from "@microsoft/copilot-sdk";
import { validateA2UIBatch } from "./a2ui.js";
import {
  type ChatA2UIActionAuthorization,
  buildStoryDiff,
  type ChatApplyResult,
  type ChatBatchCandidate,
  type ChatBatchRequestPreview,
  type ChatBatchSendResult,
  type ChatCandidate,
  type ChatConversationTurn,
  type DemoClarification,
  type ChatExecutionMode,
  type ChatRequestPreview,
  type ChatReferenceContext,
  type ReviewedPageChatContextV3,
  type ChatSendResult,
  type ProjectChatPackReference,
  type ChatUndoResult,
  parseChatExecutionMode,
  validateChatBatchPrompt,
  validateChatSinglePrompt,
  validateReviewedPagePreparationPrompt,
  projectChatPackReferenceSchema,
  validateChatBatchResult
} from "../shared/chat.js";
import type { ProjectApplyPermissionFacts } from "../shared/permissions.js";
import type { DemoProject, PrototypeInteractionInput, PrototypeVersionRef, Story } from "../shared/model.js";
import type { A2UIChatAction } from "../shared/a2ui.js";
import { generatedChatResponseSchema, generatedDemoChatResponseSchema, validateStory } from "../shared/validation.js";
import { demoActionReview, demoInputValid, demoMappingProblems, normalizeDemoProposal, parseDemoManifest, prototypeGoalPath, type DemoApplied, type DemoManifest } from "../shared/demo-actions.js";
import {
  descriptionChatInstructions,
  CopilotService,
  generatedChatBatchResponseSchema
} from "./copilot.js";
import {
  assembleAgentTaskRuntime,
  formatAgentDisclosure,
  resolveAgentRuntimeDirectory,
} from "./agent-runtime.js";
import type { EditionCanvasOwnerContext } from "./sdk-canvas-adapter.js";
import { ExternalProjectEditError, ProjectStore } from "./project-store.js";
import { prepareResourceContent } from "./resource-service.js";
import { docxMimeType, type ResourceBlob } from "../shared/resources.js";
import type { ChatStreamEvent, ChatStreamPayload } from "../shared/chat-stream.js";
import type { PackChatActivityUpdate } from "../shared/pack-chat-activity.js";
import { copilotErrorMessage } from "../shared/copilot-errors.js";
import type {
  FrozenPageRequestV3,
  ReviewedPageEnvelopeV3,
  PrepareReviewedPageRequestV3
} from "../shared/reference-browser.js";
import { z } from "zod";
import { canonicalJson, sha256 } from "./reference-page.js";

interface PreparedRequest extends ChatRequestPreview {
  executionMode: ChatExecutionMode;
  sourceStory: Story;
  sourceFilePath: string;
  descriptionOnly?: true;
  refinement?: { candidate?: CandidateRecord; batchCandidate?: BatchCandidateRecord };
  demo?: { pin: PrototypeVersionRef; manifest: DemoManifest; rewrite: boolean };
}

interface PreparedBatchRequest extends ChatBatchRequestPreview {
  executionMode: ChatExecutionMode;
  resourceInputs: import("../shared/resources.js").ResourcePayload[];
  selectedResourceIds: string[];
  attachments: ResourceBlob[];
  resourceDigest: string;
  sourceFilePath: string;
  sourceReviewStates: Array<{ editionId: string; reviewState: "draft" | "reviewed" }>;
  referenceDigests: string[];
  reviewedPagePending?: boolean;
  reviewedPage?: {
    envelope: ReviewedPageEnvelopeV3;
    assertCurrent(): Promise<void>;
    beforeDispatch(): void;
  };
  reviewedPagePrompt?: ReviewedPageChatContextV3;
  history?: ChatConversationTurn[];
  proposal?: { editions: Array<{ editionId: string; story: Story }> };
  refinement?: { candidate?: CandidateRecord; batchCandidate?: BatchCandidateRecord };
}

interface CandidateRecord extends ChatCandidate {
  sourceFilePath: string;
  descriptionOnly?: {
    description: string;
  };
  beforeStory: Story;
  beforeReviewState: "draft" | "reviewed";
  diffDigest: string;
  demo?: ChatCandidate["demo"] & { pin?: PrototypeVersionRef };
  originalClarification?: DemoClarification;
}

interface BatchCandidateTarget {
  editionId: string;
  beforeStory: Story;
  beforeReviewState: "draft" | "reviewed";
}

interface BatchCandidateRecord extends ChatBatchCandidate {
  selectedResourceIds: string[];
  resourceDigest: string;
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

function preserveSavedCueComponentRefs(before: Story, after: Story): Story {
  const savedCues = new Map(before.cues.map((cue) => [cue.id, cue]));
  return {
    cues: after.cues.map((cue) => {
      const saved = savedCues.get(cue.id);
      if (!saved) return cue;
      if (saved.componentRef === undefined) {
        const preserved = { ...cue };
        delete preserved.componentRef;
        return preserved;
      }
      return { ...cue, componentRef: structuredClone(saved.componentRef) };
    })
  };
}

export const storyPlanModeReadOnlyTools = new Set<string>([
  "canvas_list_capabilities",
  "canvas_get_state",
  "browser_state",
  "browser_snapshot",
  "browser_list_tabs",
  "browser_list_viewports",
  "browser_read_page",
]);

export class ChatService {
  private prepared: PreparedRequest | undefined;
  private preparedBatch: PreparedBatchRequest | undefined;
  private candidate: CandidateRecord | undefined;
  private batchCandidate: BatchCandidateRecord | undefined;
  private undo: UndoRecord | undefined;
  private batchUndo: BatchUndoRecord | undefined;
  private busy = false;
  private sendPreparing = false;
  private sessionResetPending = false;
  private activeRequestId: string | undefined;
  private activeRequestMode: ChatExecutionMode | undefined;
  private abandonedRequestId: string | undefined;
  private activeSendGeneration: number | undefined;
  private sendGeneration = 0;
  private reviewedPageSettingsRevision = 0;
  private reviewedPagePreparationPending = false;
  private preparedReviewedPage: FrozenPageRequestV3 | undefined;
  private readonly reviewedPageFallbacks = new Map<string, {
    frozen: FrozenPageRequestV3;
    prepared: PreparedBatchRequest;
  }>();
  private activeReviewedPageRequestId: string | undefined;

  constructor(
    private readonly projectStore: ProjectStore,
    private readonly copilot: CopilotService,
    private readonly resourceBusy: () => boolean = () => false,
    private readonly onStream: (event: ChatStreamEvent) => void = () => {},
    private readonly authorizeProjectApply?: (
      projectId: string,
      facts: ProjectApplyPermissionFacts,
      stillCurrent: () => boolean
    ) => Promise<void>,
    private readonly beforeAutopilotApply: () => Promise<void> = async () => {},
    private readonly listAcceptedPackReferences: () => Promise<Array<{
      packId: string;
      version: string;
      contentHash: string;
      name: string;
      kind: "icon-collection" | "component-pack";
    }>> = async () => [],
    private readonly loadDemoApplied?: (pin: PrototypeVersionRef) => Promise<DemoApplied>,
  ) {}

  get isBusy(): boolean {
    return this.busy || this.sendPreparing || this.sessionResetPending;
  }

  get isPlanModeRequestActive(): boolean {
    return this.busy && this.activeRequestMode === "plan";
  }

  guardStoryPlanTools(tools: readonly Tool[]): Tool[] {
    return tools.map((tool) => {
      const handler = tool.handler;
      if (!handler) return tool;
      return {
        ...tool,
        handler: async (args, invocation) => {
          if (this.isPlanModeRequestActive && !storyPlanModeReadOnlyTools.has(tool.name)) {
            return {
              textResultForLlm: "Plan mode is active. Return a plan without executing browser mutations or canvas writes.",
              resultType: "failure" as const,
            };
          }
          return handler(args, invocation);
        },
      };
    });
  }

  beginSessionReset(): void {
    if (this.busy || this.sendPreparing || this.sessionResetPending) {
      throw new Error("Wait for the current chat operation to finish.");
    }
    this.sessionResetPending = true;
  }

  async retireOwnerForSessionReset(): Promise<void> {
    if (!this.sessionResetPending) throw new Error("A chat reset is not active.");
    await this.copilot.retireCanvasOwner();
  }

  endSessionReset(): void {
    this.sessionResetPending = false;
  }

  async prepareRequest(
    message: unknown,
    editionId: unknown,
    modelId: unknown,
    reasoningEffort?: unknown,
    history?: ChatConversationTurn[],
    mode?: unknown,
    packReferences?: unknown,
  ): Promise<ChatRequestPreview> {
    if (this.busy || this.sessionResetPending || this.resourceBusy() || this.reviewedPagePreparationPending) {
      throw new Error("Wait for the current chat request to finish.");
    }
    const executionMode = parseChatExecutionMode(mode);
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
    const demo = edition.prototypeVersionRef
      ? { pin: structuredClone(edition.prototypeVersionRef), manifest: await this.demoManifest(edition.prototypeVersionRef),
          rewrite: demoNarrationRewrite(message) }
      : undefined;
    const validatedPackReferences = await this.validatePackReferences(packReferences);
    const scope = [editionId];
    if (this.candidate && this.candidate.editionId !== editionId ||
        this.batchCandidate && !sameEditionScope(
          this.batchCandidate.editions.map(({ editionId: id }) => id), scope)) {
      throw new Error("The current proposal belongs to another target scope. Return to its target or discard it before sending.");
    }
    const path = demo && sourceStory.cues.length ? prototypeGoalPath(sourceStory, demo.manifest) : undefined;
    const goalPath = path && !path.problem && path.interactions.length
      ? path.interactions.map(({ screenId, interactionId }) => ({ screenId, interactionId })) : undefined;
    const promptPayload = validateChatSinglePrompt({
      message,
      story: sourceStory,
      ...(history?.length ? { history } : {}),
      ...(this.candidate ? { proposal: { story: this.candidate.story } } :
        this.batchCandidate ? { proposal: { story: this.batchCandidate.editions[0]!.story } } : {}),
      ...(executionMode !== "interactive" ? { mode: executionMode } : {}),
      ...(validatedPackReferences.length ? { packReferences: validatedPackReferences } : {}),
      ...(demo ? { demo: { manifest: demo.manifest, rewriteNarration: demo.rewrite, ...(goalPath ? { goalPath } : {}) } } : {}),
    });
    const prompt = JSON.stringify(promptPayload);
    const taskName = demo ? "demo-action-mapping" : "demo-story-single";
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
      instructions: this.copilot.getTaskInstructions?.(taskName, executionMode === "plan" ? { readOnly: true } : undefined) ??
        formatAgentDisclosure(assembleAgentTaskRuntime(taskName, {
          agentRuntimeDirectory: resolveAgentRuntimeDirectory(),
        })),
      responseSchema: (demo ? generatedDemoChatResponseSchema : generatedChatResponseSchema).toJSONSchema() as Record<string, unknown>,
      ...(typeof reasoningEffort === "string" ? { reasoningEffort } : {}),
      ...(typeof contextWindowTokens === "number" ? { contextWindowTokens } : {}),
      ...(executionMode !== "interactive" ? { mode: executionMode } : {}),
      ...(validatedPackReferences.length ? { packReferences: validatedPackReferences } : {}),
      executionMode,
      sourceStory,
      sourceFilePath: context.filePath,
      ...(demo ? { demo } : {}),
      ...(this.candidate || this.batchCandidate ? {
        refinement: {
          ...(this.candidate ? { candidate: this.candidate } : {}),
          ...(this.batchCandidate ? { batchCandidate: this.batchCandidate } : {})
        }
      } : {})
    };
    this.preparedBatch = undefined;
    this.prepared = prepared;
    return withoutSourceStory(prepared);
  }

  async clearProposalForTargets(editionIds: string[]): Promise<void> {
    if (this.busy || this.sendPreparing || !this.sessionResetPending) {
      throw new Error("Wait for the current chat request to finish.");
    }
    const scope = [...editionIds].sort();
    const matchesCandidate = this.candidate &&
      sameEditionScope([this.candidate.editionId], scope);
    const matchesBatch = this.batchCandidate &&
      sameEditionScope(this.batchCandidate.editions.map(({ editionId }) => editionId), scope);
    if (matchesCandidate || matchesBatch) {
      this.candidate = undefined;
      this.batchCandidate = undefined;
      this.prepared = undefined;
      this.preparedBatch = undefined;
    }
  }

  async prepareBatchRequest(
    message: unknown,
    editionIds: unknown,
    modelId: unknown,
    expectedProjectVersion: unknown,
    reasoningEffort?: unknown,
    references?: unknown,
    reviewedPagePending = false,
    history?: ChatConversationTurn[],
    mode?: unknown,
    packReferences?: unknown,
  ): Promise<ChatBatchRequestPreview> {
    if (this.busy || this.sessionResetPending || this.resourceBusy() ||
        (this.reviewedPagePreparationPending && !reviewedPagePending)) {
      throw new Error("Wait for the current chat request to finish.");
    }
    const executionMode = parseChatExecutionMode(mode);
    if (typeof message !== "string" || message.trim().length === 0 || message.length > 12000) {
      throw new Error("Enter a chat message of 1 to 12,000 characters.");
    }
    if (!Array.isArray(editionIds) || editionIds.length < 1 ||
        editionIds.some((id) => typeof id !== "string" || id.trim().length === 0)) {
      throw new Error("Choose at least one edition by stable ID before you prepare a batch request.");
    }
    if (typeof modelId !== "string" || !modelId.trim() ||
        (!reviewedPagePending && !this.copilot.isModelAvailable(modelId))) {
      throw new Error("Check Copilot and choose an available model before you prepare a chat request.");
    }
    if (typeof expectedProjectVersion !== "string" || !/^[a-f0-9]{64}$/.test(expectedProjectVersion)) {
      throw new Error("Refresh the target disclosure before preparing a batch request.");
    }
    if (!reviewedPagePending && reasoningEffort !== undefined &&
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
      if (edition.prototypeVersionRef) {
        throw new Error("Prototype demos use single-Edition Chat. Choose only the demo and remove selected References before sending.");
      }
      return {
        editionId,
        editionName: edition.name,
        story: validateStory(edition.story)
      };
    });
    const scope = [...(editionIds as string[])].sort();
    if (this.candidate && !sameEditionScope([this.candidate.editionId], scope) ||
        this.batchCandidate && !sameEditionScope(
          this.batchCandidate.editions.map(({ editionId }) => editionId), scope)) {
      throw new Error("The current proposal belongs to another target scope. Return to its targets or discard it before sending.");
    }
    const proposal = this.candidate
      ? { editions: [{ editionId: this.candidate.editionId, story: this.candidate.story }] }
      : this.batchCandidate
        ? { editions: this.batchCandidate.editions.map(({ editionId, story }) => ({ editionId, story })) }
        : undefined;
    const validatedPackReferences = await this.validatePackReferences(packReferences);
    const promptInput = {
      message,
      editions: targets.map(({ editionId, story }) => ({ editionId, story })),
      ...(references === undefined ? {} : { references }),
      ...(history?.length ? { history } : {}),
      ...(proposal ? { proposal } : {}),
      ...(executionMode !== "interactive" ? { mode: executionMode } : {}),
      ...(validatedPackReferences.length ? { packReferences: validatedPackReferences } : {}),
    };
    const payload = reviewedPagePending
      ? validateReviewedPagePreparationPrompt(promptInput)
      : validateChatBatchPrompt(promptInput);
    const selectedResourceIds = (payload.references ?? [])
      .filter((item) => item.representation.type === "resource").map((item) => item.referenceId);
    const selectedResources = selectedResourceIds.map((id) => {
      const saved = context.project.references.find((item) => item.id === id);
      if (!saved) throw new Error(`The selected resource "${id}" no longer exists.`);
      return saved;
    });
    const preparationGeneration = this.activeSendGeneration;
    const resourceContent = await prepareResourceContent(context.filePath, selectedResources, "story", () => {
      if (preparationGeneration !== this.activeSendGeneration) throw new Error("Resource processing was cancelled.");
    });
    if (!reviewedPagePending && resourceContent.attachments.length) {
      this.copilot.assertImageAttachments(modelId, resourceContent.attachments);
    }
    assertReferenceContextAvailable(context.project,
      (payload.references ?? []).filter((item) => !selectedResourceIds.includes(item.referenceId)));
    if (payload.references) payload.references = payload.references.map((item) => {
      const content = resourceContent.resources.find((entry) => entry.referenceId === item.referenceId);
      if (!content) return item;
      return {
        referenceId: item.referenceId,
        representation: content.availability === "text"
          ? { type: "text" as const, content: content.text! }
          : content.availability === "url-only" ? { type: "url" as const, url: content.url! }
          : { type: "attachment" as const, mimeType: content.mimeType!, sha256: content.sha256!,
              byteLength: content.byteLength!, displayName: content.displayName,
              ...(content.conversion ? { conversion: content.conversion } : {}) }
      };
    });

    const contextWindowTokens = this.copilot.getModelChoice(modelId)?.maxContextWindowTokens;
    const prepared: PreparedBatchRequest = {
      requestId: randomUUID(),
      consentId: randomUUID(),
      projectId: context.project.id,
      sourceFilePath: context.filePath,
      selectedResourceIds,
      attachments: resourceContent.attachments,
      resourceInputs: resourceContent.resources,
      resourceDigest: digest(resourceContent),
      projectVersion: context.version,
      modelId,
      message: payload.message,
      editions: targets.map((target) => structuredClone(target)),
      ...(payload.references ? { references: structuredClone(payload.references) } : {}),
      ...(validatedPackReferences.length ? { packReferences: validatedPackReferences } : {}),
      ...(payload.history ? { history: structuredClone(payload.history) } : {}),
      ...(payload.proposal ? { proposal: structuredClone(payload.proposal) } : {}),
      ...(this.candidate || this.batchCandidate ? {
        refinement: {
          ...(this.candidate ? { candidate: this.candidate } : {}),
          ...(this.batchCandidate ? { batchCandidate: this.batchCandidate } : {})
        }
      } : {}),
      prompt: JSON.stringify(payload),
      instructions: this.copilot.getTaskInstructions?.("demo-story-batch", executionMode === "plan" ? { readOnly: true } : undefined) ??
        formatAgentDisclosure(assembleAgentTaskRuntime("demo-story-batch", {
          agentRuntimeDirectory: resolveAgentRuntimeDirectory(),
        })),
      responseSchema: generatedChatBatchResponseSchema.toJSONSchema() as Record<string, unknown>,
      ...(typeof reasoningEffort === "string" ? { reasoningEffort } : {}),
      ...(typeof contextWindowTokens === "number" ? { contextWindowTokens } : {}),
      ...(executionMode !== "interactive" ? { mode: executionMode } : {}),
      executionMode,
      sourceReviewStates: targets.map(({ editionId }) => ({
        editionId,
        reviewState: editionsById.get(editionId)!.reviewState
      })),
      referenceDigests: (payload.references ?? []).map((reference) => digest(reference)),
      ...(reviewedPagePending ? { reviewedPagePending: true } : {})
    };
    this.prepared = undefined;
    this.preparedBatch = prepared;
    return withoutBatchConsent(prepared);
  }

  async prepareReviewedPageRequest(
    input: PrepareReviewedPageRequestV3,
    owner: { ownerRequestId: string; ownerGeneration: number; projectVersion: string },
    chatSession?: { sessionId: string; userMessageId: string; history: ChatConversationTurn[] },
    mode?: unknown
  ): Promise<FrozenPageRequestV3> {
    if (this.reviewedPagePreparationPending || this.sessionResetPending) {
      throw new Error("A reviewed-page request is already being prepared.");
    }
    const previous = this.preparedReviewedPage &&
      this.preparedBatch?.requestId === this.preparedReviewedPage.requestId
      ? { frozen: this.preparedReviewedPage, prepared: this.preparedBatch }
      : undefined;
    this.reviewedPagePreparationPending = true;
    try {
      if (!input.references ||
          input.references.length !== input.selectedReferenceIds.length ||
          new Set(input.selectedReferenceIds).size !== input.selectedReferenceIds.length ||
          input.selectedReferenceIds.filter((id) => id === input.pageReferenceId).length !== 1 ||
          input.selectedReferenceIds.some((id) =>
            !input.references!.some((reference) => reference.referenceId === id)) ||
          input.references.some((reference) =>
            !input.selectedReferenceIds.includes(reference.referenceId))) {
        throw new Error("Select the page and each chat reference before reading.");
      }
      const context = this.projectStore.getOpenProjectContext();
      const pageReference = context.project.references.find((item) =>
        item.id === input.pageReferenceId);
      const pageContext = input.references.find((item) =>
        item.referenceId === input.pageReferenceId);
      if (!pageReference || pageReference.kind !== "webPage" ||
          !pageContext || pageContext.representation.type !== "url" ||
          pageContext.representation.url !== pageReference.uri) {
        throw new Error("Select the current saved web page as the reviewed reference.");
      }
      if (context.version !== owner.projectVersion) {
        throw new Error("The project changed. Refresh the browser owner before preparing this request.");
      }
      const preview = await this.prepareBatchRequest(
        input.message,
        input.targetEditionIds,
        input.modelId,
        owner.projectVersion,
        input.reasoningEffort,
        input.references.filter((reference) => reference.referenceId !== input.pageReferenceId),
        true,
        chatSession?.history,
        mode
      );
      const prepared = this.preparedBatch;
      if (!prepared || prepared.requestId !== preview.requestId ||
          prepared.projectId !== context.project.id ||
          prepared.message !== input.message) {
        this.preparedBatch = undefined;
        throw new Error("The reviewed-page request changed during preparation.");
      }
      const frozenFields = {
        requestId: prepared.requestId,
        sessionId: chatSession?.sessionId ?? randomUUID(),
        userMessageId: chatSession?.userMessageId ?? randomUUID(),
        projectId: prepared.projectId,
        projectVersion: prepared.projectVersion,
        ownerRequestId: owner.ownerRequestId,
        pageReferenceId: input.pageReferenceId,
        message: prepared.message,
        selectedReferenceIds: [...input.selectedReferenceIds],
        targetEditionIds: prepared.editions.map(({ editionId }) => editionId),
        modelId: prepared.modelId,
        ...(prepared.reasoningEffort ? { reasoningEffort: prepared.reasoningEffort } : {}),
        settingsRevision: ++this.reviewedPageSettingsRevision,
        preparedContextDigest: digest({
          prompt: prepared.prompt,
          resourceDigest: prepared.resourceDigest,
          referenceDigests: prepared.referenceDigests
        }),
        ownerGeneration: owner.ownerGeneration
      };
      const frozen: FrozenPageRequestV3 = {
        ...frozenFields,
        requestSha256: sha256(canonicalJson(frozenFields))
      };
      this.preparedReviewedPage = frozen;
      if (previous) this.reviewedPageFallbacks.set(frozen.requestId, previous);
      return structuredClone(frozen);
    } catch (error) {
      if (previous && this.preparedBatch?.requestId !== previous.frozen.requestId) {
        this.preparedBatch = previous.prepared;
        this.preparedReviewedPage = previous.frozen;
      }
      throw error;
    } finally {
      this.reviewedPagePreparationPending = false;
    }
  }

  async sendReviewedPage(
    envelope: ReviewedPageEnvelopeV3,
    fence: { assertCurrent(): Promise<void>; beforeDispatch(): void }
  ): Promise<ChatBatchSendResult> {
    const frozen = this.preparedReviewedPage;
    const prepared = this.preparedBatch;
    if (!frozen || !prepared || envelope.requestId !== frozen.requestId ||
        envelope.requestSha256 !== frozen.requestSha256 ||
        envelope.stamp.ownerGeneration !== frozen.ownerGeneration ||
        !/^[a-f0-9]{64}$/u.test(envelope.payloadSha256) ||
        pagePayloadDigest(envelope.payload) !== envelope.payloadSha256 ||
        prepared.projectVersion !== frozen.projectVersion ||
        prepared.projectId !== frozen.projectId ||
        prepared.modelId !== frozen.modelId ||
        prepared.message !== frozen.message) {
      throw new Error("The reviewed page no longer matches the frozen chat request.");
    }
    await this.assertReviewedPageReady(envelope.requestId);
    await fence.assertCurrent();
    if (this.busy || this.sendPreparing || this.sessionResetPending) {
      throw new Error("Wait for the current chat operation to finish before sending the reviewed page.");
    }
    const payload = JSON.parse(prepared.prompt) as {
      message: string;
      editions: unknown[];
      references?: ChatReferenceContext[];
    };
    const references = [...(payload.references ?? [])];
    const attachments = [...prepared.attachments];
    const png = envelope.payload.representations.png;
    const reviewedPagePrompt: ReviewedPageChatContextV3 = {
      payloadSha256: envelope.payloadSha256,
      provenance: structuredClone(envelope.payload.provenance),
      ...(envelope.payload.representations.text !== undefined
        ? { text: envelope.payload.representations.text } : {})
    };
    if (png) {
      const bytes = Buffer.from(png.data);
      if (bytes.byteLength !== png.byteLength || sha256(bytes) !== png.sha256) {
        throw new Error("The reviewed page image failed its integrity check.");
      }
      const attachmentIndex = attachments.length;
      attachments.push({
        type: "blob",
        data: bytes.toString("base64"),
        mimeType: "image/png",
        displayName: "Reviewed page viewport.png"
      });
      reviewedPagePrompt.png = {
        mimeType: "image/png",
        sha256: png.sha256,
        byteLength: png.byteLength,
        pixelWidth: png.pixelWidth,
        pixelHeight: png.pixelHeight,
        attachmentIndex
      };
    }
    const augmentedPayload = { ...payload, reviewedPage: reviewedPagePrompt };
    const pageRequest: PreparedBatchRequest = {
      ...prepared,
      prompt: JSON.stringify(augmentedPayload),
      references,
      attachments,
      referenceDigests: references.map((reference) => digest(reference)),
      reviewedPage: {
        envelope: structuredClone(envelope),
        assertCurrent: fence.assertCurrent,
        beforeDispatch: fence.beforeDispatch
      },
      reviewedPagePrompt
    };
    delete pageRequest.reviewedPagePending;
    this.reviewedPageFallbacks.delete(envelope.requestId);
    this.preparedReviewedPage = undefined;
    this.preparedBatch = pageRequest;
    try {
      const { candidate, applied } = await this.sendPreparedBatchRequestInternal(pageRequest.consentId);
      const details = withoutBatchConsent(pageRequest);
      delete details.attachments;
      return {
        candidate,
        details,
        ...(pageRequest.executionMode !== "interactive" ? { mode: pageRequest.executionMode } : {}),
        ...(applied ? { applied } : {})
      };
    } finally {
      envelope.payload.representations.png?.data.fill(0);
    }
  }

  async assertReviewedPageReady(requestId: string): Promise<void> {
    const frozen = this.preparedReviewedPage;
    const request = this.preparedBatch;
    if (!frozen || frozen.requestId !== requestId || !request ||
        request.requestId !== requestId || (!request.reviewedPagePending && !request.reviewedPage)) {
      throw new Error("The frozen reviewed-page request is no longer available.");
    }
    const context = this.projectStore.getOpenProjectContext();
    await this.projectStore.assertCurrentVersion(frozen.projectVersion);
    assertBatchRequestCurrent(request, context, this.copilot.isModelAvailable(request.modelId));
    await this.assertResourceBytesCurrent(request, context, true);
    this.copilot.assertReviewedPageTransportAvailable();
  }

  cancelReviewedPageRequest(requestId: string): void {
    const isCurrent = this.preparedReviewedPage?.requestId === requestId;
    const fallback = isCurrent ? this.reviewedPageFallbacks.get(requestId) : undefined;
    if (isCurrent) {
      this.preparedReviewedPage = undefined;
      this.reviewedPageFallbacks.delete(requestId);
    }
    if (this.preparedBatch?.requestId === requestId) {
      const consentId = this.preparedBatch.consentId;
      this.cancelPreparedBatchRequest(consentId);
    }
    if (fallback) {
      this.preparedReviewedPage = fallback.frozen;
      this.preparedBatch = fallback.prepared;
    }
    for (const [replacementId, fallback] of this.reviewedPageFallbacks) {
      if (fallback.frozen.requestId === requestId) this.reviewedPageFallbacks.delete(replacementId);
    }
    if (this.activeReviewedPageRequestId === requestId) {
      void this.cancelCurrentRequest();
    }
  }

  async sendMessage(
    message: unknown,
    editionId: unknown,
    modelId: unknown,
    reasoningEffort?: unknown,
    history?: ChatConversationTurn[],
    mode?: unknown,
    packReferences?: unknown,
  ): Promise<ChatSendResult> {
    return this.sendSingleMessage(
      message,
      editionId,
      modelId,
      reasoningEffort,
      undefined,
      history,
      mode,
      packReferences,
    );
  }

  async generateDescriptionDraft(
    editionId: unknown,
    modelId: unknown,
    expectedVersion: unknown,
    mode?: unknown
  ): Promise<ChatSendResult> {
    if (typeof expectedVersion !== "string" || !/^[a-f0-9]{64}$/.test(expectedVersion)) {
      throw new Error("Save the project and review its description before requesting a draft.");
    }
    return this.sendSingleMessage("Generate a draft from the project description.", editionId, modelId, undefined, expectedVersion, undefined, mode);
  }

  private async sendSingleMessage(
    message: unknown,
    editionId: unknown,
    modelId: unknown,
    reasoningEffort?: unknown,
    descriptionVersion?: string,
    history?: ChatConversationTurn[],
    mode?: unknown,
    packReferences?: unknown,
  ): Promise<ChatSendResult> {
    if (this.busy || this.sendPreparing || this.sessionResetPending) {
      throw new Error("Wait for the current chat request to finish.");
    }
    const generation = ++this.sendGeneration;
    this.activeSendGeneration = generation;
    this.sendPreparing = true;
    try {
      let prepared = await this.prepareRequest(
        message,
        editionId,
        modelId,
        reasoningEffort,
        history,
        mode,
        packReferences,
      );
      if (descriptionVersion !== undefined) {
        const context = this.projectStore.getOpenProjectContext();
        if (context.version !== descriptionVersion || prepared.projectVersion !== descriptionVersion) {
          this.prepared = undefined;
          throw new Error("The project changed. Review its description and request a new draft.");
        }
        if (!context.project.description.trim()) {
          this.prepared = undefined;
          throw new Error("Add a project description before you request a draft.");
        }
        this.prepared = {
          ...this.prepared!,
          prompt: context.project.description,
          instructions: descriptionChatInstructions,
          responseSchema: generatedChatResponseSchema.toJSONSchema() as Record<string, unknown>,
          descriptionOnly: true
        };
        prepared = withoutSourceStory(this.prepared);
      }
      if (this.activeSendGeneration !== generation) {
        this.cancelPreparedRequest(prepared.consentId);
        throw new Error("The request was stopped before it was sent.");
      }
      this.sendPreparing = false;
      const executionMode = this.prepared?.executionMode ?? "interactive";
      const { candidate, applied } = await this.sendPreparedRequestInternal(prepared.consentId);
      const { consentId: _consentId, ...details } = prepared;
      return {
        candidate,
        details,
        ...(executionMode !== "interactive" ? { mode: executionMode } : {}),
        ...(applied ? { applied } : {})
      };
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
    references?: unknown,
    history?: ChatConversationTurn[],
    mode?: unknown,
    packReferences?: unknown,
  ): Promise<ChatBatchSendResult> {
    if (this.busy || this.sendPreparing || this.sessionResetPending) {
      throw new Error("Wait for the current chat request to finish.");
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
        references,
        false,
        history,
        mode,
        packReferences,
      );
      if (this.activeSendGeneration !== generation) {
        this.cancelPreparedBatchRequest(prepared.consentId);
        throw new Error("The request was stopped before it was sent.");
      }
      this.sendPreparing = false;
      const executionMode = this.preparedBatch?.executionMode ?? "interactive";
      const { candidate, applied } = await this.sendPreparedBatchRequestInternal(prepared.consentId);
      const { consentId: _consentId, ...details } = prepared;
      return {
        candidate,
        details,
        ...(executionMode !== "interactive" ? { mode: executionMode } : {}),
        ...(applied ? { applied } : {})
      };
    } finally {
      this.sendPreparing = false;
      if (this.activeSendGeneration === generation) {
        this.activeSendGeneration = undefined;
      }
    }
  }

  async sendPreparedBatchRequest(consentId: unknown): Promise<ChatBatchCandidate> {
    const { candidate } = await this.sendPreparedBatchRequestInternal(consentId);
    return candidate;
  }

  private async sendPreparedBatchRequestInternal(
    consentId: unknown
  ): Promise<{ candidate: ChatBatchCandidate; applied?: ChatApplyResult }> {
    const request = this.preparedBatch;
    if (this.busy || this.sessionResetPending || this.resourceBusy()) {
      throw new Error("The chat request is already running.");
    }
    if (!request || consentId !== request.consentId) {
      throw new Error("This send approval is missing or no longer active. Review the request again.");
    }
    const readOnlyPlan = request.executionMode === "plan";
    this.preparedBatch = undefined;
    this.busy = true;
    this.activeRequestId = request.requestId;
    this.activeRequestMode = request.executionMode;
    if (request.reviewedPage) this.activeReviewedPageRequestId = request.requestId;
    const stream = this.startStream(request, request.editions.map(({ editionId }) => editionId));
    try {
      const current = this.projectStore.getOpenProjectContext();
      await this.validatePackReferences(request.packReferences);
      await this.projectStore.assertCurrentVersion(request.projectVersion);
      assertBatchRequestCurrent(request, current, this.copilot.isModelAvailable(request.modelId));
      await this.assertResourceBytesCurrent(request, current, Boolean(request.reviewedPage));
      await request.reviewedPage?.assertCurrent();
      if (typeof this.copilot.getTaskInstructions === "function" &&
          this.copilot.getTaskInstructions("demo-story-batch", readOnlyPlan ? { readOnly: true } : undefined) !== request.instructions) {
        throw new Error("The shared browser or agent instructions changed after request preparation. Review the request again before sending.");
      }
      if (request.refinement && !readOnlyPlan) {
        this.candidate = undefined;
        this.batchCandidate = undefined;
      }

      const generated = await this.copilot.generateChatBatch(
        request.prompt,
        request.modelId,
        request.reasoningEffort,
        request.attachments,
        async () => {
          if (this.abandonedRequestId === request.requestId) throw new Error("The request was stopped before Send.");
          await this.projectStore.assertCurrentVersion(request.projectVersion);
          const beforeSend = this.projectStore.getOpenProjectContext();
          assertBatchRequestCurrent(request, beforeSend, this.copilot.isModelAvailable(request.modelId));
          if (typeof this.copilot.getTaskInstructions === "function" &&
              this.copilot.getTaskInstructions("demo-story-batch", readOnlyPlan ? { readOnly: true } : undefined) !== request.instructions) {
            throw new Error("The shared browser or agent instructions changed after request preparation. Review the request again before sending.");
          }
          await this.assertResourceBytesCurrent(request, beforeSend, Boolean(request.reviewedPage));
          await request.reviewedPage?.assertCurrent();
        },
        (delta) => stream.delta(delta),
        request.reviewedPage
          ? {
              beforeDispatch: () => {
                if (this.abandonedRequestId === request.requestId) throw new Error("The request was stopped before Send.");
                assertBatchRequestCurrent(request, this.projectStore.getOpenProjectContext(),
                  this.copilot.isModelAvailable(request.modelId));
                request.reviewedPage!.beforeDispatch();
              }
            }
          : undefined,
        (update) => stream.activity(update),
        typeof this.copilot.getTaskInstructions === "function" ? request.instructions : undefined,
        readOnlyPlan,
        request.projectId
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
      await this.assertResourceBytesCurrent(request, after, Boolean(request.reviewedPage));
      await request.reviewedPage?.assertCurrent();

      if (readOnlyPlan) {
        const planCandidate: ChatBatchCandidate = {
          message: result.message,
          candidateId: randomUUID(),
          requestId: request.requestId,
          projectId: request.projectId,
          projectVersion: request.projectVersion,
          editions: request.editions.map((target) => ({
            editionId: target.editionId,
            editionName: target.editionName,
            story: structuredClone(target.story),
            diff: []
          }))
        };
        stream.complete(result.message);
        return { candidate: planCandidate };
      }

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

        const preservedStory = preserveSavedCueComponentRefs(target.story, story);
        return {
          editionId,
          editionName: target.editionName,
          story: preservedStory,
          diff: buildStoryDiff(target.story, preservedStory)
        };
      });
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
        message: result.message,
        candidateId: randomUUID(),
        requestId: request.requestId,
        projectId: request.projectId,
        projectVersion: request.projectVersion,
        editions,
        projectFilePath: request.sourceFilePath,
        selectedResourceIds: [...request.selectedResourceIds],
        resourceDigest: request.resourceDigest,
        modelId: request.modelId,
        referenceIds: (request.references ?? []).map(({ referenceId }) => referenceId),
        referenceDigests: [...request.referenceDigests],
        resultDigest: digest(editions.map(({ editionId, story }) => ({ editionId, story }))),
        diffDigest: digest(editions.map(({ editionId, diff }) => ({ editionId, diff }))),
        before
      };
      const hasChanges = editions.some(({ diff }) => diff.length > 0);
      if (!request.refinement || hasChanges) {
        this.batchCandidate = record;
      } else {
        this.candidate = request.refinement.candidate;
        this.batchCandidate = request.refinement.batchCandidate;
      }
      let applied: ChatApplyResult | undefined;
      if (request.executionMode === "autopilot" && hasChanges) {
        if (this.abandonedRequestId === request.requestId) {
          throw new Error("The request was stopped. Data already sent cannot be recalled.");
        }
        await this.beforeAutopilotApply();
        if (this.abandonedRequestId === request.requestId) {
          throw new Error("The request was stopped. Data already sent cannot be recalled.");
        }
        applied = await this.applyBatchCandidateInternal(record.candidateId, request.requestId);
      }
      stream.complete(result.message);
      return {
        candidate: publicBatchCandidate(record),
        ...(applied ? { applied } : {})
      };
    } catch (error) {
      if (request.refinement && !readOnlyPlan) {
        this.candidate = request.refinement.candidate;
        this.batchCandidate = request.refinement.batchCandidate;
      }
      stream.fail(error);
      throw error;
    } finally {
      if (this.activeRequestId === request.requestId) {
        this.activeRequestId = undefined;
        this.activeRequestMode = undefined;
      }
      if (this.activeReviewedPageRequestId === request.requestId) {
        this.activeReviewedPageRequestId = undefined;
      }
      request.reviewedPage?.envelope.payload.representations.png?.data.fill(0);
      if (this.abandonedRequestId === request.requestId) {
        this.abandonedRequestId = undefined;
      }
      this.busy = false;
    }
  }

  private async assertResourceBytesCurrent(
    request: Pick<PreparedBatchRequest, "selectedResourceIds" | "resourceDigest" | "modelId">,
    context: ReturnType<ProjectStore["getOpenProjectContext"]>,
    skipAttachmentPreflight = false
  ): Promise<void> {
    const references = request.selectedResourceIds.map((id) => {
      const reference = context.project.references.find((item) => item.id === id);
      if (!reference) throw new Error("A selected resource was removed.");
      return reference;
    });
    const current = await prepareResourceContent(context.filePath, references, "story");
    const documents = current.attachments.filter((item) => item.mimeType === docxMimeType);
    if (documents.length && !skipAttachmentPreflight) {
      this.copilot.assertImageAttachments(request.modelId, documents);
    }

    if (digest(current) !== request.resourceDigest) {
      throw new Error("Selected resource bytes changed. Send again with the current context.");
    }
  }

  private async validatePackReferences(
    value: unknown,
  ): Promise<ProjectChatPackReference[]> {
    const references = z.array(projectChatPackReferenceSchema).max(32).parse(value ?? []);
    if (!references.length) return references;
    const choices = await this.listAcceptedPackReferences();
    for (const reference of references) {
      const match = choices.find((choice) =>
        choice.packId === reference.packId &&
        choice.version === reference.version);
      if (!match) {
        throw new Error(
          `Accepted Pack "${reference.name}" version ${reference.version} is no longer available.`,
        );
      }
      if (match.contentHash !== reference.contentHash ||
          match.name !== reference.name ||
          match.kind !== reference.kind) {
        throw new Error(
          `Accepted Pack "${reference.name}" version ${reference.version} changed. Choose it again.`,
        );
      }
    }
    return references.map((reference) => ({
      packId: reference.packId,
      version: reference.version,
      contentHash: reference.contentHash,
      name: reference.name,
      kind: reference.kind,
      ...(reference.summary ? { summary: reference.summary } : {}),
    }));
  }

  cancelPreparedBatchRequest(consentId: unknown): void {
    if (this.preparedBatch?.consentId === consentId) {
      this.preparedBatch = undefined;
    }
  }

  async sendPreparedRequest(consentId: unknown): Promise<ChatCandidate> {
    const { candidate } = await this.sendPreparedRequestInternal(consentId);
    return candidate;
  }

  private async sendPreparedRequestInternal(
    consentId: unknown
  ): Promise<{ candidate: ChatCandidate; applied?: ChatApplyResult }> {
    const request = this.prepared;
    if (this.busy || this.sessionResetPending || this.resourceBusy()) {
      throw new Error("The chat request is already running.");
    }
    if (!request || consentId !== request.consentId) {
      throw new Error("This send approval is missing or no longer active. Review the request again.");
    }
    const readOnlyPlan = request.executionMode === "plan";
    this.prepared = undefined;
    this.busy = true;
    this.activeRequestId = request.requestId;
    this.activeRequestMode = request.executionMode;
    const stream = this.startStream(request, [request.editionId]);
    let canvasOwnerCreated = false;
    try {
      const current = this.projectStore.getOpenProjectContext();
      await this.validatePackReferences(request.packReferences);
      await this.projectStore.assertCurrentVersion(request.projectVersion);
      if (
        current.filePath !== request.sourceFilePath ||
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
      if (request.demo) await this.assertDemoCurrent(request.demo, edition);
      if (!request.descriptionOnly &&
          typeof this.copilot.getTaskInstructions === "function" &&
          this.copilot.getTaskInstructions(request.demo ? "demo-action-mapping" : "demo-story-single", readOnlyPlan ? { readOnly: true } : undefined) !== request.instructions) {
        throw new Error("The shared browser or agent instructions changed after request preparation. Review the request again before sending.");
      }

      const generated = request.descriptionOnly
        ? await this.copilot.generateDescriptionChat(
            request.prompt, request.modelId, stream.delta, stream.activity, request.projectId
          )
        : await this.copilot.generateChat(
        request.prompt,
        request.modelId,
        request.reasoningEffort,
        stream.delta,
        readOnlyPlan ? undefined : this.canvasOwnerContext(request),
        stream.activity,
        typeof this.copilot.getTaskInstructions === "function" ? request.instructions : undefined,
        readOnlyPlan,
        request.projectId
      );
      canvasOwnerCreated = !request.descriptionOnly && !readOnlyPlan;
      if (this.abandonedRequestId === request.requestId) {
        throw new Error("The request was stopped. Data already sent cannot be recalled.");
      }
      if (readOnlyPlan) {
        await this.projectStore.assertCurrentVersion(request.projectVersion);
        const after = this.projectStore.getOpenProjectContext();
        if (
          after.filePath !== request.sourceFilePath ||
          after.project.id !== request.projectId ||
          after.version !== request.projectVersion
        ) {
          throw new Error("The project changed while the proposal was being generated. Reload and prepare a new request.");
        }
        const afterEdition = after.project.editions.find((item) => item.id === request.editionId);
        if (!afterEdition || JSON.stringify(afterEdition.story) !== JSON.stringify(request.sourceStory)) {
          throw new Error("The selected story changed while the proposal was being generated.");
        }
        const planCandidate: ChatCandidate = {
          message: generated.message,
          candidateId: randomUUID(),
          requestId: request.requestId,
          projectId: request.projectId,
          editionId: request.editionId,
          projectVersion: request.projectVersion,
          story: structuredClone(request.sourceStory),
          diff: []
        };
        if (request.demo) {
          await this.assertDemoCurrent(request.demo, afterEdition);
          planCandidate.demo = { manifest: request.demo.manifest, actions: demoActionReview(request.sourceStory, request.demo.manifest) };
        }
        stream.complete(planCandidate.message);
        return { candidate: planCandidate };
      }
      let story = preserveSavedCueComponentRefs(
        request.sourceStory,
        validateStory(generated.story)
      );
      if (request.demo) {
        if (generated.clarification) {
          this.assertDemoClarification(generated.clarification, request, story);
          story = structuredClone(request.sourceStory);
        } else {
          story = normalizeDemoProposal(request.sourceStory, story, request.demo.manifest, request.demo.rewrite);
        }
      }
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
        after.filePath !== request.sourceFilePath ||
        after.project.id !== request.projectId ||
        after.version !== request.projectVersion
      ) {
        throw new Error("The project changed while the proposal was being generated. Reload and prepare a new request.");
      }
      const afterEdition = after.project.editions.find((item) => item.id === request.editionId);
      if (!afterEdition || JSON.stringify(afterEdition.story) !== JSON.stringify(request.sourceStory)) {
        throw new Error("The selected story changed while the proposal was being generated.");
      }
      if (request.demo) await this.assertDemoCurrent(request.demo, afterEdition);

      if (request.refinement) {
        this.candidate = undefined;
        this.batchCandidate = undefined;
      }
      const diff = buildStoryDiff(request.sourceStory, story);
      if (request.demo && !generated.clarification && diff.length && !story.cues.some((cue) => cue.actions.length)) {
        throw new Error("The demo proposal needs at least one planned action.");
      }
      const candidateId = randomUUID();
      const record: CandidateRecord = {
        message: generated.message,
        candidateId,
        requestId: request.requestId,
        projectId: request.projectId,
        editionId: request.editionId,
        projectVersion: request.projectVersion,
        sourceFilePath: request.sourceFilePath,
        story,
        diff,
        ...(a2uiSurface ? { a2uiSurface } : {}),
        ...(a2uiUnavailable ? { a2uiUnavailable: true } : {}),
        beforeStory: structuredClone(request.sourceStory),
        beforeReviewState: afterEdition.reviewState,
        diffDigest: digest(diff),
        ...(request.demo ? { demo: {
          pin: request.demo.pin, manifest: request.demo.manifest, actions: demoActionReview(story, request.demo.manifest),
          ...(generated.clarification ? { clarification: generated.clarification } : {}),
        } } : {}),
        ...(request.demo && generated.clarification ? { originalClarification: generated.clarification } : {}),
        ...(request.descriptionOnly ? {
          descriptionOnly: { description: request.prompt }
        } : {})
      };
      if (!request.refinement || diff.length > 0) {
        this.candidate = record;
      } else {
        this.candidate = request.refinement.candidate;
        this.batchCandidate = request.refinement.batchCandidate;
      }
      let applied: ChatApplyResult | undefined;
      if (request.executionMode === "autopilot" && diff.length > 0) {
        if (request.demo) throw new Error("Prototype demo actions require explicit review and Apply.");
        if (this.abandonedRequestId === request.requestId) {
          throw new Error("The request was stopped. Data already sent cannot be recalled.");
        }
        await this.beforeAutopilotApply();
        if (this.abandonedRequestId === request.requestId) {
          throw new Error("The request was stopped. Data already sent cannot be recalled.");
        }
        applied = await this.applyCandidateInternal(record.candidateId, request.requestId);
      }
      stream.complete(record.message);
      return {
        candidate: publicCandidate(record),
        ...(applied ? { applied } : {})
      };
    } catch (error) {
      if (request.refinement && !readOnlyPlan) {
        this.candidate = request.refinement.candidate;
        this.batchCandidate = request.refinement.batchCandidate;
      }
      if (canvasOwnerCreated) {
        try {
          await this.copilot.retireCanvasOwner();
        } catch (cleanupError) {
          error = new AggregateError(
            [error, cleanupError],
            `${error instanceof Error ? error.message : String(error)} SDK canvas owner cleanup also failed.`
          );
        }
      }
      stream.fail(error);
      throw error;
    } finally {
      if (this.activeRequestId === request.requestId) {
        this.activeRequestId = undefined;
        this.activeRequestMode = undefined;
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

  private canvasOwnerContext(request: PreparedRequest): EditionCanvasOwnerContext {
    const sourceStory = structuredClone(request.sourceStory);
    return {
      requestId: request.requestId,
      projectId: request.projectId,
      projectVersion: request.projectVersion,
      editionId: request.editionId,
      sourceStory,
      isCurrent: () => {
        try {
          const current = this.projectStore.getOpenProjectContext();
          const edition = current.project.editions.find((item) => item.id === request.editionId);
          return current.filePath === request.sourceFilePath &&
            current.project.id === request.projectId &&
            current.version === request.projectVersion &&
            Boolean(edition && JSON.stringify(edition.story) === JSON.stringify(sourceStory));
        } catch {
          return false;
        }
      }
    };
  }

  private startStream(
    request: { requestId: string; projectId: string; projectVersion: string },
    editionIds: string[]
  ) {
    let sequence = 0;
    let terminal = false;
    const emit = (event: ChatStreamPayload) => {
      try {
        this.onStream({
          agent: "Demo",
          requestId: request.requestId,
          binding: {
            kind: "demo-project",
            projectId: request.projectId,
            projectVersion: request.projectVersion,
            editionIds,
          },
          sequence: ++sequence,
          ...event,
        });
      } catch (error) {
        console.error("Chat stream delivery failed:", { requestId: request.requestId, error });
      }
    };
    emit({ type: "start" });
    return {
      delta: (delta: string) => {
        if (!terminal && this.activeRequestId === request.requestId && this.abandonedRequestId !== request.requestId) {
          emit({ type: "delta", delta });
        }
      },
      activity: (update: PackChatActivityUpdate) => {
        if (!terminal && this.activeRequestId === request.requestId && this.abandonedRequestId !== request.requestId) {
          emit(update);
        }
      },
      complete: (message: string) => {
        if (!terminal) { terminal = true; emit({ type: "complete", message }); }
      },
      fail: (error: unknown) => {
        if (terminal) return;
        terminal = true;
        emit(this.abandonedRequestId === request.requestId
          ? { type: "cancelled" }
          : { type: "error", message: copilotErrorMessage(error) });
      }
    };
  }

  async refreshCandidate(candidateId: unknown): Promise<ChatCandidate> {
    if (this.busy || this.resourceBusy()) {
      throw new Error("Wait for the current chat request or save to finish.");
    }
    const candidate = this.requireCandidate(candidateId);
    const current = this.projectStore.getOpenProjectContext();
    await this.projectStore.assertCurrentVersion(current.version);
    if (current.filePath !== candidate.sourceFilePath || current.project.id !== candidate.projectId) {
      this.candidate = undefined;
      throw new Error(candidate.descriptionOnly
        ? "The project or its description changed. Prepare a new description-only draft."
        : "This proposal is stale. Reload the project and prepare a new consented request.");
    }
    if (candidate.descriptionOnly && current.project.description !== candidate.descriptionOnly.description) {
      this.candidate = undefined;
      throw new Error("The project or its description changed. Prepare a new description-only draft.");
    }
    const edition = current.project.editions.find((item) => item.id === candidate.editionId);
    if (!edition || (
      JSON.stringify(edition.story) !== JSON.stringify(candidate.beforeStory) &&
      (!candidate.descriptionOnly || current.version === candidate.projectVersion)
    )) {
      this.candidate = undefined;
      throw new Error("The selected story changed. Prepare a new consented request.");
    }
    if (candidate.demo?.pin) await this.assertDemoCurrent({ pin: candidate.demo.pin, manifest: candidate.demo.manifest, rewrite: false }, edition);
    const diff = buildStoryDiff(candidate.beforeStory, candidate.story);
    if (
      digest(diff) !== candidate.diffDigest ||
      JSON.stringify(candidate.story) !== JSON.stringify(validateStory(candidate.story))
    ) {
      this.candidate = undefined;
      throw new Error("The displayed change proposal is invalid. Prepare a new consented request.");
    }
    if (current.version !== candidate.projectVersion && !candidate.demo) {
      candidate.beforeStory = structuredClone(edition.story);
      candidate.beforeReviewState = edition.reviewState;
      candidate.projectVersion = current.version;
      candidate.diff = buildStoryDiff(candidate.beforeStory, candidate.story);
      candidate.diffDigest = digest(candidate.diff);
      delete candidate.a2uiSurface;
    }
    if (current.version !== candidate.projectVersion && candidate.demo) {
      this.candidate = undefined;
      throw new Error("The project changed. Prepare a new demo proposal.");
    }
    return publicCandidate(candidate);
  }

  async editDemoProposal(candidateId: unknown, cueId: unknown, actionId: unknown, interactionId: unknown,
    input?: PrototypeInteractionInput): Promise<ChatCandidate> {
    if (this.busy || this.resourceBusy()) throw new Error("Wait for the current chat request or save to finish.");
    const candidate = this.requireCandidate(candidateId);
    if (!candidate.demo?.pin) throw new Error("This proposal does not belong to a Prototype demo.");
    if (typeof cueId !== "string" || typeof actionId !== "string" || typeof interactionId !== "string") {
      throw new Error("Choose a cue, action, and interaction.");
    }
    const context = this.projectStore.getOpenProjectContext();
    await this.projectStore.assertCurrentVersion(candidate.projectVersion);
    const edition = context.project.editions.find((item) => item.id === candidate.editionId);
    if (context.version !== candidate.projectVersion || !edition ||
        JSON.stringify(edition.story) !== JSON.stringify(candidate.beforeStory)) {
      throw new Error("The demo proposal is stale. Prepare a new proposal.");
    }
    await this.assertDemoCurrent({ pin: candidate.demo.pin, manifest: candidate.demo.manifest, rewrite: false }, edition);
    const story = structuredClone(candidate.story);
    const cue = story.cues.find((item) => item.id === cueId);
    const action = cue?.actions.find((item) => item.id === actionId);
    if (!cue || !action || action.kind === "hold") throw new Error("Choose a targeted action in this proposal.");
    if (interactionId) {
      const interaction = candidate.demo.manifest.interactions.find((item) =>
        item.screenId === cue.prototypeScreenId && item.interactionId === interactionId);
      if (!interaction || interaction.kind !== action.kind) throw new Error("Choose an interaction available for this action.");
      if (!demoInputValid(input, interaction.input)) throw new Error("Enter valid input for this interaction.");
      action.target = interaction.target;
      action.prototypeInteraction = { interactionId, ...(input !== undefined ? { input } : {}) };
    } else {
      delete action.target;
      delete action.prototypeInteraction;
    }
    candidate.story = normalizeDemoProposal(candidate.beforeStory, story, candidate.demo.manifest, true, false);
    if (candidate.demo.clarification?.cueId === cueId && interactionId) delete candidate.demo.clarification;
    if (!interactionId && candidate.originalClarification?.cueId === cueId) candidate.demo.clarification = candidate.originalClarification;
    candidate.diff = buildStoryDiff(candidate.beforeStory, candidate.story);
    candidate.diffDigest = digest(candidate.diff);
    candidate.demo.actions = demoActionReview(candidate.story, candidate.demo.manifest);
    return publicCandidate(candidate);
  }

  async refreshBatchCandidate(candidateId: unknown): Promise<ChatBatchCandidate> {
    if (this.busy || this.resourceBusy()) {
      throw new Error("Wait for the current chat request or save to finish.");
    }
    const candidate = this.requireBatchCandidate(candidateId);
    const current = this.projectStore.getOpenProjectContext();
    try {
      await this.projectStore.assertCurrentVersion(candidate.projectVersion);
      await this.assertResourceBytesCurrent(candidate, current);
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
      delete candidate.a2uiSurface;
      throw new Error("The project changed. Prepare a new proposal before using this action.");
    }
    const edition = context.project.editions.find((item) => item.id === candidate.editionId);
    if (
      context.filePath !== candidate.sourceFilePath ||
      context.project.id !== candidate.projectId ||
      context.version !== candidate.projectVersion ||
      !edition ||
      JSON.stringify(edition.story) !== JSON.stringify(candidate.beforeStory)
    ) {
      delete candidate.a2uiSurface;
      throw new Error("The project changed. Prepare a new proposal before using this action.");
    }
    return {
      action: action as A2UIChatAction,
      projectId: candidate.projectId,
      editionId: candidate.editionId
    };
  }

  discardCandidate(candidateId: unknown): void {
    if (this.busy || this.sendPreparing) {
      throw new Error("Wait for the current chat request to finish.");
    }
    if (this.busy || this.resourceBusy()) {
      throw new Error("Wait for the current chat request or save to finish.");
    }
    this.requireCandidate(candidateId);
    this.candidate = undefined;
  }

  discardBatchCandidate(candidateId: unknown): void {
    if (this.busy || this.sendPreparing) {
      throw new Error("Wait for the current chat request to finish.");
    }
    if (this.busy || this.resourceBusy()) {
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

  async applyCandidate(candidateId: unknown): Promise<ChatApplyResult> {
    if (this.busy || this.sendPreparing || this.sessionResetPending || this.resourceBusy()) {
      throw new Error("Wait for the current save to finish.");
    }
    this.busy = true;
    try {
      return await this.applyCandidateInternal(candidateId);
    } finally {
      this.busy = false;
    }
  }

  private async applyCandidateInternal(
    candidateId: unknown,
    activeRequestId?: string
  ): Promise<ChatApplyResult> {
    const candidate = this.requireCandidate(candidateId);
    const context = this.projectStore.getOpenProjectContext();
    if (context.filePath !== candidate.sourceFilePath || context.project.id !== candidate.projectId) {
      this.candidate = undefined;
      throw new Error(candidate.descriptionOnly
        ? "The project or its description changed. Prepare a new description-only draft."
        : "The change proposal belongs to a different project file. Prepare a new request.");
    }
    if (candidate.descriptionOnly) {
      await this.projectStore.assertCurrentVersion(context.version);
      if (context.project.description !== candidate.descriptionOnly.description) {
        this.candidate = undefined;
        throw new Error("The project or its description changed. Prepare a new description-only draft.");
      }
      if (context.version !== candidate.projectVersion) {
        throw new Error("The plan changed since this comparison. Review the refreshed comparison and apply again.");
      }
    } else {
      await this.projectStore.assertCurrentVersion(candidate.projectVersion);
      if (context.project.id !== candidate.projectId || context.version !== candidate.projectVersion) {
        throw new Error("The change proposal is stale. Reload the project and review a fresh comparison.");
      }
    }
    const edition = context.project.editions.find((item) => item.id === candidate.editionId);
    if (candidate.demo?.pin && edition) await this.assertDemoCurrent({ pin: candidate.demo.pin, manifest: candidate.demo.manifest, rewrite: false }, edition);
    if (candidate.demo?.clarification) throw new Error("Choose a control for the ambiguous cue before applying.");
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
    if (candidate.demo) {
      const proposed = { ...edition, story: candidate.story };
      const proposalProblems = demoMappingProblems(proposed, candidate.demo.manifest);
      if (proposalProblems.length) throw new Error(proposalProblems[0]);
    }

    const next = structuredClone(context.project);
    const nextEdition = next.editions.find((item) => item.id === candidate.editionId);
    if (!nextEdition) {
      throw new Error("The selected edition no longer exists.");
    }
    nextEdition.story = validateStory(candidate.story);
    nextEdition.reviewState = "draft";
    if (!this.authorizeProjectApply) {
      throw new Error("Project change authorization is unavailable.");
    }
    const facts: ProjectApplyPermissionFacts = {
      kind: "project.apply",
      format: "story-v1",
      projectId: candidate.projectId,
      targetIds: [candidate.editionId],
      currentTargetIds: context.project.editions.map((item) => item.id),
      expectedRevision: candidate.projectVersion,
      currentRevision: context.version,
      proposalDigestValid: true
    };
    await this.authorizeProjectApply(candidate.projectId, facts, () => {
      if (activeRequestId && this.abandonedRequestId === activeRequestId) return false;
      const current = this.projectStore.getOpenProjectContext();
      return this.candidate === candidate &&
        current.filePath === candidate.sourceFilePath &&
        current.project.id === candidate.projectId &&
        current.version === candidate.projectVersion;
    });
    if (activeRequestId && this.abandonedRequestId === activeRequestId) {
      throw new Error("The request was stopped. Data already sent cannot be recalled.");
    }
    await this.projectStore.assertCurrentVersion(candidate.projectVersion);
    if (candidate.demo?.pin) {
      const currentEdition = this.projectStore.getOpenProjectContext().project.editions.find((item) => item.id === candidate.editionId);
      if (!currentEdition) throw new Error("The selected edition no longer exists.");
      await this.assertDemoCurrent({ pin: candidate.demo.pin, manifest: candidate.demo.manifest, rewrite: false }, currentEdition);
    }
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
  }

  async applyBatchCandidate(candidateId: unknown): Promise<ChatApplyResult> {
    if (this.busy || this.sendPreparing || this.sessionResetPending || this.resourceBusy()) {
      throw new Error("Wait for the current save to finish.");
    }
    this.busy = true;
    try {
      return await this.applyBatchCandidateInternal(candidateId);
    } finally {
      this.busy = false;
    }
  }

  private async applyBatchCandidateInternal(
    candidateId: unknown,
    activeRequestId?: string
  ): Promise<ChatApplyResult> {
    const candidate = this.requireBatchCandidate(candidateId);
    try {
      const context = this.projectStore.getOpenProjectContext();
      await this.projectStore.assertCurrentVersion(candidate.projectVersion);
      await this.assertResourceBytesCurrent(candidate, context);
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
      if (!this.authorizeProjectApply) {
        throw new Error("Project change authorization is unavailable.");
      }
      const facts: ProjectApplyPermissionFacts = {
        kind: "project.apply",
        format: "story-v1",
        projectId: candidate.projectId,
        targetIds: candidate.editions.map((edition) => edition.editionId),
        currentTargetIds: context.project.editions.map((item) => item.id),
        expectedRevision: candidate.projectVersion,
        currentRevision: context.version,
        proposalDigestValid: true
      };
      await this.authorizeProjectApply(candidate.projectId, facts, () => {
        if (activeRequestId && this.abandonedRequestId === activeRequestId) return false;
        const current = this.projectStore.getOpenProjectContext();
        return this.batchCandidate === candidate &&
          current.filePath === candidate.projectFilePath &&
          current.project.id === candidate.projectId &&
          current.version === candidate.projectVersion;
      });
      if (activeRequestId && this.abandonedRequestId === activeRequestId) {
        throw new Error("The request was stopped. Data already sent cannot be recalled.");
      }
      await this.projectStore.assertCurrentVersion(candidate.projectVersion);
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
      }
      throw error;
    }
  }

  async undoChange(undoId: unknown): Promise<ChatUndoResult> {
    if (this.busy || this.sendPreparing || this.sessionResetPending || this.resourceBusy()) {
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
    if (this.busy || this.sendPreparing || this.sessionResetPending || this.resourceBusy()) {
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
    if (this.candidate) delete this.candidate.a2uiSurface;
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

  private async demoManifest(pin: PrototypeVersionRef): Promise<DemoManifest> {
    if (!this.loadDemoApplied) throw new Error("Applied Prototype stage loading is unavailable.");
    const applied = await this.loadDemoApplied(pin);
    if (applied.prototypeId !== pin.prototypeId || applied.revision !== pin.revision || applied.contentHash !== pin.contentHash) {
      throw new Error("The applied Prototype stage does not match this Edition.");
    }
    return parseDemoManifest(applied.manifest);
  }

  private async assertDemoCurrent(demo: { pin: PrototypeVersionRef; manifest: DemoManifest; rewrite: boolean }, edition: import("../shared/model.js").Edition): Promise<void> {
    if (JSON.stringify(edition.prototypeVersionRef) !== JSON.stringify(demo.pin)) {
      throw new Error("The Edition Prototype pin changed. Prepare a new demo proposal.");
    }
    const manifest = await this.demoManifest(demo.pin);
    if (JSON.stringify(manifest) !== JSON.stringify(demo.manifest)) {
      throw new Error("The pinned Prototype interactions changed. Prepare a new demo proposal.");
    }
  }

  private assertDemoClarification(clarification: DemoClarification, request: PreparedRequest, story: Story): void {
    const cue = story.cues.find((item) => item.id === clarification.cueId);
    if (!cue || !request.demo) throw new Error("The clarification must identify a cue in the proposed Story.");
    let expectedScreen = request.demo.manifest.initialScreenId;
    for (const item of story.cues) {
      if (item.id === cue.id) break;
      for (const action of item.actions) {
        const mapping = item.prototypeScreenId && action.prototypeInteraction
          ? request.demo.manifest.interactions.find((interaction) => interaction.screenId === item.prototypeScreenId &&
            interaction.interactionId === action.prototypeInteraction?.interactionId && interaction.target === action.target &&
            interaction.kind === action.kind) : undefined;
        if (mapping?.destinationScreenId) expectedScreen = mapping.destinationScreenId;
      }
    }
    if (!clarification.choices.every((choice) => request.demo!.manifest.interactions.some((item) =>
      item.screenId === (cue.prototypeScreenId ?? expectedScreen) && item.interactionId === choice.interactionId && item.target === choice.target))) {
      throw new Error(`Cue "${cue.id}" has an unsupported clarification choice.`);
    }
  }
}

function demoNarrationRewrite(message: string): boolean {
  const noun = String.raw`(?:narration|narrations|wording|spoken(?: text)?|voiceover|script)`;
  const verb = String.raw`(?:rewrite|reword|change|revise|replace|update)`;
  const article = String.raw`(?:(?:the|existing|current|saved|original|same)\s+)*`;
  const negative = new RegExp(String.raw`\b(?:do not|don't|never|not|without)\s+(?:${verb}\s+${article})?${noun}\b|\b(?:keep|preserve|retain|leave)\s+${article}${noun}\b`, "iu");
  const positive = new RegExp(String.raw`\b${verb}\s+${article}${noun}\b|\b${noun}\s+(?:should\s+|must\s+)?(?:be\s+)?${verb}\b`, "iu");
  return message.split(/[.!?;]|\bbut\b/iu).some((clause) => !negative.test(clause) && positive.test(clause));
}

function withoutSourceStory(request: PreparedRequest): ChatRequestPreview {
  const {
    executionMode: _executionMode,
    sourceStory: _sourceStory,
    sourceFilePath: _sourceFilePath,
    descriptionOnly: _descriptionOnly,
    demo: _demo,
    ...preview
  } = request;
  return preview;
}

function withoutBatchConsent(request: PreparedBatchRequest): ChatBatchRequestPreview {
  const {
    executionMode: _executionMode,
    sourceFilePath: _sourceFilePath,
    sourceReviewStates: _sourceReviewStates,
    referenceDigests: _referenceDigests,
    selectedResourceIds: _selectedResourceIds,
    resourceDigest: _resourceDigest,
    attachments: _attachments,
    resourceInputs: _resourceInputs,
    reviewedPage: _reviewedPage,
    reviewedPagePrompt: _reviewedPagePrompt,
    reviewedPagePending: _reviewedPagePending,
    ...preview
  } = request;
  return structuredClone({ ...preview,
    ...(request.selectedResourceIds.length ? { attachments: request.attachments, resourceInputs: request.resourceInputs } : {}) });
}

function publicCandidate(candidate: CandidateRecord): ChatCandidate {
  return {
    message: candidate.message,
    candidateId: candidate.candidateId,
    requestId: candidate.requestId,
    projectId: candidate.projectId,
    editionId: candidate.editionId,
    projectVersion: candidate.projectVersion,
    story: structuredClone(candidate.story),
    diff: structuredClone(candidate.diff),
    ...(candidate.a2uiSurface ? { a2uiSurface: structuredClone(candidate.a2uiSurface) } : {}),
    ...(candidate.a2uiUnavailable ? { a2uiUnavailable: true } : {}),
    ...(candidate.demo ? { demo: { manifest: candidate.demo.manifest, actions: candidate.demo.actions,
      ...(candidate.demo.clarification ? { clarification: candidate.demo.clarification } : {}) } } : {})
  };
}

function publicBatchCandidate(candidate: BatchCandidateRecord): ChatBatchCandidate {
  return {
    message: candidate.message,
    candidateId: candidate.candidateId,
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
    (!modelAvailable && !request.reviewedPagePending && !request.reviewedPage)
  ) {
    throw new Error("The project, target editions, model, or saved version changed. Review the request again.");
  }
  if (
    request.editions.length < 1 ||
    (request.editions.length === 1 && !request.references?.length &&
      !request.reviewedPagePending && !request.reviewedPage) ||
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
  assertReferenceContextAvailable(context.project, (request.references ?? [])
    .filter((item) => !request.selectedResourceIds.includes(item.referenceId) &&
      !(request.reviewedPage && item.referenceId.startsWith(`reviewed-page-${request.requestId}-`))));
  const payload = {
    message: request.message,
    editions: request.editions.map(({ editionId, story }) => ({ editionId, story })),
    ...(request.references ? { references: request.references } : {}),
    ...(request.history?.length ? { history: request.history } : {}),
    ...(request.proposal ? { proposal: request.proposal } : {}),
    ...(request.executionMode !== "interactive" ? { mode: request.executionMode } : {}),
    ...(request.reviewedPagePrompt ? { reviewedPage: request.reviewedPagePrompt } : {})
  };
  const referenceDigests = (request.references ?? []).map((reference) => digest(reference));
  if (
    request.prompt !== JSON.stringify(payload) ||
    JSON.stringify(referenceDigests) !== JSON.stringify(request.referenceDigests)
  ) {
    throw new Error("The prepared batch request changed. Review and prepare it again.");
  }
}

function sameEditionScope(left: readonly string[], right: readonly string[]): boolean {
  const first = [...left].sort();
  const second = [...right].sort();
  return first.length === second.length && first.every((id, index) => id === second[index]);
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
    } else if (reference.representation.type !== "text" || saved.notes !== reference.representation.content) {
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

function pagePayloadDigest(payload: ReviewedPageEnvelopeV3["payload"]): string {
  return sha256(canonicalJson({
    representations: {
      ...(payload.representations.text !== undefined
        ? { text: payload.representations.text } : {}),
      ...(payload.representations.png ? {
        png: {
          data: Buffer.from(payload.representations.png.data).toString("base64"),
          mimeType: payload.representations.png.mimeType,
          sha256: payload.representations.png.sha256,
          byteLength: payload.representations.png.byteLength,
          pixelWidth: payload.representations.png.pixelWidth,
          pixelHeight: payload.representations.png.pixelHeight
        }
      } : {})
    },
    provenance: payload.provenance
  }));
}
