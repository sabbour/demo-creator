import { z } from "zod";
import type { ResumeSessionOptions } from "@microsoft/copilot-sdk";
import type { A2UIChatAction, A2UIChatSurface } from "./a2ui.js";
import type { DemoProject, Story } from "./model.js";
import { normalizeGeneratedStory, validateStory } from "./validation.js";
import { packHashSchema, packIdSchema, packTextSchema, packVersionSchema } from "./packs.js";
import { prototypeInteractionManifestSchemaV1 } from "./prototype-stage.js";
import { demoActionReview, type DemoManifest } from "./demo-actions.js";

export const chatRoles = ["user", "assistant"] as const;
export const chatExecutionModes = ["interactive", "plan", "autopilot"] as const;
export const chatExecutionModeSchema = z.enum(chatExecutionModes);
export type ChatExecutionMode = z.infer<typeof chatExecutionModeSchema>;

export function parseChatExecutionMode(value: unknown): ChatExecutionMode {
  if (value === undefined) return "interactive";
  return chatExecutionModeSchema.parse(value);
}

export const chatOutcomes = [
  "pending",
  "sent",
  "not-sent",
  "candidate",
  "superseded",
  "applied",
  "discarded",
  "undone",
  "failed",
  "interrupted",
  "historical"
] as const;
export const chatDeliveryOutcomes = ["pending", "sent", "not-sent", "failed", "interrupted", "historical"] as const;
export const chatCardKinds = ["suggestion", "choice", "send-consent", "candidate-diff", "deep-link"] as const;
export const canvasTypes = ["project", "references", "edition"] as const;

const nonBlank = z.string().min(1).refine((value) => value.trim().length > 0);

export interface ChatHistoryEntry {
  id: string;
  role: (typeof chatRoles)[number];
  text: string;
  createdAt: string;
  outcome: (typeof chatOutcomes)[number];
  cardKind?: (typeof chatCardKinds)[number] | undefined;
  sessionId?: string | undefined;
  targetEditionIds?: string[] | undefined;
  requestId?: string | undefined;
  deliveryOutcome?: (typeof chatDeliveryOutcomes)[number] | undefined;
}

export interface ChatSession {
  id: string;
  editionIds: string[];
  archived: boolean;
  parentChatId?: string | undefined;
  agentTaskId?: string | undefined;
  parentSessionId?: string | undefined;
  agentStatus?: "running" | "idle" | "completed" | "failed" | "cancelled" | "interrupted" | undefined;
  agentRevision?: number | undefined;
  updatedAt?: string | undefined;
  label?: string | undefined;
  description?: string | undefined;
}

export interface ProjectCopilotSessionBinding {
  id: string;
  projectId: string;
  projectFilePath: string;
  created: boolean;
  openCanvases: NonNullable<NonNullable<ResumeSessionOptions["canvases"]>["open"]>;
  canvasBindings?: Record<string, string>;
}

export interface CanvasContext {
  instanceId: string;
  type: (typeof canvasTypes)[number];
  projectId: string;
  editionId?: string | undefined;
  selectedCueId?: string | undefined;
  selectedActionId?: string | undefined;
}

export interface ChatUiState {
  schemaVersion: 2;
  projectId: string;
  projectVersion: string;
  parentChatId?: string | undefined;
  selectedConversationId?: string | undefined;
  recipientId?: string | undefined;
  conversationRevision?: number | undefined;
  messages: ChatHistoryEntry[];
  sessions: ChatSession[];
  copilotSession?: ProjectCopilotSessionBinding | undefined;
  canvases: CanvasContext[];
  activeCanvasInstanceId: string | null;
  selectedEditionId: string | null;
}

export interface ChatRequestPreview {
  requestId: string;
  consentId: string;
  projectId: string;
  editionId: string;
  editionName: string;
  projectVersion: string;
  modelId: string;
  prompt: string;
  instructions: string;
  responseSchema: Record<string, unknown>;
  reasoningEffort?: string;
  contextWindowTokens?: number;
  mode?: ChatExecutionMode;
  packReferences?: ProjectChatPackReference[];
}

export type ChatRequestDetails = Omit<ChatRequestPreview, "consentId">;

export interface ChatSendResult {
  candidate: ChatCandidate;
  details: ChatRequestDetails;
  mode?: ChatExecutionMode;
  applied?: ChatApplyResult;
  metadataError?: string;
}

export interface ChatCandidate {
  message: string;
  candidateId: string;
  requestId: string;
  projectId: string;
  editionId: string;
  projectVersion: string;
  story: Story;
  diff: StoryDiffEntry[];
  a2uiSurface?: A2UIChatSurface;
  a2uiUnavailable?: boolean;
  demo?: { manifest: DemoManifest; actions: ReturnType<typeof demoActionReview>; clarification?: DemoClarification };
}

export interface DemoClarification {
  cueId: string;
  message: string;
  choices: Array<{ interactionId: string; target: string }>;
}

export interface ChatA2UIActionAuthorization {
  action: A2UIChatAction;
  projectId: string;
  editionId: string;
}

export interface ChatApplyResult {
  snapshot: { project: DemoProject; version: string };
  warnings: string[];
  undoId: string;
}

