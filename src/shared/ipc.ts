import type { DemoProject, DemoReference, Story } from "./model.js";
import type { DraftComparison } from "./drafts.js";
import type {
  ChatApplyResult,
  ChatA2UIActionAuthorization,
  ChatBatchCandidate,
  ChatBatchSendResult,
  ChatCandidate,
  ChatSendResult,
  ChatReferenceContext,
  ChatUiState,
  ChatUndoResult
} from "./chat.js";
import type { ProjectLifecycleApi } from "./project-ipc.js";

export const chatBatchIpcChannels = {
  send: "chat:batch-send-message",
  refresh: "chat:batch-candidate-refresh",
  discard: "chat:batch-candidate-discard",
  apply: "chat:batch-candidate-apply",
  undo: "chat:batch-undo"
} as const;

export interface ProjectSnapshot {
  project: DemoProject;
  version: string;
}

export interface OpenProjectResponse {
  snapshot: ProjectSnapshot;
  projectFilePath: string;
  warnings: string[];
}

export interface RecentProject {
  name: string;
  projectFilePath: string;
}

export interface RecentProjectsResult {
  entries: RecentProject[];
  error: string | null;
}

export interface SaveResponse {
  version: string;
  warnings: string[];
}

export interface ModelChoice {
  id: string;
  name: string;
  supportsReasoningEffort: boolean;
  supportedReasoningEfforts: string[];
  defaultReasoningEffort?: string;
  maxContextWindowTokens?: number;
}

export interface CopilotStatus {
  ready: boolean;
  message: string;
  models: ModelChoice[];
}

export interface WindowState {
  maximized: boolean;
}

export interface DesktopApi extends ProjectLifecycleApi {
  createProject(project: DemoProject): Promise<{
    snapshot: ProjectSnapshot;
    projectFilePath: string;
    warnings: string[];
  } | null>;
  openProject(): Promise<OpenProjectResponse | null>;
  openRecentProject(projectFilePath: string): Promise<OpenProjectResponse>;
  getRecentProjects(): Promise<RecentProjectsResult>;
  removeRecentProject(projectFilePath: string): Promise<RecentProjectsResult>;
  reloadProject(): Promise<ProjectSnapshot>;
  saveProject(project: DemoProject, expectedVersion: string): Promise<SaveResponse>;
  acceptDraft(
    project: DemoProject,
    expectedVersion: string,
    candidate: DraftComparison
  ): Promise<
    | { kind: "stale"; currentFingerprint: string }
    | { kind: "accepted"; snapshot: ProjectSnapshot; warnings: string[] }
  >;
  importMedia(kind: "screenshot" | "walkthroughVideo"): Promise<string | null>;
  previewReference(referenceId: string): Promise<{ mimeType: string; dataUrl: string }>;
  openReference(referenceId: string): Promise<void>;
  checkCopilot(): Promise<CopilotStatus>;
  generateDraft(modelId: string): Promise<Story>;
  loadChatState(): Promise<{ state: ChatUiState; notice: string }>;
  saveChatState(state: ChatUiState): Promise<ChatUiState>;
  sendChatRequest(
    message: string,
    editionId: string,
    modelId: string,
    reasoningEffort?: string
  ): Promise<ChatSendResult>;
  sendChatBatchRequest(
    message: string,
    editionIds: string[],
    modelId: string,
    expectedProjectVersion: string,
    reasoningEffort?: string,
    references?: ChatReferenceContext[]
  ): Promise<ChatBatchSendResult>;
  cancelChatRequest(): Promise<void>;
  refreshChatCandidate(candidateId: string): Promise<ChatCandidate>;
  refreshChatBatchCandidate(candidateId: string): Promise<ChatBatchCandidate>;
  authorizeChatA2UIAction(
    requestId: string,
    projectVersion: string,
    action: "reviewStory" | "openCurrentEditor"
  ): Promise<ChatA2UIActionAuthorization>;
  discardChatCandidate(candidateId: string): Promise<void>;
  discardChatBatchCandidate(candidateId: string): Promise<void>;
  applyChatCandidate(candidateId: string, approvalId: string): Promise<ChatApplyResult>;
  applyChatBatchCandidate(candidateId: string, approvalId: string): Promise<ChatApplyResult>;
  undoChatChange(undoId: string): Promise<ChatUndoResult>;
  undoChatBatchChange(undoId: string): Promise<ChatUndoResult>;
  getWindowState(): Promise<WindowState>;
  onWindowStateChanged(listener: (state: WindowState) => void): () => void;
  onWindowCloseRequested(listener: () => void): () => void;
  minimizeWindow(): Promise<void>;
  toggleMaximizeWindow(): Promise<void>;
  requestWindowClose(): Promise<void>;
  resolveWindowClose(allowClose: boolean): Promise<void>;
}
