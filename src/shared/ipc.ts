import type { ActionKind, DemoProject, DemoReference, Story } from "./model.js";
import type { DraftComparison } from "./drafts.js";
import type { DemoVideoApi } from "./demo-video-export.js";
import type {
  ChatApplyResult,
  ChatA2UIActionAuthorization,
  ChatBatchCandidate,
  ChatBatchSendResult,
  ChatCandidate,
  ChatExecutionMode,
  ChatSendResult,
  ChatReferenceContext,
  ChatUiState,
  ChatUndoResult
} from "./chat.js";
import type { ProjectLifecycleApi, ProjectPackApi } from "./project-ipc.js";
import type { ProjectAutosaveApi } from "./autosave.js";
import type { PrototypeApi } from "./prototype.js";
import type { ResourceBatch, ResourceEnrichment, ResourceTransfer } from "./resources.js";
import type { AutomaticVideoToolsChoice, VideoToolsDiscovery, VideoToolsStatus } from "./video-tools.js";
import type { PermissionGrant } from "./permissions.js";
import type { SandboxStatus } from "./sandbox-status.js";
import type {
  AppAlertSettings,
  AppAlertSettingsStatus,
  ChatModelPreferenceResult,
  ConnectionTestResult,
  CustomModelEndpointWithStatus,
  DecisionConnection,
  ModelDefaultsStatus,
  ModelRole,
  PackBrowserAllSitesStatus,
  PackBrowserDriverStatus,
  SaveCustomModelEndpointRequest,
  TestCustomModelRequest,
} from "./app-settings.js";
import type { ChatStreamEvent } from "./chat-stream.js";
import type {
  SdkCanvasNavigationHandler,
  SdkCanvasStatus,
  SdkSessionEventFact
} from "./sdk-canvas.js";
import type { AuthenticatedReferenceReadResult, ImageAnnotationBinding, ResourcePreview } from "./reference-preview.js";
import type { ReferenceBrowserApi } from "./reference-browser.js";
import type { BrowserAgentApi } from "./browser-agent.js";
import type { ImageAnnotationMark, ImageAnnotationSnapshot, StagedImageAnnotations } from "./image-annotations.js";
import type { LocalVoiceStatus, VoiceDictationApi, VoiceModelInstallResult } from "./voice.js";
import type {
  WelcomeChatLoad,
  WelcomeChatRequestStarted,
  WelcomeChatSendResult,
  WelcomeChatState,
  WelcomeProjectSetupContinuation
} from "./welcome-chat.js";
import type {
  DirectorQuickStartCancelRequest,
  DirectorQuickStartGenerateRequest,
  DirectorQuickStartGenerateResponse,
} from "./director.js";

export const chatBatchIpcChannels = {
  send: "chat:batch-send-message",
  refresh: "chat:batch-candidate-refresh",
  discard: "chat:batch-candidate-discard",
  apply: "chat:batch-candidate-apply",
  undo: "chat:batch-undo"
} as const;

export const reviewScriptClipboardChannel = "review-script:copy" as const;

export interface ReviewScriptPayload {
  projectName: string;
  editionName: string;
  cues: Array<{
    narration: string;
    actions: Array<{
      kind: ActionKind;
      summary: string;
      target?: string;
    }>;
  }>;
}

export interface ReviewScriptClipboardResult {
  kind: "formatted" | "plain";
}