export interface ChatUndoResult {
  snapshot: { project: DemoProject; version: string };
  warnings: string[];
}

export type ChatReferenceRepresentation =
  | { type: "resource" }
  | { type: "text"; content: string }
  | { type: "url"; url: string }
  | { type: "attachment"; mimeType: string; sha256: string; byteLength?: number | undefined; displayName?: string | undefined; conversion?: string | undefined };

export interface ChatReferenceContext {
  referenceId: string;
  representation: ChatReferenceRepresentation;
}

export interface ChatBatchPromptPayload {
  message: string;
  editions: Array<{ editionId: string; story: Story }>;
  references?: ChatReferenceContext[];
  packReferences?: ProjectChatPackReference[];
  history?: ChatConversationTurn[];
  proposal?: { editions: Array<{ editionId: string; story: Story }> };
  mode?: ChatExecutionMode;
}

export interface ChatConversationTurn {
  role: (typeof chatRoles)[number];
  text: string;
}

export interface ChatSinglePromptPayload {
  message: string;
  story: Story;
  history?: ChatConversationTurn[];
  proposal?: { story: Story };
  mode?: ChatExecutionMode;
  packReferences?: ProjectChatPackReference[];
  demo?: { manifest: DemoManifest; rewriteNarration: boolean; goalPath?: { screenId: string; interactionId: string }[] | undefined };
}

export interface ProjectChatPackReference {
  packId: string;
  version: string;
  contentHash: string;
  name: string;
  kind: "icon-collection" | "component-pack";
  summary?: string | undefined;
}

export const projectChatPackReferenceSchema = z.strictObject({
  packId: packIdSchema,
  version: packVersionSchema,
  contentHash: packHashSchema,
  name: packTextSchema,
  kind: z.enum(["icon-collection", "component-pack"]),
  summary: z.string().max(1000).optional(),
});

export interface ReviewedPageChatContextV3 {
  payloadSha256: string;
  provenance: {
    source: { origin: string; path: string };
    captureStartedAt: string;
    capturedAt: string;
    viewport: { widthCss: number; heightCss: number; dpr: number };
    coverage: "viewport-only";
    omissions: Array<"cross-origin-frame" | "form-value" | "canvas">;
    contextLabel?: string | undefined;
  };
  text?: string | undefined;
  png?: {
    mimeType: "image/png";
    sha256: string;
    byteLength: number;
    pixelWidth: number;
    pixelHeight: number;
    attachmentIndex: number;
  } | undefined;
}

export interface ReviewedPageChatBatchPromptPayload extends ChatBatchPromptPayload {
  reviewedPage: ReviewedPageChatContextV3;
}

export interface ChatBatchRequestTarget {
  editionId: string;
  editionName: string;
  story: Story;
}

export interface ChatBatchRequestPreview {
  resourceInputs?: import("./resources.js").ResourcePayload[];
  attachments?: import("./resources.js").ResourceBlob[];
  requestId: string;
  consentId: string;
  projectId: string;
  projectVersion: string;
  modelId: string;
  message: string;
  editions: ChatBatchRequestTarget[];
  references?: ChatReferenceContext[];
  prompt: string;
  instructions: string;
  responseSchema: Record<string, unknown>;
  reasoningEffort?: string;
  contextWindowTokens?: number;
  mode?: ChatExecutionMode;
  packReferences?: ProjectChatPackReference[];
}

export type ChatBatchRequestDetails = Omit<ChatBatchRequestPreview, "consentId">;

export interface ChatBatchCandidateEdition {
  editionId: string;
  editionName: string;
  story: Story;
  diff: StoryDiffEntry[];
}

export interface ChatBatchCandidate {
  message: string;
  candidateId: string;
  requestId: string;
  projectId: string;
  projectVersion: string;
  editions: ChatBatchCandidateEdition[];
}

export interface ChatBatchSendResult {
  candidate: ChatBatchCandidate;
  details: ChatBatchRequestDetails;
  mode?: ChatExecutionMode;
  applied?: ChatApplyResult;
  sessionId?: string;
  assistantMessageId?: string;
  metadataError?: string;
}

const referenceRepresentationSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("resource") }).strict(),
  z.object({ type: z.literal("text"), content: z.string().min(1) }).strict(),
  z.object({
    type: z.literal("url"),
    url: nonBlank.refine(isHttpUrl, "Reference URLs must use HTTP or HTTPS.")
  }).strict(),
  z.object({
    type: z.literal("attachment"),
    mimeType: nonBlank,
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    byteLength: z.number().int().nonnegative().optional(),
    displayName: nonBlank.optional(),
    conversion: nonBlank.optional()
  }).strict()
]);

const chatBatchPromptShape = {
  message: z.string().min(1).max(12000),
  editions: z.array(z.object({
    editionId: nonBlank,
    story: z.unknown()
  }).strict()).min(1),
  history: z.array(z.object({
    role: z.enum(chatRoles),
    text: z.string().min(1).max(16_000)
  }).strict()).max(40).optional(),
  proposal: z.object({
    editions: z.array(z.object({
      editionId: nonBlank,
      story: z.unknown()
    }).strict()).min(1)
  }).strict().optional(),
  references: z.array(z.object({
    referenceId: nonBlank,
    representation: referenceRepresentationSchema
  }).strict()).optional(),
  packReferences: z.array(projectChatPackReferenceSchema).max(32).optional(),
  mode: chatExecutionModeSchema.optional()
};

const hasBatchContext = (value: {
  editions: unknown[];
  references?: unknown[] | undefined;
  packReferences?: unknown[] | undefined;
}) =>
  value.editions.length > 1 || Boolean(value.references?.length || value.packReferences?.length);

const chatBatchPromptBaseSchema = z.object(chatBatchPromptShape).strict();
const chatBatchPromptSchema = chatBatchPromptBaseSchema.refine(
  hasBatchContext,
  "A one-edition batch requires at least one selected Reference."
);

const reviewedPageChatContextSchema = z.object({
  payloadSha256: z.string().regex(/^[a-f0-9]{64}$/),
  provenance: z.object({
    source: z.object({
      origin: z.string().url().refine((value) => {
        const origin = new URL(value);
        return origin.protocol === "https:" ||
          (origin.protocol === "http:" &&
            (origin.hostname === "localhost" || origin.hostname === "127.0.0.1"));
      }),
      path: z.string().min(1)
    }).strict(),
    captureStartedAt: z.string().datetime({ offset: true }),
    capturedAt: z.string().datetime({ offset: true }),
    viewport: z.object({
      widthCss: z.number().finite().positive(),
      heightCss: z.number().finite().positive(),
      dpr: z.number().finite().positive()
    }).strict(),
    coverage: z.literal("viewport-only"),
    omissions: z.array(z.enum(["cross-origin-frame", "form-value", "canvas"])),
    contextLabel: z.string().optional()
  }).strict(),
  text: z.string().optional(),
  png: z.object({
    mimeType: z.literal("image/png"),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    byteLength: z.number().int().positive(),
    pixelWidth: z.number().int().positive(),
    pixelHeight: z.number().int().positive(),
    attachmentIndex: z.number().int().nonnegative()
  }).strict().optional()
}).strict().refine(
  (value) => value.text !== undefined || value.png !== undefined,
  "A reviewed page must include text or an image."
);

const reviewedPageChatBatchPromptSchema = z.object({
  ...chatBatchPromptShape,
  reviewedPage: reviewedPageChatContextSchema
}).strict();

export function validateChatBatchPrompt(value: unknown): ChatBatchPromptPayload {
  return normalizeChatBatchPrompt(chatBatchPromptSchema.parse(value));
}

const chatSinglePromptSchema = z.object({
  message: z.string().min(1).max(12_000),
  story: z.unknown(),
  history: z.array(z.object({
    role: z.enum(chatRoles),
    text: z.string().min(1).max(16_000)
  }).strict()).max(40).optional(),
  proposal: z.object({ story: z.unknown() }).strict().optional(),
  packReferences: z.array(projectChatPackReferenceSchema).max(32).optional(),
  demo: z.strictObject({
    manifest: prototypeInteractionManifestSchemaV1, rewriteNarration: z.boolean(),
    goalPath: z.array(prototypeInteractionManifestSchemaV1.shape.interactions.element.pick({
      screenId: true, interactionId: true,
    })).optional(),
  }).optional(),
  mode: chatExecutionModeSchema.optional()
}).strict();

export function validateChatSinglePrompt(value: unknown): ChatSinglePromptPayload {
  const parsed = chatSinglePromptSchema.parse(value);
  return {
    message: parsed.message,
    story: validateStory(parsed.story),
    ...(parsed.history ? { history: validateConversationHistory(parsed.history) } : {}),
    ...(parsed.proposal ? { proposal: { story: validateStory(parsed.proposal.story) } } : {}),
    ...(parsed.packReferences?.length ? {
      packReferences: parsed.packReferences.map((reference) => ({
        ...reference,
        ...(reference.summary ? { summary: reference.summary } : {}),
      })),
    } : {}),
    ...(parsed.demo ? { demo: parsed.demo } : {}),
    ...(parsed.mode ? { mode: parsed.mode } : {})
  };
}

function validateConversationHistory(history: ChatConversationTurn[]): ChatConversationTurn[] {
  let characters = 0;
  for (const turn of history) characters += turn.text.length;
  if (characters > 48_000) {
    throw new Error("Chat history cannot exceed 48,000 characters.");
  }
  return history.map(({ role, text }) => ({ role, text }));
}

export function validateReviewedPagePreparationPrompt(value: unknown): ChatBatchPromptPayload {
  return normalizeChatBatchPrompt(chatBatchPromptBaseSchema.parse(value));
}