export interface ProjectSnapshot {
  project: DemoProject;
  version: string;
  layoutVersion?: 1 | 2;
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

export interface CreateProjectResult {
  snapshot: ProjectSnapshot;
  projectFilePath: string;
  warnings: string[];
}

export interface ModelChoice {
  id: string;
  name: string;
  vendorGroup: "Anthropic" | "OpenAI" | "Google" | "xAI" | "Microsoft" | "Other" | (string & {});
  customVendorGroup?: string;
  unavailableReason?: string;
  supportsStructuredOutput?: boolean;
  supportsTools?: boolean;
  supportsReasoningEffort: boolean;
  supportedReasoningEfforts: string[];
  defaultReasoningEffort?: string;
  maxContextWindowTokens?: number;
  vision?: {
    support: "supported" | "unsupported" | "unknown" | "malformed";
    mediaTypes?: string[];
    maxImages?: number;
    maxPromptImageSize?: number;
    limitsMalformed: boolean;
  };
}

export interface CopilotAccountIdentity {
  host?: string;
  login?: string;
}

export type CopilotCheckState =
  | "unchecked"
  | "checking"
  | "ready"
  | "signed-out"
  | "unsupported-auth"
  | "no-models"
  | "runtime-unavailable"
  | "failed"
  | "timeout";

export interface CopilotStatus {
  state: CopilotCheckState;
  ready: boolean;
  message: string;
  models: ModelChoice[];
  account?: CopilotAccountIdentity;
}

export interface CopilotQuotaBucket {
  name: string;
  unlimited: boolean | null;
  entitlementRequests: number | null;
  usedRequests: number | null;
  remainingPercentage: number | null;
  overage: number | null;
  usageAllowedWithExhaustedQuota: boolean | null;
  overageAllowedWithExhaustedQuota: boolean | null;
  resetDate?: string;
}

export type CopilotUsageSource = "account-quota" | "cache" | "none";

export interface CopilotUsageSnapshot {
  state: "unknown" | "checking" | "available" | "stale" | "unavailable";
  message: string;
  buckets: CopilotQuotaBucket[];
  generation: number;
  accountEpoch: number;
  source: CopilotUsageSource;
  account?: CopilotAccountIdentity;
  checkedAt?: string;
  ring?: { name: string; usedPercentage: number };
}

export interface WindowState {
  maximized: boolean;
  fullScreen: boolean;
  audienceFullScreen: boolean;
}

export interface DesktopApi extends ProjectLifecycleApi, ProjectAutosaveApi, PrototypeApi, VoiceDictationApi, DemoVideoApi {
  getAgentAlerts(): Promise<AppAlertSettingsStatus>;
  setAgentAlerts(settings: AppAlertSettings): Promise<AppAlertSettingsStatus>;
  onAgentAlertsChanged(listener: (status: AppAlertSettingsStatus) => void): () => void;
  showAgentAlert(request: import("./agent-alerts.js").AgentAlertPopupRequest): Promise<void>;
  onAgentAlertClicked(listener: (navigation: import("./agent-alerts.js").AgentAlertNavigation) => void): () => void;
  importPack(): Promise<import("./pack-workspace-ipc.js").PackImportResult>;
  packExchange: import("./pack-exchange.js").PackExchangeApi;
  m2ProjectPacks: ProjectPackApi;
  getVoicePreferences(): Promise<import("./voice.js").VoicePreferences>;
  setVoicePreferences(preferences: import("./voice.js").VoicePreferences): Promise<void>;
  getNarrationSettings(): Promise<import("./narration.js").SpeechSettingsState>;
  checkNarrationAccount(requestId: string): Promise<import("./narration.js").SpeechSettingsState>;
  testNarration(request: import("./narration.js").TestSpeechRequest): Promise<import("./narration.js").SpeechTestResult>;
  cancelNarrationTest(requestId: string): Promise<void>;
  saveNarration(testRevision: string): Promise<import("./narration.js").SpeechSettingsState>;
  openMicrophonePreferences(): Promise<void>;
  getPackPreviewSettings(): Promise<import("./pack-preview-settings.js").PackPreviewSettingsStatusV1>;
  setPackPreviewSandbox(enabled: boolean, expectedRevision: number): Promise<import("./pack-preview-settings.js").PackPreviewSettingsStatusV1>;
  onPackPreviewSettingsChanged(listener: (status: import("./pack-preview-settings.js").PackPreviewSettingsStatusV1) => void): () => void;
  setPackPreviewLayout(layout: import("./pack-preview-layout.js").PackPreviewLayoutV1): Promise<void>;
  createPackWorkspace(intake: import("./pack-creator.js").PackWorkspaceIntakeV1): Promise<import("./pack-creator.js").PackWorkspaceSnapshotV1>;
  createPackIconCollection(intake: import("./pack-icon-collection.js").PackIconCollectionIntakeV2): Promise<import("./pack-icon-collection.js").PackIconCollectionBrowserSnapshotV2 | import("./pack-icon-collection.js").PackIconCollectionWorkspaceSnapshotV2>;
  loadPackIconCollection(workspaceId: string): Promise<import("./pack-icon-collection.js").PackIconCollectionBrowserSnapshotV2 | import("./pack-icon-collection.js").PackIconCollectionWorkspaceSnapshotV2 | null>;
  getPackIconCollection(): Promise<import("./pack-icon-collection.js").PackIconCollectionBrowserSnapshotV2 | import("./pack-icon-collection.js").PackIconCollectionWorkspaceSnapshotV2 | null>;
  pagePackIconCollection(request: import("./pack-icon-collection.js").PackIconCollectionPageRequestV2): Promise<import("./pack-icon-collection.js").PackIconCollectionPageV2>;
  removePackIconAssets(request: import("./pack-icon-collection.js").PackIconCollectionChangeV2): Promise<import("./pack-icon-collection.js").PackIconCollectionBrowserSnapshotV2 | import("./pack-icon-collection.js").PackIconCollectionWorkspaceSnapshotV2>;
  restorePackIconAssets(request: import("./pack-icon-collection.js").PackIconCollectionChangeV2): Promise<import("./pack-icon-collection.js").PackIconCollectionBrowserSnapshotV2 | import("./pack-icon-collection.js").PackIconCollectionWorkspaceSnapshotV2>;
  pagePackIconSafety(request: import("./pack-icon-collection.js").PackIconCollectionSafetyPageRequestV2): Promise<import("./pack-icon-collection.js").PackIconCollectionSafetyPageV2>;
  listPackIconCollectionDrafts(): Promise<import("./pack-icon-collection.js").PackIconCollectionDraftListItemV2[]>;
  closePackIconCollection(binding: import("./pack-creator.js").PackWorkspaceBindingV1): Promise<boolean>;
  addPackIconFiles(request: import("./pack-icon-collection.js").PackIconCollectionFileSelectionV2): Promise<import("./pack-icon-collection.js").PackIconCollectionBrowserSnapshotV2 | import("./pack-icon-collection.js").PackIconCollectionWorkspaceSnapshotV2>;
  selectPackIconAssets(request: import("./pack-icon-collection.js").PackIconCollectionSelectionV2): Promise<import("./pack-icon-collection.js").PackIconCollectionBrowserSnapshotV2 | import("./pack-icon-collection.js").PackIconCollectionWorkspaceSnapshotV2>;
  discoverPackIconBrowserInventory(binding: import("./pack-creator.js").PackWorkspaceBindingV1): Promise<{
    pageUrl: string;
    inventoryHash: string;
    totalCount: number;
    itemCount: number;
    items?: Array<{
      stableId: string;
      name: string;
      selector: string;
      kind: "image" | "svg";
      pageUrl: string;
    }>;
  }>;
  startPackIconCreationTask(request: import("./pack-icon-collection.js").PackIconCollectionCreateCandidateV2): Promise<import("./pack-icon-collection.js").PackIconCollectionBrowserSnapshotV2 | import("./pack-icon-collection.js").PackIconCollectionWorkspaceSnapshotV2>;
  stopPackIconCreationTask(binding: import("./pack-creator.js").PackWorkspaceBindingV1, taskId: string): Promise<import("./pack-icon-collection.js").PackIconCollectionBrowserSnapshotV2>;
  previewPackIcon(request: import("./pack-icon-collection.js").PackIconPreviewRequestV2): Promise<import("./pack-icon-collection.js").PackIconPreviewHandleV2>;
  readPackIconPreview(request: import("./pack-icon-collection.js").PackIconPreviewHandleReadV2 & {
    binding: import("./pack-creator.js").PackWorkspaceBindingV1;
  }): Promise<{ mime: string; bytes: Uint8Array }>;
  acceptPackIconCollection(request: import("./pack-icon-collection.js").PackIconCollectionLibraryAcceptanceV2): Promise<import("./packs.js").PackLibraryRecordV1>;
  loadAcceptedPackIconCollection(packId: string, version: string): Promise<import("./pack-icon-collection.js").PackIconCollectionAcceptedSummaryV2 | null>;
  onPackIconCollectionChanged(listener: (snapshot: import("./pack-icon-collection.js").PackIconCollectionBrowserSnapshotV2 | import("./pack-icon-collection.js").PackIconCollectionWorkspaceSnapshotV2) => void): () => void;
  onPackIconAcceptanceProgress(listener: (progress: import("./pack-icon-collection-ipc.js").PackIconCollectionAcceptanceProgress) => void): () => void;
  loadPackWorkspace(workspaceId: string): Promise<import("./pack-creator.js").PackWorkspaceSnapshotV1 | null>;
  getPackWorkspace(): Promise<import("./pack-creator.js").PackWorkspaceSnapshotV1 | null>;
  sendPackCreatorCommand(command: import("./pack-creator.js").PackCreatorCommandV1): Promise<import("./pack-creator.js").PackWorkspaceSnapshotV1>;
  closePackWorkspace(owner: import("./pack-workspace-ipc.js").PackWorkspaceOwner): Promise<boolean>;
  listPackWorkspaces(): Promise<import("./pack-creator-api.js").PackWorkspaceListItemV1[]>;
  deletePack(id: string): Promise<boolean>;
  listAcceptedPacks(): Promise<Array<import("./packs.js").PackLibraryRecordV1 & {
    usedByProjectCount?: number;
    name?: string;
    kind?: "components" | "icons";
    previewIcons?: import("./pack-icon-collection.js").PackIconListPreviewV1[];
  }>>;
  listAcceptedPackReferences(query?: string): Promise<
    import("./pack-creator-api.js").AcceptedPackReferenceChoiceV1[]
  >;
  loadAcceptedPack(packId: string, version: string): Promise<import("./pack-creator-api.js").AcceptedPackBrowserItemV1 | null>;
  listPackDependencies(query: string): Promise<import("./pack-creator-api.js").PackDependencyChoiceV1[]>;
  listPackDependents(packId: string): Promise<Array<{
    packId: string; version: string; dependencyVersion: string; kind?: "draft" | "accepted";
  }>>;
  savePackBrief(binding: import("./pack-creator.js").PackWorkspaceBindingV1): Promise<import("./pack-creator.js").PackSaveAcknowledgementV1>;
  savePackCandidate(binding: import("./pack-creator.js").PackWorkspaceBindingV1): Promise<import("./pack-creator.js").PackSaveAcknowledgementV1>;
  startPackCreationTask(
    binding: import("./pack-creator.js").PackWorkspaceBindingV1,
    modelId: string,
  ): Promise<import("./pack-creator-api.js").PackCreationTaskStartResultV1>;
  continuePackCreationTask(
    binding: import("./pack-creator.js").PackWorkspaceBindingV1,
    taskId: string,
    review: import("./pack-creator.js").PackSendReviewV1 | null,
    modelId: string | null,
  ): Promise<import("./pack-creator-api.js").PackCreationTaskStartResultV1>;
  stopPackCreationTask(
    binding: import("./pack-creator.js").PackWorkspaceBindingV1,
    taskId: string,
  ): Promise<import("./pack-creator.js").PackCreationTaskV1>;
  listPackEvidence(): Promise<import("./pack-creator-api.js").PackEvidenceReviewItemV1[]>;
  readPackEvidence(evidenceId: string): Promise<{ mimeType: string; bytes: Uint8Array }>;
  readPackArtifact(filePath: string): Promise<{ mimeType: string; bytes: Uint8Array }>;
  selectPackEvidence(binding: import("./pack-creator.js").PackWorkspaceBindingV1, evidenceIds: string[]): Promise<import("./pack-creator.js").PackWorkspaceSnapshotV1>;
  capturePackBrowserEvidence(request: import("./pack-creator-api.js").PackBrowserCaptureRequestV1): Promise<import("./pack-creator-api.js").PackBrowserCapturePreviewV1>;
  discardPackBrowserCapture(request: import("./pack-creator-api.js").PackBrowserCaptureDiscardV1): Promise<boolean>;
  reviewPackBrowserEvidence(review: import("./pack-creator-api.js").PackBrowserEvidenceReviewV1): Promise<import("./pack-creator-api.js").PackEvidenceReviewItemV1>;
  decidePackAgentEvidence(decision: import("./pack-creator-api.js").PackAgentEvidenceDecisionV1): Promise<import("./pack-creator.js").PackWorkspaceSnapshotV1>;
  getPackSendDisclosure(modelId: string): Promise<import("./pack-creator-api.js").PackSendDisclosureV1>;
  getPackLibraryAcceptanceData(binding: import("./pack-creator.js").PackWorkspaceBindingV1): Promise<import("./pack-creator-api.js").PackLibraryAcceptancePreviewV1>;
  acceptPackLibrary(binding: import("./pack-creator.js").PackWorkspaceBindingV1, packageContentHash: string): Promise<import("./packs.js").PackLibraryRecordV1>;
  setPackStrictVisual(binding: import("./pack-creator.js").PackWorkspaceBindingV1, strictVisual: boolean): Promise<import("./pack-creator.js").PackWorkspaceSnapshotV1>;
  cancelPackBuild(binding: import("./pack-creator.js").PackWorkspaceBindingV1): Promise<void>;
  getPackChatToolStatus(): Promise<import("./pack-chat-tool-status.js").PackChatToolStatusV1 | null>;
  getActivePackChatRequest(): Promise<import("./pack-chat.js").ActivePackChatRequestV1 | null>;
  onActivePackChatRequestChanged(
    listener: (request: import("./pack-chat.js").ActivePackChatRequestV1 | null) => void,
  ): () => void;
  onPackChatToolStatusChanged(
    listener: (status: import("./pack-chat-tool-status.js").PackChatToolStatusV1) => void,
  ): () => void;
  loadPackChat(binding: import("./pack-creator.js").PackWorkspaceBindingV1): Promise<import("./pack-chat.js").PackChatStateV1>;
  savePackChatDraft(
    binding: import("./pack-creator.js").PackWorkspaceBindingV1,
    draft: string,
    packReferences?: import("./pack-chat.js").PackChatPackReferenceV1[],
  ): Promise<import("./pack-chat.js").PackChatStateV1>;
  preparePackChat(
    request: import("./pack-chat.js").PackChatPrepareRequestV1,
  ): Promise<import("./pack-chat.js").PackChatReviewV1>;
  sendPackChat(
    request: import("./pack-chat.js").PackChatSendRequestV1,
  ): Promise<import("./pack-chat.js").PackChatStateV1>;
  steerPackChat(
    request: import("./pack-chat.js").PackChatSteerRequestV1,
  ): Promise<import("./pack-chat.js").PackChatSteerResultV1>;
  stopPackChat(
    request: import("./pack-chat.js").PackChatStopRequestV1,
  ): Promise<import("./pack-chat.js").PackChatStateV1>;
  updatePackChatFromCanvas(
    request: import("./pack-chat.js").PackChatCanvasEditRequestV1,
  ): Promise<import("./pack-chat.js").PackChatStateV1>;
  acceptPackChatChangeSet(
    request: import("./pack-chat.js").PackChatChangeSetRequestV1,
  ): Promise<import("./pack-chat.js").PackChatStateV1>;
  rejectPackChatChangeSet(
    request: import("./pack-chat.js").PackChatChangeSetRequestV1,
  ): Promise<import("./pack-chat.js").PackChatStateV1>;
  resolvePackChoice(
    request: import("./pack-chat.js").ResolvePackChoiceRequestV1,
  ): Promise<import("./pack-chat.js").ResolvePackChoiceResultV1>;
  startPackIntake(
    intakeId: string,
    kind?: import("./pack-intake.js").PackIntakeStateV1["kind"],
  ): Promise<import("./pack-intake.js").PackIntakeStateV1>;
  openPackIntake(intakeId: string): Promise<import("./pack-intake.js").PackIntakeStateV1>;
  getPackIntake(): Promise<import("./pack-intake.js").PackIntakeStateV1 | null>;
  savePackIntake(intakeId: string): Promise<import("./pack-intake.js").PackIntakeStateV1>;
  updatePackIntakeScope(
    request: import("./pack-intake.js").PackIntakeScopeUpdateRequestV1,
  ): Promise<import("./pack-intake.js").PackIntakeStateV1>;
  savePackIntakeDraft(
    intakeId: string,
    draft: string,
    packReferences?: import("./pack-chat.js").PackChatPackReferenceV1[],
  ): Promise<import("./pack-intake.js").PackIntakeStateV1>;
  preparePackIntake(request: import("./pack-intake.js").PackIntakePrepareRequestV1): Promise<import("./pack-intake.js").PackIntakeReviewV1>;
  sendPackIntake(request: import("./pack-intake.js").PackIntakeSendRequestV1): Promise<import("./pack-intake.js").PackIntakeStateV1>;
  stopPackIntake(request: import("./pack-intake.js").PackIntakeStopRequestV1): Promise<import("./pack-intake.js").PackIntakeStateV1>;
  answerPackIntakeQuestion(request: import("./pack-intake.js").PackIntakeAnswerRequestV1): Promise<import("./pack-intake.js").PackIntakeStateV1>;
  addPackIntakeReference(request: import("./pack-intake.js").PackIntakeReferenceRequestV1): Promise<import("./pack-intake.js").PackIntakeStateV1>;
  cancelPackIntake(intakeId: string): Promise<void>;
  createPackWorkspaceFromIntake(
    request: import("./pack-intake.js").PackIntakeCreateRequestV1,
  ): Promise<import("./pack-creator.js").PackWorkspaceSnapshotV1 |
    import("./pack-icon-collection.js").PackIconCollectionBrowserSnapshotV2 | import("./pack-icon-collection.js").PackIconCollectionWorkspaceSnapshotV2>;
  getPackLibraryChat(): Promise<import("./pack-library-chat.js").PackLibraryChatStateV1>;
  savePackLibraryChatDraft(draft: string): Promise<import("./pack-library-chat.js").PackLibraryChatStateV1>;
  preparePackLibraryChat(
    request: import("./pack-library-chat.js").PackLibraryChatPrepareRequestV1,
  ): Promise<import("./pack-library-chat.js").PackLibraryChatReviewV1>;
  sendPackLibraryChat(
    request: import("./pack-library-chat.js").PackLibraryChatSendRequestV1,
  ): Promise<import("./pack-library-chat.js").PackLibraryChatSendResultV1>;
  stopPackLibraryChat(
    request: import("./pack-library-chat.js").PackLibraryChatStopRequestV1,
  ): Promise<import("./pack-library-chat.js").PackLibraryChatStateV1>;
  /** `persisted` is true when the saved workspace on disk matches the snapshot revision. */
  onPackWorkspaceChanged(listener: (snapshot: import("./pack-creator.js").PackWorkspaceSnapshotV1, persisted?: boolean) => void): () => void;
  onPackIntakeChanged(listener: (
    state: import("./pack-intake.js").PackIntakeStateV1,
    rolledBackWorkspaceId?: string,
  ) => void): () => void;
  packWorkspace: import("./pack-workspace-ipc.js").PackWorkspaceApi;
  referenceBrowser: ReferenceBrowserApi;
  browserAgent: BrowserAgentApi;
  getPermissionGrants(): Promise<PermissionGrant[]>;
  revokePermissionGrant(id: string): Promise<void>;
  getSandboxStatus(): Promise<SandboxStatus>;
  onSandboxStatus(listener: (status: SandboxStatus) => void): () => void;
  getLocalVoiceSetupStatus(): Promise<LocalVoiceStatus>;
  installLocalVoiceModel(source: "zip" | "folder"): Promise<VoiceModelInstallResult>;
  cancelLocalVoiceModelInstall(): Promise<void>;
  copyReviewScript(payload: ReviewScriptPayload): Promise<ReviewScriptClipboardResult>;
  getResourcePreview(referenceId: string, expectedVersion: string): Promise<ResourcePreview>;
  refreshResourceLink(referenceId: string, expectedVersion: string, allowHttp?: boolean): Promise<DemoReference>;
  readAuthenticatedReference(referenceId: string): Promise<AuthenticatedReferenceReadResult>;
  getImageAnnotations(referenceId: string, expectedVersion: string): Promise<ImageAnnotationSnapshot>;
  stageImageAnnotations(referenceId: string, expectedVersion: string, sourceSha256: string, marks: ImageAnnotationMark[]): Promise<StagedImageAnnotations>;
  reviewImageAnnotations(referenceId: string, expectedVersion: string, revisionId: string, renderedSha256: string): Promise<ImageAnnotationBinding>;
  openExternalLink(url: string): Promise<void>;
  onChatStream(listener: (event: ChatStreamEvent) => void): () => void;
  openChatEditionCanvas(requestId: string, projectVersion: string, instanceId: string): Promise<void>;
  closeChatEditionCanvas(instanceId: string): Promise<void>;
  selectChatEditionCanvasItem(
    instanceId: string,
    projectVersion: string,
    editionId: string,
    cueId: string,
    actionId?: string
  ): Promise<unknown>;
  onSdkCanvasNavigation(listener: SdkCanvasNavigationHandler): () => void;
  onSdkCanvasStatus(listener: (status: SdkCanvasStatus) => void): () => void;
  onSdkSessionEvent(listener: (fact: SdkSessionEventFact) => void): () => void;
  getVideoToolsStatus(): Promise<VideoToolsStatus>;
  detectVideoTools(): Promise<VideoToolsDiscovery>;
  selectVideoTools(executable: string): Promise<VideoToolsStatus>;
  recheckVideoTools(): Promise<VideoToolsStatus>;
  useAutomaticVideoTools(choice: AutomaticVideoToolsChoice): Promise<VideoToolsStatus>;
  browseVideoTools(): Promise<string | null>;
  openVideoToolsDownloadGuide(): Promise<VideoToolsStatus>;
  acquireResources(expectedVersion: string, transfer?: ResourceTransfer, source?: "files" | "paste" | "browser"): Promise<ResourceBatch>;
  droppedFilePaths(files: File[]): string[];
  enrichResources(batchId: string, modelId: string, expectedVersion: string, retry?: boolean): Promise<ResourceEnrichment>;
  cancelResourceEnrichment(): Promise<void>;
  createProject(project: DemoProject): Promise<CreateProjectResult | null>;
  loadWelcomeChat(): Promise<WelcomeChatLoad>;
  enterWelcomeChatHome(): Promise<void>;
  leaveWelcomeChat(): Promise<void>;
  clearWelcomeChat(contextId: string): Promise<{ contextId: string }>;
  saveWelcomeChat(contextId: string, state: WelcomeChatState): Promise<WelcomeChatState>;
  sendWelcomeChat(
    contextId: string,
    message: string,
    modelId: string,
    reasoningEffort?: string
  ): Promise<WelcomeChatSendResult>;
  onWelcomeChatRequestStarted(listener: (request: WelcomeChatRequestStarted) => void): () => void;
  cancelWelcomeChat(contextId: string, requestId: string): Promise<void>;
  discardWelcomeProposal(contextId: string, creationIntentId: string): Promise<void>;
  continueWelcomeProjectSetup(contextId: string): Promise<WelcomeProjectSetupContinuation>;
  retireWelcomeProposal(contextId: string, creationIntentId: string): Promise<void>;
  beginWelcomeProjectCreation(
    contextId: string,
    creationIntentId: string,
    creationId: string,
    projectId: string,
    name: string,
    description: string
  ): Promise<WelcomeChatState["creationAttempt"]>;
  createWelcomeProject(
    contextId: string,
    creationIntentId: string,
    creationId: string,
    name: string,
    description: string
  ): Promise<CreateProjectResult | null>;
  retryWelcomeProjectCreation(contextId: string, creationId: string): Promise<CreateProjectResult | null>;
  openProject(): Promise<OpenProjectResponse | null>;
  openRecentProject(projectFilePath: string): Promise<OpenProjectResponse>;
  getRecentProjects(): Promise<RecentProjectsResult>;
  listConversationRecords(
    request?: import("./conversation.js").ConversationListRequest,
  ): Promise<import("./conversation.js").ConversationListResult>;
  onConversationRecordsChanged(listener: () => void): () => void;
  loadDirectorProjection(): Promise<import("./director.js").DirectorProjection>;
  onDirectorProjectionReady(
    listener: (projection: import("./director.js").DirectorProjection) => void,
  ): () => void;
  listDirectorBoard(retry?: boolean): Promise<import("./director-board.js").DirectorBoardSnapshot>;
  enqueueDirectorTicket(
    request: import("./director-board.js").DirectorBoardEnqueueRequest,
  ): Promise<import("./director-board.js").DirectorBoardActionResult>;
  startDirectorTicket(
    request: import("./director-board.js").DirectorBoardStartRequest,
  ): Promise<import("./director-board.js").DirectorBoardActionResult>;
  restartDirectorTicket(
    request: import("./director-board.js").DirectorBoardStartRequest,
  ): Promise<import("./director-board.js").DirectorBoardActionResult>;
  waitDirectorTicket(
    request: import("./director-board.js").DirectorBoardWaitRequest,
  ): Promise<import("./director-board.js").DirectorBoardActionResult>;
  cancelDirectorTicketWait(
    request: import("./director-board.js").DirectorBoardCancelWaitRequest,
  ): Promise<import("./director-board.js").DirectorBoardActionResult>;
  stopDirectorRun(
    request: import("./director-board.js").DirectorBoardStopRunRequest,
  ): Promise<import("./director-board.js").DirectorBoardActionResult>;
  getDirectorRun(
    request: import("./director-board.js").DirectorBoardGetRunRequest,
  ): Promise<import("./director-board.js").DirectorBoardActionResult>;
  applyDirectorRun(
    request: import("./director-board.js").DirectorBoardApplyRunRequest,
  ): Promise<import("./director-board.js").DirectorBoardActionResult>;
  reviewDirectorTicket(
    request: import("./director-board.js").DirectorBoardReviewRequest,
  ): Promise<import("./director-board.js").DirectorBoardActionResult>;
  updateDirectorTicketKind(
    request: import("./director-board.js").DirectorBoardTicketMutation & {
      kind: import("./director-board.js").DirectorBoardTicketKind;
    },
  ): Promise<import("./director-board.js").DirectorBoardSnapshot>;
  moveDirectorTicketNext(
    request: import("./director-board.js").DirectorBoardMoveNextRequest,
  ): Promise<import("./director-board.js").DirectorBoardSnapshot>;
  listDirectorDecisions(): Promise<import("./director-decisions.js").DirectorDecisionListResult>;
  clearSettledDirectorDecisions(): Promise<import("./director-decisions.js").DirectorDecisionListResult>;
  resolveDirectorDecision(
    request: import("./director-decisions.js").DirectorDecisionResolveRequest,
  ): Promise<import("./director-decisions.js").DirectorDecisionResolveResult>;
  onDirectorDecisionsChanged(listener: () => void): () => void;
  onDirectorInvalidated(
    listener: (event: import("./director.js").DirectorInvalidation) => void,
  ): () => void;
  prepareDirectorSend(
    request: import("./director.js").DirectorSendPrepareRequest,
  ): Promise<import("./director.js").DirectorPreparedSend>;
  sendDirectorRequest(
    request: import("./director.js").DirectorSendRequest,
  ): Promise<import("./director.js").DirectorSendResult>;
  removeDirectorQueueItem(
    request: import("./director.js").DirectorRemoveQueueRequest,
  ): Promise<import("./director.js").DirectorTimelineSnapshot>;
  stopDirectorRequest(
    request: import("./director.js").DirectorStopRequest,
  ): Promise<import("./director.js").DirectorTimelineSnapshot>;
  retireDirectorProjectCandidate(
    request: import("./director.js").DirectorStopRequest,
  ): Promise<import("./director.js").DirectorTimelineSnapshot>;
  loadDirectorCreation(): Promise<import("./director-creation.js").DirectorCreationState[]>;
  prepareDirectorCreation(
    request: import("zod").z.input<
      typeof import("./director-creation.js").directorCreationPrepareRequestSchema
    >,
  ): Promise<import("./director-creation.js").DirectorCreationPrepareResult>;
  sendDirectorCreation(
    request: import("zod").z.input<
      typeof import("./director-creation.js").directorCreationSendRequestSchema
    >,
  ): Promise<
    import("./director-creation.js").DirectorCreationState |
    import("./director-creation.js").DirectorCreationRouteResult
  >;
  editDirectorCreation(
    request: import("zod").z.input<
      typeof import("./director-creation.js").directorCreationEditRequestSchema
    >,
  ): Promise<import("./director-creation.js").DirectorCreationState>;
  confirmDirectorCreation(
    request: import("zod").z.input<
      typeof import("./director-creation.js").directorCreationConfirmRequestSchema
    >,
  ): Promise<import("./director-creation.js").DirectorCreationState>;
  stopDirectorCreation(
    request: import("zod").z.input<
      typeof import("./director-creation.js").directorCreationStopRequestSchema
    >,
  ): Promise<import("./director-creation.js").DirectorCreationState>;
  loadDirectorTimeline(): Promise<import("./director.js").DirectorTimelineSnapshot>;
  clearDirectorConversation(): Promise<import("./director.js").DirectorTimelineSnapshot>;
  loadDirectorWorkers(): Promise<import("./director-workers.js").DirectorWorkerSnapshot>;
  startDirectorWorkerPlan(
    plan: import("./director-workers.js").DirectorWorkerPlan,
  ): Promise<import("./director-workers.js").DirectorWorkerSnapshot>;
  stopDirectorWorker(
    request: { attemptId: string },
  ): Promise<import("./director-workers.js").DirectorWorkerSnapshot>;
  resumeDirectorWorker(
    request: { attemptId: string },
  ): Promise<import("./director-workers.js").DirectorWorkerSnapshot>;
  approveDirectorWorkerEffect(
    request: { approvalId: string; decision: "approved" | "denied" },
  ): Promise<import("./director-workers.js").DirectorWorkerSnapshot>;
  onDirectorWorkersChanged(
    listener: (snapshot: import("./director-workers.js").DirectorWorkerSnapshot) => void,
  ): () => void;
  onDirectorTimelineChanged(
    listener: (snapshot: import("./director.js").DirectorTimelineSnapshot) => void,
  ): () => void;
  listWorkspaceFiles(
    request: import("./workspace-files.js").WorkspaceFileListRequest,
  ): Promise<import("./workspace-files.js").WorkspaceFileListResult>;
  readWorkspaceFile(
    request: import("./workspace-files.js").WorkspaceFileReadRequest,
  ): Promise<import("./workspace-files.js").WorkspaceFileReadResult>;
  saveWorkspaceTextEdit(
    request: import("./workspace-files.js").WorkspaceFileSaveRequest,
  ): Promise<import("./workspace-files.js").WorkspaceFileSaveResult>;
  loadConversationTranscript(
    request: import("./conversation.js").ConversationTranscriptRequest,
  ): Promise<import("./conversation.js").ConversationTranscript>;
  setConversationRoute(
    request: import("./conversation.js").ConversationRouteRequest,
  ): Promise<import("./conversation.js").ConversationRoute>;
  removeRecentProject(projectFilePath: string): Promise<RecentProjectsResult>;
  reloadProject(discardUnsaved?: boolean): Promise<ProjectSnapshot>;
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
  getChatModelPreference(): Promise<ChatModelPreferenceResult>;
  getModelDefaults(): Promise<ModelDefaultsStatus>;
  setModelDefault(role: ModelRole, modelId: string): Promise<ModelDefaultsStatus>;
  listCustomModelEndpoints(): Promise<CustomModelEndpointWithStatus[]>;
  saveCustomModelEndpoint(
    request: SaveCustomModelEndpointRequest,
  ): Promise<CustomModelEndpointWithStatus>;
  removeCustomModelEndpoint(endpointId: string): Promise<{ removed: boolean }>;
  testCustomModelEndpointModel(request: TestCustomModelRequest): Promise<ConnectionTestResult>;
  getPackBrowserDriver(): Promise<PackBrowserDriverStatus>;
  setPackBrowserDriver(driver: PackBrowserDriverStatus["driver"]): Promise<PackBrowserDriverStatus>;
  getDecisionConnection(): Promise<{
    connection: DecisionConnection | null;
    keyStatus: import("./app-settings.js").ModelEndpointKeyStatus;
    storageError: string | null;
  }>;
  removeDecisionConnection(): Promise<import("./app-settings.js").DecisionConnectionState>;
  saveDecisionConnection(
    connection: DecisionConnection,
    apiKey?: string,
  ): Promise<import("./app-settings.js").DecisionConnectionState>;
  testDecisionConnection(
    connection?: DecisionConnection,
    draftKey?: string,
  ): Promise<ConnectionTestResult>;
  getRequestDiagnostics(): Promise<boolean>;
  setRequestDiagnostics(enabled: boolean): Promise<void>;
  getPackBrowserAllSites(): Promise<PackBrowserAllSitesStatus>;
  setPackBrowserAllSites(enabled: boolean): Promise<PackBrowserAllSitesStatus>;
  onPackBrowserAllSitesChanged(listener: (status: PackBrowserAllSitesStatus) => void): () => void;
  setChatModelPreference(modelId: string, reasoningEffort: string): Promise<void>;
  retryCopilotCheck(): Promise<CopilotStatus>;
  getCopilotUsage(refresh: boolean): Promise<CopilotUsageSnapshot>;
  generateDirectorQuickStarts(
    request: DirectorQuickStartGenerateRequest,
  ): Promise<DirectorQuickStartGenerateResponse>;
  cancelDirectorQuickStarts(request: DirectorQuickStartCancelRequest): Promise<void>;
  generateDraft(modelId: string): Promise<Story>;
  generateDescriptionDraft(editionId: string, modelId: string, expectedVersion: string, sessionId: string, userMessageId: string): Promise<ChatSendResult & { sessionId: string; assistantMessageId: string }>;
  loadChatState(): Promise<{
    resumeError?: string;
    state: ChatUiState;
    notice: string;
    needsRetry: boolean;
    status: "restored" | "missing" | "failed";
  }>;
  ensureChatSession(editionIds: string[]): Promise<string>;
  startNewChat(editionIds: string[]): Promise<ChatUiState>;
  saveChatState(state: ChatUiState): Promise<ChatUiState>;
  sendChatRequest(
    message: string,
    editionId: string,
    modelId: string,
    reasoningEffort?: string,
    sessionId?: string,
    userMessageId?: string,
    mode?: ChatExecutionMode,
    packReferences?: import("./chat.js").ProjectChatPackReference[],
  ): Promise<ChatSendResult & { sessionId: string; assistantMessageId: string }>;
  sendChatBatchRequest(
    message: string,
    editionIds: string[],
    modelId: string,
    expectedProjectVersion: string,
    reasoningEffort?: string,
    references?: ChatReferenceContext[],
    sessionId?: string,
    userMessageId?: string,
    mode?: ChatExecutionMode,
    packReferences?: import("./chat.js").ProjectChatPackReference[],
  ): Promise<ChatBatchSendResult & { sessionId: string; assistantMessageId: string }>;
  cancelChatRequest(): Promise<void>;
  refreshChatCandidate(candidateId: string): Promise<ChatCandidate>;
  editDemoProposal(candidateId: string, cueId: string, actionId: string, interactionId: string,
    input?: import("./model.js").PrototypeInteractionInput): Promise<ChatCandidate>;
  refreshChatBatchCandidate(candidateId: string): Promise<ChatBatchCandidate>;
  authorizeChatA2UIAction(
    requestId: string,
    projectVersion: string,
    action: "reviewStory" | "openCurrentEditor"
  ): Promise<ChatA2UIActionAuthorization>;
  discardChatCandidate(candidateId: string): Promise<void>;
  discardChatBatchCandidate(candidateId: string): Promise<void>;
  applyChatCandidate(candidateId: string): Promise<ChatApplyResult>;
  applyChatBatchCandidate(candidateId: string): Promise<ChatApplyResult>;
  undoChatChange(undoId: string): Promise<ChatUndoResult>;
  undoChatBatchChange(undoId: string): Promise<ChatUndoResult>;
  getWindowState(): Promise<WindowState>;
  onWindowStateChanged(listener: (state: WindowState) => void): () => void;
  onWindowFullScreenKey(listener: () => void): () => void;
  setAudienceFullScreen(enabled: boolean): Promise<void>;
  toggleWindowFullScreen(): Promise<void>;
  onWindowCloseRequested(listener: () => void): () => void;
  minimizeWindow(): Promise<void>;
  toggleMaximizeWindow(): Promise<void>;
  requestWindowClose(): Promise<void>;
  resolveWindowClose(allowClose: boolean): Promise<void>;
}