function normalizeChatBatchPrompt(
  parsed: z.infer<typeof chatBatchPromptBaseSchema>
): ChatBatchPromptPayload {
  if (!parsed.message.trim()) {
    throw new Error("Enter a chat message of 1 to 12,000 characters.");
  }
  const editionIds = new Set<string>();
  const editions = parsed.editions.map(({ editionId, story }) => {
    if (editionIds.has(editionId)) {
      throw new Error(`The target edition "${editionId}" appears more than once.`);
    }
    editionIds.add(editionId);
    return { editionId, story: validateStory(story) };
  });
  const history = parsed.history ? validateConversationHistory(parsed.history) : undefined;
  const proposal = parsed.proposal ? {
    editions: parsed.proposal.editions.map(({ editionId, story }) => ({
      editionId,
      story: validateStory(story)
    }))
  } : undefined;
  if (proposal) {
    const targetIds = new Set(editions.map(({ editionId }) => editionId));
    if (proposal.editions.length !== editions.length ||
        proposal.editions.some(({ editionId }) => !targetIds.has(editionId)) ||
        new Set(proposal.editions.map(({ editionId }) => editionId)).size !== targetIds.size) {
      throw new Error("The pending proposal must match the exact target editions.");
    }
  }
  const referenceIds = new Set<string>();
  for (const reference of parsed.references ?? []) {
    if (referenceIds.has(reference.referenceId)) {
      throw new Error(`The reference "${reference.referenceId}" appears more than once.`);
    }
    referenceIds.add(reference.referenceId);
  }
  return {
    message: parsed.message,
    editions,
    ...(parsed.references ? { references: parsed.references } : {}),
    ...(history ? { history } : {}),
    ...(proposal ? { proposal } : {}),
    ...(parsed.packReferences?.length ? {
      packReferences: parsed.packReferences.map((reference) => ({
        ...reference,
        ...(reference.summary ? { summary: reference.summary } : {}),
      })),
    } : {}),
    ...(parsed.mode ? { mode: parsed.mode } : {})
  };
}

export function validateReviewedPageChatBatchPrompt(
  value: unknown
): ReviewedPageChatBatchPromptPayload {
  const parsed = reviewedPageChatBatchPromptSchema.parse(value);
  return {
    ...normalizeChatBatchPrompt(parsed),
    reviewedPage: {
      payloadSha256: parsed.reviewedPage.payloadSha256,
      provenance: {
        source: { ...parsed.reviewedPage.provenance.source },
        captureStartedAt: parsed.reviewedPage.provenance.captureStartedAt,
        capturedAt: parsed.reviewedPage.provenance.capturedAt,
        viewport: { ...parsed.reviewedPage.provenance.viewport },
        coverage: parsed.reviewedPage.provenance.coverage,
        omissions: [...parsed.reviewedPage.provenance.omissions],
        ...(parsed.reviewedPage.provenance.contextLabel !== undefined
          ? { contextLabel: parsed.reviewedPage.provenance.contextLabel } : {})
      },
      ...(parsed.reviewedPage.text !== undefined ? { text: parsed.reviewedPage.text } : {}),
      ...(parsed.reviewedPage.png !== undefined
        ? { png: { ...parsed.reviewedPage.png } } : {})
    }
  };
}

export function validateChatBatchResult(
  value: unknown,
  requestedEditionIds: string[]
): { message: string; editions: Array<{ editionId: string; story: Story }> } {
  return normalizeChatBatchResult(value, requestedEditionIds, validateStory);
}

export function normalizeGeneratedChatBatchResult(
  value: unknown,
  requestedEditionIds: string[]
): { message: string; editions: Array<{ editionId: string; story: Story }> } {
  return normalizeChatBatchResult(value, requestedEditionIds, normalizeGeneratedStory);
}

function normalizeChatBatchResult(
  value: unknown,
  requestedEditionIds: string[],
  normalizeStory: (story: unknown) => Story
): { message: string; editions: Array<{ editionId: string; story: Story }> } {
  const result = z.object({
    message: z.string().max(16_000),
    editions: z.array(z.object({
      editionId: nonBlank,
      story: z.unknown()
    }).strict())
  }).strict().parse(value);
  if (
    requestedEditionIds.length < 1 ||
    requestedEditionIds.some((id) => !nonBlank.safeParse(id).success) ||
    new Set(requestedEditionIds).size !== requestedEditionIds.length
  ) {
    throw new Error("The requested batch must contain unique stable IDs for at least one edition.");
  }
  if (result.editions.length !== requestedEditionIds.length) {
    throw new Error("The generated batch must contain exactly one result for every target edition.");
  }

  const requested = new Set(requestedEditionIds);
  const generated = new Map<string, Story>();
  for (const edition of result.editions) {
    if (!requested.has(edition.editionId)) {
      throw new Error(`The generated batch contains an unrequested edition "${edition.editionId}".`);
    }
    if (generated.has(edition.editionId)) {
      throw new Error(`The generated batch contains edition "${edition.editionId}" more than once.`);
    }
    generated.set(edition.editionId, normalizeStory(edition.story));
  }
  if (generated.size !== requested.size || requestedEditionIds.some((id) => !generated.has(id))) {
    throw new Error("The generated batch is missing a target edition.");
  }
  return {
    message: result.message,
    editions: requestedEditionIds.map((editionId) => ({
      editionId,
      story: generated.get(editionId)!
    }))
  };
}

const chatHistoryEntrySchema = z.object({
  id: nonBlank,
  role: z.enum(chatRoles),
  text: z.string().max(16_000),
  createdAt: z.string().datetime(),
  outcome: z.enum(chatOutcomes),
  cardKind: z.enum(chatCardKinds).optional(),
  sessionId: z.string().uuid().optional(),
  targetEditionIds: z.array(nonBlank).optional(),
  requestId: z.string().uuid().optional(),
  deliveryOutcome: z.enum(chatDeliveryOutcomes).optional()
}).strict().superRefine((entry, context) => {
  if (entry.role === "user" && entry.text.length > 12_000) {
    context.addIssue({
      code: "custom",
      path: ["text"],
      message: "User chat messages cannot exceed 12,000 characters."
    });
  }
  if ((entry.sessionId === undefined) !== (entry.targetEditionIds === undefined)) {
    context.addIssue({ code: "custom", message: "A chat session binding needs its exact target editions." });
  }
  if (entry.targetEditionIds && new Set(entry.targetEditionIds).size !== entry.targetEditionIds.length) {
    context.addIssue({ code: "custom", message: "Chat target edition IDs must be unique." });
  }
});

const canvasContextSchema = z.object({
  instanceId: nonBlank,
  type: z.enum(canvasTypes),
  projectId: nonBlank,
  editionId: nonBlank.optional(),
  selectedCueId: nonBlank.optional(),
  selectedActionId: nonBlank.optional()
}).strict().superRefine((canvas, context) => {
  if (canvas.type !== "edition" && (canvas.editionId || canvas.selectedCueId || canvas.selectedActionId)) {
    context.addIssue({ code: "custom", message: "Only an edition canvas can contain story selections." });
  }
  if ((canvas.selectedCueId || canvas.selectedActionId) && !canvas.editionId) {
    context.addIssue({ code: "custom", message: "A story selection needs an edition canvas." });
  }
});

const chatUiStateV1Schema = z.object({
  schemaVersion: z.literal(1),
  projectId: nonBlank,
  projectVersion: z.string().regex(/^[a-f0-9]{64}$/),
  messages: z.array(z.object({
    id: nonBlank,
    role: z.enum(chatRoles),
    text: z.string().max(16_000),
    createdAt: z.string().datetime(),
    outcome: z.enum(chatOutcomes),
    cardKind: z.enum(chatCardKinds).optional()
  }).strict()).max(200),
  canvases: z.array(canvasContextSchema),
  activeCanvasInstanceId: nonBlank.nullable(),
  selectedEditionId: nonBlank.nullable()
}).strict();

const chatSessionSchema = z.object({
  id: z.string().uuid(),
  editionIds: z.array(nonBlank),
  archived: z.boolean(),
  parentChatId: nonBlank.optional(),
  agentTaskId: nonBlank.optional(),
  parentSessionId: nonBlank.optional(),
  agentStatus: z.enum(["running", "idle", "completed", "failed", "cancelled", "interrupted"]).optional(),
  agentRevision: z.number().int().nonnegative().optional(),
  updatedAt: z.string().datetime().optional(),
  label: nonBlank.optional(),
  description: nonBlank.optional(),
}).strict().superRefine((session, context) => {
  if ((!session.agentTaskId && session.editionIds.length === 0) ||
      (session.agentTaskId && (!session.parentSessionId || !session.agentStatus || session.agentRevision === undefined))) {
    context.addIssue({ code: "custom", message: "A chat session binding is incomplete." });
  }
  if (new Set(session.editionIds).size !== session.editionIds.length ||
      session.editionIds.some((id, index) => index > 0 && session.editionIds[index - 1]! > id)) {
    context.addIssue({ code: "custom", message: "Chat session edition IDs must be unique and sorted." });
  }
});

const chatUiStateSchema = z.object({
  schemaVersion: z.literal(2),
  projectId: nonBlank,
  projectVersion: z.string().regex(/^[a-f0-9]{64}$/),
  parentChatId: nonBlank.optional(),
  selectedConversationId: nonBlank.optional(),
  recipientId: nonBlank.optional(),
  conversationRevision: z.number().int().nonnegative().optional(),
  messages: z.array(chatHistoryEntrySchema).max(200),
  sessions: z.array(chatSessionSchema).max(200),
  copilotSession: z.object({
    id: z.string().uuid(),
    projectId: nonBlank,
    projectFilePath: nonBlank,
    created: z.boolean(),
    canvasBindings: z.record(nonBlank, nonBlank).optional(),
    openCanvases: z.array(z.object({
      instanceId: nonBlank,
      extensionId: nonBlank,
      extensionName: z.string().optional(),
      canvasId: nonBlank,
      icon: z.string().optional(),
      title: z.string().optional(),
      status: z.string().optional(),
      url: z.string().optional(),
      input: z.json().optional()
    }).strict()).max(100)
  }).strict().optional(),
  canvases: z.array(canvasContextSchema),
  activeCanvasInstanceId: nonBlank.nullable(),
  selectedEditionId: nonBlank.nullable()
}).strict().superRefine((state, context) => {
  const instanceIds = new Set<string>();
  const canvasKeys = new Set<string>();
  const sessionIds = new Set<string>();
  const agentTaskIds = new Set<string>();
  const activeScopes = new Set<string>();
  const sessions = new Map<string, ChatSession>();
  for (const session of state.sessions) {
    if (session.parentChatId && session.parentChatId !== `project:${state.projectId}:chat`) {
      context.addIssue({ code: "custom", message: "A chat session belongs to another parent chat." });
    }
    if (sessionIds.has(session.id)) {
      context.addIssue({ code: "custom", message: `Duplicate chat session "${session.id}".` });
    }
    sessionIds.add(session.id);
    sessions.set(session.id, session);
    if (session.agentTaskId) {
      if (agentTaskIds.has(session.agentTaskId)) {
        context.addIssue({ code: "custom", message: `Duplicate agent task "${session.agentTaskId}".` });
      }
      agentTaskIds.add(session.agentTaskId);
    }
    const scope = JSON.stringify(session.editionIds);
    if (!session.archived && !session.agentTaskId && activeScopes.has(scope)) {
      context.addIssue({ code: "custom", message: "A target scope cannot have more than one current chat session." });
    }
    if (!session.archived && !session.agentTaskId) activeScopes.add(scope);
  }
  for (const message of state.messages) {
    if (!message.sessionId) continue;
    const session = sessions.get(message.sessionId);
    if (!session || JSON.stringify(session.editionIds) !== JSON.stringify(message.targetEditionIds)) {
      context.addIssue({ code: "custom", message: "A chat message does not match its saved session." });
    }
  }
  const allowedConversations = new Set([
    `project:${state.projectId}:chat`,
    ...state.sessions
      .filter((session) => session.agentTaskId && !session.archived)
      .map((session) => session.id)
  ]);
  if (state.selectedConversationId && !allowedConversations.has(state.selectedConversationId)) {
    context.addIssue({ code: "custom", message: "The selected conversation does not belong to this project." });
  }
  if (state.recipientId && state.recipientId !== `project:${state.projectId}:chat` &&
      !state.sessions.some((session) => session.id === state.recipientId && session.agentTaskId)) {
    context.addIssue({ code: "custom", message: "The reply recipient does not belong to this project." });
  }
  for (const canvas of state.canvases) {
    if (instanceIds.has(canvas.instanceId)) {
      context.addIssue({ code: "custom", message: `Duplicate canvas instance "${canvas.instanceId}".` });
    }
    instanceIds.add(canvas.instanceId);
    if (canvas.projectId !== state.projectId) {
      context.addIssue({ code: "custom", message: "A canvas belongs to another project." });
    }
    const key = canvas.type === "edition" ? `${canvas.type}:${canvas.editionId ?? ""}` : canvas.type;
    if (canvasKeys.has(key)) {
      context.addIssue({ code: "custom", message: `Duplicate canvas "${key}".` });
    }
    canvasKeys.add(key);
  }
  if (state.activeCanvasInstanceId && !instanceIds.has(state.activeCanvasInstanceId)) {
    context.addIssue({ code: "custom", message: "The active canvas instance does not exist." });
  }
  if (state.copilotSession && state.copilotSession.projectId !== state.projectId) {
    context.addIssue({ code: "custom", message: "The Copilot session belongs to another Project." });
  }
});

export interface StoryDiffEntry {
  id: string;
  kind: "added" | "removed" | "changed" | "moved";
  subject: "cue" | "action";
  cueId: string;
  actionId?: string;
  label: string;
  before: string;
  after: string;
}

export function validateChatUiState(value: unknown): ChatUiState {
  const legacy = chatUiStateV1Schema.safeParse(value);
  if (legacy.success) {
    return validateChatUiState({
      ...legacy.data,
      schemaVersion: 2,
      messages: legacy.data.messages.map((message) => ({
        ...message,
        outcome: "historical",
        deliveryOutcome: "historical"
      })),
      sessions: []
    });
  }
  const parsed = chatUiStateSchema.parse(value);
  const parentChatId = `project:${parsed.projectId}:chat`;
  if (parsed.parentChatId && parsed.parentChatId !== parentChatId) {
    throw new Error("The parent chat belongs to another project.");
  }
  const sessions = parsed.sessions.map((session) => ({
    ...session,
    parentChatId
  }));
  const selectedConversationId = parsed.selectedConversationId ?? parentChatId;
  const taskIds = new Set(
    sessions.filter((session) => session.agentTaskId && !session.archived).map((session) => session.id),
  );
  const recipientId = parsed.recipientId ?? parentChatId;
  if (parsed.selectedConversationId &&
      parsed.selectedConversationId !== parentChatId &&
      !taskIds.has(parsed.selectedConversationId)) {
    throw new Error("The selected conversation does not belong to this project.");
  }
  if (parsed.recipientId && parsed.recipientId !== parentChatId && !taskIds.has(parsed.recipientId)) {
    throw new Error("The reply recipient does not belong to this project.");
  }
  return chatUiStateSchema.parse({
    ...parsed,
    parentChatId,
    selectedConversationId,
    recipientId,
    conversationRevision: parsed.conversationRevision ?? 0,
    ...(parsed.copilotSession ? {
      copilotSession: {
        ...parsed.copilotSession,
        openCanvases: structuredClone(parsed.copilotSession.openCanvases)
      }
    } : {}),
    sessions
  }) as ChatUiState;
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function validateCanvasState(state: ChatUiState, project: DemoProject): ChatUiState {
  const validated = validateChatUiState(state);
  if (validated.projectId !== project.id) {
    throw new Error("Chat state belongs to another project.");
  }
  const editions = new Map(project.editions.map((edition) => [edition.id, edition]));
  const canvases = validated.canvases.filter((canvas) => {
    if (canvas.type !== "edition") {
      return true;
    }
    const edition = canvas.editionId ? editions.get(canvas.editionId) : undefined;
    if (!edition) {
      return false;
    }
    const cue = canvas.selectedCueId
      ? edition.story.cues.find((item) => item.id === canvas.selectedCueId)
      : undefined;
    if (canvas.selectedCueId && !cue) {
      delete canvas.selectedCueId;
      delete canvas.selectedActionId;
    } else if (canvas.selectedActionId && !cue?.actions.some((item) => item.id === canvas.selectedActionId)) {
      delete canvas.selectedActionId;
    }
    return true;
  });
  const activeCanvasInstanceId = canvases.some((canvas) =>
    canvas.instanceId === validated.activeCanvasInstanceId
  ) ? validated.activeCanvasInstanceId : canvases[0]?.instanceId ?? null;
  const selectedEditionId = editions.has(validated.selectedEditionId ?? "")
    ? validated.selectedEditionId
    : null;
  return validateChatUiState({ ...validated, canvases, activeCanvasInstanceId, selectedEditionId });
}

export function defaultChatUiState(projectId: string, projectVersion: string, instanceId: string): ChatUiState {
  return validateChatUiState({
    schemaVersion: 2,
    projectId,
    projectVersion,
    parentChatId: `project:${projectId}:chat`,
    selectedConversationId: `project:${projectId}:chat`,
    recipientId: `project:${projectId}:chat`,
    conversationRevision: 0,
    messages: [],
    sessions: [],
    canvases: [{ instanceId, type: "project", projectId }],
    activeCanvasInstanceId: instanceId,
    selectedEditionId: null
  });
}

export function buildStoryDiff(before: Story, after: Story): StoryDiffEntry[] {
  const validBefore = validateStory(before);
  const validAfter = validateStory(after);
  const changes: StoryDiffEntry[] = [];
  const beforeCues = new Map(validBefore.cues.map((cue, index) => [cue.id, { cue, index }]));
  const afterCues = new Map(validAfter.cues.map((cue, index) => [cue.id, { cue, index }]));
  const actionChanges = diffActions(validBefore, validAfter);
  const appendActionChanges = (cueId: string): void => {
    changes.push(...(actionChanges.get(cueId) ?? []));
  };
  const orderedCueIds = [
    ...validBefore.cues.map((cue) => cue.id),
    ...validAfter.cues.map((cue) => cue.id).filter((id) => !beforeCues.has(id))
  ];

  for (const cueId of orderedCueIds) {
    const previous = beforeCues.get(cueId);
    const next = afterCues.get(cueId);
    const label = `Cue ${cueId}`;
    if (!previous && next) {
      changes.push({
        id: `cue:${cueId}:added`,
        kind: "added",
        subject: "cue",
        cueId,
        label,
        before: "",
        after: describeCue(next.cue)
      });
      appendActionChanges(cueId);
      continue;
    }
    if (previous && !next) {
      changes.push({
        id: `cue:${cueId}:removed`,
        kind: "removed",
        subject: "cue",
        cueId,
        label,
        before: describeCue(previous.cue),
        after: ""
      });
      appendActionChanges(cueId);
      continue;
    }
    if (!previous || !next) {
      continue;
    }
    if (previous.index !== next.index) {
      changes.push({
        id: `cue:${cueId}:order`,
        kind: "moved",
        subject: "cue",
        cueId,
        label: `${label} order`,
        before: String(previous.index + 1),
        after: String(next.index + 1)
      });
    }
    if (previous.cue.narration !== next.cue.narration) {
      changes.push({
        id: `cue:${cueId}:narration`,
        kind: "changed",
        subject: "cue",
        cueId,
        label: `${label} narration`,
        before: previous.cue.narration,
        after: next.cue.narration
      });
    }
    const previousComponent = JSON.stringify(previous.cue.componentRef ?? null);
    const nextComponent = JSON.stringify(next.cue.componentRef ?? null);
    if (previousComponent !== nextComponent) {
      changes.push({
        id: `cue:${cueId}:component`,
        kind: "changed",
        subject: "cue",
        cueId,
        label: `${label} component reference`,
        before: previousComponent === "null" ? "None" : previousComponent,
        after: nextComponent === "null" ? "None" : nextComponent
      });
    }
    if (previous.cue.prototypeScreenId !== next.cue.prototypeScreenId) {
      changes.push({ id: `cue:${cueId}:screen`, kind: "changed", subject: "cue", cueId,
        label: `${label} screen`, before: previous.cue.prototypeScreenId ?? "None", after: next.cue.prototypeScreenId ?? "None" });
    }
    appendActionChanges(cueId);
  }
  return changes;
}

function diffActions(
  before: Story,
  after: Story
): Map<string, StoryDiffEntry[]> {
  const oldActions = new Map<string, { action: Story["cues"][number]["actions"][number]; cueId: string; index: number }>();
  const newActions = new Map<string, { action: Story["cues"][number]["actions"][number]; cueId: string; index: number }>();
  const beforeCueIds = new Set(before.cues.map((cue) => cue.id));
  const afterCueIds = new Set(after.cues.map((cue) => cue.id));
  for (const cue of before.cues) {
    cue.actions.forEach((action, index) => oldActions.set(action.id, { action, cueId: cue.id, index }));
  }
  for (const cue of after.cues) {
    cue.actions.forEach((action, index) => newActions.set(action.id, { action, cueId: cue.id, index }));
  }
  const changes = new Map<string, StoryDiffEntry[]>();
  const addChange = (change: StoryDiffEntry): void => {
    const cueChanges = changes.get(change.cueId) ?? [];
    cueChanges.push(change);
    changes.set(change.cueId, cueChanges);
  };
  const orderedIds = [
    ...before.cues.flatMap((cue) => cue.actions.map((action) => action.id)),
    ...after.cues.flatMap((cue) => cue.actions.map((action) => action.id)).filter((id) => !oldActions.has(id))
  ];
  for (const actionId of orderedIds) {
    const previous = oldActions.get(actionId);
    const next = newActions.get(actionId);
    const cueId = previous?.cueId ?? next!.cueId;
    const label = `Action ${actionId} in cue ${cueId}`;
    if (!previous && next) {
      if (!beforeCueIds.has(next.cueId)) continue;
      addChange({
        id: `action:${actionId}:added`,
        kind: "added",
        subject: "action",
        cueId: next.cueId,
        actionId,
        label: `Action ${actionId} in cue ${next.cueId}`,
        before: "",
        after: describeAction(next.action)
      });
      continue;
    }
    if (previous && !next) {
      if (!afterCueIds.has(previous.cueId)) continue;
      addChange({
        id: `action:${actionId}:removed`,
        kind: "removed",
        subject: "action",
        cueId: previous.cueId,
        actionId,
        label,
        before: describeAction(previous.action),
        after: ""
      });
      continue;
    }
    if (!previous || !next) {
      continue;
    }
    if (previous.cueId !== next.cueId || previous.index !== next.index) {
      const movedAcrossCues = previous.cueId !== next.cueId;
      addChange({
        id: `action:${actionId}:order`,
        kind: "moved",
        subject: "action",
        cueId: previous.cueId,
        actionId,
        label: `${label} ${movedAcrossCues ? "location" : "order"}`,
        before: movedAcrossCues
          ? `Cue ${previous.cueId}, action position ${previous.index + 1}`
          : String(previous.index + 1),
        after: movedAcrossCues
          ? `Cue ${next.cueId}, action position ${next.index + 1}`
          : String(next.index + 1)
      });
    }
    const oldAction = previous.action;
    const newAction = next.action;
    if (oldAction.kind !== newAction.kind) {
      addChange({
        id: `action:${actionId}:kind`,
        kind: "changed",
        subject: "action",
        cueId,
        actionId,
        label: `${label} kind`,
        before: oldAction.kind,
        after: newAction.kind
      });
    }
    if (oldAction.summary !== newAction.summary) {
      addChange({
        id: `action:${actionId}:summary`,
        kind: "changed",
        subject: "action",
        cueId,
        actionId,
        label: `${label} summary`,
        before: oldAction.summary,
        after: newAction.summary
      });
    }
    if (oldAction.target !== newAction.target) {
      addChange({
        id: `action:${actionId}:target`,
        kind: "changed",
        subject: "action",
        cueId,
        actionId,
        label: `${label} target`,
        before: oldAction.target ?? "None",
        after: newAction.target ?? "None"
      });
    }
    if (JSON.stringify(oldAction.prototypeInteraction ?? null) !== JSON.stringify(newAction.prototypeInteraction ?? null)) {
      addChange({ id: `action:${actionId}:interaction`, kind: "changed", subject: "action", cueId, actionId,
        label: `${label} interaction and input`,
        before: oldAction.prototypeInteraction ? JSON.stringify(oldAction.prototypeInteraction) : "None",
        after: newAction.prototypeInteraction ? JSON.stringify(newAction.prototypeInteraction) : "None" });
    }
  }
  return changes;
}

function describeCue(cue: Story["cues"][number]): string {
  return [
    `Narration: ${cue.narration}`,
    ...cue.actions.map((action) => `Action: ${describeAction(action)}`),
    `Component reference: ${cue.componentRef ? JSON.stringify(cue.componentRef) : "None"}`,
    ...(cue.prototypeScreenId ? [`Screen: ${cue.prototypeScreenId}`] : [])
  ].join("\n");
}

function describeAction(action: Story["cues"][number]["actions"][number]): string {
  return [
    `Kind: ${action.kind}`,
    `Summary: ${action.summary}`,
    `Target: ${action.target ?? "None"}`,
    ...(action.prototypeInteraction ? [`Interaction: ${action.prototypeInteraction.interactionId}`,
      ...(action.prototypeInteraction.input !== undefined ? [`Input: ${JSON.stringify(action.prototypeInteraction.input)}`] : [])] : [])
  ].join("\n");
}
